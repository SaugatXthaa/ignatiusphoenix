// src/source/Nexa.js — Nexa (nexa.mov) — movies/TV/anime, Task 485
//
// nexa.mov is a TMDB/AniList-keyed streaming SPA behind Cloudflare
// (SvelteKit: backend.nexa.mov catalogue, providers.nexa.mov sources plane).
// Reverse-engineered data plane (scripts/task485_nexa_*, all measured live
// 2026-11-06 from the sandbox):
//
//   GET  https://providers.nexa.mov/v1/runtime.json
//        → { moduleUrl, wasmUrl, abi, configVersion } — the provider runtime
//          manifest (abi 2, configVersion 34 at reverse-engineering time).
//   GET  moduleUrl (= /v1/runtime/sources.mjs)  → Emscripten JS glue
//   GET  wasmUrl   (= sources.<hash>.wasm)      → 19KB WASM sealing core
//   POST https://providers.nexa.mov/v1/playlist  body = sealed envelope
//        (binary, content-type: application/octet-stream)
//        → 200 encrypted bytes → runtime.open(codename, bytes)
//          → { url, headers?, format? 'hls'|'dash'|'file', hostMap?,
//              audio?, audioOptions? [{ id, kind 'original'|'dub', lang,
//              label?, note? }] }
//        → 409 configVersion bump (re-plan on a fresh runtime),
//          429 rate-limited (Retry-After), 404/502 per-server miss (weather:
//          onyx/hokkaido 404'd for the sandbox datacenter IP all day while
//          nova/orion/flux/sylver/kyoto/tokyo/fuji delivered — per-server
//          failures are SKIPPED, never fatal).
//        → Task 488 (measured on runtime v35, Render egress 2026-11-07): a
//          banned/limited client gets HTTP 200 whose decrypted url is a
//          placeholder under /nexa-banned/ (same url for every server and
//          every title; identical envelopes resolve real masters from the
//          sandbox egress → ip-level upstream ban). Guarded in resolveOne:
//          one spaced retry, then the lane is skipped honestly.
//
// The envelope sealing is INSIDE the site's own WASM (NXS1 header +
// per-source 8-byte token + 24-byte nonce, sealed by _nxs_seal_request) —
// reimplementing it is neither needed nor safe; the vendored runtime runs
// in plain Node (verified: createSources → plan → POST → open end-to-end).
// The runtime is VENDORED (src/vendor/nexa/) and SELF-UPDATING: runtime.json
// is polled every 10 min and a configVersion bump re-fetches module+wasm
// into a versioned /tmp cache (the site's own 409 contract), falling back to
// the vendored copy on any fetch/import failure (deploy-safe: the vendored
// pair always boots even when providers.nexa.mov is unreachable).
//
// Server fleet (catalogue(), ground truth from the runtime itself):
//   nova ☄️, onyx 👾, orion 🔭, flux 🫆, sylver 🐉  → platform 'tmdb'
//     (movies + TV; nova/orion measured 4K ladders 3840x2160 on fresh
//      blockbusters; flux letterboxed 540-1080p; sylver 1080p + embedded
//      EN subs + audio groups)
//   kyoto 🏯, tokyo 🍣, hokkaido 🐻, fuji 🗻      → platform 'anilist'
//     (anime episodes; kyoto measured: multi-language soft subs embedded in
//      the master (EN/AR/FR/DE/IT/…), Japanese original audio + English dub
//      via audioOptions; tokyo sub+dub at lower ladders; fuji 'file' MP4)
//
// Query wire shape (runtime plan(), J()/G() validators):
//   movie:  { platform 'tmdb'|'anilist', id: '<numeric id>', title? }
//   series: { …, season, episode }   anime page uses episode-only, but
//           season+episode verified accepted (Solo Leveling S1E1 → kyoto)
//   audio:  audioOptions[].id ('sub' | 'dub') selects the audio lane.
//
// Playback headers: nova's CDN returns an EMPTY body without
// `Referer: https://nexa.mov/` (measured), the transcode.cfd edges CF-403
// bare server fetches. Cards therefore carry meta.nuvioReferer +
// nuvioProvider — NuvioExtractor wraps every HLS+Referer tree through our
// /proxy, which re-injects the Referer + browser UA + CORS on the master,
// every variant and every segment (the Task-167 mapple whole-tree pattern).
//
// Episode mapping (r3, Task 486 — owner: "the multi-season anime mapping
// (One Piece-class absolute-episode drift) decoded from nexa's anibridge
// file"): nexa's own bridge is `GET backend.nexa.mov/v1/mapping/anilist-tmdb`
// (schema "anilist-tmdb/1", ~300KB, regenerated daily — the file's own
// "anibridge" field is its generation stamp). DECODED + STRUCTURALLY
// VALIDATED 2026-11-07: rows `[anilistId, format, tuples[]]`, tuple
// `[kind(0=tmdb movie,1=tmdb tv), tmdbId, tmdbSeason, "absEpRange"]` where
// absEpRange = the ANILIST ABSOLUTE episode span that TMDB season covers
// ("1-61" closed, "1089-" open for ongoing). VALIDATION: One Piece (AniList
// 21 → TMDB 37854) S1-S21 — every TMDB season episode_count equals the
// bridge span exactly (21/21); Naruto (20 → 46260) S1-S4 same. The decode
// law: TMDB S<season>E<ep> → AniList absolute ep = rangeStart + (ep - 1).
// The anilist wire accepts the ABSOLUTE episode directly (measured:
// {platform:'anilist', id:'21', episode:892} plans kyoto/tokyo/hokkaido/fuji
// and POST→open returns real One Piece Wano-arc masters). ~1193/9989 tuples
// carry drifted sub-ranges (">"/"|"/"," shapes) — SKIPPED honestly rather
// than risk wrong-episode streams; (tmdb,season) collisions (96) prefer the
// candidate matching the AniList GraphQL hit. Season-1 shows without a
// bridge entry keep the v1 honesty gate (S1 = AniList ep N exactly).

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { withRetryOnEmpty } from './nuvioHelpers.js';

