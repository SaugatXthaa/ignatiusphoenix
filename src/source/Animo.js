// src/source/Animo.js
// zanix.tr (ex-4animo.xyz) — anime portal (movies + series, sub & dub)
//
// Task 285-r29 REPAIR (user: "Dial into the Animo/zanix.tr repair"). The
// Task 140 pipeline broke because the portal MOVED: 4animo.xyz now 301s to
// https://zanix.tr/ and the old api.kryzox.xyz search/episodes API is DEAD
// (ETIMEDOUT from multiple egresses, 2026-10-18). Every step below was
// re-probed live before writing a line:
//
//   1. TMDB metadata (repo utils) → title / original title / year
//      (+ season air-date year for S2+ matching).
//   2. Search: GET https://zanix.tr/ajax/search?keyword={q}
//      → {success:true, response:[{id, slug, title, alternativeTitle,
//         type: MOVIE|TV|ONA, year, poster}]}
//      Plain fetch works here (measured 200 via curl). got-scraping used
//      uniformly for the whole chain.
//   3. EPISODES ARE TOKEN-GATED (the new WAF — measured 403 "Forbidden"
//      without ALL of these):
//        a. GET https://zanix.tr/watch/{slug}?ep={n} (got-scraping, browser
//           headers) → the HTML embeds `window.AJAX_TOKEN = "<32hex>"` and
//           sets a PHPSESSID session cookie.
//        b. GET https://zanix.tr/ajax/episodes?animeId={id} with
//           X-Page-Token: {token} + X-Requested-With: XMLHttpRequest +
//           Sec-Fetch-* trio + Referer: watch URL + THE SAME COOKIE SESSION
//           → {episodes:[{id, number, sub, dub, embed_id, ani, mal}]}
//           (ani = "{anilistId}/{ep}", mal = "{malId}/{ep}"). Missing ANY of
//           token/cookie/Sec-Fetch measured 403.
//   4. SERVER MAPPING — read from the site's own watch-page JS (function
//      that builds the iframe src; the /ajax/server list is misleading —
//      measured `dub:[]` on every probed episode while direct dub embeds
//      validate fine):
//        s-1 → https://flixera.co/embed/ani/{ani}/{audio}   (FlixEra player)
//        s-2 → https://cdn.4animo.xyz/embed/hd-1/{episode.id}/{audio}
//        s-3 → https://cdn.4animo.xyz/embed/hd-2/ani/{ani}/{audio}
//        (fallbacks when ani/mal absent: hd-2/{episode.id})
//      FLIXERA (s-1) IS DELIBERATELY NOT SHIPPED: its page loads but the
//      player's /v1/getSources/{assetId}?nonce= endpoint TARPITS datacenter
//      egress (measured 25s+ hang from this sandbox AND the same
//      datacenter-hostile class as the old /p?t= HEAD tarpit). A source
//      card we cannot validate never ships (fail-honest rule); hd-1/hd-2
//      validate end-to-end for BOTH audios (dub constructed directly).
//   5. hd-1/hd-2 embed pages carry getSources?t={token} →
//      GET /stream/getSources?t={token} (Referer: embed page URL)
//      → {sources:[{file}], tracks:[{file,label,kind}]}
//      file is a RELATIVE /p?t={token} URL → https://cdn.4animo.xyz/p?t=…
//   6. The /p?t= master IS header-gated AND tarpits Render's /proxy path:
//      measured live — header-free plain fetch → 403; got-scraping
//      sequential fetch (the source's own validation) → 200 #EXTM3U from
//      BOTH sandbox and prod egress; the /proxy forceHls HEAD+GET path →
//      NEVER responds (>180s, prod measured). curl (Stremio's libcurl
//      fingerprint) + Referer → 200. So cards ship the RAW master URL +
//      requestHeaders.Referer (the per-embed page URL) — DirectStream
//      passes them through and StreamResolver turns them into
//      behaviorHints.proxyHeaders: the PLAYER's own IP fetches the whole
//      HLS tree with the Referer (§C#19 datacenter-hostile class — never
//      /proxy them from Render). Subtitle /p?t= files ship as
//      in-source-proxied URLs — the no-hls proxy path measured 206 VTT
//      in <1s on prod (Stremio cannot send headers on subtitle fetches).
//   7. Card validation: the source fetches the master itself and only ships
//      cards whose master returns #EXTM3U (fail-honest — a dead token never
//      becomes a card). Real height parsed from the master's RESOLUTION
//      (never a hardcoded guess); the Task 137 metaProbe refines
//      bandwidth/codec per card at resolution time.
//   8. Zanix seasons are SEPARATE ENTRIES ("... Season 2", own id) — the
//      Task 140 scoring (title tiers + type + year + season-pattern
//      penalties) carries over with the new candidate fields
//      (title/alternativeTitle instead of titles.english/romaji).

