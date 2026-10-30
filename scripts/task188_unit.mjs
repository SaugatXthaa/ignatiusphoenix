#!/usr/bin/env node
// Task 188 — unit suite for the LONG-WINDOW FLUCTUATION TRACKING extension
// of the Task 98 SourceMonitor:
//   1. summarizeHistory() pure-contract (empty / uniform / alternating / trim)
//   2. real probeSource() calls append to the ring; trim at HISTORY_MAX (480)
//   3. getMonitorStatus().providers[].stability surfaces the summary
//   4. getMonitorHistory() full dump + single-source filter (404 contract)
// Network-free: fake sources with scripted handleInternal outcomes.

import assert from 'assert';
import {
  summarizeHistory,
  probeSource,
  getMonitorStatus,
  getMonitorInfo,
  getMonitorHistory,
} from '../src/utils/SourceMonitor.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e?.message || e}`); }
};
const tAsync = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e?.message || e}`); }
};

// ── 1. summarizeHistory pure contract ──
t('summarizeHistory: empty → honest nulls, zero samples', () => {
  const s = summarizeHistory([]);
  assert.deepStrictEqual(s, { uptimePct: null, flips: null, samples: 0, windowFrom: null, windowTo: null });
  const s2 = summarizeHistory(undefined);
  assert.strictEqual(s2.samples, 0);
});

t('summarizeHistory: uniform up → 100% uptime, 0 flips', () => {
  const h = Array.from({ length: 5 }, (_, i) => ({ s: i, v: 'up', n: 3, ms: 100, at: `t${i}`, k: 'b' }));
  const s = summarizeHistory(h);
  assert.strictEqual(s.uptimePct, 100);
  assert.strictEqual(s.flips, 0);
  assert.strictEqual(s.samples, 5);
  assert.strictEqual(s.windowFrom, 't0');
  assert.strictEqual(s.windowTo, 't4');
});

t('summarizeHistory: alternating 8 → 50% uptime, 7 flips', () => {
  const h = Array.from({ length: 8 }, (_, i) => ({ s: i, v: i % 2 ? 'down' : 'up', n: i % 2 ? 0 : 3, ms: 1, at: `t${i}`, k: 'b' }));
  const s = summarizeHistory(h);
  assert.strictEqual(s.uptimePct, 50);
  assert.strictEqual(s.flips, 7);
});

t('summarizeHistory: rounding to 1 decimal (1/3 up → 33.3)', () => {
  const h = [{ v: 'up' }, { v: 'down' }, { v: 'down' }];
  assert.strictEqual(summarizeHistory(h).uptimePct, 33.3);
});

// ── 2. real probeSource drives the ring ──
const mkSource = (script) => ({
  id: 't188fake',
  label: 'Task188 Fake',
  handleInternal: async () => {
    const step = script.shift();
    if (step === 'up') return [{ url: 'x' }, { url: 'y' }, { url: 'z' }];
    if (step === 'empty') return [];
    throw new Error('boom');
  },
});
const PROBE = { raw: 'tt1375666', label: 'Inception' };

await tAsync('probeSource: up → history entry v=up, n=3, status up', async () => {
  const src = mkSource(['up']);
  const ok = await probeSource(src, PROBE);
  assert.strictEqual(ok, true);
  const p = getMonitorStatus().providers.t188fake;
  assert.strictEqual(p.status, 'up');
  assert.strictEqual(p.totalStreamsFound, 3);
  assert.strictEqual(p.stability.samples, 1);
  assert.strictEqual(p.stability.uptimePct, 100);
  assert.strictEqual(p.stability.flips, 0);
});

await tAsync('probeSource: down (error) → flips counter increments across verdict change', async () => {
  mkSource(['down']).handleInternal = async () => { throw new Error('boom'); };
  const src = { id: 't188fake', label: 'Task188 Fake', handleInternal: async () => { throw new Error('boom'); } };
  const ok = await probeSource(src, PROBE);
  assert.strictEqual(ok, false);
  const p = getMonitorStatus().providers.t188fake;
  assert.strictEqual(p.status, 'down');
  assert.strictEqual(p.stability.samples, 2);
  assert.strictEqual(p.stability.flips, 1); // up → down transition
  assert.strictEqual(p.stability.uptimePct, 50);
});

await tAsync('probeSource: ring trim at HISTORY_MAX — 481 samples → 480 kept, flips preserved', async () => {
  // alternate up/down 481 times: 240-241 ups. Each call is a microtask — fast.
  const src = {
    id: 't188trim',
    label: 'Task188 Trim',
    handleInternal: async () => (next = !next) ? [{ url: 'x' }] : [],
  };
  let next = false;
  for (let i = 0; i < 481; i++) await probeSource(src, PROBE);
  const info = getMonitorInfo();
  assert.strictEqual(info.historyMax, 480);
  const h = getMonitorHistory('t188trim');
  assert.strictEqual(h.history.length, 480, 'ring must be bounded at 480');
  assert.strictEqual(h.stability.samples, 480);
  assert.strictEqual(h.stability.flips, 479, 'strict alternation → every step is a flip');
  // uptime over the RETAINED window: 240 up / 480 kept
  assert.strictEqual(h.stability.uptimePct, 50);
  // window timestamps: last sample == the most recent probe
  assert.ok(h.stability.windowTo && h.stability.windowFrom <= h.stability.windowTo);
});

// ── 3/4. payload surfacing ──
t('getMonitorStatus providers expose stability; getMonitorHistory dump shape', () => {
  const p = getMonitorStatus().providers.t188trim;
  assert.ok(p && p.stability && p.stability.samples === 480);
  const dump = getMonitorHistory();
  assert.ok(dump.providers.t188trim && dump.providers.t188trim.history.length === 480);
  assert.ok(dump.historyMax === 480 && typeof dump.generatedAt === 'string');
  const one = getMonitorHistory('t188fake');
  assert.strictEqual(one.id, 't188fake');
  assert.strictEqual(one.name, 'Task188 Fake');
  assert.strictEqual(getMonitorHistory('no-such-id-xyz'), null);
});

console.log(`\ntask188_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
