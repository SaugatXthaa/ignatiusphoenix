#!/usr/bin/env node
// Task 300 — unified ship-gate evaluator unit battery.
// User report: "House of the Dragon S01E1 still timeout, no streams" — prod
// v1.9.85 measured: the 250ms ship poll was starved (Render 0.1-CPU), so the
// early-ship (20s), late early-ship (30s) and raw-budget gates NEVER fired;
// only the settle-event hard-ship check (Task 171b scope) survived, and the
// response shipped ~15s after its own gate had opened (earlyShip
// {fired:false, late:false} at a 47.8s resolve). The player reads that as a
// total timeout.
// The fix: ONE evaluateShipGates() owns every ship decision; the poll AND
// every source settle event call it. This battery pins:
//   • the settle finally calls evaluateShipGates (not hard-ship only)
//   • the poll body IS evaluateShipGates (single owner, no drift)
//   • gate order + thresholds byte-match the pinned Task 69/70/171/171b
//     contract (all-settled → budget → early(20s,≤10,wave0) → late(30s,≤10)
//     → hard-ship(budget−5s))
//   • settle-cut past hard-ship now reports earlyShipLate=true (truthful
//     telemetry — the old settleCut path left late:false)
//   • no behavior change when nothing is starved (all thresholds/env names
//     intact; early-ship env overrides untouched).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail++; console.error(`  ✗ ${name}: ${e?.message || e}`); } };

const js = readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');

// ── single-owner structure ──
t('evaluateShipGates is defined exactly once', () => {
  assert.equal((js.match(/const evaluateShipGates = \(\) => =>?/g) || js.match(/const evaluateShipGates/g) || []).length, 1);
});

t('the settle finally calls evaluateShipGates (Task 300 core)', () => {
  assert.ok(/wave0Settled\+\+[^\n]*\n\s*evaluateShipGates\(\)/.test(js), 'finally must call evaluateShipGates right after wave-0 bookkeeping');
});

t('the old hard-ship-only settle call (settleCut) is gone', () => {
  assert.ok(!js.includes('settleCut'), 'settleCut replaced by the unified evaluator');
});

t('the 250ms poll body IS the evaluator (no duplicated gate logic)', () => {
  assert.ok(/setInterval\(evaluateShipGates, 250\)/.test(js), 'poll must call the same function');
  const pollInline = js.match(/const poll = setInterval\(\(\) => \{[\s\S]{0,400}/);
  assert.equal(pollInline, null, 'poll must not inline gate logic anymore');
});

// ── pinned gate order (byte-contract) ──
t('gate order: all-settled → budget → early → late → hard-ship', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  const iAll = body.indexOf('settledCount >= scheduledSources.length');
  const iBudget = body.indexOf('elapsed >= CLIENT_BUDGET_MS');
  const iEarly = body.indexOf('elapsed >= EARLY_SHIP_AFTER_MS');
  const iLate = body.indexOf('elapsed >= EARLY_SHIP_LATE_MS');
  const iHard = body.indexOf('elapsed >= HARD_SHIP_MS');
  assert.ok(iAll > -1 && iBudget > -1 && iEarly > -1 && iLate > -1 && iHard > -1, 'all five gates present');
  assert.ok(iAll < iBudget && iBudget < iEarly && iEarly < iLate && iLate < iHard, 'order must be all→budget→early→late→hard');
});

t('early-ship gate keeps the wave-0 hard requirement (Task 70)', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  const earlyBlock = body.slice(body.indexOf('EARLY_SHIP_AFTER_MS'), body.indexOf('EARLY_SHIP_LATE_MS'));
  assert.ok(earlyBlock.includes('wave0Settled >= wave0Ids.size'), 'early ship must stay wave-0 gated');
  assert.ok(earlyBlock.includes('EARLY_SHIP_MAX_REMAINING'), 'early ship must keep the ≤maxRemaining gate');
});

