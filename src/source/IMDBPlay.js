// src/source/IMDBPlay.js
// imdbplay.tech — the site REBUILT (Task 570; user: "Here is the working imdb
// and playimdb: … https://www.imdbplay.tech/"). MEASURED 2026-11-15, nothing
// guessed:
//
// ── What the old lane was ────────────────────────────────────────────────────
// The Task-210 chain (proxy.garageband.rocks/vs_src.php → vidsrc embed →
// data.vidsrcme.ru WASM decrypt → generate.php JWT) is DEAD: the site now
// serves a React SPA whose watch route chunk renders "null" and /embed/*
// routes 404 (Task 569 verdict re-measured) — the vidsrc-me backend leg is
// gone from the site entirely.
//
// ── What the site is now (measured from its own bundle) ─────────────────────
// www.imdbplay.tech is a TMDB-keyed 12-server embed switcher. Its player
// chunk (assets/takedown-notice-BUoL2-0j.js) carries the server roster as
// literal URL templates, ALL keyed by TMDB id:
//   Server 1  vidbolt    vidbolt.xyz/embed/{movie/{tmdb}|tv/{tmdb}/{s}/{e}}
//   Server 2  cinezo     player.cinezo.live/embed/…
//   Server 3  vidlink    vidlink.pro/(movie|tv)/…
//   Server 4  vidstuck   vidstuck.xyz/embed/…            (DNS-dead: ENOTFOUND)
//   Server 5  vaplayer   vaplayer.ru/embed/…
//   Server 6  videasy    player.videasy.ws/embed/…?color=F5C518&overlay=true
//   Server 7  vidzee     player.vidzee.wtf/embed/…
//   Server 8  vidking    player.vidking.ws/embed/…?color=F5C518&autoPlay=true
//   Server 9  vidsrc.wiki vidsrc.wiki/embed/…            (TLS handshake fail)
//   Server 10 vidfast    vidfast.vc/(movie|tv)/…?autoPlay=true&theme=F5C518
//   Server 11 anyembed   anyembed.xyz/embed/tmdb-(movie|tv)-… (CF challenge)
//   Server 12 vidsrc2    vidsrc2.ru/embed/(movie?tmdb=|tv?tmdb=&season=&episode=)
//
// ── What this lane ships (every piece verified live) ────────────────────────
// VIDBOLT DIRECT — the site's Server 1 (its own default) exposes a resolve
// API the addon can drive server-side:
//      GET https://vidbolt.xyz/api/resolve?id={tmdb}&type=movie[&season=&episode=]
//    → {stream:{server:"orion", sources:[{url, kind:"hls", quality, master}]}}
// MEASURED: Inception + GoT S1E1 both resolve; the master (img.rousav.tech /
// gzip.rousav.tech — the Task-452 rousav infra family) answers 200 and
// carries in-manifest SUBTITLE groups (EXT-X-MEDIA TYPE=SUBTITLES) + audio
// tracks. The Task-452 measurement of the SAME rousav family showed SEGMENTS
// can be Referer-gated even when masters answer bare — so the card ships
// SELF-PROXIED through /proxy?url=…&referer=… (the Task-60 Atlantic pattern:
// whole-tree referer injection, harmless when the tree is open, playback-
// saving when it is not). The resolve endpoint rate-limits rapid bursts with
// a temp 403 (measured) → resolve cached 5min + ONE spaced retry.
//
// THE REST OF THE ROSTER (Server 2-12) SHIPS HONEST-ZERO: those servers are
// web-player PAGES, and the resolver's extractor chain drops page URLs no
// extractor claims (ExtractorRegistry `if (!extractor) return []`) — shipping
// them would be dead weight, not cards. Their hosts are recorded here so a
// future extractor port knows the roster (vidstuck DNS-dead, vidsrc.wiki
// TLS-fail, anyembed CF-challenged — measured 2026-11-15).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
// Task 394 class: entry name+DNS policy + final-hop check on every rung.
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';
import { boundedFetchText } from '../utils/bounded-read.cjs'; // Task 621 audit (run-16, L2): bounded upstream body reads

