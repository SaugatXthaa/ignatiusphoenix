// src/nuvio/nxsha.cjs — NxSHA (nxsha.space) multi-server aggregator (Task 112)
// =========================================================================
// nxsha.space is a TMDB-keyed streaming hub whose embed API exposes 34
// upstream servers (16 flagged web_support) behind an AES-encrypted JSON
// protocol, plus an /api/subtitles endpoint that returns multi-language
// OpenSubtitles download links for every title (verified: 31/24/13 tracks
// across movie/series/anime probes).
//
// PROTOCOL (reverse-engineered live, unchanged from Task 111):
//   GET /api/servers?q=<ENC>               → {_hash} → {servers:[…]}
//   GET /api/sources?q=<ENC>               → {_hash} → {sources:[…]}
//   GET /api/subtitles?q=<ENC>             → {_hash} → {subtitles:[…]}
//   ENC = AES(JSON payload + _req_ts + _req_salt, static player key),
//   OpenSSL-salted CryptoJS output, URL-safe base64 (+'-' '/'_' '='stripped).
//
// TRANSPORT (user directive: "use curl and got scraping to make it work"):
//   The nxsha API and several upstream CDNs are TLS-fingerprint gated:
//   node's undici handshake 403s where curl passes (measured: nitro HLS
//   master 403 via fetch, 200 #EXTM3U via curl from the same egress in the
//   same minute). Ladder per request: curl (fetchWithCurlStatus) →
//   got-scraping (Chrome TLS) → plain fetch. curl exists on the Render
//   runtime (proven by the cf-fetch ladders already in production).
//
// SERVER COVERAGE ("make it work for all"):
//   Every server the API offers is queried and classified — no hardcoded
//   exclusions. Cards ship ONLY what can play DIRECTLY:
//     • HLS masters (.m3u8)            → direct play
//     • direct video files (.mp4/.mkv) → direct play
//     • proven direct-file proxies     → direct play (streamflix's
//       *.workers.dev file relay answers 200 video/x-matroska, 1.5 GB
//       verified; moviesdrive's googleusercontent answers 206 MKV)
//   Skipped: isEmbed player pages, DASH (.mpd — not Stremio direct-play),
//   and page-wrapper hosts (HubCloud/HubDrive/HubCdn/pixeldrain/linkmove/
//   /xbm relays) — those are the dedicated sources' job, shipping them raw
//   would be dead cards.
//
// VALIDATION (no dead cards): media hosts drift fast (rive-citadel went
//   200→"Sign expired" within one day; vidking's 4K path CF-challenges
//   datacenter egress while its sibling path passes). One representative
//   URL per server is sniffed through curl (HLS must answer #EXTM3U; files
//   must answer 200/206 with video magic bytes or content-type). Servers
//   failing the sniff are skipped for this request (10-min per-host cache
//   bounds the cost) — nothing hardcoded, self-healing when upstreams
//   rotate back.
//
// SUBTITLES: /api/subtitles tracks (provider "opensubtitle") attach to
//   every card as {id,url,lang} external files — multi-language for all
//   (en/pt/ar/sr/bn/fa/hu/es/ru/hr/tr/fr/ro/id/bg/sk/uk/vi/nl/de/mk/zt/
//   sv/el/ja/ko/cs/bs/zh… verified live). Links verified 200 SRT.
//
// ANIME (TV path) — sub+dub in-band: labels carrying Japanese/original
//   audio → [SUB] cards; explicit "dub" labels → [DUB]; multi-language
//   labels (e.g. castle's "[English, Tamil, Hindi, Telugu, Japanese]")
//   ship as multi-audio cards covering both. OpenSubtitles ja tracks ride
//   on every card as well.

'use strict';

const dns = require('dns').promises;
const crypto = require('crypto');
const CryptoJS = require('crypto-js');
const { fetchWithCurlStatus, SHORT_UA } = require('../utils/cf-fetch.cjs');

const BASE = process.env.NXSHA_BASE || 'https://nxsha.space';
// Player AES key (extracted verbatim from the embed bundle chunk
// 0fo9av_cihir0.js: String.fromCharCode(83,56,120,…)). Rotating it only
// requires re-extracting this constant — everything else is protocol.
const AES_KEY = process.env.NXSHA_AES_KEY || String.fromCharCode(83, 56, 120, 33, 74, 107, 52, 90, 80, 49, 117, 71, 56, 36, 109, 121);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = Number(process.env.NXSHA_TIMEOUT_MS || 9000);
const SERVER_PARALLELISM = 11;
const VALIDATE_TTL_MS = 10 * 60 * 1000;
const CARDS_PER_SERVER_CAP = 6;
const TOTAL_CARD_CAP = 60;
const SUB_CAP = 40;
const GLOBAL_DEADLINE_MS = Number(process.env.NXSHA_DEADLINE_MS || 22000);

