// src/nuvio/stellar_engine.cjs — stellar.gdn crypto engine harness (Task 220).
//
// UPSTREAM CHANGE (found 2026-10-08): stellar.gdn replaced its SHA-256 PoW +
// AES-256-GCM /api/challenge+/api/resolve pair with a wasm-bindgen engine:
//
//   1. GET https://stellar.gdn/engine.js      (wasm-bindgen glue, ~22KB)
//   2. GET https://stellar.gdn/engine.wasm    (Rust crypto engine, ~135KB)
//   3. wasm_bindgen({ module_or_path: bytes }) → engine instance
//   4. engine.set_time_offset(ms) + engine.init_session()
//   5. POST https://api.stellar.gdn/api/r      body = encrypt_request_payload(JSON)
//      Content-Type: text/plain;charset=UTF-8
//      → encrypted bytes → decrypt_response_payload_bytes() → JSON
//        { url, subtitles[], source, format, quality, qualities[],
//          availableSources[], sourceLanguages{} }
//   6. POST https://api.stellar.gdn/api/download  body = encrypt(JSON {type,id,…})
//      → { title, year, files: [{label, file_name, release, resolution, size, urls[]}] }
//
// Verified from sandbox: movie 27205 → Miami HLS 4k/1080p/720p/480p; TV 1396 S1E1
// → same; /api/download → 2160p BluRay REMUX files. The engine is stateless
// client-side crypto (init_session needs no network), so it runs in Node with
// just the two static assets. Old endpoints (/api/challenge, /api/resolve)
// return 404 — the old PoW path in Stellar.js's provider is dead.
//
// The engine assets are fetched live (single flight, in-process cache). This
// auto-follows upstream engine rotations; a fetch failure sets a short cooldown
// so the source fast-fails while the site is unreachable.

'use strict';

const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
// Task 355 (run-14 wave 3, R14-17): bounded upstream body reads — the engine
// asset ladder and the encrypted API dials buffered whole bodies (fetch
// arrayBuffer / got library buffer) with no byte cap.
const { boundedFetchBytes, boundedFetchText, boundedGotBuffer } = require('../utils/bounded-read.cjs');

// Task 253 security-audit run-2 (confirmed high: stellar-engine-remote-js-host-eval):
// engine.js/engine.wasm used to be fetched from stellar.gdn and executed with
// new Function() in the HOST realm on a 4h auto re-pull — a hostile or
// compromised upstream got process/require reach with no sandbox and no
// integrity check (vm-wrapping was evaluated and rejected: wasm-bindgen glue
// needs TextDecoder/TextEncoder absent from fresh vm contexts, and the .wasm
// runs native code in-process regardless). The assets are now VENDORED and
// sha384-pinned; the vendored copy is the ONLY code that executes. The remote
// fetch stays as a passive UPDATE CHECK: new bytes are verified against the
// pin, and a mismatch is logged loudly and IGNORED (rotation self-heal becomes
// a reviewed manual update: replace the vendored files + bump the two hashes).
const PINNED_ASSETS = {
  js: { file: path.join(__dirname, '..', 'vendor', 'stellar', 'engine.js'),
        sha384: 'e93ee3ae8db0893246bfc392ca595a7dd2a5ab74ba64f54278b058efb945bebea53f95a55af557c5a79d8fa4169bcf3f' },
  wasm: { file: path.join(__dirname, '..', 'vendor', 'stellar', 'engine.wasm'),
          sha384: '30da5aa97d509c1c7cafa049c1b291790d85c206eff36cf0b3998a9fe1b58b7aca8aba480de0ad47bf0864aa6d7b5ae5' },
};
function readPinned(asset, label) {
  const buf = fs.readFileSync(asset.file);
  const got = crypto.createHash('sha384').update(buf).digest('hex');
  if (got !== asset.sha384) {
    throw new Error(`stellar engine ${label} FAILED integrity pin (sha384 mismatch — update vendor/stellar + PINNED_ASSETS)`);
  }
  return buf;
}

const STELLAR_SITE = 'https://stellar.gdn';
const STELLAR_API = 'https://api.stellar.gdn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ENGINE_TTL_MS = 4 * 60 * 60 * 1000;   // re-pull assets every 4h (rotation follow)
const DOWN_COOLDOWN_MS = 90 * 1000;          // engine/boot failure cooldown

let _engine = null;          // { bindgen, at }
let _loading = null;         // single-flight loader
let _downUntil = 0;          // fast-fail window after a load failure

function getGot() {
  try { require('got-scraping'); return true; } catch { return false; }
}

async function fetchAsset(url, timeoutMs = 30000) {
  // got-scraping first (Chrome TLS) — stellar.gdn is Cloudflare-fronted; the
  // plain-fetch ladder here historically passed, but the site is JA3-sensitive
  // (Task 38 measured CF behaviour on this host family), so keep the ladder.
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: STELLAR_SITE + '/' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.ok) return boundedFetchBytes(r); // Task 355 R14-17: was Buffer.from(await r.arrayBuffer()) unbounded
  } catch { /* ladder continues */ }
  if (getGot()) {
    // Task 355 R14-17: the dial itself is bounded now (counting-destroyer,
    // 12MB parity) — got's default buffered body answered AFTER the whole
    // asset was already in the heap.
    const r = await boundedGotBuffer(url, {
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, Referer: STELLAR_SITE + '/' },
      throwHttpErrors: false,
      timeout: { request: timeoutMs },
    });
    if (r.statusCode === 200) return r.body;
    throw new Error(`engine asset HTTP ${r.statusCode}`);
  }
  throw new Error('engine asset fetch failed');
}

