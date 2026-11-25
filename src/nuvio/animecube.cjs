// AnimeCube — animecube.live scraper — Task 623 FULL RE-PORT
// =========================================================================
// The site RESTRUCTURED (Task 622 verdict: sitemap /title/<hash>, old
// /api/anime* sources endpoints 410/404, watch pages client-only). Every
// hop below was re-measured live 2026-11-25 against the new site, nothing
// guessed:
//
//   1. /api/catalog (200, ~490KB, 60 items, 30min cache)
//      items[]: { animeCode (hash id), title, aliases[], year, cardKind
//      ('series'|'movie'), primaryWatchEpisodeCode, availableEpisodeCount }
//      → TMDB title/alias/year match → animeCode.
//   2. /api/watch/<primaryWatchEpisodeCode>/context (200 plain curl, 10min
//      cache) → episodeTabs[] each with episodeGroups[].episodes[]
//      { episodeCode, number }. Tab semantics measured:
//        - single series tab, numberingMode 'continuous' (Spiritual Realm
//          Walker: 14 eps numbered 1-14) → season-relative numbers.
//        - 'season' mode with FRANCHISE-CONTINUOUS numbers (Battle Through
//          the Heavens: 58 eps numbered 162-219 — the site counts every
//          season it ever carried; TMDB absolute math CANNOT match this)
//          → POSITIONAL mapping inside the latest series tab.
//      Mapping law (honest, degrades to honest-zero):
//        a. movie → primaryWatchEpisodeCode directly.
//        b. series → the LAST tab whose type is 'series' (the current run;
//           older seasons are pruned from the new structure — TMDB S>1
//           requests land on the current run positionally, exactly what the
//           site's own player does).
//        c. inside the tab: if min(number) === 1 → match number === E;
//           else → positional episodes[E-1] (bounded by list length).
//   3. /api/watch/<episodeCode>/sources — the obfuscated client calls it
//      with a per-request RANDOM 32-hex token in the 'X-Obf' header and
//      encrypts the payload with AES-GCM keyed by SHA-256(token) (12-byte
//      IV prefix, tag appended; decoder recovered from the deployed chunk —
//      measured 200 + decrypt on the real payload). Response:
//      { releaseId, sources: [{ platform, videoId, privateId, quality,
//        goodSub? }], capability }.
//   4. platform=dailymotion → geo.dailymotion.com/video/<privateId||videoId>
//      .json?legacy=true&embedder=https://animecube.live/title/<animeCode>
//      (Referer geo.dailymotion.com) → qualities.auto[0].url = signed master
//      m3u8. 2 attempts — geo is IP-class flaky on some rounds.
//      PLAYBACK CLASS (measured 2026-11-25): cdndirector.dailymotion.com now
//      403s EVERY datacenter egress (sandbox + Render rawfetch, fresh-minted
//      tokens, cookie-jar session, all referer shapes) — the site's own
//      player works only from the user's residential IP. The card therefore
//      ships DIRECT via the nuvioHelpers NO_REFERER_HOSTS class (nexabloom
//      precedent): the PLAYER's IP fetches the master, never our /proxy.
//      DM videos are PRIVATE domain-locked; the .json hop with the site
//      embedder is what unlocks them (measured 200 on a private 4K video).
//   5. platform=rumble → rumble.com/embedJS/u3/?request=video&ver=2&v=<id>
//      → ua.hls.auto.url + ua.mp4[<height>].url (unchanged from Task 209).
//
// TRANSPORT: animecube.live is Cloudflare-JA3-gated (node undici → 403
// "Just a moment…", curl → 200, measured). got-scraping middle step (repo's
// proven Render CF bypass) + cf-fetch curl fallback carried over from the
// Task-209 port.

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

