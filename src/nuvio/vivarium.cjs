// src/nuvio/vivarium.cjs — vivarium.st signed multi-provider aggregator (Task 614).
//
// MEASURED before a line moved (scripts/vivarium_probe2-6.js, sandbox live):
//   - discovery rides GET /api/es?<query> as an SSE event stream guarded by an
//     HMAC-SHA256 signature (x-ts/x-cv/x-nonce/x-sig headers; nonces from
//     GET /api/n). The signer below is ported BYTE-EXACT from the owner-supplied
//     scraper (upload vivarium.js) — the RC256 table, HMAC key, sign message
//     shape ('METHOD\npath\nts[\nnonce]\n<secret>') and the 'x-cv' constant are
//     the site's own; unit vectors pin the digest against the upload's own
//     signRequest output.
//   - 'source' events arrive 0.3-0.9s after connect; the stream can stay open
//     up to ~24s for straggler providers. We read INCREMENTALLY with a deadline
//     (VIVARIUM_ES_WAIT_MS, default 12s) and use every candidate already
//     parsed — the first wave always carries the deliverers (16 candidates in
//     <1s measured on Iron Man/Zootopia/NYSM3).
//   - one extra leg '&dubs=1&al=hi' returns the title's WHOLE dub roster
//     (measured: the hi leg carried hi/ta/de/es/fr/pt lanes + the en 'Dub'
//     provider lanes) in 0.8-1.7s — one leg, not per-language legs.
//   - playback: GET /api/c?t=<token> is an HLS master manifest that REQUIRES
//     'Referer: https://vivarium.st/' (404 without it — measured three ways);
//     the child hosts (*.itsmeowenthankyouforyourservice.online rotating) and
//     their fMP4 segments answer HEADERLESS (200, 0x00-00-13-f4 box starts).
//     Cards therefore ride the NuvioExtractor referer+hls law: /proxy
//     whole-tree with referer injection — the same measured shape as the
//     Task-452 vidly rousav family.
//   - subtitles: 'source.subs' sidecars are clean WebVTT on the child hosts,
//     headerless-fetchable (200 text/vtt measured), absolute URLs — shipped
//     verbatim on meta.subtitles (mergeCardSubs asserts public http(s)).
//   - quality labels: '4K'/'2160p' (Hemera HDR-HEVC + Hermes ladder) → height
//     2160; 'Auto' lanes carry no height — the Task-137 meta probe reads the
//     master's BANDWIDTH/RESOLUTION through /proxy and fills height+bitrate
//     for the card (measured master: BANDWIDTH=16207479 RESOLUTION=3840x2160
//     CODECS=avc1.640033 VIDEO-RANGE=SDR).
//
// BOUNDS (the Task-394 doctrine): every fetch carries an AbortSignal timeout;
// the SSE buffer is capped; candidates cap; no unbounded text().

'use strict';

