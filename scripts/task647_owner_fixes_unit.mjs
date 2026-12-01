#!/usr/bin/env node
// Task 647 unit floor — THE OWNER FIX TRIO.
//   A/B. SLICE-BEFORE-POST byte-identity: verifySlicesOf cuts the EXACT two
//        ≤16KB slices probeSampleOf decodes (as COPIES, ≤32KB wire bound) and
//        probeSampleFromSlices reconstructs the byte-identical sample — pinned
//        across every fixture class (UTF-8, CP1252, UTF-16LE, mid-slice-only
//        evidence) for the sample string, the verdict object AND the
//        fingerprint (which must still hash the FULL body length).
//   C.   The worker answers the slices wire shape {id, head, mid, totalLen,
//        verify} end-to-end with verdict+fingerprint equal to the in-process
//        reference; totalLen (not the slices' size) drives the fingerprint.
//   D.   Legacy {id, buf, verify} compat stays answered (the direct-worker
//        test lanes and any in-flight old-shape message).
//   E.   Parent source laws: runOne's marshal slices FIRST (verifySlicesOf)
//        and verifyViaWorker posts head/mid/totalLen — never the full body.
//   F.   SWR GROWTH + EXPIRY: merge unions (growth), re-mint replaces by
//        name|title identity, the URL-freshness serve filter drops past-bound
//        cards, an ALL-stale entry degrades to a miss (dead URLs never
//        served), the byte cap trims the STALEST mints before refusing growth,
//        and the serve strips the mint stamp off the wire shape.
//   G.   index.js source laws: the proxy downloader headroom (tiers 3600/9000,
//        the per-host start-gap inside streamOnce, every streamOnce call site
//        awaited, the Retry-After 429 rung) and the /stream merge + serveStreams
//        wiring.
//   H.   The REAL parent path (__verifyOffLoopForTest) with >32KB payloads —
//        the parent slices internally end-to-end.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
function require_worker_threads() { return createRequire(import.meta.url)('node:worker_threads'); }

const eng = await import(`${ROOT}/src/utils/subtitleProviders.js`);
const sv = await import(`${ROOT}/src/utils/subVerdict.js`);
const verifyOffLoop = eng.__verifyOffLoopForTest;
const { SUB_LANG_BY_CODE } = eng;

// ── fixtures (the task644 classes) ────────────────────────────────────────
const mkCues = (line) => Array.from({ length: 40 }, (_, i) =>
  `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i + 1).padStart(2, '0')},500\n${line}\n\n`).join('\n');
const EN = mkCues(`You know, I think we should get out of here. It's not right, and they won't know what happened.`);
const PT = mkCues(`Você sabe, eu acho que a gente deve sair daqui. Não tá certo, e eles não vão saber o que aconteceu, né?`);
const ES_CP1252 = Buffer.from(mkCues(`¿Qué pasa? No lo sé, pero tenemos que irnos de aquí ahora mismo. Gracias, señor, muy amable.`).replace(/á/g, '\xE1').replace(/ñ/g, '\xF1').replace(/¿/g, '\xBF').replace(/é/g, '\xE9'), 'latin1');
const JA_UTF16 = Buffer.from('\uFEFF' + mkCues(`やめてください。そんなことをしても無駄です。彼らは何が起きたのか知らないでしょうね。`), 'utf16le');
const HEAD_TIMING = Array.from({ length: 560 }, (_, i) =>
  `${i + 1}\n00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')},000 --> 00:59:59,500\n\n`).join('\n');
const MID_ONLY = Buffer.from(HEAD_TIMING + '\n'.repeat(64) + PT, 'utf8');
// A >32KB UTF-8 payload — bigger than BOTH slices combined, the exact class
// the old marshal shipped whole.
const BIG = Buffer.from(Array.from({ length: 220 }, (_, i) => mkCues(`Line ${i} of the big payload with some english words to census.`)).join('\n'));
assert.ok(BIG.length > 65536, 'BIG must exceed both slices combined');

