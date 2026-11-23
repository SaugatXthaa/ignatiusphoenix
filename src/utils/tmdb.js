// src/utils/tmdb.js

import { NotFoundError, TooManyRequestsError } from '../error/index.js';
import { TMDB_PRIMARY } from './site-secrets.cjs';

const TMDB_API_KEY = TMDB_PRIMARY; // central registry — env TMDB_API_KEY override preserved (site-secrets.cjs)
const TMDB_ACCESS_TOKEN = process.env.TMDB_ACCESS_TOKEN || '';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';

const imdbTmdbMap = new Map();
const imdbTmdbTypeMap = new Map();  // tt id → true(tv) | false(movie) — Task 491 namespace law
const tmdbImdbMap = new Map();

// ---------------------------------------------------------------------------
// Task 63 — SYSTEMIC FIX: the "most sources return no streams" class.
//
// Every source calls getTmdbId/getTmdbNameAndYear independently. For a fresh
// Stremio request (ALWAYS a tt id) that meant ~71 concurrent TMDB /find calls
// for the SAME tt plus ~71 concurrent /{type}/{id} name lookups — TMDB
// rate-limits the burst (429 → TooManyRequestsError → source returns []),
// the first resolve lands 0-10 cards, each source then caches that empty
// result for its 5-10min TTL, and every refresh inside the TTL replays the
// zero ("only few 10 sources are returning streams" / "most sources show
// nothing"). Production proof: /stream/series/tt9174598:1:1 → 0 cards
// (all 71 sources count=0, durationMs=1 — cache replay) while the same title
// via tmdb:93405:1:1 (NO /find needed) landed 10 cards in the same minute.
//
// Three changes, all inside this module so every source benefits at once:
//   1. IN-FLIGHT DEDUP — one shared promise per unique lookup key. 71 sources
//      awaiting the same tt now produce ONE upstream call.
//   2. SUCCESS CACHE for name/year lookups (TMDB details are static; 1h TTL,
//      size-capped) — repeat resolves stop re-hitting TMDB entirely.
//   3. 429-AWARE RETRY in tmdbFetch (honor Retry-After capped at 1.2s, two
//      attempts) so a single stray 429 no longer kills a source's resolve.
// A REAL NotFound (response received, no mapping) is cached for 10 minutes —
// wrong/fake ids stop re-bursting; transient network/429 throws are NOT
// cached, so recovery is immediate on the next request.
// ---------------------------------------------------------------------------

const inflightFind = new Map();   // tt id → Promise<numeric id>
const inflightExtIds = new Map(); // tmdb id → Promise<imdb id>
const inflightName = new Map();   // `${type}:${id}:${lang}` → Promise<[name, year]>
const nameYearCache = new Map();  // same key → { value, ts }
const notFoundCache = new Map();  // lookup key → ts
const CACHE_TTL = 60 * 60 * 1000;          // 1h success cache
const NOT_FOUND_TTL = 10 * 60 * 1000;      // 10min negative mapping cache
const MAX_MAP = 600;

function mapSetCapped(map, key, value) {
  if (map.size >= MAX_MAP) {
    const firstKey = map.keys().next().value;
    map.delete(firstKey);
  }
  map.set(key, value);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const tmdbFetch = async (fetcher, ctx, path, searchParams = {}) => {
  const url = new URL(`${TMDB_BASE_URL}${path}`);

  // Use Bearer token if available, otherwise api_key
  const headers = {};
  if (TMDB_ACCESS_TOKEN) {
    headers['Authorization'] = `Bearer ${TMDB_ACCESS_TOKEN}`;
  } else if (TMDB_API_KEY) {
    url.searchParams.set('api_key', TMDB_API_KEY);
  } else {
    throw new NotFoundError('TMDB API key not configured');
  }

  for (const [k, v] of Object.entries(searchParams)) {
    if (v) url.searchParams.set(k, v);
  }

  // 429-aware retry: TMDB rate windows are short; two attempts with a small
  // backoff ride out the burst class without blocking sources for long.
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(600);
    try {
      return await fetcher.json(ctx, url, { headers });
    } catch (e) {
      lastErr = e;
      const isRate = e instanceof TooManyRequestsError || e?.constructor?.name === 'TooManyRequestsError';
      if (!isRate) throw e;
      const ra = Number(e?.retryAfterMs || e?.retryAfter || 0);
      if (ra > 0 && ra < 1200) await sleep(ra);
    }
  }
  throw lastErr;
};