const SOURCES_ORIGIN = 'https://providers.nexa.mov';
const PLAYLIST_URL = `${SOURCES_ORIGIN}/v1/playlist`;
const RUNTIME_URL = `${SOURCES_ORIGIN}/v1/runtime.json`;
const NEXA_REFERER = 'https://nexa.mov/';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const RUNTIME_POLL_MS = 10 * 60 * 1000;   // runtime.json freshness poll
const RUNTIME_FETCH_TIMEOUT = 10_000;     // module/wasm update fetch cap
const PLAN_POST_TIMEOUT = 8_000;          // per-envelope playlist POST cap
const MASTER_PROBE_TIMEOUT = 6_000;       // per-master quality probe cap
const RESULT_TTL_MS = 5 * 60 * 1000;      // token-bound payload URLs
const ANILIST_TTL_MS = 24 * 60 * 60 * 1000;
const UPDATE_CACHE_DIR = '/tmp/nexa-runtime';

// ── provider runtime loader (vendored + self-updating, ABI-aware — Task 520) ─
// The site's plane moved to ABI 3 (measured 2026-11-10: runtime.json →
// { abi:3, configVersion:34, wasm sources.b74604fb.wasm }; the old abi-2
// envelopes now answer 400 BAD_ENVELOPE from every egress). The abi-3
// contract adds a SESSION: inst.handshake(ticket) → sealed bytes → POST
// /v1/session → 200 response bytes → inst.accept(bytes) → plan() armed.
// The playlist POST itself keeps the same shape (octet-stream envelope,
// origin+referer), answers 200 open-bytes / 401 session-expired / 409
// version-bump / 404 NO_STREAM / 502 upstream / 429 rate-limit, and
// inst.open(ENTRY, bytes) now takes the whole planned entry (abi-2 took the
// bare codename). The instance no longer exposes configVersion() — the
// runtime.json value is authoritative. Decoded from the site's own host
// chunk (ZAvKPKWu.js) + verified end-to-end from Node: handshake(null) →
// session 200/92B → accept → plan 9 servers → open real/placeholder.
let runtimeState = null; // { inst, abi, configVersion, checkedAt }
let runtimeRefresh = null; // in-flight refresh promise (single-flight)

function runtimeFetch(url, timeout, asBuffer = false) {
  return fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'user-agent': BROWSER_UA },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return asBuffer ? Buffer.from(await r.arrayBuffer()) : await r.text();
  });
}

async function instantiateModule(mjsPath, wasmBytes) {
  const mod = await import(pathToFileURL(mjsPath).href);
  const init = mod.default;
  if (typeof init !== 'function') throw new Error('nexa runtime: no default init');
  const inst = await init({ wasmBinary: wasmBytes });
  if (typeof inst?.plan !== 'function' || typeof inst?.open !== 'function') {
    throw new Error('nexa runtime: bad instance shape');
  }
  return inst;
}

/* Task 520: the abi-3 session law. Establish (or re-establish after a 401)
   exactly the way the site's host does: handshake(null) — the ticket is a
   puzzle artifact the site itself passes as null when absent — POST the
   sealed bytes to /v1/session, feed the 200 body to inst.accept(). Returns
   true only when hasSession() confirms. Never throws. */