function log(...a) { if (process.env.DEBUG_SCRAPERS) console.log('[nxsha]', ...a); }

// ─── AES protocol ────────────────────────────────────────────────────────────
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

// ─── Transport ladder: curl → got-scraping → plain fetch ────────────────────
let _gotScraping = null;
function gotScrapingFn() {
  if (_gotScraping !== null) return _gotScraping;
  try {
    const m = require('got-scraping');
    _gotScraping = m.gotScraping || (m.default && m.default.gotScraping) || null;
  } catch { _gotScraping = null; }
  return _gotScraping;
}

// Mirror rungs — third-party fetchers whose egress nxsha.space does not
// block (the API host IP-gates Render's ranges specifically; measured 403
// CF-block page via /debug/rawfetch on the Task 112 prod deploy).
function apiMirrors(url) {
  if (process.env.NXSHA_MIRRORS === 'off') return [];
  const e = encodeURIComponent(url);
  return [
    `https://api.allorigins.win/raw?url=${e}`,
    `https://api.codetabs.com/v1/proxy?quest=${e}`,
    `https://api.corsproxy.io/?url=${e}`,
  ];
}

function warnOnce(msg) { console.warn(`[nxsha] ${msg}`); }

// Latch: once the direct rungs all fail and a mirror succeeds, flip to
// mirrors-first for the rest of the process — saves ~3 wasted rungs × N
// calls on IP-gated deployments (Render) and keeps the deadline budget.
let mirrorMode = false;

async function ladderText(url, { headers = {}, timeoutMs = TIMEOUT_MS, allowMirrors = true } = {}) {
  const hh = { 'User-Agent': UA, Referer: `${BASE}/`, Accept: 'application/json,text/html,*/*', ...headers };
  const shortUaHeaders = { ...hh, 'User-Agent': SHORT_UA };
  const path = new URL(url).pathname;
  if (mirrorMode && allowMirrors) {
    for (const murl of apiMirrors(url)) {
      try {
        const r = await fetch(murl, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(timeoutMs + 3000) });
        if (r.ok) {
          const body = await r.text();
          if (body && body.trim().startsWith('{')) return body;
          warnOnce(`mirror non-JSON on ${path}`);
        } else warnOnce(`mirror ${r.status} on ${path}`);
      } catch (e) { warnOnce(`mirror error on ${path}: ${String(e.message).slice(0, 100)}`); }
    }
  }
  // 1) curl — passes TLS-fingerprint gates that node's handshake fails.
  // NXSHA_PROXY (or the standard HTTPS_PROXY/HTTPS_PROXY envs, which curl
  // honors natively) routes the rung through an outbound proxy — the ONLY
  // transport that can reach nxsha.space from an IP-class-blocked host:
  // measured on the Task-112 prod deploy: curl 403 + got 403 + fetch 403
  // (CF block page) + all 3 public mirrors also IP-blocked (they relayed
  // the same 403 HTML). The zone allowlists residential/sandbox egress only.
  const proxyArgs = process.env.NXSHA_PROXY ? ['-x', process.env.NXSHA_PROXY] : [];
  try {
    const { status, text } = await fetchWithCurlStatus(url, { headers: shortUaHeaders, maxTimeSec: Math.ceil(timeoutMs / 1000), extraArgs: proxyArgs });
    if (status === 200 && text) return text;
    warnOnce(`curl ${status} on ${path}${proxyArgs.length ? ' (via proxy)' : ''}`);
  } catch (e) { warnOnce(`curl error on ${path}: ${String(e.message).slice(0, 110)}`); }
  // 2) got-scraping — Chrome TLS impersonation
  const gs = gotScrapingFn();
  if (gs) {
    try {
      const r = await gs({
        url, headers: hh, headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'], locales: ['en-US'] },
        timeout: { request: timeoutMs }, retry: { limit: 0 }, followRedirect: true,
      });
      if (r.statusCode === 200 && r.body) return typeof r.body === 'string' ? r.body : r.body.toString();
      warnOnce(`got-scraping ${r.statusCode} on ${path}`);
    } catch (e) { warnOnce(`got-scraping error on ${path}: ${String(e.message).slice(0, 110)}`); }
  }
  // 3) plain fetch
  try {
    const r = await fetch(url, { headers: hh, signal: AbortSignal.timeout(timeoutMs) });
    if (r.ok) return r.text();
    warnOnce(`fetch ${r.status} on ${path}`);
  } catch (e) { warnOnce(`fetch error on ${path}: ${String(e.message).slice(0, 110)}`); }
  // 4) mirrors — raw-body third-party proxies (their egress is not IP-gated)
  if (allowMirrors) {
    for (const murl of apiMirrors(url)) {
      try {
        const r = await fetch(murl, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(timeoutMs + 3000) });
        if (r.ok) {
          const body = await r.text();
          if (body && body.trim().startsWith('{')) {
            if (!mirrorMode) { mirrorMode = true; warnOnce(`direct egress blocked for ${BASE} — latched to mirror transports`); }
            return body;
          }
          warnOnce(`mirror non-JSON on ${path}`);
        } else warnOnce(`mirror ${r.status} on ${path}`);
      } catch (e) { warnOnce(`mirror error on ${path}: ${String(e.message).slice(0, 100)}`); }
    }
  }
  throw new Error(`all transports failed on ${path}`);
}