// ─── transport (Task-209 port, unchanged) ───────────────────────────────────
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
let _catalogCache = null;        // { at, items: [] }
const CATALOG_TTL_MS = 30 * 60 * 1000;
let _contextCache = new Map();   // episodeCode → { at, data }
const CONTEXT_TTL_MS = 10 * 60 * 1000;
let _sourcesCache = new Map();   // episodeCode → { at, sources: [] }
const SOURCES_TTL_MS = 3 * 60 * 1000;
let _dmCache = new Map();        // videoId → { at, masterUrl }
const DM_TTL_MS = 90 * 1000;     // signed master urls — short TTL

// ─── crypto (measured decoder — Task 623) ───────────────────────────────────
const { createHash, createDecipheriv, randomBytes } = require('crypto');

function decryptSourcesPayload(ciphertextB64, tokenHex) {
  const key = createHash('sha256').update(String(tokenHex), 'utf8').digest();
  const buf = Buffer.from(String(ciphertextB64), 'base64');
  if (buf.length <= 12 + 16) throw new Error('sources payload too short');
  const iv = buf.subarray(0, 12);
  const body = buf.subarray(12);
  const tag = body.subarray(body.length - 16);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString('utf8'));
}

// ─── site chain (new structure) ─────────────────────────────────────────────
async function getCatalog() {
  if (_catalogCache && Date.now() - _catalogCache.at < CATALOG_TTL_MS) return _catalogCache.items;
  const data = await fetchJson(BASE_URL + '/api/catalog', BASE_URL + '/');
  const items = (data && data.data && Array.isArray(data.data.items)) ? data.data.items : [];
  if (items.length) _catalogCache = { at: Date.now(), items };
  return items;
}

function normTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveCatalogMatch(items, title, year, mediaType) {
  const want = normTitle(title);
  if (!want) return null;
  const wantKind = mediaType === 'movie' ? 'movie' : 'series';
  const wantYear = Number(year) || null;
  const scored = [];
  for (const it of items) {
    if (!it || !it.animeCode) continue;
    const kind = String(it.cardKind || '').toLowerCase();
    if (kind && kind !== wantKind) continue;
    const titles = [it.title, ...(Array.isArray(it.aliases) ? it.aliases : [])]
      .map(normTitle).filter(Boolean);
    let score = -1;
    for (const t of titles) {
      if (t === want) { score = Math.max(score, 10); continue; }
      if (t.includes(want) || want.includes(t)) score = Math.max(score, 6);
    }
    if (score < 0) continue;
    const iy = Number(it.year) || null;
    if (wantYear && iy) {
      const diff = Math.abs(wantYear - iy);
      if (diff === 0) score += 4;
      else if (diff <= 1) score += 2;
    }
    scored.push({ score, item: it });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.length ? scored[0].item : null;
}

async function resolveAnimeCode(title, year, mediaType) {
  const items = await getCatalog();
  if (!items.length) return null;
  const hit = resolveCatalogMatch(items, title, year, mediaType);
  return hit ? { code: hit.animeCode, primary: hit.primaryWatchEpisodeCode, card: hit } : null;
}

async function getContext(episodeCode) {
  const key = String(episodeCode);
  const hit = _contextCache.get(key);
  if (hit && Date.now() - hit.at < CONTEXT_TTL_MS) return hit.data;
  const data = await fetchJson(`${BASE_URL}/api/watch/${encodeURIComponent(key)}/context`, BASE_URL + '/');
  const payload = data && data.data ? data.data : null;
  if (payload && Array.isArray(payload.episodeTabs)) {
    if (_contextCache.size > 120) _contextCache.clear();
    _contextCache.set(key, { at: Date.now(), data: payload });
    return payload;
  }
  return null;
}

// Season/episode → episodeCode mapping (see header law b/c).
function pickEpisodeCodeFromContext(ctxData, season, episode) {
  const tabs = Array.isArray(ctxData.episodeTabs) ? ctxData.episodeTabs : [];
  const seriesTabs = tabs.filter((t) => String(t?.type || '').toLowerCase() === 'series');
  if (!seriesTabs.length) return null;
  // The latest series tab = the current run the site carries.
  const tab = seriesTabs[seriesTabs.length - 1];
  const eps = [];
  for (const g of (Array.isArray(tab.episodeGroups) ? tab.episodeGroups : [])) {
    for (const e of (Array.isArray(g?.episodes) ? g.episodes : [])) {
      if (e && e.episodeCode) eps.push(e);
    }
  }
  if (!eps.length) return null;
  const want = Number(episode);
  if (!Number.isFinite(want) || want < 1) return null;
  const numbers = eps.map((e) => Number(e.number)).filter((n) => Number.isFinite(n));
  const minNum = numbers.length ? Math.min(...numbers) : null;
  // (c1) season-relative numbering (1..N) → match the displayed number.
  if (minNum === 1) {
    const byNum = eps.find((e) => Number(e.number) === want);
    if (byNum) return byNum.episodeCode;
  }
  // (c2) franchise-continuous numbering → positional inside the current run.
  if (want <= eps.length) {
    const positional = eps[want - 1];
    if (positional && positional.episodeCode) return positional.episodeCode;
  }
  return null;
}

async function getSourcesPayload(episodeCode) {
  const key = String(episodeCode);
  const hit = _sourcesCache.get(key);
  if (hit && Date.now() - hit.at < SOURCES_TTL_MS) return hit.sources;
  const token = randomBytes(16).toString('hex'); // per-request random, same shape the client mints
  const url = `${BASE_URL}/api/watch/${encodeURIComponent(key)}/sources`;
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json',
    'X-Obf': token,
    'Referer': `${BASE_URL}/watch/${encodeURIComponent(key)}`,
  };
  // Transport: the site is JA3-gated — plain undici fetch measured 403
  // "Just a moment" on /sources while got-scraping's Chrome-TLS passes
  // (same rung order as fetchText). curl guard is the honest last rung.
  let text = '';
  const gs = getGsHelper();
  if (gs && typeof gs.httpGet === 'function') {
    try {
      // Task 623d: 20s -> 14s — the merged-round budget is 35s and the DM leg
      // after this needs its own headroom; a slow sources call must hand over
      // to the curl rung instead of eating the whole budget.
      const body = await gs.httpGet(url, { headers, timeout: 14000, onResponse: (eff) => assertPublicFinalHopUrl(eff) });
      if (body && String(body).length > 0 && !isChallengeBody(body)) text = String(body);
    } catch { }
  }
  if (!text) {
    try {
      const r = await fetchWithCurlGuarded(url, { headers, maxTimeSec: 16 });
      text = r && r.text ? String(r.text) : '';
    } catch { }
  }
  if (!text || !text.trim().startsWith('{')) return [];
  let j;
  try { j = JSON.parse(text); } catch { return []; }
  const ct = j && j.data && j.data.d;
  if (!ct) return [];
  let payload;
  try { payload = decryptSourcesPayload(ct, token); } catch { return []; }
  const sources = Array.isArray(payload?.sources) ? payload.sources : [];
  if (sources.length) {
    if (_sourcesCache.size > 200) _sourcesCache.clear();
    _sourcesCache.set(key, { at: Date.now(), sources });
  }
  return sources;
}

// ─── platform resolvers (Task-209 law, embedder updated to /title/<code>) ───
async function resolveDailymotionMaster(videoId, animeCode) {
  const hit = _dmCache.get(videoId);
  if (hit && Date.now() - hit.at < DM_TTL_MS) return hit.masterUrl;
  const referer = 'https://geo.dailymotion.com/';
  const embedder = encodeURIComponent(`${BASE_URL}/title/${encodeURIComponent(animeCode)}`);
  // Task 623d: 3 attempts at 7s (was 2×10s) — the .json leg is the chain's
  // one IP-class-flaky hop (measured {access_id, error} rounds on Render);
  // more, shorter attempts fit the merged 35s budget and ride out the flap
  // windows that made the monitor's probe honest-zero (the monitor-down gate
  // then excluded the lane from whole rounds despite isolated successes).
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await fetchJson(
        `https://geo.dailymotion.com/video/${encodeURIComponent(videoId)}.json?legacy=true&embedder=${embedder}`,
        referer, 7000
      );
      const masterUrl = data && !data.error && data.qualities && data.qualities.auto
        && data.qualities.auto[0] && data.qualities.auto[0].url;
      if (masterUrl) {
        _dmCache.set(videoId, { at: Date.now(), masterUrl });
        return masterUrl;
      }
    } catch { }
    if (attempt < 3) await new Promise((r) => setTimeout(r, 1000));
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

