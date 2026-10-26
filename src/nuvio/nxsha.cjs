const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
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
//     • SIGNED R2 OBJECT STORAGE       → direct play (Task 113: hdhub4u's
//       *.r2.cloudflarestorage.com pre-signed URLs answer 206
//       application/octet-stream with MKV/EBML magic — direct 4K files,
//       no resolver needed)
//     • HUBCLOUD DRIVE PAGES           → resolved then direct play
//       (Task 113: hubcloud.*/drive/<id> sources — the 4K 33.8 GB BluRay
//       class — resolve through the shared hub_extractor to
//       video-downloads.googleusercontent.com URLs that answer 200
//       video/mkv; each resolved URL is curl-sniffed before shipping)
//   Skipped (measured dead/flaky, honestly dropped — no dead cards):
//     isEmbed player pages, DASH (.mpd), pixel.hubcloud.*/?id= pages
//     (single-use tokens: 200 → 400 → 500 on consecutive fetches),
//     hubcdn.wiki/file ("No URL found" error page), pixeldrain files
//     404ing upstream, linkmove.mbaccess.site (NXDOMAIN), /xbm and ?url=
//     relays (427/HTML).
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
const { fetchWithCurlGuarded, SHORT_UA } = require('../utils/cf-fetch.cjs');
// run-6 fix (confirmed low: sibling-rung asymmetry): the non-curl rungs now
// re-run the final-hop policy on their effective URL, matching the Task-291
// curl-rung discipline and the mapple reference pattern.
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
// Task 113: hubcloud drive-page resolver (shared with hdhub4u/moviesdrive
// sources — got-scraping + curl + fetch internal ladder, 5-min resolve cache)
const { resolveDownloadUrl } = require('./hub_extractor.cjs');

const BASE = process.env.NXSHA_BASE || 'https://nxsha.space';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// Full-Chrome UA for CDN sniffs (matches the real player; Task 114)
const SNIFF_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
// Task 114 (user's reference file ported): the site's own player calls
// /api/sources with POST and plays CDN streams with Referer
// https://web.nxsha.app/ — the API ships `headers: {}` (measured), and the
// wts.itsnitrox.tech CDN family 403s any playback without a Referer. Cards
// therefore carry the site's own UA + web.nxsha.app Referer unless the API
// provides real headers.
const CARD_REFERER = process.env.NXSHA_CARD_REFERER || 'https://web.nxsha.app/';
const DEFAULT_CARD_HEADERS = { 'User-Agent': UA, 'Referer': CARD_REFERER };
// Player AES key (extracted verbatim from the embed bundle chunk
// 0fo9av_cihir0.js: String.fromCharCode(83,56,120,…)). Rotating it only
// requires re-extracting this constant — everything else is protocol.
// Task 190 — KEY DRIFT: the site moved to a Next.js frontend (Turbopack
// chunk 0827k8e_iyacl → module 41159) and rotated the player AES key from
// the Task 112 16-char ASCII string to the 64-hex constant below; protocol
// otherwise UNCHANGED (same endpoints, same {…,_req_ts,_req_salt} stamping,
// same URL-safe b64 shaping — verified live: 34 servers for Inception).
const AES_KEY = process.env.NXSHA_AES_KEY || 'f4488ab4da401203d23baa129fc546153898162524635d6776826d0c867ccaa3';
// pre-drift key (Task 112) — decode-only fallback in case the site A/Bs keys
const AES_KEY_LEGACY = 'S8x!Jk4ZP1uG8$my';
const TIMEOUT_MS = Number(process.env.NXSHA_TIMEOUT_MS || 9000);
const SERVER_PARALLELISM = 17; // 34 servers → 2 waves; wrapper-class servers sit LAST in API order and were deadline-starved at 11
const ALIVE_TTL_MS = 10 * 60 * 1000;
const DEAD_TTL_MS = 90 * 1000; // dead verdicts re-sniff after 90s — upstream sign-expiry (rive family) is URL-level and must not poison the host for 10 min
const VALIDATE_TTL_MS = ALIVE_TTL_MS; // legacy name used by the validator
const CARDS_PER_SERVER_CAP = 6;
const TOTAL_CARD_CAP = 60;
const SUB_CAP = 40;
const GLOBAL_DEADLINE_MS = Number(process.env.NXSHA_DEADLINE_MS || 30000);
// Task 113 — hubcloud drive-page resolution budget ("make it work for all"):
// wrapper sources are the ONLY streams some servers offer (the 4K BluRay
// class), so they get a bounded resolution phase inside the global deadline.
// hubcloud.ist multi-hop resolves measure 5-15s live, so per-URL budget is
// 12s; anything the request deadline couldn't resolve keeps resolving in a
// fire-and-forget background warmer and lands in resolvedCache — the next
// /stream round (Stremio re-polls on open/retry) ships those cards instantly.
const WRAPPER_RESOLVE_RE = /^https?:\/\/hubcloud\.[a-z]+\/drive\//i;
const RESOLVE_CONCURRENCY = 5;
const RESOLVE_PER_URL_MS = Number(process.env.NXSHA_RESOLVE_MS || 12000);
const RESOLVE_TOTAL_CAP = 8;
const RESOLVE_GUARD_MS = 3000; // stop resolving once this close to the deadline
const RESOLVED_CACHE_TTL_MS = 5 * 60 * 1000; // matches hub_extractor's own cache
const WARM_PER_URL_MS = 20000;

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
    // Task 190: current key first, pre-drift key as decode-only fallback
    let pt = CryptoJS.AES.decrypt(x, AES_KEY).toString(CryptoJS.enc.Utf8);
    if (!pt && AES_KEY_LEGACY) pt = CryptoJS.AES.decrypt(x, AES_KEY_LEGACY).toString(CryptoJS.enc.Utf8);
    if (!pt) return null;
    const out = JSON.parse(pt);
    delete out._req_ts; delete out._req_salt;
    return out;
  } catch { return null; }
}