const ref = (buf, langCode, langSet = null, stocked = SUB_LANG_BY_CODE) => {
  const sample = sv.probeSampleOf(buf);
  return {
    verdict: sv.verdictForCandidate(langCode, sample, langSet, stocked),
    fingerprint: sv.contentFingerprint(sample, buf.length),
  };
};

// The REAL parent path (spawns the actual worker; parent slices internally).
const viaWorker = (buf, langCode, langSet = null) => verifyOffLoop(buf, langCode, langSet);

// Direct-worker lanes — the caller chooses the wire shape.
function directWorker(msg) {
  const { Worker } = require_worker_threads();
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(ROOT, 'src/utils/subParseWorker.cjs'));
    const done = (fn) => (v) => { w.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(done(reject), 8000, new Error('worker wall'));
    w.once('message', done((m) => { clearTimeout(timer); m.err ? reject(new Error(m.err)) : resolve(m); }));
    w.postMessage(msg);
  });
}

console.log('A. the slice law: verifySlicesOf == probeSampleOf\'s exact two slices (byte-identical)');
await t('A1 sample equality across every fixture class', () => {
  for (const [name, buf] of [['EN', Buffer.from(EN)], ['PT', Buffer.from(PT)], ['ES_CP1252', ES_CP1252], ['JA_UTF16', JA_UTF16], ['MID_ONLY', MID_ONLY], ['BIG', BIG]]) {
    const slices = sv.verifySlicesOf(buf);
    assert.equal(slices.totalLen, buf.length, `${name}: totalLen`);
    assert.ok(slices.head.length <= 16384 && slices.mid.length <= 16384, `${name}: slices bound`);
    // COPIES, not views — a copy must not share the PARENT's backing store.
    // (Small Buffer.from results may ride Node's shared 8KB allocation pool,
    // so the no-shared-parent check is asserted on the >8KB fixture only,
    // where the copy gets its own allocation.)
    if (buf.length > 8192) {
      assert.notEqual(slices.head.buffer, buf.buffer, `${name}: head must not view the parent body`);
      assert.notEqual(slices.mid.buffer, buf.buffer, `${name}: mid must not view the parent body`);
    }
    assert.equal(sv.probeSampleFromSlices(slices.head, slices.mid), sv.probeSampleOf(buf), `${name}: sample byte-identity`);
  }
});
await t('A2 the wire bound: slices ≤32KB regardless of body size', () => {
  const s = sv.verifySlicesOf(BIG);
  assert.ok(s.head.length + s.mid.length <= 32768, `head+mid ${s.head.length + s.mid.length}B must be ≤32768B while the body is ${BIG.length}B`);
});
await t('A3 verdict + fingerprint equality through the slices (full-body length preserved)', () => {
  for (const [name, buf, lang] of [['EN', Buffer.from(EN), 'en'], ['PT', Buffer.from(PT), 'en'], ['ES_CP1252', ES_CP1252, 'en'], ['JA_UTF16', JA_UTF16, 'en'], ['MID_ONLY', MID_ONLY, 'en'], ['BIG', BIG, 'en']]) {
    const s = sv.verifySlicesOf(buf);
    const sample = sv.probeSampleFromSlices(s.head, s.mid);
    const r = ref(buf, lang);
    assert.deepEqual(sv.verdictForCandidate(lang, sample, null, SUB_LANG_BY_CODE), r.verdict, `${name}: verdict`);
    assert.equal(sv.contentFingerprint(sample, s.totalLen), r.fingerprint, `${name}: fingerprint (byteLen = FULL body)`);
  }
});

