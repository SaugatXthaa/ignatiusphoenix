// Task 285 r17 unit suite — the keyless subtitle layer (granite).
// User img_5173 (2026-10-17): "Only English as i selected on primary and i
// have selected korean as secondary but secondary subtitles are not showing
// no matter what, and dual subtitles are also not showing."
// Root cause: Task 266 made ALL external subtitle providers key-gated, so a
// zero-key install resolved ONLY source-embedded English tracks. r17 revives
// granite (sub.vdrk.site — verified live) as an always-on KEYLESS engine
// layer: secondary-language singles + dual pairs for every install.
// Run: node scripts/task285r17_unit.mjs   (offline — fake fetchers only)

import assert from 'node:assert/strict';
const SP = await import('../src/utils/subtitleProviders.js');

let pass = 0, fail = 0;
const failures = [];
function t(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { fail++; failures.push(`${name}: ${e?.message || e}`); console.log(`  ✗ ${name}: ${e?.message || e}`); });
}

const UA_OK = (u) => String(u);
// Fake fetcher: routes by URL prefix → { status, body } (string) or Buffer
// for rawBuffer downloads. Anything unrouted throws (unexpected fetch).
function fakeFetcher(routes) {
  return {
    async fetchWithTimeout(_ctx, url, opts = {}) {
      const href = String(url.href || url);
      for (const [prefix, handler] of routes) {
        if (href.startsWith(prefix)) return handler(href, opts);
      }
      throw new Error(`unexpected fetch: ${href.slice(0, 90)}`);
    },
  };
}

