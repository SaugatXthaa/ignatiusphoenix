// Task 315 unit: content-language verification — coverage, family relabel,
// relabel-ships doctrine, background-upgrade building blocks.
import assert from 'node:assert';
const sp = await import(`${process.cwd()}/src/utils/subtitleProviders.js?t315=${Date.now()}`);
let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.error(`  FAIL ${name}: ${e.message}`); }
};

// Arabic-script sample ≥12 chars (cue-shaped, VTT frame)
const AR_CUES = ['WEBVTT', ...Array.from({ length: 20 }, (_, i) => `00:0${i % 10}:00.000 --> 00:0${i % 10}:04.000\nالسيناريه هنا جملة عربية رقم ${i + 1} للمشهد`).join('\n\n')].join('\n\n');
const EN_CUES = ['WEBVTT', ...Array.from({ length: 20 }, (_, i) => `00:0${i % 10}:00.000 --> 00:0${i % 10}:04.000\ncue line ${i + 1} with plenty of latin padding text`).join('\n\n')].join('\n\n');
const HI_CUES = ['WEBVTT', ...Array.from({ length: 20 }, (_, i) => `00:0${i % 10}:00.000 --> 00:0${i % 10}:04.000\nयह एक हिंदी उदाहरण वाक्य है ${i + 1}`).join('\n\n')].join('\n\n');
const body = (txt) => ({ status: 200, data: Buffer.from(txt, 'utf8') });

const mkCand = (i, code, url) => ({ provider: 'natsuki', langCode: code, langName: 'x', release: '', hi: false, machineTranslated: false, foreignOnly: false, ref: { p: 'natsuki', u: url || `https://natsuki.hls.lol/f${i}.vtt`, l: code } });

// fakeFetcher: routes by URL pattern
const fakeFetcher = (routes) => ({ fetchWithTimeout: async (ctx, url) => { const u = String(url); for (const [re, v] of routes) if (re.test(u)) return typeof v === 'function' ? v(u) : v; throw new Error('no route ' + u.slice(0, 60)); } });

await t('T1 tail coverage: Arabic file at position 25 of 30 en-claims is RELABELED to wanted ar (was: unprobed tail shipped "English")', async () => {
  const cands = Array.from({ length: 30 }, (_, i) => mkCand(i, 'en'));
  const routes = [[/f25\.vtt/, body(AR_CUES)], [/\.vtt$/, body(EN_CUES)]];
  const r = await sp.__verifyDetailedForTest(fakeFetcher(routes), {}, cands, new Set(['en', 'ar']), () => {}, { budgetMs: 30000, concurrency: 20 });
  const relabeled = r.verified.filter((c) => c.langCode === 'ar');
  assert.equal(relabeled.length, 1, `exactly one relabeled to ar (got ${relabeled.length})`);
  assert.equal(relabeled[0].langName, 'Arabic');
  assert.ok(r.unprobed.length === 0, 'all probed within budget');
});

await t('T2 relabel SHIPS even when the true language was never selected (owner doctrine: no silent loss of a watched track)', async () => {
  const cands = Array.from({ length: 30 }, (_, i) => mkCand(i, 'en'));
  const routes = [[/f5\.vtt/, body(AR_CUES)], [/\.vtt$/, body(EN_CUES)]];
  const r = await sp.__verifyDetailedForTest(fakeFetcher(routes), {}, cands, new Set(['en']), () => {}, { budgetMs: 30000, concurrency: 20 });
  assert.equal(r.verified.filter((c) => c.langCode === 'ar').length, 1, 'relabeled ar kept in verified set');
  assert.ok(r.relabeledCodes.has('ar'), 'relabeledCodes carries ar');
});

await t('T3 family-head fallback: nothing of the family wanted → Arabic-content file still relabeled ar (honest label beats the lie AND the silent drop)', async () => {
  const cands = [mkCand(0, 'en'), mkCand(1, 'en')];
  const routes = [[/f0\.vtt/, body(AR_CUES)], [/f1\.vtt/, body(EN_CUES)]];
  const r = await sp.__verifyDetailedForTest(fakeFetcher(routes), {}, cands, new Set(['en']), () => {}, { budgetMs: 30000 });
  assert.equal(r.verified.filter((c) => c.langCode === 'ar').length, 1, 'relabeled to family head ar, not dropped');
  assert.ok(r.relabeledCodes.has('ar'));
});

