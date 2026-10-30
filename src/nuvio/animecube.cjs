// AnimeCube — animecube.live scraper (Task 209)
// =========================================================================
// Production port of the user-uploaded draft (/home/z/my-project/upload/
// AnimeCube.js), live-verified against the real site before porting.
// Self-contained CJS module — zero changes to other sources' code paths.
//
// CHAIN (Next.js site — data via RSC flight payload + JSON APIs):
//   1. TMDB title → /sitemap.xml slug match (30-min cache — 11KB, 59 slugs)
//   2. /anime/<slug> page → self.__next_f RSC chunks → episode ids
//      "<slug>-tab-<season>-ep-<n>" (tabs are SEASONS; later seasons use
//      timestamped tab ids like tab-1759025079752 — both match \d+)
//   3. /api/anime-sources-versions → bySeason[slug]["tab-N"] = version token
//   4. /api/anime/<slug>/episode/<epSlug>/sources?v=<token>&primaryTabId=…&seasonId=…
//      → { success, sources: [{ platform, privateId|videoId, quality, goodSub, skipTiming }] }
//      — LIVE MEASURED: quality:"4K" and goodSub:true are REAL payload
//        fields the uploaded draft dropped on the floor; this port carries
//        them through to the wrapper's enriched metadata.
//   5. platform=dailymotion → geo.dailymotion.com/video/<id>.json?legacy=true
//      → qualities.auto[0].url = signed master m3u8 (whole-tree proxy-play)
//      platform=rumble → rumble.com/embedJS/u3/?request=video&ver=2&v=<id>
//      → ua.hls.auto.url + ua.mp4[<height>].url
//
// TRANSPORT: animecube.live is Cloudflare-JA3-gated (node undici → 403
// "Just a moment…", curl → 200, measured). geo.dailymotion is IP-class
// flaky (returned {access_id, error} on some sandbox rounds) — 2 attempts
// with plain-fetch-first-then-curl, honest [] on both failing.

'use strict';

const { fetchWithCurlGuarded, isChallengeBody } = require('../utils/cf-fetch.cjs');
// run-6 fix (confirmed low: sibling-rung asymmetry): non-curl rungs re-run
// the final-hop policy on their effective URL (mapple pattern).
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
const { TMDB_PRIMARY } = require('../utils/site-secrets.cjs');
const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 209b: got-scraping middle step (repo's proven Render CF bypass —
// measured passing animecube.live where undici 403s; cf-fetch §4.4 order).
let _gsHelper;
function getGsHelper() {
  if (_gsHelper !== undefined) return _gsHelper;
  try { _gsHelper = require('./got_scraping_helper.cjs'); }
  catch { try { _gsHelper = require(require('path').join(__dirname, 'got_scraping_helper.cjs')); } catch { _gsHelper = null; } }
  return _gsHelper;
}

const BASE_URL = 'https://animecube.live';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0 Safari/537.36';
const TMDB_API = 'https://api.themoviedb.org/3';

const SWEEP_DEADLINE_MS = 25000;

// ─── transport ──────────────────────────────────────────────────────────────
async function fetchText(url, referer, timeoutMs = 12000) {
  const headers = { 'User-Agent': UA, Referer: referer || BASE_URL + '/' };
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(url, { headers, signal: ctl.signal });
    clearTimeout(t);
    assertPublicFinalHopUrl(res && res.url); // run-6 fix
    if (res.ok) return await boundedFetchText(res)
  } catch { }
  // got-scraping — Chrome-TLS CF bypass (animecube.live is JA3-gated)
  const gs = getGsHelper();
  if (gs && typeof gs.httpGet === 'function') {
    try {
      const body = await gs.httpGet(url, { headers, timeout: 20000, onResponse: (eff) => assertPublicFinalHopUrl(eff) });
      // Task 210: centralized CF-challenge detection (the current managed
      // page carries no "Just a moment" — challenge bodies must fall through
      // to curl instead of poisoning the parse).
      if (body && String(body).length > 0 && !isChallengeBody(body)) return String(body);
    } catch { }
  }
  try {
    // Task 291: guarded path — entry + effective-URL final-hop egress policy.
    const r = await fetchWithCurlGuarded(url, { headers, maxTimeSec: Math.ceil(timeoutMs / 1000) + 3 });
    return r.text;
  } catch {
    return '';
  }
}

async function fetchJson(url, referer, timeoutMs) {
  const text = await fetchText(url, referer, timeoutMs);
  try { return JSON.parse(text); } catch { return null; }
}

