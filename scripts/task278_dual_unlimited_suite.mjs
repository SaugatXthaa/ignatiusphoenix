// Task 278 — dual-pairing + unlimited-per-language regression suite (keyless,
// fake wyzie fetcher). Locks the two user-ordered fixes:
//   1. Per-language caps GONE ("Set max per languages to unlimited to any
//      languages that are selected") — every ranked candidate ships, bounded
//      only by the overall MAX_SINGLE_TRACKS ceiling.
//   2. Dual subtitles for EVERY primary×secondary pair with candidates —
//      the old shape shipped ZERO duals when the secondary list contained
//      the primary's language (`pl === sl` did break, not continue) and only
//      ever ONE dual per primary (first-secondary-wins).
import assert from 'node:assert';

const SP = await import('../src/utils/subtitleProviders.js');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.error(`FAIL ${name}: ${e?.message || e}`); }
};

const ROWS = [
  ...Array.from({ length: 10 }, (_, i) => ({ url: `https://sub.wyzie.io/f/en${i}.srt`, language: 'en', isHearingImpaired: false })),
  ...Array.from({ length: 4 }, (_, i) => ({ url: `https://sub.wyzie.io/f/es${i}.srt`, language: 'es', isHearingImpaired: false })),
  ...Array.from({ length: 3 }, (_, i) => ({ url: `https://sub.wyzie.io/f/fr${i}.srt`, language: 'fr', isHearingImpaired: false })),
];
const fakeFetcher = { async fetchWithTimeout(_c, url) { return { status: 200, headers: {}, data: JSON.stringify(ROWS) }; } };
const base = { imdbId: 'tt0111161', type: 'movie', hostUrl: 'https://addon.test', dual: true, keys: { wyzie_api_key: 'k' } };
const run = (syncId, over = {}) => SP.fetchProviderSubtitles(fakeFetcher, {}, { ...base, syncId, ...over });
const duals = (r) => r.tracks.filter((t2) => t2.dual);
const ofLang = (r, code) => r.tracks.filter((t2) => !t2.dual && t2.lang === code);

// 1. Unlimited per language: 10 en candidates → 10 shipped (was 6).
t('unlimited: 10 en candidates → 10 single tracks', async () => {
  const r = await run('t278u1', { primaryLangs: ['en'], secondaryLangs: [] });
  assert.equal(ofLang(r, 'en').length, 10);
});

// 2. Unlimited across languages: all es + fr rows ship too.
t('unlimited: multi-lang census ships in full', async () => {
  const r = await run('t278u2', { primaryLangs: ['en', 'es', 'fr'], secondaryLangs: [] });
  assert.equal(ofLang(r, 'en').length, 10);
  assert.equal(ofLang(r, 'es').length, 4);
  assert.equal(ofLang(r, 'fr').length, 3);
});

// 3. Secondary list containing the primary's language → dual STILL ships
//    (old code: pl === sl break → zero duals).
t('dual: secondary-overlap no longer kills dual', async () => {
  const r = await run('t278d1', { primaryLangs: ['en'], secondaryLangs: ['en', 'es'] });
  const d = duals(r).map((x) => x.lang);
  assert.deepEqual(d, ['en+es']);
});

// 4. Every primary×secondary pair ships (old code: first-secondary-wins).
t('dual: all pairs listed (en+es, en+fr)', async () => {
  const r = await run('t278d2', { primaryLangs: ['en'], secondaryLangs: ['es', 'fr'] });
  const d = duals(r).map((x) => x.lang);
  assert.deepEqual(d, ['en+es', 'en+fr']);
});

// 5. Multiple primaries × multiple secondaries, same-language pairs skipped.
t('dual: primary [en,es] × secondary [es,fr] → 3 pairs, es+es skipped', async () => {
  const r = await run('t278d3', { primaryLangs: ['en', 'es'], secondaryLangs: ['es', 'fr'] });
  const d = duals(r).map((x) => x.lang);
  assert.deepEqual(d, ['en+es', 'en+fr', 'es+fr']);
});

// 6. Dual tracks lead the list (slices can never cut them).
t('dual: dual tracks precede singles', async () => {
  const r = await run('t278d4', { primaryLangs: ['en'], secondaryLangs: ['es', 'fr'] });
  const firstDualIdx = r.tracks.findIndex((x) => x.dual);
  const lastDualIdx = r.tracks.map((x) => x.dual).lastIndexOf(true);
  const firstSingleIdx = r.tracks.findIndex((x) => !x.dual);
  assert.equal(firstDualIdx, 0);
  assert.ok(lastDualIdx < firstSingleIdx);
});

// 7. Dual labels carry the pair label for the Stremio picker.
t('dual: label "English + Spanish (Dual)"', async () => {
  const r = await run('t278d5', { primaryLangs: ['en'], secondaryLangs: ['es'] });
  assert.equal(duals(r)[0]?.label, 'English + Spanish (Dual)');
});

// 8. Overall ceiling still bounds the total (MAX_SINGLE_TRACKS 250 +
//    MAX_DUAL_TRACKS 24): 10+4+3 = 17 candidates here stay intact.
t('sane totals: 17 candidates + 4 duals = 21 tracks, nothing cut', async () => {
  const r = await run('t278t1', { primaryLangs: ['en', 'es', 'fr'], secondaryLangs: ['es', 'fr'] });
  assert.equal(r.tracks.length, 17 + 4);
  const d = duals(r).map((x) => x.lang);
  assert.deepEqual(d, ['en+es', 'en+fr', 'es+fr', 'fr+es']);
});

// 9. Honest log line reports the census.
t('log reports candidates → tracks', async () => {
  const r = await run('t278l1', { primaryLangs: ['en'], secondaryLangs: [] });
  assert.ok(r.logs.some((l) => /17 candidates → 10 tracks/.test(l)), r.logs.join(' | '));
});

// Task 278 runner.
console.log(`\ntask278_dual_unlimited: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
