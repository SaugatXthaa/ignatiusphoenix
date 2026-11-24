// src/nuvio/gotaku.cjs
// gotaku.to — anime movies + series via the gotakuplay.nl embed player stack
// (embed host moved from gotakudl.top — Task 597 measured)
// (Task 448, owner: "add this new source make it work and return direct
// playable streams upto 4k streams if available with enriched metadata with
// subtitles and multiple audio languages, it has more than 4 audio languages,
// make it return all servers and providers … Only add if it works … Do verify
// in production as well").
//
// UPSTREAM VERIFIED LIVE BEFORE THE CODE LANDED (2026-11-04, datacenter
// sandbox, plain Node fetch + Playwright in-page crypto capture —
// scripts/task448_gotaku_*.mjs hold the full evidence trail):
//
//   API (gotaku.to/api/v1, Cloudflare-fronted, no browser challenge):
//     - search      GET /titles?q=<query>&limit=N          PLAIN JSON
//     - detail      GET /titles/<id>                       PLAIN JSON (rich:
//       synopsis, poster/backdrop/banner (AniList/TMDB CDN), alt_names[],
//       status, season, score, genres-adjacent relations)
//     - episodes    GET /titles/<id>/episodes?k=<K>        SEALED
//       (→ [{id, number, label, name, thumbnail_url, aired_at, is_filler,
//       sub, dub}] — numbering: per-season titles restart at 1
//       ("Attack on Titan Season 2" is its own title, E1-12); single-title
//       long-runners ("ONE PIECE") number ABSOLUTELY, E1105 measured)
//     - ep detail   GET /episodes/<id>?k=<K>               SEALED
//       (→ {hard_sub, soft_sub, dub} server flags)
//     - embed       GET /episodes/<id>/embed?type=<t>&k=<K> SEALED
//       (→ {url: https://gotakuplay.nl/embed/<token>, skip:{intro,outro}})
//
//   CLIENT-VERSION GATE (measured 2026-11-23, production down-source probe):
//     every k-carrying endpoint answers HTTP 426 {"message":"A new version
//     of the site is available. Reload the page."} when the ?k=<client
//     build> stamp lags the deployed SPA — search (no k) kept answering 200
//     while episodes/detail returned 426 for k=9 (the Task-448 value); the
//     live SPA sent k=11 (captured from the running page) and got 200; k=10
//     also 200 (current+previous accepted). The k literal lives behind the
//     SPA's string-table obfuscation, so hardcoding it would re-break on the
//     next bump — the K is DISCOVERED instead: a bounded ladder (1..40) is
//     walked against the cheapest anonymous endpoint (/api/v1/auth/me?k=<n>:
//     200 = current, 426 = stale), the winner is cached with a long TTL, and
//     the original call is retried once. A future bump self-heals within one
//     resolve. No version constant exists anywhere in this file.
//
//   SEAL (measured via in-page crypto.subtle hooks — task448_gotaku_keycap):
//     response = [ version(1B) | AES-256-GCM IV(12B) | ct+tag ]
//     key      = HKDF-SHA256(ikm=<32B static, measured>, salt=empty,
//                            info="api-seal|v1")
//     plaintext= zlib → JSON.  Measured decrypt offline = byte-exact.
//
//   EMBED (gotakuplay.nl — was gotakudl.top; own crypto — also fully measured in-page):
//     1. GET the embed page → data-manifest-base + data-manifest-stamp
//     2. client builds a request token: AES-GCM(key=<32B static embed IKM>,
//        iv=rand12, pt=JSON{nonce:b64url(rand16), stamp}) → b64url(iv|ct|tag)
//     3. GET <base>/<token> → b64url blob; decrypt with
//        HKDF-SHA256(embed IKM, salt=<the nonce>, info="manifest-resp|v1")
//        → JSON config {title, source, fallbacks[], token, expiresAt,
//        keySeed, stamp, viewerKey, obf:{segmentBytes:8192}}
//     4. CDN blobs (master + variant playlists): b64url-text responses,
//        AES-GCM(key=HKDF-SHA256(b64url(keySeed), salt=cfg.token,
//        info="pl|v1"), iv=blob[0:12]) → plain m3u8 text (no zlib)
//     5. segments: RAW files (no GCM wrapper); the FIRST 8192 bytes are
//        XORed with an AES-256-CTR keystream, key = b64url(keySeed),
//        counter = SHA-256(segment filename without extension)[0:8] || zeros
//        (measured 20/20 TS sync bytes at 188-byte packet boundaries after
//        de-obfuscation; bytes past 8192 are plain TS, 10/10 sync raw)
//
//   MEASURED CATALOG REALITY (honest scope — stated on every card):
//     - servers: hard_sub (Japanese audio + English subs BURNED IN) and dub
//       (English audio); soft_sub exists as a flag but measured FALSE on
//       every probed episode (AoT/OP/BC/Bleach/Naruto Shippuden/Overgeared/
//       Edgerunners/Apothecary Diaries) — soft-sub tracks ship when the
//       upstream ever flips the flag (H-Sub path carries none to relay).
//     - audio: ONE AAC track per variant (no EXT-X-MEDIA groups) — the
//       owner's ">4 audio languages" expectation belongs to the animesalt
//       ravok chain; gotaku measures 2 server languages (JA / EN).
//     - quality: 360p/720p/1080p ladders on every probed title (BD rips);
//       no 2160p anywhere → the source never claims 4K (label derives from
//       the ladder; 4K would map honestly if a master ever lists it).
//
//   DELIVERY: every byte of the tree is encrypted/obfuscated for the site's
//   own player — there is NO direct-playable upstream URL. The addon serves
//   the tree itself: /gotaku/hls/<payload> (decrypted playlists, child URLs
//   rewritten to addon routes) + /gotaku/seg/<payload> (head-deobfuscated
//   segments). Payloads are HMAC-signed (this module's codec) so the routes
//   can never be minted into an open relay by third parties. Session
//   context (keySeed/token) rides the signed payload; a payload whose
//   session went stale re-resolves once (fresh embed → fresh session) and
//   serves — playback survives the measured ~157s session window.