export const getTmdbIdFromImdbId = async (fetcher, ctx, imdbId) => {
  if (imdbTmdbMap.has(imdbId.id)) {
    // Task 491: carry the discovered tv-ness so name lookups pick the right
    // id namespace (a bare-tt series must not read the movie namespace —
    // TMDB movie 94997 is "A Thousand and One Erotic Nights", tv 94997 is
    // House of the Dragon: the numeric namespaces COLLIDE). Unknown type
    // (legacy cache rows) → undefined → callers fall back to the season gate.
    return { id: imdbTmdbMap.get(imdbId.id), season: imdbId.season, episode: imdbId.episode, isTv: imdbTmdbTypeMap.get(imdbId.id) };
  }
  const nfKey = `find:${imdbId.id}`;
  const nfTs = notFoundCache.get(nfKey);
  if (nfTs && Date.now() - nfTs < NOT_FOUND_TTL) {
    throw new NotFoundError(`Could not get TMDB ID of IMDb ID "${imdbId.id}"`);
  }
  // In-flight dedup: all sources awaiting this tt share ONE /find call.
  let p = inflightFind.get(imdbId.id);
  if (!p) {
    p = (async () => {
      const response = await tmdbFetch(fetcher, ctx, `/find/${imdbId.id}`, { external_source: 'imdb_id' });
      // Task 178: an IMDb id maps to exactly ONE TMDB entry, but the legacy
      // pick was type-gated on `season` — season-less callers (the /debug/subs
      // route, getTmdbId with a bare tt) read movie_results for a SERIES,
      // got NotFound and wrote the shared 10-min notFoundCache entry, which
      // then poisoned EVERY later season-ful request for that title
      // (measured: one tt22248376 debug probe → 0 streams for Frieren for
      // 10 minutes). tv_results is empty for movies and movie_results is
      // empty for series, so "tv first, then movie" is correct for all three
      // shapes (movie / series+season / bare series) with zero ambiguity.
      // Task 491: the picked id's NAMESPACE (tv vs movie) is recorded too —
      // the season gate in getTmdbNameAndYear reads movie details for bare
      // tt series ids and surfaces a colliding movie's name/year (measured
      // prod: tt11198330 → "A Thousand and One Erotic Nights (1982)",
      // tt0903747 → "Mirror (1975)") — the streams still matched by id, but
      // every enriched card title was wrong for bare-tt series rounds.
      const tvId = response.tv_results?.[0]?.id;
      const mvId = response.movie_results?.[0]?.id;
      const id = tvId ?? mvId;
      if (!id) {
        mapSetCapped(notFoundCache, nfKey, Date.now());
        throw new NotFoundError(`Could not get TMDB ID of IMDb ID "${imdbId.id}"`);
      }
      mapSetCapped(imdbTmdbMap, imdbId.id, id);
      mapSetCapped(imdbTmdbTypeMap, imdbId.id, tvId != null);
      return id;
    })();
    const tracked = p.finally(() => inflightFind.delete(imdbId.id));
    tracked.catch(() => {}); // cleanup chain must NEVER become an unhandled rejection (Node 24 kills the process)
    inflightFind.set(imdbId.id, tracked);
    p = tracked;
  }
  const id = await p;
  return { id, season: imdbId.season, episode: imdbId.episode, isTv: imdbTmdbTypeMap.get(imdbId.id) };
};