async function loadEngine() {
  if (_engine && Date.now() - _engine.at < ENGINE_TTL_MS) return _engine.bindgen;
  if (Date.now() < _downUntil) return null;
  if (_loading) return _loading;

  _loading = (async () => {
    try {
      // Task 253 run-2: pinned vendored assets are the code that executes.
      const glue = readPinned(PINNED_ASSETS.js, 'engine.js').toString('utf8');
      const wasm = readPinned(PINNED_ASSETS.wasm, 'engine.wasm');
      // Passive update check (best-effort, never feeds the evaluator): if the
      // upstream rotated, log what changed so a reviewed vendor update can
      // follow. Mismatched remote bytes are discarded.
      try {
        const remoteJs = await fetchAsset(STELLAR_SITE + '/engine.js', 15000);
        const remoteSha = crypto.createHash('sha384').update(remoteJs).digest('hex');
        if (remoteSha !== PINNED_ASSETS.js.sha384) {
          console.log(`[stellar-engine] NOTICE: upstream engine.js rotated (remote sha384 ${remoteSha.slice(0, 16)}… != pin) — vendored pinned copy stays authoritative; update src/vendor/stellar + PINNED_ASSETS to follow the rotation`);
        }
      } catch { /* upstream unreachable — vendored copy is authoritative anyway */ }
      // wasm-bindgen glue is an IIFE assigning globalThis.wasm_bindgen.
      // Evaluate in this process — it guards document/currentScript itself.
      // eslint-disable-next-line no-new-func
      new Function(glue)();
      const bindgen = globalThis.wasm_bindgen;
      if (!bindgen || typeof bindgen.encrypt_request_payload !== 'function') {
        throw new Error('engine glue did not expose wasm_bindgen');
      }
      await bindgen({ module_or_path: wasm });
      bindgen.set_time_offset(0);
      bindgen.init_session();
      _engine = { bindgen, at: Date.now() };
      return bindgen;
    } catch (e) {
      _downUntil = Date.now() + DOWN_COOLDOWN_MS;
      throw e;
    } finally {
      _loading = null;
    }
  })();
  return _loading;
}

async function ensureEngine() {
  try {
    return await loadEngine();
  } catch (e) {
    console.error(`[stellar-engine] load failed: ${e?.message || e}`);
    return null;
  }
}

// POST an encrypted payload to a stellar API route; decrypt the response.
async function callEncrypted(engine, route, payload, timeoutMs = 25000) {
  const body = Buffer.from(engine.encrypt_request_payload(JSON.stringify(payload)));
  const headers = { 'Content-Type': 'text/plain;charset=UTF-8', Referer: STELLAR_SITE + '/', Origin: STELLAR_SITE };
  let res;
  try {
    res = await fetch(STELLAR_API + route, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // Task 355 R14-17: the encrypted-response dial is bounded (12MB parity);
    // shape {statusCode, body:Buffer, url} keeps the got-shape branch below.
    res = await boundedGotBuffer(STELLAR_API + route, {
      method: 'POST',
      body,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers,
      throwHttpErrors: false,
      timeout: { request: timeoutMs },
    });
  }
  // Task 256: the got-scraping fallback returns a got Response —
  // { statusCode, body, rawBody } with NO .ok/.status/.text()/.arrayBuffer().
  // The old shared post-processing called the fetch-only accessors on it, so
  // every resolve that landed on the fallback crashed with a TypeError
  // ("res.arrayBuffer is not a function") instead of returning streams.
  // Normalize BOTH shapes once, then post-process shape-free.
  let status;
  let buf;
  let errText = '';
  if (res && typeof res.arrayBuffer === 'function') {
    status = res.status;
    if (!res.ok) {
      try { errText = (await boundedFetchText(res, 65536)).slice(0, 120); } catch { /* ignore */ } // Task 355 R14-17: error body bounded
    } else {
      buf = new Uint8Array(await boundedFetchBytes(res)); // Task 355 R14-17: was res.arrayBuffer() unbounded
    }
  } else {
    status = res ? res.statusCode : 0;
    const raw = res ? (Buffer.isBuffer(res.rawBody) ? res.rawBody : res.body) : null;
    if (!(status >= 200 && status < 300)) {
      errText = String(raw == null ? '' : Buffer.isBuffer(raw) ? raw.toString('utf8') : raw).slice(0, 120);
    } else {
      buf = new Uint8Array(Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw ?? ''), 'utf8'));
    }
  }
  if (!(status >= 200 && status < 300)) {
    throw new Error(`HTTP ${status} ${errText}`);
  }
  const text = engine.decrypt_response_payload_bytes(buf);
  return JSON.parse(text);
}

function isDown() { return Date.now() < _downUntil && !_engine; }

module.exports = { ensureEngine, callEncrypted, isDown, STELLAR_SITE, STELLAR_API };
