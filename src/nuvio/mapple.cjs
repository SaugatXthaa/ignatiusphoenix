// src/nuvio/mapple.cjs — mapple.fun provider (Task 288, from the user-uploaded
// site-bundle extraction; protocol verified against the uploaded reference).
//
// ─── UPSTREAM PROTOCOL (2026-10-18, from the uploaded Mapple.js site bundle) ─
// mapple.fun is a TMDB-driven SPA with 4 stream servers:
//   Zeus (source=mapple) · Prometheus (s10) · Persephone (s12) · Poseidon (s25)
//
// Per-resolve flow (all on mapple.fun, mobile UA + Origin/Referer + cookies):
//   1. GET  /                        → seeds cookies (CF clearance lives here)
//   2. POST /api/request-token  {""} → { token }                (requestToken)
//   3. POST /api/playback-init  { mediaId, mediaType, tv_slug, requestToken }
//        → { success, token }                                (playbackToken)
//        OR { requiresPow, pow: { challengeId, challenge, difficulty } }
//           → SHA-256 proof-of-work: find nonce whose concat(challenge,nonce)
//             hash has `difficulty` (default 18) leading zero bits
//           → re-init with pow: { challengeId, nonce }
//   4. POST /api/encrypt { data: { mediaId, mediaType, tv_slug, source },
//          endpoint: 'stream-encrypted', requestToken } → { url }
//      GET  BASE + url + &requestToken&token → { success, data: { stream_url } }
//      ("playback-unavailable" in stream_url = server has no stream)
//   5. GET stream_url (desktop UA + Referer/Origin) → HLS master:
//      #EXT-X-STREAM-INF RESOLUTION variants + #EXT-X-MEDIA SUBTITLES/AUDIO
//
// ─── Card shape / routing decisions ──────────────────────────────────────────
// - stream URLs carry Referer+Origin (playback gate class) → cards ship the
//   raw master/variant URL with headers → buildStreamResults → NuvioExtractor
//   → /proxy (origin= + referer= injected and propagated onto the whole tree).
// - AUDIO groups in the master (demuxed dubs — the anime multi-audio class):
//   a bare VARIANT playlist carries no group mapping → silent video. When
//   groups exist the per-server MASTER is shipped instead (mpv resolves the
//   groups natively), titled with the top variant resolution + audio langs.
//   No groups → variants are self-contained muxed → per-quality cards (the
//   site's own per-quality UX, the uploaded reference's selectStreams shape).
// - SUBTITLES in the master (webvtt, same gated origin): wrapped through the
//   addon /proxy (AniKage precedent — Stremio cannot send custom headers on
//   subtitle fetches) and attached as meta.subtitles on every card.
// - Placeholder guard (Task 287 doctrine): every shipped playlist is scanned
//   for the splash-ad segment classes (atlantic.st/edge-<hex>/, /test-video/,
//   generic /edge-<hex>/) plus mapple's own "playback-unavailable" marker.
//
// ─── EGRESS NOTE (measured 2026-10-18) ───────────────────────────────────────
// mapple.fun sits behind Cloudflare: sandbox HKG egress = hard WAF block
// ("Attention Required"), Render egress = managed challenge ("Just a moment")
// on plain fetch. The addon Fetcher auto-falls-back to got-scraping (Chrome
// TLS) on challenge bodies for GETs; this provider adds POST-capable
// got-scraping + curl rungs so the API flow has every transport chance. If
// every rung is challenged the source ships honest zeros and self-heals when
// the CF policy changes (vidy.st precedent) — clear diagnostics in the logs.

'use strict';

const { fetchWithCurlStatus, isChallengeBody } = require('../utils/cf-fetch.cjs');
// Task 288 security pass (audit cadence run-4): the upstream-controlled URLs
// (stream_url + playlist children from mapple's API/manifests) ride rungs 2/3
// with NO egress policy when rung 1's guard throws first — a poisoned stream
// URL could drive got-scraping/curl at internal hosts (the Fetcher's own
// rung-1 guard throws EGRESS_PRIVATE, which mreq treats as retryable). Same
// entry+final-hop policy as the shared transport: name-shaped entry check,
// DNS re-check, and a final-URL check on got-scraping's followed redirects.
const { isPrivateHost, isPublicHttpUrl, assertPublicDns } = require('../utils/egress-guard.cjs');

const BASE_URL = 'https://mapple.fun';
// Task 301 (measured 2026-10-20): mapple's canonical domain ROTATES — the
// apex (mapple.fun) now hard-challenges both egresses while www.mapple.fun
// still answers unchallenged and 301s to the CURRENT canonical. Track it:
// when the apex session fails with cloudflare-challenge, resolve www's
// redirect target once per hour and adopt it when it validates (DNS-live +
// non-challenge 200). While nothing validates, the source ships honest
// zeros exactly as before — no behavior change, self-healing on rotation.
let _baseOverride = null;
let _baseCheckedAt = 0;
function activeBaseUrl() { return _baseOverride || BASE_URL; }
function playbackHeaders() { const b = activeBaseUrl(); return { Referer: `${b}/`, Origin: b }; }
async function adoptRedirectBase() {
  if (Date.now() - _baseCheckedAt < 3600000) return false;
  _baseCheckedAt = Date.now();
  try {
    const gs = await gotScraping();
    if (!gs) return false;
    const res = await gs({
      url: 'https://www.mapple.fun/',
      headers: { 'User-Agent': MBILE_UA, Accept: 'text/html' },
      timeout: { request: 12000 },
      throwHttpErrors: false,
      followRedirect: true,
    });
    const finalUrl = res && res.url ? String(res.url) : '';
    if (!finalUrl || res.statusCode >= 400) return false;
    const u = new URL(finalUrl);
    const origin = u.origin;
    if (origin === BASE_URL) return false; // apex itself — nothing new
    if (!isPublicHttpUrl(origin)) return false;
    const body = typeof res.body === 'string' ? res.body : '';
    if (!body || isChallengeBody(body)) return false; // target gated — stay honest
    _baseOverride = origin;
    console.log(`apple] base adopted from www redirect: ${origin}`);
    return true;
  } catch { return false; }
}
const DSKTP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const MBILE_UA = 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';

