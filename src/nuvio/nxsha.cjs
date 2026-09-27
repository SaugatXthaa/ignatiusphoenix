// src/nuvio/nxsha.cjs — nxsha.space embed API client (Task 111)
// =========================================================================
// Reverse-engineered from the nxsha.space embed player (web + API RE'd live,
// protocol verified end-to-end on movie/series/anime probes):
//
//   1. GET /api/servers?q=<ENC>            → {_hash} → {servers:[…]}
//   2. GET /api/sources?q=<ENC>&provider=X → {_hash} → {sources:[…]}
//
//   ENC = AES-encrypt(JSON payload + _req_ts + _req_salt) with the site's
//   static player key, OpenSSL-salted CryptoJS output, then URL-safe base64
//   (+'-' '/'_' '='stripped). The server replies with the same encoding in
//   `_hash`; decode → payload (._req_* stripped).
//
//   payload = { provider, tmdbId, imdb_id, type: 'movie'|'tv',
//               season, episode, ex_lang }
//
// SERVER CHOICE (verified live from datacenter egress):
//   rive-citadel — per-language DIRECT HLS masters (img1.*.com/hls_mps/…),
//     200 from datacenter IPs, zero extra headers, media playlists serve
//     .jpg-suffixed TS segments (playable, verified bytes). Movies: EN/HI/
//     TA/TE/KN… audio tracks. Series/ANIME: Japanese original (SUB) +
//     English/Hindi/Tamil/Telugu dubs — the anime SUB+DUB requirement.
//   nitro      — wts.itsnitrox.tech answers 403 to datacenter egress on
//     movies (verified) → excluded (would ship dead cards).
//   bkl-blast  — linkmove.mbaccess.site is DNS-dead (ENOTFOUND) → excluded.
//   mbox/mhbox — wrapper pages 403 + org_uri 429 from datacenter egress,
//     mhbox emits DASH .mpd (not Stremio direct-play) → excluded.
//
// Only rive-citadel ships: every card is directly playable or nothing does.

'use strict';

const crypto = require('crypto');
const CryptoJS = require('crypto-js');

const BASE = process.env.NXSHA_BASE || 'https://nxsha.space';
// Player AES key (extracted verbatim from the embed bundle chunk
// 0fo9av_cihir0.js: String.fromCharCode(83,56,120,…)). Rotating it only
// requires re-extracting this constant — everything else is protocol.
const AES_KEY = process.env.NXSHA_AES_KEY || String.fromCharCode(83, 56, 120, 33, 74, 107, 52, 90, 80, 49, 117, 71, 56, 36, 109, 121);
const SCRAPER = process.env.NXSHA_SCRAPER || 'rive-citadel';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = Number(process.env.NXSHA_TIMEOUT_MS || 12000);

function log(...a) { if (process.env.DEBUG_SCRAPERS) console.log('[nxsha]', ...a); }