// ─── caches ─────────────────────────────────────────────────────────────────
let _sitemapCache = null;        // { at, slugs: [] }
const SITEMAP_TTL_MS = 30 * 60 * 1000;
let _rscCache = new Map();       // slug → { at, eps: [{epSlug, tab, ep}] }
const RSC_TTL_MS = 10 * 60 * 1000;
let _registryCache = null;       // { at, bySeason }
const REGISTRY_TTL_MS = 5 * 60 * 1000;
let _dmCache = new Map();        // videoId → { at, masterUrl }
const DM_TTL_MS = 90 * 1000;     // signed master urls — short TTL

// ─── site chain ─────────────────────────────────────────────────────────────
async function resolveTmdbTitle(tmdbId, mediaType) {
  const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
  const data = await fetchJson(`${TMDB_API}/${endpoint}/${tmdbId}?api_key=${TMDB_PRIMARY}`, TMDB_API);
  if (!data) return null;
  return (mediaType === 'tv' ? data.name : data.title) || null;
}

function extractRscPayload(html) {
  const chunks = [];
  const chunkRe = /self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g;
  let m;
  while ((m = chunkRe.exec(html)) !== null) chunks.push(m[1]);
  return chunks.join('')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

async function getAnimeSlugs() {
  if (_sitemapCache && Date.now() - _sitemapCache.at < SITEMAP_TTL_MS) return _sitemapCache.slugs;
  const xml = await fetchText(BASE_URL + '/sitemap.xml', BASE_URL + '/');
  const seen = {};
  const slugs = [];
  const slugRe = /\/anime\/([a-z0-9-]+)/g;
  let m;
  while ((m = slugRe.exec(xml)) !== null) {
    if (!seen[m[1]]) { seen[m[1]] = 1; slugs.push(m[1]); }
  }
  if (slugs.length) _sitemapCache = { at: Date.now(), slugs };
  return slugs;
}

async function resolveAnimeSlug(title) {
  const slugs = await getAnimeSlugs();
  if (!slugs.length) return null;
  const tokens = String(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  // every token must appear in the slug; prefer the most-token-matching, shortest slug
  let best = null, bestScore = 0;
  for (const slug of slugs) {
    const s = slug.replace(/-/g, ' ');
    let score = 0;
    for (const t of tokens) if (s.includes(t)) score++;
    if (score === tokens.length && score >= bestScore) {
      if (best && score === bestScore && slug.length >= best.length) continue;
      best = slug; bestScore = score;
    }
  }
  return best;
}

async function getEpisodes(animeSlug) {
  const hit = _rscCache.get(animeSlug);
  if (hit && Date.now() - hit.at < RSC_TTL_MS) return hit.eps;
  const html = await fetchText(BASE_URL + '/anime/' + encodeURIComponent(animeSlug));
  if (!html) return [];
  const rsc = extractRscPayload(html);
  const seen = {};
  const eps = [];
  const epRe = new RegExp(
    '"(' + animeSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-tab-(\\d+)-ep-(\\d+))"', 'g'
  );
  let m;
  while ((m = epRe.exec(rsc)) !== null) {
    if (seen[m[1]]) continue;
    seen[m[1]] = 1;
    eps.push({ epSlug: m[1], tab: parseInt(m[2], 10), ep: parseInt(m[3], 10) });
  }
  eps.sort((a, b) => a.tab - b.tab || a.ep - b.ep);
  if (eps.length) {
    _rscCache.set(animeSlug, { at: Date.now(), eps });
    if (_rscCache.size > 60) _rscCache = new Map([..._rscCache.entries()].slice(-30));
  }
  return eps;
}

async function resolveEpisodeSlug(animeSlug, season, episode) {
  const eps = await getEpisodes(animeSlug);
  if (!eps.length) return null;
  const direct = eps.find((e) => e.tab === season && e.ep === episode);
  if (direct) return direct.epSlug;
  return episode <= eps.length ? eps[episode - 1].epSlug : null;
}

async function resolveSourceVersion(animeSlug, epSlug) {
  const tabMatch = epSlug.match(/-tab-(\d+)-ep-(\d+)/);
  if (!tabMatch) return null;
  const seasonId = 'tab-' + tabMatch[1];
  if (!_registryCache || Date.now() - _registryCache.at > REGISTRY_TTL_MS) {
    const registry = await fetchJson(BASE_URL + '/api/anime-sources-versions', BASE_URL + '/anime/' + animeSlug);
    _registryCache = { at: Date.now(), bySeason: (registry && registry.bySeason) || {} };
  }
  const bySeason = _registryCache.bySeason[animeSlug] || {};
  for (const primaryId in bySeason) {
    if (bySeason[primaryId] && bySeason[primaryId][seasonId]) {
      return { primaryId, token: bySeason[primaryId][seasonId], seasonId };
    }
  }
  return null;
}

// ─── platform resolvers ─────────────────────────────────────────────────────
async function resolveDailymotionMaster(videoId, animeSlug) {
  const hit = _dmCache.get(videoId);
  if (hit && Date.now() - hit.at < DM_TTL_MS) return hit.masterUrl;
  const referer = 'https://geo.dailymotion.com/';
  const embedder = encodeURIComponent(`${BASE_URL}/anime/${animeSlug}`);
  // 2 attempts — geo is IP-class flaky (measured {access_id, error} rounds)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data = await fetchJson(
        `https://geo.dailymotion.com/video/${encodeURIComponent(videoId)}.json?legacy=true&embedder=${embedder}`,
        referer, 10000
      );
      const masterUrl = data && !data.error && data.qualities && data.qualities.auto
        && data.qualities.auto[0] && data.qualities.auto[0].url;
      if (masterUrl) {
        _dmCache.set(videoId, { at: Date.now(), masterUrl });
        return masterUrl;
      }
    } catch { }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

