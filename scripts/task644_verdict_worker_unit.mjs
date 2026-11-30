#!/usr/bin/env node
// Task 644 unit floor — the subtitle VERDICT GATE moved OFF the event loop.
// The Task-643 CPU profile named the gate (contentFingerprint +
// detectLatinLanguage + detectSubLanguage) the post-642 storm blocker: it ran
// ON the main loop inside runOne's microtask chains during the sweep window.
// The fix (owner-approved): the gate moved verbatim to subVerdict.js and the
// probe bytes ride the Task-632 parse worker's NEW verify protocol
// ({id, buf, verify} → {vtt:null, verdict, fingerprint}) + an explicit
// setImmediate yield between pool candidates. Verifies:
//   A. WORKER == IN-PROCESS: the worker's verify round-trip returns the SAME
//      verdict object and the SAME fingerprint string the pre-move in-process
//      math produces, across every payload class the probe sees (UTF-8 SRT,
//      CP1252/latin1, UTF-16LE, >32KB mid-slice evidence).
//   B. PRE-MOVE BASELINE PINNED: the hand-captured 1.9.463 outputs (en keep;
//      pt→pt-br, es, ja, ru relabels; ko-claim-latin→en via the stocked law)
//      are byte-identical after the move — the math did not change.
//   C. THE SAMPLE LAW: evidence living ONLY in the mid slice (30%) is seen
//      through the wire — a head-only read would return a different verdict.
//      The fingerprint clone law (Task 320): same dialogue, different
//      timestamps → SAME fingerprint; different words → different.
//   D. THE STOCKED LAW OVER THE WIRE: a Latin-census relabel ships only when
//      the target is stocked (ko-claim → en relabels with the real catalog;
//      the same message with a catalog lacking en drops) — the catalog is
//      enforced, not decorative.
//   E. HONEST-MISS LAWS: a worker-layer error resolves null (→ the caller's
//      honest inconclusive {keep:true, throttled:true, why:'verify miss'}),
//      never a sync re-run of the math on the loop. Source laws: the verify
//      branch never touches the gzip/zip/parse pipeline; the parent keeps the
//      wall + recycle (killParseWorker on expiry), the yield between
//      candidates, and the degraded-env legacy branch (byte-identical
//      in-process math only when the worker can never exist).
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

const eng = await import(`${ROOT}/src/utils/subtitleProviders.js`);
const sv = await import(`${ROOT}/src/utils/subVerdict.js`);
const verifyOffLoop = eng.__verifyOffLoopForTest;
const workerState = eng.__parseWorkerStateForTest;
const { SUB_LANG_BY_CODE } = eng;

// ── fixtures ──────────────────────────────────────────────────────────────
const mkCues = (line) => Array.from({ length: 40 }, (_, i) =>
  `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i + 1).padStart(2, '0')},500\n${line}\n\n`).join('\n');
const EN = mkCues(`You know, I think we should get out of here. It's not right, and they won't know what happened.`);
const PT = mkCues(`Você sabe, eu acho que a gente deve sair daqui. Não tá certo, e eles não vão saber o que aconteceu, né?`);
const ES = mkCues(`¿Qué pasa? No lo sé, pero tenemos que irnos de aquí ahora mismo. Gracias, señor, muy amable.`);
const JA = mkCues(`やめてください。そんなことをしても無駄です。彼らは何が起きたのか知らないでしょうね。`);
const RU = mkCues(`Ты знаешь, я думаю, нам надо отсюда уйти. Это не правильно, и они не узнают, что случилось.`);
// CP1252-encoded Spanish (ñ=0xF1, á=0xE1, ¿=0xBF — stray-high-byte class →
// decodeSubtitleText's structural arbitration keeps latin1).
const ES_CP1252 = Buffer.from(mkCues(`¿Qué pasa? No lo sé, pero tenemos que irnos de aquí ahora mismo. Gracias, señor, muy amable.`).replace(/á/g, '\xE1').replace(/ñ/g, '\xF1').replace(/¿/g, '\xBF').replace(/é/g, '\xE9'), 'latin1');
// UTF-16LE Japanese (the BOM class).
const JA_UTF16 = Buffer.from('\uFEFF' + JA, 'utf16le');
// >32KB-class payload whose census evidence lives ONLY in the mid slice: the
// first 16384 bytes are pure timing/index lines (no latin tokens — a
// head-only read returns {keep:true} with NO relabel), and the pt-BR
// dialogue sits inside the mid window [floor(0.3·len), floor(0.3·len)+16384].
// Sizing: 560 timing lines ≈ 18.5KB head (> 16384 ✓); dialogue starts ≈18.5KB;
// total ≈ 23.4KB → midStart ≈ 7KB → mid window ≈ 7KB→23.4KB covers the
// dialogue fully ✓ (the mid slice STARTS before the head ends — the two
// windows overlap by law, exactly as runOne sampled through 1.9.463).
const HEAD_TIMING = Array.from({ length: 560 }, (_, i) =>
  `${i + 1}\n00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')},000 --> 00:59:59,500\n\n`).join('\n');