import { CookieJar } from 'tough-cookie';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { findCountryCodes, iso639FromCountryCode } from '../utils/language.js';
import { Source } from './Source.js';
import { createRequire } from 'node:module';
const { boundedGotBuffer } = createRequire(import.meta.url)('../utils/bounded-read.cjs');
// run-6 security-audit fix (confirmed low: the final URL boundedGotBuffer
// returns 'for the post-redirect egress check' was discarded — now the
// policy actually runs, name+DNS, on every chain fetch's effective URL).
const { assertPublicFinalHopUrl } = createRequire(import.meta.url)('../utils/egress-guard.cjs');

const SITE_BASE = 'https://zanix.tr';
const CDN_BASE = 'https://cdn.4animo.xyz'; // embed/getSources CDN — unchanged by the zanix move (site JS still ships it)
// run-5 hardening (residual "Animo cdn pin/token clamp/slug validation"):
// upstream-controlled strings reach URL paths and hosts here, so each gets a
// strict shape gate — a slug/episode-id can only be the site's own token
// alphabet (no path escape, no query injection), page tokens are clamped,
// and an absolute `file` URL is pinned to the 4animo host family before it
// is ever fetched or shipped (an upstream compromise can no longer point our
// cards at a third-party host).
const ANIMO_SLUG_RE = /^[a-z0-9-]{1,120}$/i;
const ANIMO_PATH_SEG_RE = /^[A-Za-z0-9/_-]{1,160}$/;
// r32 correction (measured): the real getSources token is 302 chars — the
// original 256 clamp rejected EVERY real token and zeroed the source. The
// ceiling is a garbage-guard, not a tight shape assert: 1024 still bounds
// pathological payloads while leaving 3× headroom over the observed 302.
const ANIMO_TOKEN_MAX = 1024;
const ANIMO_TOKEN_RE = /^[A-Za-z0-9_.-]{8,1024}$/;
const ANIMO_CDN_HOST_RE = /(^|\.)4animo\.xyz$/i;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Server labels (site's own naming, from the watch-page JS mapping)
const SERVER_LABELS = { 'hd-1': 'HD-1', 'hd-2': 'HD-2' };
const AUDIO_TYPES = ['sub', 'dub']; // sub = Japanese audio + subs, dub = English

// TMDB season air-date cache (season → year), 24h — tiny map, bounded.
const seasonYearCache = new Map();
const SEASON_YEAR_TTL = 24 * 60 * 60 * 1000;
// Search cache (query → candidates), 10min — the zanix ajax search is cheap
// but the gate chain is not; repeat resolutions of the same title skip it.
const searchCache = new Map();
const SEARCH_TTL = 10 * 60 * 1000;
// Episodes cache (slug → episode list), 10min — a user watching through a
// show resolves the SAME slug every episode; the token-gated chain (watch
// page → AJAX_TOKEN → /ajax/episodes) then costs zero and the wave deadline
// under full-registry contention stops being a risk.
const episodesCache = new Map();
const EPISODES_TTL = 10 * 60 * 1000;

async function gsGet(url, headers, timeoutMs = 20000) {
  // run-5 security-audit fix (confirmed low animo-gsget-unbounded-upstream-body-buffer):
  // got's default promise buffering accumulated FULL auto-decompressed upstream bodies
  // with no byte cap on all 6 chain fetches — an instance of the 52-site uncapped-got
  // class, while the repo doctrine (12MB counting-destroyer after the measured 65KB
  // gzip → 67MB class) stops at server-facing paths. Bounded now; EGRESS_PAYLOAD_*
  // throws propagate to the existing fail-honest paths (honest zero / null card).
  const res = await boundedGotBuffer(url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  assertPublicFinalHopUrl(res && res.url); // run-6 fix: stop discarding the final URL
  return { status: res.statusCode, text: res.body.toString() };
}

// Session GET: routes through a CookieJar (zanix.tr's ajax WAF wants the
// PHPSESSID the watch page set, sent alongside the X-Page-Token).
async function gsGetWithJar(jar, url, headers, timeoutMs = 20000) {
  const cookie = await jar.getCookieString(url);
  const res = await boundedGotBuffer(url, {
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  assertPublicFinalHopUrl(res && res.url); // run-6 fix
  const setCookies = res.headers['set-cookie'];
  for (const c of (setCookies ? (Array.isArray(setCookies) ? setCookies : [setCookies]) : [])) {
    try { await jar.setCookie(c, url); } catch { /* foreign-domain cookie — ignore */ }
  }
  return { status: res.statusCode, text: res.body.toString() };
}

const BROWSER_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const EMBED_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.7',
};

// The ajax WAF measured 403 unless ALL THREE Sec-Fetch headers ride along —
// keep this set intact.
const ajaxHeaders = (token, referer) => ({
  'User-Agent': UA,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': referer,
  'X-Page-Token': token,
  'X-Requested-With': 'XMLHttpRequest',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
});

// Season air-date year for TMDB shows (drives S2+ search matching).
async function fetchSeasonYear(fetcher, ctx, tmdbId, seasonNumber) {
  if (!tmdbId?.season || seasonNumber == null || seasonNumber <= 1) return null;
  const key = `${tmdbId.id}:${seasonNumber}`;
  const cached = seasonYearCache.get(key);
  if (cached && Date.now() - cached.ts < SEASON_YEAR_TTL) return cached.year;
  try {
    const details = await fetcher.json(ctx, new URL(
      `https://api.themoviedb.org/3/tv/${tmdbId.id}/season/${seasonNumber}?api_key=${TMDB_PRIMARY}`
    ));
    const year = details?.air_date ? parseInt(String(details.air_date).slice(0, 4), 10) || null : null;
    seasonYearCache.set(key, { year, ts: Date.now() });
    if (seasonYearCache.size > 500) seasonYearCache.clear();
    return year;
  } catch {
    return null;
  }
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildSearchQueries(metadata, mediaType, seasonNumber) {
  const queries = [metadata.title, metadata.originalTitle].filter(Boolean);
  if (mediaType === 'tv' && seasonNumber > 1) {
    queries.push(`${metadata.title} season ${seasonNumber}`);
  }
  return Array.from(new Set(queries));
}

function buildSeasonPattern(seasonNumber) {
  const ordinals = { 1: '1st', 2: '2nd', 3: '3rd' };
  const ordinal = ordinals[seasonNumber] || `${seasonNumber}th`;
  return new RegExp(
    `(season ${seasonNumber}\\b|\\b${ordinal} season|part ${seasonNumber}\\b|\\b${seasonNumber}$)`
  );
}

// Candidate scoring — the Task 140 reference tiers, adapted to the zanix
// search shape (title / alternativeTitle / type MOVIE|TV|ONA / year).
// Exact thresholds preserved so matching behaves exactly as measured.
function scoreCandidate(candidate, context) {
  const candidateTitles = [candidate.title, candidate.alternativeTitle]
    .filter(Boolean)
    .map(normalizeTitle);

  if (candidateTitles.length === 0) return -1;

  const { baseTitles, mediaType, seasonNumber, year, seasonYear } = context;
  const candidateType = String(candidate.type || '').toUpperCase();

  const isExactMatch = candidateTitles.some((title) => baseTitles.includes(title));
  const isPrefixMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.startsWith(base))
  );
  const isPartialMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.includes(base) || base.includes(title))
  );

  let score = 0;

  if (mediaType === 'movie') {
    if (isExactMatch) score += 10;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 2;
    if (candidateType === 'MOVIE') score += 3;
    if (year && candidate.year === year) score += 4;
    return score;
  }

  if (seasonNumber <= 1) {
    if (isExactMatch) score += 10;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 1;
    if (candidateType === 'TV' || candidateType === 'ONA') score += 3;
    if (year && candidate.year === year) score += 4;
    if (candidateTitles.some((title) => /season [2-9]\b|\b[2-9](nd|rd|th) season/.test(title))) {
      score -= 4;
    }
    return score;
  }

  const seasonPattern = buildSeasonPattern(seasonNumber);
  if (candidateTitles.some((title) => seasonPattern.test(title))) score += 8;
  if (isPrefixMatch) score += 3;
  else if (isPartialMatch) score += 1;
  if (isExactMatch) score -= 5;
  if (candidateType === 'TV' || candidateType === 'ONA') score += 2;
  if (seasonYear && candidate.year === seasonYear) score += 5;
  return score;
}