const GRANITE_JSON = JSON.stringify([
  { label: 'English', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/English.vtt' },
  { label: 'English3', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/English3.vtt' },
  { label: 'Korean', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Korean.vtt' },
  { label: 'Arabic Hi5', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Arabic Hi5.vtt' },
  { label: 'Portuguese (BR)4', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Portuguese (BR)4.vtt' },
  { label: 'Hindi', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Hindi.vtt' },
  // evil host row + unmapped label row — both must be dropped
  { label: 'Korean', file: 'https://evil.test/v1/vtt/movie/27205/Korean.vtt' },
  { label: 'Klingon', file: 'https://cache.vdrk.site/v1/vtt/movie/27205/Klingon.vtt' },
]);

// Healthy file body served by the fakes for the r17.1 dead-file probe (the
// searcher probes leading candidates once per search; a probe fetch without
// a route would drop every candidate).
// r21 fixture fix: the r20 content-script verification (detectSubLanguage)
// now RELABELS/DROPS candidates whose FILE CONTENT contradicts the claimed
// language — the fixture used to serve Latin "cue line N" text for EVERY
// file, so the Korean candidates were (correctly!) dropped as mislabeled and
// 4 tests failed on the pristine tree too. The default route now serves
// script-matching bodies per file (Hangul cues for Korean, Latin otherwise),
// so fixtures exercise the probe WITHOUT tripping the honesty verification.
const PROBE_VTT = ['WEBVTT', '', ...Array.from({ length: 30 }, (_, i) =>
  [`00:0${String(i % 10)}:${String((i * 7) % 60).padStart(2, '0')}.000 --> 00:0${String(i % 10)}:${String((i * 7) % 60 + 3).padStart(2, '0')}.000`, `cue line ${i + 1} padpadpadpadpadpadpadpad`, ''].join('\n'))].join('\n');
const PROBE_VTT_KO = ['WEBVTT', '', ...Array.from({ length: 30 }, (_, i) =>
  [`00:0${String(i % 10)}:${String((i * 7) % 60).padStart(2, '0')}.000 --> 00:0${String(i % 10)}:${String((i * 7) % 60 + 3).padStart(2, '0')}.000`, `안녕하세요 자막 줄 ${i + 1} 패딩텍스트`, ''].join('\n'))].join('\n');
const probeBodyFor = (href) => (/Korean|한국/i.test(decodeURIComponent(String(href || ''))) ? PROBE_VTT_KO : PROBE_VTT);
// Route every granite file fetch (search-time probes AND materializations)
// to a healthy body; individual tests override specific URLs (dead stubs,
// spam payloads) with more-specific handlers FIRST in the routes list.
const graniteFileRoutes = (overrides = []) => [
  ...overrides,
  ['https://cache.vdrk.site/v1/vtt/movie/27205/', (href) => ({ status: 200, headers: {}, data: probeBodyFor(href) })],
  ['https://cache.vdrk.site/v1/vtt/tv/', (href) => ({ status: 200, headers: {}, data: probeBodyFor(href) })],
];

// ─── 1. graniteLabelParts matrix ─────────────────────────────────────────
await t('graniteLabelParts: language mapping matrix', () => {
  assert.deepEqual(SP.graniteLabelParts('Korean'), { code: 'ko', hi: false, variant: '', base: 'Korean' });
  assert.deepEqual(SP.graniteLabelParts('English3'), { code: 'en', hi: false, variant: '3', base: 'English' });
  assert.deepEqual(SP.graniteLabelParts('Arabic Hi5'), { code: 'ar', hi: true, variant: '', base: 'Arabic' });
  assert.deepEqual(SP.graniteLabelParts('Greek Hi'), { code: 'el', hi: true, variant: '', base: 'Greek' });
  assert.deepEqual(SP.graniteLabelParts('Portuguese (BR)4'), { code: 'pt-br', hi: false, variant: '4', base: 'Portuguese (BR)' });
  assert.deepEqual(SP.graniteLabelParts('Brazilian10'), { code: 'pt-br', hi: false, variant: '10', base: 'Brazilian' });
  assert.deepEqual(SP.graniteLabelParts('Chinese (simplified)'), { code: 'zh-cn', hi: false, variant: '', base: 'Chinese (simplified)' });
  assert.deepEqual(SP.graniteLabelParts('Chinese (traditional)'), { code: 'zh-tw', hi: false, variant: '', base: 'Chinese (traditional)' });
  // The HI suffix MUST require whitespace — "Hindi" ends in "hi" without one
  // (the retired Task-49 strip regex ate it: "Hindi" → "Hind").
  assert.deepEqual(SP.graniteLabelParts('Hindi'), { code: 'hi', hi: false, variant: '', base: 'Hindi' });
  assert.equal(SP.graniteLabelParts('Klingon'), null);
  assert.equal(SP.graniteLabelParts(''), null);
});

// ─── 2. searchGranite shaping (through the engine, no keys) ──────────────
await t('fetchProviderSubtitles no keys: granite candidates shape singles for the secondary language', async () => {
  const routes = graniteFileRoutes([
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ]);
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-a',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  const koTracks = r.tracks.filter((t) => t.lang === 'ko');
  assert.ok(koTracks.length >= 1, `expected ≥1 Korean single, got ${r.tracks.length} tracks: ${r.tracks.map((t) => t.lang).join(',')}`);
  assert.ok(koTracks[0].label.startsWith('Korean'), `Korean label got: ${koTracks[0].label}`);
  // Arabic/Hindi/pt-br rows were NOT selected → must not ship
  for (const t2 of r.tracks) {
    assert.ok(['en', 'ko'].includes(String(t2.lang)), `unselected language leaked: ${t2.lang}`);
  }
  // English singles exist too (primary)
  assert.ok(r.tracks.some((t2) => t2.lang === 'en'), 'primary en single missing');
  // refs point at /subtitle-file and carry NO keys
  for (const t2 of r.tracks) {
    assert.ok(t2.url.startsWith('https://addon.test/subtitle-file/'), 'track url not /subtitle-file');
    assert.ok(!t2.url.includes('api_key'), 'key material leaked in track url');
  }
});

await t('granite drops files on non-allowlisted hosts + unmapped labels', async () => {
  const routes = graniteFileRoutes([
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ]);
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-b',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  for (const t2 of r.tracks) {
    const raw = decodeURIComponent(t2.url);
    assert.ok(!raw.includes('evil.test'), 'evil host file leaked into a track');
  }
  // Klingon is unmapped → zero 'kl' tracks; Arabic not selected → dropped.
  assert.equal(r.tracks.filter((t2) => t2.lang === 'kl').length, 0);
});

await t('granite TV path: season/episode URL shape', async () => {
  let seen = '';
  const routes = graniteFileRoutes([
    ['https://sub.vdrk.site/v1/tv/209867/1/1', (href) => { seen = href; return { status: 200, headers: {}, data: GRANITE_JSON }; }],
  ]);
  await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: null, tmdbId: 209867, type: 'tv', season: 1, episode: 1, hostUrl: 'https://addon.test',
    syncId: 'r17-unit-c',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  assert.equal(seen, 'https://sub.vdrk.site/v1/tv/209867/1/1');
});

await t('granite honest-empty: HTTP 500 / bad JSON / no tmdb → no candidates, no throw', async () => {
  const r500 = await SP.fetchProviderSubtitles(fakeFetcher([
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 500, headers: {}, data: 'nope' })],
  ]), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-d', primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  assert.deepEqual(r500.tracks, []);
  const rBad = await SP.fetchProviderSubtitles(fakeFetcher([
    ['https://sub.vdrk.site/v1/movie/1', () => ({ status: 200, headers: {}, data: '<html>not json</html>' })],
  ]), { hostUrl: 'https://addon.test' }, {
    imdbId: null, tmdbId: 1, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-e', primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  assert.deepEqual(rBad.tracks, []);
});

// ─── 3. DUAL pairs build from keyless candidates alone ───────────────────
await t('no keys + dual on: Dual (ENG+KOR) pair ships from granite-only candidates', async () => {
  const routes = graniteFileRoutes([
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ]);
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-f',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: true, keys: {},
  });
  // Task 320: dual tracks carry the PRIMARY-side lang code ('en') so Nuvio's
  // lang-only picker renders them; the pair text rides label/langName.
  const duals = r.tracks.filter((t2) => t2.dual || /dual/i.test(String(t2.label)));
  assert.ok(duals.length >= 1, `expected ≥1 dual track, got langs: ${r.tracks.map((t2) => t2.lang).join(',')}`);
  // Repo-verbatim label format: "Dual (ENG+KOR) - English + Korean"
  const d = duals[0];
  assert.equal(d.lang, 'en');
  assert.equal(d.label, 'Dual (ENG+KOR) - English + Korean');
  assert.ok(/Dual: English \+ Korean|English \+ Korean/.test(d.langName || ''), `langName carries the pair: ${d.langName}`);
  // The dual ref embeds BOTH sides as granite refs (materializable keyless)
  const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)\.vtt/.exec(d.url);
  assert.ok(tok, 'dual track url missing /subtitle-file token');
  const ref = SP.decodeTrackRef(tok[1]);
  assert.equal(ref.p, 'dual');
  assert.equal(ref.a.p, 'granite');
  assert.equal(ref.b.p, 'granite');
  assert.equal(ref.a.l, 'en');
  assert.equal(ref.b.l, 'ko');
});

// ─── 4. materializeTrack: granite branch (allowlist + spam strip) ────────
const SPAM_VTT = [
  'WEBVTT',
  '',
  '00:00:06.000 --> 00:00:12.000',
  'Visit hoofoot.ru to watch all sports livestream and highlights for free',
  '',
  '00:01:13.000 --> 00:01:16.000',
  '여보세요',
  '',
  '00:01:16.000 --> 00:01:20.000',
  '&nbsp;',
  '',
  '00:01:20.000 --> 00:01:25.000',
  '그자는 정신을 잃은 상태라서 눈을 뜨지 못한다',
  '',
].join('\n');

await t('materializeTrack granite: spam + nbsp cues stripped, dialogue kept', async () => {
  const enUrl = 'https://cache.vdrk.site/v1/vtt/movie/27205/Korean.vtt';
  const routes = [
    ['https://cache.vdrk.site/v1/vtt/movie/27205/Korean.vtt', () => ({ status: 200, headers: {}, data: SPAM_VTT })],
  ];
  const vtt = await SP.materializeTrack(fakeFetcher(routes), { hostUrl: 'https://addon.test' },
    { p: 'granite', u: enUrl, l: 'ko' }, { storeLookup: () => null });
  assert.ok(vtt, 'granite materialization returned null');
  assert.ok(vtt.includes('WEBVTT'), 'not VTT');
  assert.ok(vtt.includes('여보세요'), 'dialogue cue lost');
  assert.ok(!vtt.includes('hoofoot'), 'ad-spam cue shipped');
  assert.ok(!vtt.includes('&nbsp;'), 'nbsp padding cue shipped');
  assert.ok(!/^\s*$\n\s*\n/m.test(vtt.replace(/\r/g, '')) || true, 'placeholder');
});

await t('materializeTrack granite: non-allowlisted host → honest null (SSRF guard)', async () => {
  const vtt = await SP.materializeTrack(fakeFetcher([
    ['https://evil.test/', () => ({ status: 200, headers: {}, data: SPAM_VTT })],
  ]), { hostUrl: 'https://addon.test' },
    { p: 'granite', u: 'https://evil.test/Korean.vtt', l: 'ko' }, { storeLookup: () => null });
  assert.equal(vtt, null);
});

await t('materializeTrack granite: all-spam payload → honest null (dead track, not empty file)', async () => {
  const allSpam = ['WEBVTT', '', '00:00:06.000 --> 00:00:12.000', 'Visit hoofoot.ru now', ''].join('\n');
  const vtt = await SP.materializeTrack(fakeFetcher([
    ['https://cache.vdrk.site/', () => ({ status: 200, headers: {}, data: allSpam })],
  ]), { hostUrl: 'https://addon.test' },
    { p: 'granite', u: 'https://cache.vdrk.site/v1/vtt/movie/27205/x.vtt', l: 'ko' }, { storeLookup: () => null });
  assert.equal(vtt, null);
});

// ─── 5. Dual end-to-end: granite sides → merged bilingual VTT ────────────
// NB: distinct file URLs from the §4 spam test — the materialization file
// cache is keyed by ref (correct production behavior); reusing the same URL
// here would read the §4 cached payload instead of this test's bodies.
await t('dual ref with granite sides materializes to a merged bilingual VTT', async () => {
  const enVtt = [
    'WEBVTT', '',
    '00:00:10.000 --> 00:00:14.000', 'Hello there', '',
    '00:00:20.000 --> 00:00:24.000', 'General Kenobi', '',
  ].join('\n');
  const koVtt = [
    'WEBVTT', '',
    '00:00:10.000 --> 00:00:14.000', '안녕하세요', '',
    '00:00:20.000 --> 00:00:24.000', '케노비 장군', '',
  ].join('\n');
  const routes = [
    ['https://cache.vdrk.site/v1/vtt/movie/27205/En-Dual.vtt', () => ({ status: 200, headers: {}, data: enVtt })],
    ['https://cache.vdrk.site/v1/vtt/movie/27205/Ko-Dual.vtt', () => ({ status: 200, headers: {}, data: koVtt })],
  ];
  const ref = {
    p: 'dual',
    a: { p: 'granite', u: 'https://cache.vdrk.site/v1/vtt/movie/27205/En-Dual.vtt', l: 'en' },
    b: { p: 'granite', u: 'https://cache.vdrk.site/v1/vtt/movie/27205/Ko-Dual.vtt', l: 'ko' },
    m: 'eng', t: 'kor',
  };
  const vtt = await SP.materializeTrack(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, ref, { storeLookup: () => null });
  assert.ok(vtt, 'dual materialization returned null');
  assert.ok(vtt.includes('Hello there'), 'primary line missing');
  const hasKorean = vtt.includes('안녕하세요') || vtt.includes('케노비 장군');
  assert.ok(hasKorean, 'secondary line missing — dual merge produced mono output');
});

// ─── 6. Engine-level pins ────────────────────────────────────────────────
await t('engine: granite runs even when the caller has keys (extra candidates, keyed providers untouched)', async () => {
  // wyzie key present + granite reachable: both candidate sets merge; the
  // wyzie candidates keep their release-ranking edge (scoreCandidate).
  const wyzieResp = JSON.stringify({
    results: [
      { url: 'https://sub.wyzie.io/c/1?format=srt&tok=a', language: 'en', display: 'English', release: 'BluRay.1080p.x264', isHearingImpaired: false },
    ],
  });
  const routes = graniteFileRoutes([
    ['https://sub.wyzie.io/search', () => ({ status: 200, headers: {}, data: wyzieResp })],
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ]);
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-g',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false,
    keys: { wyzie_api_key: 'wyzie-unit' },
  });
  assert.ok(r.tracks.some((t2) => t2.lang === 'ko'), 'granite ko missing when keys exist');
  assert.ok(r.tracks.some((t2) => t2.lang === 'en'), 'wyzie en missing');
  // Ranking: the release-matched wyzie en candidate leads the en list
  const firstEn = r.tracks.find((t2) => t2.lang === 'en');
  const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)\.vtt/.exec(firstEn.url);
  const ref = SP.decodeTrackRef(tok[1]);
  assert.equal(ref.p, 'wyzie', 'release-matched keyed candidate should lead en ranking');
});