async function ensureSession(inst) {
  try {
    if (typeof inst.hasSession === 'function' && inst.hasSession()) return true;
    if (typeof inst.handshake !== 'function' || typeof inst.accept !== 'function') return false;
    const sealed = await inst.handshake(null);
    const res = await fetch(`${SOURCES_ORIGIN}/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(sealed),
      signal: AbortSignal.timeout(PLAN_POST_TIMEOUT + 7_000),
    });
    if (res.status !== 200) {
      console.log(`[nexa] session POST ${res.status} — lanes will answer 401 until it recovers`);
      return false;
    }
    const ok = inst.accept(new Uint8Array(await res.arrayBuffer())) === true;
    if (!ok) console.log('[nexa] session accept rejected — plane refused this client handshake');
    return ok;
  } catch (e) {
    console.log(`[nexa] session establish failed (${e?.message || e})`);
    return false;
  }
}

async function loadRuntime(force = false) {
  const now = Date.now();
  if (!force && runtimeState && now - runtimeState.checkedAt < RUNTIME_POLL_MS) {
    return runtimeState;
  }
  if (runtimeRefresh) return runtimeRefresh;
  runtimeRefresh = (async () => {
    try {
      const cfg = await runtimeFetch(RUNTIME_URL, 5_000).then((t) => JSON.parse(t));
      const cv = Number(cfg?.configVersion);
      const abi = Number(cfg?.abi);
      // Task 520: freshness now keys on configVersion AND abi (the site bumps
      // abi when the wire contract itself moves — exactly what broke v1).
      const fresh = Number.isFinite(cv) && (!runtimeState || cv !== runtimeState.configVersion || (Number.isFinite(abi) && abi !== runtimeState.abi));
      if (!force && runtimeState && !fresh) {
        runtimeState.checkedAt = now;
        return runtimeState;
      }
      if (fresh && typeof cfg.moduleUrl === 'string' && typeof cfg.wasmUrl === 'string') {
        // Site published a NEW runtime — fetch it into a versioned /tmp slot
        // (fresh filename → fresh ESM import; the vendored pair stays the
        // deploy-safe fallback). Any failure here keeps the current state.
        try {
          fs.mkdirSync(UPDATE_CACHE_DIR, { recursive: true });
          const base = `${UPDATE_CACHE_DIR}/sources-${cv}-${abi}`;
          const [mjs, wasm] = await Promise.all([
            runtimeFetch(`${SOURCES_ORIGIN}${cfg.moduleUrl}`, RUNTIME_FETCH_TIMEOUT),
            runtimeFetch(`${SOURCES_ORIGIN}${cfg.wasmUrl}`, RUNTIME_FETCH_TIMEOUT, true),
          ]);
          fs.writeFileSync(`${base}.mjs`, mjs);
          fs.writeFileSync(`${base}.wasm`, wasm);
          const inst = await instantiateModule(`${base}.mjs`, wasm);
          // Task 520: the instance must MATCH the plane's abi — an abi-2
          // module against an abi-3 plane is the exact BAD_ENVELOPE zero.
          const instAbi = Number.isFinite(typeof inst.sourcesAbi === 'function' ? Number(inst.sourcesAbi()) : NaN) ? Number(inst.sourcesAbi()) : abi;
          if (Number.isFinite(abi) && instAbi !== abi) throw new Error(`module sourcesAbi=${instAbi} != plane abi=${abi}`);
          if (typeof inst.hasSession === 'function') await ensureSession(inst);
          pruneUpdateCache(cv);
          runtimeState = { inst, abi: Number.isFinite(abi) ? abi : instAbi, configVersion: cv, checkedAt: now };
          console.log(`[nexa] runtime v${cv} (abi ${runtimeState.abi}) loaded + ${runtimeState.inst.hasSession?.() ? 'session armed' : 'session pending'}`);
          return runtimeState;
        } catch (e) {
          console.log(`[nexa] runtime update to v${cv} failed (${e?.message || e}); keeping current`);
        }
      }
    } catch {
      // runtime.json unreachable — fall through to the current/vendored state
    }
    if (!runtimeState) {
      // First boot (or every path above failed): the vendored abi-3 pair.
      // The session needs the plane anyway — if the CDN is unreachable at
      // boot the lanes log honest 401s and resolveOne retries the session.
      const wasmPath = new URL('../vendor/nexa/sources.b74604fb.wasm', import.meta.url);
      const inst = await instantiateModule(
        new URL('../vendor/nexa/sources.mjs', import.meta.url).pathname,
        fs.readFileSync(wasmPath),
      );
      await ensureSession(inst);
      runtimeState = { inst, abi: Number(inst.sourcesAbi?.()) || 3, configVersion: 0, checkedAt: now };
      console.log(`[nexa] vendored runtime (abi ${runtimeState.abi}) booted, session ${inst.hasSession?.() ? 'armed' : 'pending'}`);
    } else {
      runtimeState.checkedAt = now;
    }
    return runtimeState;
  })().finally(() => { runtimeRefresh = null; });
  return runtimeRefresh;
}

function pruneUpdateCache(keepVersion) {
  try {
    for (const f of fs.readdirSync(UPDATE_CACHE_DIR)) {
      const m = /^sources-(\d+)(?:-\d+)?\.mjs$/.exec(f); // Task 520: names carry the abi too (sources-34-3.mjs)
      if (m && Number(m[1]) !== keepVersion) {
        const v = m[1];
        for (const ext of ['.mjs', '.wasm']) {
          try { fs.unlinkSync(`${UPDATE_CACHE_DIR}/sources-${v}${ext}`); } catch { }
        }
      }
    }
  } catch { }
}

// ── anilist title lookup (anime branch) ────────────────────────────────────
// graphql.anilist.co is the public AniList API (no key). The wire meta wants
// english/romaji/episodes/format — exactly what the search returns. Cached
// per title for 24h (module-level, bounded).

const anilistCache = new Map(); // title → { id, english, romaji, episodes, format, ts }
const ANILIST_GRAPHQL = 'https://graphql.anilist.co';

async function anilistLookup(title, wantMovie = false) {
  const cached = anilistCache.get(`${wantMovie ? 'm' : 't'}:${title}`);
  if (cached && Date.now() - cached.ts < ANILIST_TTL_MS) return cached;
  if (anilistCache.size > 200) anilistCache.clear();
  try {
    const q = 'query($s:String){Page(perPage:5){media(search:$s,type:ANIME,sort:SEARCH_MATCH){id title{romaji english} episodes format}}}';
    const res = await fetch(ANILIST_GRAPHQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': BROWSER_UA },
      body: JSON.stringify({ query: q, variables: { s: title } }),
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    const mediaList = (d?.data?.Page?.media || []).filter((m) => m?.id);
    // Format-appropriate pick: a TV-series hit first would poison a movie
    // lookup (and vice versa) — the entry drives which content resolves.
    const want = wantMovie ? 'MOVIE' : 'TV';
    const media = mediaList.find((m) => m.format === want) || mediaList[0] || null;
    if (!media) { anilistCache.set(`${wantMovie ? 'm' : 't'}:${title}`, null); return null; }
    const out = {
      id: String(media.id),
      english: media.title?.english || undefined,
      romaji: media.title?.romaji || undefined,
      episodes: Number.isFinite(media.episodes) ? media.episodes : undefined,
      format: typeof media.format === 'string' ? media.format : undefined,
      ts: Date.now(),
    };
    anilistCache.set(`${wantMovie ? 'm' : 't'}:${title}`, out);
    return out;
  } catch {
    return null;
  }
}

// ── anibridge mapping (r3: TMDB season/episode → AniList absolute episode) ──
// backend.nexa.mov/v1/mapping/anilist-tmdb — nexa's own bridge file (see the
// file header for the decoded schema). Cached 6h (the file regenerates
// daily), single-flight, ~300KB. Failure → null: multi-season anime then
// falls back to the v1 honesty gate instead of guessing.
const MAPPING_URL = 'https://backend.nexa.mov/v1/mapping/anilist-tmdb';
const MAPPING_TTL_MS = 6 * 60 * 60 * 1000;
const MAPPING_FETCH_TIMEOUT = 15_000;
let mappingState = null; // { index: Map, ts }
let mappingRefresh = null; // in-flight promise (single-flight)

function parseMappingRange(rng) {
  // simple-law only: "N" | "N-M" | "N-" (open-ended). Drifted sub-range
  // shapes (">"/"|"/",) return null — honest skip (wrong-episode risk).
  const m = /^(\d+)(?:-(\d+)?-?)?$/.exec(String(rng || '').trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] !== undefined && m[2] !== '' ? Number(m[2]) : Infinity;
  if (!Number.isFinite(start) || start < 1 || end < start) return null;
  return { start, end };
}

function buildMappingIndex(d) {
  const index = new Map(); // `${tmdbTvId}:${season}` → [{ anilistId, start, end }]
  for (const row of Array.isArray(d?.a) ? d.a : []) {
    const anilistId = Number(row?.[0]);
    if (!Number.isFinite(anilistId) || anilistId <= 0) continue;
    for (const t of Array.isArray(row?.[2]) ? row[2] : []) {
      // t = [kind, tmdbId, tmdbSeason, absEpRange]; kind 1 = TMDB TV
      if (Number(t?.[0]) !== 1) continue;
      const tmdbId = Number(t?.[1]);
      const season = Number(t?.[2]);
      const rng = parseMappingRange(t?.[3]);
      if (!Number.isFinite(tmdbId) || tmdbId <= 0 || !Number.isFinite(season) || !rng) continue;
      // specials (season 0) are not addressable via TMDB season requests
      // the resolver sees — index S≥1 only.
      if (season < 1) continue;
      const key = `${tmdbId}:${season}`;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push({ anilistId, start: rng.start, end: rng.end });
    }
  }
  return index;
}

async function loadMapping() {
  const now = Date.now();
  if (mappingState && now - mappingState.ts < MAPPING_TTL_MS) return mappingState.index;
  if (mappingRefresh) return mappingRefresh;
  mappingRefresh = (async () => {
    try {
      const res = await fetch(MAPPING_URL, {
        headers: { 'user-agent': BROWSER_UA, referer: NEXA_REFERER },
        signal: AbortSignal.timeout(MAPPING_FETCH_TIMEOUT),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      const index = buildMappingIndex(d);
      if (index.size > 0) {
        mappingState = { index, ts: now };
        console.log(`[nexa] anibridge mapping loaded: ${index.size} (tmdb,season) keys`);
      }
    } catch (e) {
      console.log(`[nexa] anibridge mapping fetch failed (${e?.message || e}) — v1 honesty gate stays`);
    }
    return mappingState ? mappingState.index : null;
  })().finally(() => { mappingRefresh = null; });
  return mappingRefresh;
}

// Resolve (tmdbTvId, season, episode) → { anilistId, absEpisode } via the
// bridge, or null (honest miss). Collisions prefer the AniList id the title
// search already matched.
function mapToAbsolute(index, tmdbNum, season, episode, preferAnilistId) {
  if (!index || !Number.isFinite(tmdbNum) || !Number.isFinite(season) || !Number.isFinite(episode)) return null;
  const cands = index.get(`${tmdbNum}:${season}`);
  if (!Array.isArray(cands) || !cands.length) return null;
  const cand = (preferAnilistId && cands.find((c) => c.anilistId === preferAnilistId)) || cands[0];
  if (episode < 1) return null;
  if (Number.isFinite(cand.end) && cand.start + episode - 1 > cand.end) return null;
  return { anilistId: cand.anilistId, absEpisode: cand.start + episode - 1 };
}

// r3: anilist lookup by id (the anibridge points at an AniList id the title
// search may not have returned — fetch its meta for the wire query). Same
// cache, `i:<id>` keys.
async function anilistLookupById(id) {
  const key = `i:${id}`;
  const cached = anilistCache.get(key);
  if (cached && Date.now() - cached.ts < ANILIST_TTL_MS) return cached;
  if (anilistCache.size > 200) anilistCache.clear();
  try {
    const q = 'query($id:Int){Media(id:$id,type:ANIME){id title{romaji english} episodes format}}';
    const res = await fetch(ANILIST_GRAPHQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': BROWSER_UA },
      body: JSON.stringify({ query: q, variables: { id: Number(id) } }),
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    const media = d?.data?.Media;
    if (!media?.id) { anilistCache.set(key, null); return null; }
    const out = {
      id: String(media.id),
      english: media.title?.english || undefined,
      romaji: media.title?.romaji || undefined,
      episodes: Number.isFinite(media.episodes) ? media.episodes : undefined,
      format: typeof media.format === 'string' ? media.format : undefined,
      ts: Date.now(),
    };
    anilistCache.set(key, out);
    return out;
  } catch {
    return null;
  }
}

// Anime detection: TMDB details (Animation genre + Japanese original
// language) — the same gate the resolver's isAnimeTitle uses. One bounded
// details fetch per title, cached 6h in a bounded module map.
const animeFlagCache = new Map(); // `${type}:${tmdbId}` → { isAnime, ts }
const ANIME_FLAG_TTL = 6 * 60 * 60 * 1000;

async function detectAnime(ctx, fetcher, type, tmdbNum) {
  const key = `${type}:${tmdbNum}`;
  const cached = animeFlagCache.get(key);
  if (cached && Date.now() - cached.ts < ANIME_FLAG_TTL) return cached.isAnime;
  if (animeFlagCache.size > 400) animeFlagCache.clear();
  try {
    const { TMDB_PRIMARY } = await import('../utils/site-secrets.cjs');
    const base = type === 'series'
      ? `https://api.themoviedb.org/3/tv/${tmdbNum}`
      : `https://api.themoviedb.org/3/movie/${tmdbNum}`;
    const details = await fetcher.json(ctx, new URL(`${base}?api_key=${TMDB_PRIMARY}`));
    const isAnime = Array.isArray(details?.genres) && details.genres.some((g) => Number(g?.id) === 16)
      && details.original_language === 'ja';
    animeFlagCache.set(key, { isAnime, ts: Date.now() });
    return isAnime;
  } catch {
    return false;
  }
}

// ── playlist resolution ─────────────────────────────────────────────────────

async function postEnvelope(envelope, timeout = PLAN_POST_TIMEOUT) {
  const res = await fetch(PLAYLIST_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: envelope,
    signal: AbortSignal.timeout(timeout),
  });
  return res;
}

