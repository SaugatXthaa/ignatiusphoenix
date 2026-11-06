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
// Episode-mapping honesty (v1 scope): the anilist branch is used ONLY for
// season-1 anime (TMDB season 1, episode ≤ the AniList entry's episode
// count) where TMDB S1E<N> = AniList ep N exactly. Multi-season TMDB anime
// (One Piece S21-style absolute-vs-season drift) stays on the tmdb-platform
// servers rather than risking wrong-episode streams — nexa's own
// anibridge mapping (/v1/mapping/anilist-tmdb) is the r2 candidate for that.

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

// ── provider runtime loader (vendored + self-updating) ─────────────────────
// The module instance is { sourcesAbi, configVersion, catalogue, plan, open }.
// plan()/open() are synchronous WASM calls (cheap, no network). The module
// import is cached per file URL; versioned filenames make an updated runtime
// a fresh import naturally.

let runtimeState = null; // { inst, configVersion, checkedAt }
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
      const fresh = Number.isFinite(cv) && (!runtimeState || cv !== runtimeState.configVersion);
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
          const base = `${UPDATE_CACHE_DIR}/sources-${cv}`;
          const [mjs, wasm] = await Promise.all([
            runtimeFetch(`${SOURCES_ORIGIN}${cfg.moduleUrl}`, RUNTIME_FETCH_TIMEOUT),
            runtimeFetch(`${SOURCES_ORIGIN}${cfg.wasmUrl}`, RUNTIME_FETCH_TIMEOUT, true),
          ]);
          fs.writeFileSync(`${base}.mjs`, mjs);
          fs.writeFileSync(`${base}.wasm`, wasm);
          const inst = await instantiateModule(`${base}.mjs`, wasm);
          pruneUpdateCache(cv);
          runtimeState = { inst, configVersion: cv, checkedAt: now };
          return runtimeState;
        } catch (e) {
          console.log(`[nexa] runtime update to v${cv} failed (${e?.message || e}); keeping current`);
        }
      }
    } catch {
      // runtime.json unreachable — fall through to the current/vendored state
    }
    if (!runtimeState) {
      // First boot (or every path above failed): the vendored pair. The
      // configVersion is read from the instance itself; runtime.json polling
      // still upgrades it on the next poll if the site moved ahead.
      const wasmPath = new URL('../vendor/nexa/sources.9f518ad2.wasm', import.meta.url);
      const inst = await instantiateModule(
        new URL('../vendor/nexa/sources.mjs', import.meta.url).pathname,
        fs.readFileSync(wasmPath),
      );
      runtimeState = { inst, configVersion: inst.configVersion?.() ?? 0, checkedAt: now };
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
      const m = /^sources-(\d+)\.mjs$/.exec(f);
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
        if (!al || (isTv && !(season === 1 && episode <= (al.episodes || 999)))) return null;
        const alQuery = { platform: 'anilist', id: al.id, title };
        if (isTv) {
          alQuery.season = 1;
          alQuery.episode = episode;
          alQuery.meta = {
            ...(al.english ? { english: al.english } : {}),
            ...(al.romaji ? { romaji: al.romaji } : {}),
            ...(al.episodes ? { episodes: al.episodes } : {}),
            ...(al.format ? { format: al.format } : {}),
          };
        }
        return alQuery;
      })
      .catch(() => null);

    const tmdbQuery = { platform: 'tmdb', id: String(tmdbId.id), title };
    if (isTv) { tmdbQuery.season = season; tmdbQuery.episode = episode; }

    // ── resolve planned servers (envelope POST → open) in parallel.
    const seen = new Set(); // codename|audio — dedupe across tmdb/anilist plans
    const resolved = [];
    const resolvePlan = async (q, instRef) => {
      let entries;
      try { entries = instRef.plan(q); } catch { return; }
      await Promise.all(entries.map(async (entry) => {
        try {
          const res = await postEnvelope(entry.envelope);
          if (res.status === 409) {
            // configVersion moved — refresh once and retry this entry
            const rt = await loadRuntime(true);
            const retry = (() => { try { return rt.inst.plan(q).find((e) => e.codename === entry.codename); } catch { return null; } })();
            if (!retry) return;
            const res2 = await postEnvelope(retry.envelope);
            if (res2.status !== 200) return;
            const out = rt.inst.open(entry.codename, new Uint8Array(await res2.arrayBuffer()));
            if (out?.url) resolved.push({ server: entry.codename, ...out });
            return;
          }
          if (res.status !== 200) return; // 404/502/429 = per-server weather
          const bytes = new Uint8Array(await res.arrayBuffer());
          const out = instRef.open(entry.codename, bytes);
          if (!out?.url) return;
          const key = `${entry.codename}|${out.audio || ''}`;
          if (seen.has(key)) return;
          seen.add(key);
          resolved.push({ server: entry.codename, ...out });
        } catch { /* per-server weather — skip */ }
      }));
    };

    // Fire the tmdb-platform wave immediately; the anilist wave joins when
    // the anime chain (TMDB + AniList lookups) settles.
    const tmdbWave = resolvePlan(tmdbQuery, inst);
    const alQuery = await animeChain;
    const alWave = alQuery ? resolvePlan(alQuery, inst) : Promise.resolve();
    const plans = alQuery ? [alQuery, tmdbQuery] : [tmdbQuery];
    await Promise.all([tmdbWave, alWave]);
    if (!resolved.length) return [];

    // ── dub lanes: anime sources expose audioOptions [{sub, dub}] — resolve
    // the dub variant as its own card. Dub POSTs complete BEFORE the master
    // probes are built so every shipped lane (sub AND dub) gets probed.
    const catalogue = (() => { try { return inst.catalogue() || []; } catch { return []; } })();
    const serverNameOf = (codename) => {
      const c = catalogue.find((x) => x.codename === codename);
      const raw = c?.name || codename;
      return raw.replace(/[^\x20-\x7e]/g, '').trim() || codename; // strip emoji
    };
    const alPlan = plans.find((p) => p.platform === 'anilist');
    const isAnimeLane = Boolean(alPlan); // anilist plan exists ⇔ title is anime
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
            const res = await postEnvelope(mine.envelope);
            if (res.status !== 200) return;
            const out = inst.open(r.server, new Uint8Array(await res.arrayBuffer()));
            if (out?.url) resolved.push({ server: r.server, ...out, audio: 'dub' });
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
        // 'file'-format lanes (fuji MP4 via indiacdn.sbs/mp4-proxy) — the
        // /proxy buffered rewrite path caps bodies at 12MB, so a feature-length
        // MP4 through it is a guaranteed 502; the raw-URL routes (direct +
        // proxyHeaders) can't carry the Referer on header-ignoring clients.
        // Skipped honestly in v1 (the lane is weather anyway: 404/502 most
        // probes); HLS lanes cover the fleet.
        console.log(`[nexa] skipping ${r.server} file-format lane (no header-safe route)`);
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
    console.log(`[nexa] ${type} ${title} → ${results.length} card(s) from ${resolved.length} resolved lane(s)`);
    return results;
  }
}