// ─── Transport ladder: curl → got-scraping → plain fetch ────────────────────
// Task 359: require('got-scraping') throws ERR_PACKAGE_PATH_NOT_EXPORTED
// (ESM-only package) — this rung was SILENTLY DEAD with the require pattern.
// The shared loader dynamic-imports it (same fix as stellarrip.cjs).
const { loadGotScraping } = require('./got_scraping_helper.cjs');
async function gotScrapingFn() {
  const m = await loadGotScraping();
  return m || null;
}

// Mirror rungs — third-party fetchers whose egress nxsha.space does not
// block (the API host IP-gates Render's ranges specifically; measured 403
// CF-block page via /debug/rawfetch on the Task 112 prod deploy).
// Task 116 re-probe (fresh Render IP 74.220.48.71, same gate): allorigins/
// codetabs/corsproxy still relayed the block page then and r.jina.ai needs
// auth. Task 359 re-probe (2026-10-26, fresh evidence): the gate map FLIPPED
// for two rungs — api.allorigins.win now DELIVERS the real nxsha API JSON
// (verified /api/servers payloads from BOTH the sandbox and the Render
// vantage via /debug/rawfetch) while api.cors.lol is now PERSISTENTLY
// rate-limited (429 on every call from Render's shared ranges — its per-IP
// quota is exhausted by other tenants). ORDER MATTERS more than ever:
// allorigins first, cors.lol demoted last; a failed rung now takes a SHORT
// cooldown (not just 429s) so one dead relay stops burning every call in a
// sweep, and mirror calls are paced + concurrency-capped so the fan-out
// cannot burst the free relay's per-IP limit (the Task-357 zero was 17
// parallel /api/sources calls 429ing the relay for the whole sweep).
const MIRROR_429_COOLDOWN_MS = 15 * 60 * 1000;
const MIRROR_FAIL_COOLDOWN_MS = 90 * 1000;   // non-429 failure (403-page/5xx/non-JSON relay)
// Task 359 prod tuning: 300ms still burst-exhausted the free relays from
// Render's shared IP (allorigins slow-mode HANGS under sustained volume —
// no 429, just timeouts) while single spaced calls answer in 2-4s. 1500ms
// drip ≈ 13 mirror calls/min sustained — inside the relays' comfort zone.
const MIRROR_GAP_MS = Number(process.env.NXSHA_MIRROR_GAP_MS || 1500);
// Task 359 prod evidence: the free relays answer in 2-5s from a healthy
// vantage but the Render sweep saw 12s aborts — mirrors get their OWN
// patience window (the caller's deadline still bounds the chain).
const MIRROR_TIMEOUT_MS = Number(process.env.NXSHA_MIRROR_TIMEOUT_MS || 15000);
const MIRROR_MAX_PARALLEL = 2;               // cap concurrent mirror calls (burst guard)
const _mirror429Until = new Map();
let _mirrorLastCallAt = 0;
let _mirrorInflight = 0;
async function mirrorGate() { // simple async pacing + concurrency gate
  while (_mirrorInflight >= MIRROR_MAX_PARALLEL) await new Promise(r => setTimeout(r, 120));
  const wait = _mirrorLastCallAt + MIRROR_GAP_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  _mirrorInflight++;
}
function mirrorRelease() { _mirrorInflight--; _mirrorLastCallAt = Date.now(); }
function mirrorCooldown(url, status429) {
  _mirror429Until.set(url, Date.now() + (status429 ? MIRROR_429_COOLDOWN_MS : MIRROR_FAIL_COOLDOWN_MS));
}
function apiMirrors(url) {
  if (process.env.NXSHA_MIRRORS === 'off') return [];
  const e = encodeURIComponent(url);
  const now = Date.now();
  const candidates = [
    `https://api.allorigins.win/raw?url=${e}`,
    `https://api.codetabs.com/v1/proxy?quest=${e}`,
    `https://api.corsproxy.io/?url=${e}`,
    `https://api.cors.lol/?url=${e}`,
  ];
  // skip relays inside any cooldown (429 quota window minutes+; failure window short)
  return candidates.filter((u) => (_mirror429Until.get(u) || 0) <= now);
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
        await mirrorGate();
        let r, body;
        try {
          r = await fetch(murl, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(MIRROR_TIMEOUT_MS) });
          if (r.status === 429) { mirrorCooldown(murl, true); warnOnce(`mirror 429 on ${path} — cooldown ${MIRROR_429_COOLDOWN_MS / 60000}min`); continue; }
          assertPublicFinalHopUrl(r && r.url); // run-6 fix
          if (r.ok) {
            body = await boundedFetchText(r);
            if (body && body.trim().startsWith('{')) return body;
            warnOnce(`mirror non-JSON on ${path}`);
            mirrorCooldown(murl, false);
          } else { warnOnce(`mirror ${r.status} on ${path}`); mirrorCooldown(murl, false); }
        } finally { mirrorRelease(); }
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
    // Task 291: guarded path — entry + effective-URL final-hop egress policy
    // (rules.md r87: this rung previously curl-fetched upstream-parsed URLs
    // with no host policy).
    const r = await fetchWithCurlGuarded(url, { headers: shortUaHeaders, maxTimeSec: Math.ceil(timeoutMs / 1000), extraArgs: proxyArgs });
    if (r.status === 200 && r.text) return r.text;
    warnOnce(`curl ${r.status} on ${path}${proxyArgs.length ? ' (via proxy)' : ''}`);
  } catch (e) { warnOnce(`curl error on ${path}: ${String(e.message).slice(0, 110)}`); }
  // 2) got-scraping — Chrome TLS impersonation
  const gs = await gotScrapingFn();
  if (gs) {
    try {
      const r = await gs({
        url, headers: hh, headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'], locales: ['en-US'] },
        timeout: { request: timeoutMs }, retry: { limit: 0 }, followRedirect: true,
      });
      // run-6 fix: what got ACTUALLY fetched (post-redirect) is what must pass
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200 && r.body) return typeof r.body === 'string' ? r.body : r.body.toString();
      warnOnce(`got-scraping ${r.statusCode} on ${path}`);
    } catch (e) { warnOnce(`got-scraping error on ${path}: ${String(e.message).slice(0, 110)}`); }
  }
  // 3) plain fetch
  try {
    const r = await fetch(url, { headers: hh, signal: AbortSignal.timeout(timeoutMs) });
    assertPublicFinalHopUrl(r && r.url);
    if (r.ok) return boundedFetchText(r)
    warnOnce(`fetch ${r.status} on ${path}`);
  } catch (e) { warnOnce(`fetch error on ${path}: ${String(e.message).slice(0, 110)}`); }
  // 4) mirrors — raw-body third-party proxies (their egress is not IP-gated)
  if (allowMirrors) {
    for (const murl of apiMirrors(url)) {
      try {
        await mirrorGate();
        let r, body;
        try {
          r = await fetch(murl, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(MIRROR_TIMEOUT_MS) });
          if (r.status === 429) { mirrorCooldown(murl, true); warnOnce(`mirror 429 on ${path} — cooldown ${MIRROR_429_COOLDOWN_MS / 60000}min`); continue; }
          if (r.ok) {
            body = await boundedFetchText(r);
            if (body && body.trim().startsWith('{')) {
              if (!mirrorMode) { mirrorMode = true; warnOnce(`direct egress blocked for ${BASE} — latched to mirror transports`); }
              return body;
            }
            warnOnce(`mirror non-JSON on ${path}`);
            mirrorCooldown(murl, false);
          } else { warnOnce(`mirror ${r.status} on ${path}`); mirrorCooldown(murl, false); }
        } finally { mirrorRelease(); }
      } catch (e) { warnOnce(`mirror error on ${path}: ${String(e.message).slice(0, 100)}`); }
    }
  }
  throw new Error(`all transports failed on ${path}`);
}