// Width-driven ladder mapping — nexa scope-cropped masters (1920x802 Dune
// class, 2592x1080 scope) must map by WIDTH like Dexter's (w>=3400 → 2160).
function heightFromResolution(w, h) {
  if (!w || !h) return undefined;
  if (w >= 3400) return 2160;
  if (w >= 1800) return 1080;
  if (w >= 1150) return 720;
  return 480;
}

// Probe a resolved stream's master playlist for the quality ladder + embedded
// track counts (badges + honest descriptions). Never throws — a failed probe
// ships the card unlabeled rather than dropping a working stream.
async function probeMaster(stream) {
  try {
    const res = await fetch(stream.url, {
      headers: { 'user-agent': BROWSER_UA, referer: NEXA_REFERER, ...(stream.headers || {}) },
      signal: AbortSignal.timeout(MASTER_PROBE_TIMEOUT),
    });
    if (!res.ok) return null;
    const body = await res.text();
    if (!body.trim().startsWith('#EXTM3U')) return null;
    let maxW = 0, maxH = 0, subs = 0, audio = 0;
    for (const m of body.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
      const w = Number(m[1]), h = Number(m[2]);
      if (w > maxW) { maxW = w; maxH = h; }
    }
    subs = (body.match(/TYPE=SUBTITLES/g) || []).length;
    audio = (body.match(/TYPE=AUDIO/g) || []).length;
    return { height: heightFromResolution(maxW, maxH), subs, audio };
  } catch {
    return null;
  }
}