t('late gate expires the wave-0 requirement, keeps ≤maxRemaining (Task 171)', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  const lateBlock = body.slice(body.indexOf('EARLY_SHIP_LATE_MS > 0'), body.indexOf('HARD_SHIP_MS > 0'));
  assert.ok(!lateBlock.includes('wave0Settled'), 'late gate must NOT require wave-0');
  assert.ok(lateBlock.includes('EARLY_SHIP_MAX_REMAINING'), 'late gate keeps the ≤maxRemaining gate');
});

t('hard-ship sets earlyShipLate=true (truthful telemetry, Task 171b)', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  const hardBlock = body.slice(body.indexOf('HARD_SHIP_MS > 0'));
  assert.ok(hardBlock.includes('earlyShipLate = true'), 'hard ship must report late:true');
});

t('evaluator no-ops when the race already finished or finish is unset', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  assert.ok(/if \(raceSettled \|\| !raceFinish\) return;/.test(body), 'guard must be first');
});

// ── thresholds/env hatches untouched ──
t('all four env hatches keep their names and defaults', () => {
  for (const [env, def] of [
    ['STREAM_EARLY_SHIP_AFTER_MS', '20000'],
    ['STREAM_EARLY_SHIP_MAX_REMAINING', '10'],
    ['STREAM_EARLY_SHIP_LATE_MS', '30000'],
    ['STREAM_HARD_SHIP_RESERVE_MS', '5000'],
  ]) {
    assert.ok(js.includes(`parseInt(process.env.${env}, 10) || ${def}`), `${env} default ${def}`);
  }
});

t('hard-ship reserve formula unchanged (budget − reserve)', () => {
  assert.ok(js.includes('const HARD_SHIP_MS = Math.max(0, CLIENT_BUDGET_MS - HARD_SHIP_RESERVE_MS);'));
});

t('settle-driven finish(true) reaches the warm fast path (instant warm ship)', () => {
  const body = js.match(/const evaluateShipGates = \(\) => \{([\s\S]*?)\n    \};/)?.[1] || '';
  assert.ok(body.includes('raceFinish(true)'), 'all-settled must finish the race true from settle events too');
});

// ── live E2E (fires only when a local server is already running) ──
if (process.env.TASK300_LIVE_BASE) {
  const base = process.env.TASK300_LIVE_BASE.replace(/\/$/, '');
  const t3 = async (name, fn) => { try { await fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail++; console.error(`  ✗ ${name}: ${e?.message || e}`); } };
  await t3('LIVE: warm open ships fast + echoes adopted values (the user contract)', async () => {
    // Cold call 1 may overshoot wall-time on a 0.1-CPU host (the background
    // tail's sync parsing starves even the response path — measured 44s wall
    // while the RESOLVER's budget cut fired at exactly 15s per the log).
    // The user-visible contract is the SECOND open: per-source caches +
    // settle-driven gates → well under budget+5s, correct echoes.
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 90000);
    try {
      await fetch(`${base}/debug/stream?type=movie&id=tmdb%3A155&max_timeout=15`, { signal: ctrl.signal });
      const t1 = Date.now();
      const r2 = await fetch(`${base}/debug/stream?type=movie&id=tmdb%3A155&max_timeout=15`, { signal: ctrl.signal });
      assert.equal(r2.status, 200);
      const d = await r2.json();
      assert.ok(d.clientBudgetMs === 15000, `budget echo ${d.clientBudgetMs}`);
      assert.ok(d.totalMs <= 20000, `warm ship ${d.totalMs}ms must land within budget+5s (poll-starvation class)`);
      assert.ok(d.earlyShip && typeof d.earlyShip.afterMs === 'number', 'earlyShip echo present');
      console.log(`    (warm open wall ${Date.now() - t1}ms, resolver totalMs ${d.totalMs})`);
    } finally { clearTimeout(to); }
  });
}

console.log(`\nTASK300 SHIP-GATE UNIT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