const BASE_URL = 'https://www.imdbplay.tech';
const VIDBOLT_RESOLVE = 'https://vidbolt.xyz/api/resolve';
const VIDBOLT_REFERER = 'https://vidbolt.xyz/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── the site's roster (recorded for the next extractor port — NOT shipped;
// page URLs die in the extractor chain, see the header note) ────────────────
//   Server 2  cinezo     player.cinezo.live/embed/{movie/{t}|tv/{t}/{s}/{e}}
//   Server 3  vidlink    vidlink.pro/(movie|tv)/…            (our vidlink2
//             source already resolves this family to direct MP4)
//   Server 4  vidstuck   vidstuck.xyz/embed/…                (DNS-dead)
//   Server 5  vaplayer   vaplayer.ru/embed/…                 (VapLayer gate)
//   Server 6  videasy    player.videasy.ws/embed/…?color=F5C518&overlay=true
//   Server 7  vidzee     player.vidzee.wtf/embed/…
//   Server 8  vidking    player.vidking.ws/embed/…?color=F5C518&autoPlay=true
//   Server 9  vidsrc.wiki vidsrc.wiki/embed/…                (TLS handshake fail)
//   Server 10 vidfast    vidfast.vc/(movie|tv)/…?autoPlay=true&theme=F5C518
//   Server 11 anyembed   anyembed.xyz/embed/tmdb-(movie|tv)-… (CF challenge)
//   Server 12 vidsrc2    vidsrc2.ru/embed/(movie?tmdb=|tv?tmdb=&season=&episode=)

// ── vidbolt resolve cache (the measured burst-403 class) ────────────────────
const RESOLVE_TTL_MS = 5 * 60 * 1000;
const RESOLVE_CACHE_MAX = 300;
const _resolveCache = new Map(); // `${tmdb}:${type}:${s}:${e}` → { ts, payload }

function parseHeight(q) {
  const m = String(q || '').match(/(\d{3,4})/);
  const n = m ? parseInt(m[1], 10) : 0;
  return n >= 360 && n <= 2160 ? n : undefined;
}

// EXT-X-MEDIA:TYPE=SUBTITLES rows → sidecar track list (absolute URLs).
function subtitleTracksFromMaster(master, masterUrl) {
  const out = [];
  if (!master) return out;
  const seen = new Set();
  for (const m of master.matchAll(/#EXT-X-MEDIA:TYPE=SUBTITLES,[^\n]*/g)) {
    const row = m[0];
    const uri = (row.match(/URI="([^"]+)"/) || [])[1];
    const name = (row.match(/NAME="([^"]+)"/) || [])[1] || (row.match(/LANGUAGE="([^"]+)"/) || [])[1];
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    try {
      out.push({ id: String(name || out.length).slice(0, 24), url: new URL(uri, masterUrl).href, lang: String(name || 'en').slice(0, 24) });
    } catch { /* skip malformed */ }
    if (out.length >= 12) break; // measured masters carry a handful of languages
  }
  return out;
}

async function resolveVidbolt(tmdb, type, season, episode, log) {
  const key = `${tmdb}:${type}:${season || 0}:${episode || 0}`;
  const hit = _resolveCache.get(key);
  if (hit && Date.now() - hit.ts < RESOLVE_TTL_MS) return hit.payload;

  const attempt = async () => {
    let url = `${VIDBOLT_RESOLVE}?id=${encodeURIComponent(String(tmdb))}&type=${type}`;
    if (type === 'tv') url += `&season=${encodeURIComponent(String(season || 1))}&episode=${encodeURIComponent(String(episode || 1))}`;
    assertPublicProbeEntry(url); // Task 394: policy before the socket
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', Referer: VIDBOLT_REFERER },
      signal: AbortSignal.timeout(12000),
    });
    assertPublicFinalHopUrl(r && r.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const body = await boundedFetchText(r); // Task 621 audit (run-16, L2): bounded read
    if (!body || body[0] !== '{') throw new Error('non-JSON body (rate-limit page)');
    return JSON.parse(body);
  };

  // ONE spaced retry — the measured burst-403 class clears in seconds.
  let payload = null;
  try {
    payload = await attempt();
  } catch (e1) {
    log(`resolve attempt 1 failed (${String(e1?.message || e1).slice(0, 60)}) — one spaced retry`);
    await new Promise((r) => setTimeout(r, 1600));
    try { payload = await attempt(); } catch (e2) {
      log(`resolve skipped (honest): ${String(e2?.message || e2).slice(0, 80)}`);
      payload = null;
    }
  }
  if (payload && payload.stream && Array.isArray(payload.stream.sources)) {
    if (_resolveCache.size >= RESOLVE_CACHE_MAX) {
      const oldest = _resolveCache.keys().next().value;
      if (oldest) _resolveCache.delete(oldest);
    }
    _resolveCache.set(key, { ts: Date.now(), payload });
  }
  return payload;
}

export class IMDBPlay extends Source {
  constructor(fetcher) {
    super();
    this.id = 'imdbplay';
    this.label = 'IMDbPlay';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = BASE_URL;
    this.fetcher = fetcher;
    this.ttl = 5 * 60 * 1000; // mirrors the vidbolt resolve cache
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const season = tmdbId.season || 1;
    const episode = tmdbId.episode || 1;
    const log = (m) => console.log(`[imdbplay] ${m}`);

    // Self-proxy wrap (Task-60 Atlantic pattern): the addon's /proxy injects
    // Referer+Origin onto the master AND the whole rewritten m3u8 tree
    // (variants, keys, subtitle playlists, segments) — required for the
    // rousav-family Referer-gated segments, harmless when a hop is open.
    const selfOrigin = String(ctx.hostUrl || '').replace(/\/+$/, '');
    const wrapProxy = (u) => {
      if (!selfOrigin || !u) return u;
      return `${selfOrigin}/proxy?url=${encodeURIComponent(u)}` +
        `&referer=${encodeURIComponent(VIDBOLT_REFERER)}` +
        `&origin=${encodeURIComponent('https://vidbolt.xyz')}`;
    };

    const cards = [];

    // 1. vidbolt direct (the site's own Server 1 resolve API)
    try {
      const payload = await resolveVidbolt(tmdbId.id, mediaType, season, episode, log);
      const sources = payload?.stream?.sources || [];
      for (const s of sources.slice(0, 3)) {
        if (!s?.url || typeof s.url !== 'string' || !/^https:\/\//.test(s.url)) continue;
        const height = parseHeight(s.quality);
        const subs = subtitleTracksFromMaster(s.master, s.url).map((t) => ({ ...t, url: wrapProxy(t.url) }));
        cards.push({
          url: wrapProxy(s.url),
          quality: height ? `${height}p` : (s.quality || 'HLS'),
          title: `[IMDbPlay ${payload.stream.server || 'orion'}] HLS ${s.quality || ''}` +
            (subs.length ? ` · ${subs.length} subs` : ''),
          name: 'IMDbPlay - orion',
          ...(subs.length ? { subtitles: subs } : {}),
          headers: { Referer: VIDBOLT_REFERER, Origin: 'https://vidbolt.xyz' },
          _height: height,
          _serverName: `IMDbPlay orion${mediaType === 'tv' ? ` S${season}E${episode}` : ''}`,
        });
      }
    } catch (e) {
      log(`vidbolt leg error (honest): ${String(e?.message || e).slice(0, 90)}`);
    }

    const built = buildImdbplayResults({
      cards, title, sourceId: this.id, sourceLabel: this.label,
      countryCodes: this.countryCodes, ctx,
    });

    if (!built.length) {
      log(`${title} → 0 (vidbolt resolve empty — honest)`);
      return [];
    }
    log(`${title} → ${built.length} card(s) (vidbolt/orion direct)`);
    return built;
  }
}

// buildStreamResults maps provider stream objects; imdbplay's two card classes
// need the same meta plumbing (enrich from quality labels) without the nuvio
// routing flags — this local builder mirrors the buildStreamResults card map
// for the direct cards and leaves the embed cards in the raw AllWish shape.
function buildImdbplayResults({ cards, title, sourceId, sourceLabel, countryCodes, ctx }) {
  const out = [];
  for (const s of cards) {
    let url;
    try { url = new URL(s.url); } catch { continue; }
    const height = s._height || undefined;
    out.push({
      url,
      format: undefined, // the resolver/extractor chain classifies (proxied HLS)
      meta: {
        countryCodes,
        title: s.title || title,
        sourceId,
        sourceLabel,
        ...(height ? { height } : {}),
        ...(s._serverName ? { serverName: s._serverName } : {}),
        ...(Array.isArray(s.subtitles) && s.subtitles.length ? { subtitles: s.subtitles } : {}),
      },
    });
  }
  return out;
}
