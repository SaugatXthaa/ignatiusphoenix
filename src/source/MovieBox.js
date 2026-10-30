// src/source/MovieBox.js
// movie-box.co — movies, series, anime, kdrama with direct MP4 URLs
//
// Flow (clean JSON API, no scraping):
//   1. Get JWT token: POST /subject/search-suggest → extract from x-user header
//   2. Search: POST /subject/search → [{subjectId, title, releaseDate, detailPath, ...}]
//   3. Play: GET /subject/play?subjectId=...&se=...&ep=...&detailPath=...&streamSignType=1
//      → {streams: [{url, resolutions, vipLocked, ...}]}
//   4. Stream URLs are direct MP4 on hakunaymatata.com CDN — no Referer needed
//
// The API requires:
//   - Authorization: Bearer {jwt} (from search-suggest)
//   - Referer: https://movie-box.co/movies/{detailPath} (for /subject/play only)
//   - X-Client-Info: {timezone: "UTC"}
//   - X-Request-Lang: en
//
// JWT token chain (Task 285 measured, all live):
//   - /subject/search-suggest mints a FRESH anonymous guest identity per call
//     (x-user: {token, userId, userType:0, appType:3}; new random uid each mint,
//     so two mints in the same second still differ) — HS256, payload
//     {uid, atp:3, ext=iat+300, exp=iat+90d, iat}; lifetime measured EXACTLY 90d.
//   - /subject/search VALIDATES the Bearer (400 "invalid token" with none/garbage).
//   - /subject/play does NOT validate it (200 with none/garbage) and SELF-MINTS a
//     fresh x-user identity on the response — adopt that as a rescue path.
//   - CDN (hakunaymatata) gate is REFERER-based, not IP: plain GET → 429 HTML,
//     GET + Referer movie-box.co → 206 video/mp4 ftypisom (same datacenter egress).
// Stream URLs are time-limited (~1 hour) — don't cache them.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
// Task 390 (audit-cf-run1: got-tier MovieBox.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const API_BASE = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const SITE_BASE = 'https://movie-box.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Normalize for fuzzy title matching
const normalize = (s) => (s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

// JWT token cache — TTL derived from the token's own exp claim (Task 285:
// measured exp-iat = exactly 90d; the old fixed 1h TTL re-minted needlessly).
let jwtToken = null;
let jwtTokenTs = 0;
let jwtTtlMs = 60 * 60 * 1000; // fallback 1h until first successful parse
const JWT_TTL_MIN = 60 * 60 * 1000;        // floor 1h
const JWT_TTL_CAP = 14 * 24 * 60 * 60 * 1000; // cap 14d (in-memory anyway)

// Cache until exp − 1h safety margin, floored at 1h, capped at 14d.
function computeJwtTtlMs(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (typeof payload.exp === 'number' && payload.exp > Date.now() / 1000) {
      const ms = (payload.exp - 3600) * 1000 - Date.now();
      return Math.max(JWT_TTL_MIN, Math.min(ms, JWT_TTL_CAP));
    }
  } catch { /* malformed — keep fallback */ }
  return JWT_TTL_MIN;
}

// Adopt a server-minted identity (x-user response header) — the play endpoint
// self-mints when the presented Bearer is absent/invalid (Task 285 measured).
function adoptXUser(headers) {
  if (!headers || !headers['x-user']) return false;
  try {
    const data = JSON.parse(headers['x-user']);
    if (data?.token && data.token !== jwtToken) {
      jwtToken = data.token;
      jwtTokenTs = Date.now();
      jwtTtlMs = computeJwtTtlMs(jwtToken);
      return true;
    }
  } catch { /* non-JSON x-user */ }
  return false;
}