async function apiGet(path, queryObj) {
  // Task 114: /api/sources — the site's own player POSTs { q } (user's
  // reference file). Plain-fetch POST first (proven 200 live), then the GET
  // ladder (also accepted by the API — both verified live).
  // Task 359: when the mirror latch is ON the direct POST is a GUARANTEED
  // 403 on IP-gated egress (measured ×17 on the prod debug probe) — skip it
  // and let the GET ladder (with its mirror rungs) carry the call.
  if (path === '/api/sources' && !mirrorMode) {
    try {
      const r = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', Referer: `${BASE}/` },
        body: JSON.stringify({ q: encodeData(queryObj) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (r.ok) {
        const j = JSON.parse(await boundedFetchText(r));
        const dec = decodeData(j?._hash);
        if (dec) return dec;
      } else warnOnce(`POST ${r.status} on ${path}`);
    } catch (e) { warnOnce(`POST error on ${path}: ${String(e.message).slice(0, 100)}`); }
  }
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
// Pre-signed R2 object-storage files (hdhub4u class): verified 206
// application/octet-stream + MKV/EBML magic, Range-honoring (Task 113).
const R2_SIGNED_RE = /^https?:\/\/[^/]+\.r2\.cloudflarestorage\.com\//i;
// Proven direct-file relays: streamflix's workers.dev file proxy answers
// 200 video/x-matroska (1.5 GB verified) — keep; /xbm and ?url= page relays
// (bkl.itsnitrox.tech, noxtv, valhallastream) answered 427/HTML → skip.
function classify(url) {
  const u = String(url || '');
  if (/\.mpd(\?|$)/i.test(u)) return 'dash';
  if (/\.m3u8(\?|$)/i.test(u)) return 'hls';
  if (/\.(mp4|mkv|webm|avi|mov|ts|m4v)(\?|$)/i.test(u)) return 'file';
  if (R2_SIGNED_RE.test(u)) return 'file'; // signed direct file (206 MKV verified)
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
// Task 113 — wrapper URL → fully-shaped resolved card { card, ts } filled by
// the in-request pool AND the background warmer; 5-min TTL (gdrive signed
// URLs live for hours; re-resolving on expiry keeps honesty).
const resolvedCache = new Map();

function cachedResolvedCard(url) {
  const hit = resolvedCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.ts > RESOLVED_CACHE_TTL_MS) { resolvedCache.delete(url); return null; }
  return hit.card;
}

function buildResolvedCard(job, direct) {
  const { height, lang, isMulti } = parseLabel(job.st?.label || '', direct);
  const sizeM = String(job.st?.label || '').match(/(\d+(?:\.\d+)?)\s*(GB|MB|GiB|MiB)/i);
  const sizeTxt = sizeM ? `${sizeM[1]} ${sizeM[2].replace(/GiB/i, 'GB').replace(/MiB/i, 'MB')}` : '';
  const titleBits = [job.serverName];
  if (lang && lang !== 'Multi') titleBits.push(lang);
  if (height) titleBits.push(height >= 2160 ? '4K' : `${height}p`);
  if (sizeTxt) titleBits.push(sizeTxt);
  return {
    url: direct,
    quality: height ? `${height}p` : 'Auto',
    title: titleBits.join(' · '),
    name: lang || 'HubCloud',
    headers: { ...DEFAULT_CARD_HEADERS },
    size: sizeTxt || undefined,
    _height: height || 0,
    _lang: lang,
    _isDub: false,
    _isMulti: isMulti,
    _server: job.serverName,
    _resolved: true,
  };
}

// Fire-and-forget warmer — resolves whatever the request deadline could not,
// uncapped by the request, storing into resolvedCache for the next round.
function warmWrapperResolutions(jobs) {
  if (!jobs.length) return;
  let idx = 0;
  async function warmWorker() {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      try {
        const direct = await Promise.race([
          Promise.resolve(resolveDownloadUrl(job.url)),
          new Promise((_, rej) => setTimeout(() => rej(new Error('warm timeout')), WARM_PER_URL_MS)),
        ]);
        if (direct && typeof direct === 'string' && /^https?:\/\//.test(direct) && (await sniffPlayable(direct))) {
          if (resolvedCache.size >= 400) resolvedCache.delete(resolvedCache.keys().next().value); // Task 189 cap
          resolvedCache.set(job.url, { card: buildResolvedCard(job, direct), ts: Date.now() });
          log(`warmed ${job.serverName}: ${String(direct).slice(0, 60)}…`);
        }
      } catch { /* warmer is best-effort */ }
    }
  }
  Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, jobs.length) }, warmWorker))
    .catch(() => { });
}