const MID_ONLY = Buffer.from(HEAD_TIMING + '\n'.repeat(64) + PT, 'utf8');
assert.ok(HEAD_TIMING.length > 16384, 'head window must be pure timing (no census evidence)');
const T = MID_ONLY.length;
const midStart = Math.floor(T * 0.3);
const dialogueStart = HEAD_TIMING.length + 64;
const overlap = Math.min(dialogueStart + Buffer.byteLength(PT), midStart + 16384) - Math.max(dialogueStart, midStart);
assert.ok(overlap >= 2048,
  `the pt-BR evidence must sit substantially inside the mid window (overlap ${overlap}B needs >= 2048B ≈ 60+ census tokens)`);
assert.ok(sv.probeSampleOf(MID_ONLY.slice(0, 16384)) !== undefined);
const headOnlyVerdict = sv.verdictForCandidate('en', sv.probeSampleOf(MID_ONLY.slice(0, 16384)), null, SUB_LANG_BY_CODE);
assert.ok(headOnlyVerdict.relabel === undefined, `head-only sample must not relabel (got ${JSON.stringify(headOnlyVerdict)})`);

// The in-process reference (the EXACT functions the worker runs, over the
// SAME shared probeSampleOf law) — equality with this is the plumbing proof.
const ref = (buf, langCode, langSet = null, stocked = SUB_LANG_BY_CODE) => {
  const sample = sv.probeSampleOf(buf);
  return {
    verdict: sv.verdictForCandidate(langCode, sample, langSet, stocked),
    fingerprint: sv.contentFingerprint(sample, buf.length),
  };
};

// The Task-644 verify round-trip through the REAL parent bridge (spawns the
// real worker, sends stocked codes over the wire like runOne does).
const viaWorker = (buf, langCode, langSet = null) => verifyOffLoop(buf, langCode, langSet);
const stockedWire = (buf, langCode, codes) => {
  // Same protocol the parent speaks, with a caller-chosen catalog: ride the
  // real worker file directly (the parent always sends SUB_LANG_BY_CODE).
  const { Worker } = require_worker_threads();
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(ROOT, 'src/utils/subParseWorker.cjs'));
    const done = (fn) => (v) => { w.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(done(reject), 8000, new Error('worker verify wall'));
    w.once('message', done((m) => { clearTimeout(timer); m.err ? reject(new Error(m.err)) : resolve(m); }));
    w.postMessage({ id: 1, buf, verify: { langCode, langSet: [], stocked: codes } });
  });
};
import { createRequire } from 'node:module';
function require_worker_threads() { return createRequire(import.meta.url)('node:worker_threads'); }

