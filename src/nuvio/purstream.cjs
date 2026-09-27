// src/nuvio/purstream.cjs — PurStream (purstream.<tld>) clean scraper
// ─────────────────────────────────────────────────────────────────────────────
// Reverse-engineered from the deobfuscated Nuvio provider
// (download/deobfuscated/purstream.deobfuscated.js) and LIVE-VERIFIED
// end-to-end from the sandbox before integration (Task 110 probe 1):
//
//   0. Domain detection: raw.githubusercontent.com/wooodyhood/nuvio-repo/
//      main/domains.json → { purstream: "<tld>" } → api.purstream.<tld>.
//      That repo is GONE (404 verified 2026-09-27) → env override first
//      (PURSTREAM_TLD), then the live-detection attempt, then fallback 'club'
//      (api.purstream.club verified serving).
//   1. GET /api/v1/search-bar/search/<query>
//        → { data:{ items:{ movies:{ items:[{id,title,release_date,isAnime}] } } } }
//      (TV shows live in the same "movies" bucket — verified with GoT)
//   2. Movie: GET /api/v1/media/<id>/sheet → data.items.urls[] = {url, name}
//      TV:     GET /api/v1/stream/<id>/episode?season=S&episode=E
//                     → data.items.sources[] = {stream_url, source_name, format}
//   3. Entry names encode quality+audio: "pulse | 1080p | MULTI" /
//      "… | 4K | VF" / "… | VOSTFR"
//
// PLAYBACK VERIFICATION (sandbox, 2026-09-27):
//   - Master m3u8 (free.finepulfe.xyz) answers 200 vnd.apple.mpegurl with NO
//     Referer and no special UA → ship DIRECT (no proxy hop).
//   - The master carries EXT-X-MEDIA audio groups (Français DEFAULT + more)
//     → player-switchable multi-language audio in ONE card (multi-audio meta).
//   - Quality names reach "4K"; audio VF/VOSTFR/MULTI.
//   - Subtitles: HLS-native tracks when present; no external subtitle files in
//     the API — multi-language SUBTITLE FILES come from Castle; this source
//     contributes multi-language AUDIO + 4K HLS.

'use strict';

const { env, PURSTREAM_TMDB_KEY: PURSTREAM_TMDB_KEY_SECRET } = require('../utils/site-secrets.cjs');

const DOMAINS_URL = env('PURSTREAM_DOMAINS_URL', 'https://raw.githubusercontent.com/wooodyhood/nuvio-repo/main/domains.json');
const PURSTREAM_TLD_OVERRIDE = env('PURSTREAM_TLD', '');
const PURSTREAM_FALLBACK_TLD = 'club';
// TMDB key from site-secrets.cjs (central rotation registry)
const TMDB_KEY = PURSTREAM_TMDB_KEY_SECRET;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const ENDPOINT_TTL_MS = 60 * 60 * 1000;
let _endpoint = null; // { api, referer, tld, ts }
let _endpointPromise = null;

function log(...a) { if (process.env.PURSTREAM_DEBUG) console.log('[purstream]', ...a); }

function endpointForTld(tld) {
  return {
    tld,
    api: `https://api.purstream.${tld}/api/v1`,
    referer: `https://purstream.${tld}/`,
  };
}

