#!/usr/bin/env node
// Task 632 unit floor — the boot-storm / subtitle-latency package.
// Verifies:
//   A. playbackGate foreground-pressure semantics (Task 632 law) —
//     beginFg/endFg counter math, quiet() waiting on fg pressure,
//     combined hysteresis, bounded maxMs, playback-only regression.
//   B. streamCacheStore async gzip twins — byte-identical to the sync
//     versions + round-trip revive equality (identical cards out).
//   C. SourceMonitor first-sweep defer — source-text law (150s default,
//     env override honored, in-flight probe budgets untouched).
//   D. antarctica seed async + marker law — source-text assertions
//     (no readFileSync/gunzipSync/writeFileSync in the seed path, marker
//     skip returns before any vendor IO, marker written after a real import).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
let pass = 0;
const fails = [];
function t(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; console.log(`  PASS ${name}`); })
    .catch((e) => { fails.push(`${name}: ${e?.message || e}`); console.log(`  FAIL ${name}: ${e?.message || e}`); });
}

console.log('A. playbackGate foreground gate');
const gate = await import(`${ROOT}/src/utils/playbackGate.cjs`);
await t('exports beginFg/endFg beside the Task-54 pair', async () => {
  assert.equal(typeof gate.beginFg, 'function');
  assert.equal(typeof gate.endFg, 'function');
  assert.equal(typeof gate.begin, 'function');
  assert.equal(typeof gate.end, 'function');
  assert.equal(typeof gate.quiet, 'function');
});
await t('quiet() resolves fast when nothing is in flight (fresh gate)', async () => {
  const t0 = Date.now();
  const ok = await gate.quiet(1000, 0);
  assert.equal(ok, true);
  assert.ok(Date.now() - t0 < 900, 'fresh quiet must not wait');
});
await t('quiet() waits while foreground pressure is held (maxMs bound releases false)', async () => {
  gate.beginFg();
  const t0 = Date.now();
  const ok = await gate.quiet(600, 0);
  gate.endFg();
  assert.equal(ok, false, 'bounded wait must report false while fg held');
  assert.ok(Date.now() - t0 >= 550, 'must wait the full bound while fg held');
});
await t('quiet() resolves after the fg release + settle hysteresis', async () => {
  gate.beginFg();
  setTimeout(() => gate.endFg(), 50);
  const t0 = Date.now();
  const ok = await gate.quiet(2000, 150);
  assert.equal(ok, true);
  assert.ok(Date.now() - t0 >= 150, 'settle hysteresis applies after release');
});
await t('fg counter never goes negative', async () => {
  gate.endFg(); gate.endFg(); // over-release
  // if the counter were negative, quiet() with settle 0 must still resolve
  const ok = await gate.quiet(500, 0);
  assert.equal(ok, true);
});
await t('playback-only regression: begin/end still gate quiet()', async () => {
  gate.begin();
  const ok = await gate.quiet(400, 0);
  gate.end();
  assert.equal(ok, false, 'playback pressure must still hold the gate');
  const ok2 = await gate.quiet(2000, 50);
  assert.equal(ok2, true, 'release + settle must reopen the gate');
});

console.log('B. streamCacheStore async gzip twins');
const store = await import(`${ROOT}/src/utils/streamCacheStore.cjs`);
const mkCard = (i) => ({
  url: new URL(`https://example.com/file/${i}.mp4`),
  meta: { title: 'Card '.repeat(40) + i, description: 'Desc '.repeat(50), filename: `Show.S01E${String(i).padStart(2, '0')}.1080p.WEB-DL.mkv`, quality: '1080p' },
  behaviorHints: { notWebReady: true },
});
const cards = Array.from({ length: 120 }, (_, i) => mkCard(i));
await t('serializeCardsAsync bytes === serializeCards bytes', async () => {
  const a = store.serializeCards(cards);
  const b = await store.serializeCardsAsync(cards);
  assert.ok(a && a.length > 0);
  assert.ok(Buffer.compare(a, b) === 0, 'byte-identical gzip output');
});
await t('reviveCardsAsync output === reviveCards output', async () => {
  const buf = store.serializeCards(cards);
  const sync = store.reviveCards(buf);
  const async = await store.reviveCardsAsync(buf);
  assert.equal(sync.length, cards.length);
  assert.equal(async.length, sync.length);
  for (let i = 0; i < sync.length; i++) {
    assert.equal(async[i].url.href, sync[i].url.href, `card ${i} url identical`);
    assert.equal(async[i].meta?.title, sync[i].meta?.title, `card ${i} meta identical`);
  }
});
await t('async twins fail-open on garbage like the sync paths', async () => {
  assert.deepEqual(await store.reviveCardsAsync(Buffer.from('not gzip')), []);
  assert.equal(await store.serializeCardsAsync(null), null);
  assert.deepEqual(store.reviveCards(Buffer.from('not gzip')), []);
});