// ─── TMDB title ─────────────────────────────────────────────────────────────
// Task 623c: under the 82-source merged burst a raw TMDB fetch rides the
// SAME rate-limit window as every other source — a bare 429 → null → honest
// zero EVERY round while the isolated /debug call (cold cache, no contention)
// succeeds. Two fixes: the wrapper's getTmdbNameAndYear (repo 429-backoff +
// cache law) result is passed down as preTitle and used directly when real;
// the standalone fallback retries 429/5xx once with a short backoff instead
// of instantly honest-zeroing.
async function resolveTmdbTitle(tmdbId, mediaType) {
  const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
  for (let attempt = 1; attempt <= 2; attempt++) {
    let data = null;
    try {
      const res = await fetch(`${TMDB_API}/${endpoint}/${tmdbId}?api_key=${TMDB_PRIMARY}`, {
        headers: { 'User-Agent': UA, Referer: TMDB_API },
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 2) { await new Promise((r) => setTimeout(r, 900)); continue; }
        return null;
      }
      if (!res.ok) return null;
      data = JSON.parse(await boundedFetchText(res));
    } catch {
      if (attempt < 2) { await new Promise((r) => setTimeout(r, 700)); continue; }
      return null;
    }
    return (mediaType === 'tv' ? data.name : data.title) || null;
  }
  return null;
}

// ─── main sweep ─────────────────────────────────────────────────────────────
async function getStreams(tmdbId, mediaType, season, episode, preTitle) {
  try {
    if (mediaType === 'tv' && (season == null || episode == null)) return [];
    // preTitle: the Source wrapper already resolved the name through the
    // repo's getTmdbNameAndYear (429-backoff + cache law) — a real name skips
    // the redundant upstream fetch entirely; the "TMDB <id>" degraded face
    // and absent values fall through to the retrying standalone path.
    const pt = typeof preTitle === 'string' ? preTitle.trim() : '';
    const title = (pt && !/^TMDB \d/.test(pt)) ? pt : await resolveTmdbTitle(tmdbId, mediaType);
    if (!title) return [];

    const hit = await resolveAnimeCode(title, null, mediaType);
    if (!hit) return [];
    const { code: animeCode, primary } = hit;

    // movie → the card's own playable code; series → episode mapping.
    let episodeCode = primary;
    if (mediaType !== 'movie') {
      const ctxData = await getContext(primary);
      if (!ctxData) return [];
      episodeCode = pickEpisodeCodeFromContext(ctxData, season, episode);
    }
    if (!episodeCode) return [];

    const sources = await getSourcesPayload(episodeCode);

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
            _episodeRef: episodeCode,
          };
          const dmId = s.privateId || s.videoId;
          if (s.platform === 'dailymotion' && dmId) {
            const master = await resolveDailymotionMaster(dmId, animeCode);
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
    const out = resolved.flat().filter((s) => s.url && !seen.has(s.url) && seen.add(s.url));
    // Task 623d observability rider (the Task-622 filmu class): a silent zero
    // is indistinguishable from an upstream failure in the monitor history —
    // log WHICH stage delivered nothing so probe verdicts are diagnosable.
    if (out.length === 0) {
      console.log(`[animecube] honest zero: matched=${animeCode || 'none'} episodeCode=${episodeCode || 'none'} sources=${sources.length} resolved=${resolved.flat().length}`);
    }
    return out;
  } catch (e) {
    console.error(`[animecube] sweep error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  // probe hooks (Task-623 re-port surface)
  resolveAnimeCode,
  getContext,
  pickEpisodeCodeFromContext,
  getSourcesPayload,
  decryptSourcesPayload,
};
