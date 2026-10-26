// Task 359 — status-page accuracy fixtures (user: "status page must show
// real and correct reports for all sources — exact correct and real report").
// Offline units over the SHARED merge (mergedProviderRow) + the passive
// lastDelivery ring — the same function the live /api/status handler calls.
// No network; no monitor boot needed.
import { strict as assert } from 'assert';
import { recordSourceOutcome, getSourceStatus, mergedProviderRow } from '../src/utils/SourceStatus.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const H3 = 3 * 60 * 60 * 1000;

// ── S1: passive ring records the most recent DELIVERING outcome ──────────
t('S1 getSourceStatus.lastDelivery = most recent ok count>0 outcome in the ring', () => {
  const id = 't359s1';
  recordSourceOutcome(id, 'movie', 'ok', 0, 500);   // waiting
  recordSourceOutcome(id, 'movie', 'ok', 7, 1200);  // delivering
  recordSourceOutcome(id, 'movie', 'ok', 0, 300);   // newer zero (probe-gap class)
  const st = getSourceStatus()[id];
  assert.ok(st, 'telemetry entry exists');
  assert.ok(st.lastDelivery, 'lastDelivery present');
  assert.strictEqual(st.lastDelivery.count, 7, 'carries the DELIVERING count, not the newest zero');
  assert.strictEqual(st.lastDelivery.agoMs >= 0 && st.lastDelivery.agoMs < 60_000, true, 'freshness measured');
});

// ── S2: the core down-flip fix — monitor down + fresh real delivery → up ──
t('S2 monitor down/zero + fresh real delivery merges UP with probeZero evidence', () => {
  const id = 't359s2';
  recordSourceOutcome(id, 'movie', 'ok', 12, 2100);
  const tRow = getSourceStatus()[id];
  const m = { status: 'down', totalStreamsFound: 0, responseTimeMs: 3400, lastCheck: new Date().toISOString(), error: 'No results across 6 titles', testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'up', 'a real delivery inside the window must not read down');
  assert.strictEqual(row.probeZero, true, 'probeZero flag set');
  assert.ok(/delivered 12 streams to a real request \d+m ago/.test(row.statusNote), 'statusNote carries the real numbers: ' + row.statusNote);
  assert.strictEqual(row.error, null, 'stale down-error cleared on the upgraded row');
  assert.strictEqual(row.totalStreamsFound, 0, 'probe number NOT faked — stays probe-derived');
  assert.ok(row.lastRealDelivery && row.lastRealDelivery.count === 12, 'lastRealDelivery evidence rides the row');
});

// ── S3: monitor up + real streams → untouched (headline unchanged) ───────
t('S3 monitor up with streams is byte-identical doctrine (no note, no flag)', () => {
  const id = 't359s3';
  recordSourceOutcome(id, 'movie', 'ok', 4, 900);
  const tRow = getSourceStatus()[id];
  const m = { status: 'up', totalStreamsFound: 9, responseTimeMs: 1500, lastCheck: new Date().toISOString(), error: null, testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'up');
  assert.strictEqual(row.probeZero, false);
  assert.strictEqual(row.statusNote, null);
  assert.strictEqual(row.totalStreamsFound, 9, 'probe-derived number wins when it delivered');
  assert.ok(row.lastRealDelivery && row.lastRealDelivery.count === 4, 'real evidence still attached for the UI');
});

// ── S4: staticContent never upgrades ────────────────────────────────────
t('S4 staticContent-flagged source stays down even with fresh real delivery', () => {
  const id = 't359s4';
  recordSourceOutcome(id, 'movie', 'ok', 5, 800);
  const tRow = getSourceStatus()[id];
  const m = { status: 'down', totalStreamsFound: 0, error: 'Same content returned for different titles — results filtered', staticContent: true, testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'down', 'wrong-content is broken regardless of earlier delivery');
  assert.strictEqual(row.probeZero, false);
  assert.strictEqual(row.staticContent, true);
});