console.log('B. the REAL parent path slices internally (>32KB body, worker round-trip)');
await t('B1 verifyOffLoop(big EN) == in-process reference', async () => {
  const w = await viaWorker(BIG, 'en');
  const r = ref(BIG, 'en');
  assert.deepEqual(w.verdict, r.verdict);
  assert.equal(w.fingerprint, r.fingerprint);
});
await t('B2 verifyOffLoop(MID_ONLY) keeps the mid-slice evidence law (relabel crosses the slice path)', async () => {
  const w = await viaWorker(MID_ONLY, 'en');
  const r = ref(MID_ONLY, 'en');
  assert.deepEqual(w.verdict, { keep: true, relabel: 'pt-br' });
  assert.deepEqual(w.verdict, r.verdict);
  assert.equal(w.fingerprint, r.fingerprint);
});

console.log('C. the worker answers the slices wire shape');
await t('C1 direct slices message == in-process reference', async () => {
  const s = sv.verifySlicesOf(MID_ONLY);
  const m = await directWorker({ id: 1, head: s.head, mid: s.mid, totalLen: s.totalLen, verify: { langCode: 'en', langSet: [], stocked: Object.keys(SUB_LANG_BY_CODE) } });
  const r = ref(MID_ONLY, 'en');
  assert.deepEqual(m.verdict, r.verdict);
  assert.equal(m.fingerprint, r.fingerprint);
  assert.equal(m.vtt, null);
});
await t('C2 a SHORT body (slices truncated) keeps totalLen in the fingerprint', async () => {
  const buf = Buffer.from(EN);
  const s = sv.verifySlicesOf(buf);
  const m = await directWorker({ id: 2, head: s.head, mid: s.mid, totalLen: s.totalLen, verify: { langCode: 'en', langSet: [], stocked: Object.keys(SUB_LANG_BY_CODE) } });
  assert.equal(m.fingerprint.split(':')[1], String(buf.length), 'fingerprint byteLen must be the FULL body length');
});

console.log('D. legacy {id, buf, verify} compat stays answered');
await t('D1 the buf shape still round-trips', async () => {
  const m = await directWorker({ id: 3, buf: Buffer.from(PT), verify: { langCode: 'en', langSet: [], stocked: Object.keys(SUB_LANG_BY_CODE) } });
  assert.deepEqual(m.verdict, { keep: true, relabel: 'pt-br' });
});
await t('D2 null-bytes verify → honest err (guard covers both shapes)', async () => {
  await assert.rejects(() => directWorker({ id: 4, verify: { langCode: 'en', langSet: [], stocked: Object.keys(SUB_LANG_BY_CODE) } }), /no bytes/, 'verify with no bytes → honest worker-layer err');
  await assert.rejects(() => directWorker({ id: 5, buf: null }), /no bytes/, 'parse with no bytes → honest worker-layer err');
});