async function searchCatalog(keyword) {
  const key = keyword.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < SEARCH_TTL) return cached.list;
  const res = await gsGet(`${SITE_BASE}/ajax/search?keyword=${encodeURIComponent(keyword)}`, {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': `${SITE_BASE}/search`,
    'X-Requested-With': 'XMLHttpRequest',
  });
  let list = [];
  if (res.status === 200) {
    try {
      const payload = JSON.parse(res.text);
      if (Array.isArray(payload)) list = payload;
      else if (payload && Array.isArray(payload.response)) list = payload.response;
    } catch { /* fall-through to empty */ }
  }
  // Task 461 (empty-poison class, measured on katdrama): a flapped/parse-failed
  // search that memoized [] served instant honest-zeros for the FULL 10min TTL
  // — every later round answered in ~1s with zero logs. An empty list is only
  // cached when the HTTP parse itself succeeded with a real answer; failures
  // fall through uncached so the next round retries the live search.
  if (list.length > 0) searchCache.set(key, { list, ts: Date.now() });
  if (searchCache.size > 300) {
    const oldest = searchCache.keys().next().value;
    searchCache.delete(oldest);
  }
  return list;
}

async function findBestMatch(metadata, mediaType, seasonNumber, seasonYear) {
  const queries = buildSearchQueries(metadata, mediaType, seasonNumber);
  const resultSets = await Promise.all(queries.map(searchCatalog));

  const candidatesById = new Map();
  resultSets.flat().forEach((candidate) => {
    if (candidate && candidate.id != null && !candidatesById.has(candidate.id)) {
      candidatesById.set(candidate.id, candidate);
    }
  });

  const context = {
    mediaType,
    seasonNumber: seasonNumber || 1,
    year: metadata.year,
    seasonYear,
    baseTitles: [metadata.title, metadata.originalTitle].filter(Boolean).map(normalizeTitle),
  };

  let bestMatch = null;
  let bestScore = 3; // reference threshold (4 - 1)

  candidatesById.forEach((candidate) => {
    const score = scoreCandidate(candidate, context);
    if (score > bestScore) {
      bestMatch = candidate;
      bestScore = score;
    }
  });

  return bestMatch;
}