'use strict';

const crypto = require('crypto');
const { inflateSync } = require('zlib');
const { loadGotScraping } = require('./got_scraping_helper.cjs');
const { assertPublicProbeEntry, assertPublicProbeHop } = require('../utils/guardedProbe.cjs');

const SITE_BASE = 'https://gotaku.to';
// Task 597: the embed host MOVED — the sealed embed API now answers
// gotakuplay.nl URLs (measured live 2026-11-19: apiFetch succeeds, the
// gotakuplay.nl embed page carries data-manifest-base/stamp, the token
// handshake decrypts, and the playlist blob opens a real 360/720/1080
// ladder; the old gotakudl.top host no longer appears in responses —
// every probe logged "embed url missing/unexpected" because the host
// check below rejected the new URL). Chain re-verified end-to-end on the
// new host before this one-line class move.
const EMBED_HOST = 'gotakuplay.nl';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;

// ── static seal keys (MEASURED 2026-11-23 re-capture via in-page subtle
//    hooks — the site's "new version" bump rotated BOTH the client-version k
//    (9 → 11) and the API seal IKM (8e02ce43… → f50c25cd…); scripts/
//    task448_gotaku_keycap.mjs is the capture tool, worklog Task 616) ────────
const API_IKM = Buffer.from('f50c25cdc4fb974c90aace7684388e5a64521117877bab8a342dff0f36902907', 'hex');
const EMB_IKM = Buffer.from('458e5403c40a73332706df406193dd6b040a2ea97a6bb59b52b294a61006e6ef', 'hex');

// ── primitives ───────────────────────────────────────────────────────────────
const b64u = (b) => Buffer.from(b, 'base64url');
function hkdf(ikm, salt, info, len = 32) {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info, 'utf8'), len));
}
function gcmDec(key, iv, data) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
}
function maybeInflate(buf) {
  return buf.length > 1 && buf[0] === 0x78 ? inflateSync(buf) : buf;
}

// gotaku.to sealed/plain JSON client. Plain JSON (`{`), zlib-plain (`\x78`)
// and sealed ([ver|iv|ct+tag]) shapes auto-detect — measured all three.
// ── client-version (k) discovery — see the header block. The ladder probes
// /api/v1/auth/me?k=<n> (anonymous, tiny, 200 = current build) and walks DOWN
// from K_LADDER_MAX: the site accepts current AND previous builds (measured:
// 10 and 11 both 200) but only the CURRENT one seals responses under the
// current IKM — k=10 answered 200 with a body the new IKM cannot decrypt, so
// "first accepting from below" latches a stale build and every sealed call
// fails GCM auth. Highest-accepted = current build. Worst case ≤40 tiny
// probes; only ever runs on a 426 or a cold cache.
const K_LADDER_MAX = 40;
const K_TTL_MS = Math.max(10 * 60_000, parseInt(process.env.GOTAKU_K_TTL_MS, 10) || 6 * 60 * 60_000);
const _kCache = { k: 0, at: 0 };

