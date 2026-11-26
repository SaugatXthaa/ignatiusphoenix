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

module.exports = { begin, end, beginFg, endFg, quiet };