// Task-394 egress doctrine: BOTH dials (the unsigned /api/n and the signed
// /api/es SSE) ride the guarded probe primitives — ONE entry-assert above the
// socket and a final-hop re-check after the response (the redirect-chain law),
// bounded bodies everywhere (the SSE reader caps its buffer). The playback
// /api/c leg is the PLAYER's fetch through /proxy (its own guard chain); the
// adapter itself never dials it.
const { assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');

const BASE_URL = 'https://vivarium.st';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const PLAY_REFERER = BASE_URL + '/';

const PROVIDERS = [
  { key: 'hades', label: 'Hades' },
  { key: 'hemera', label: 'Hemera' },
  { key: 'hyperion', label: 'Hyperion' },
  { key: 'nyx', label: 'Nyx' },
  { key: 'orion', label: 'Orion' },
  { key: 'poseidon', label: 'Poseidon' },
  { key: 'tethys', label: 'Tethys' },
  { key: 'theia', label: 'Theia' },
  { key: 'tyche', label: 'Tyche' },
];

// PROVIDER FILTER: none. Measured live 2026-11-23: the server's roster has
// GROWN past the uploaded scraper's stale 9-item table (Hermes, Eos, Iris,
// Leto, Phoebe, Gaia all observed delivering) — filtering by the stale table
// would drop real lanes. The addon's own source_<id> checkbox is the on/off
// switch; no SCRAPER_SETTINGS channel exists for any source (registry law).

// The dub seed languages: ONE '&dubs=1&al=<seed>' leg returns the title's
// whole dub roster regardless of the seed (measured on Frieren: the hi leg
// carried hi/ta/de/es/fr/pt; the ja leg carried the same roster) — the seed
// only orders the server's first search. 'hi' is the uploaded scraper's own
// default.
const DUB_SEED_LANG = 'hi';
// Task 616 (owner: "want the dub-languages roster (hi/ta/de/es/fr/pt)
// expanded", measured 4 seeds on Frieren S1E1 — hi/de/ja/es): the ROSTER is
// title-owned (byte-identical across seeds) but the seed changes which
// PROVIDERS deliver — the hi leg pulled Gaia's lanes that the de/ja/es legs
// missed. A second parallel dub leg with a different seed therefore widens
// provider coverage (more candidates, same dedupe law) without any language
// hardcoding: whatever roster the title carries ships, and LANG_NAMES below
// labels every code the roster can name.
const DUB_SEED_LANG_2 = 'de';
// Task 616 ROSTER COMPLETION: the site's own language set (the owner-supplied
// scraper's LANGUAGES table minus 'en') — after the seed legs, every roster
// language still missing from the merged candidates gets ONE dedicated
// '&dubs=1&al=<lang>' leg (bounded below, parallel). Upstream-derived data,
// not a UI option; the source checkbox stays the on/off switch (registry law).
const DUB_ROSTER = ['hi', 'ta', 'de', 'es', 'fr', 'pt', 'ja', 'ko', 'zh', 'ar', 'bn', 'te', 'kn', 'tr', 'ru', 'pl', 'nl', 'it'];
const DUB_MAX_EXTRA_LEGS = Math.max(0, envInt(process.env.VIVARIUM_DUB_EXTRA_LEGS, 5));
const DUB_COMPLETION_WAIT_MS = Math.max(1500, envInt(process.env.VIVARIUM_DUB_COMPLETION_WAIT_MS, 2500));

const LANG_NAMES = {
  en: 'English', hi: 'Hindi', bn: 'Bengali', ta: 'Tamil', te: 'Telugu',
  kn: 'Kannada', fr: 'French', de: 'German', es: 'Spanish', ja: 'Japanese',
  ko: 'Korean', zh: 'Chinese', ar: 'Arabic', pt: 'Portuguese', ru: 'Russian',
  it: 'Italian', tr: 'Turkish', pl: 'Polish', nl: 'Dutch', sv: 'Swedish',
  fi: 'Finnish', da: 'Danish', nb: 'Norwegian', cs: 'Czech', sk: 'Slovak',
  hu: 'Hungarian', ro: 'Romanian', bg: 'Bulgarian', hr: 'Croatian',
  el: 'Greek', he: 'Hebrew', id: 'Indonesian', ms: 'Malay', th: 'Thai',
  vi: 'Vietnamese', uk: 'Ukrainian',
};
function langName(code) { return LANG_NAMES[code] || String(code || '').toUpperCase(); }

function envInt(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}
const ES_WAIT_MS = envInt(process.env.VIVARIUM_ES_WAIT_MS, 12000);
const DUB_WAIT_MS = envInt(process.env.VIVARIUM_DUB_WAIT_MS, 6000);
const DUB_WAIT_MS_2 = envInt(process.env.VIVARIUM_DUB_WAIT_MS_2, DUB_WAIT_MS);
const FETCH_TIMEOUT_MS = envInt(process.env.VIVARIUM_FETCH_TIMEOUT_MS, 10000);
const MAX_SSE_BYTES = envInt(process.env.VIVARIUM_MAX_SSE_BYTES, 1_500_000);
const MAX_CANDIDATES = 120;

// ── signing (byte-exact port of the upload) ────────────────────────────────
const RC256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function encodeUtf8(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let codePoint = text.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint < 0xdc00 && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low < 0xe000) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (codePoint < 0x80) bytes.push(codePoint);
    else if (codePoint < 0x800) bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 63));
    else if (codePoint < 0x10000) bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 63), 0x80 | (codePoint & 63));
    else bytes.push(0xf0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 63), 0x80 | ((codePoint >> 6) & 63), 0x80 | (codePoint & 63));
  }
  return bytes;
}