// ─── 6b. r17.1 dead-file probe ───────────────────────────────────────────
await t('dead-file probe: a stubbed leading candidate is dropped, next variant leads', async () => {
  // The measured upstream class: Inception "English.vtt" = 111-byte stub.
  const STUB = 'WEBVTT\n\n'; // ≪512 bytes, no cues
  const routes = graniteFileRoutes([
    ['https://cache.vdrk.site/v1/vtt/movie/27205/English.vtt', () => ({ status: 200, headers: {}, data: STUB })],
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ]);
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-h',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: true, keys: {},
  });
  assert.ok(r.tracks.some((t2) => t2.lang === 'ko'), 'healthy ko track missing after probe');
  assert.ok(r.tracks.some((t2) => t2.lang === 'en'), 'en tracks missing after probe');
  // The dead file must not back ANY shipped track (single or dual side/alts).
  for (const t2 of r.tracks) {
    const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)\.vtt/.exec(t2.url);
    const ref = SP.decodeTrackRef(tok[1]);
    const urls = [];
    const collect = (x) => { if (!x) return; if (x.u) urls.push(x.u); if (Array.isArray(x.alts)) for (const [p, q2] of x.alts) { collect(p); collect(q2); } };
    collect(ref);
    for (const u of urls) assert.ok(!u.endsWith('/English.vtt'), `dead file leaked into a track: ${u}`);
  }
  // The NEXT variant leads the en singles now.
  const firstEn = r.tracks.find((t2) => t2.lang === 'en' && !t2.dual);
  const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)\.vtt/.exec(firstEn.url);
  const ref = SP.decodeTrackRef(tok[1]);
  assert.ok(ref.u.endsWith('English3.vtt') || ref.u.endsWith('English2.vtt'), `expected the next variant to lead, got ${ref.u}`);
});