console.log('E. parent source laws: the marshal slices FIRST, never posts the body');
await t('E1 verifyViaWorker posts head/mid/totalLen — no buf in the verify message', () => {
  const src = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  const vvw = src.slice(src.indexOf('function verifyViaWorker'), src.indexOf('// The ONE entry runOne calls'));
  assert.ok(vvw.includes('head: slices.head, mid: slices.mid, totalLen: slices.totalLen'), 'the slices wire shape');
  assert.ok(!/postMessage\(\{ id, buf/.test(vvw), 'the verify marshal must not post the full body');
});
await t('E2 verifySampleOffLoop slices before posting', () => {
  const src = readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
  const vsol = src.slice(src.indexOf('async function verifySampleOffLoop'), src.indexOf('// The legacy in-process parse'));
  assert.ok(vsol.includes('verifySlicesOf(buf)'), 'slice-before-post at the ONE entry');
  assert.ok(vsol.includes('probeSampleOf(buf)'), 'legacy in-process branch keeps the shared law');
});

console.log('F. the SWR growth + expiry laws');
const crequire = createRequire(import.meta.url);
const { createStreamSwr } = crequire(`${ROOT}/src/utils/streamSwr.cjs`);
await t('F1 merge unions: refresh #2 grows the entry', () => {
  const swr = createStreamSwr();
  const k = swr.keyFor(['f1']);
  assert.equal(swr.store(k, { streams: [{ name: 'S1', title: 'A' }, { name: 'S1', title: 'B' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true }), true);
  assert.equal(swr.store(k, { streams: [{ name: 'S1', title: 'C' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true }), true);
  const hit = swr.lookup(k);
  assert.equal(hit.streams.length, 3, 'the union must grow 2 → 3');
  assert.equal(hit.serveStreams.length, 3);
});
await t('F2 a re-mint replaces its elder by name|title identity (fresh URL, same count)', () => {
  const swr = createStreamSwr();
  const k = swr.keyFor(['f2']);
  swr.store(k, { streams: [{ name: 'S', title: 'T', url: 'u1' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true });
  swr.store(k, { streams: [{ name: 'S', title: 'T', url: 'u2' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true });
  const hit = swr.lookup(k);
  assert.equal(hit.streams.length, 1, 're-found streams replace, never duplicate');
  assert.equal(hit.streams[0].url, 'u2', 'the freshest URL wins');
});
await t('F3 the URL-freshness filter drops past-bound cards from the SERVE (partial hit still serves)', () => {
  let clock = 1_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['f3']);
  swr.store(k, { streams: [{ name: 'S', title: 'old1', url: 'o1' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true });
  clock += 10_000;
  swr.store(k, { streams: [{ name: 'S', title: 'new1', url: 'n1' }], ccHeader: 'no-store', maxAgeSec: 150, staleOnly: true, merge: true });
  clock += 115_000; // old1 mint age 125s > 120s; new1 mint age 115s ≤ 120s
  const hit = swr.lookup(k);
  assert.ok(hit, 'a hit with any fresh card still answers');
  assert.deepEqual(hit.serveStreams.map((s) => s.title), ['new1'], 'only the URL-fresh subset serves');
  assert.equal(hit.streams.length, 2, 'the stored entry keeps everything for future merges');
  assert.equal(swr.stats().urlFreshDrops, 1);
});
await t('F4 an ALL-stale entry degrades to a MISS (dead URLs never served)', () => {
  let clock = 2_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['f4']);
  swr.store(k, { streams: [{ name: 'S', title: 'x', url: 'u' }], ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  clock += 125_000;
  assert.equal(swr.lookup(k), null, 'every card past the mint window → miss → the caller re-resolves');
  assert.equal(swr.stats().staleAllDropped, 1);
});
await t('F5 the byte cap trims the STALEST mints before refusing growth (the incoming set survives)', () => {
  let clock = 3_000_000;
  const swr = createStreamSwr({ now: () => clock, maxEntryBytes: 2000 });
  const k = swr.keyFor(['f5']);
  const bigCard = (t, u) => ({ name: 'S', title: t, url: 'u'.repeat(500) + u });
  swr.store(k, { streams: [bigCard('o1', 'a'), bigCard('o2', 'b')], ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  clock += 1_000;
  const st0 = swr.store(k, { streams: [bigCard('n1', 'c'), bigCard('n2', 'd'), bigCard('n3', 'e')], ccHeader: 'public, max-age=150', maxAgeSec: 150, merge: true });
  assert.equal(st0, true, 'the merge must store by trimming elders, not refuse');
  const hit = swr.lookup(k);
  const titles = hit.serveStreams.map((s) => s.title);
  for (const n of ['n1', 'n2', 'n3']) assert.ok(titles.includes(n), `the incoming card ${n} must survive the trim`);
  assert.ok(hit.serveStreams.length < 5, 'elders were trimmed');
  assert.ok(swr.stats().capTrims >= 1);
});
await t('F6 the serve strips the mint stamp off the wire shape', () => {
  const swr = createStreamSwr();
  const k = swr.keyFor(['f6']);
  swr.store(k, { streams: [{ name: 'S', title: 'T' }], ccHeader: 'public, max-age=45', maxAgeSec: 45 });
  const hit = swr.lookup(k);
  assert.equal('_m' in hit.serveStreams[0], false, 'no mint stamp on the wire');
  assert.deepEqual(hit.serveStreams[0], { name: 'S', title: 'T' }, 'byte-identical card shape');
});
await t('F7 without merge, the converged-replace law is unchanged', () => {
  const swr = createStreamSwr();
  const k = swr.keyFor(['f7']);
  swr.store(k, { streams: [{ name: 'S', title: 'A' }], ccHeader: 'public, max-age=45', maxAgeSec: 45 });
  swr.store(k, { streams: [{ name: 'S', title: 'B' }], ccHeader: 'public, max-age=45', maxAgeSec: 45 });
  assert.equal(swr.lookup(k).streams.length, 1, 'no merge → exact replace');
});

console.log('G. index.js source laws: the proxy downloader headroom + the /stream wiring');
await t('G1 the per-host start-gap shapes streamOnce and every call site is awaited', () => {
  const src = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  assert.ok(src.includes('PROXY_UPSTREAM_MIN_GAP_MS, 350'), 'the 350ms default');
  assert.ok(src.includes('await awaitUpstreamGap(targetUrl.hostname);'), 'the gap inside streamOnce');
  assert.ok(src.includes('const streamOnce = async () => {'), 'streamOnce is async');
  const calls = src.match(/await streamOnce\(\)/g) || [];
  assert.ok(calls.length >= 4, `every upstream start takes a slot (initial + 5xx + flap + 429 rung) — got ${calls.length}`);
});
await t('G2 the Retry-After 429 rung is bounded and honors the upstream window', () => {
  const src = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  const rung = src.slice(src.indexOf('the DOWNLOAD-class 429 rung'), src.indexOf('if (response.statusCode >= 400) {'));
  assert.ok(rung.includes("response.statusCode === 429"), 'rung keys on 429');
  assert.ok(rung.includes("retry-after"), 'reads Retry-After');
  assert.ok(rung.includes('Math.min(raRaw * 1000, 8000)'), 'Retry-After capped at 8s');
  assert.ok(rung.includes('await streamOnce()'), 'the rung re-issues through the start-gap');
});
await t('G3 the proxy tiers give the downloader headroom (still bounded)', () => {
  const src = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  assert.ok(src.includes('PROXY_RATE_LIMIT_PER_CLIENT, 3600'), 'per-client 3600/min');
  assert.ok(src.includes('PROXY_RATE_LIMIT_GLOBAL, 9000'), 'global 9000/min');
});
await t('G4 /stream: every store merges, serves are serveStreams, the busy-429 last-known-good filters too', () => {
  const src = readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  assert.ok(src.includes('staleOnly: rStarved, merge: true'), 'the bg revalidation extends the entry');
  assert.ok(src.includes('staleOnly: starved, merge: true'), 'the foreground round extends the entry');
  assert.ok(src.includes('restampStreamSubTracks(swrHit.serveStreams'), 'the swr serve ships the fresh subset (Task 652: capability-token restamped)');
  assert.ok(src.includes('busyHit.serveStreams'), 'the busy-429 last-known-good is fresh-filtered');
});

console.log('H. Task 653: the majority-stale degrade + the drop-aware revalidate (the 3-OF-3 zombie killed)');
await t('H1 a stale-MAJORITY entry degrades to a MISS (the Obsession 3-OF-3 zombie law)', async () => {
  let clock = 10_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['h1']);
  // T0: a full 97-card resolve stores everything fresh.
  swr.store(k, { streams: Array.from({ length: 97 }, (_x, i) => ({ name: 'S', title: `t${i}` })), ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  // +130s: a storm-starved background merge re-mints ONLY the fast lane (3 cards) and resets storedAt.
  clock += 130_000;
  swr.store(k, { streams: [{ name: 'S', title: 'z0' }, { name: 'S', title: 'z1' }, { name: 'S', title: 'z2' }], ccHeader: 'public, max-age=150', maxAgeSec: 150, merge: true });
  // lookup: 3 fresh / 97 stale → below half fresh → MISS → the caller re-resolves everything.
  assert.equal(swr.lookup(k), null, 'the zombie serve (3 fresh cards) must not answer');
  assert.ok(swr.stats().staleMostDropped >= 94, `the honest observable counts the dropped majority (got ${swr.stats().staleMostDropped})`);
});
await t('H2 an at-half-fresh partial serve still answers AND revalidates (F3 preserved at the boundary)', async () => {
  let clock = 20_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['h2']);
  swr.store(k, { streams: [{ name: 'S', title: 'a' }, { name: 'S', title: 'b' }, { name: 'S', title: 'c' }], ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  clock += 10_000;
  swr.store(k, { streams: [{ name: 'S', title: 'd' }, { name: 'S', title: 'e' }, { name: 'S', title: 'f' }], ccHeader: 'public, max-age=150', maxAgeSec: 150, merge: true });
  clock += 115_000; // a,b,c mints 125s > 120s (stale); d,e,f mints 115s ≤ 120s (fresh) — exactly half
  const hit = swr.lookup(k);
  assert.ok(hit, 'at half-fresh the entry still serves');
  assert.equal(hit.serveStreams.length, 3, 'only the fresh half serves');
  assert.equal(swr.stats().urlFreshDrops, 3);
  let revalidates = 0;
  swr.noteServe(k, async () => { revalidates++; });
  await new Promise((r) => setImmediate(r));
  assert.equal(revalidates, 1, 'stale-minted cards exist → the revalidation fires');
});
await t('H3 the merge-bump zombie law: a partial merge resetting storedAt can never cancel the revalidate', async () => {
  let clock = 30_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['h3']);
  // Full store, then a starved merge 130s later that re-mints only 3 cards —
  // store() stamps storedAt=now on EVERY store, so the entry reads age-0.
  swr.store(k, { streams: Array.from({ length: 50 }, (_x, i) => ({ name: 'S', title: `t${i}` })), ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  clock += 130_000;
  swr.store(k, { streams: [{ name: 'S', title: 'z0' }, { name: 'S', title: 'z1' }, { name: 'S', title: 'z2' }], ccHeader: 'public, max-age=150', maxAgeSec: 150, merge: true });
  // The pre-653 bug: kind read 'fresh' (age 0) and noteServe early-returned —
  // the zombie served 3 cards forever. The entry is a miss now (H1), but
  // noteServe must STILL schedule the healing revalidation for the stored set.
  let revalidates = 0;
  swr.noteServe(k, async () => { revalidates++; });
  await new Promise((r) => setImmediate(r));
  assert.equal(revalidates, 1, 'stale-minted majority → revalidate despite the storedAt reset');
  assert.equal(swr.stats().refreshes, 1);
});
await t('H4 a genuinely fresh entry (zero stale mints) still skips the revalidate (the age-0 burn law intact)', async () => {
  let clock = 40_000_000;
  const swr = createStreamSwr({ now: () => clock, urlFreshMs: 120_000 });
  const k = swr.keyFor(['h4']);
  swr.store(k, { streams: [{ name: 'S', title: 'a' }], ccHeader: 'public, max-age=150', maxAgeSec: 150 });
  let revalidates = 0;
  swr.noteServe(k, async () => { revalidates++; });
  await new Promise((r) => setImmediate(r));
  assert.equal(revalidates, 0, 'all mints fresh + age fresh → no resolve burned');
});

console.log(`\ntask647_owner_fixes_unit: ${pass} passed, ${fails.length} failed`);
if (fails.length) { for (const f of fails) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