async function getJwt() {
  if (jwtToken && Date.now() - jwtTokenTs < jwtTtlMs) return jwtToken;
  const { gotScraping } = await import('got-scraping');
  let r;
  try {
    assertPublicProbeEntry(`${API_BASE}/subject/search-suggest`); // refusal → no token → honest null
    r = await gotScraping.post(`${API_BASE}/subject/search-suggest`, {
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ keyword: 'a', perPage: 1 }),
      timeout: { request: 15000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(r && r.url);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') return null; // refusal is FINAL — never re-dial
    throw e;
  }
  if (r.statusCode !== 200 || !r.headers['x-user']) return null;
  try {
    const data = JSON.parse(r.headers['x-user']);
    if (!data?.token) return null;
    jwtToken = data.token;
    jwtTokenTs = Date.now();
    jwtTtlMs = computeJwtTtlMs(jwtToken);
    return jwtToken;
  } catch { return null; }
}

async function apiPost(path, body) {
  const jwt = await getJwt();
  if (!jwt) return null;
  const { gotScraping } = await import('got-scraping');
  let r;
  try {
    assertPublicProbeEntry(`${API_BASE}${path}`); // path carries upstream-derived ids — refusal → honest null
    r = await gotScraping.post(`${API_BASE}${path}`, {
      headers: {
        'User-Agent': UA, 'Content-Type': 'application/json', 'Accept': 'application/json',
        'Authorization': `Bearer ${jwt}`,
        'X-Client-Info': JSON.stringify({ timezone: 'UTC' }),
        'X-Request-Lang': 'en',
      },
      body: JSON.stringify(body),
      timeout: { request: 15000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(r && r.url);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') return null; // refusal is FINAL — never re-dial
    throw e;
  }
  if (r.statusCode !== 200) return null;
  try { return JSON.parse(r.body); } catch { return null; }
}

async function apiGet(path) {
  const jwt = await getJwt();
  if (!jwt) return null;
  const { gotScraping } = await import('got-scraping');
  let r;
  try {
    assertPublicProbeEntry(`${API_BASE}${path}`); // path carries upstream-derived ids — refusal → honest null
    r = await gotScraping.get(`${API_BASE}${path}`, {
      headers: {
        'User-Agent': UA, 'Accept': 'application/json',
        'Authorization': `Bearer ${jwt}`,
        'X-Client-Info': JSON.stringify({ timezone: 'UTC' }),
        'X-Request-Lang': 'en',
      },
      timeout: { request: 15000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(r && r.url);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') return null; // refusal is FINAL — never re-dial
    throw e;
  }
  if (r.statusCode !== 200) return null;
  try { return JSON.parse(r.body); } catch { return null; }
}

export class MovieBox extends Source {
  constructor(fetcher) {
    super();
    this.id = 'moviebox';
    this.label = 'MovieBox';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = SITE_BASE;
    this.fetcher = fetcher;
    // MovieBox doesn't have anime-specific content — it's all movies/series
    // Stream URLs are time-limited, so use short cache TTL
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Step 1: Search for the title
    const subjectType = tmdbId.season ? 2 : 1; // 1=movie, 2=series
    const item = await this.findItem(name, year, subjectType);
    if (!item) return [];

    // Step 2: Get play URLs
    const se = tmdbId.season || 0;
    const ep = tmdbId.episode || 0;
    const playData = await apiGet(
      `/subject/play?subjectId=${item.subjectId}&se=${se}&ep=${ep}&detailPath=${item.detailPath}&streamSignType=1`
    );

    // Note: The /subject/play endpoint requires a Referer header
    // We need to re-fetch with the correct Referer
    if (!playData?.data?.streams?.length) {
      // Retry with Referer. Task 285 measured: /subject/play accepts a missing
      // or invalid Bearer (200 — the API self-mints a fresh x-user identity on
      // the response), so never bail just because the token mint failed.
      const jwt = await getJwt();
      const { gotScraping } = await import('got-scraping');
      let r;
      try {
        assertPublicProbeEntry(`${API_BASE}/subject/play?subjectId=${item.subjectId}&se=${se}&ep=${ep}&detailPath=${item.detailPath}&streamSignType=1`);
        r = await gotScraping.get(
          `${API_BASE}/subject/play?subjectId=${item.subjectId}&se=${se}&ep=${ep}&detailPath=${item.detailPath}&streamSignType=1`,
          {
            headers: {
              'User-Agent': UA, 'Accept': 'application/json',
              ...(jwt && { 'Authorization': `Bearer ${jwt}` }),
              'Referer': `${SITE_BASE}/movies/${item.detailPath}`,
            },
            timeout: { request: 15000 }, throwHttpErrors: false,
          }
        );
        assertPublicFinalHopUrl(r && r.url);
      } catch (e) {
        if (e?.code === 'EGRESS_PRIVATE') return []; // refusal → honest zero, never re-dial
        throw e;
      }
      // Adopt the self-minted identity so the next /subject/search (which DOES
      // validate: 400 "invalid token") starts with a live token.
      if (!jwt) adoptXUser(r.headers);
      if (r.statusCode !== 200) return [];
      try {
        const data = JSON.parse(r.body);
        if (!data?.data?.streams?.length) return [];
        return this.buildStreams(data.data.streams, title);
      } catch { return []; }
    }

    return this.buildStreams(playData.data.streams, title);
  }

  buildStreams(streams, title) {
    const results = [];
    const seenUrls = new Set();

    for (const s of streams) {
      if (!s.url || s.vipLocked) continue;
      if (seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);

      let parsed;
      try { parsed = new URL(s.url); } catch { continue; }

      const height = parseInt(s.resolutions) || undefined;

      // hakunaymatata.com CDN returns 429 (Too Many Requests) when accessed
      // without a Referer. Route through /proxy with movie-box.co Referer to
      // avoid the rate limit.
      const requestHeaders = parsed.hostname.endsWith('.hakunaymatata.com')
        ? { Referer: 'https://movie-box.co/' }
        : undefined;

      results.push({
        url: parsed,
        format: Format.mp4,
        ...(requestHeaders && { requestHeaders }),
        meta: {
          countryCodes: [CountryCode.multi],
          title: `${title} (${s.resolutions}p)`,
          sourceId: this.id,
          sourceLabel: this.label,
          ...(height && { height }),
        },
      });
    }

    return results;
  }

  // Search MovieBox by name and return the best matching item
  async findItem(name, year, subjectType) {
    const nameNorm = normalize(name);
    const queries = [
      name,
      name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      name.replace(/[^a-zA-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(),
    ].filter((q, i, arr) => q && arr.indexOf(q) === i);

    for (const query of queries) {
      const data = await apiPost('/subject/search', {
        keyword: query, page: 1, perPage: 20, subjectType,
      });
      if (!data?.data?.items?.length) continue;

      let best = null;
      let bestScore = 0;
      for (const item of data.data.items) {
        if (item.subjectType !== subjectType) continue;
        const itemNorm = normalize(item.title);
        if (!itemNorm) continue;

        let score = 0;
        if (itemNorm === nameNorm) score = 100;
        else if (itemNorm.includes(nameNorm) || nameNorm.includes(itemNorm)) {
          score = Math.min(itemNorm.length, nameNorm.length) / Math.max(itemNorm.length, nameNorm.length) * 90;
        }

        // Year bonus — helps distinguish remakes/sequels
        if (score > 0 && year && item.releaseDate) {
          const itemYear = parseInt(item.releaseDate.slice(0, 4));
          if (itemYear === year) score += 10;
        }

        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }

      if (best && bestScore >= 60) return best;
    }

    return null;
  }
}
