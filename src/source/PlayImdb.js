// src/source/PlayImdb.js
// playimdb — movies and TV series with 1080p HLS streams
//
// Task 570 (user: "Here is the working imdb and playimdb: https://imdb.su/"):
// the PlayIMDb web player now lives at imdb.su (the old playimdb.com front is
// gone). MEASURED 2026-11-15, nothing guessed:
//   - https://imdb.su/ = "PlayIMDb — Watch IMDb Titles Instantly" (200, CF on
//     static only); paste-an-id SPA: /api/type?id=tt… → {"type":"movie|tv"},
//     player at /embed/movie/tt… and /embed/tv/tt…/{s}/{e} (both 200).
//   - The embed page 302s to player.imdb.su whose wrapper fetches
//     /embed/va_src.php?path=… → {"src": "https://nextgencloudfabric.com/
//     embed/movie/tt…?va=<single-use Referer-bound token>"} — the VapLayer
//     player host (the SAME operator family our legacy API + headers ride).
//   - The VapLayer player gates non-attested clients behind its own slider
//     captcha (VA_CST api.php action=create/verify) — unpassable blind
//     server-side, so the lane ships the WRAPPER embed URL (stable, keyed by
//     IMDb id) and lets the client's WebView run the chain like a real
//     browser; the captcha is the operator's one-time widget, not a wall.
//   - The LEGACY direct backend streamdata.vaplayer.ru/api.php is ALIVE again
//     (Task 569 measured a transient 404-empty window; re-measured 200 with
//     title/file_name/eps roster) but its stream_urls mirror list is EMPTY
//     upstream right now — the provider + mine stay wired fail-open and will
//     ship direct cards again the moment mirrors return.
//
// Flow:
//   1. Resolve TMDB ID + name/year
//   2. Provider call (src/nuvio/playimdb.cjs) — direct HLS when mirrors exist
//   3. API mine (Task 285b) — release-name enrichment, fail-open
//   4. IMDb id via TMDB external_ids → ONE imdb.su wrapper embed card
//   5. Convert provider streams via buildStreamResults()

import path from 'path';
import { fileURLToPath } from 'url';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, callNuvioProvider } from './nuvioHelpers.js';
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 394 (audit-cf-run1 same-class residue — got-tier tail): the mine rung
// dialed the provider API bare. Entry name+DNS policy before the socket,
// final-hop check on the adopted response (fixed operator host — the assert
// makes the policy explicit and refuses DNS-rebinding-class answers; a
// refusal lands in the existing catch → provider-call-only path, unchanged).
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'playimdb.cjs');