export const getImdbIdFromTmdbId = async (fetcher, ctx, tmdbId) => {
  if (tmdbImdbMap.has(tmdbId.id)) {
    return { id: tmdbImdbMap.get(tmdbId.id), season: tmdbId.season, episode: tmdbId.episode };
  }
  let p = inflightExtIds.get(tmdbId.id);
  if (!p) {
    p = (async () => {
      // Task 491: a bare numeric id (no season) assumed the MOVIE namespace —
      // the same collision class as the /find fix (tv 94997 ≠ movie 94997).
      // Movie first (season-ful ids are definitionally tv), then a tv
      // failover when the movie namespace has no imdb mapping.
      const type = tmdbId.season ? 'tv' : 'movie';
      let response = null;
      let imdb = null;
      try { response = await tmdbFetch(fetcher, ctx, `/${type}/${tmdbId.id}/external_ids`); imdb = response?.imdb_id || null; } catch { response = null; }
      if (!imdb && type === 'movie') {
        try { const tvRes = await tmdbFetch(fetcher, ctx, `/tv/${tmdbId.id}/external_ids`); imdb = tvRes?.imdb_id || null; } catch { imdb = null; }
      }
      mapSetCapped(tmdbImdbMap, tmdbId.id, imdb);
      return imdb;
    })();
    const tracked = p.finally(() => inflightExtIds.delete(tmdbId.id));
    tracked.catch(() => {}); // cleanup chain must NEVER become an unhandled rejection (Node 24 kills the process)
    inflightExtIds.set(tmdbId.id, tracked);
    p = tracked;
  }
  const imdb = await p;
  return { id: imdb, season: tmdbId.season, episode: tmdbId.episode };
};

export const getTmdbNameAndYear = async (fetcher, ctx, tmdbId, language) => {
  // Task 491: the isTv hint from getTmdbIdFromImdbId beats the season gate —
  // a bare-tt series id (no :s:e) resolved the correct TV id but then read
  // the MOVIE namespace here and surfaced a colliding movie's name/year
  // (measured prod: tt11198330 → "A Thousand and One Erotic Nights (1982)",
  // tt0903747 → "Mirror (1975)"). Season-ful and movie shapes unchanged.
  const type = (tmdbId.isTv || tmdbId.season) ? 'tv' : 'movie';
  const key = `${type}:${tmdbId.id}:${language || ''}`;
  const cached = nameYearCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.value;

  let p = inflightName.get(key);
  if (!p) {
    p = (async () => {
      const details = await tmdbFetch(fetcher, ctx, `/${type}/${tmdbId.id}`, { language });
      const value = tmdbId.season
        ? [details.name, new Date(details.first_air_date).getFullYear(), details.original_name]
        : [details.title, new Date(details.release_date).getFullYear(), details.original_title];
      mapSetCapped(nameYearCache, key, { value, ts: Date.now() });
      return value;
    })();
    const tracked = p.finally(() => inflightName.delete(key));
    tracked.catch(() => {}); // cleanup chain must NEVER become an unhandled rejection (Node 24 kills the process)
    inflightName.set(key, tracked);
    p = tracked;
  }
  return p;
};

// ---------------------------------------------------------------------------
// Task 416c — REAL RUNTIME for the honest bitrate/size estimates (user:
// "make every sources return with sizes and bitrates (like 20mbps, 7.5mbps)").
// A direct file's bytes ÷ runtime = its true average bitrate; an HLS master's
// BANDWIDTH × runtime = its true byte footprint. Both need the title's REAL
// runtime — release names carry it only sometimes, so enrichMeta's title
// parse covers a minority of cards. This helper fetches it from TMDB
// (episode runtime for series — episodes vary; show fallback otherwise) and
// caches 24h: runtimes never change. Same dedup/cache discipline as the
// maps above; a null result is cached too (negatives stop re-bursting, the
// caller treats null as "no estimate this resolve" — fail-open).
// ---------------------------------------------------------------------------
const RUNTIME_TTL = 24 * 60 * 60 * 1000;
const runtimeCache = new Map();     // `${type}:${id}:${s}:${e}` → { value, ts }
const inflightRuntime = new Map();  // same key → Promise<minutes|null>