function sha256Digest(input) {
  const state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const byteLength = input.length;
  const bitLengthHigh = Math.floor(byteLength / 0x20000000);
  const bitLengthLow = (byteLength << 3) >>> 0;
  const padded = input.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  padded.push(
    (bitLengthHigh >>> 24) & 255, (bitLengthHigh >>> 16) & 255, (bitLengthHigh >>> 8) & 255, bitLengthHigh & 255,
    (bitLengthLow >>> 24) & 255, (bitLengthLow >>> 16) & 255, (bitLengthLow >>> 8) & 255, bitLengthLow & 255
  );

  const schedule = new Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    let round;
    for (round = 0; round < 16; round++) {
      const base = offset + round * 4;
      schedule[round] = ((padded[base] << 24) | (padded[base + 1] << 16) | (padded[base + 2] << 8) | padded[base + 3]) | 0;
    }
    for (round = 16; round < 64; round++) {
      const early = schedule[round - 15];
      const late = schedule[round - 2];
      const sigma0 = ((early >>> 7) | (early << 25)) ^ ((early >>> 18) | (early << 14)) ^ (early >>> 3);
      const sigma1 = ((late >>> 17) | (late << 15)) ^ ((late >>> 19) | (late << 13)) ^ (late >>> 10);
      schedule[round] = (schedule[round - 16] + sigma0 + schedule[round - 7] + sigma1) | 0;
    }

    let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
    for (round = 0; round < 64; round++) {
      const bigSigma1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const choice = (e & f) ^ (~e & g);
      const temp1 = (h + bigSigma1 + choice + RC256[round] + schedule[round]) | 0;
      const bigSigma0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (bigSigma0 + majority) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
    state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0; state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
  }

  const digest = [];
  for (let i = 0; i < 8; i++) {
    digest.push((state[i] >>> 24) & 255, (state[i] >>> 16) & 255, (state[i] >>> 8) & 255, state[i] & 255);
  }
  return digest;
}

const HMAC_KEY_BYTES = encodeUtf8('6af5200a03de9a234734d3ef385c84490dc4164881e408450b6c35973803bded');
const HMAC_INNER_PAD = [];
const HMAC_OUTER_PAD = [];
for (let i = 0; i < 64; i++) {
  const keyByte = i < HMAC_KEY_BYTES.length ? HMAC_KEY_BYTES[i] : 0;
  HMAC_INNER_PAD.push(keyByte ^ 0x36);
  HMAC_OUTER_PAD.push(keyByte ^ 0x5c);
}

function hmacSha256Hex(messageBytes) {
  const mac = sha256Digest(HMAC_OUTER_PAD.concat(sha256Digest(HMAC_INNER_PAD.concat(messageBytes))));
  let hex = '';
  for (let i = 0; i < mac.length; i++) hex += (mac[i] < 16 ? '0' : '') + mac[i].toString(16);
  return hex;
}