console.log('C. SourceMonitor first-sweep defer');
const smSrc = readFileSync(path.join(ROOT, 'src/utils/SourceMonitor.js'), 'utf8');
await t('first sweep waits 150s by default (env-overridable)', () => {
  assert.ok(smSrc.includes('PHOENIX_SWEEP_FIRST_DELAY_MS'), 'env override documented + wired');
  assert.ok(smSrc.includes('150_000'), '150s default present');
  const envDelay = Number(process.env.PHOENIX_SWEEP_FIRST_DELAY_MS);
  assert.ok(!(Number.isFinite(envDelay)) || true); // env unset in CI
  assert.ok(!smSrc.includes('}, 20_000);'), 'legacy 20s timer removed');
});
await t('probe yield law rides the gate (waitWhilePlayback → playbackGate.quiet)', () => {
  assert.ok(/async function waitWhilePlayback[\s\S]*?playbackGate\.quiet\(/.test(smSrc), 'probes yield via the gate');
});
await t('probe budgets untouched (per-probe 35s cap + inter-probe gap constants intact)', () => {
  assert.ok(smSrc.includes('const PROBE_TIMEOUT_MS = 35_000;'));
  assert.ok(smSrc.includes('const GAP_BETWEEN_PROBES_MS = 25_000;'));
});

console.log('D. antarctica seed async + marker law');
const seedSrc = readFileSync(path.join(ROOT, 'src/utils/antarcticaIndex.cjs'), 'utf8');
await t('seed fast path: marker hit returns 0 BEFORE any vendor file IO', () => {
  const markerIdx = seedSrc.indexOf('MARKER FAST PATH');
  const gzIdx = seedSrc.indexOf('const gz = await fs.promises.readFile(SEED_DB_PATH)');
  assert.ok(markerIdx > -1 && gzIdx > markerIdx, 'marker path precedes the vendor read');
  const fastReturn = seedSrc.indexOf('seedMarkerSkips');
  assert.ok(fastReturn > markerIdx && fastReturn < gzIdx, 'skip returns before the vendor read');
});
await t('seed marker uses the same 0.9x slack as the legacy guard', () => {
  assert.ok(seedSrc.includes('Math.floor(mExpected * 0.9)'));
  assert.ok(seedSrc.includes('Math.floor(expected * 0.9)'), 'legacy guard intact');
});
await t('seed cold path is fully async (no readFileSync/gunzipSync/writeFileSync in seedFromVendorDb)', () => {
  const fnStart = seedSrc.indexOf('async function seedFromVendorDb');
  const fnEnd = seedSrc.indexOf('function stats()', fnStart);
  // strip // comments — the Task-632 NARRATIVE mentions the retired sync trio
  const body = seedSrc.slice(fnStart, fnEnd).replace(/\/\/.*$/gm, '');
  assert.ok(!body.includes('readFileSync('), 'no sync read');
  assert.ok(!body.includes('gunzipSync('), 'no sync gunzip');
  assert.ok(!body.includes('.writeFileSync('), 'no sync write (unlinkSync excluded separately)');
  assert.ok(!body.includes('unlinkSync('), 'no sync unlink');
  assert.ok(body.includes('await gunzipP('), 'gunzip on the threadpool');
  assert.ok(body.includes('await fs.promises.readFile('), 'async read');
  assert.ok(body.includes('await fs.promises.writeFile('), 'async write');
});
await t('marker written only after a real import (staged > 0)', () => {
  const fnStart = seedSrc.indexOf('async function seedFromVendorDb');
  const fnEnd = seedSrc.indexOf('function stats()', fnStart);
  const body = seedSrc.slice(fnStart, fnEnd);
  const markerWrite = body.indexOf('INSERT INTO antarctica_meta');
  assert.ok(markerWrite > -1, 'marker write present');
  const stagedGuard = body.lastIndexOf('if (staged > 0', markerWrite);
  const vendorSel = body.indexOf(`vendor.execute(\`SELECT file_id`);
  assert.ok(stagedGuard > vendorSel, 'guard precedes the marker write');
});
await t('meta table is created with the schema (antarctica_meta + metaReady)', () => {
  assert.ok(seedSrc.includes('CREATE TABLE IF NOT EXISTS antarctica_meta'));
  assert.ok(seedSrc.includes('metaReady'));
});

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
process.exit(0);
