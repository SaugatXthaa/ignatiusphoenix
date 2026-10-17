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

const BASE_URL = 'https://mapple.fun';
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

// ─── SHA-256 proof-of-work (ported verbatim from the site bundle) ────────────
const SHA256_K = new Int32Array([
  1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221,
  3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580,
  3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986,
  2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895,
  666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037,
  2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344,
  430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779,
  1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298,
]);
const SHA256_IS = new Int32Array([
  1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225,
]);

function sha256Compress(state, schedule, data, offset) {
  let i, pos, a, b, c, d, e, f, g, h, temp1, sum0, sum1, choice, majority, w15, w2;
  for (i = 0; i < 16; i++) {
    pos = offset + i * 4;
    schedule[i] = (data[pos] << 24) | (data[pos + 1] << 16) | (data[pos + 2] << 8) | data[pos + 3];
  }
  for (i = 16; i < 64; i++) {
    w15 = schedule[i - 15];
    w2 = schedule[i - 2];
    schedule[i] = (schedule[i - 16] + (((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)) +
      schedule[i - 7] + (((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10))) | 0;
  }
  a = state[0]; b = state[1]; c = state[2]; d = state[3];
  e = state[4]; f = state[5]; g = state[6]; h = state[7];
  for (i = 0; i < 64; i += 8) {
    sum1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)));
    choice = (e & f) ^ (~e & g);
    temp1 = (h + sum1 + choice + SHA256_K[i] + schedule[i]) | 0;
    sum0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)));
    majority = (a & b) ^ (a & c) ^ (b & c);
    d = (d + temp1) | 0;
    h = (temp1 + sum0 + majority) | 0;

    sum1 = (((d >>> 6) | (d << 26)) ^ ((d >>> 11) | (d << 21)) ^ ((d >>> 25) | (d << 7)));
    choice = (d & e) ^ (~d & f);
    temp1 = (g + sum1 + choice + SHA256_K[i + 1] + schedule[i + 1]) | 0;
    sum0 = (((h >>> 2) | (h << 30)) ^ ((h >>> 13) | (h << 19)) ^ ((h >>> 22) | (h << 10)));
    majority = (h & a) ^ (h & b) ^ (a & b);
    c = (c + temp1) | 0;
    g = (temp1 + sum0 + majority) | 0;

    sum1 = (((c >>> 6) | (c << 26)) ^ ((c >>> 11) | (c << 21)) ^ ((c >>> 25) | (c << 7)));
    choice = (c & d) ^ (~c & e);
    temp1 = (f + sum1 + choice + SHA256_K[i + 2] + schedule[i + 2]) | 0;
    sum0 = (((g >>> 2) | (g << 30)) ^ ((g >>> 13) | (g << 19)) ^ ((g >>> 22) | (g << 10)));
    majority = (g & h) ^ (g & a) ^ (h & a);
    b = (b + temp1) | 0;
    f = (temp1 + sum0 + majority) | 0;

    sum1 = (((b >>> 6) | (b << 26)) ^ ((b >>> 11) | (b << 21)) ^ ((b >>> 25) | (b << 7)));
    choice = (b & c) ^ (~b & d);
    temp1 = (e + sum1 + choice + SHA256_K[i + 3] + schedule[i + 3]) | 0;
    sum0 = (((f >>> 2) | (f << 30)) ^ ((f >>> 13) | (f << 19)) ^ ((f >>> 22) | (f << 10)));
    majority = (f & g) ^ (f & h) ^ (g & h);
    a = (a + temp1) | 0;
    e = (temp1 + sum0 + majority) | 0;

    sum1 = (((a >>> 6) | (a << 26)) ^ ((a >>> 11) | (a << 21)) ^ ((a >>> 25) | (a << 7)));
    choice = (a & b) ^ (~a & c);
    temp1 = (d + sum1 + choice + SHA256_K[i + 4] + schedule[i + 4]) | 0;
    sum0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)));
    majority = (a & b) ^ (a & c) ^ (b & c);
    d = (d + temp1) | 0;
    h = (temp1 + sum0 + majority) | 0;

    sum1 = (((h >>> 6) | (h << 26)) ^ ((h >>> 11) | (h << 21)) ^ ((h >>> 25) | (h << 7)));
    choice = (h & a) ^ (~h & b);
    temp1 = (c + sum1 + choice + SHA256_K[i + 5] + schedule[i + 5]) | 0;
    sum0 = (((b >>> 2) | (b << 30)) ^ ((b >>> 13) | (b << 19)) ^ ((b >>> 22) | (b << 10)));
    majority = (b & c) ^ (b & d) ^ (c & d);
    e = (e + temp1) | 0;
    a = (temp1 + sum0 + majority) | 0;

    sum1 = (((g >>> 6) | (g << 26)) ^ ((g >>> 11) | (g << 21)) ^ ((g >>> 25) | (g << 7)));
    choice = (g & h) ^ (~g & a);
    temp1 = (b + sum1 + choice + SHA256_K[i + 6] + schedule[i + 6]) | 0;
    sum0 = (((c >>> 2) | (c << 30)) ^ ((c >>> 13) | (c << 19)) ^ ((c >>> 22) | (c << 10)));
    majority = (c & d) ^ (c & e) ^ (d & e);
    f = (f + temp1) | 0;
    b = (temp1 + sum0 + majority) | 0;

    sum1 = (((f >>> 6) | (f << 26)) ^ ((f >>> 11) | (f << 21)) ^ ((f >>> 25) | (f << 7)));
    choice = (f & g) ^ (~f & h);
    temp1 = (a + sum1 + choice + SHA256_K[i + 7] + schedule[i + 7]) | 0;
    sum0 = (((b >>> 2) | (b << 30)) ^ ((b >>> 13) | (b << 19)) ^ ((b >>> 22) | (b << 10)));
    majority = (a & b) ^ (a & c) ^ (b & c);
    e = (e + temp1) | 0;
    a = (temp1 + sum0 + majority) | 0;
  }
  state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