const SERVERS = [
  { name: 'Zeus', source: 'mapple' },
  { name: 'Prometheus', source: 's10' },
  { name: 'Persephone', source: 's12' },
  { name: 'Poseidon', source: 's25' },
];

const PLAYBACK_HEADERS = { Referer: `${BASE_URL}/`, Origin: BASE_URL };

const API_TIMEOUT_MS = 12000;
const MASTER_TIMEOUT_MS = 10000;
const POW_BUDGET_MS = 4000; // PoW difficulty 18 ≈ 262k compressions ≈ <1s in V8

// ─── SHA-256 proof-of-work (midstate-optimized, node:crypto-VERIFIED) ────────
// The site bundle hand-rolls SHA-256 because browsers lack a sync bulk-hash
// primitive. Node has crypto, but createHash-per-nonce measured TOO SLOW on
// Render's throttled CPU (v1.9.71: two difficulty-18 challenges unsolved in a
// 4s budget — ~100k H/s vs the ~262k expected). This is a clean FIPS-180-4
// implementation with the site solver's midstate architecture: complete
// 64-byte prefix blocks are compressed ONCE, only the final (partial) block
// is re-compressed per nonce. Cross-verified against node:crypto in
// scripts/task288_sha_verify.mjs (test vectors + first-valid-nonce parity).
const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const H0 = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