function signRequest(method, pathAndQuery, timestamp, nonce) {
  // Task 616 (measured live 2026-11-23 ~19:00Z): the site REDEPLOYED and the
  // per-build message-tail constant ROTATED (51e87f5e… → c4fb171a…). With the
  // stale tail EVERY validly-signed fresh-nonce /api/es call was rejected with
  // `event: done {"ok":false}` (32 B) from both the Render and sandbox egresses
  // while /api/n still served 6 fresh compound nonces and the homepage 200'd.
  // Message SHAPE unchanged (upload parity, browser-captured x-sig reproduced):
  //   HMAC-SHA256(key = 6af5200a… UTF-8 bytes, msg = 'GET\n<path>\n<ts>\n<nonce>\n<TAIL>')
  // The KEY constant never rotated. Extraction method (repeatable, no browser
  // needed beyond measurement): boot the site in a webdriver-patched Playwright
  // page, trigger the app's own signed /api/es via a hero-card Play click,
  // capture (path, x-ts, x-nonce, x-sig) from the request, CDP heap-snapshot
  // the page, test every 64-hex string as the tail against the captured sig
  // (scripts/viv_heap_hunt.mjs). Verified from Node: cv 54d46c90b2dd + tail
  // c4fb171a… + fresh nonce → 200 text/event-stream 70 KB with event: meta /
  // expect / source for Obsession 1339713 (scripts/viv_fix_verify.mjs). Both
  // constants are build-pinned and may rotate on future redeploys — the same
  // procedure re-extracts them; the adapter fail-opens honest zero meanwhile.
  // Task 622 (measured live 2026-11-25): BOTH constants rotated again — the
  // same heap-hunt extraction against a fresh browser-captured /api/es tuple
  // (scripts/task622_viv_capheaders.mjs + scripts/viv_heap_hunt.mjs) gave tail
  // c4fb171a… → 0ed44bf3…; the captured x-cv 1a31ad417602 rides the headers
  // below. Verified from Node BEFORE the edit: NEW tail + NEW cv + fresh nonce
  // → 200 text/event-stream 77 KB, 8 source events for Iron Man 1726
  // (scripts/task622_viv_verify.cjs); the stale pair answered done {"ok":false}.
  // Task 664 (measured live 2026-12-07): BOTH constants rotated again on the
  // site's redeploy (new obfuscated loader + /api/n now 403s without Referer —
  // the engine's defaultHeaders already ride Referer so the nonce supply stayed
  // alive). Extraction: scripts/viv664_hunt.mjs (browser-captured 18 signed
  // tuples + CDP heap snapshot → offline HMAC brute) → tail 0ed44bf3… →
  // 68cdc7a7…, captured x-cv b0a1e07be374. Signature SHAPE UNCHANGED (nonce leg
  // when present — offline-verified against the live /api/es tuple). Verified
  // from Node BEFORE the edit: new pair + fresh nonce → 200 SSE with meta/miss
  // AND event: source payloads for Inception 27205 + Frieren 209867 S1E1 in the
  // OLD plaintext shape ({provider,streams:[{url:'/api/c?t=…'}]}).
  const message = method.toUpperCase() + '\n' + pathAndQuery + '\n' + timestamp + (nonce ? '\n' + nonce : '') + '\n' + '68cdc7a7120f1dedb91cbfd78403352ffa28c79b31c391d5df685861d69f84b5';
  return hmacSha256Hex(encodeUtf8(message));
}

function defaultHeaders() {
  return { 'User-Agent': USER_AGENT, 'Referer': PLAY_REFERER, 'Accept': '*/*' };
}

let serverClockOffsetMs = 0;
function syncServerClock(response) {
  try {
    const dateHeader = response && response.headers && response.headers.get('date');
    if (dateHeader) {
      const serverTime = Date.parse(dateHeader);
      if (!isNaN(serverTime)) serverClockOffsetMs = serverTime - Date.now();
    }
  } catch { /* fail-open */ }
}

async function getUnsigned(path, timeoutMs) {
  assertPublicProbeEntry(BASE_URL + path); // policy before any socket
  const response = await fetch(BASE_URL + path, {
    headers: defaultHeaders(),
    signal: AbortSignal.timeout(timeoutMs || FETCH_TIMEOUT_MS),
  });
  assertPublicFinalHopUrl(response && response.url); // redirect-chain law
  syncServerClock(response);
  return response;
}

function getSigned(path, nonce, timeoutMs) {
  assertPublicProbeEntry(BASE_URL + path); // policy before any socket
  const timestamp = String(Math.floor((Date.now() + serverClockOffsetMs) / 1000));
  const headers = defaultHeaders();
  headers['x-ts'] = timestamp;
  headers['x-cv'] = HEADERS_XCV; // Task 622: rotated client-version constant (was 54d46c90b2dd, Task 616) — captured from the live app's own signed /api/es request in a webdriver-patched Playwright page
  if (nonce) headers['x-nonce'] = nonce;
  headers['x-sig'] = signRequest('GET', path, timestamp, nonce || '');
  return fetch(BASE_URL + path, {
    headers,
    signal: AbortSignal.timeout(timeoutMs || FETCH_TIMEOUT_MS),
  });
}

// ── nonces: SINGLE-USE server-side (measured: a reused nonce's /api/es opens
// 200 then answers 'event: done {"ok":false}' immediately — probe 2026-11-23).
// Every resolve fetches a fresh set and consumes nonces[0] (base leg) and
// nonces[1] (dub leg). No cache.
async function fetchNonces() {
  try {
    const response = await getUnsigned('/api/n');
    if (!response.ok) return [];
    const nonces = await response.json();
    if (Array.isArray(nonces)) return nonces.map(String);
  } catch { /* fail-open: empty array */ }
  return [];
}