function encodeData(obj) {
  const withStamp = { ...obj, _req_ts: Date.now(), _req_salt: Math.random().toString(36).substring(2, 12) };
  return CryptoJS.AES.encrypt(JSON.stringify(withStamp), AES_KEY)
    .toString()
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

function decodeData(hash) {
  if (!hash) return null;
  try {
    let x = String(hash).replace(/-/g, '+').replace(/_/g, '/');
    while (x.length % 4 !== 0) x += '=';
    const pt = CryptoJS.AES.decrypt(x, AES_KEY).toString(CryptoJS.enc.Utf8);
    if (!pt) return null;
    const out = JSON.parse(pt);
    delete out._req_ts; delete out._req_salt;
    return out;
  } catch { return null; }
}

async function apiGet(path, queryObj, fetcher, ctx) {
  const url = `${BASE}${path}?q=${encodeURIComponent(encodeData(queryObj))}`;
  // Task 111: route through the addon's Fetcher when available — its 403
  // got-scraping fallback is the strongest transport we have (chrome TLS
  // impersonation); nxsha.space sits behind Cloudflare. Bare fetch remains
  // the no-fetcher fallback (local tooling).
  if (fetcher && ctx && typeof fetcher.fetchWithTimeout === 'function') {
    const r = await fetcher.fetchWithTimeout(ctx, new URL(url), {
      timeout: TIMEOUT_MS,
      headers: { 'User-Agent': UA, Referer: `${BASE}/`, Accept: 'application/json' },
    });
    if (r.status >= 400) throw new Error(`HTTP ${r.status} on ${path}`);
    const data = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {});
    return decodeData((JSON.parse(data))?._hash);
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: `${BASE}/`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
  const j = await res.json();
  return decodeData(j?._hash);
}

// Language label → Stremio-friendly tag. "720p | English" → {height:720,
// lang:'English'}. Unknown shapes pass through untouched.
function parseLabel(label) {
  const raw = String(label || '');
  const parts = raw.split('|').map(s => s.trim()).filter(Boolean);
  const height = (() => {
    for (const p of parts) { const m = p.match(/(\d{3,4})\s*p/i); if (m) return parseInt(m[1], 10); }
    const m = raw.match(/(\d{3,4})\s*p/i); return m ? parseInt(m[1], 10) : undefined;
  })();
  const langParts = parts.filter(p => !/^\d{3,4}p$/i.test(p));
  const lang = langParts.length ? langParts.join(' ') : parts[0] || '';
  return { height, lang };
}

async function getStreams(descriptor, type = 'movie', season = null, episode = null) {
  const isTv = String(type) === 'tv';
  const tmdbId = String(descriptor?.tmdbId || '');
  if (!tmdbId) { log('no tmdbId in descriptor — nxsha API is TMDB-keyed'); return []; }

  // 1. servers — proves the id exists upstream + keeps the scraper name live
  let servers;
  try {
    const payload = await apiGet('/api/servers', {
      tmdbId, imdb_id: descriptor?.imdbId || '', type: isTv ? 'tv' : 'movie',
      season: isTv ? String(season || '') : '', episode: isTv ? String(episode || '') : '',
    }, descriptor?.fetcher, descriptor?.ctx);
    servers = Array.isArray(payload?.servers) ? payload.servers : [];
  } catch (e) { log(`servers error: ${e.message}`); return []; }
  const server = servers.find(s => s?.scraper === SCRAPER && s?.web_support !== false);
  if (!server) { log(`server '${SCRAPER}' not offered`); return []; }
  log(`server found: ${server.name}`);

  // 2. sources for that server — payload shape: { sources: [...] }
  let sources;
  try {
    const payload = await apiGet('/api/sources', {
      ex_lang: false, provider: SCRAPER, tmdbId, imdb_id: descriptor?.imdbId || '',
      type: isTv ? 'tv' : 'movie',
      season: isTv ? String(season || '') : '', episode: isTv ? String(episode || '') : '',
    }, descriptor?.fetcher, descriptor?.ctx);
    sources = Array.isArray(payload?.sources) ? payload.sources : [];
  } catch (e) { log(`sources error: ${e.message}`); return []; }
  if (!Array.isArray(sources) || sources.length === 0) { log('no sources'); return []; }

  const out = [];
  const seen = new Set();
  for (const s of sources) {
    const url = typeof s?.url === 'string' && /^https?:\/\//.test(s.url) ? s.url : null;
    if (!url || seen.has(url)) continue;
    if (s?.isEmbed === true) continue; // never ship player-page wrappers
    if (!/\.m3u8(\?|$)/i.test(url)) continue; // rive-citadel is HLS-only
    seen.add(url);
    const { height, lang } = parseLabel(s.label || s.quality || '');
    // Anime semantics: Japanese = original SUB audio; everything else = DUB.
    const isJapaneseAudio = /japan|jpn/i.test(lang);
    const nameTag = isTv ? (isJapaneseAudio ? 'SUB' : 'DUB') : '';
    out.push({
      url,
      quality: `${height || 720}p`,
      title: `${server.name || 'NxSHA'}${lang ? ` · ${lang}` : ''}`,
      name: nameTag ? `[${nameTag}] ${lang || ''}`.trim() : (lang || 'NxSHA'),
      _height: height || 720,
      _lang: lang,
      _isDub: isTv && !isJapaneseAudio,
      headers: {},
    });
  }
  // Highest quality first, then stable order
  out.sort((a, b) => (b._height || 0) - (a._height || 0));
  log(`${out.length} playable source(s)`);
  return out;
}

module.exports = { getStreams, encodeData, decodeData, parseLabel };