console.log('A. worker verify == in-process verdict math (byte-identical plumbing)');
await t('A1 plain UTF-8 en SRT, claim en → keep', async () => {
  const w = await viaWorker(Buffer.from(EN), 'en');
  const r = ref(Buffer.from(EN), 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.equal(w.fingerprint, r.fingerprint);
  assert.deepEqual(w.verdict, { keep: true });
});
await t('A2 pt-BR content claimed en → relabel pt-br', async () => {
  const w = await viaWorker(Buffer.from(PT), 'en');
  const r = ref(Buffer.from(PT), 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.deepEqual(w.verdict, { keep: true, relabel: 'pt-br' });
  assert.equal(w.fingerprint, r.fingerprint);
});
await t('A3 CP1252 Spanish claimed en → relabel es (decode law crosses the wire)', async () => {
  const w = await viaWorker(ES_CP1252, 'en');
  const r = ref(ES_CP1252, 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.deepEqual(w.verdict, { keep: true, relabel: 'es' });
});
await t('A4 UTF-16LE Japanese claimed en → relabel ja (BOM decode law)', async () => {
  const w = await viaWorker(JA_UTF16, 'en');
  const r = ref(JA_UTF16, 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.deepEqual(w.verdict, { keep: true, relabel: 'ja' });
});
await t('A5 ru content claimed en → relabel ru', async () => {
  const w = await viaWorker(Buffer.from(RU), 'en');
  const r = ref(Buffer.from(RU), 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.deepEqual(w.verdict, { keep: true, relabel: 'ru' });
});
await t('A6 fingerprint is a string f:<byteLen>:<20hex> matching byteLen', async () => {
  const buf = Buffer.from(EN);
  const w = await viaWorker(buf, 'en');
  assert.match(w.fingerprint, /^f:\d+:[0-9a-f]{20}$/);
  assert.equal(w.fingerprint.split(':')[1], String(buf.length));
});

console.log('B. pre-move baseline pinned (the math did not change in the move)');
await t('B1 the 1.9.463 hand-captured verdict set is byte-identical', () => {
  const V = (c, s) => eng.__latinForTest.verdictForCandidate(c, s, null);
  assert.deepEqual(V('en', EN), { keep: true });
  assert.deepEqual(V('en', PT), { keep: true, relabel: 'pt-br' });
  assert.deepEqual(V('en', ES), { keep: true, relabel: 'es' });
  assert.deepEqual(V('en', JA), { keep: true, relabel: 'ja' });
  assert.deepEqual(V('en', RU), { keep: true, relabel: 'ru' });
  assert.deepEqual(V('ko', EN), { keep: true, relabel: 'en' });   // the stocked-law class
  assert.deepEqual(V('en', '1\n00:00:01,000 --> 00:00:02,000\nHello there.\n\n'), { keep: true });
  assert.equal(eng.__latinForTest.detectLatinLanguage(EN)?.best, 'en');
  assert.equal(eng.__latinForTest.detectLatinLanguage(PT)?.best, 'pt');
  assert.deepEqual(eng.__latinForTest.latinVerdictFor('en', PT), { relabel: 'pt-br' });
});

console.log('C. the sample law (head 16KB + mid 16KB @30%) crosses the wire');
await t('C1 mid-slice-only evidence IS seen (head-only read would keep)', async () => {
  const w = await viaWorker(MID_ONLY, 'en');
  const r = ref(MID_ONLY, 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.deepEqual(w.verdict, { keep: true, relabel: 'pt-br' }, 'evidence past 30% must relabel');
});
await t('C2 Task-320 clone law: byte-length-equal copies hash identically despite timing/case/markup jitter; new words differ', async () => {
  // The fingerprint hashes the head+mid SAMPLE (byteLen included), so release
  // copies compare at EQUAL byte length — jitter inside the same envelope:
  // timing digits (stripped), case (lowercased), <i>markup</i> (stripped
  // against same-length space padding), {\an8} ASS tags (stripped).
  const mkA = (i) => `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i + 1).padStart(2, '0')},500\nHello there, general             Kenobi said the robot quietly and left.\n\n`;
  const mkB = (i) => `${i + 1}\n00:00:${String(i).padStart(2, '0')},999 --> 00:00:${String(i + 1).padStart(2, '0')},999\nHELLO THERE, <i>general</i>{\an8} Kenobi said the robot quietly and left.\n\n`;
  assert.equal(Buffer.byteLength(mkA(3)), Buffer.byteLength(mkB(3)), 'jitter fixtures must be byte-length equal');
  const a = await viaWorker(Buffer.from(Array.from({ length: 40 }, (_, i) => mkA(i)).join('\n')), 'en');
  const b = await viaWorker(Buffer.from(Array.from({ length: 40 }, (_, i) => mkB(i)).join('\n')), 'en');
  assert.equal(a.fingerprint.split(':')[2], b.fingerprint.split(':')[2], 'clone cue text must hash identically despite timing/case/markup jitter');
  const wc = await viaWorker(Buffer.from(mkCues('Completely different words about kangaroos jumping over fences today.')), 'en');
  assert.notEqual(a.fingerprint.split(':')[2], wc.fingerprint.split(':')[2]);
});

console.log('D. the stocked law over the wire (the catalog is enforced, not decorative)');
await t('D1 ko claim + latin content relabels to stocked en', async () => {
  const m = await stockedWire(Buffer.from(EN), 'ko', Object.keys(SUB_LANG_BY_CODE));
  assert.deepEqual(m.verdict, { keep: true, relabel: 'en' });
});
await t('D2 the SAME bytes with a catalog lacking en drops instead', async () => {
  const m = await stockedWire(Buffer.from(EN), 'ko', ['ja', 'ko', 'zh']);
  assert.deepEqual(m.verdict, { keep: false, why: 'claimed ko but content is Latin script' });
});

console.log('E. honest-miss + source laws (never a sync re-run on the loop)');
await t('E1 worker alive after the suite ran (recycled, not wedged)', () => {
  const s = workerState();
  assert.ok(!s.broken, 'worker must not be flagged broken by normal use');
});
await t('E2 null-bytes verify → worker-layer err → verifySampleOffLoop resolves null (honest miss)', async () => {
  const r = await verifyOffLoop(null, 'en', null);
  assert.equal(r, null);
});
await t('E3 source law: worker verify branch never runs the parse pipeline (no gunzip/zip/normalize there)', () => {
  const src = readFileSync(path.join(ROOT, 'src/utils/subParseWorker.cjs'), 'utf8');
  const branch = src.slice(src.indexOf('if (msg.verify) {'), src.indexOf('let vtt = null;'));
  assert.ok(branch.includes('verifyProbe'), 'verify branch must call verifyProbe');
  assert.ok(!branch.includes('parsePayload'), 'verify branch must not run parsePayload');
  assert.ok(!branch.includes('gunzipP') && !branch.includes('extractSubtitleFromZip'), 'verify branch must not decompress');
});
await t('E4 source law: parent wall + recycle + honest miss, no sync re-run', () => {
  const src = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  assert.ok(src.includes("Math.max(1000, parseInt(process.env.SUBS_VERIFY_WALL_MS, 10) || 4000)"), 'SUB_VERIFY_WALL_MS with 1s floor, 4s default');
  const vvw = src.slice(src.indexOf('function verifyViaWorker'), src.indexOf('async function verifySampleOffLoop'));
  assert.ok(vvw.includes("killParseWorker('verify worker wall expired')"), 'verify wall expiry must recycle the worker');
  const vsol = src.slice(src.indexOf('async function verifySampleOffLoop'), src.indexOf('// The legacy in-process parse'));
  assert.ok(vsol.includes('return null;'), 'worker-layer failure must resolve null (honest miss)');
  assert.ok(vsol.includes('parseWorkerBroken'), 'legacy in-process math only behind the broken flag');
  assert.ok(!vsol.includes('bytesToVttSync'), 'verify must never fall into the parse sync path');
});
await t('E5 source law: the pool yields a macrotask between candidates', () => {
  const src = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  const pool = src.slice(src.indexOf('const queue = [...toProbe];'), src.indexOf('await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker));'));
  assert.ok(pool.includes('await runOne(c);'), 'pool drives runOne');
  assert.ok(/await runOne\(c\);[\s\S]*?await new Promise\(\(res\) => setImmediate\(res\)\);/.test(pool), 'explicit setImmediate yield AFTER each candidate');
});
await t('E6 source law: one sample-law definition shared by parent + worker', () => {
  const svSrc = readFileSync(path.join(ROOT, 'src/utils/subVerdict.js'), 'utf8');
  assert.ok(svSrc.includes('export function probeSampleOf'), 'probeSampleOf exported');
  assert.ok(svSrc.includes('b.slice(0, 16384)') && svSrc.includes('Math.floor(b.length * 0.3)') && svSrc.includes('b.slice(midStart, midStart + 16384)'), 'the exact pre-move head/mid slicing law');
  const parentSrc = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  assert.ok(!/decodeSubtitleText\(buf\.slice\(0, 16384\)\)/.test(parentSrc), 'no second copy of the slicing in runOne');
});
await t('E7 degraded-env legacy branch computes the same verdict the worker does', () => {
  // The legacy branch body is exactly: probeSampleOf → verdictForCandidateBound
  // (catalog-bound) → contentFingerprint — pin its composition by source.
  const src = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  const legacy = src.slice(src.indexOf('// Degraded env (worker_threads unavailable / spawn failure)'), src.indexOf('// The legacy in-process parse'));
  assert.ok(legacy.includes('probeSampleOf(buf)'), 'legacy path uses the shared sample law');
  assert.ok(legacy.includes('verdictForCandidateBound(langCode, sample, langSet)'), 'legacy path uses the catalog-bound verdict');
  assert.ok(legacy.includes('contentFingerprint(sample, buf.length)'), 'legacy path hashes the same sample with the same byteLen');
});

console.log(`\ntask644_verdict_worker_unit: ${pass} passed, ${fails.length} failed`);
if (fails.length) { for (const f of fails) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