async function dnsAlive(host) {
  const st = hostState.get(host);
  if (st && st.verdict === 'dead' && Date.now() - st.ts < DEAD_TTL_MS) return false;
  if (st && st.verdict === 'alive') return true;
  try { await dns.lookup(host); hostState.set(host, { verdict: 'alive', ts: Date.now() }); return true; }
  catch { log(`dns dead: ${host}`); hostState.set(host, { verdict: 'dead', ts: Date.now() }); return false; }
}

// curl sniff: HLS → body must start with #EXTM3U; file → 200/206 + video ct/magic.
// Task 113 v2: spawn-based with a 256 KiB size-watch kill — googleusercontent-
// class hosts IGNORE the Range header and previously streamed >64 MB inside the
// sniff window (blew execFileSync maxBuffer → every resolved card silently
// died). Cert-expired media CDNs get ONE insecure retry (curl exit 60).
function curlSniff(url, { insecure = false } = {}) {
  const { spawn } = require('child_process');
  const os = require('os');
  const fspath = require('path');
  const fs = require('fs');
  // run-6 fix (confirmed low: entry policy): the old flow curl-fetched a
  // private candidate URL BEFORE the close-handler refusal — fetch-then-verify
  // belongs on REDIRECTS, not the entry hop. Refuse pre-socket like
  // fetchWithCurlGuarded does (name + DNS).
  const entryGate = (async () => {
    let host;
    try { host = new URL(url).hostname; } catch { throw Object.assign(new Error('unparseable'), { code: 'EGRESS_PRIVATE' }); }
    const { isPrivateHost, assertPublicDns } = require('../utils/egress-guard.cjs');
    if (isPrivateHost(host)) throw Object.assign(new Error('private entry host'), { code: 'EGRESS_PRIVATE' });
    try { await assertPublicDns(host); } catch (e) { if (e?.code === 'EGRESS_PRIVATE') throw e; }
  })();
  return new Promise((resolve) => {
    entryGate.catch(() => resolve(null));
    entryGate.then(() => {
    const tmp = fspath.join(os.tmpdir(), `nxsha_sniff_${process.pid}_${Math.random().toString(36).slice(2, 8)}.bin`);
    let child;
    try {
      // Task 291 (rules.md r87): proto pin (file/gopher-SSRF class — Task 265
      // precedent) + %{url_effective} so the close handler can run the final-hop
      // host policy on what was ACTUALLY fetched after -L redirects.
      child = spawn('curl', ['-sS', '-o', tmp, '-w', '%{http_code}|%{content_type}|%{url_effective}', '--max-time', '8', '-L', '--compressed', '--proto', '=http,https', '--proto-redir', '=http,https', '-r', '0-262143', '-A', SNIFF_UA, '-H', `Referer: ${CARD_REFERER}`, ...(insecure ? ['-k'] : []), '--', url]); // Task 253 run-2: end-of-flags before URL
    } catch { resolve(null); return; }
    let wout = '';
    let iv = null;
    child.stdout.on('data', d => { wout += d.toString(); });
    child.on('error', () => { if (iv) clearInterval(iv); resolve(null); });
    // Range-ignoring hosts can stream GBs in the 8s window — kill curl once
    // the temp file holds 256 KiB (magic bytes are already in).
    iv = setInterval(() => {
      try { if (fs.statSync(tmp).size > 262144) child.kill('SIGKILL'); } catch { }
    }, 100);
    child.on('close', async (code) => {
      if (iv) clearInterval(iv);
      let status = 0, ct = '', effUrl = '';
      const m = wout.match(/^(\d{3})\|([^|]*)\|(.*)$/);
      if (m) { status = parseInt(m[1], 10); ct = m[2]; effUrl = m[3].trim(); }
      // Task 291: final-hop host policy — -L may have landed somewhere else
      // than the entry URL; a private/non-public final hop is a refusal.
      const { isPrivateHost, assertPublicDns } = require('../utils/egress-guard.cjs');
      if (effUrl) {
        try {
          const effHost = new URL(effUrl).hostname.toLowerCase();
          const policyCheck = async () => {
            let bad = isPrivateHost(effHost);
            if (!bad) {
              try { await assertPublicDns(effHost); } catch (dnsErr) {
                if (dnsErr?.code === 'EGRESS_PRIVATE') bad = true;
              }
            }
            if (bad) {
              log(`sniff final-hop refused: ${effHost}`);
              resolve(null);
              return true;
            }
            return false;
          };
          if (await policyCheck()) return;
        } catch { resolve(null); return; }
      } else {
        // run-6 fix (confirmed low: kill-path gate): the size-watch SIGKILL
        // loses the -w tail (status 0, effUrl empty) — the old flow skipped
        // the final-hop policy entirely and still let sniffPlayable consume
        // the fetched bytes (a redirect-to-private fetch could validate a
        // card). Run the ENTRY host policy before any verdict; a public
        // entry falls through to the body read (the pre-socket gate already
        // proved the entry host, so the kill-path bytes came from a public
        // origin — the redirect target is unknowable without -w, which is
        // exactly why the fetch-then-verify asymmetry was closed upstream).
        try {
          const entryHost = new URL(url).hostname.toLowerCase();
          let bad = isPrivateHost(entryHost);
          if (!bad) {
            try { await assertPublicDns(entryHost); } catch (dnsErr) {
              if (dnsErr?.code === 'EGRESS_PRIVATE') bad = true;
            }
          }
          if (bad) { log(`sniff entry refused (kill path): ${entryHost}`); return resolve(null); }
        } catch { return resolve(null); }
      }
      let body = Buffer.alloc(0);
      try {
        const fd = fs.openSync(tmp, 'r');
        const buf = Buffer.alloc(262144);
        const n = fs.readSync(fd, buf, 0, 262144, 0);
        fs.closeSync(fd);
        body = buf.subarray(0, n);
      } catch { }
      try { fs.unlinkSync(tmp); } catch { }
      resolve({ status, ct, body, code, size: body.length });
    });
    }); // run-6 fix: entryGate.then scope
  });
}