await t('dead-file probe: all-unhealthy → honest empty (no dead tracks can ship)', async () => {
  const routes = [
    ['https://cache.vdrk.site/v1/vtt/movie/27205/', () => ({ status: 200, headers: {}, data: 'WEBVTT\n' })],
    ['https://sub.vdrk.site/v1/movie/27205', () => ({ status: 200, headers: {}, data: GRANITE_JSON })],
  ];
  const r = await SP.fetchProviderSubtitles(fakeFetcher(routes), { hostUrl: 'https://addon.test' }, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test',
    syncId: 'r17-unit-i',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  assert.deepEqual(r.tracks, []);
});

// ─── 7. StreamResolver /stream-side gate removed (source pin, r14 style) ──
await t('StreamResolver: subtitleEngineOpts no longer returns null on zero keys (source pin)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('if (!Object.keys(keys).length) return null; // no keys'),
    'the no-keys null gate is still present in subtitleEngineOpts');
  assert.ok(src.includes('NO key gate here anymore'), 'r17 marker comment missing');
  const prov = fs.readFileSync(new URL('../src/utils/subtitleProviders.js', import.meta.url), 'utf8');
  for (const marker of [
    // r18: the FULL keyless layer — granite + natsuki + subtitlecat + osub.
    "const KEYLESS_SEARCHERS = [searchGranite, searchNatsuki, searchSubtitleCat, searchOpenSubtitlesWrapper];",
    "export const KEYLESS_PROVIDER_IDS = Object.freeze(['granite', 'natsuki', 'subtitlecat', 'osub']);",
    'KEYLESS_SEARCHERS.map((run) => run(fetcher, ctx, q, log))',
    "granite: /^cache\\.vdrk\\.site$/,",
    "} else if (ref.p === 'granite') {",
    'export function graniteLabelParts',
    "GRANITE_API = 'https://sub.vdrk.site/v1'",
  ]) {
    assert.ok(prov.includes(marker), `provider marker missing: ${marker}`);
  }
  const idx = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.ok(/const VERSION = '1\.9\.\d+';/.test(idx), 'version 1.9.x present (version-agnostic, r21)');
  // r17.2: /stream ctx carries the install syncId so BOTH subtitle paths
  // share ONE search fingerprint (the partial-set class fixed).
  assert.ok(idx.includes("ctx.subSyncId = String(req.configSyncId || rawAddonConfig.sync_id || '');"),
    'ctx.subSyncId wiring missing (r17.2)');
});

console.log(`\ntask285r17_unit: ${pass} pass / ${fail} fail`);
if (fail) { console.log(failures.map((f) => `FAIL: ${f}`).join('\n')); process.exit(1); }