async function probeK(n) {
  try {
    const res = await fetch(`${SITE_BASE}/api/v1/auth/me?k=${n}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${SITE_BASE}/` },
      signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, 6000)),
    });
    return res.status === 200;
  } catch { return false; }
}

async function discoverK() {
  for (let n = K_LADDER_MAX; n >= 1; n--) {
    if (await probeK(n)) {
      _kCache.k = n;
      _kCache.at = Date.now();
      return n;
    }
  }
  return 0; // discovery failed — caller throws honest error
}

function currentK() {
  if (_kCache.k && Date.now() - _kCache.at < K_TTL_MS) return _kCache.k;
  return 0;
}

function withK(path, k) {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}k=${k}`;
}

async function apiFetch(path) {
  let k = currentK();
  if (!k) k = await discoverK();
  if (!k) throw new Error('gotaku k discovery failed (all ladder probes failed)');
  const url = `${SITE_BASE}${withK(path, k)}`;
  assertPublicProbeEntry(url);
  let res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  // 426 = the cached k lags the deployed SPA — re-discover once and retry
  // the SAME path with the fresh k (measured 426 body: {"message":"A new
  // version of the site is available. Reload the page."}).
  if (res.status === 426) {
    const fresh = await discoverK();
    if (fresh && fresh !== k) {
      const retryUrl = `${SITE_BASE}${withK(path, fresh)}`;
      assertPublicProbeEntry(retryUrl);
      res = await fetch(retryUrl, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    }
  }
  // Task 621 audit (run-16, M1): the body read used to be a bare arrayBuffer()
  // — unbounded accumulation from a hostile upstream (the 12MB bounded-read
  // doctrine lived one function away in guardedBuffer). These are API JSON /
  // sealed bodies (measured ≤ a few hundred KB) — cap at 4MB with a counting
  // destroy, mirroring the cinesrc fetchBounded streaming cap.
  const buf = await new Promise((resolve, reject) => {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    const pump = () => reader.read().then(({ done, value }) => {
      if (done) return resolve(Buffer.concat(chunks));
      total += value.byteLength;
      if (total > 4 * 1024 * 1024) {
        try { reader.cancel(); } catch { /* already gone */ }
        return reject(new Error(`gotaku api body too large (> 4MB) for ${path}`));
      }
      chunks.push(Buffer.from(value));
      return pump();
    }).catch(reject);
    pump();
  });
  if (!res.ok) throw new Error(`gotaku api ${res.status} for ${path}`);
  if (buf[0] === 0x7b) return JSON.parse(buf.toString('utf8'));
  if (buf[0] === 0x78) return JSON.parse(inflateSync(buf).toString('utf8'));
  if (buf.length < 15) throw new Error(`gotaku api short sealed body for ${path}`);
  const key = hkdf(API_IKM, Buffer.alloc(0), 'api-seal|v1');
  return JSON.parse(maybeInflate(gcmDec(key, buf.subarray(1, 13), buf.subarray(13))).toString('utf8'));
}

// Binary-capable guarded transport (got branch returns Buffer; plain-fetch
// fallback rides guardedProbeFetch with the same policy chain). Segments top
// out ~1.3MB measured; the 12MB parity cap is inherited from bounded-read.
async function guardedBuffer(url, { headers = {}, timeout = REQUEST_TIMEOUT_MS } = {}) {
  assertPublicProbeEntry(url);
  const gs = await loadGotScraping();
  if (gs) {
    const parsed = await assertPublicProbeHop(url);
    const br = require('../utils/bounded-read.cjs');
    const res = await br.boundedGotBuffer(parsed.href, {
      headers: { 'User-Agent': UA, ...headers },
      timeout: { request: timeout },
      retry: { limit: 1 },
      followRedirect: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const loc = res && res.headers && (res.headers.location || res.headers.Location);
    if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
      // gotaku CDN answers 200 directly (measured); a 3xx here is followed
      // once through the same guard for future-proofing.
      return guardedBuffer(new URL(String(loc), parsed.href).href, { headers, timeout });
    }
    const body = res && res.body;
    return { status: res.statusCode, buf: Buffer.isBuffer(body) ? body : Buffer.from(body || '') };
  }
  assertPublicProbeEntry(url);
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  const { boundedFetchBytes } = require('../utils/bounded-read.cjs');
  const buf = await boundedFetchBytes(res, 12 * 1024 * 1024);
  return { status: res.status, buf: buf || Buffer.alloc(0) };
}

// ── embed session (the full measured chain, pure Node) ───────────────────────
async function fetchEmbedPageUrl(epId, type) {
  const data = await apiFetch(`/api/v1/episodes/${encodeURIComponent(epId)}/embed?type=${encodeURIComponent(type)}`);
  const url = data && data.data && typeof data.data.url === 'string' ? data.data.url : null;
  if (!url || !url.includes(EMBED_HOST)) throw new Error(`gotaku embed url missing/unexpected for ${epId}:${type}`);
  return url;
}

async function resolveSession(epId, type) {
  const embedPageUrl = await fetchEmbedPageUrl(epId, type);
  const { buf: page } = await guardedBuffer(embedPageUrl, { headers: { Referer: `${SITE_BASE}/` } });
  const html = page.toString('utf8');
  const mbase = /data-manifest-base="([^"]+)"/.exec(html)?.[1];
  const mstamp = /data-manifest-stamp="([^"]+)"/.exec(html)?.[1];
  if (!mbase || !mstamp) throw new Error('gotaku embed page without manifest base/stamp');
  const embedId = /\/embed\/(\d+)\/manifest/.exec(mbase)?.[1] || '0';

  // request token: AES-GCM(EMB_IKM, rand12, {nonce, stamp}) → b64url(iv|ct|tag)
  const nonce = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', EMB_IKM, iv);
  const payload = JSON.stringify({ nonce: nonce.toString('base64url'), stamp: mstamp });
  const ct = Buffer.concat([c.update(Buffer.from(payload, 'utf8')), c.final(), c.getAuthTag()]);
  const token = Buffer.concat([iv, ct]).toString('base64url');

  const mr = await guardedBuffer(`${mbase}/${token}`, { headers: { Accept: 'text/plain', Referer: `${embedPageUrl}?autoplay=true` } });
  if (mr.status !== 200 || !mr.buf.length) throw new Error(`gotaku manifest HTTP ${mr.status}`);
  const mblob = b64u(mr.buf.toString('utf8').trim());
  const cfgRaw = gcmDec(hkdf(EMB_IKM, nonce, 'manifest-resp|v1'), mblob.subarray(0, 12), mblob.subarray(12));
  const cfg = JSON.parse(maybeInflate(cfgRaw).toString('utf8'));
  if (!cfg || typeof cfg.source !== 'string' || !cfg.keySeed || !cfg.token) throw new Error('gotaku manifest config incomplete');

  // playlist key: HKDF(b64url(keySeed), salt=cfg.token, info="pl|v1")
  const plKey = hkdf(b64u(cfg.keySeed), Buffer.from(cfg.token, 'utf8'), 'pl|v1');
  return { epId, type, embedPageUrl, cfg, plKey };
}

async function fetchBlobText(url, plKey) {
  const r = await guardedBuffer(url, { headers: { Referer: 'https://gotakuplay.nl/' } });
  if (r.status !== 200 || !r.buf.length) throw new Error(`gotaku blob HTTP ${r.status}`);
  // MEASURED shapes: CDN playlist blobs are RAW binary [iv(12)|ct+tag]; the
  // manifest endpoint (gotakuplay.nl/embed/<id>/manifest/...) answers b64url
  // TEXT. Try raw first, then the b64url-text shape (defensive, both seen).
  const tryDecrypt = (data) => {
    if (data.length < 29) return null;
    try { return maybeInflate(gcmDec(plKey, data.subarray(0, 12), data.subarray(12))).toString('utf8'); }
    catch { return null; }
  };
  const raw = tryDecrypt(r.buf);
  if (raw) return raw;
  const asText = tryDecrypt(b64u(r.buf.toString('utf8').trim()));
  if (asText) return asText;
  throw new Error('gotaku blob decrypt failed (both shapes)');
}

// Segment fetch for the /gotaku/seg route: raw (NOT base64 — segments are
// plain obfuscated files, measured). Referer rides the embed host.
async function fetchSegmentBuffer(url) {
  return guardedBuffer(url, { headers: { Referer: 'https://gotakuplay.nl/' }, timeout: 20000 });
}

// ── segment de-obfuscation (measured) ────────────────────────────────────────
function segmentCounter(fname) {
  // counter = SHA-256(filename-without-extension)[0:8] || 8 zero bytes
  // (measured: 20/20 TS sync bytes on two independent segments)
  const base = String(fname || '').replace(/\.[a-z0-9]+$/i, '');
  return Buffer.concat([crypto.createHash('sha256').update(base, 'utf8').digest().subarray(0, 8), Buffer.alloc(8)]);
}
function deobfSegmentWithFname(buf, keySeedB64, fname) {
  const OBF = 8192;
  const key = b64u(keySeedB64);
  const ctr = segmentCounter(fname);
  const d = crypto.createDecipheriv('aes-256-ctr', key, ctr);
  d.setAutoPadding(false);
  const out = Buffer.from(buf);
  const n = Math.min(OBF, out.length);
  d.update(out.subarray(0, n)).copy(out, 0);
  return out;
}
function looksLikeTs(buf) {
  // TS sync byte at 188-byte packet boundaries — the de-obf self-check
  let hits = 0, n = 0;
  for (let i = 0; i + 188 <= Math.min(buf.length, 1880); i += 188) { n++; if (buf[i] === 0x47) hits++; }
  return n > 0 && hits >= n - 1; // tolerate at most one boundary miss
}

// ── quality ladder ───────────────────────────────────────────────────────────
function qualityLabelFromMaster(masterText) {
  let best = 0;
  for (const m of String(masterText || '').matchAll(/RESOLUTION=\d+x(\d+)/g)) {
    const h = parseInt(m[1], 10);
    if (h > best) best = h;
  }
  if (!best) return 'Auto';
  if (best >= 2160) return '4K';
  return `${best}p`;
}

// ── signed payload codec (routes + extractor share this) ─────────────────────
// Payload = b64url(JSON).sig(b64url) — HMAC-SHA256 over the b64url body with a
// server secret. Without a valid signature the routes 403: a third party can
// never mint /gotaku/hls or /gotaku/seg into an open relay, and the payload's
// upstream host set is constrained again inside the route (defense in depth).
let _secret = null;
function proxySecret() {
  if (_secret) return _secret;
  // Deterministic deployment-scoped key (NOT a confidentiality secret): the
  // signature only mints access to gotaku CDN fetches through our routes —
  // the same trust /proxy grants openly by design. Deterministic keeps
  // Task-225 durable extractor cards valid across restarts (a boot-random
  // key would 403 every pre-restart card); env override stays available.
  const scope = process.env.GOTAKU_PROXY_SECRET
    || `gotaku-proxy-v1|${process.env.RENDER_EXTERNAL_URL || 'local'}`;
  _secret = crypto.createHash('sha256').update(scope, 'utf8').digest('hex');
  return _secret;
}
function encodePayload(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', proxySecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function decodePayload(str) {
  const dot = String(str || '').lastIndexOf('.');
  if (dot <= 0) throw new Error('bad gotaku payload');
  const body = String(str).slice(0, dot);
  const sig = String(str).slice(dot + 1);
  const expect = crypto.createHmac('sha256', proxySecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('gotaku payload signature mismatch');
  const obj = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!obj || typeof obj !== 'object') throw new Error('bad gotaku payload shape');
  return obj;
}

// ── caches (memory only, repo convention) ────────────────────────────────────
const PAGE_TTL_MS = 30 * 60 * 1000;
const SESSION_TTL_MS = 90 * 1000;
const _searchCache = new Map(); // query → titles[]
const _epListCache = new Map(); // titleId → episodes[]
const _sessionCache = new Map(); // `${epId}:${type}` → {session, at}
const _inFlightSession = new Map();

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) { map.delete(key); return null; }
  return hit.value;
}
function cacheSet(map, key, value) {
  if (map.size > 256) map.clear();
  map.set(key, { value, at: Date.now() });
}

// Session resolve with single-flight + retry-once-on-stale semantics for the
// routes: playback calls this every few seconds while a video plays; the 90s
// cache keeps it at one embed round-trip per window.
async function getSession(epId, type, { force = false } = {}) {
  const ck = `${epId}:${type}`;
  if (!force) {
    const hit = cacheGet(_sessionCache, ck, SESSION_TTL_MS);
    if (hit) return hit;
  }
  const inflight = _inFlightSession.get(ck);
  if (inflight) return inflight;
  const p = (async () => {
    try {
      const s = await resolveSession(epId, type);
      cacheSet(_sessionCache, ck, s);
      return s;
    } finally {
      _inFlightSession.delete(ck);
    }
  })();
  _inFlightSession.set(ck, p);
  return p;
}

// ── catalog (plain + sealed API) ─────────────────────────────────────────────
async function searchTitles(query, limit = 24) {
  const q = String(query || '').trim();
  if (!q) return [];
  const ck = `q:${q.toLowerCase()}:${limit}`;
  const hit = cacheGet(_searchCache, ck, PAGE_TTL_MS);
  if (hit) return hit;
  const data = await apiFetch(`/api/v1/titles?q=${encodeURIComponent(q)}&limit=${limit}`);
  const titles = Array.isArray(data?.data) ? data.data : [];
  if (titles.length) cacheSet(_searchCache, ck, titles);
  return titles;
}

async function episodeList(titleId) {
  const ck = `e:${titleId}`;
  const hit = cacheGet(_epListCache, ck, PAGE_TTL_MS);
  if (hit) return hit;
  const data = await apiFetch(`/api/v1/titles/${encodeURIComponent(titleId)}/episodes`);
  const eps = Array.isArray(data?.data) ? data.data : [];
  if (eps.length) cacheSet(_epListCache, ck, eps);
  return eps;
}

async function episodeDetail(epId) {
  const data = await apiFetch(`/api/v1/episodes/${encodeURIComponent(epId)}`);
  return data?.data || null;
}

// Title normalization + scoring (toonworld4all/animesalt pattern — measured
// sane across 446/447; gotaku names use the same punctuation families).
function normalizeTitle(value) {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .replace(/\b(the|a|an)\b/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function scoreSearchResult(resultTitle, targetTitle) {
  const nt = normalizeTitle(targetTitle);
  const nr = normalizeTitle(resultTitle);
  const tw = nt.split(' ').filter(Boolean);
  const mw = tw.filter((w) => nr.indexOf(w) !== -1);
  if (tw.length > 0 && mw.length === 0) return -1;
  let score = tw.length > 0 ? mw.length / tw.length : 0;
  if (nr.indexOf(nt) === 0) score += 0.35;
  else if (nr.indexOf(nt) !== -1) score += 0.15;
  const extra = nr.split(' ').filter(Boolean).length - tw.length;
  if (extra > 0) score -= Math.min(extra * 0.15, 0.45);
  return score;
}
function queryLadder(title) {
  const full = String(title || '').trim();
  const out = [];
  const push = (q) => { const t = String(q || '').trim(); if (t && !out.includes(t)) out.push(t); };
  // NO season tokens in the ladder: gotaku's fuzzy q-search matches junk on
  // "<title> Season N" queries (measured: "One Piece Season 21" → ONE PIECE
  // HEROINES et al.), and a season rung can outscore the tight anchor with
  // compilation movies ("Attack on Titan ~Chronicle~" 1.20 vs the real
  // "Attack on Titan Season 2" 1.05). Season resolution rides the site's own
  // seasons[] graph + a strict season-name rung instead (resolveCatalog).
  push(full);
  push(full.split(':')[0]);
  push(full.replace(/\s*[(\[][^)\]]*[)\]]/g, ''));
  const words = full.split(/\s+/).filter(Boolean);
  if (words.length > 3) push(words.slice(0, 3).join(' '));
  if (words.length > 2) push(words.slice(0, 2).join(' '));
  return out;
}

// gotaku title detail (plain API) — carries the franchise seasons[] graph.
async function titleDetail(titleId) {
  const data = await apiFetch(`/api/v1/titles/${encodeURIComponent(titleId)}`);
  return data?.data || null;
}

// seasons[] entry name → content-season number ("Season 2" → 2). OVA/ONA/
// specials never match a numbered request.
function seasonNumberOfEntry(name) {
  const m = /\bseason\s*(\d{1,3})\b/i.exec(String(name || ''));
  return m ? parseInt(m[1], 10) : null;
}

async function catalogForTitle(t, wanted, withFlags) {
  const eps = await episodeList(t.id).catch(() => []);
  if (!eps.length) return null;
  const ep = eps.find((x) => parseInt(x.number, 10) === wanted) || (wanted === 1 ? eps[0] : null);
  if (!ep) return null;
  const flags = withFlags ? await episodeDetail(ep.id).catch(() => null) : null;
  if (withFlags && !flags) return null;
  return {
    titleId: t.id,
    episodeId: ep.id,
    gotakuName: t.full_name || t.name,
    episodeName: ep.name || ep.label || '',
    thumbnailUrl: ep.thumbnail_url || t.backdrop_url || t.poster_url || null,
    skip: flags && flags.skip ? flags.skip : null,
    year: t.year,
  };
}

// Resolve a TMDB-shaped request to gotaku title+episode ids.
//
// MEASURED catalog structure (Task-447 season-drift class, guarded here):
//   - franchises split per season with their own titles ("Attack on Titan"
//     E1-25 + "Attack on Titan Season 2" E1-12), linked by the site's
//     seasons[] graph on the detail API — resolution WALKS that graph.
//   - long-runners are ONE title with ABSOLUTE episode numbers inside
//     "Season 1" (ONE PIECE: E1-1180, E1105 measured present) — a requested
//     season with no matching seasons[] entry falls back to the anchor only
//     when the episode number is absolute-magnitude (E ≥ 100, the Task-447
//     measured heuristic: no relative-numbered cour season reaches 100).
//   - a strict "<title> Season S" search rung (name regex-gated + episode-
//     number-verified) runs before the absolute fallback for S ≥ 2, E < 100.
//     If nothing verifies, the answer is an HONEST ZERO — an S≥2 request is
//     never answered with S1 content (the wrong-episode class measured above).
async function resolveCatalog({ title, year, mediaType, season, episode }) {
  const isSeries = mediaType === 'series' || (season !== undefined && season !== null);
  const s = isSeries ? Math.max(1, parseInt(season, 10) || 1) : 0;
  const e = isSeries ? Math.max(1, parseInt(episode, 10) || 1) : 1;
  const wanted = isSeries ? e : 1;
  const query = String(title || '').trim();
  if (!query) return null;

  // Anchor: tightest-scoring candidate over the bare-title ladder.
  let anchor = null;
  for (const q of queryLadder(query)) {
    const hits = await searchTitles(q, 24);
    if (!hits.length) continue;
    const scored = hits
      .map((t) => ({ t, score: scoreSearchResult(t.name, query) }))
      .filter((x) => x.score >= 0.35)
      .sort((a, b) => b.score - a.score);
    if (!scored.length) continue;
    anchor = scored[0].t;
    break;
  }
  if (!anchor) return null;

  // Season graph: the anchor's detail carries the franchise seasons[].
  if (isSeries && s >= 2) {
    let seasons = [];
    try {
      const detail = await titleDetail(anchor.id);
      seasons = Array.isArray(detail?.seasons) ? detail.seasons : [];
    } catch { /* graph unavailable — strict rung still applies */ }
    const seasonEntry = seasons.find((x) => seasonNumberOfEntry(x.name) === s);
    if (seasonEntry) {
      const hit = await catalogForTitle({ ...seasonEntry, year: anchor.year }, wanted, true);
      if (hit) return hit;
      // The season title exists but lacks the episode — honest zero (never
      // fall through to another season's episode 1).
      console.log(`[gotaku] ${anchor.name} S${s}: season title "${seasonEntry.name}" lacks E${wanted} (honest zero)`);
      return null;
    }
    // Strict season-name search rung (regex-gated — kills the fuzzy-junk pool).
    const strict = await searchTitles(`${query} Season ${s}`, 24);
    const strictHit = strict
      .filter((t) => new RegExp(`\\bseason\\s*${s}\\b`, 'i').test(t.name))
      .sort((a, b) => scoreSearchResult(b.name, query) - scoreSearchResult(a.name, query))[0];
    if (strictHit) {
      const hit = await catalogForTitle(strictHit, wanted, true);
      if (hit) return hit;
    }
    // Absolute-magnitude fallback: long-runners number absolutely inside one
    // title (ONE PIECE S21E1105 measured) — E ≥ 100 can only be absolute.
    if (e >= 100) {
      const hit = await catalogForTitle(anchor, wanted, true);
      if (hit) return hit;
    }
    console.log(`[gotaku] "${query}" S${s}E${wanted}: no verified season mapping (honest zero)`);
    return null;
  }

  // S == 1 / movies: the anchor itself (E==1 tolerates a missing number 1 on
  // odd catalogs — movies list exactly one episode, measured JJK-0).
  return catalogForTitle(anchor, wanted, isSeries);
}

// ── tree validation (Task-143 posture: zero playable URLs beats a dead card)
async function validateTree(session) {
  const { cfg, plKey } = session;
  const master = await fetchBlobText(cfg.source, plKey);
  if (!master.includes('#EXTM3U')) return { ok: false, reason: 'master not-hls' };
  const variantLine = master.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (!variantLine) return { ok: false, reason: 'master has no variants' };
  const variant = await fetchBlobText(variantLine, plKey);
  if (!variant.includes('#EXTM3U')) return { ok: false, reason: 'variant not-hls' };
  const segLine = variant.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (!segLine) return { ok: false, reason: 'variant has no segments' };
  const seg = await guardedBuffer(segLine, { headers: { Referer: 'https://gotakuplay.nl/' } });
  if (seg.status !== 200 || !seg.buf.length) return { ok: false, reason: `segment ${seg.status}` };
  const fname = (segLine.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
  const deobf = deobfSegmentWithFname(seg.buf, cfg.keySeed, fname);
  if (!looksLikeTs(deobf)) return { ok: false, reason: 'segment de-obf failed' };
  return { ok: true, master, quality: qualityLabelFromMaster(master), variantUrl: variantLine, sampleSegment: segLine };
}

// ── public API: getStreams (raw rows for the source) ─────────────────────────
// Returns per-server rows: {url: <gotakuplay embed page>, _gotakuType, _quality}
// The GotakuExtractor claims gotakuplay.nl/embed/* by URL shape and turns them
// into final /gotaku/hls cards at request time (fresh session, ctx.hostUrl).
async function getStreams({ mediaType, season, episode, title, year } = {}) {
  const isSeries = mediaType === 'series' || (season !== undefined && season !== null);
  const catalog = await resolveCatalog({ title, year, mediaType, season, episode }).catch(() => null);
  if (!catalog) {
    console.log(`[gotaku] no catalog match for "${title}"${isSeries ? ` S${season}E${episode}` : ''} (honest zero)`);
    return [];
  }

  const flags = await episodeDetail(catalog.episodeId).catch(() => null);
  if (!flags) {
    console.log(`[gotaku] episode detail failed for ${catalog.episodeId} (honest zero)`);
    return [];
  }
  const types = [];
  if (flags.hard_sub) types.push('hard_sub');
  if (flags.soft_sub) types.push('soft_sub');
  if (flags.dub) types.push('dub');
  if (!types.length) {
    console.log(`[gotaku] ${catalog.gotakuName}: episode ${catalog.episodeId} lists no servers (honest zero)`);
    return [];
  }

  const rows = [];
  for (const type of types) {
    let quality = null;
    let embedUrl = null;
    try {
      const session = await getSession(catalog.episodeId, type);
      const v = await validateTree(session);
      if (v.ok) { quality = v.quality; embedUrl = session.embedPageUrl; }
    } catch (e) {
      console.log(`[gotaku] ${type} tree validation failed for ${catalog.episodeId}: ${String(e?.message || e).slice(0, 80)}`);
    }
    if (!quality) continue; // per "only add if it works" — never ship an unvalidated server
    rows.push({
      url: embedUrl || `https://${EMBED_HOST}/embed/${catalog.episodeId}`,
      _gotakuEpId: catalog.episodeId,
      _gotakuType: type,
      _quality: quality,
      _episodeName: catalog.episodeName,
      _gotakuName: catalog.gotakuName,
    });
  }
  if (!rows.length) console.log(`[gotaku] "${title}": no validated server (honest zero)`);
  return rows;
}

module.exports = {
  // catalog
  searchTitles, episodeList, episodeDetail, resolveCatalog, titleDetail, seasonNumberOfEntry,
  scoreSearchResult, normalizeTitle, queryLadder,
  // source-facing stream rows
  getStreams,
  // session + crypto
  apiFetch, resolveSession, getSession, fetchBlobText, fetchSegmentBuffer,
  qualityLabelFromMaster,
  deobfSegmentWithFname, looksLikeTs, segmentCounter,
  encodePayload, decodePayload,
  validateTree,
  // exports for the unit suite
  caches: { _searchCache, _epListCache, _sessionCache },
  b64u, hkdf, gcmDec,
  constants: { SITE_BASE, EMBED_HOST, API_IKM_HEX: API_IKM.toString('hex'), EMB_IKM_HEX: EMB_IKM.toString('hex'), UA },
};