// ── S5: stale real delivery does NOT upgrade (3h freshness window) ───────
t('S5 real delivery older than the 3h window never upgrades a down verdict', () => {
  const id = 't359s5';
  recordSourceOutcome(id, 'movie', 'ok', 3, 700);
  const tRow = getSourceStatus()[id];
  // age the delivery past the window
  tRow.lastDelivery = { ...tRow.lastDelivery, agoMs: 5 * 60 * 60 * 1000 };
  tRow.cls = 'idle'; tRow.agoMs = 5 * 60 * 60 * 1000;
  const m = { status: 'down', totalStreamsFound: 0, error: 'No results across 5 titles', testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'down', 'stale evidence must not repaint');
  assert.strictEqual(row.lastRealDelivery, null, 'stale real delivery is null on the row');
});

// ── S6: 'unknown' upgrade doctrine preserved byte-for-byte ───────────────
t('S6 unknown monitor + delivering telemetry upgrades to up (Task-90 doctrine intact)', () => {
  const id = 't359s6';
  recordSourceOutcome(id, 'series', 'ok', 6, 1300);
  // let the clock tick past the pre-existing `t.agoMs &&` guard (a delivery
  // read in the SAME millisecond was never upgradable in the inline original
  // either — byte-parity doctrine; production reads always land later)
  const end = Date.now() + 5; while (Date.now() < end);
  const tRow = getSourceStatus()[id];
  const row = mergedProviderRow({ id, label: 'TestSrc' }, null, tRow, null);
  assert.strictEqual(row.status, 'up');
  assert.strictEqual(row.totalStreamsFound, 6, 'unknown-upgrade still carries the real count as streamsFound');
  assert.strictEqual(row.probeZero, false);
});

// ── S7: up-but-zero probe + fresh real delivery also upgrades ────────────
t('S7 monitor up with 0 streams + fresh real delivery → up + probeZero note', () => {
  const id = 't359s7';
  recordSourceOutcome(id, 'movie', 'ok', 8, 950);
  const tRow = getSourceStatus()[id];
  const m = { status: 'up', totalStreamsFound: 0, responseTimeMs: 2200, lastCheck: new Date().toISOString(), error: 'No results across 6 titles — re-checking next sweep', testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'up');
  assert.strictEqual(row.probeZero, true, 'the grace-window zero class surfaces the real delivery');
  assert.ok(/delivered 8 streams/.test(row.statusNote));
});

// ── S8: egress-watch override reads the RAW monitor status (unchanged) ───
t('S8 egress-watch down override still wins over the real-delivery upgrade', () => {
  const id = 't359s8';
  recordSourceOutcome(id, 'movie', 'ok', 2, 600);
  const tRow = getSourceStatus()[id];
  const m = { status: 'down', totalStreamsFound: 0, testedMovies: [], workingMovies: [] };
  const w = { cls: 'down', note: 'egress refused' };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, w);
  assert.strictEqual(row.status, 'down', 'watch verdict overrides — RAW m.status=down drives it');
});

// ── S9: waiting telemetry still never upgrades (existing doctrine) ───────
t('S9 zero-only real traffic (waiting) keeps the monitor verdict untouched', () => {
  const id = 't359s9';
  recordSourceOutcome(id, 'movie', 'ok', 0, 400);
  recordSourceOutcome(id, 'movie', 'ok', 0, 400);
  const tRow = getSourceStatus()[id];
  assert.strictEqual(tRow.lastDelivery, null, 'no delivering outcome in the ring');
  const m = { status: 'down', totalStreamsFound: 0, error: 'No results across 6 titles', testedMovies: [], workingMovies: [] };
  const row = mergedProviderRow({ id, label: 'TestSrc' }, m, tRow, null);
  assert.strictEqual(row.status, 'down', 'waiting evidence must not upgrade');
  assert.strictEqual(row.probeZero, false);
});

// ── S10: realTotals ride every row for the UI honesty line ───────────────
t('S10 realTotals (ok/zero/err counters) attach when telemetry exists', () => {
  const id = 't359s10';
  recordSourceOutcome(id, 'movie', 'ok', 3, 500);
  recordSourceOutcome(id, 'movie', 'timeout', 0, 30000);
  const tRow = getSourceStatus()[id];
  const row = mergedProviderRow({ id, label: 'TestSrc' }, null, tRow, null);
  assert.ok(row.realTotals, 'realTotals present');
  assert.strictEqual(row.realTotals.ok, 1);
  assert.strictEqual(row.realTotals.err, 1);
});

console.log(`\n═══ task359 status fixtures: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