async function apiGet(path, queryObj) {
  const url = `${BASE}${path}?q=${encodeURIComponent(encodeData(queryObj))}`;
  const text = await ladderText(url);
  const j = JSON.parse(text);
  return decodeData(j?._hash);
}

// ─── Label parsing ───────────────────────────────────────────────────────────
// "720p | English" / "[English] - 720P" / "[Hindi, English] - 720P" /
// "Hindi dub : 1080" / "Original Audio : 1080,720,480" / "Vietsub (Full)" /
// "1080p" / "Multi" / long release filenames (MoviesDrive class)
function parseLabel(label, url = '') {
  const raw = String(label || '');
  const hay = `${raw} ${url}`;
  let height;
  const hM = raw.match(/(\d{3,4})\s*p/i) || url.match(/\/(\d{3,4})(p)?\//);
  if (hM) height = parseInt(hM[1], 10);
  if (!height && /2160|4k/i.test(hay)) height = 2160;
  if (!height && /1080/i.test(hay)) height = 1080;
  if (!height && /720/i.test(hay)) height = 720;
  if (!height && /480/i.test(hay)) height = 480;

  // language extraction — scan the FULL label (bracket group first so the
  // "[Hindi, English] - 720P" shape stays authoritative)
  let langs = [];
  const bracket = raw.match(/\[([^\]]+)\]/);
  const scanZones = [
    bracket ? bracket[1] : '',
    raw.replace(/\d{3,4}\s*p/gi, ' ')
      .replace(/\b(dual|audio|dub(bed)?|web-dl|webrip|hevc|h\.26[45]|x26[45]|aac|ddp?|5\.1|esub|esubs|org|10bit|bluray|amzn|netflix|remux|hdr|proper|repack)\b/gi, ' '),
  ];
  const KNOWN = ['English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Japanese', 'Punjabi', 'Bengali', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Arabic', 'Indonesian', 'Vietnamese', 'Korean', 'Chinese', 'Mandarin', 'Cantonese', 'Thai', 'Turkish', 'Russian', 'Polish', 'Dutch'];
  for (const zone of scanZones) {
    if (!zone) continue;
    for (const k of KNOWN) {
      if (new RegExp(`\\b${k}\\b`, 'i').test(zone) && !langs.some(l => l.toLowerCase() === k.toLowerCase())) langs.push(k);
    }
  }
  if (/\bvietsub\b/i.test(raw) && !langs.includes('Vietnamese')) langs.push('Vietnamese');
  const isDubLabel = /\bdub(bed)?\b|lồng tiếng/i.test(raw);
  const isOriginal = /original audio|\bost\b|japan|jpn/i.test(raw);
  const isMulti = /dual audio|multi audio|multi-lang|^multi$/i.test(raw) || langs.length > 1;
  const lang = langs.join(', ');
  return { height, lang, isDubLabel, isOriginal, isMulti };
}

// ─── Source classification ───────────────────────────────────────────────────
const MEDIA_EXT = /\.(m3u8|mp4|mkv|webm|avi|mov|ts|m4v)(\?|$)/i;
const WRAPPER_HOST = /hubcloud|hubcdn|gdflix|pixeldrain|drive\./i;
// Proven direct-file relays: streamflix's workers.dev file proxy answers
// 200 video/x-matroska (1.5 GB verified) — keep; /xbm and ?url= page relays
// (bkl.itsnitrox.tech, noxtv, valhallastream) answered 427/HTML → skip.
function classify(url) {
  const u = String(url || '');
  if (/\.mpd(\?|$)/i.test(u)) return 'dash';
  if (/\.m3u8(\?|$)/i.test(u)) return 'hls';
  if (/\.(mp4|mkv|webm|avi|mov|ts|m4v)(\?|$)/i.test(u)) return 'file';
  if (/video-downloads\.googleusercontent\.com/i.test(u)) return 'file'; // 206 video/x-matroska verified
  if (/\.workers\.dev\//i.test(u) && !/\?(url|id)=/i.test(u)) return 'file';
  if (/\.workers\.dev\//i.test(u) && /\?url=.*\.(mp4|mkv)/i.test(u)) return 'file'; // direct-file relay
  if (WRAPPER_HOST.test(u)) return 'wrapper';
  if (/\?(url|id)=/i.test(u) || /\/xbm\/|\/play\//i.test(u)) return 'wrapper';
  if (MEDIA_EXT.test(u)) return 'file';
  return 'other';
}

// ─── Host liveness (DNS + per-host validation cache, in-flight deduped) ─────
const hostState = new Map(); // host → { verdict: 'alive'|'dead', ts }
const hostInflight = new Map(); // host → Promise<boolean> (concurrent sniffs)

async function dnsAlive(host) {
  const st = hostState.get(host);
  if (st && st.verdict === 'dead' && Date.now() - st.ts < VALIDATE_TTL_MS) return false;
  if (st && st.verdict === 'alive') return true;
  try { await dns.lookup(host); hostState.set(host, { verdict: 'alive', ts: Date.now() }); return true; }
  catch { log(`dns dead: ${host}`); hostState.set(host, { verdict: 'dead', ts: Date.now() }); return false; }
}

// curl sniff: HLS → body must start with #EXTM3U; file → 200/206 + video ct/magic
async function sniffPlayable(url) {
  const { execFileSync } = require('child_process');
  try {
    const out = execFileSync('curl', ['-sS', '-o', '-', '-w', '\n__CURL_STATUS__%{http_code}|%{content_type}', '--max-time', '8', '-L', '--compressed', '-r', '0-262143', '-A', SHORT_UA, '-H', `Referer: ${BASE}/`, url], {
      encoding: 'buffer', timeout: 12000, maxBuffer: 64 * 1024 * 1024,
    });
    const text = out.toString('utf8');
    const m = text.match(/\n__CURL_STATUS__(\d{3})\|([^\n]*)$/);
    const status = m ? parseInt(m[1], 10) : 0;
    const ct = m ? m[2] : '';
    const body = m ? Buffer.from(text.slice(0, text.length - m[0].length), 'utf8') : Buffer.alloc(0);
    if (status !== 200 && status !== 206) return false;
    if (/\.m3u8(\?|$)/i.test(url)) return body.slice(0, 7).toString() === '#EXTM3U';
    if (/video|octet-stream|matroska|mp2t|force-download/i.test(ct)) return true;
    if (body.length > 11 && body.slice(4, 8).toString() === 'ftyp') return true;
    if (body.length > 4 && body[0] === 0x1a && body[1] === 0x45) return true; // EBML/MKV
    return false;
  } catch (e) { log(`sniff error ${new URL(url).host}: ${String(e.message).slice(0, 80)}`); return false; }
}

async function validateServer(sources) {
  const first = sources.find(s => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url));
  if (!first) return false;
  let host;
  try { host = new URL(first.url).host; } catch { return false; }
  const st = hostState.get(host);
  if (st && st.verdict === 'alive' && Date.now() - st.ts < VALIDATE_TTL_MS) return true;
  if (st && st.verdict === 'dead' && Date.now() - st.ts < VALIDATE_TTL_MS) return false;
  if (!(await dnsAlive(host))) return false;
  // in-flight dedupe — several servers share one CDN host (wts.itsnitrox.tech
  // fronts nitro/bdxs/primevids/vidking; img1.*.com fronts the rive family)
  let inflight = hostInflight.get(host);
  if (!inflight) {
    inflight = sniffPlayable(first.url)
      .then(ok => { hostState.set(host, { verdict: ok ? 'alive' : 'dead', ts: Date.now() }); log(`validate ${host}: ${ok ? 'ALIVE' : 'dead'}`); hostInflight.delete(host); return ok; })
      .catch(() => { hostInflight.delete(host); return false; });
    hostInflight.set(host, inflight);
  }
  return inflight;
}

// ─── OpenSubtitles language names ────────────────────────────────────────────
const LANG_NAMES = {
  en: 'English', pt: 'Portuguese', pb: 'Brazilian Portuguese', ar: 'Arabic', sr: 'Serbian', bn: 'Bengali',
  fa: 'Farsi', hu: 'Hungarian', es: 'Spanish', ru: 'Russian', hr: 'Croatian', tr: 'Turkish', fr: 'French',
  ro: 'Romanian', id: 'Indonesian', bg: 'Bulgarian', sk: 'Slovak', uk: 'Ukrainian', vi: 'Vietnamese',
  nl: 'Dutch', de: 'German', mk: 'Macedonian', zt: 'Chinese (Traditional)', sv: 'Swedish', el: 'Greek',
  ea: 'Other', ja: 'Japanese', ko: 'Korean', cs: 'Czech', bs: 'Bosnian', zh: 'Chinese', it: 'Italian',
  he: 'Hebrew', et: 'Estonian', sl: 'Slovenian', pl: 'Polish', te: 'Telugu', ca: 'Catalan', ta: 'Tamil',
  hi: 'Hindi', ml: 'Malayalam', kn: 'Kannada', th: 'Thai', da: 'Danish', fi: 'Finnish', no: 'Norwegian',
  nb: 'Norwegian', hu: 'Hungarian', lt: 'Lithuanian', lv: 'Latvian', sq: 'Albanian', hy: 'Armenian',
  az: 'Azerbaijani', ka: 'Georgian', ur: 'Urdu', ms: 'Malay', tl: 'Filipino', af: 'Afrikaans', am: 'Amharic',
};
function langName(code, title) {
  const c = String(code || '').toLowerCase().trim();
  return LANG_NAMES[c] || String(title || c || 'Unknown');
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function getStreams(descriptor, type = 'movie', season = null, episode = null) {
  const isTv = String(type) === 'tv';
  const tmdbId = String(descriptor?.tmdbId || '');
  if (!tmdbId) { log('no tmdbId — nxsha API is TMDB-keyed'); return []; }

  const deadline = Date.now() + GLOBAL_DEADLINE_MS;
  const q = {
    tmdbId, imdb_id: descriptor?.imdbId || '', type: isTv ? 'tv' : 'movie',
    season: isTv ? String(season || '') : '', episode: isTv ? String(episode || '') : '',
  };

  // 1) subtitles (independent — OpenSubtitles multi-language for all cards)
  const subsPromise = (async () => {
    try {
      const payload = await apiGet('/api/subtitles', q);
      const tracks = Array.isArray(payload?.subtitles) ? payload.subtitles : [];
      const seen = new Set(); const out = [];
      for (const t of tracks) {
        if (!t || typeof t.uri !== 'string' || !/^https?:\/\//.test(t.uri)) continue;
        const name = langName(t.language, t.title);
        const key = `${name}`; if (seen.has(key)) continue; seen.add(key);
        out.push({ id: `nxsha-os-${t.language || out.length}`, url: t.uri, lang: name });
        if (out.length >= SUB_CAP) break;
      }
      log(`${out.length} OpenSubtitles tracks`);
      return out;
    } catch (e) { log(`subtitles error: ${e.message}`); return []; }
  })();

  // 2) servers — enumerate every offered upstream (34 seen live, 16 web_support)
  let servers;
  try {
    const payload = await apiGet('/api/servers', q);
    servers = Array.isArray(payload?.servers) ? payload.servers : [];
  } catch (e) { log(`servers error: ${e.message}`); return []; }
  if (!servers.length) return [];
  log(`servers: ${servers.length} total, ${servers.filter(s => s?.web_support === true || s?.web_support === 1).length} web_support`);

  // highest-value servers first: web_support flag → high_priority → API order,
  // so the global deadline (if hit) never starves the proven-playable tier
  const order = servers.map((s, i) => ({ s, i }));
  order.sort((a, b) => {
    const wa = (a.s?.web_support === true || a.s?.web_support === 1) ? 1 : 0;
    const wb = (b.s?.web_support === true || b.s?.web_support === 1) ? 1 : 0;
    if (wa !== wb) return wb - wa;
    const ha = a.s?.high_priority ? 1 : 0; const hb = b.s?.high_priority ? 1 : 0;
    if (ha !== hb) return hb - ha;
    return (a.s?.position ?? a.i) - (b.s?.position ?? b.i);
  });

  // 3) sources per server (bounded parallel, global deadline aware) — each
  // completed batch VALIDATES IMMEDIATELY (pipelined with fetching, so the
  // sniff phase overlaps the API phase instead of stacking after it)
  const perServer = new Map();
  const validations = [];
  let cursor = 0;
  async function worker() {
    while (cursor < order.length && Date.now() < deadline - 6000) {
      const mine = cursor++;
      const s = order[mine].s;
      const scraper = s?.scraper;
      if (!scraper) continue;
      try {
        const payload = await Promise.race([
          apiGet('/api/sources', { ...q, ex_lang: false, provider: scraper }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('server timeout')), 8000)),
        ]);
        const sources = Array.isArray(payload?.sources) ? payload.sources : [];
        if (sources.length) {
          const batch = { server: s, sources };
          perServer.set(scraper, batch);
          validations.push(validateServer(sources).then(ok => ({ b: batch, ok })));
        }
      } catch (e) { log(`sources[${scraper}]: ${e.message}`); }
    }
  }
  await Promise.all(Array.from({ length: SERVER_PARALLELISM }, worker));

  // 4) build cards from validated batches (validation ran pipelined above)
  const cards = [];
  const validated = await Promise.all(validations);

  for (const { b, ok } of validated) {
    if (!ok) continue;
    const serverName = b.server?.name || b.server?.scraper || 'NxSHA';
    const per = [];
    const seen = new Set();
    for (const st of b.sources) {
      const url = typeof st?.url === 'string' && /^https?:\/\//.test(st.url) ? st.url : null;
      if (!url || seen.has(url)) continue;
      const kind = classify(url);
      if (kind !== 'hls' && kind !== 'file') continue;
      seen.add(url);
      const { height, lang, isDubLabel, isOriginal, isMulti } = parseLabel(st?.label || st?.quality || '', url);
      // Anime semantics on the TV path: Japanese/original audio = SUB; explicit
      // dub = DUB; multi-audio cards cover both (no forced tag).
      const isJapaneseAudio = /japan|jpn/i.test(lang);
      const multiAudio = isMulti || /,/.test(lang);
      // [SUB] = original/Japanese audio; [DUB] = explicit dub label or any
      // non-English single language on the TV path (English stays untagged —
      // original for Western series, and the dub variant is covered by the
      // multi-audio + OpenSubtitles layer); multi-audio cards cover both.
      const nameTag = isTv && !multiAudio
        ? (isOriginal || isJapaneseAudio ? 'SUB'
          : (isDubLabel || (lang && lang !== 'English') ? 'DUB' : ''))
        : '';
      const shortLabel = st?.label && String(st.label).length <= 24 && !/\.(mkv|mp4)/i.test(String(st.label)) && !/^\d{3,4}p$/i.test(String(st.label)) ? String(st.label) : '';
      const titleBits = [serverName];
      if (lang && lang !== 'Multi') titleBits.push(lang);
      else if (!lang && shortLabel) titleBits.push(shortLabel);
      if (height) titleBits.push(`${height}p`);
      per.push({
        url,
        quality: height ? `${height}p` : 'Auto',
        title: titleBits.join(' · '),
        name: nameTag ? `[${nameTag}] ${lang || serverName}`.trim() : (lang || shortLabel || serverName),
        headers: st?.headers && typeof st.headers === 'object' && Object.keys(st.headers).length ? st.headers : {},
        _height: height || 0,
        _lang: lang,
        _isDub: isTv && !multiAudio && !isOriginal && !isJapaneseAudio && !!lang,
        _isMulti: multiAudio,
        _server: serverName,
      });
    }
    per.sort((a, b) => (b._height || 0) - (a._height || 0));
    cards.push(...per.slice(0, CARDS_PER_SERVER_CAP));
  }

  let out = cards.slice(0, TOTAL_CARD_CAP);
  if (!out.length) { log('no playable servers after validation'); return []; }
  out.sort((a, b) => (b._height || 0) - (a._height || 0));

  const subs = await subsPromise;
  out = out.map(s => ({ ...s, ...(subs.length ? { subtitles: subs } : {}) }));
  log(`${out.length} playable card(s) from ${new Set(out.map(c => c._server)).size} validated server(s)`);
  return out;
}

module.exports = { getStreams, encodeData, decodeData, parseLabel, classify };