function bodyIsVideo(url, ct, body, size) {
  if (/\.m3u8(\?|$)/i.test(url)) return body.slice(0, 7).toString() === '#EXTM3U';
  if (/video|octet-stream|matroska|mp2t|force-download/i.test(ct)) return true;
  // server ignored Range and streamed ≥256 KiB of binary content — real media
  // (HTML/JSON/XML responses start with < { [ and are excluded). NOTE: the
  // size-watch read caps at exactly 262144, so the boundary is >= (off-by-one
  // here silently killed every resolved googleusercontent card in r1).
  if (size >= 262144 && body.length > 0 && body[0] !== 0x3c && body[0] !== 0x7b && body[0] !== 0x5b) return true;
  if (body.length > 11 && body.slice(4, 8).toString() === 'ftyp') return true;
  if (body.length > 4 && body[0] === 0x1a && body[1] === 0x45) return true; // EBML/MKV
  return false;
}

async function sniffPlayable(url) {
  let r = await curlSniff(url);
  if (r && r.code === 60) { // SSL cert problem — one insecure retry
    r = await curlSniff(url, { insecure: true });
    if (r && r.status === 200 && bodyIsVideo(url, r.ct, r.body, r.size)) { log(`insecure-TLS alive: ${(() => { try { return new URL(url).host; } catch { return '?'; } })()}`); return true; }
    return false;
  }
  if (!r) return false;
  if (r.status === 200 || r.status === 206) return bodyIsVideo(url, r.ct, r.body, r.size);
  // size-watch SIGKILL loses the -w string (status 0) — judge by the body
  // (the kill fires only after >256 KiB of real transfer, so HTML/JSON error
  // pages can never reach this branch with a video verdict)
  if (r.status === 0) return bodyIsVideo(url, '', r.body, r.size);
  return false;
}