async function resolveRumbleStreams(videoId) {
  const referer = 'https://rumble.com/';
  const data = await fetchJson(
    `https://rumble.com/embedJS/u3/?request=video&ver=2&v=${encodeURIComponent(videoId)}`,
    BASE_URL + '/'
  );
  if (!data) return [];
  const streams = [];
  const headers = { 'User-Agent': UA, Referer: referer };
  const ua = data.ua || {};
  const hlsUrl = ua.hls && ua.hls.auto && ua.hls.auto.url;
  if (hlsUrl) streams.push({ url: hlsUrl, quality: 'Auto', headers });
  const mp4 = ua.mp4 || {};
  for (const q in mp4) {
    const src = mp4[q] && mp4[q].url;
    if (!src) continue;
    streams.push({ url: src, quality: 'Auto', headers });
  }
  return streams;
}

// ─── main sweep ─────────────────────────────────────────────────────────────
async function getStreams(tmdbId, mediaType, season, episode) {
  const t0 = Date.now();
  try {
    if (mediaType === 'tv' && (season == null || episode == null)) return [];
    const title = await resolveTmdbTitle(tmdbId, mediaType);
    if (!title) return [];

    const animeSlug = await resolveAnimeSlug(title);
    if (!animeSlug) return [];

    const effectiveSeason = mediaType === 'movie' ? 1 : season;
    const effectiveEpisode = mediaType === 'movie' ? 1 : episode;

    const epSlug = await resolveEpisodeSlug(animeSlug, effectiveSeason, effectiveEpisode);
    if (!epSlug) return [];

    const version = await resolveSourceVersion(animeSlug, epSlug);
    if (!version) return [];

    const sourcesUrl = `${BASE_URL}/api/anime/${animeSlug}/episode/${epSlug}/sources`
      + `?v=${encodeURIComponent(version.token)}`
      + `&primaryTabId=${encodeURIComponent(version.primaryId)}`
      + `&seasonId=${encodeURIComponent(version.seasonId)}`;

    const payload = await fetchJson(sourcesUrl, BASE_URL + '/anime/' + animeSlug);
    const sources = (payload && payload.sources) || [];

    const resolved = await Promise.all(
      sources
        .filter((s) => s && s.platform)
        .map(async (s) => {
          const quality = String(s.quality || '').toLowerCase();
          const qualityOut = quality === '4k' ? '2160p' : (quality || 'Auto');
          const base = {
            quality: qualityOut,
            _platform: s.platform,
            _goodSub: s.goodSub === true,
            _skipIntro: s.skipTiming && s.skipTiming.intro != null ? s.skipTiming.intro : null,
            _episodeRef: epSlug,
          };
          if (s.platform === 'dailymotion' && (s.privateId || s.videoId)) {
            const master = await resolveDailymotionMaster(s.privateId || s.videoId, animeSlug);
            if (!master) return [];
            return [{ ...base, url: master, headers: { 'User-Agent': UA, Referer: 'https://geo.dailymotion.com/' } }];
          }
          if (s.platform === 'rumble' && s.videoId) {
            const rs = await resolveRumbleStreams(s.videoId);
            return rs.map((r) => ({ ...base, ...r }));
          }
          return [];
        })
    );

    const seen = new Set();
    return resolved.flat().filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
  } catch (e) {
    console.error(`[animecube] sweep error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  // probe hooks
  resolveAnimeSlug,
  getEpisodes,
  resolveEpisodeSlug,
};