export class Nexa extends Source {
  constructor(fetcher) {
    super();
    this.id = 'nexa';
    this.label = 'Nexa';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://nexa.mov';
    this.fetcher = fetcher;
    this.ttl = RESULT_TTL_MS; // payload URLs are token-bound — short refresh
    this.tags = ['HLS', '4K', 'Multi-Audio', 'Subtitles', 'Anime'];
    this.animeOnly = false;
    this.usesNuvioExtractor = true; // registry self-registers (Task 110)
  }

  // Task 597: Task-416 probeNote lane. MEASURED 2026-11-19: every server lane
  // (orion/onyx/nova/flux/sylver) served the banned placeholder — the
  // upstream IP-ban window that has flapped all along. Honest note only;
  // the verdict math is untouched.
  probeNote() {
    return 'The upstream servers are refusing the addon\u2019s server IP in this window \u2014 auto-rechecks every sweep and recovers on its own.';
  }

  async handleInternal(ctx, type, id) {
    const hostUrl = ctx.hostUrl instanceof URL ? ctx.hostUrl : new URL(`https://${ctx.hostUrl}`);
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const season = isTv ? (tmdbId.season || 1) : undefined;
    const episode = isTv ? (tmdbId.episode || 1) : undefined;
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const { inst } = await loadRuntime();

    // ── plans: the tmdb-platform servers always run; the anilist anime
    // servers join for season-1 anime only (episode-drift honesty, see
    // the file header). plan() is local WASM — no network, no cost.
    // LATENCY SHAPE (Task 485, measured 19.8s → restructured): the anime
    // chain (TMDB details → AniList search) runs CONCURRENTLY with the
    // tmdb-platform envelope POSTs instead of gating them; the anilist
    // POSTs + dub lanes + master probes overlap the same window.
    const animeChain = detectAnime(ctx, this.fetcher, type, Number(tmdbId.id))
      .then(async (isAnime) => {
        if (!isAnime) return null;
        const al = await anilistLookup(name, !isTv);
        if (isTv) {
          // r3: multi-season absolute-episode drift via nexa's own anibridge
          // file. A bridge hit for (tmdbId, season) maps TMDB S<season>E<ep>
          // → AniList absolute ep — the wire accepts the absolute episode
          // directly (measured; see the file header). Meta rides the AniList
          // entry the bridge points at (GraphQL by id, cached).
          const index = await loadMapping();
          const mapped = mapToAbsolute(index, Number(tmdbId.id), season, episode, al ? Number(al.id) : undefined);
          if (mapped) {
            let alMeta = (al && Number(al.id) === mapped.anilistId) ? al : null;
            if (!alMeta) {
              try { alMeta = await anilistLookupById(mapped.anilistId); } catch { alMeta = null; }
            }
            const alQuery = { platform: 'anilist', id: String(mapped.anilistId), title, episode: mapped.absEpisode };
            alQuery.meta = {
              ...(alMeta?.english ? { english: alMeta.english } : {}),
              ...(alMeta?.romaji ? { romaji: alMeta.romaji } : {}),
              ...(alMeta?.episodes ? { episodes: alMeta.episodes } : {}),
              ...(alMeta?.format ? { format: alMeta.format } : {}),
            };
            return alQuery;
          }
          // No bridge entry — the v1 honesty gate: season-1 only, where TMDB
          // S1E<N> = AniList ep N exactly.
          if (!(season === 1 && episode <= (al?.episodes || 999))) return null;
          const alQuery = { platform: 'anilist', id: al.id, title };
          alQuery.season = 1;
          alQuery.episode = episode;
          alQuery.meta = {
            ...(al.english ? { english: al.english } : {}),
            ...(al.romaji ? { romaji: al.romaji } : {}),
            ...(al.episodes ? { episodes: al.episodes } : {}),
            ...(al.format ? { format: al.format } : {}),
          };
          return alQuery;
        }
        if (!al) return null;
        const alQuery = { platform: 'anilist', id: al.id, title };
        return alQuery;
      })
      .catch(() => null);

    const tmdbQuery = { platform: 'tmdb', id: String(tmdbId.id), title };
    if (isTv) { tmdbQuery.season = season; tmdbQuery.episode = episode; }

    // ── resolve planned servers (envelope POST → open) in parallel.
    const seen = new Set(); // codename|audio — dedupe across tmdb/anilist plans
    const resolved = [];
    // Task 488: the plane (measured live on runtime v35, Render's egress
    // 2026-11-07) answers banned/limited clients with HTTP 200 whose decrypted
    // url is a placeholder file under /nexa-banned/ — EVERY server, EVERY
    // title, the SAME url (the sandbox egress resolves real masters from the
    // identical envelopes, so it is an ip-level upstream ban, not an envelope
    // fault). Shipping the placeholder = N dead cards per title and the
    // monitor's static-content fingerprint then gates the whole source off
    // /stream. Detect the marker and treat the lane as failed: one spaced
    // re-plan/re-POST first (plan() is local WASM; the ban windows flap — the
    // monitor measured nexa up 10.8% of samples through the same ban), then
    // an honest skip so a banned window costs zero cards instead of dead ones.
    // Task 520: the plane moved to ABI 3 — resolveOne speaks the new wire
    // contract (401 session-expired → reset+handshake+retry; 409 → runtime
    // reload; open(ENTRY, bytes) takes the whole planned entry). Every lane's
    // outcome lands in the laneLedger so a zero result states WHY per server
    // (the old build swallowed per-lane failures silently — the owner's
    // "don't guess" law).
    const isBannedPlaceholder = (out) => Boolean(out?.url && String(out.url).includes('/nexa-banned/'));
    const openLane = (instRef, entry, bytes) =>
      (entry.header instanceof Uint8Array || entry.header)
        ? instRef.open(entry, bytes)   // abi≥3: whole entry (carries the 24B header)
        : instRef.open(entry.codename, bytes); // abi 2 heritage
    const resolveOne = async (instRef, q, entry) => {
      const res = await postEnvelope(entry.envelope);
      if (res.status === 401) {
        // session expired — reset + re-handshake + re-plan + retry once
        laneLedger.push(`${entry.codename}:401`);
        instRef.reset?.();
        if (!(await ensureSession(instRef))) return null;
        const retry = (() => { try { return instRef.plan(q).find((e) => e.codename === entry.codename); } catch { return null; } })();
        if (!retry) return null;
        const res2 = await postEnvelope(retry.envelope);
        if (res2.status !== 200) { laneLedger.push(`${entry.codename}:r${res2.status}`); return null; }
        const out = openLane(instRef, retry, new Uint8Array(await res2.arrayBuffer()));
        if (!out?.url || isBannedPlaceholder(out)) {
          if (out?.url) console.log(`[nexa] ${entry.codename} banned-placeholder after session retry — lane skipped`);
          laneLedger.push(`${entry.codename}:banned`);
          return null;
        }
        return { server: entry.codename, ...out };
      }
      if (res.status === 409) {
        // configVersion moved — refresh once and retry this entry
        laneLedger.push(`${entry.codename}:409`);
        const rt = await loadRuntime(true);
        const retry = (() => { try { return rt.inst.plan(q).find((e) => e.codename === entry.codename); } catch { return null; } })();
        if (!retry) return null;
        const res2 = await postEnvelope(retry.envelope);
        if (res2.status !== 200) { laneLedger.push(`${entry.codename}:r${res2.status}`); return null; }
        const out = openLane(rt.inst, retry, new Uint8Array(await res2.arrayBuffer()));
        if (!out?.url || isBannedPlaceholder(out)) {
          if (out?.url) console.log(`[nexa] ${entry.codename} banned-placeholder after 409 re-plan — lane skipped`);
          laneLedger.push(`${entry.codename}:banned`);
          return null;
        }
        return { server: entry.codename, ...out };
      }
      if (res.status !== 200) {
        laneLedger.push(`${entry.codename}:${res.status}`); // 404 NO_STREAM / 429 / 502 — per-server weather, logged not swallowed
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const out = openLane(instRef, entry, bytes);
      if (!out?.url) { laneLedger.push(`${entry.codename}:null`); return null; }
      if (isBannedPlaceholder(out)) {
        laneLedger.push(`${entry.codename}:banned`);
        await new Promise((r) => setTimeout(r, 1500)); // ride out the flap phase
        const retryEntry = (() => { try { return instRef.plan(q).find((e) => e.codename === entry.codename); } catch { return null; } })();
        if (retryEntry) {
          try {
            const res2 = await postEnvelope(retryEntry.envelope);
            if (res2.status === 200) {
              const out2 = instRef.open(entry.codename, new Uint8Array(await res2.arrayBuffer()));
              if (out2?.url && !isBannedPlaceholder(out2)) {
                console.log(`[nexa] ${entry.codename} recovered real master after placeholder retry`);
                return { server: entry.codename, ...out2 };
              }
            }
          } catch { /* fall through to the honest skip */ }
        }
        console.log(`[nexa] ${entry.codename} served the banned placeholder — lane skipped (upstream ip-ban window)`);
        return null;
      }
      return { server: entry.codename, ...out };
    };
    const laneLedger = []; // Task 520: per-lane verdicts ride the summary log
    const resolvePlan = async (q, instRef) => {
      let entries;
      try { entries = instRef.plan(q); } catch (e) {
        // abi-3 plan() throws without a session — one honest recovery attempt
        laneLedger.push(`plan:${String(e?.message || e).slice(0, 24)}`);
        if (await ensureSession(instRef)) {
          try { entries = instRef.plan(q); } catch { return; }
        } else return;
      }
      await Promise.all(entries.map(async (entry) => {
        try {
          const out = await resolveOne(instRef, q, entry);
          if (!out) return;
          const key = `${out.server}|${out.audio || ''}`;
          if (seen.has(key)) return;
          seen.add(key);
          resolved.push(out);
        } catch (e) {
          laneLedger.push(`${entry.codename}:err`); // per-server weather — skip, but SAY SO
        }
      }));
    };

    // Fire the tmdb-platform wave immediately; the anilist wave joins when
    // the anime chain (TMDB + AniList lookups) settles.
    const tmdbWave = resolvePlan(tmdbQuery, inst);
    const alQuery = await animeChain;
    const alWave = alQuery ? resolvePlan(alQuery, inst) : Promise.resolve();
    const plans = alQuery ? [alQuery, tmdbQuery] : [tmdbQuery];
    await Promise.all([tmdbWave, alWave]);
    if (!resolved.length) {
      // Task 520: NEVER silent — a zero result states why, per lane, so the
      // status page and debug probes can tell weather from breakage.
      console.log(`[nexa] ${type} ${title} → 0 card(s) — lanes: ${laneLedger.length ? laneLedger.join(' ') : 'none planned'}`);
      return [];
    }

    const catalogue = (() => { try { return inst.catalogue() || []; } catch { return []; } })();
    const serverNameOf = (codename) => {
      const c = catalogue.find((x) => x.codename === codename);
      const raw = c?.name || codename;
      return raw.replace(/[^\x20-\x7e]/g, '').trim() || codename; // strip emoji
    };
    const alPlan = plans.find((p) => p.platform === 'anilist');
    const isAnimeLane = Boolean(alPlan); // anilist plan exists ⇔ title is anime

    // ── dub lanes: anime sources expose audioOptions [{sub, dub}] — resolve
    // the dub variant as its own card. Dub POSTs complete BEFORE the master
    // probes are built so every shipped lane (sub AND dub) gets probed.
    // Task 488: dub POSTs ride resolveOne too, so the banned-placeholder
    // guard covers the dub lanes as well.
    const dubJobs = [];
    for (const r of resolved) {
      const opts = Array.isArray(r.audioOptions) ? r.audioOptions : [];
      const hasDub = opts.some((o) => o?.kind === 'dub' && o?.id);
      if (hasDub && r.audio !== 'dub' && alPlan) {
        dubJobs.push((async () => {
          try {
            const dq = { ...alPlan, audio: 'dub' };
            const entries = inst.plan(dq);
            const mine = entries.find((e) => e.codename === r.server);
            if (!mine) return;
            const out = await resolveOne(inst, dq, mine);
            if (out?.url) resolved.push({ ...out, audio: 'dub' });
          } catch { /* dub lane is best-effort */ }
        })());
      }
    }

    // ── master probes (quality ladder + embedded subs/audio counts). The
    // sub-lane probes run CONCURRENTLY with the dub POSTs; only the lanes
    // the dub wave added get a second (short) probe pass. Probes are
    // m3u8-only: a 'file'-format lane (fuji MP4) would otherwise be pulled
    // body-first into memory — those ship unlabeled.
    const isM3u8ish = (r) => r.format === 'hls' || /m3u8/i.test(r.url || '');
    const subProbesP = resolved.map((r) => (isM3u8ish(r) ? probeMaster(r) : Promise.resolve(null)));
    await Promise.all(dubJobs);
    const dubCount = resolved.length - subProbesP.length;
    const dubProbesP = dubCount > 0
      ? resolved.slice(subProbesP.length).map((r) => (isM3u8ish(r) ? probeMaster(r) : Promise.resolve(null)))
      : [];
    const probed = [...(await Promise.all(subProbesP)), ...(await Promise.all(dubProbesP))];

    const results = [];
    const shipped = new Set(); // server|audio — a second resolution of the same lane is noise
    for (let i = 0; i < resolved.length; i++) {
      const r = resolved[i];
      const key = `${r.server}|${r.audio || ''}`;
      if (shipped.has(key)) continue;
      shipped.add(key);
      const probe = probed[i];
      const isHls = isM3u8ish(r);
      if (!isHls) {
        // Task 486 r2: 'file'-format lanes (fuji MP4 via indiacdn.sbs/mp4-proxy
        // — and MEASURED on Render's egress 2026-11-07: ANY server can answer
        // format:'file' for datacenter IPs while the same query answers hls
        // elsewhere) were skipped in v1 because the buffered /proxy rewrite
        // path caps bodies at 12MB and raw URLs can't carry the Referer on
        // header-ignoring clients. MEASURED playable: the same URL with
        // Referer + Range answers 206 video/mp4 (ftyp verified from the
        // sandbox). Ship the lane as a /proxy wrap WITHOUT hls=1 — the proxy's
        // STREAMING path relays it unbuffered with Referer + Range passthrough
        // (no body cap), exactly the shape every other MP4 card uses.
        const proxiedFile = new URL('/proxy', hostUrl);
        proxiedFile.searchParams.set('url', r.url);
        proxiedFile.searchParams.set('referer', NEXA_REFERER);
        const isDubF = r.audio === 'dub';
        const audioLabelF = (Array.isArray(r.audioOptions) && r.audioOptions.length > 1) || (isTv && isAnimeLane)
          ? (isDubF ? 'DUB (English)' : 'SUB (Japanese audio)')
          : '';
        const bitsF = ['Nexa', serverNameOf(r.server)];
        if (audioLabelF) bitsF.push(audioLabelF);
        const tF = `${title} — ${bitsF.join(' ')}`;
        const descF = [`Nexa ${serverNameOf(r.server)} cloud server`, 'MP4 direct'];
        const countryCodesF = isDubF
          ? [CountryCode.multi, CountryCode.en]
          : (isTv && isAnimeLane && audioLabelF)
            ? [CountryCode.multi, CountryCode.ja]
            : [CountryCode.multi, CountryCode.en];
        results.push({
          url: proxiedFile,
          format: Format.mp4,
          meta: {
            countryCodes: countryCodesF,
            // Task 498: profile face (the movie else-branch [multi, en] is a guess;
            // the audio lane labels ride in the title) — §10 replaces extras with
            // real release-text tokens
            staticAudioFace: true,
            title: tF,
            description: descF.join(' · '),
            sourceId: this.id,
            sourceLabel: this.label,
            serverName: `${serverNameOf(r.server)}${audioLabelF ? ` · ${isDubF ? 'DUB' : 'SUB'}` : ''}`,
            nuvioProvider: true,
          },
        });
        console.log(`[nexa] shipping ${r.server} file-format lane via streaming proxy (MP4)`);
        continue;
      }
      const isDub = r.audio === 'dub';
      const resLabel = probe?.height >= 2160 ? '4K' : probe?.height ? `${probe.height}p` : '';
      const audioLabel = (Array.isArray(r.audioOptions) && r.audioOptions.length > 1) || isTv && isAnimeLane
        ? (isDub ? 'DUB (English)' : 'SUB (Japanese audio)')
        : '';
      const serverName = `${serverNameOf(r.server)}${audioLabel ? ` · ${isDub ? 'DUB' : 'SUB'}` : ''}`;
      const bits = ['Nexa', serverNameOf(r.server)];
      if (audioLabel) bits.push(audioLabel);
      if (resLabel) bits.push(resLabel);
      const t = `${title} — ${bits.join(' ')}`;
      const descParts = [`Nexa ${serverNameOf(r.server)} cloud server`];
      if (resLabel) descParts.push(`up to ${resLabel}`);
      if (probe?.subs) descParts.push(`${probe.subs} embedded subtitle track(s)`);
      if (probe?.audio) descParts.push(`${probe.audio} audio group(s)`);
      const countryCodes = isDub
        ? [CountryCode.multi, CountryCode.en]
        : (isTv && isAnimeLane && audioLabel)
          ? [CountryCode.multi, CountryCode.ja]
          : [CountryCode.multi, CountryCode.en];
      // Task-60 Atlantic pattern — SELF-PROXIED card URL with the Referer +
      // hls=1 baked into the query (NuvioExtractor ships self-proxied URLs
      // unchanged). Why hls=1 is REQUIRED here (production-walk proven,
      // Task 485): nova's tree paths (/cdn-m3u8?payload=…, segments disguised
      // as /cdn-m3u8/<x>.png) match NO m3u8 URL pattern, and the /proxy
      // buffered-rewrite branch propagates the hls=1 marker onto children
      // only when the incoming request carried it — without it the variant
      // playlists relay UNREWRITTEN and the player fetches bare absolute
      // .png segments → CF 403 ("error code: 1010") on every segment.
      // hls=1 marks every child: variant playlists take the buffered+rewrite
      // path (pattern-independent), segments pass through with the Referer.
      const proxied = new URL('/proxy', hostUrl);
      proxied.searchParams.set('url', r.url);
      proxied.searchParams.set('referer', NEXA_REFERER);
      proxied.searchParams.set('hls', '1');
      results.push({
        url: proxied,
        format: Format.hls,
        meta: {
          countryCodes,
          // Task 498: profile face — §10 replaces extras with real release-text
          // tokens (audio lane labels ride in the title; measured original-audio
          // faces reconstruct identically, the movie [multi, en] guess gets fixed)
          staticAudioFace: true,
          title: t,
          description: descParts.join(' · '),
          sourceId: this.id,
          sourceLabel: this.label,
          ...(probe?.height && { height: probe.height }),
          serverName,
          nuvioProvider: true,
        },
      });
    }
    console.log(`[nexa] ${type} ${title} → ${results.length} card(s) from ${resolved.length} resolved lane(s)${laneLedger.length ? ` — lanes: ${laneLedger.join(' ')}` : ''}`);
    return results;
  }
}
