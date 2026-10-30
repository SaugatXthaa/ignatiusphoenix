// src/source/PlayImdb.js
// playimdb — movies and TV series with 1080p HLS streams
//
// Uses the Nuvio provider (src/nuvio/playimdb.cjs) which returns HLS URLs
// from scalableimpactgroup.site and strategicgrowthpartners.site.
// Requires Referer: https://nextgencloudfabric.com/
//
// Flow:
//   1. Resolve TMDB ID + name/year
//   2. Call provider.getStreams(tmdbId, 'movie'|'tv', season, episode)
//   3. Convert streams to Source result format via buildStreamResults()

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
    if (!data || !Array.isArray(data.stream_urls) || data.stream_urls.length === 0) throw new Error('no stream_urls');
    // file_name is a pseudo-path "Dir/basename.ext" — the basename carries the
    // release grammar. A per-mirror file_names[] variant is accepted defensively.
    const base = (s) => String(s || '').split('/').pop().trim();
    const fileNames = Array.isArray(data.file_names)
      ? data.file_names.map(base)
      : (data.file_name ? data.stream_urls.map(() => base(data.file_name)) : []);
    const payload = {
      streamUrls: data.stream_urls.map(String),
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
    this.baseUrl = 'https://playimdb.com';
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

    return buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });
  }
}
