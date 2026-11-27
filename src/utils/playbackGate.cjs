// src/utils/playbackGate.cjs
//
// Task 54 — PLAYBACK PRIORITY GATE.
//
// Root cause of "every source stuck on the loading screen" (production,
// Render free tier, Sep 2026): the /stream endpoint returns at the 13s client
// budget, but the sources that missed the budget keep resolving in the
// background at FULL concurrency (up to 15 concurrent chains, minutes-class
// on the 0.1-CPU instance). When the user taps a stream card DURING that
// window, the player's /proxy + /range-proxy requests (playlist, init
// segment, media segments) queue behind that background work and the player
// hangs on the loading screen until it times out — for EVERY source, because
// every card is served through the same saturated instance.
//
// Proof (Task 54, sun.peakstorm.top/r6/*.m3u8 through /proxy):
//   during background churn:  0 bytes in 20s (client abort)
//   75s later, instance idle: 200 + 653KB in 1.08s
//
// The gate is a counter of in-flight playback requests. The StreamResolver's
// post-budget (background) source starts wait for a quiet window before
// beginning new upstream work. In-budget (client-facing) resolves are NEVER
// gated — only background tail work yields.
//
// Task 632 — FOREGROUND API PRESSURE (the "subtitles never show" report,
// production-measured 2026-11-26): the same starvation class, one layer up.
// The SourceMonitor sweep (82 sources × 5-8 titles each, 3 workers) and the
// boot storm produced 20 stalls ≥9.5s in the first 5 minutes of a fresh
// 1.9.437 boot — and every /subtitles answer that landed inside that window
// stretched to 17.5-45s (measured: Oak Street 17.5s/45s/17.7s; /debug/subs
// live probe 20.3s → timedOut → 0 tracks), past every player's
// subtitle-query window, so the picker rendered ZERO PhoeniX rows exactly as
// in IMG_5797. The same /subtitles round on the healthy loop answers 3.8s
// with 89 tracks — the engine is fine; the CPU contention is the bug.
// Probes already yield to PLAYBACK; they now also yield to the user's
// FOREGROUND RESOURCE QUERIES (/stream, /subtitles, /subtitle-file) before
// starting each new probe (in-flight probes still finish, bounded by their
// own budgets). External uptime pingers hitting /manifest.json are
// deliberately NOT counted — a 30s-interval pinger would pause probes
// forever; manifests are answered from memory with no upstream work.

let pressure = 0;
let lastReleaseAt = 0;
let fgPressure = 0;
let lastFgReleaseAt = 0;
// Task 635 — the sweep STALL root cause, measured on production 1.9.445
// (2026-11-27 14:52-14:56Z): loopLag max10min 14.1s, spikes 985 over a 14h
// uptime (~51 sweeps × ~19 spikes each — monitor-history sweepCount matches),
// and the /subtitles first-open answering 14.0s/14.3s (wave shipped 63 tracks
// at 4.5s, the rest eaten by the churn) while the SAME round on a quiet loop
// lands 0.7s warm. The Task 632 gate only stops probe STARTS during foreground
// traffic; an in-flight probe chain (82 sources × 5-8 titles × extraction
// chains, 3 workers, ~20min per sweep, sweeps covering nearly all wall time)
// keeps running its full course, so the user's picker query lands inside a
// sweep ALWAYS and its answer stretches past the player's subtitle window —
// ZERO PhoeniX rows on every fresh title, exactly the owner's repeated
// "no any single subtitles" report. The cure is a cooperative pause the
// probes honor at fine granularity: background (ctx.id==='monitor') fetches
// hold at the fetch boundary while a foreground request is in flight, so the
// event loop is free for the user's request. Two laws keep it honest:
//   • the pause is BOUNDED (maxMs per call) so probes still progress during
//     long user sessions;
//   • the monitor's probe budget counts only UNPAUSED time (fgPausedMsBetween)
//     — a paused probe can never be recorded as a false 'timeout' down.
const fgPauseEvents = []; // { at, ms } — bounded ring for pausedMsBetween
const FG_PAUSE_EVENTS_CAP = 240;

