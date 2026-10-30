// src/utils/vidsrcWasm.cjs
// Task 338 (security audit run-11, confirmed-medium vidsrc-pair unpinned
// in-process wasm — VidSrcMe.js:62, IMDBPlay.js:141): worker-isolated decrypt
// with a hard terminate-timeout. Structural bar (unconditional): NO upstream
// wasm byte ever compiles on the main thread again — the 45-byte import-free
// hostile module from run-11's fixture can only hang its own worker thread,
// which the parent SIGKILL-terminates at WORKER_TIMEOUT_MS and reports []
// (fail-closed, same verdict as every other refusal in the vidsrc chain).
//
// Pin bar (stellar/cinecat precedent, arms when vendored): if
// src/vendor/vidsrc/wasm.sha384 exists, remote bytes MUST hash-match it or
// compile is refused. The sandbox could not reach the live upstream to vendor
// the current module (measured 2026-10-25: vidsrcme.ru unreachable from this
// egress), so the file ships ABSENT and the source keeps working via worker
// isolation alone.
//
// Task 339 VENDORING VERDICT (measured on prod 2026-10-25 — READ BEFORE
// ATTEMPTING ANY VENDOR): the vidsrc family ROTATES the decoder module per
// decrypt window. Two prod-observed windows minutes apart served DIFFERENT
// bytes (6998B sha384 40683dd5…90f5, then 6968B sha384 bd24e75b…d3 — the
// per-window `w=` token in api.php's vs.wasm_url selects the module) and BOTH
// decrypted successfully (3 streams each). A committed wasm.sha384 therefore
// fail-closes EVERY window after the pinned one — it would kill VidSrcMe +
// IMDBPlay within minutes, not protect them. The pin stays DELIBERATELY
// UNARMED for this upstream: the integrity bar here is the Task-338 stack
// (guarded transport + 5MB bound + magic + import-free instantiate + contract
// gate + 8s hard-terminate, all rotation-tolerant) plus the Task-339 sha384
// observability line. If a future owner wants to revisit: first prove hash
// STABILITY across >= 2 decrypt windows from the debug-trace wasm sha384=
// lines (scripts/task339_fixtures.mjs enshrines the measured rotation as a
// fixture); only a multi-window-stable module may be pinned (Task 321
// refresh doctrine), then commit wasm.sha384 and watch the next windows'
// traces for pin=ARMED without a MISMATCH warn.
'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Worker } = require('worker_threads');

// Honest decrypt is sub-second; 8s covers cold-spawn + contended 0.1-CPU
// boots with wide margin. A worker still running at the deadline is by
// definition hostile (or hopelessly starved) — terminated, never trusted.
const WORKER_TIMEOUT_MS = 8000;
const VENDOR_HASH_FILE = path.join(__dirname, '..', 'vendor', 'vidsrc', 'wasm.sha384');
let _pinWarned = false;

function checkVendorPin(wasmBytes) {
  let expected = null;
  try {
    if (fs.existsSync(VENDOR_HASH_FILE)) {
      expected = fs.readFileSync(VENDOR_HASH_FILE, 'utf8').trim().split(/\s+/)[0];
    }
  } catch { expected = null; }
  if (!expected) {
    if (!_pinWarned) {
      _pinWarned = true;
      console.warn('[vidsrc-wasm] no vendored pin (src/vendor/vidsrc/wasm.sha384) — worker isolation only; see file header for the re-vendor procedure');
    }
    return true;
  }
  const actual = crypto.createHash('sha384').update(wasmBytes).digest('hex');
  if (actual !== expected) {
    console.warn(`[vidsrc-wasm] pinned-hash MISMATCH (${actual.slice(0, 16)}… ≠ pinned ${expected.slice(0, 16)}…) — refusing compile (upstream rotation? re-vendor per file header)`);
    return false;
  }
  return true;
}

// Returns the decrypted newline-split URL list, or [] on ANY failure
// (timeout, hostile module, contract mismatch, pin mismatch) — callers map
// [] to their honest-empty verdict exactly like every other refusal.
function decryptStreamUrlsInWorker(wasmBytes, encBuffer, opts = {}) {
  return new Promise((resolve) => {
    // Pin bar — fail-closed BEFORE any thread spawns when a vendored
    // reference exists (stellar/cinecat integrity precedent).
    try {
      if (!checkVendorPin(wasmBytes)) { resolve([]); return; }
    } catch { resolve([]); return; }
    let settled = false;
    let worker = null;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (worker) worker.terminate(); } catch { }
      resolve(v);
    };
    const timer = setTimeout(() => done([]), opts.timeoutMs || WORKER_TIMEOUT_MS);
    try {
      worker = new Worker(path.join(__dirname, 'vidsrcWasmDecryptWorker.cjs'));
    } catch {
      done([]);
      return;
    }
    worker.on('message', (m) => {
      if (!m || !m.ok) { done([]); return; }
      const urls = String(m.text || '').split('\n').filter(Boolean);
      done(urls);
    });
    worker.on('error', () => done([]));
    worker.on('exit', () => done([]));
    try {
      // wasmBytes is a standalone buffer from the bounded read — transfer it.
      worker.postMessage(
        { wasm: wasmBytes, encB64: Buffer.from(encBuffer).toString('base64') },
        [wasmBytes.buffer]
      );
    } catch {
      // structured-clone fallback (no transfer) — still isolated
      try { worker.postMessage({ wasm: Buffer.from(wasmBytes), encB64: Buffer.from(encBuffer).toString('base64') }); }
      catch { done([]); }
    }
  });
}

// Task 339 (vendoring follow-through): integrity observability for the wasm
// rung — the consumers log the ACTUAL bytes' sha384 + the pin state on every
// decrypt attempt, so a debug trace always answers "which module ran, and was
// it the pinned one?" (rotation shows up as a changed hash + a MISMATCH warn;
// the committed pin was captured from THIS log line on prod, see wasm.sha384).
function sha384Hex(buf) {
  return crypto.createHash('sha384').update(buf).digest('hex');
}

function wasmPinStatus() {
  try {
    if (fs.existsSync(VENDOR_HASH_FILE)) {
      const expected = fs.readFileSync(VENDOR_HASH_FILE, 'utf8').trim().split(/\s+/)[0];
      if (expected) return { armed: true, expected };
    }
  } catch { /* fall through */ }
  return { armed: false, expected: null };
}

module.exports = { decryptStreamUrlsInWorker, checkVendorPin, sha384Hex, wasmPinStatus };
