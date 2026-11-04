// src/utils/EgressWatch.js
//
// Task 89 — EGRESS WATCH: a periodic background prober that makes upstream-side
// recoveries OBSERVABLE instead of silently waiting for someone to run a probe.
//
// WHY (Tasks 86-88 chain): several source zeros are upstream-side gates on
// Render's egress, not code bugs — kmmovies (CF gate at the magiclinks resolve
// step). Task 88 confirmed these heal on THEIR schedule (hindmoviez and
// animezey both self-healed while the IP never rotated). Until now the only way
// to notice was a manual /debug/source round. This watch runs that round
// automatically, tracks the Render egress IP itself, and reports through
// /debug/egresswatch + a compact /health summary.
//
// (acermovies canary REMOVED — source removed by user request; the canary rode
// the source's own handleInternal, so it went with it. kmmovies canary stays
// null-guarded for its absent source per the Task 96 precedent.)
//
// HARD SAFETY RULES (cacheKeeper discipline — must never degrade a request):
//   1. ADDITIVE ONLY — touches nothing on user paths; probes go through each
//      source's PUBLIC handleInternal, i.e. the exact circuits users hit.
//      No extractor/card/subtitle work.
//   2. GENTLE CADENCE — defaults: IP every 30min, kmmovies every 90min.
//      Floors below still allow E2E testing via EGRESS_WATCH_TEST.
//   3. NON-OVERLAPPING — a tick is skipped if the previous one is still
//      running (running flag, like cacheKeeper).
//   4. BOUNDED TELEMETRY — max 40 cycle entries + 10 IP-change events in
//      memory; exposed read-only via /debug/egresswatch and /health.
//   5. OFF-SWITCH — EGRESS_WATCH=off disables everything (tick never starts).
//      EGRESS_WATCH_TEST=1 → fast cadences for sandbox E2E only.
//   6. NO BOOT RACE — first tick is 90s after start (Task 54 decision:
//      nothing races the boot window).
//
// Probe canaries (continuity with Tasks 83/87/88 measurements):
//   kmmovies   → movie tmdb:27205 (Inception) — post matching works, the
//                magiclinks CF gate decides; count>0 means the gate lifted.

// Task 394 (egress-census closure): the IP-echo dial is the watcher's own
// infrastructure call to a FIXED operator-chosen host — now carrying the same
// entry policy every scraper rung rides (public-name + resolve-and-refuse
// DNS; a rebinding-class answer refuses instead of reporting a bogus IP).
import { assertPublicProbeEntry } from './guardedProbe.cjs';

const IP_MS = Math.max(15_000, parseInt(process.env.EGRESS_WATCH_IP_MS, 10) || 30 * 60_000);
const KM_MS = Math.max(30_000, parseInt(process.env.EGRESS_WATCH_KM_MS, 10) || 90 * 60_000);
// Task 465: vidly canary — the measured Render-egress WAF-lock class (the
// Cloudflare edge 403s every vidly.pro surface from Render while the sandbox
// delivers; full matrix in src/nuvio/vidly.cjs). Same contract as the km
// canary: probe through the source's PUBLIC handleInternal so a WAF lift or
// a VIDLY_PROXY_URL heal is OBSERVED without anyone running manual rounds.
const VL_MS = Math.max(60_000, parseInt(process.env.EGRESS_WATCH_VL_MS, 10) || 120 * 60_000);
const FIRST_DELAY_MS = Math.max(5_000, parseInt(process.env.EGRESS_WATCH_FIRST_MS, 10) || 90_000);
const TEST_MODE = process.env.EGRESS_WATCH_TEST === '1';
const MEMORY_CEILING_MB = 440; // cacheKeeper parity: skip while tight on memory

const KM_CANARY = 'tmdb:27205';  // Inception
const KM_TIMEOUT_MS = 50_000;    // km's own internal race is 45s
const VL_CANARY = 'tmdb:27205';  // Inception — the sealed-envelope SSR rows alone satisfy the canary
const VL_TIMEOUT_MS = 50_000;    // vidly's Source race is 30s
const MAX_CYCLES = 40;
const MAX_IP_CHANGES = 10;