async function detectPurstreamEndpoint() {
  if (_endpoint && Date.now() - _endpoint.ts < ENDPOINT_TTL_MS) return _endpoint;
  if (_endpointPromise) return _endpointPromise;
  _endpointPromise = (async () => {
    // 1. Explicit env override wins — zero network round-trips
    if (PURSTREAM_TLD_OVERRIDE) {
      _endpoint = { ...endpointForTld(PURSTREAM_TLD_OVERRIDE), ts: Date.now() };
      return _endpoint;
    }
    // 2. Live detection from the Nuvio domains.json (short timeout — it 404s
    //    as of 2026-09; kept for self-healing if the repo reappears)
    try {
      const res = await fetch(DOMAINS_URL, { signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        const json = await res.json();
        const tld = json && json.purstream;
        if (tld && /^[a-z.]{2,10}$/i.test(tld)) {
          _endpoint = { ...endpointForTld(tld), ts: Date.now() };
          log('domain detected from domains.json:', tld);
          return _endpoint;
        }
      }
    } catch { /* fall through to fallback */ }
    // 3. Verified fallback
    _endpoint = { ...endpointForTld(PURSTREAM_FALLBACK_TLD), ts: Date.now() };
    return _endpoint;
  })().finally(() => { _endpointPromise = null; });
  return _endpointPromise;
}


// ── Transport ladder (Task 110) ──────────────────────────────────────────────
// PROD EVIDENCE: plain fetch 403s from Render's egress (api.purstream.club
// serves the API 200 from the sandbox but 403s Render's IP class — CF
// WAF/IP-rule). Ladder per guide §4.4: got-scraping (Chrome TLS + header
// generator) → curl (different TLS fingerprint again) → plain fetch.
// First NON-4xx response wins; the ladder is shared by every API call.
let _got = null;
async function loadGot() {
  if (_got !== null) return _got;
  try { const m = await import('got-scraping'); _got = m.gotScraping || m.default || m.got; }
  catch { _got = false; }
  return _got;
}
let _curlStatus = null;
async function loadCurlStatus() {
  if (_curlStatus !== null) return _curlStatus;
  try { _curlStatus = require('../utils/cf-fetch.cjs').fetchWithCurlStatus; }
  catch { _curlStatus = false; }
  return _curlStatus;
}

const LADDER_TIMEOUT = 12000;


// Strike circuit: upstream IP-gates (CF WAF) can't be solved by transports.
// After 3 consecutive ladder failures skip got-scraping/curl for 10 minutes
// (bounds wave-0 slot cost; a single success resets immediately → self-heals).
let _gateStrikes = 0;
let _gateUntil = 0;
const GATE_STRIKES = 3;
const GATE_COOLDOWN_MS = 10 * 60 * 1000;
function ladderEnabled() { return Date.now() >= _gateUntil; }
function noteLadderFailure() {
  if (++_gateStrikes >= GATE_STRIKES) { _gateUntil = Date.now() + GATE_COOLDOWN_MS; _gateStrikes = 0; }
}
function noteLadderSuccess() { _gateStrikes = 0; _gateUntil = 0; }

async function fetchJsonSmart(url, referer) {
  const headers = { 'User-Agent': UA, Accept: 'application/json' };
  if (referer) headers.Referer = referer;
  const useLadder = ladderEnabled();
  // 1. got-scraping — Chrome header generator + TLS
  const gs = useLadder ? await loadGot() : null;
  if (gs) {
    try {
      const res = await gs(url, { headers, timeout: { request: LADDER_TIMEOUT }, throwHttpErrors: false, http2: false, retry: { limit: 0 } });
      if (res.statusCode < 400) {
        return { status: res.statusCode, json: (typeof res.body === 'string' ? JSON.parse(res.body) : res.body) };
      }
    } catch { /* fall through */ }
  }
  // 2. curl — second TLS fingerprint
  const curlStatus = await loadCurlStatus();
  if (curlStatus) {
    try {
      const r = await curlStatus(url, { headers, maxTimeSec: Math.ceil(LADDER_TIMEOUT / 1000) });
      if (r.status < 400) return { status: r.status, json: JSON.parse(r.text) };
    } catch { /* fall through */ }
  }
  // 3. plain fetch (sandbox-verified baseline)
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(LADDER_TIMEOUT) });
  let json = null;
  try { json = await res.json(); noteLadderSuccess(); }
  catch { noteLadderFailure(); throw new Error(`purstream API returned non-JSON (status ${res.status}) — egress-gated class`); }
  return { status: res.status, json };
}

function headersFor(endpoint) {
  return { 'User-Agent': UA, Referer: endpoint.referer };
}