function hasLeadingZeroBits(state, requiredBits) {
  let remaining = requiredBits;
  for (let i = 0; i < 8; i++) {
    if (remaining <= 0) return true;
    if (state[i] === 0) { remaining -= 32; continue; }
    return Math.clz32(state[i]) >= remaining;
  }
  return true;
}

// Deadline-bounded variant of the site's solver — checks the clock every 8192
// nonces so a pathological difficulty can never eat the whole client budget.
function solveProofOfWork(challenge, difficulty, deadlineMs) {
  const prefix = new TextEncoder().encode(String(challenge));
  const prefixLength = prefix.length;
  const state = new Int32Array(8);
  const midState = new Int32Array(8);
  const schedule = new Int32Array(64);
  const firstDynamicBlock = Math.floor(prefixLength / 64);
  const t0 = Date.now();

  for (let digits = 1; digits <= 8; digits++) {
    const rangeStart = digits === 1 ? 0 : Math.pow(10, digits - 1);
    const rangeEnd = Math.min(Math.pow(10, digits), 20000000);
    const messageLength = prefixLength + digits;
    const paddedLength = Math.ceil((messageLength + 9) / 64) * 64;
    const buffer = new Uint8Array(paddedLength);
    buffer.set(prefix, 0);
    buffer[messageLength] = 128;
    const bitLength = messageLength * 8;
    buffer[paddedLength - 4] = (bitLength >>> 24) & 255;
    buffer[paddedLength - 3] = (bitLength >>> 16) & 255;
    buffer[paddedLength - 2] = (bitLength >>> 8) & 255;
    buffer[paddedLength - 1] = bitLength & 255;

    midState.set(SHA256_IS);
    for (let block = 0; block < firstDynamicBlock; block++) {
      sha256Compress(midState, schedule, buffer, block * 64);
    }

    for (let nonce = rangeStart; nonce < rangeEnd; nonce++) {
      if ((nonce & 8191) === 0 && deadlineMs && Date.now() - t0 > deadlineMs) return null;
      let remainder = nonce;
      for (let pos = messageLength - 1; pos >= prefixLength; pos--) {
        buffer[pos] = 48 + (remainder % 10);
        remainder = (remainder / 10) | 0;
      }
      state.set(midState);
      for (let offset = firstDynamicBlock * 64; offset < paddedLength; offset += 64) {
        sha256Compress(state, schedule, buffer, offset);
      }
      if (hasLeadingZeroBits(state, difficulty)) return String(nonce);
    }
  }
  return null;
}

// ─── Cookie jar (ported from the site bundle) ────────────────────────────────
function createCookieJar() {
  const cookies = {};
  return {
    absorb(setCookies) {
      const list = Array.isArray(setCookies) ? setCookies : (setCookies ? [setCookies] : []);
      for (const raw of list) {
        const pair = String(raw).split(';')[0].split('=');
        if (pair.length >= 2) cookies[pair[0].trim()] = pair.slice(1).join('=').trim();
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
  const headers = {
    'User-Agent': MBILE_UA,
    'Accept': '*/*',
    'Origin': BASE_URL,
    'Referer': `${BASE_URL}${refererPath}`,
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

async function mreq(url, { method = 'GET', headers = {}, body = null, timeoutMs = API_TIMEOUT_MS, fetcher, ctx, jar, tag = '' } = {}) {
  const t0 = Date.now();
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
    });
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
  const jar = createCookieJar();
  const t0 = Date.now();
  const left = () => deadlineMs - (Date.now() - t0);

  // 1. home — seeds cookies (incl. any CF clearance the edge wants to set)
  const home = await mreq(`${BASE_URL}/`, {
    headers: { 'User-Agent': MBILE_UA, Accept: 'text/html' }, fetcher, ctx, jar, timeoutMs: 9000, tag: 'home',
  });
  if (!home.ok && home.status !== 403) {
    console.log(`[mapple] home ${home.status} — session aborted`);
    return { jar, error: `home ${home.status}` };
  }
  if (home.challenge || (home.status === 403 && isChallengeBody(home.data))) {
    return { jar, error: 'cloudflare-challenge' };
  }

  // 2. request-token
  if (left() < 1500) return { jar, error: 'deadline' };
  const tokenRes = await mreq(`${BASE_URL}/api/request-token`, {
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
  const initPlayback = async (body) => mreq(`${BASE_URL}/api/playback-init`, {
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

  const encRes = await mreq(`${BASE_URL}/api/encrypt`, {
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
  const streamEndpoint = `${BASE_URL}${encrypted.url}&requestToken=${encodeURIComponent(requestToken)}&token=${encodeURIComponent(playbackToken)}`;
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
    headers: { ...PLAYBACK_HEADERS, 'User-Agent': DSKTP_UA },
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
    headers: { ...PLAYBACK_HEADERS, 'User-Agent': DSKTP_UA },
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
    `&origin=${encodeURIComponent(BASE_URL)}` +
    `&referer=${encodeURIComponent(BASE_URL + '/')}`;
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
            headers: PLAYBACK_HEADERS,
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
  solveProofOfWork, sha256Compress, hasLeadingZeroBits, parseMaster, resolvePlaylistUrl,
  resolutionLabel, qualityRank, isPlaceholderSegmentUrl, treeHasPlaceholderSegments,
  wrapSubUrl, BASE_URL, SERVERS, PLAYBACK_HEADERS,
};
