// mlbClearance.cjs — Task 260: flag-gated cf_clearance ingestion for the
// movielinkbd family's Cloudflare managed challenge.
//
// The Task 260 solver cycle (scripts/task260_mlb_solver_cycle.mjs) mints a
// cf_clearance bundle ONLY when a headless/chromium technique actually
// clears the challenge on the ADDON'S OWN EGRESS (cf_clearance is bound to
// the solving IP + UA — a bundle from any other machine is worthless here).
// This reader is the additive half: when the env points at a fresh bundle,
// the movielinkbd fetches attach the clearance cookie + the EXACT UA that
// earned it (cf_clearance is UA-bound too — sending the truncated site UA
// with a browser-minted clearance is an instant 403).
//
// Contract (written by the solver cycle):
//   { base, cookie: "cf_clearance=…", ua, egressIp, solvedAt: ISO, ttlMin }
//
// Safety: default OFF — without MLB_CLEARANCE_FILE nothing in this module
// changes any request. A stale (>ttlMin), unparseable, or non-family file is
// ignored (logged once per minute max). Reads are cached 60s — never per
// request fs hits.

'use strict';

const FAMILY_RE = /movielinkbd\.(pw|one|li)/i;
const DEFAULT_TTL_MS = 45 * 60 * 1000;
const READ_CACHE_MS = 60 * 1000;

let _cache = { at: 0, bundle: null, lastWarn: 0 };

function isMlbFamilyHost(url) {
  return FAMILY_RE.test(String(url));
}

function readBundle() {
  const path = process.env.MLB_CLEARANCE_FILE;
  if (!path) return null;
  const now = Date.now();
  if (_cache.bundle && (now - _cache.at) < READ_CACHE_MS) return _cache.bundle;
  let bundle = null;
  try {
    const raw = JSON.parse(require('fs').readFileSync(path, 'utf8'));
    const solvedAt = Date.parse(raw.solvedAt || '');
    if (!raw.cookie || !raw.ua || !Number.isFinite(solvedAt)) throw new Error('missing fields');
    const ttlMs = (Number(raw.ttlMin) > 0 ? Number(raw.ttlMin) : 45) * 60 * 1000;
    if (now - solvedAt > ttlMs) throw new Error(`expired (${Math.round((now - solvedAt) / 60000)}min old)`);
    if (!/^cf_clearance=[^;]+$/.test(raw.cookie)) throw new Error('cookie shape');
    // Optional egress pin: the solver may embed the IP it solved from; when
    // the addon's own egress IP is discoverable (egresswatch caches it) a
    // mismatch means the bundle can never work here — ignore it.
    if (raw.egressIp && globalThis.__phoenixEgressIp && raw.egressIp !== globalThis.__phoenixEgressIp) {
      throw new Error(`egress mismatch (bundle ${raw.egressIp} ≠ ours ${globalThis.__phoenixEgressIp})`);
    }
    bundle = { cookie: raw.cookie, ua: raw.ua, base: raw.base || '', solvedAt };
  } catch (e) {
    bundle = null;
    if (now - _cache.lastWarn > 60000 && process.env.MLB_CLEARANCE_FILE) {
      console.log(`[mlbClearance] bundle ignored: ${e?.message || e}`);
      _cache.lastWarn = now;
    }
  }
  _cache = { at: now, bundle, lastWarn: _cache.lastWarn };
  return bundle;
}

// Returns { cookie, ua } for a family-host URL, or null when the feature is
// off / the bundle is absent-stale-mismatched.
function getMlbClearance(url) {
  if (!isMlbFamilyHost(url)) return null;
  const b = readBundle();
  if (!b) return null;
  return { cookie: b.cookie, ua: b.ua };
}

module.exports = { getMlbClearance, isMlbFamilyHost };