// One FIPS-180-4 compression over block[boff..boff+63]; mutates `state`.
const _w = new Int32Array(64);
function sha256Compress(state, block, boff) {
  for (let i = 0; i < 16; i++) {
    const p = boff + (i << 2);
    _w[i] = (block[p] << 24) | (block[p + 1] << 16) | (block[p + 2] << 8) | block[p + 3];
  }
  for (let i = 16; i < 64; i++) {
    const w15 = _w[i - 15], w2 = _w[i - 2];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    _w[i] = (_w[i - 16] + s0 + _w[i - 7] + s1) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[i] + _w[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const mj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + mj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

// Leading-zero-bits over the digest state words (big-endian digest order —
// state[0] holds digest bytes 0-3). Same predicate the site bundle checks.
function hasLeadingZeroBits(state, requiredBits) {
  let remaining = requiredBits;
  for (let i = 0; i < 8; i++) {
    if (remaining <= 0) return true;
    const w = state[i];
    if (w === 0) { remaining -= 32; continue; }
    return Math.clz32(w) >= remaining;
  }
  return remaining <= 0;
}

// Deadline-bounded scan with the site solver's exact digit order (1-digit
// nonces, then 2-digit, …). Complete prefix blocks are compressed once
// (midstate); the final partial block is rebuilt + compressed per nonce.
const _state = new Int32Array(8);
const _mid = new Int32Array(8);
const _buf = new Uint8Array(128); // covers prefix ≤ 55B single-block and ≤ 119B two-block
function solveProofOfWork(challenge, difficulty, deadlineMs) {
  const prefix = new TextEncoder().encode(String(challenge));
  const prefixLength = prefix.length;
  const t0 = Date.now();

  for (let digits = 1; digits <= 8; digits++) {
    const rangeStart = digits === 1 ? 0 : Math.pow(10, digits - 1);
    const rangeEnd = Math.min(Math.pow(10, digits), 20000000);
    const messageLength = prefixLength + digits;
    if (messageLength + 9 > _buf.length) continue; // beyond the 2-block scratch (won't happen: UUID prefixes)
    const paddedLength = Math.ceil((messageLength + 9) / 64) * 64;
    const firstDynamicBlock = Math.floor(paddedLength / 64) - 1; // last block varies with the nonce
    // run-5 security-audit fix (confirmed low mapple-pow-midstate-nonce-straddle-underhash):
    // when a nonce digit byte would land INSIDE the midstate block (prefixLength <
    // firstDynamicBlock * 64 — two-block messages with challenge byte-length 55-63),
    // the midstate froze those digits at 0x00 and the solver hashed a GHOST message:
    // returned nonces failed real sha256 verification (measured len 59-63) or burned
    // the deadline (48-58, constant digest at len 56). The shipped unit only tested
    // single-block fixtures (max 44B). Straddling digit lengths now take the
    // full-compress path (all padded blocks per nonce) — byte-identical to node:crypto
    // for EVERY length, at the cost of one extra compression for those lengths only.
    const straddle = prefixLength < firstDynamicBlock * 64;

    // static frame: prefix + 0x80 + zero fill + bit length
    _buf.fill(0);
    _buf.set(prefix, 0);
    _buf[messageLength] = 128;
    const bitLength = messageLength * 8;
    _buf[paddedLength - 4] = (bitLength >>> 24) & 255;
    _buf[paddedLength - 3] = (bitLength >>> 16) & 255;
    _buf[paddedLength - 2] = (bitLength >>> 8) & 255;
    _buf[paddedLength - 1] = bitLength & 255;

    // midstate over all complete blocks BEFORE the varying last block
    // (skipped when digits straddle the midstate boundary — see straddle above)
    if (!straddle) {
      _mid.set(H0);
      for (let off = 0; off < firstDynamicBlock * 64; off += 64) sha256Compress(_mid, _buf, off);
    }

    // nonce digit positions (most-significant first, matching String(nonce))
    for (let nonce = rangeStart; nonce < rangeEnd; nonce++) {
      if ((nonce & 8191) === 0 && deadlineMs && Date.now() - t0 > deadlineMs) return null;
      let remainder = nonce;
      for (let pos = messageLength - 1; pos >= prefixLength; pos--) {
        _buf[pos] = 48 + (remainder % 10);
        remainder = (remainder / 10) | 0;
      }
      if (straddle) {
        // digits live inside earlier blocks: re-hash from H0 across ALL padded blocks
        _state.set(H0);
        for (let off = 0; off < paddedLength; off += 64) sha256Compress(_state, _buf, off);
      } else {
        _state.set(_mid);
        sha256Compress(_state, _buf, firstDynamicBlock * 64);
      }
      if (hasLeadingZeroBits(_state, difficulty)) return String(nonce);
    }
  }
  return null;
}

// ─── Cookie jar (ported from the site bundle) ────────────────────────────────
function createCookieJar() {
  const cookies = {};
  // Security pass (audit cadence run-4): names/values come from upstream
  // Set-Cookie — strip control chars so a crafted cookie can never smuggle
  // CR/LF into a request header (node would throw ERR_INVALID_CHAR, killing
  // the request; got/curl might relay it). [^\x21-\x7e] = outside printable
  // ASCII (cookie token space), replaced with '_' — a value broken this way
  // fails the upstream session honestly instead of injecting.
  const safe = (s) => String(s).replace(/[^\x21-\x7e]/g, '_').slice(0, 512);
  return {
    absorb(setCookies) {
      const list = Array.isArray(setCookies) ? setCookies : (setCookies ? [setCookies] : []);
      for (const raw of list) {
        const pair = String(raw).split(';')[0].split('=');
        if (pair.length >= 2) cookies[safe(pair[0].trim())] = safe(pair.slice(1).join('=').trim());
      }
    },
    serialize() {
      return Object.keys(cookies).map((n) => `${n}=${cookies[n]}`).join('; ');
    },
  };
}

function setCookieHeaderOf(headers) {
  if (!headers) return null;
  if (typeof headers.getSetCookie === 'function') {
    const v = headers.getSetCookie();
    if (v && v.length) return v;
  }
  const sc = headers['set-cookie'] || headers.get?.('set-cookie');
  return sc || null;
}

function apiHeaders(refererPath, isJson, cookie) {
  const B = activeBaseUrl();
  const headers = {
    'User-Agent': MBILE_UA,
    'Accept': '*/*',
    'Origin': B,
    'Referer': `${B}${refererPath}`,
  };
  if (isJson) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;
  return headers;
}

// ─── Transport ladder (POST-capable; the Fetcher's got-scraping fallback is
// GET-only, so this provider owns its rungs) ──────────────────────────────────
// 1. addon Fetcher (pooled, jar, family:4) — GET via fetchWithTimeout, POST via textPost
// 2. got-scraping direct (Chrome TLS; both methods) — passes JA3-class gates
// 3. curl via cf-fetch (status-aware; POST via extraArgs) — last rung
// Every rung's body is challenge-sniffed (isChallengeBody) → the next rung
// gets its chance instead of feeding the challenge HTML to the JSON parser.
async function gotScraping() {
  const mod = await import('got-scraping');
  return mod.gotScraping;
}

function snapBody(data, n = 120) {
  const s = String(data || '').replace(/\s+/g, ' ').trim();
  return s.slice(0, n);
}

// Entry egress policy — every rung (not just the Fetcher) refuses private/
// non-public targets BEFORE any socket is opened. URL comes from upstream
// responses (stream_url, playlist children) — treat as untrusted.
async function assertEgressEntry(url) {
  let u;
  try { u = new URL(url); } catch { throw Object.assign(new Error('EGRESS_PRIVATE: invalid URL'), { code: 'EGRESS_PRIVATE' }); }
  if (!isPublicHttpUrl(u)) {
    throw Object.assign(new Error(`EGRESS_PRIVATE: entry host ${u.hostname} is not a public http(s) target`), { code: 'EGRESS_PRIVATE' });
  }
  try { await assertPublicDns(u.hostname); } catch (dnsErr) {
    if (dnsErr?.code === 'EGRESS_PRIVATE') {
      throw Object.assign(new Error(`EGRESS_PRIVATE: ${u.hostname} resolves to private address space`), { code: 'EGRESS_PRIVATE' });
    }
    // other DNS failures are not a block — the connection itself fails honestly
  }
  return u;
}

async function mreq(url, { method = 'GET', headers = {}, body = null, timeoutMs = API_TIMEOUT_MS, fetcher, ctx, jar, tag = '' } = {}) {
  const t0 = Date.now();
  try {
    await assertEgressEntry(url);
  } catch (e) {
    console.log(`[mapple] egress refused${tag ? ` (${tag})` : ''}: ${e?.message || e}`);
    return { ok: false, status: 0, data: '' };
  }
  const label = `${method} ${url.slice(0, 90)}`;
  // — rung 1: addon Fetcher —
  // NOTE: fetcher.textPost() unwraps to r.data (string) — the full response
  // {status, headers, data} only comes from fetcher.fetch()/fetchWithTimeout
  // (measured on prod v1.9.68: the string-unwrap made every POST resolve as
  // {ok:false, status:undefined} SILENTLY — "request-token undefined").
  if (fetcher && ctx) {
    try {
      const r = method === 'POST'
        ? await fetcher.fetch(ctx, new URL(url), { timeout: timeoutMs, headers, method: 'POST', data: body || '' })
        : await fetcher.fetchWithTimeout(ctx, new URL(url), { timeout: timeoutMs, headers });
      jar?.absorb(setCookieHeaderOf(r.headers));
      if (!isChallengeBody(r.data)) {
        const okFlag = r.status >= 200 && r.status < 300;
        if (!okFlag) console.log(`[mapple] fetcher ${method}${tag ? ` (${tag})` : ''} ${r.status ?? 'no-status'} body: ${snapBody(r.data)}`);
        return { ok: okFlag, status: r.status, data: String(r.data || '') };
      }
      console.log(`[mapple] fetcher challenge body${tag ? ` (${tag})` : ''} ${r.status} — trying got-scraping`);
    } catch (e) {
      const status = e?.statusCode || 0;
      if (status >= 400 && status !== 403 && status !== 429) {
        console.log(`[mapple] fetcher ${status}${tag ? ` (${tag})` : ''}: ${e?.message || e}`);
        return { ok: false, status, data: '' };
      }
      console.log(`[mapple] fetcher fail${tag ? ` (${tag})` : ''}: ${e?.constructor?.name || ''} ${e?.message || e}`);
    }
  }
  // — rung 2: got-scraping (Chrome TLS fingerprint) —
  try {
    const gs = await gotScraping();
    const opts = {
      headers: { ...headers, ...(jar?.serialize() ? { Cookie: jar.serialize() } : {}) },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      http2: false,
    };
    if (body != null) opts.body = body;
    const resp = method === 'POST' ? await gs.post(url, opts) : await gs.get(url, opts);
    // got follows redirects internally — the FINAL url is what it actually
    // fetched (Fetcher-fallback same class): refuse private final hops.
    if (resp.url) {
      try {
        const finalHost = new URL(resp.url).hostname.toLowerCase();
        let privateFinal = isPrivateHost(finalHost);
        if (!privateFinal) {
          try { await assertPublicDns(finalHost); } catch (dnsErr) {
            if (dnsErr?.code === 'EGRESS_PRIVATE') privateFinal = true;
          }
        }
        if (privateFinal) {
          console.log(`[mapple] got-scraping final hop refused${tag ? ` (${tag})` : ''}: ${finalHost}`);
          return { ok: false, status: 0, data: '' };
        }
      } catch { /* unparseable final url — fall through to the status check */ }
    }
    jar?.absorb(resp.headers['set-cookie']);
    const text = typeof resp.body === 'string' ? resp.body : String(resp.body || '');
    if (!isChallengeBody(text)) {
      const okFlag = resp.statusCode >= 200 && resp.statusCode < 300;
      if (!okFlag) console.log(`[mapple] got-scraping ${method}${tag ? ` (${tag})` : ''} ${resp.statusCode} body: ${snapBody(text)}`);
      return { ok: okFlag, status: resp.statusCode, data: text };
    }
    console.log(`[mapple] got-scraping challenge body${tag ? ` (${tag})` : ''} ${resp.statusCode} — trying curl`);
  } catch (e) {
    console.log(`[mapple] got-scraping fail${tag ? ` (${tag})` : ''}: ${e?.code || e?.message || e} +${Date.now() - t0}ms`);
  }
  // — rung 3: curl (status-aware) —
  try {
    const extraArgs = [];
    if (method === 'POST') {
      extraArgs.push('-X', 'POST');
      if (body != null) extraArgs.push('--data-binary', String(body));
    }
    const r = await fetchWithCurlStatus(url, {
      headers: { ...headers, ...(jar?.serialize() ? { Cookie: jar.serialize() } : {}) },
      timeoutMs: timeoutMs + 5000,
      maxTimeSec: Math.ceil(timeoutMs / 1000) + 5,
      extraArgs,
      // curl follows redirects (-sL in cf-fetch) — the effective URL is what
      // was actually fetched; run the shared final-hop policy on it.
      reportEffectiveUrl: true,
    });
    if (r.effectiveUrl) {
      try {
        const effHost = new URL(r.effectiveUrl).hostname.toLowerCase();
        let privateFinal = isPrivateHost(effHost);
        if (!privateFinal) {
          try { await assertPublicDns(effHost); } catch (dnsErr) {
            if (dnsErr?.code === 'EGRESS_PRIVATE') privateFinal = true;
          }
        }
        if (privateFinal) {
          console.log(`[mapple] curl final hop refused${tag ? ` (${tag})` : ''}: ${effHost}`);
          return { ok: false, status: 0, data: '' };
        }
      } catch { /* unparseable effective url — treat like any non-media response */ }
    }
    if (!isChallengeBody(r.text)) {
      const okFlag = r.status >= 200 && r.status < 300;
      if (!okFlag) console.log(`[mapple] curl ${method}${tag ? ` (${tag})` : ''} ${r.status} body: ${snapBody(r.text)}`);
      return { ok: okFlag, status: r.status, data: r.text };
    }
    console.log(`[mapple] curl challenge body${tag ? ` (${tag})` : ''} ${r.status} — all rungs gated`);
    return { ok: false, status: r.status, data: r.text, challenge: true };
  } catch (e) {
    console.log(`[mapple] curl fail${tag ? ` (${tag})` : ''}: ${e?.message || e}`);
    return { ok: false, status: 0, data: '' };
  }
}

// ─── Placeholder / splash-ad guard (Task 287 doctrine, ported) ───────────────
function isPlaceholderSegmentUrl(u) {
  if (!u) return true;
  if (/\/test-video\//i.test(u)) return true;
  if (/\/edge-[0-9a-f]{6,}\//i.test(u)) return true;
  if (/playback-unavailable/i.test(u)) return true;
  try {
    const h = new URL(u).hostname.toLowerCase();
    if (/(^|\.)atlantic\.st$/i.test(h)) return true;
  } catch { return true; }
  return false;
}

function treeHasPlaceholderSegments(body, baseUrl) {
  if (!body) return false;
  const lines = String(body).split('\n');
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    let abs = t;
    if (!/^https?:\/\//i.test(t)) {
      try { abs = new URL(t, baseUrl || undefined).href; } catch { continue; }
    }
    if (isPlaceholderSegmentUrl(abs)) return true;
  }
  return false;
}

// ─── Master playlist parsing ─────────────────────────────────────────────────
function resolvePlaylistUrl(entry, playlistUrl) {
  if (/^https?:\/\//i.test(entry)) return entry;
  const cleanUrl = playlistUrl.split('#')[0].split('?')[0];
  if (entry.charAt(0) === '/') {
    const origin = cleanUrl.match(/^(https?:\/\/[^/]+)/i);
    return `${origin ? origin[1] : ''}${entry}`;
  }
  return `${cleanUrl.slice(0, cleanUrl.lastIndexOf('/') + 1)}${entry}`;
}

function resolutionLabel(w, h) {
  if (w >= 3200 || h >= 2000) return '4K';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return `${h}p`;
}

function qualityRank(q) {
  const v = String(q || '').toLowerCase();
  if (/4k|2160/.test(v)) return 10;
  if (/1440|2k/.test(v)) return 8;
  if (/1080/.test(v)) return 6;
  if (/720/.test(v)) return 4;
  if (/480/.test(v)) return 2;
  return 0;
}

// parseMaster(body, masterUrl) → { variants, subTracks, audioLangs, hasAudioGroups, flat }
//   variants: [{ url, quality }]   (ordered best-first by the caller)
//   subTracks: [{ id, url, lang, label }] (absolute, unwrapped — wrapper decides)
//   audioLangs: [String] — LANGUAGE attributes of TYPE=AUDIO entries (may be empty)
//   hasAudioGroups: true when any TYPE=AUDIO entry exists
//   flat: true when the body is a media playlist (no STREAM-INF variants)
function parseMaster(body, masterUrl) {
  const lines = String(body).split('\n');
  const variants = [];
  const subTracks = [];
  const audioLangs = [];
  let pendingRes = null;
  let flat = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      flat = false;
      const m = line.match(/RESOLUTION=(\d+)x(\d+)/);
      pendingRes = m ? resolutionLabel(Number(m[1]), Number(m[2])) : 'Auto';
      continue;
    }
    if (line.startsWith('#EXT-X-MEDIA')) {
      const type = (line.match(/TYPE=([A-Z-]+)/) || [])[1] || '';
      const uri = (line.match(/URI="([^"]+)"/) || [])[1] || '';
      const name = (line.match(/NAME="([^"]+)"/) || [])[1] || '';
      const lang = (line.match(/LANGUAGE="([^"]+)"/) || [])[1] || '';
      if (type === 'SUBTITLES' && uri) {
        subTracks.push({
          id: (lang || name || 'sub').slice(0, 8),
          url: resolvePlaylistUrl(uri, masterUrl),
          lang: (lang || name || 'en').slice(0, 20),
          label: (name || lang || 'Subtitle').slice(0, 40),
        });
      } else if (type === 'AUDIO') {
        if (lang) audioLangs.push(lang);
      }
      continue;
    }
    if (!line.startsWith('#')) {
      if (pendingRes) {
        variants.push({ url: resolvePlaylistUrl(line, masterUrl), quality: pendingRes });
        pendingRes = null;
      }
    }
  }
  // dedupe variants by URL, keep the highest-resolution entry per URL
  const byUrl = new Map();
  for (const v of variants) {
    const prev = byUrl.get(v.url);
    if (!prev || qualityRank(v.quality) > qualityRank(prev.quality)) byUrl.set(v.url, v);
  }
  const deduped = [...byUrl.values()].sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
  return {
    variants: deduped,
    subTracks,
    audioLangs: [...new Set(audioLangs.map((l) => l.trim()).filter(Boolean))],
    hasAudioGroups: deduped.length > 0 && (audioLangs.length > 0 || /TYPE=AUDIO/.test(body)),
    flat,
  };
}

// ─── Session (request-token → playback-init [+PoW]) ──────────────────────────
async function createSession(tmdbId, mediaType, tvSlug, refererPath, { fetcher, ctx, deadlineMs = Infinity } = {}) {
  const t0 = Date.now();
  const jar = createCookieJar();
  const left = () => deadlineMs - (Date.now() - t0);

  // 1. home — seeds cookies (incl. any CF clearance the edge wants to set)
  let home = await mreq(`${activeBaseUrl()}/`, {
    headers: { 'User-Agent': MBILE_UA, Accept: 'text/html' }, fetcher, ctx, jar, timeoutMs: 9000, tag: 'home',
  });
  if (!home.ok && home.status !== 403) {
    console.log(`[mapple] home ${home.status} — session aborted`);
    return { jar, error: `home ${home.status}` };
  }
  if (home.challenge || (home.status === 403 && isChallengeBody(home.data))) {
    // Task 301: apex gated — the canonical may have moved. Try the www
    // redirect adoption once per hour; if a NEW base validates, redo home on it.
    if (await adoptRedirectBase()) {
      const jar2 = createCookieJar();
      const home2 = await mreq(`${activeBaseUrl()}/`, {
        headers: { 'User-Agent': MBILE_UA, Accept: 'text/html' }, fetcher, ctx, jar: jar2, timeoutMs: 9000, tag: 'home2',
      });
      if (home2.ok && !home2.challenge && !(home2.status === 403 && isChallengeBody(home2.data))) {
        return proceedSession(jar2, tmdbId, mediaType, tvSlug, refererPath, { fetcher, ctx, deadlineMs, t0 });
      }
    }
    return { jar, error: 'cloudflare-challenge' };
  }
  return proceedSession(jar, tmdbId, mediaType, tvSlug, refererPath, { fetcher, ctx, deadlineMs, t0 });
}

async function proceedSession(jar, tmdbId, mediaType, tvSlug, refererPath, { fetcher, ctx, deadlineMs, t0 }) {
  const left = () => deadlineMs - (Date.now() - t0);

  // 2. request-token
  if (left() < 1500) return { jar, error: 'deadline' };
  const tokenRes = await mreq(`${activeBaseUrl()}/api/request-token`, {
    method: 'POST', headers: apiHeaders(refererPath, true, jar.serialize()),
    body: '', fetcher, ctx, jar, tag: 'request-token',
  });
  if (!tokenRes.ok) return { jar, error: `request-token ${tokenRes.status}${tokenRes.challenge ? ' (challenge)' : ''}` };
  let tokenData = null;
  try { tokenData = JSON.parse(tokenRes.data); } catch { /* below */ }
  const requestToken = tokenData && tokenData.token;
  if (!requestToken) return { jar, error: 'request-token: no token in response' };

  // 3. playback-init (+PoW when required)
  const payload = { mediaId: Number(tmdbId), mediaType, tv_slug: tvSlug, requestToken };
  const initPlayback = async (body) => mreq(`${activeBaseUrl()}/api/playback-init`, {
    method: 'POST', headers: apiHeaders(refererPath, true, jar.serialize()),
    body: JSON.stringify(body), fetcher, ctx, jar, tag: 'playback-init',
  });

  if (left() < 1500) return { jar, error: 'deadline' };
  let result = await initPlayback(payload);
  if (!result.ok) return { jar, requestToken, error: `playback-init ${result.status}${result.challenge ? ' (challenge)' : ''}` };
  let initData = null;
  try { initData = JSON.parse(result.data); } catch { /* below */ }

  if (initData && initData.requiresPow && initData.pow) {
    const difficulty = initData.pow.difficulty || 18;
    console.log(`[mapple] PoW required: challengeId=${String(initData.pow.challengeId).slice(0, 24)} difficulty=${difficulty}`);
    if (left() < 1500) return { jar, requestToken, error: 'deadline (pre-PoW)' };
    const nonce = solveProofOfWork(initData.pow.challenge, difficulty, Math.min(POW_BUDGET_MS, left() - 1000));
    if (nonce === null) return { jar, requestToken, error: `PoW unsolved (difficulty ${difficulty})` };
    console.log(`[mapple] PoW solved (difficulty ${difficulty}) in ${Date.now() - t0}ms`);
    if (left() < 1500) return { jar, requestToken, error: 'deadline (post-PoW)' };
    result = await initPlayback({ ...payload, pow: { challengeId: initData.pow.challengeId, nonce } });
    if (!result.ok) return { jar, requestToken, error: `playback-init(powi) ${result.status}` };
    try { initData = JSON.parse(result.data); } catch { initData = null; }
  }
  const playbackToken = initData && (initData.token || (initData.success && initData.token));
  if (!playbackToken) return { jar, requestToken, error: 'playback-init: no token' };
  return { jar, requestToken, playbackToken };
}

// ─── Per-server resolve ──────────────────────────────────────────────────────
async function fetchServerStreams(server, tmdbId, mediaType, tvSlug, refererPath, session, preloaded) {
  const { jar, requestToken, playbackToken } = session;
  const fetcher = preloaded?.fetcher;
  const ctx = preloaded?.ctx;

  const encRes = await mreq(`${activeBaseUrl()}/api/encrypt`, {
    method: 'POST',
    headers: apiHeaders(refererPath, true, jar.serialize()),
    body: JSON.stringify({
      data: { mediaId: Number(tmdbId), mediaType, tv_slug: tvSlug, source: server.source },
      endpoint: 'stream-encrypted',
      requestToken,
    }),
    fetcher, ctx, jar, tag: `encrypt:${server.name}`,
  });
  if (!encRes.ok) {
    console.log(`[mapple] ${server.name} encrypt ${encRes.status}${encRes.challenge ? ' (challenge)' : ''}`);
    return null;
  }
  let encrypted = null;
  try { encrypted = JSON.parse(encRes.data); } catch { /* below */ }
  if (!encrypted || !encrypted.url) {
    console.log(`[mapple] ${server.name} encrypt: no url (${String(encRes.data).slice(0, 120)})`);
    return null;
  }
  // run-5 security-audit hardening (from the adjudicated mapple-endpoint-concat
  // candidate): parse-then-assert instead of string concatenation — a hostile
  // upstream `url` value ('@attacker.test/x') previously re-hosted the
  // credential-bearing request (session jar + tokens) to any public origin.
  // The endpoint contract is a path on BASE_URL; anything else drops the server
  // honestly (the stream_url rung below keeps its own egress policy).
  let endpoint;
  try {
    endpoint = new URL(encrypted.url, activeBaseUrl());
  } catch { console.log(`[mapple] ${server.name}: unparseable encrypt url`); return null; }
  if (endpoint.hostname !== new URL(activeBaseUrl()).hostname) {
    console.log(`[mapple] ${server.name}: encrypt url left the site origin (${endpoint.hostname}) — dropped`);
    return null;
  }
  // searchParams.set percent-encodes once — pass the RAW token values (the old
  // template pre-encoded with encodeURIComponent; double-encoding would alter them).
  endpoint.searchParams.set('requestToken', requestToken);
  endpoint.searchParams.set('token', playbackToken);
  const streamEndpoint = endpoint.href;
  const streamRes = await mreq(streamEndpoint, {
    headers: apiHeaders(refererPath, false, jar.serialize()),
    fetcher, ctx, jar, tag: `stream:${server.name}`,
  });
  if (!streamRes.ok) {
    console.log(`[mapple] ${server.name} stream-resolve ${streamRes.status}`);
    return null;
  }
  let streamData = null;
  try { streamData = JSON.parse(streamRes.data); } catch { /* below */ }
  const streamUrl = streamData && streamData.success && streamData.data && streamData.data.stream_url;
  if (!streamUrl || String(streamUrl).includes('playback-unavailable')) {
    console.log(`[mapple] ${server.name}: no playable stream_url`);
    return null;
  }
  return streamUrl;
}

// Validate a master from our egress: #EXTM3U, no placeholder tree, and when
// variants exist fetch the first one and check it has real segments.
async function validateMaster(streamUrl, session, preloaded, { withDeadline }) {
  const master = await withDeadline(mreq(streamUrl, {
    headers: { ...playbackHeaders(), 'User-Agent': DSKTP_UA },
    fetcher: preloaded?.fetcher, ctx: preloaded?.ctx, jar: session.jar, timeoutMs: MASTER_TIMEOUT_MS, tag: 'master',
  }));
  if (!master || !master.ok) return { error: `master ${master ? master.status : 'no-response'}` };
  const body = master.data;
  if (!body.startsWith('#EXTM3U')) return { error: 'master not #EXTM3U' };
  if (treeHasPlaceholderSegments(body, streamUrl)) return { error: 'placeholder tree (splash-ad class)' };
  const parsed = parseMaster(body, streamUrl);
  if (parsed.flat) {
    // media playlist — first segment must be real (not the splash class)
    const firstSeg = body.split('\n').map((s) => s.trim()).find((l) => l && !l.startsWith('#'));
    if (!firstSeg) return { error: 'flat playlist with no segments' };
    const segAbs = resolvePlaylistUrl(firstSeg, streamUrl);
    if (isPlaceholderSegmentUrl(segAbs)) return { error: 'placeholder segment' };
    return { parsed, flat: true, body };
  }
  if (!parsed.variants.length) return { error: 'master with no variants and no segments' };
  // first-variant sanity: real segment lines + placeholder scan
  const v0 = parsed.variants[0];
  const vBody = await withDeadline(mreq(v0.url, {
    headers: { ...playbackHeaders(), 'User-Agent': DSKTP_UA },
    fetcher: preloaded?.fetcher, ctx: preloaded?.ctx, jar: session.jar, timeoutMs: MASTER_TIMEOUT_MS, tag: 'variant',
  }));
  if (vBody && vBody.ok) {
    if (!vBody.data.startsWith('#EXTM3U')) return { error: 'variant not #EXTM3U' };
    if (treeHasPlaceholderSegments(vBody.data, v0.url)) return { error: 'placeholder variant tree' };
    if (!vBody.data.split('\n').some((l) => { const t = l.trim(); return t && !t.startsWith('#'); })) {
      return { error: 'variant has no segments' };
    }
  } else {
    console.log(`[mapple] first-variant probe failed (${vBody ? vBody.status : 'no-response'}) — shipping master-parse-validated cards only`);
  }
  return { parsed };
}

function wrapSubUrl(u, selfOrigin) {
  if (!u || !selfOrigin) return u;
  return `${selfOrigin}/proxy?url=${encodeURIComponent(u)}` +
    `&origin=${encodeURIComponent(activeBaseUrl())}` +
    `&referer=${encodeURIComponent(activeBaseUrl() + '/')}`;
}

// ─── Main ────────────────────────────────────────────────────────────────────
// getStreams(tmdbId, mediaType, season, episode, preloaded)
// preloaded: { title, year, imdbId, hostUrl, fetcher, ctx }
// Returns nuvio stream objects for buildStreamResults.
async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  const t0 = Date.now();
  try {
    if (!/^\d+$/.test(String(tmdbId))) return [];
    const type = mediaType === 'tv' ? 'tv' : 'movie';
    if (type === 'tv' && (season == null || episode == null)) return [];

    const tvSlug = type === 'tv' ? `${Number(season)}-${Number(episode)}` : '';
    const refererPath = type === 'tv'
      ? `/tv/${tmdbId}/${Number(season)}/${Number(episode)}`
      : `/movie/${tmdbId}`;

    const DEADLINE_MS = Math.max(4000, parseInt(process.env.MAPPLE_DEADLINE_MS, 10) || 10500);
    const remainingMs = () => DEADLINE_MS - (Date.now() - t0);
    const withDeadline = (p) => Promise.race([
      Promise.resolve(p).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), Math.max(250, remainingMs()))),
    ]);

    const session = await createSession(tmdbId, type, tvSlug, refererPath, {
      fetcher: preloaded?.fetcher, ctx: preloaded?.ctx, deadlineMs: DEADLINE_MS,
    });
    if (session.error && !session.requestToken) {
      console.log(`[mapple] ${tmdbId} ${type} session failed: ${session.error} +${Date.now() - t0}ms`);
      return [];
    }
    if (!session.playbackToken) {
      console.log(`[mapple] ${tmdbId} ${type} no playbackToken: ${session.error} +${Date.now() - t0}ms`);
      return [];
    }

    const selfOrigin = String(preloaded?.hostUrl || '').replace(/\/+$/, '');
    const seenCards = new Set();
    const streams = [];

    const serverResults = await Promise.allSettled(SERVERS.map((server) =>
      (async () => {
        const streamUrl = await withDeadline(fetchServerStreams(server, tmdbId, type, tvSlug, refererPath, session, preloaded));
        if (!streamUrl) return [];
        const v = await withDeadline(validateMaster(streamUrl, session, preloaded, { withDeadline }));
        if (!v || v.error) {
          console.log(`[mapple] ${server.name} validation failed: ${v ? v.error : 'deadline'} — dropping (no unvalidated cards)`);
          return [];
        }
        const parsed = v.parsed;
        // in-source subtitle tracks — proxy-wrapped (players cannot send the
        // Referer/Origin the CDN wants; AniKage precedent)
        const subs = parsed.subTracks
          .filter((s) => s.url && !isPlaceholderSegmentUrl(s.url))
          .map((s) => ({ id: s.id, url: wrapSubUrl(s.url, selfOrigin), lang: s.lang, label: s.label }))
          .slice(0, 12);
        const audioNote = parsed.audioLangs.length >= 2
          ? ` (Audio: ${parsed.audioLangs.slice(0, 4).join(' + ')})`
          : '';
        const cards = [];

        const pushCard = (url, quality, titleSuffix, audioTracks) => {
          if (!url || seenCards.has(url)) return;
          seenCards.add(url);
          cards.push({
            url,
            quality,
            title: `Mapple • ${server.name} • ${titleSuffix}`,
            name: 'Mapple',
            headers: playbackHeaders(),
            ...(subs.length ? { subtitles: subs } : {}),
            ...(audioTracks && audioTracks.length ? { audioTracks } : {}),
          });
        };

        if (parsed.hasAudioGroups) {
          // demuxed dubs — ship the MASTER (mpv resolves groups natively; a
          // bare variant would be silent video)
          const topQ = parsed.variants[0]?.quality || 'Auto';
          pushCard(streamUrl, topQ, `${topQ} Multi-Audio${audioNote}`, parsed.audioLangs);
          // plus a top-quality variant pair for the quality-first UX — SAFE
          // only when variants are self-contained; with groups they are not,
          // so the master is the only card for this server.
        } else if (parsed.flat) {
          pushCard(streamUrl, 'Auto', 'Auto', null);
        } else {
          for (const variant of parsed.variants.slice(0, 4)) {
            pushCard(variant.url, variant.quality, `${variant.quality} HLS`, null);
          }
        }
        return cards;
      })().catch((e) => {
        console.log(`[mapple] ${server.name} chain error: ${e?.message || e}`);
        return [];
      }),
    ));

    for (const r of serverResults) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) streams.push(...r.value);
    }
    console.log(`[mapple] ${tmdbId} ${type}${type === 'tv' ? ` S${season}E${episode}` : ''} → ${streams.length} card(s) +${Date.now() - t0}ms`);
    return streams;
  } catch (e) {
    console.log(`[mapple] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  // exported for unit tests
  solveProofOfWork, hasLeadingZeroBits, parseMaster, resolvePlaylistUrl,
  resolutionLabel, qualityRank, isPlaceholderSegmentUrl, treeHasPlaceholderSegments,
  wrapSubUrl, BASE_URL, SERVERS, PLAYBACK_HEADERS,
};