await t('T4 wanted-family targeting: devanagari content relabels to wanted hi (not ar)', async () => {
  const cands = [mkCand(0, 'en'), mkCand(1, 'en')];
  const routes = [[/f0\.vtt/, body(HI_CUES)], [/f1\.vtt/, body(EN_CUES)]];
  const r = await sp.__verifyDetailedForTest(fakeFetcher(routes), {}, cands, new Set(['en', 'hi']), () => {}, { budgetMs: 30000 });
  assert.equal(r.verified.filter((c) => c.langCode === 'hi').length, 1);
});

await t('T5 stub-file class: 111-byte file still dropped (r17.1 class survives the move to the orchestrator)', async () => {
  const cands = [mkCand(0, 'en'), mkCand(1, 'en')];
  const routes = [[/f0\.vtt/, body('WEBVTT\nx')], [/f1\.vtt/, body(EN_CUES)]];
  const r = await sp.__verifyDetailedForTest(fakeFetcher(routes), {}, cands, new Set(['en']), () => {}, { budgetMs: 30000 });
  assert.equal(r.verified.length, 1);
});

await t('T6 SSRF guard: non-public ref.u never probed, candidate kept (B5 contract through the detailed pass)', async () => {
  let probeCalls = 0;
  const stubFetcher = { fetchWithTimeout: async () => { probeCalls++; return body(EN_CUES); } };
  const cand = { langCode: 'en', ref: { p: 'granite', u: 'http://169.254.169.254/latest/meta-data/' } };
  const r = await sp.__verifyDetailedForTest(stubFetcher, {}, [cand], new Set(['en']), () => {}, { budgetMs: 30000 });
  assert.equal(probeCalls, 0, 'metadata URL must NOT be probed');
  assert.equal(r.verified.length, 1, 'guard miss keeps the candidate');
});

await t('T7 natsuki probe headers: the atlantic.st Origin/Referer ride the probe fetch (403-without-them class)', async () => {
  const seen = [];
  const stubFetcher = { fetchWithTimeout: async (ctx, url, opts) => { seen.push(opts.headers || {}); return body(EN_CUES); } };
  const cands = [mkCand(0, 'en'), mkCand(1, 'en')];
  await sp.__verifyDetailedForTest(stubFetcher, {}, cands, new Set(['en']), () => {}, { budgetMs: 30000, headersFor: (c) => (c.ref.p === 'natsuki' ? { Origin: 'https://atlantic.st', Referer: 'https://atlantic.st/' } : {}) });
  assert.ok(seen.length === 2 && seen.every((h) => h.Origin === 'https://atlantic.st'), 'probe carried atlantic Origin');
});

await t('T8 concurrency bound: never more than N probes in flight', async () => {
  let inFlight = 0, maxInFlight = 0;
  const stubFetcher = { fetchWithTimeout: async () => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise((r) => setTimeout(r, 30)); inFlight--; return body(EN_CUES); } };
  const cands = Array.from({ length: 40 }, (_, i) => mkCand(i, 'en'));
  await sp.__verifyDetailedForTest(stubFetcher, {}, cands, new Set(['en']), () => {}, { budgetMs: 30000, concurrency: 5 });
  assert.ok(maxInFlight <= 5, `max in-flight ${maxInFlight} ≤ 5`);
});

await t('T9 budget wall: oversized set leaves unprobed tail the background pass can finish (unprobed reported)', async () => {
  const stubFetcher = { fetchWithTimeout: async () => { await new Promise((r) => setTimeout(r, 50)); return body(EN_CUES); } };
  const cands = Array.from({ length: 60 }, (_, i) => mkCand(i, 'en'));
  const r = await sp.__verifyDetailedForTest(stubFetcher, {}, cands, new Set(['en']), () => {}, { budgetMs: 200, concurrency: 5 });
  assert.ok(r.unprobed.length > 0, `wall left ${r.unprobed.length} unprobed`);
  assert.ok(r.verified.length > 0, 'partial pass still verified some');
});

await t('T10 legacy array contract: __verifyForTest still returns the candidate array (task285r22 B5)', async () => {
  const cands = [mkCand(0, 'en')];
  const routes = [[/\.vtt$/, body(EN_CUES)]];
  const out = await sp.__verifyForTest(fakeFetcher(routes), {}, cands, new Set(['en']), () => {}, { budgetMs: 30000 });
  assert.ok(Array.isArray(out) && out.length === 1 && out[0].langCode === 'en');
});

console.log(`\ntask315_sublabel_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