/** Called when a /proxy or /range-proxy request starts serving. */
function begin() {
  pressure++;
}

/** Called when a /proxy or /range-proxy request finished (success or error). */
function end() {
  pressure = Math.max(0, pressure - 1);
  lastReleaseAt = Date.now();
}

/** Called when a foreground resource query (/stream, /subtitles,
 *  /subtitle-file) starts serving. Task 632. */
function beginFg() {
  fgPressure++;
}

/** Called when that foreground request finished (success, error or client
 *  abort — the caller wires res.on('close')). Task 632. */
function endFg() {
  fgPressure = Math.max(0, fgPressure - 1);
  lastFgReleaseAt = Date.now();
}

/**
 * Resolve `true` as soon as no playback request has been in flight for
 * `settleMs` (hysteresis so background work doesn't start-stop between
 * consecutive HLS segment fetches). Bounded by `maxMs` — resolves `false`
 * on timeout so background work still progresses (at reduced concurrency)
 * during very long continuous playback.
 * Task 632: the SAME settle hysteresis now also requires zero foreground
 * API pressure, with the hysteresis measured from the LATEST release of
 * either class — background probes start only when the whole user surface
 * (playback + resource queries) has been quiet for `settleMs`.
 */
async function quiet(maxMs = 60000, settleMs = 1500) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const settledAt = Math.max(lastReleaseAt, lastFgReleaseAt);
    if (pressure === 0 && fgPressure === 0 && Date.now() - settledAt >= settleMs) return true;
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}

/**
 * Task 635 — COOPERATIVE FOREGROUND PAUSE for in-flight background work.
 * Resolves once no foreground request is in flight AND the surface has been
 * quiet for `settleMs` (mirrors the Task 632 start-gate doctrine, applied
 * MID-probe: a chain's next network step never starts into the user's
 * window). Bounded by `maxMs` — returns the paused wall time so the caller
 * can account for it. Never throws; the loop-tick sleeps keep the loop free
 * for the foreground request's own callbacks.
 */
async function pauseForFg(maxMs = 25000, settleMs = 10000) {
  const t0 = Date.now();
  const deadline = t0 + maxMs;
  while (Date.now() < deadline) {
    const settledAt = Math.max(lastFgReleaseAt, lastReleaseAt);
    if (fgPressure === 0 && Date.now() - settledAt >= settleMs) break;
    await new Promise(r => setTimeout(r, 150));
  }
  const pausedMs = Math.min(maxMs, Date.now() - t0);
  if (pausedMs > 0) {
    fgPauseEvents.push({ at: t0, ms: pausedMs });
    if (fgPauseEvents.length > FG_PAUSE_EVENTS_CAP) fgPauseEvents.shift();
  }
  return pausedMs;
}

/** Wall ms of foreground-induced pause recorded in [t0, t1]. Task 635 — the
 *  monitor's probe budget subtracts this so a paused probe can never be
 *  recorded as a false timeout down. */
function fgPausedMsBetween(t0, t1) {
  let sum = 0;
  for (const ev of fgPauseEvents) {
    if (ev.at < t1 && ev.at + ev.ms > t0) {
      const from = Math.max(ev.at, t0);
      const to = Math.min(ev.at + ev.ms, t1);
      if (to > from) sum += to - from;
    }
  }
  return sum;
}

/** Task 635b — counts only; lets /health prove the pause machinery actually
 *  fires in production (a stall with pauses=0 means the churn never reached
 *  a fetch boundary — the evidence points elsewhere). */
function fgPauseStats() {
  let totalMs = 0;
  for (const ev of fgPauseEvents) totalMs += ev.ms;
  const last = fgPauseEvents[fgPauseEvents.length - 1] || null;
  return { events: fgPauseEvents.length, totalMs, lastMs: last ? last.ms : 0, lastAt: last ? new Date(last.at).toISOString() : null, inFlight: fgPressure, playback: pressure };
}

module.exports = { begin, end, beginFg, endFg, quiet, pauseForFg, fgPausedMsBetween, fgPauseStats };