// ── SSE parsing (verbatim shapes from the upload) ──────────────────────────
function parseServerSentEvents(text) {
  const events = [];
  const blocks = String(text || '').split(/\r?\n\r?\n/);
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i]) continue;
    const event = { event: 'message', data: '' };
    const lines = blocks[i].split(/\r?\n/);
    for (let j = 0; j < lines.length; j++) {
      const line = lines[j];
      const separatorIndex = line.indexOf(':');
      if (separatorIndex <= 0) continue;
      const field = line.slice(0, separatorIndex);
      const value = line.slice(separatorIndex + 1).replace(/^ /, '');
      if (field === 'event') event.event = value;
      else if (field === 'data') event.data += (event.data ? '\n' : '') + value;
    }
    events.push(event);
  }
  return events;
}

function toAbsoluteUrl(url) {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.indexOf('//') === 0) return 'https:' + url;
  if (url.charAt(0) === '/') return BASE_URL + url;
  return BASE_URL + '/' + url;
}

function extractCandidates(events) {
  const candidates = [];
  for (let i = 0; i < events.length; i++) {
    if (events[i].event !== 'source') continue;
    let payload;
    try { payload = JSON.parse(events[i].data); } catch { continue; }
    const sources = (payload && payload.streams) || [];
    for (let j = 0; j < sources.length; j++) {
      const source = sources[j];
      if (!source || !source.url) continue;

      const inlineSubs = [];
      if (Array.isArray(source.subs)) {
        for (let k = 0; k < source.subs.length; k++) {
          const sub = source.subs[k];
          if (sub && sub.url && sub.lang) {
            inlineSubs.push({
              url: toAbsoluteUrl(String(sub.url)),
              label: String(sub.label || langName(sub.lang)),
              lang: String(sub.lang),
            });
          }
        }
      }

      candidates.push({
        url: toAbsoluteUrl(String(source.url)),
        quality: String(source.quality || 'Auto'),
        provider: String(source.provider || (payload && payload.provider) || '?'),
        rank: +source.rank || 0,
        hevc: !!source.hevc,
        hdr: !!source.hdr,
        pinned: !!source.pin,
        lang: String(source.lang || 'en'),
        dub: !!source.dub,
        inlineSubs,
      });
      if (candidates.length >= MAX_CANDIDATES) return candidates;
    }
  }
  return candidates;
}

// ── the incremental SSE reader: collect candidates as blocks arrive, stop at
// the deadline or stream end, never buffer past MAX_SSE_BYTES ───────────────
// Task 616 observability: the last leg's verdict — the upstream's explicit
// rejection (done {"ok":false}, the rotated-constant class) used to collapse
// to a SILENT [] which made every zero-round undiagnosable (empty /debug
// logs while the site rejected every call). One module-level string; resolve
// paths log it when they land zero.
let _lastLegVerdict = 'none';
async function readSseCandidates(pathAndQuery, nonce, waitMs) {
  const path = pathAndQuery.startsWith('/api/') ? pathAndQuery : '/api/es?' + pathAndQuery;
  let response;
  try {
    response = await getSigned(path, nonce, (waitMs || ES_WAIT_MS) + FETCH_TIMEOUT_MS);
  } catch { return []; }
  if (!response.ok) return [];
  assertPublicFinalHopUrl(response && response.url); // redirect-chain law
  syncServerClock(response);
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (!reader) {
    // Some runtimes only expose text() — bounded fallback.
    try {
      const text = await Promise.race([
        response.text(),
        new Promise((resolve) => setTimeout(() => resolve(''), waitMs || ES_WAIT_MS)),
      ]);
      return extractCandidates(parseServerSentEvents(text));
    } catch { return []; }
  }
  const decoder = new TextDecoder();
  let buf = '';
  const deadline = Date.now() + (waitMs || ES_WAIT_MS);
  // Quiet-period cut: the first 'source' wave always lands 0.3-0.9s (measured
  // on 5 titles); straggler providers can hold the stream open 15-24s without
  // emitting. Waiting the full deadline for those stragglers costs the round
  // 12s for 0-2 extra lanes that would miss the budget anyway — stop after
  // QUIET_MS with no new bytes once at least one block has arrived.
  const quietMs = envInt(process.env.VIVARIUM_ES_QUIET_MS, 3000);
  let lastNewBlockCount = -1;
  let lastProgressAt = Date.now();
  const blockCount = (s) => s.split(/\r?\n\r?\n/).length - 1;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0 || buf.length > MAX_SSE_BYTES) break;
      const blocksNow = blockCount(buf);
      if (blocksNow > lastNewBlockCount) {
        lastNewBlockCount = blocksNow;
        lastProgressAt = Date.now();
      } else if (lastNewBlockCount > 0 && Date.now() - lastProgressAt >= quietMs) {
        break;
      }
      const chunk = await Promise.race([
        reader.read(),
        new Promise((resolve) => setTimeout(() => resolve(null), Math.min(left, quietMs))),
      ]);
      if (!chunk || chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
    }
  } catch { /* use what arrived */ }
  try { await reader.cancel(); } catch { /* already closed */ }
  const events = parseServerSentEvents(buf);
  const doneEv = events.find((e) => e.event === 'done');
  if (doneEv && /"ok"\s*:\s*false/.test(doneEv.data)) _lastLegVerdict = 'ok:false (upstream rejection)';
  else if (events.some((e) => e.event === 'source')) _lastLegVerdict = 'source events';
  else if (buf.length === 0) _lastLegVerdict = 'no bytes (transport dead / timeout)';
  else _lastLegVerdict = 'no source events';
  return extractCandidates(events);
}