// ── TMDB metadata (fr title for search, en title for display) ────────────────
async function tmdbJson(path) {
  const res = await fetch(`https://api.themoviedb.org/3${path}${path.includes('?') ? '&' : '?'}api_key=${TMDB_KEY}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  return res.json();
}

async function getTmdbDetails(tmdbId, type) {
  try {
    const d = await tmdbJson(`/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}?language=en-US`);
    const date = d.release_date || d.first_air_date || '';
    const runtime = type === 'tv' ? (d.episode_run_time || [])[0] : d.runtime;
    return {
      enName: d.title || d.name || 'Purstream',
      year: date ? String(date).split('-')[0] : '',
      duration: runtime ? `${runtime} min` : '',
    };
  } catch {
    return { enName: 'Purstream', year: '', duration: '' };
  }
}

async function getTmdbSearchMeta(tmdbId, type) {
  try {
    const d = await tmdbJson(`/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}?language=fr-FR`);
    return {
      fr: d.title || d.name || '',
      orig: d.original_title || d.original_name || '',
      year: parseInt(String(d.release_date || d.first_air_date || '').slice(0, 4), 10) || null,
    };
  } catch {
    return { fr: '', orig: '', year: null };
  }
}

// ── PurStream API ────────────────────────────────────────────────────────────
function cleanTitle(s) {
  if (!s) return '';
  return String(s).toLowerCase()
    .replace(/[àáâãäå]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i')
    .replace(/[òóôõö]/g, 'o').replace(/[ùúûü]/g, 'u').replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ').trim();
}

async function searchPurstream(endpoint, query) {
  const { status, json } = await fetchJsonSmart(`${endpoint.api}/search-bar/search/${encodeURIComponent(query).slice(0, 90)}`, endpoint.referer);
  if (status >= 400) throw new Error(`search HTTP ${status}`);
  const items = json?.data?.items?.movies?.items
    || json?.data?.items?.tv?.items
    || json?.data?.items?.animes?.items
    || [];
  return Array.isArray(items) ? items : [];
}

async function findPurstreamId(endpoint, candidates, year) {
  for (const query of candidates.filter(Boolean)) {
    try {
      const items = await searchPurstream(endpoint, query);
      if (items.length === 0) continue;
      const want = cleanTitle(query);
      const matched = items.find(it => {
        const t = cleanTitle(it.title);
        const itemYear = parseInt(String(it.release_date || '').slice(0, 4), 10) || null;
        return t === want && (!year || !itemYear || Math.abs(year - itemYear) <= 1);
      }) || items.find(it => cleanTitle(it.title) === cleanTitle(query))
        || items[0];
      if (matched?.id != null) return matched;
    } catch (e) {
      // Task 110: ALWAYS log (not debug-gated) — /debug/source telemetry is
      // the only window into Render egress failures (the prod IP-gate class).
      console.log(`[purstream] search "${query}" failed: ${e.message}`);
    }
  }
  return null;
}

async function fetchMovieSources(endpoint, id) {
  const { status, json } = await fetchJsonSmart(`${endpoint.api}/media/${id}/sheet`, endpoint.referer);
  if (status >= 400) throw new Error(`sheet HTTP ${status}`);
  return json?.data?.items?.urls || [];
}

async function fetchEpisodeSources(endpoint, id, season, episode) {
  const { status, json } = await fetchJsonSmart(`${endpoint.api}/stream/${id}/episode?season=${season || 1}&episode=${episode || 1}`, endpoint.referer);
  if (status >= 400) throw new Error(`episode HTTP ${status}`);
  return json?.data?.items?.sources || [];
}

// ── Normalization ────────────────────────────────────────────────────────────
function parseLang(name) {
  const n = String(name || '').toUpperCase();
  if (n.includes('VOSTFR')) return 'VOSTFR';
  if (n.includes('MULTI') || n.includes('DUAL')) return 'Multi';
  if (n.includes('VF')) return 'VF';
  return 'Multi';
}
function parseQuality(name) {
  const n = String(name || '').toUpperCase();
  if (n.includes('4K')) return '4K';
  if (n.includes('2160')) return '4K';
  if (n.includes('1440')) return '1440p';
  if (n.includes('1080')) return '1080p';
  if (n.includes('720')) return '720p';
  return 'HD';
}
function audioTracksFor(lang) {
  // Audio semantics (French release naming):
  //   VF     = French-dubbed audio
  //   VOSTFR = original audio (usually English) + French subs
  //   Multi  = French + original English audio groups in the HLS master
  if (lang === 'VF') return ['Français'];
  if (lang === 'VOSTFR') return ['English', 'Français'];
  return ['Français', 'English'];
}
function qualityHeight(q) {
  if (q === '4K') return 2160;
  if (q === '1440p') return 1440;
  if (q === '1080p') return 1080;
  if (q === '720p') return 720;
  return undefined;
}

function normalizeSources(entries, meta, kind) {
  const out = [];
  for (const e of (entries || [])) {
    const url = e.url || e.stream_url;
    if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) continue;
    if (!/\.m3u8|\.mp4/i.test(url) && !/m3u8|mp4/i.test(e.format || '')) continue;
    const name = e.name || e.source_name || 'Purstream';
    const quality = parseQuality(name);
    const lang = parseLang(name);
    const format = (e.format || (/\.mp4/i.test(url) ? 'mp4' : 'm3u8')).toLowerCase();
    const height = qualityHeight(quality);
    out.push({
      name: `Purstream${lang === 'Multi' ? '' : ` [${lang}]`} - ${quality}`,
      title: `${meta.displayTitle} — ${quality} · ${lang === 'VOSTFR' ? 'VOSTFR (original + FR subs)' : lang === 'VF' ? 'VF (French audio)' : 'Multi-audio FR+EN'}${meta.duration ? ` · ${meta.duration}` : ''}`,
      url,
      quality,
      format,
      audioTracks: audioTracksFor(lang),
      isMultiAudio: lang !== 'VF',
      _height: height,
      provider: 'purstream',
      kind,
    });
  }
  // Highest quality first, dedupe by url
  const seen = new Set();
  return out
    .filter(s => (seen.has(s.url) ? false : (seen.add(s.url), true)))
    .sort((a, b) => (b._height || 0) - (a._height || 0));
}

// ── main ─────────────────────────────────────────────────────────────────────
// getStreams({title, year}, type, season, episode) → stream objects
async function getStreams(descriptor, type = 'movie', season = null, episode = null) {
  const isTv = String(type) === 'tv';
  const endpoint = await detectPurstreamEndpoint();
  log(`getStreams "${descriptor.title}" (${descriptor.year}) type=${type} endpoint=${endpoint.api}`);

  const [details, searchMeta] = await Promise.all([
    getTmdbDetails(descriptor.tmdbId, type),
    getTmdbSearchMeta(descriptor.tmdbId, type),
  ]);

  const found = await findPurstreamId(
    endpoint,
    [searchMeta.fr, searchMeta.orig, descriptor.title],
    searchMeta.year || descriptor.year,
  );
  if (!found) { log('no search match'); return []; }
  log(`match: #${found.id} ${found.title}`);

  const displayTitle = isTv && season && episode
    ? `${details.enName} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
    : `${details.enName}${details.year ? ` (${details.year})` : ''}`;
  const meta = { displayTitle, duration: details.duration };

  let entries;
  if (isTv) entries = await fetchEpisodeSources(endpoint, found.id, season, episode);
  else entries = await fetchMovieSources(endpoint, found.id);

  const streams = normalizeSources(entries, meta, isTv ? 'episode' : 'movie');
  log(`returning ${streams.length} streams`);
  return streams;
}

module.exports = { getStreams, detectPurstreamEndpoint, parseQuality, parseLang, cleanTitle };
