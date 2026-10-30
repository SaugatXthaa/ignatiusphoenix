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
const mkCand = (i, code, url) => ({ provider: 'natsuki', langCode: code, langName: 'x', release: '', hi: false, machineTranslated: false, foreignOnly: false, ref: { p: 'natsuki', u: url || `https://natsuki.hls.lol/f${i}.vtt`, l: code } });

// fakeFetcher: routes by URL pattern
const fakeFetcher = (routes) => ({ fetchWithTimeout: async (ctx, url) => { const u = String(url); for (const [re, v] of routes) if (re.test(u)) return typeof v === 'function' ? v(u) : v; throw new Error('no route ' + u.slice(0, 60)); } });
// engine fget/fetchWithTimeout contract: files come back on `data` (r17 shape)
const body = (txt) => ({ status: 200, headers: {}, data: Buffer.from(txt, 'utf8') });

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

await t('T11 background-upgrade merge: unprobed tail is REPLACED, never double-counted (prod 159-en-dupes bug)', async () => {
  const GRANITE_JSON = JSON.stringify([
    ...Array.from({ length: 20 }, (_, i) => ({ label: `English${i || ''}`, file: `https://cache.vdrk.site/v1/vtt/movie/27205/English${i || ''}.vtt` })),
    { label: 'English77', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Arabic77.vtt' },
  ]);
  const AR_BODY = body(['WEBVTT', ...Array.from({ length: 20 }, (_, i) => `00:0${i % 10}:00.000 --> 00:0${i % 10}:04.000\nالسيناريه هنا جملة عربية رقم ${i + 1}`).join('\n\n')].join('\n\n'));
  const routes = [
    [/^https:\/\/sub\.vdrk\.site\/v1\/movie\//, () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
    [/Arabic77\.vtt/, AR_BODY],
    [/cache\.vdrk\.site/, body(EN_CUES)],
  ];
  const f = fakeFetcher(routes);
  const opts = { tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: '', primaryLangs: ['en'], secondaryLangs: [], dual: false, keysDisabled: false, verifyInlineBudgetMs: 0 };
  const first = await sp.fetchProviderSubtitles(f, {}, { ...opts });
  const firstUrls = new Set(first.tracks.map((t) => t.url));
  assert.equal(first.tracks.length, firstUrls.size, 'inline set: no duplicate URLs');
  // wait for the fire-and-forget background upgrade to replace the cache
  let upgraded = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const second = await sp.fetchProviderSubtitles(f, {}, { ...opts });
    const arTracks = second.tracks.filter((t) => t.lang === 'ar');
    const urls = new Set(second.tracks.map((t) => t.url));
    if (arTracks.length > 0 && second.tracks.length === urls.size) { upgraded = second; break; }
  }
  assert.ok(upgraded, 'background upgrade landed (ar track present + no dup URLs)');
  const arT = upgraded.tracks.filter((t) => t.lang === 'ar');
  assert.equal(arT.length, 1, `exactly ONE arabic track (got ${arT.length} — double-count would stack)`);
  assert.equal(arT[0].langName, 'Arabic');
  assert.ok(!upgraded.tracks.some((t) => t.lang === 'en' && /Arabic77/.test(t.url)), 'no unverified en copy of the arabic file survives the upgrade');
});

await t('T12 throttle: 403-once-then-200 probes verify on the retry (prod throttle-burst class)', async () => {
  let calls = 0;
  const stub = { fetchWithTimeout: async () => { calls++; return calls === 1 ? { status: 403, data: Buffer.from('') } : body(AR_CUES); } };
  const cands = [mkCand(0, 'en')];
  const r = await sp.__verifyDetailedForTest(stub, {}, cands, new Set(['en', 'ar']), () => {}, { budgetMs: 30000 });
  assert.equal(r.verified.filter((c) => c.langCode === 'ar').length, 1, 'retried probe relabeled to ar');
  assert.equal(r.unprobed.length, 0, 'throttle healed by retry — nothing deferred');
});

await t('T13 throttle: persistent 403 → verdict throttled → candidate ships claimed AND rides the bg re-probe (no false pin, no silent loss)', async () => {
  const stub = { fetchWithTimeout: async () => ({ status: 403, data: Buffer.from('') }) };
  const cands = [mkCand(0, 'en'), mkCand(1, 'en')];
  const r = await sp.__verifyDetailedForTest(stub, {}, cands, new Set(['en']), () => {}, { budgetMs: 30000 });
  assert.equal(r.verified.length, 2, 'throttled candidates still ship (claimed label, status quo)');
  assert.equal(r.unprobed.length, 2, 'throttled candidates deferred to the bg re-probe');
});

await t('T14 picker doctrine: excludeThrottled hides unreadable claims from the route response, bg upgrade restores them honestly', async () => {
  const GRANITE_JSON = JSON.stringify([
    { label: 'English', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/English.vtt' },
    { label: 'English2', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/ArabicX.vtt' },
  ]);
  let arabicCalls = 0;
  const routes = [
    [/^https:\/\/sub\.vdrk\.site\/v1\/movie\//, () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
    // the mislabeled file throttles BOTH inline attempts (probe + retry) and
    // reads fine only for the background pass
    [/ArabicX\.vtt/, () => { arabicCalls++; return arabicCalls <= 2 ? { status: 403, headers: {}, data: Buffer.from('') } : body(AR_CUES); }],
    [/cache\.vdrk\.site/, body(EN_CUES)],
  ];
  const f = fakeFetcher(routes);
  const opts = { tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't14', primaryLangs: ['en'], secondaryLangs: [], dual: false, keysDisabled: false, verifyInlineBudgetMs: 30000, excludeThrottled: true };
  const first = await sp.fetchProviderSubtitles(f, {}, { ...opts });
  assert.ok(!first.tracks.some((t) => t.lang === 'ar'), 'throttled-arabic track NOT in the picker response (label nobody verified)');
  assert.ok(first.tracks.some((t) => t.lang === 'en'), 'verified latin track ships');
  let upgraded = null;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const second = await sp.fetchProviderSubtitles(f, {}, { ...opts });
    const ar = second.tracks.filter((t) => t.lang === 'ar');
    if (ar.length === 1) { upgraded = second; break; }
  }
  assert.ok(upgraded, 'bg upgrade relabeled the throttled file once readable');
  assert.equal(upgraded.tracks.filter((t) => t.lang === 'ar')[0]?.langName, 'Arabic');
});

console.log(`\ntask315_sublabel_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