// ── quality label → height (the filter + card law) ─────────────────────────
function heightFromQuality(q) {
  const s = String(q || '');
  const m = /(\d{3,4})\s*p/i.exec(s);
  if (m) return parseInt(m[1], 10);
  if (/4k|uhd|2160/i.test(s)) return 2160;
  if (/1440/i.test(s)) return 1440;
  if (/1080/i.test(s)) return 1080;
  if (/720/i.test(s)) return 720;
  if (/480/i.test(s)) return 480;
  if (/360/i.test(s)) return 360;
  return null; // 'Auto' and unknown labels — the meta probe fills the real height
}

// ── main resolve: base leg + TWO dub seeds in parallel, dedupe by URL ──────
async function resolveCandidates(tmdbId, mediaType, season, episode) {
  const isTv = mediaType === 'tv';
  if (!/^\d+$/.test(String(tmdbId))) return [];
  if (isTv && (season == null || episode == null)) return [];

  const baseQuery = 'id=' + encodeURIComponent(tmdbId) +
    '&type=' + (isTv ? 'tv' : 'movie') +
    (isTv ? '&s=' + season + '&e=' + episode : '');

  let nonces = await fetchNonces();
  let nonceCursor = 3;
  // ROSTER-COMPLETION nonce supply: the completion can consume more nonces
  // than the first /api/n array carries (base + 2 seeds + up to 5 legs).
  // nextNonce refills from a fresh /api/n when the supply runs out — single-
  // use law preserved (a leg NEVER reuses an consumed nonce; an empty supply
  // rides unsigned like the reference and fails honest-zero on its own).
  const nextNonce = async () => {
    if (nonceCursor >= nonces.length) {
      nonces = nonces.concat(await fetchNonces());
    }
    const n = nonces[nonceCursor] || '';
    nonceCursor++;
    return n;
  };
  const n0 = nonces[0] || '';
  const n1 = nonces[1] || nonces[0] || '';
  const n2 = nonces[2] || nonces[1] || nonces[0] || '';

  // Base + TWO dub legs in PARALLEL (Task 616 seed-coverage expansion: the
  // roster is title-owned but per-seed provider delivery differs — measured
  // hi-vs-de/ja/es on Frieren). Each leg measured 0.8-1.7s; distinct nonces
  // per leg (the single-use nonce law).
  const [baseCands, dubCands, dubCands2] = await Promise.all([
    readSseCandidates(baseQuery, n0, ES_WAIT_MS),
    readSseCandidates(baseQuery + '&dubs=1&al=' + encodeURIComponent(DUB_SEED_LANG), n1, DUB_WAIT_MS),
    readSseCandidates(baseQuery + '&dubs=1&al=' + encodeURIComponent(DUB_SEED_LANG_2), n2, DUB_WAIT_MS_2),
  ]);

  const merged = [];
  const seenUrls = new Set();
  for (const c of [...baseCands, ...dubCands, ...dubCands2]) {
    if (!c || !c.url || seenUrls.has(c.url)) continue;
    seenUrls.add(c.url);
    merged.push(c);
  }

  // Task 616 (post-deploy verification, 2026-11-23 ~20:0xZ): the upstream
  // THROTTLES burst callers — the deploy-verification 5-round Obsession
  // sweep + solo probes measured the merged rounds answering ok:false/empty
  // on EVERY leg while solo probes (spaced) delivered. Signed ES calls are
  // the rate budget: when the BASE leg returned zero candidates the title
  // resolve skips the 2 seed legs' remaining value AND the completion fan —
  // an honest zero ships immediately (the Task-360 doctrine: empties are
  // never cached; the next refresh re-dials) and the upstream's throttle
  // window gets no extra calls to recover from.
  if (baseCands.length === 0) {
    console.log(`[vivarium] base leg zero for ${tmdbId} ${mediaType}${isTv ? ` S${season}E${episode}` : ''} — verdict: ${_lastLegVerdict}; seed/completion legs SKIPPED (rate-budget law)`);
    return [];
  }

  // ── Task 616 ROSTER COMPLETION (owner: "Yes want the dub-languages roster
  // (hi/ta/de/es/fr/pt) expanded") — the seed legs widen PROVIDER coverage
  // (measured above), but some titles still answer a PARTIAL language roster.
  // Every DUB_ROSTER language with no lane yet gets its own dedicated
  // '&dubs=1&al=<lang>' leg (parallel, bounded, honest zero when upstream
  // carries no such dub — a zero never blocks the response). The roster is
  // the site's own language set (the owner-supplied scraper's LANGUAGES
  // table minus 'en') — upstream-derived data, no UI hardcode; DUB_EXTRA_LEGS
  // bounds the fan-out and VIVARIUM_DUB_EXTRA_LEGS=0 restores seed-only.
  // GATE: the roster is title-owned (measured) — when BOTH seed legs answered
  // zero dub lanes the title carries no dubs upstream at all, so the
  // completion would burn 5 legs × DUB_WAIT for nothing on every movie;
  // completion only runs when the seeds PROVED a dub roster exists.
  const covered = new Set();
  for (const c of merged) {
    if (c && c.dub && c.lang && c.lang !== 'en') covered.add(c.lang);
  }
  const missing = covered.size > 0
    ? DUB_ROSTER.filter((l) => !covered.has(l)).slice(0, DUB_MAX_EXTRA_LEGS)
    : [];
  if (missing.length) {
    const extra = await Promise.all(missing.map(async (lang) => {
      const n = await nextNonce();
      // completion legs ride a SHORTER wait than the seeds: a dub lane exists
      // → it lands in the first source wave (0.8-1.7s measured); an absent
      // dub only burns the quiet-cut anyway. 2.5s keeps a 5-leg completion
      // from stacking 30s of dead wait onto the resolve (Frieren solo
      // measured 23.7s with the 6s seed wait on every completion leg).
      return readSseCandidates(baseQuery + '&dubs=1&al=' + encodeURIComponent(lang), n, DUB_COMPLETION_WAIT_MS)
        .then((cs) => cs.filter((c) => c.dub && c.lang === lang))
        .catch(() => []);
    }));
    for (const cs of extra) {
      for (const c of cs) {
        if (!c || !c.url || seenUrls.has(c.url)) continue;
        seenUrls.add(c.url);
        merged.push(c);
      }
    }
  }
  // Task 616: a zero round must explain itself (the Task-574 census posture).
  if (merged.length === 0) {
    console.log(`[vivarium] resolve zero for ${tmdbId} ${mediaType}${isTv ? ` S${season}E${episode}` : ''} — last leg verdict: ${_lastLegVerdict}`);
  }
  return merged;
}

const HEADERS_XCV = 'b0a1e07be374'; // Task 664: rotated client-version constant (was 1a31ad417602, Task 622) — captured from the live app's own signed /api/* requests via the webdriver-patched Playwright flow (scripts/viv664_hunt.mjs)

module.exports = {
  HEADERS_XCV,
  BASE_URL,
  USER_AGENT,
  PLAY_REFERER,
  PROVIDERS,
  DUB_SEED_LANG,
  DUB_SEED_LANG_2,
  DUB_ROSTER,
  DUB_MAX_EXTRA_LEGS,
  DUB_COMPLETION_WAIT_MS,
  fetchNonces,
  signRequest,
  hmacSha256Hex,
  sha256Digest,
  encodeUtf8,
  parseServerSentEvents,
  extractCandidates,
  readSseCandidates,
  resolveCandidates,
  heightFromQuality,
  langName,
};