const state = {
  started: false,
  enabled: process.env.EGRESS_WATCH !== 'off',
  startedAt: 0,
  lastTickAt: 0,
  running: false,
  timer: null,
  sources: { km: null, vl: null },
  parseId: null,
  lastKmAt: 0,
  lastVlAt: 0,
  ip: { current: null, since: 0, changes: [] },
  cycles: [],
  stats: { ticks: 0, skippedBusy: 0, skippedMemory: 0, ipChecks: 0, ipErrors: 0, kmProbes: 0, vlProbes: 0, errors: 0 },
};

function cadence() {
  if (!TEST_MODE) return { ip: IP_MS, km: KM_MS, vl: VL_MS, first: FIRST_DELAY_MS };
  return { ip: 15_000, km: 30_000, vl: 45_000, first: 3_000 };
}

function log(...a) { console.log('[egresswatch]', ...a); }

async function checkIp(entry) {
  state.stats.ipChecks++;
  const t0 = Date.now();
  try {
    assertPublicProbeEntry('https://api.ipify.org?format=json'); // Task 394: policy before the socket
    const r = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    const ms = Date.now() - t0;
    if (!j.ip) { state.stats.ipErrors++; entry.ip = { error: 'no ip in response', ms }; return; }
    const changed = state.ip.current !== null && state.ip.current !== j.ip;
    if (state.ip.current === null) { state.ip.current = j.ip; state.ip.since = Date.now(); }
    else if (changed) {
      state.ip.changes.push({ from: state.ip.current, to: j.ip, at: new Date().toISOString() });
      if (state.ip.changes.length > MAX_IP_CHANGES) state.ip.changes.shift();
      state.ip.current = j.ip;
      state.ip.since = Date.now();
      log(`*** EGRESS IP ROTATED → ${j.ip} — egress-class sources (kmmovies etc.) are re-probe candidates ***`);
    }
    entry.ip = { ip: j.ip, changed, ms };
  } catch (e) {
    state.stats.ipErrors++;
    entry.ip = { error: e?.message || String(e), ms: Date.now() - t0 };
  }
}

// Race a source probe with a hard timeout; never throws.
async function probeWithTimeout(source, ctx, type, rawId, timeoutMs) {
  let parsed;
  try { parsed = state.parseId(type, rawId); } catch (e) { return { verdict: `parse-error:${e.message}`, ms: 0, n: 0 }; }
  const t0 = Date.now();
  try {
    const results = await Promise.race([
      source.handleInternal(ctx, type, parsed),
      new Promise(r => setTimeout(() => r({ __timeout: true }), timeoutMs)),
    ]);
    const ms = Date.now() - t0;
    if (results?.__timeout) return { verdict: 'timeout', ms, n: 0 };
    const n = Array.isArray(results) ? results.length : 0;
    return { verdict: n > 0 ? `delivering:${n}` : 'empty', ms, n };
  } catch (e) {
    return { verdict: `error:${(e?.message || String(e)).slice(0, 80)}`, ms: Date.now() - t0, n: 0 };
  }
}

async function tick() {
  if (!state.enabled) return;
  if (state.running) { state.stats.skippedBusy++; return; }
  // cacheKeeper-parity memory gate: never add work while the box is tight.
  const rssMB = process.memoryUsage().rss / 1024 / 1024;
  if (rssMB > MEMORY_CEILING_MB) { state.stats.skippedMemory++; return; }

  state.running = true;
  const cad = cadence();
  const now = Date.now();
  const entry = { at: new Date().toISOString() };
  try {
    // IP check runs every tick (cheap, no third-party quota).
    await checkIp(entry);

    if (state.sources.km && now - state.lastKmAt >= cad.km) {
      state.lastKmAt = now;
      state.stats.kmProbes++;
      entry.km = await probeWithTimeout(state.sources.km, makeCtx(), 'movie', KM_CANARY, KM_TIMEOUT_MS);
      log(`kmmovies probe: ${entry.km.verdict} @${entry.km.ms}ms`);
    }

    // Task 465: the vidly canary rides the SAME contract — never two canary
    // dials overlap because tick() itself is non-reentrant.
    if (state.sources.vl && now - state.lastVlAt >= cad.vl) {
      state.lastVlAt = now;
      state.stats.vlProbes++;
      entry.vl = await probeWithTimeout(state.sources.vl, makeCtx(), 'movie', VL_CANARY, VL_TIMEOUT_MS);
      log(`vidly probe: ${entry.vl.verdict} @${entry.vl.ms}ms`);
    }

    state.cycles.push(entry);
    if (state.cycles.length > MAX_CYCLES) state.cycles.shift();
    state.lastTickAt = Date.now();
  } catch (e) {
    state.stats.errors++;
    log('tick error:', e?.message || e);
  } finally {
    state.running = false;
    state.stats.ticks++;
  }
}