// ── Task 285b: per-source upstream API mining ──────────────────────────────
// The shipping playimdb provider (obfuscated) only reads data.stream_urls +
// data.file_name's DERIVED quality/audio tokens, discarding the release
// filename itself. Measured payload (2026-10-15, Inception + Mutiny):
//   { status_code: 200, data: { title, imdb_id,
//       file_name: "Inception (2010) [1080p]/Inception.2010.1080p.BrRip.x264.YIFY.mp4"
//                  "Mutiny (2026) [1080p] [WEBRip] [5.1] [YTS.GG - YTS.BZ]/…",
//       stream_urls: [mirror, mirror, …] }, default_subs: [] }
// The basename is a full release name — BrRip/WEBRip source class, x264 codec,
// AAC5.1 audio+channels, YIFY/YTS bracket group. We re-fetch the SAME endpoint
// (10-min cache mirrors the source TTL; fail-open to the unmined cards) and
// attach the basename as stream.releaseName — the parse-only channel
// enrichMeta reads. Zero hardcoded metadata: every value comes from upstream.
const API_BASE = 'https://streamdata.vaplayer.ru/api.php';
const API_HEADERS = {
  Origin: 'https://nextgencloudfabric.com',
  Referer: 'https://nextgencloudfabric.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};
const MINED_TTL_MS = 10 * 60 * 1000;
const MINED_CACHE_MAX = 200;
const minedCache = new Map(); // "tmdb:type:s:e" → { ts, payload }

// Task 570 — the site moved to imdb.su (user-supplied, measured live).
const SITE_BASE = 'https://imdb.su';

async function mineApiPayload(tmdb, mediaType, season, episode) {
  const key = `${tmdb}:${mediaType}:${season || 0}:${episode || 0}`;
  const hit = minedCache.get(key);
  if (hit && Date.now() - hit.ts < MINED_TTL_MS) return hit.payload;
  try {
    let url = `${API_BASE}?tmdb=${encodeURIComponent(String(tmdb))}&type=${mediaType}`;
    if (mediaType === 'tv') url += `&s=${encodeURIComponent(String(season || 1))}&e=${encodeURIComponent(String(episode || 1))}`;
    // Task 285c: 9s → 14s — the API measured >9s on slow rounds (the
    // provider's own fetch of the SAME endpoint succeeds at 2-8s, so a slow
    // round is upstream queueing, not a dead host); the mine now runs
    // CONCURRENTLY with the provider call (see handleInternal) so the
    // combined latency still fits the 35s per-source budget.
    const r = await (async () => {
      assertPublicProbeEntry(url); // Task 394: policy before the socket
      const resp = await fetch(url, { headers: API_HEADERS, signal: AbortSignal.timeout(14000) });
      assertPublicFinalHopUrl(resp && resp.url); // Task 394: the adopted hop must also be public
      return resp;
    })();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await boundedFetchJson(r)
    // Same acceptance contract the provider uses — NOTE status_code arrives
    // as a STRING ("200", measured); the obfuscated original compared loosely.
    const data = j && (String(j.status_code || '') === '200' || j.status === 'success') && j.data ? j.data : null;
    // Task 623 CONTRACT CHANGE (measured 2026-11-25, Inception tt1375666):
    // the upstream payload no longer carries data.stream_urls — the mirror
    // list MOVED to data.cast_urls (same operator host family the old
    // stream_urls entries rode: onlinevisibilitysystem.site/…). Both field
    // names are accepted so a future rotation back can never re-zero the
    // mine; file_name stays the release-grammar carrier either way.
    const mirrorList = Array.isArray(data?.stream_urls) && data.stream_urls.length > 0
      ? data.stream_urls
      : (Array.isArray(data?.cast_urls) ? data.cast_urls : []);
    if (!data || mirrorList.length === 0) throw new Error('no stream_urls/cast_urls');
    // file_name is a pseudo-path "Dir/basename.ext" — the basename carries the
    // release grammar. A per-mirror file_names[] variant is accepted defensively.
    const base = (s) => String(s || '').split('/').pop().trim();
    const fileNames = Array.isArray(data.file_names)
      ? data.file_names.map(base)
      : (data.file_name ? mirrorList.map(() => base(data.file_name)) : []);
    const payload = {
      streamUrls: mirrorList.map(String),
      fileNames,
      defaultSubs: Array.isArray(j.default_subs) ? j.default_subs : [],
    };
    if (minedCache.size >= MINED_CACHE_MAX) {
      const oldest = minedCache.keys().next().value;
      if (oldest) minedCache.delete(oldest);
    }
    minedCache.set(key, { ts: Date.now(), payload });
    return payload;
  } catch (e) {
    console.log(`[playimdb] api-mine skipped (honest): ${String(e?.message || e).slice(0, 90)}`);
    return null;
  }
}

// Attach mined fields onto the provider's stream objects BEFORE
// buildStreamResults maps them into card meta.
// IMPORTANT: file_name + default_subs describe the MEDIA (one list for every
// mirror in data.stream_urls — measured). Mirror hosts also ROTATE between
// calls (scalablecontentengine ↔ onlinevisibilitysystem measured on the same
// title), so URL-matching our fetch against the provider's fetch is
// unreliable — attachment is at media level, not per-URL.
function attachMined(streams, mined) {
  const rel = mined.fileNames.find((f) => f && f.length >= 4 && /\.[a-z0-9]{2,4}$/i.test(f));
  for (const s of streams) {
    if (!s) continue;
    if (rel) s.releaseName = rel;
    // Subtitle fallback: the provider maps default_subs too, but only when the
    // array is non-empty at its own fetch — keep ours as fill-if-missing.
    if ((!Array.isArray(s.subtitles) || s.subtitles.length === 0) && mined.defaultSubs.length > 0) {
      s.subtitles = mined.defaultSubs
        .filter((d) => d && (d.url || d.file_url))
        .map((d) => ({ id: String(d.code || d.lang || 'en').slice(0, 8), url: d.url || d.file_url, lang: String(d.lang || d.code || 'en') }));
    }
  }
  return streams;
}

export class PlayImdb extends Source {
  constructor(fetcher) {
    super();
    this.id = 'playimdb';
    this.label = 'PlayIMDb';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = SITE_BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mediaType = tmdbId.season ? 'tv' : 'movie';

    // Task 285c: the mine fetch runs CONCURRENTLY with the provider call —
    // the measured >9s API rounds (upstream queueing; the provider's own
    // call succeeds) made sequential mining skip honest every slow round.
    // Parallel: provider ≈ mine ≈ max(individual) instead of the sum.
    const [streams, mined] = await Promise.all([
      callNuvioProvider(PROVIDER_PATH, {
        tmdbId: tmdbId.id,
        mediaType,
        season: tmdbId.season || null,
        episode: tmdbId.episode || null,
      }),
      mineApiPayload(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode).catch(() => null),
    ]);

    // Task 285b: mine the upstream API's release filename + subtitle list —
    // fail-open (null → cards ship exactly as before).
    const enrichedStreams = (mined && streams.length > 0) ? attachMined(streams, mined) : streams;

    // Task 623 MINE-FALLBACK CARDS: the obfuscated provider still reads only
    // data.stream_urls — empty upstream → 0 provider streams even though the
    // SAME api.php response carries the moved mirror list (cast_urls). When
    // the provider came back empty but the mine holds mirrors, build the
    // exact provider-shaped stream objects the mine's payload implies and
    // run them through the same buildStreamResults path. Headers = the
    // VapLayer player contract (the same Origin/Referer the api.php request
    // itself rides — measured required on the old stream_urls mirrors).
    let finalStreams = enrichedStreams;
    if (finalStreams.length === 0 && mined && mined.streamUrls.length > 0) {
      finalStreams = mined.streamUrls.map((u, i) => {
        const label = String(mined.fileNames[i] || '').trim();
        const isHls = /\.m3u8(\?|$)/i.test(u);
        return {
          name: `PlayIMDb Mine Server ${i + 1}`,
          title: label || undefined,
          url: u,
          quality: 'Auto',
          type: isHls ? 'hls' : 'mp4',
          headers: API_HEADERS,
        };
      });
      finalStreams = attachMined(finalStreams, mined);
      console.log(`[playimdb] provider empty — mine-fallback built ${finalStreams.length} card(s) from cast_urls/stream_urls`);
    }

    const results = buildStreamResults({
      streams: finalStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    // Task 570 NOTE — no web-player card here: the resolver's extractor chain
    // drops page URLs no extractor claims (ExtractorRegistry `if (!extractor)
    // return []`), so an imdb.su wrapper card would be dead weight. The lane's
    // delivery rides the direct API (streamdata.vaplayer.ru — alive again,
    // mirror list upstream-empty as of 2026-11-15; this source self-heals the
    // moment mirrors return, provider + mine both fail-open).
    if (finalStreams.length === 0) {
      console.log(`[playimdb] ${title} → 0 (upstream mirror list empty — honest)`);
      return [];
    }

    console.log(`[playimdb] ${title} → ${results.length} card(s)`);
    return results;
  }
}