export const getRuntimeMinutes = async (fetcher, ctx, { tmdbId, season = null, episode = null } = {}) => {
  if (!tmdbId || !tmdbId.id) throw new NotFoundError('runtime: no tmdb id');
  const type = season != null ? 'tv' : 'movie';
  const key = `${type}:${tmdbId.id}:${season || 0}:${episode || 0}`;
  const cached = runtimeCache.get(key);
  if (cached && Date.now() - cached.ts < RUNTIME_TTL) {
    if (cached.value == null) throw new NotFoundError(`runtime: none for ${key}`);
    return cached.value;
  }
  let p = inflightRuntime.get(key);
  if (!p) {
    p = (async () => {
      let minutes = null;
      if (type === 'movie') {
        const d = await tmdbFetch(fetcher, ctx, `/movie/${tmdbId.id}`);
        minutes = Number(d?.runtime) > 0 ? Number(d.runtime) : null;
      } else {
        // Episode runtime first (a show's episodes genuinely vary); the show
        // detail's episode_run_time array is the fallback.
        try {
          const ep = await tmdbFetch(fetcher, ctx, `/tv/${tmdbId.id}/season/${season}/episode/${episode}`);
          minutes = Number(ep?.runtime) > 0 ? Number(ep.runtime) : null;
        } catch { /* episode fetch failed — show fallback below */ }
        if (!minutes) {
          const show = await tmdbFetch(fetcher, ctx, `/tv/${tmdbId.id}`);
          const arr = Array.isArray(show?.episode_run_time) ? show.episode_run_time : [];
          minutes = Number(arr[0]) > 0 ? Number(arr[0]) : null;
        }
      }
      mapSetCapped(runtimeCache, key, { value: minutes, ts: Date.now() });
      return minutes;
    })();
    const tracked = p.finally(() => inflightRuntime.delete(key));
    tracked.catch(() => {}); // cleanup chain must NEVER become an unhandled rejection (Node 24 kills the process)
    inflightRuntime.set(key, tracked);
    p = tracked;
  }
  const minutes = await p;
  if (minutes == null) throw new NotFoundError(`runtime: none for ${key}`);
  return minutes;
};

// ---------------------------------------------------------------------------
// Task 617 — CONTENT YEAR for the {stream.year} formatter token (owner:
// "make it return year in formats as well for movies series and anime series,
// as per my formatter it has year also but our formatter is not showing year
// in production … doraemon 2005 season 1 episode 1, its not showing the
// year"). enrichMeta stamps meta.year ONLY from the parsed release name, so
// a card whose filename carries no year ("Doraemon S01E01 Hindi 1080p",
// HDHub4u/peckle/… episode files) shipped with NO {stream.year} while the
// same card in the app UI shows "2005" (the content's own year). This helper
// fetches the CONTENT year from TMDB — movie release_date year; TV show
// first_air_date year (the same year the catalog row and the app's detail
// page display, e.g. "Doraemon (2005)") — and caches 24h (years never
// change). Same dedup/negative-cache discipline as getRuntimeMinutes: null
// is cached too, the caller fills ONLY cards whose meta.year is still absent
// (fill-only — a filename-parsed year always wins; nothing overridden, and
// the adapter's stripTrailingAgreeingYear Task-460 law then applies to the
// filled year exactly like a parsed one). Data-driven, zero hardcoding.
// ---------------------------------------------------------------------------
const YEAR_TTL = 24 * 60 * 60 * 1000;
const yearCache = new Map();     // `${type}:${id}` → { value, ts }
const inflightYear = new Map();  // same key → Promise<string|null>

export const getContentYear = async (fetcher, ctx, { tmdbId, type } = {}) => {
  if (!tmdbId || !tmdbId.id || !/^\d+$/.test(String(tmdbId.id))) throw new NotFoundError('year: no numeric tmdb id');
  const kind = type === 'series' ? 'tv' : 'movie';
  const key = `${kind}:${tmdbId.id}`;
  const cached = yearCache.get(key);
  if (cached && Date.now() - cached.ts < YEAR_TTL) {
    if (cached.value == null) throw new NotFoundError(`year: none for ${key}`);
    return cached.value;
  }
  let p = inflightYear.get(key);
  if (!p) {
    p = (async () => {
      let year = null;
      const d = kind === 'tv'
        ? await tmdbFetch(fetcher, ctx, `/tv/${tmdbId.id}`)
        : await tmdbFetch(fetcher, ctx, `/movie/${tmdbId.id}`);
      const iso = kind === 'tv' ? d?.first_air_date : d?.release_date;
      const m = typeof iso === 'string' ? iso.match(/(\d{4})/) : null;
      if (m) year = m[1];
      mapSetCapped(yearCache, key, { value: year, ts: Date.now() });
      return year;
    })();
    const tracked = p.finally(() => inflightYear.delete(key));
    tracked.catch(() => {}); // cleanup chain must NEVER become an unhandled rejection (Node 24 kills the process)
    inflightYear.set(key, tracked);
    p = tracked;
  }
  const year = await p;
  if (year == null) throw new NotFoundError(`year: none for ${key}`);
  return year;
};
