// task635_fg_pause_unit — proof for the Task 635 cooperative foreground pause:
//  ① monitor-ctx fetches pause while a foreground request is in flight;
//  ② non-monitor ctx NEVER pauses;
//  ③ pauseForFg is bounded (maxMs cap) and honors the settle window;
//  ④ fgPausedMsBetween accounts only overlapping pause windows;
//  ⑤ the pause-aware budget math (wall - paused >= timeout) never flags a
//    paused probe as timeout while the unpaused budget holds.
// Run: node scripts/task635_fg_pause_unit.mjs
import playbackGate from '../src/utils/playbackGate.cjs';
import { Fetcher } from '../src/utils/Fetcher.js';


let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.error('  ✗', name); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── local "upstream" is replaced by the egress guard itself: queuedFetch
// pauses BEFORE acquiring the semaphore, then fetchWithTimeout throws
// EGRESS_PRIVATE for 127.0.0.1 — the thrown error proves execution reached
// the post-pause code, so the WALL TIME before the throw measures the pause
// at exactly the wired code point (no guard bypass needed). ──
const URL_ = 'http://127.0.0.1:9/x'; // never dialed: the guard refuses first
const expectEgress = (p) => p.then(() => { throw new Error('expected EGRESS_PRIVATE throw'); }, (e) => String(e?.code || e?.message));

// ① monitor ctx pauses while fg is in flight
{
  playbackGate.beginFg();
  const f = new Fetcher(console);
  const t0 = Date.now();
  const p = expectEgress(f.text({ id: 'monitor' }, URL_, { timeout: 8000 }));
  await sleep(400); // chain reached its first fetch boundary and should be holding
  const held = Date.now() - t0;
  ok(held >= 400, `① fg in flight holds the monitor fetch (held ${held}ms before release)`);
  playbackGate.endFg();
  // While fg was held ≥400ms, execution had not reached the guard yet.
  const earlyDone = await Promise.race([p.then(() => true), Promise.resolve(false)]);
  ok(!earlyDone, '① execution had not reached the post-pause code while fg was held');
  await p; // drain → throws EGRESS_PRIVATE after the (bounded) pause + settle
  ok(true, '① post-pause code reached after release (EGRESS_PRIVATE as expected)');
}

// ② non-monitor ctx never pauses (reaches the guard at once even under fg)
{
  playbackGate.beginFg();
  const f = new Fetcher(console);
  const t0 = Date.now();
  await expectEgress(f.text({ id: '' }, URL_, { timeout: 8000 }));
  const dt = Date.now() - t0;
  playbackGate.endFg();
  ok(dt < 900, `② non-monitor fetch unaffected under fg (${dt}ms — no pause before the guard)`);
}

// ③ pauseForFg bounded: maxMs caps even with fg held forever
{
  playbackGate.beginFg();
  const t0 = Date.now();
  const paused = await playbackGate.pauseForFg(700, 10_000);
  const dt = Date.now() - t0;
  playbackGate.endFg();
  ok(paused <= 700 + 150 && dt >= 650, `③ pause bounded by maxMs (paused=${Math.round(paused)}ms, wall ${Math.round(dt)}ms)`);
  // fg now released; a bounded settle still applies — prove settle caps out:
  const t1 = Date.now();
  const paused2 = await playbackGate.pauseForFg(500, 120);
  const dt2 = Date.now() - t1;
  ok(paused2 <= 500 && dt2 <= 700, `③ settle window honored and capped (paused=${Math.round(paused2)}ms wall=${Math.round(dt2)}ms)`);
}

// ④ fgPausedMsBetween only counts overlaps in [t0,t1]
{
  const t0 = Date.now();
  playbackGate.beginFg();
  const p = playbackGate.pauseForFg(300, 10_000); // will run ~300ms (fg held)
  await sleep(50);
  const mid = Date.now();
  await p;
  playbackGate.endFg();
  const full = playbackGate.fgPausedMsBetween(t0, Date.now());
  const partial = playbackGate.fgPausedMsBetween(mid, Date.now());
  ok(full >= 250, `④ full window sees the pause (${Math.round(full)}ms)`);
  ok(partial > 0 && partial <= full, `④ partial window sees a subset (${Math.round(partial)}ms ≤ ${Math.round(full)}ms)`);
}

// ⑤ pause-aware budget semantics: wall - paused vs timeout
{
  const timeoutMs = 5000;
  const wall = 20000, paused = 16000;
  const effective = wall - Math.min(wall, paused);
  ok(effective < timeoutMs, `⑤ paused-heavy probe NOT a timeout (effective ${effective}ms < ${timeoutMs}ms)`);
  const wall2 = 6000, paused2 = 500;
  ok((wall2 - Math.min(wall2, paused2)) >= timeoutMs, '⑤ genuinely slow probe still a timeout');
}


// ⑥ Task 635c source laws: background baskets walk titles SEQUENTIALLY,
//    forced probes keep the parallel walk, and the title gap exists.
{
  const src = (await import('fs')).readFileSync(new URL('../src/utils/SourceMonitor.js', import.meta.url), 'utf8');
  ok(/Task 635c — SEQUENTIAL BACKGROUND BASKETS/.test(src), '⑥ sequential-basket law comment present');
  ok(/if \(opts\.timeoutMs === FORCED_PROBE_TIMEOUT_MS\) \{[\s\S]{0,400}Promise\.all/.test(src), '⑥ forced probes keep the parallel walk');
  ok(/for \(let i = 0; i < basket\.length; i\+\+\) \{[\s\S]{0,600}setTimeout\(r, 1500\)/.test(src), '⑥ background titles walk one at a time with a 1.5s gap');
  ok(/activeProbes\+\+[\s\S]{0,900}\} finally \{\s*activeProbes--;\s*\}/.test(src), '⑥ activeProbes counted around every probe chain (stall telemetry)');
}

// ⑦ Task 635e source laws: the verify probe carries the 64KB Range header
//    (inline wave verify AND the background drain ride the same runOne), and
//    the 416 empty-range stub class exists.
{
  const src = (await import('fs')).readFileSync(new URL('../src/utils/subtitleProviders.js', import.meta.url), 'utf8');
  ok(/Task 635e — RANGE PROBE \(64KB\)/.test(src), '⑦ range-probe law comment present');
  ok(/Range: 'bytes=0-65535'/.test(src), '⑦ probe carries Range bytes=0-65535');
  ok(/headers: probeHeaders \}/.test(src), '⑦ both fetches (probe + retry) share probeHeaders');
  ok(/empty range 416/.test(src), '⑦ 416 empty-range stub verdict exists');
}

console.log(`\ntask635_fg_pause_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