function makeCtx() {
  return {
    hostUrl: new URL('http://egresswatch.local/'),
    id: 'egresswatch',
    ip: '',
    config: { multi: 'on', en: 'on' },
  };
}

export function startEgressWatch({ sources, parseId, logger } = {}) {
  if (state.started || !state.enabled) return;
  if (typeof parseId !== 'function') { log('disabled — no parseId provided'); return; }
  state.started = true;
  state.startedAt = Date.now();
  state.parseId = parseId;
  state.sources.km = sources?.find?.(s => s.id === 'kmmovies') || null;
  state.sources.vl = sources?.find?.(s => s.id === 'vidly') || null;
  const cad = cadence();
  log(`started (test=${TEST_MODE}) — ip every ${cad.ip / 1000}s, kmmovies every ${cad.km / 1000}s${state.sources.km ? '' : ' (source absent)'}, vidly every ${cad.vl / 1000}s${state.sources.vl ? '' : ' (source absent)'}, first tick in ${cad.first / 1000}s`);
  state.timer = setTimeout(() => {
    tick();
    state.timer = setInterval(tick, cad.ip);
    if (state.timer.unref) state.timer.unref(); // Task 189: the REPLACEMENT interval must not hold the process open either (the initial setTimeout was unref'd, the swap-in never was)
  }, cad.first);
  if (state.timer.unref) state.timer.unref(); // never hold the process open
}

export function getEgressWatchSummary() {
  if (!state.enabled) return { enabled: false };
  const lastKm = [...state.cycles].reverse().find(c => c.km)?.km || null;
  const lastVl = [...state.cycles].reverse().find(c => c.vl)?.vl || null;
  // run-5 security-audit fix (confirmed low egresswatch-egress-ip-health-debug-disclosure):
  // the r22 policy ('infrastructure telemetry stripped; operational booleans stay')
  // was applied to /status/data only — /health kept serving the raw shared egress IP.
  // Booleans stay (operational value intact for /api/status verdicts); the IP value
  // itself is no longer anonymous-readable on any surface.
  return {
    enabled: true, test: TEST_MODE, startedAt: state.started ? new Date(state.startedAt).toISOString() : null,
    ticks: state.stats.ticks, ipSet: Boolean(state.ip.current),
    ipSince: state.ip.since ? new Date(state.ip.since).toISOString() : null,
    ipChanges: state.ip.changes.length,
    lastTickAt: state.lastTickAt ? new Date(state.lastTickAt).toISOString() : null,
    kmmovies: lastKm ? { verdict: lastKm.verdict, ms: lastKm.ms } : null,
    vidly: lastVl ? { verdict: lastVl.verdict, ms: lastVl.ms } : null,
  };
}

export function getEgressWatchInfo() {
  // run-5 fix (egresswatch-egress-ip-health-debug-disclosure): same redaction as the
  // summary — the operator's local console log (log() at checkIp) still carries the
  // live IP; these anonymous HTTP surfaces carry presence/booleans only.
  const redactCycle = (c) => {
    if (!c || typeof c !== 'object') return c;
    const out = { ...c };
    if (out.ip && typeof out.ip === 'object' && 'ip' in out.ip) {
      out.ip = { ...out.ip, ip: out.ip.ip ? true : false };
    }
    return out;
  };
  return {
    enabled: state.enabled, started: state.started, test: TEST_MODE,
    cadence: cadence(), canaries: { kmmovies: KM_CANARY, vidly: VL_CANARY },
    startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : null,
    lastTickAt: state.lastTickAt ? new Date(state.lastTickAt).toISOString() : null,
    running: state.running,
    ip: {
      set: Boolean(state.ip.current),
      since: state.ip.since ? new Date(state.ip.since).toISOString() : null,
      changes: state.ip.changes.map((ch) => ({ at: ch.at, rotated: true })), // from/to values stripped
    },
    stats: state.stats,
    cycles: state.cycles.map(redactCycle),
  };
}
