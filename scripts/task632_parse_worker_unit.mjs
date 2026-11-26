#!/usr/bin/env node
// Task 632 round-2 unit floor — the subtitle PARSE WORKER.
// Verifies:
//   A. The worker path parses every payload class the materialize pipeline
//      feeds it (plain SRT, gzipped SRT, ZIP with SRT) with output
//      BYTE-IDENTICAL to the in-process sync fallback.
//   B. The honest-null classes survive: HTML 404/502 page, garbage, empty.
//   C. The loop stays RESPONSIVE during a monster parse (the whole point —
//      an 8MB SRT normalized in the worker must not stall the event loop;
//      measured vs the sync path which blocks it completely).
//   D. Source-text laws: worker file carries the same bounds (8MB gzip cap,
//      zip filter law, HTML sniff), parent has the recycle law (no sync
//      re-parse on worker error, sync only on broken/unavailable).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import url from 'node:url';
import { gzipSync, zipSync, strToU8 } from 'fflate';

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

const eng = await import(`${ROOT}/src/utils/subtitleProviders.js`);
const bytesToVtt = eng.__bytesToVttForTest;
const bytesToVttSync = eng.__bytesToVttSyncForTest;
const workerState = eng.__parseWorkerStateForTest;

const SRT = '1\n00:00:01,000 --> 00:00:02,500\nHello from the worker test\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond cue\n\n';
const mkSrtBytes = () => Buffer.from(SRT, 'utf8');

console.log('A. worker parses every payload class (== sync output)');
await t('plain SRT → VTT, byte-identical to sync', async () => {
  const a = await bytesToVtt('test', mkSrtBytes());
  const b = await bytesToVttSync('test', mkSrtBytes());
  assert.ok(a && a.startsWith('WEBVTT'), 'worker produced VTT');
  assert.equal(a, b, 'worker output === sync output');
});
await t('gzipped SRT → VTT, byte-identical to sync', async () => {
  const gz = Buffer.from(gzipSync(strToU8(SRT)));
  const a = await bytesToVtt('test', gz);
  const b = await bytesToVttSync('test', gz);
  assert.ok(a && a.startsWith('WEBVTT'), 'worker gunzipped + parsed');
  assert.equal(a, b, 'worker output === sync output');
});
await t('ZIP pack (SRT inside) → VTT, byte-identical to sync', async () => {
  const z = Buffer.from(zipSync({ 'movie.en.srt': strToU8(SRT), 'junk.txt': strToU8('x') }));
  const a = await bytesToVtt('test', z);
  const b = await bytesToVttSync('test', z);
  assert.ok(a && a.startsWith('WEBVTT'), 'worker extracted + parsed');
  assert.equal(a, b, 'worker output === sync output');
});
await t('worker actually spawned (not silently sync)', async () => {
  const st = workerState();
  assert.equal(st.broken, false, 'worker must not be marked broken');
  assert.equal(st.alive, true, 'worker handle alive');
});

console.log('B. honest-null classes survive the worker');
await t('HTML 404/502 page → null (Task-317 guard inside worker)', async () => {
  const html = Buffer.from('<!doctype html><html><head><title>502</title></head><body>@font-face{}</body></html>', 'utf8');
  assert.equal(await bytesToVtt('test', html), null);
});
await t('binary garbage → null', async () => {
  assert.equal(await bytesToVtt('test', Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07])), null);
});
await t('gzip bomb → null (bounded, no OOM)', async () => {
  const bomb = Buffer.from(gzipSync(strToU8('A'.repeat(64 * 1024 * 1024)), { level: 9 }));
  assert.equal(await bytesToVtt('test', bomb), null);
});

console.log('C. the loop stays responsive during a monster parse');
await t('8MB SRT parsed in the worker: loop lag stays small (sync path blocks it)', async () => {
  const big = Buffer.from('1\n00:00:01,000 --> 00:00:02,500\nthe quick brown fox jumps over the lazy dog\n\n'.repeat(8 * 1024 * 1024 / 76));
  // SYNC baseline: measure loop lag while the sync parse runs
  let maxLagSync = 0; let prev = Date.now();
  const ivS = setInterval(() => { const now = Date.now(); maxLagSync = Math.max(maxLagSync, now - prev - 15); prev = now; }, 15);
  const p = bytesToVttSync('test', big);
  await p;
  clearInterval(ivS);
  // WORKER: same bytes, loop must stay free
  let maxLagW = 0; prev = Date.now();
  const ivW = setInterval(() => { const now = Date.now(); maxLagW = Math.max(maxLagW, now - prev - 15); prev = now; }, 15);
  const a = await bytesToVtt('test', big);
  clearInterval(ivW);
  assert.ok(a && a.startsWith('WEBVTT'), 'worker parsed the monster');
  const syncOut = await bytesToVttSync('test', big);
  assert.equal(a, syncOut, 'monster output identical');
  assert.ok(maxLagW < Math.max(200, maxLagSync * 0.5), `worker loop lag ${maxLagW}ms must stay well under sync ${maxLagSync}ms`);
});

console.log('D. source-text laws');
const provSrc = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
const workerSrc = readFileSync(path.join(ROOT, 'src/utils/subParseWorker.cjs'), 'utf8');
await t('worker carries the same bounds (8MB gzip cap + zip filter + HTML sniff)', () => {
  assert.ok(workerSrc.includes('maxOutputLength: 8 * 1024 * 1024'), 'gzip bomb bound preserved');
  assert.ok(workerSrc.includes('extractSubtitleFromZip'), 'zip law rides the existing extractor (filter intact)');
  assert.ok(workerSrc.includes('window\\.location\\s*='), 'HTML sniff preserved');
  assert.ok(workerSrc.includes('normalizeToVtt'), 'same production converter');
});
await t('worker errors are honest misses — NO sync re-parse of the same bytes', () => {
  const bt = provSrc.slice(provSrc.indexOf('async function bytesToVtt('), provSrc.indexOf('function bytesToVttSync') > 0 ? provSrc.indexOf('// Resolve the API keys' ) : undefined);
  assert.ok(bt.includes('return null; // honest miss'), 'worker error → honest null');
});
await t('sync fallback only for a permanently unavailable worker', () => {
  const bt = provSrc.slice(provSrc.indexOf('async function bytesToVtt('), provSrc.indexOf('// Resolve the API keys'));
  assert.ok(bt.includes('if (!parseWorkerBroken)'), 'broken gate present');
  assert.ok(bt.includes('return await bytesToVttSync(provider, bytes)'), 'sync path reachable only after the gates');
});
await t('parse wall env-overridable (SUBS_PARSE_WALL_MS, 4s floor, 15s default)', () => {
  assert.ok(provSrc.includes('SUBS_PARSE_WALL_MS'));
  assert.ok(provSrc.includes("parseInt(process.env.SUBS_PARSE_WALL_MS, 10) || 15_000"));
  assert.ok(provSrc.includes('Math.max(4000'));
});

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
process.exit(0);
