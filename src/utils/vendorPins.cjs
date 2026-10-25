// src/utils/vendorPins.cjs — Task 358 / run-14 wave 5 (R14-25 rider class).
//
// The four vendored React dashboard builds (public/vendor/react.mjs,
// react-dom.mjs, react-dom-client.mjs, scheduler.mjs) execute with
// dashboard-origin script authority ('self' CSP — src/index.js csp block) on
// the surface where account credentials are entered. Until wave 5 their only
// provenance signal was the file's own banner (self-asserted) — the exact gap
// the house pattern closes everywhere else (stellar_engine readPinned,
// vidsrcWasm checkVendorPin, cinecat boot pins).
//
// PROVENANCE BASIS (measured 2026-10-26, run-14/wave5 artifacts):
//   react.mjs            = canonical-equal to esm.sh react@18.3.1 es2022
//   scheduler.mjs        = canonical-equal to esm.sh scheduler@0.23.2 es2022
//   react-dom.mjs        = import-normalized-equal (relative-import rewrites
//                          per public/vendor/BUSTER.md are the only diff)
//   react-dom-client.mjs = import-normalized-equal (same)
// The pins below hash the COMMITTED file bytes (banner included) — pin what
// serves. Re-vendor procedure: fetch the esm.sh es2022 builds, prepend the
// banner, rewrite the imports relative (BUSTER.md), update this pin file,
// note the re-vendor in the worklog.
//
// FAIL-CLOSED SERVE REFUSAL (vidsrcWasm parity): a file whose bytes no longer
// match its pin is served 500'd by the /public/vendor gate (src/index.js) —
// dashboard-origin authority is never granted to unverified bytes. A MISSING
// pin file degrades honestly (warn-once + serve) exactly like the
// vidsrcWasm gate.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PIN_FILE = path.join(__dirname, '..', 'vendor', 'react-dashboard', 'react.sha384s');
const VENDOR_DIR = path.join(__dirname, '..', '..', 'public', 'vendor');

let _pinWarned = false;
let _cache = null; // { at, map: Map<filename, hex> }
const CACHE_TTL_MS = 60_000;

function readPins() {
  if (_cache && Date.now() - _cache.at < CACHE_TTL_MS) return _cache.map;
  const map = new Map();
  try {
    if (fs.existsSync(PIN_FILE)) {
      for (const line of fs.readFileSync(PIN_FILE, 'utf8').split('\n')) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const [hex, name] = t.split(/\s+/);
        if (hex && name && /^[0-9a-f]{96}$/.test(hex)) map.set(name, hex);
      }
    }
  } catch { /* absent/corrupt pin file = degraded mode below */ }
  _cache = { at: Date.now(), map };
  return map;
}

// Returns true when the file may be served. Mismatch → loud warn + false
// (the gate turns that into a 500). No pin for the file → warn-once + true
// (vidsrcWasm parity: the pin file is the bar, not its absence a ban).
function checkVendorPin(filename, bytes) {
  const pins = readPins();
  if (!pins.size) {
    if (!_pinWarned) {
      _pinWarned = true;
      console.warn('[vendor-pins] no pin file (src/vendor/react-dashboard/react.sha384s) — vendored React serves WITHOUT integrity assertion; re-vendor per vendorPins.cjs header');
    }
    return true;
  }
  const expected = pins.get(filename);
  if (!expected) return true; // unpinned file (e.g. BUSTER.md is not served through this gate)
  const actual = crypto.createHash('sha384').update(bytes).digest('hex');
  if (actual !== expected) {
    console.warn(`[vendor-pins] PIN MISMATCH ${filename} (${actual.slice(0, 16)}… ≠ pinned ${expected.slice(0, 16)}…) — refusing to serve dashboard-authority bytes (tamper or re-vendor without pin update)`);
    return false;
  }
  return true;
}

// Boot-time loud summary (operator-visible provenance state, zero I/O per request)
function vendorPinBootSummary() {
  const pins = readPins();
  if (!pins.size) return { armed: false, files: [] };
  const files = [];
  for (const [name, hex] of pins) {
    try {
      const bytes = fs.readFileSync(path.join(VENDOR_DIR, name));
      const ok = crypto.createHash('sha384').update(bytes).digest('hex') === hex;
      files.push({ name, ok });
      if (!ok) console.warn(`[vendor-pins] boot: ${name} MISMATCHES its pin — the /public/vendor gate will refuse it`);
    } catch { files.push({ name, ok: false, absent: true }); }
  }
  return { armed: true, files };
}

module.exports = { checkVendorPin, vendorPinBootSummary, PIN_FILE };