async function validateServer(sources, deadline = Infinity) {
  // Task 113: sample up to 3 candidate URLs (distinct hosts first) — some
  // servers list a flaky page wrapper FIRST and a direct file second
  // (k4khdhub: pixel page + R2 workers.dev); first-URL-only validation
  // wrongly killed the whole batch. Deadline-checked between candidates:
  // an unbounded validation tail used to run up to 12s past the workers
  // phase and starve the wrapper-resolution window entirely.
  const candidates = sources
    .filter(s => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url))
    .slice(0, 3);
  if (!candidates.length) return false;
  for (const cand of candidates) {
    if (Date.now() > deadline - 8000) return false;
    let host;
    try { host = new URL(cand.url).host; } catch { continue; }
    const st = hostState.get(host);
    if (st && st.verdict === 'alive' && Date.now() - st.ts < ALIVE_TTL_MS) return true;
    if (st && st.verdict === 'dead' && Date.now() - st.ts < DEAD_TTL_MS) continue;
    if (!(await dnsAlive(host))) continue;
    // in-flight dedupe — several servers share one CDN host (wts.itsnitrox.tech
    // fronts nitro/bdxs/primevids/vidking; img1.*.com fronts the rive family)
    let inflight = hostInflight.get(host);
    if (!inflight) {
      inflight = Promise.race([
        sniffPlayable(cand.url),
        new Promise(res => setTimeout(() => res(false), Math.max(1500, Math.min(9000, deadline - Date.now() - 1000)))),
      ]).then(ok => { hostState.set(host, { verdict: ok ? 'alive' : 'dead', ts: Date.now() }); log(`validate ${host}: ${ok ? 'ALIVE' : 'dead'}`); hostInflight.delete(host); return ok; })
        .catch(() => { hostInflight.delete(host); return false; });
      hostInflight.set(host, inflight);
    }
    if (await inflight) return true;
  }
  return false;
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
  // Task 359: mirror-aware worker cap — once the mirror latch flips, extra
  // workers only burn their deadline waiting at the pacing gate (max 2
  // concurrent mirror calls); they exit and let the two gate slots walk the
  // priority-ordered list.
  let workerSeq = 0;
  async function worker() {
    const wid = workerSeq++;
    while (cursor < order.length && Date.now() < deadline - 6000) {
      if (mirrorMode && wid >= 2) return;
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
          validations.push(validateServer(sources, deadline).then(ok => ({ b: batch, ok })));
        }
      } catch (e) { log(`sources[${scraper}]: ${e.message}`); }
    }
  }
  await Promise.all(Array.from({ length: SERVER_PARALLELISM }, worker));

  // 4) build cards from validated batches (validation ran pipelined above)
  const cards = [];

  // Task 113 — collect hubcloud drive-page wrappers from ALL fetched batches
  // (including servers whose direct sources failed validation: wrapper-only
  // servers like the 4K BluRay class resolve to fresh direct URLs that get
  // their own curl sniff — the wrapper-page sniff verdict must not gate them).
  const wrapperJobs = [];
  const resolveSeen = new Set();
  for (const [, b] of perServer) {
    const serverName = b.server?.name || b.server?.scraper || 'NxSHA';
    for (const st of b.sources) {
      const url = typeof st?.url === 'string' ? st.url : '';
      if (!/^https?:\/\//.test(url) || resolveSeen.has(url)) continue;
      if (classify(url) === 'wrapper' && WRAPPER_RESOLVE_RE.test(url)) {
        resolveSeen.add(url);
        wrapperJobs.push({ serverName, st, url });
      }
    }
  }
  if (wrapperJobs.length) log(`wrapper jobs: ${wrapperJobs.length} (hubcloud drive class)`);

  const perByServer = new Map();

  // Task 113: OVERLAP the wrapper-resolution phase with the validation tail —
  // running them sequentially blew the deadline on slow-sniff rounds and
  // starved the 4K resolved cards entirely (measured: 23.3s round, 0 resolved).
  const validatedP = Promise.all(validations);

  const resolvedP = (async () => {
    const resolvedCards = [];
    const finalSeen = new Set();
    const settledJobUrls = new Set();
    if (wrapperJobs.length) {
      // 5a) warmed hits are instant (background warmer from a previous round)
      const pending = [];
      for (const job of wrapperJobs.slice(0, RESOLVE_TOTAL_CAP)) {
        const hit = cachedResolvedCard(job.url);
        if (hit && !finalSeen.has(hit.url)) { finalSeen.add(hit.url); settledJobUrls.add(job.url); resolvedCards.push(hit); log(`cache-hit ${job.serverName}`); }
        else pending.push(job);
      }
      // 5b) in-request pool for the rest
      if (pending.length && Date.now() < deadline - RESOLVE_GUARD_MS) {
        let ridx = 0;
        async function resolveWorker() {
          while (ridx < pending.length && Date.now() < deadline - RESOLVE_GUARD_MS) {
            const job = pending[ridx++];
            try {
              const resolveBudget = Math.max(1500, Math.min(RESOLVE_PER_URL_MS, deadline - RESOLVE_GUARD_MS - Date.now()));
              const direct = await Promise.race([
                Promise.resolve(resolveDownloadUrl(job.url)),
                new Promise((_, rej) => setTimeout(() => rej(new Error('resolve timeout')), resolveBudget)),
              ]);
              if (!direct || typeof direct !== 'string' || !/^https?:\/\//.test(direct) || finalSeen.has(direct)) continue;
              const sniffBudget = Math.max(1000, Math.min(5000, deadline - 800 - Date.now()));
              if (!(await Promise.race([sniffPlayable(direct), new Promise(res => setTimeout(() => res(false), sniffBudget))]))) { log(`resolved sniff dead: ${job.serverName} …${String(job.url).slice(-16)}`); continue; }
              finalSeen.add(direct);
              settledJobUrls.add(job.url);
              const card = buildResolvedCard(job, direct);
              if (resolvedCache.size >= 400) resolvedCache.delete(resolvedCache.keys().next().value); // Task 189 cap
              resolvedCache.set(job.url, { card, ts: Date.now() });
              resolvedCards.push(card);
              log(`resolved ${job.serverName}: ${card._height || '?'}p ${card.size || ''}`);
            } catch (e) { log(`resolve ${job.serverName}: ${e.message}`); }
          }
        }
        await Promise.all(Array.from({ length: Math.max(1, Math.min(RESOLVE_CONCURRENCY, pending.length)) }, resolveWorker));
      }
      // 5c) whatever is still missing keeps resolving in the background for
      // the NEXT round (warmer never rejects into the request path)
      const unresolved = wrapperJobs.filter(j => !settledJobUrls.has(j.url));
      warmWrapperResolutions(unresolved.slice(0, RESOLVE_TOTAL_CAP));
    }
    return resolvedCards;
  })();

  const validated = await validatedP;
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
      // Task 114: the API ships `headers: {}` and referer-gated CDNs
      // (wts.itsnitrox.tech family) 403 playback without a Referer — cards
      // carry the site player's own UA + web.nxsha.app Referer by default
      // (user's reference-file semantics), real API headers win when present.
      const cardHeaders = st?.headers && typeof st.headers === 'object' && Object.keys(st.headers).length ? st.headers : DEFAULT_CARD_HEADERS;
      per.push({
        url,
        quality: height ? `${height}p` : 'Auto',
        title: titleBits.join(' · '),
        name: nameTag ? `[${nameTag}] ${lang || serverName}`.trim() : (lang || shortLabel || serverName),
        headers: cardHeaders,
        _height: height || 0,
        _lang: lang,
        _isDub: isTv && !multiAudio && !isOriginal && !isJapaneseAudio && !!lang,
        _isMulti: multiAudio,
        _server: serverName,
      });
    }
    perByServer.set(serverName, per);
  }

  // merge resolved cards into their servers' lists, then apply the caps
  const resolvedCards = await resolvedP;
  for (const rc of resolvedCards) {
    if (!perByServer.has(rc._server)) perByServer.set(rc._server, []);
    perByServer.get(rc._server).push(rc);
  }
  for (const [, per] of perByServer) {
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

module.exports = { getStreams, encodeData, decodeData, parseLabel, classify, sniffPlayable };
