#!/usr/bin/env node
// Task 656 unit floor — THE SWEEP IS SUBMISSIVE TO ACTIVE USER SESSIONS.
// Drives the REAL playbackGate (beginFg/endFg) against the REAL
// waitWhilePlayback export and proves the measured A/B fix:
//   A. IDLE-FAST law: with zero foreground pressure (fresh process), the
//      sweep start-gate resolves immediately — idle sweeps keep their pace.
//   B. DEFER law: while a foreground request is in flight (fgPressure>0),
//      the gate defers until its bounded cap — probes never start INTO a
//      live session (the A/B: 0-5 cards during sweeps vs 105 idle).
//   C. QUIET-START law: after the foreground release, the gate starts after
//      the genuine 10s settle — the Task-632 hysteresis is unchanged.
//   D. BOUNDARY law: the sequential-basket title air is a bounded
//      foreground pause (pauseForFg 20s/5s): deferred under pressure,
//      immediate-ish when settled.
//   E. CAP constants: 10 min background / 5 min forced defaults, and the
//      source wires them (forced site uses FORCED_USER_YIELD_MS, background
//      site uses the default cap, basket uses pauseForFg(20_000, 5_000)).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const gate = await import(path.join(ROOT, 'src/utils/playbackGate.cjs'));
const mon = await import(path.join(ROOT, 'src/utils/SourceMonitor.js'));
const { waitWhilePlayback, SWEEP_USER_YIELD_MS, FORCED_USER_YIELD_MS } = mon;
const { beginFg, endFg } = gate;

const wall = async (fn) => { const t0 = Date.now(); await fn(); return Date.now() - t0; };
let pass = 0;

// ── A. IDLE-FAST (must run first: settledAt=0 in a fresh process) ──
{
  const ms = await wall(() => waitWhilePlayback(20_000));
  assert.ok(ms < 1000, `idle gate must resolve immediately, took ${ms}ms`);
  console.log(`A. idle-fast: ${ms}ms (<1000) ✓`);
  pass++;
}

// ── B. DEFER under continuous foreground pressure ──
{
  beginFg(); // a user round is in flight and never releases during the window
  const ms = await wall(() => waitWhilePlayback(1500));
  endFg();
  assert.ok(ms >= 1400 && ms <= 2600, `defer must ride to the cap (~1500ms), took ${ms}ms`);
  console.log(`B. defer under pressure: ${ms}ms (cap 1500) ✓`);
  pass++;
}

// ── C. QUIET-START after the release (genuine 10s settle) ──
{
  const ms = await wall(() => waitWhilePlayback(20_000));
  assert.ok(ms >= 9500 && ms <= 15000, `quiet start must land at the 10s settle, took ${ms}ms`);
  console.log(`C. quiet start: ${ms}ms (10s settle) ✓`);
  pass++;
}

// ── D. title-boundary pause: bounded under pressure, fast when settled ──
{
  beginFg();
  const held = await wall(() => gate.pauseForFg(800, 200));
  assert.ok(held >= 700 && held <= 1600, `boundary must hold to its cap under pressure (~800ms), took ${held}ms`);
  endFg();
  const free = await wall(() => gate.pauseForFg(800, 200));
  assert.ok(free < 700, `boundary must release fast when settled, took ${free}ms`);
  console.log(`D. boundary: held=${held}ms (cap 800) / free=${free}ms (<700) ✓`);
  pass++;
}

// ── E. cap constants + source wiring ──
{
  assert.equal(SWEEP_USER_YIELD_MS, 10 * 60_000, `background sweep yield default must be 10 min`);
  assert.equal(FORCED_USER_YIELD_MS, 5 * 60_000, `forced sweep yield default must be 5 min`);
  const src = readFileSync(path.join(ROOT, 'src/utils/SourceMonitor.js'), 'utf8');
  assert.ok(src.includes('await waitWhilePlayback();'), 'background sweep site must use the default (10 min) cap');
  assert.ok(src.includes('await waitWhilePlayback(FORCED_USER_YIELD_MS);'), 'forced sweep site must use the 5 min cap');
  assert.ok(src.includes('pauseForFg(20_000, 5_000)'), 'basket title boundary must use the bounded fg pause');
  assert.ok(!src.includes('waitWhilePlayback(10_000)'), 'the old 10s forced cap must be gone');
  console.log(`E. caps: bg=${SWEEP_USER_YIELD_MS}ms forced=${FORCED_USER_YIELD_MS}ms + wiring ✓`);
  pass++;
}

console.log(`\ntask656_sweep_yield_unit: ${pass}/5 PASS`);