// The token-gated episodes chain (probe-measured, header comments §3):
// watch page → AJAX_TOKEN (+ PHPSESSID cookie) → /ajax/episodes.
async function fetchEpisodes(slug, episodeNumberHint) {
  if (!ANIMO_SLUG_RE.test(String(slug || ''))) return []; // run-5: slug shape gate
  const cached = episodesCache.get(slug);
  if (cached && Date.now() - cached.ts < EPISODES_TTL) return cached.list;
  const watchUrl = `${SITE_BASE}/watch/${slug}?ep=${episodeNumberHint || 1}`;
  const jar = new CookieJar();
  const watch = await gsGetWithJar(jar, watchUrl, BROWSER_HEADERS);
  if (watch.status !== 200) return [];
  const tokenMatch = watch.text.match(/window\.AJAX_TOKEN\s*=\s*"([^"]+)"/);
  if (!tokenMatch) return [];
  const pageToken = tokenMatch[1].slice(0, ANIMO_TOKEN_MAX); // run-5: clamp
  if (!ANIMO_TOKEN_RE.test(pageToken)) return [];

  const animeIdMatch = watch.text.match(/animeId\s*[:=]\s*["']?(\d+)/) || slug.match(/-(\d+)$/);
  const animeId = animeIdMatch ? animeIdMatch[1] : null;
  if (!animeId) return [];

  const res = await gsGetWithJar(jar, `${SITE_BASE}/ajax/episodes?animeId=${animeId}`, ajaxHeaders(pageToken, watchUrl));
  if (res.status !== 200) return [];
  let payload = null;
  try { payload = JSON.parse(res.text); } catch { return []; }
  const list = Array.isArray(payload && payload.episodes) ? payload.episodes : [];
  // run-5: episode ids / ani values are URL path segments — shape-gate them
  // here so a poisoned payload can never inject into the embed URLs below.
  const episodes = list.filter((episode) => episode && episode.id != null && episode.number != null
    && ANIMO_PATH_SEG_RE.test(String(episode.id))
    && (episode.ani == null || ANIMO_PATH_SEG_RE.test(String(episode.ani))));
  if (episodes.length) {
    episodesCache.set(slug, { list: episodes, ts: Date.now() });
    if (episodesCache.size > 200) {
      const oldest = episodesCache.keys().next().value;
      episodesCache.delete(oldest);
    }
  }
  return episodes;
}

function selectEpisode(episodes, mediaType) {
  if (mediaType === 'movie') {
    return episodes.slice().sort((a, b) => a.number - b.number)[0];
  }
  return null; // series episodes are selected by number by the caller
}

// Server mapping from the site's own watch-page JS (header §4). The
// /ajax/server payload is skipped on purpose: its dub list measured empty on
// every probed episode while direct dub embeds validate fine, and the
// mapping is static. FLIXERA (s-1) deliberately excluded — its getSources
// endpoint tarpits datacenter egress, so it can never pass validation here.
function buildEmbedTargets(episode, audioType) {
  const params = '?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
  const targets = [
    { server: 'hd-1', url: `${CDN_BASE}/embed/hd-1/${episode.id}/${audioType}${params}` },
  ];
  if (episode.ani) {
    targets.push({ server: 'hd-2', url: `${CDN_BASE}/embed/hd-2/ani/${episode.ani}/${audioType}${params}` });
  } else {
    targets.push({ server: 'hd-2', url: `${CDN_BASE}/embed/hd-2/${episode.id}/${audioType}${params}` });
  }
  return targets;
}

function toAbsoluteCdnUrl(path) {
  const raw = String(path || '');
  if (raw.startsWith('http')) {
    // run-5: CDN PIN — an absolute `file` URL is accepted only when it stays
    // on the 4animo host family; anything else is refused (null) instead of
    // fetched/shipped.
    try { const u = new URL(raw); if (u.protocol === 'https:' && ANIMO_CDN_HOST_RE.test(u.hostname)) return u.href; } catch { /* fall through */ }
    return null;
  }
  return `${CDN_BASE}/${raw.replace(/^\/+/, '')}`;
}

function resolveTrackLabel(track) {
  return String(track.label || track.lang || track.language || track.srclang || track.name || '').trim();
}

function subtitleLangCode(label) {
  const text = String(label || '').trim();
  if (!text) return 'en';
  const ccs = findCountryCodes(text);
  for (const cc of ccs) {
    const iso = iso639FromCountryCode(cc);
    if (iso) return iso;
  }
  return text.toLowerCase().slice(0, 8) || 'en';
}

// Resolve one embed target end-to-end. Returns a card-ready object or null.
// Every step measured: page (got-scraping passes the CDN edge) → getSources
// token → master /p?t= fetch → #EXTM3U validation (fail-honest).
async function resolveEmbed(hostUrl, target, audioType) {
  const embedResponse = await gsGet(target.url, EMBED_HEADERS);
  if (embedResponse.status !== 200) return null;

  const tokenMatch = embedResponse.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
  if (!tokenMatch) return null;
  const sourcesToken = tokenMatch[1].slice(0, ANIMO_TOKEN_MAX); // run-5: clamp
  if (!ANIMO_TOKEN_RE.test(sourcesToken)) return null;

  const requestHeaders = {
    'User-Agent': UA,
    'Accept': '*/*',
    'Referer': target.url,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  };

  const sourcesResponse = await gsGet(`${CDN_BASE}/stream/getSources?t=${sourcesToken}`, requestHeaders);
  if (sourcesResponse.status !== 200) return null;
  if (sourcesResponse.text.includes('invalid token')) return null;

  let sources;
  try {
    sources = JSON.parse(sourcesResponse.text);
  } catch {
    return null;
  }

  const masterPath = sources && sources.sources && sources.sources[0] && sources.sources[0].file;
  if (!masterPath) return null;

  const masterUrl = toAbsoluteCdnUrl(masterPath);
  if (!masterUrl) return null; // run-5: CDN pin refused the absolute host
  const masterResponse = await gsGet(masterUrl, requestHeaders);
  if (masterResponse.status !== 200) return null;
  if (!masterResponse.text.trim().startsWith('#EXTM3U')) return null;

  // Real resolution from the master playlist — never a hardcoded guess.
  let height;
  const resMatch = masterResponse.text.match(/RESOLUTION=\d+x(\d+)/i);
  if (resMatch) height = parseInt(resMatch[1], 10);

  // Subtitle tracks (measured: 9 tracks on hd-1 sub) — only the sub audio
  // embeds carry them; dub embeds' tracks are thumbnails/irrelevant.
  const subtitles = audioType === 'sub'
    ? (sources.tracks || [])
        .filter(track => track && track.file && !/thumbnail/i.test(String(track.kind || '')))
        .map(track => {
          const label = resolveTrackLabel(track) || 'Subtitle';
          const lang = subtitleLangCode(label);
          const absTrack = toAbsoluteCdnUrl(track.file);
          if (!absTrack) return null; // run-5: CDN pin refused the host
          const subProxy = new URL('/proxy', hostUrl);
          subProxy.searchParams.set('url', absTrack);
          subProxy.searchParams.set('referer', target.url);
          return {
            id: lang.slice(0, 8),
            url: subProxy.href,
            lang,
            label,
          };
        }).filter(Boolean)
    : [];

  return { target, audioType, masterUrl, height, subtitles };
}

export class Animo extends Source {
  constructor(fetcher) {
    super();
    this.id = 'animo';
    this.label = 'Animo';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = SITE_BASE;
    this.fetcher = fetcher;
    // /p?t= playback tokens are per-page-load (getSources token family) —
    // same short-lived-token class as AniKage. 3min keeps stale tokens out
    // of the player without hammering the upstream on refreshes.
    this.ttl = 3 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const metadata = { title: name, originalTitle: originalName, year };

    const seasonYear = await fetchSeasonYear(this.fetcher, ctx, tmdbId, tmdbId.season);
    const anime = await findBestMatch(metadata, mediaType, tmdbId.season, seasonYear);
    if (!anime || anime.slug == null) return [];

    // Zanix slugs end in -{id}; the watch page needs BOTH (slug for the URL,
    // animeId for the episodes ajax — the page itself embeds it too, but the
    // slug suffix is the reliable key).
    const episodes = await fetchEpisodes(anime.slug, mediaType === 'tv' ? tmdbId.episode : 1);
    if (!episodes.length) return [];

    const selectedEpisode = mediaType === 'movie'
      ? selectEpisode(episodes, mediaType)
      : episodes.find((episode) => episode.number === Number(tmdbId.episode));
    if (!selectedEpisode) return [];

    // Ship BOTH audios when the episode flags them (rule: sub + dub always,
    // every working server) — measured: dub embeds validate even though the
    // site's server list omits them.
    const audioTypes = AUDIO_TYPES.filter((audio) =>
      audio === 'sub' ? selectedEpisode.sub !== false : selectedEpisode.dub === true
    );
    if (!audioTypes.length) return [];

    // Host URL for /proxy construction is passed through to the resolvers.

    // Resolve server × audio chains in batches of 2 — paced minting is
    // rate-limit friendly, and resolveEmbed's own master validation drops
    // dead sessions before they can become cards (provider backends flap
    // independently — Task 140 A/B measurement).
    const chains = audioTypes.flatMap((audioType) =>
      buildEmbedTargets(selectedEpisode, audioType).map((target) => ({ audioType, target }))
    );
    const resolved = [];
    for (let i = 0; i < chains.length; i += 2) {
      const batch = chains.slice(i, i + 2);
      const settled = await Promise.all(
        batch.map(({ audioType, target }) =>
          resolveEmbed(ctx.hostUrl, target, audioType).catch(() => null)
        )
      );
      resolved.push(...settled);
    }

    const results = [];
    const seen = new Set();
    for (const r of resolved) {
      if (!r) continue;
      const card = this.buildCard(ctx, title, r);
      if (!card) continue;
      const key = card.url.href;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(card);
    }
    return results;
  }

  buildCard(ctx, title, resolved) {
    const { target, audioType, masterUrl, height, subtitles } = resolved;

    // RAW master URL + requestHeaders — DirectStream passes cdn.4animo.xyz
    // through untouched and StreamResolver ships the card DIRECT with
    // behaviorHints.proxyHeaders (player's IP + Referer; the /proxy hls=1
    // path tarpits from Render's egress — measured, see header).
    let parsed;
    try { parsed = new URL(masterUrl); } catch { return null; }

    const isDub = audioType === 'dub';
    const audioLabel = isDub ? 'English (DUB)' : 'Japanese (SUB)';
    const serverLabel = SERVER_LABELS[target.server] || target.server.toUpperCase();

    return {
      url: parsed,
      format: Format.hls,
      requestHeaders: { Referer: target.url },
      meta: {
        countryCodes: isDub
          ? [CountryCode.multi, CountryCode.en]
          : [CountryCode.multi, CountryCode.ja],
        title: `${title} — [Animo ${serverLabel}] ${height ? `${height}p ` : ''}${audioLabel}`,
        sourceId: this.id,
        sourceLabel: this.label,
        serverName: `${serverLabel} ${isDub ? 'DUB' : 'SUB'}`,
        audioLabel: isDub ? 'English' : 'Japanese',
        ...(height && { height }),
        ...(subtitles.length > 0 && { subtitles }),
      },
    };
  }
}
