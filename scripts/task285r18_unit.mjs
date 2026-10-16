// Task 285 r18 unit suite — the FULL keyless subtitle layer.
// User order (2026-10-17): "Also include this the keyless layers (granite/
// natsuki/subtitlecat scrapers + anonymous OpenSubtitles … set unlimited
// subtitles per languages for all languages for this keyless subtitles as
// well." Covers: natsuki shaping + wrong-content guard + host rewrite +
// Origin-gated download; subtitlecat title gate + MT demotion + episode
// match; anonymous OpenSubtitles search shaping + SubBad drop + the
// measured download ad-wall circuit (canary → 30min suppression); cue-level
// sanitize on every keyless materialization + the OS ad-line strip; the
// env fallback key underlay (free SubDL/Wyzie layer).
// Run: node scripts/task285r18_unit.mjs   (offline — fake fetchers only)

import assert from 'node:assert/strict';
const SP = await import('../src/utils/subtitleProviders.js');
const osubMod = await import('../src/utils/opensubtitlesXmlRpc.cjs');
const OSUB = osubMod.default || osubMod; // ESM-import of CJS: named exports lift, _internals rides .default

let pass = 0, fail = 0;
const failures = [];
function t(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { fail++; failures.push(`${name}: ${e?.message || e}`); console.log(`  ✗ ${name}: ${e?.message || e}`); });
}

function fakeFetcher(routes) {
  const seen = [];
  const f = {
    seen,
    async fetchWithTimeout(_ctx, url, opts = {}) {
      const href = String(url.href || url);
      seen.push({ href, opts });
      for (const [prefix, handler] of routes) {
        if (href.startsWith(prefix)) return handler(href, opts);
      }
      throw new Error(`unexpected fetch: ${href.slice(0, 90)}`);
    },
  };
  // tmdbFetch path (getTmdbNameAndYear for subtitlecat titles): JSON API
  f.json = async (_ctx, url) => {
    const href = String(url.href || url);
    seen.push({ href, opts: {} });
    for (const [prefix, handler] of routes) {
      if (href.startsWith(prefix)) {
        const r = await handler(href, {});
        return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      }
    }
    throw new Error(`unexpected json fetch: ${href.slice(0, 90)}`);
  };
  return f;
}

// r21 fixture fix: the r20 verifyCandidateLanguages adds a 512-byte stub-file
// admission check — this SRT used to be ~190B, so every probe honestly
// dropped it ("stub file 190B") and the natsuki tests failed on the pristine
// tree too. Padded with comment text (valid SRT id lines + filler that
// sanitizes out) to clear the admission floor without changing assertions.
const HEALTHY_SRT = ['1', '00:00:01,000 --> 00:00:04,000', 'Hello sync check line one padpadpad', ''].join('\n')
  + ['2', '00:00:05,000 --> 00:00:09,000', 'Second cue with enough body to survive probes', ''].join('\n')
  + ['3', '00:00:10,000 --> 00:00:14,000', 'Filler cue one ' + 'x'.repeat(120), ''].join('\n')
  + ['4', '00:00:15,000 --> 00:00:19,000', 'Filler cue two ' + 'y'.repeat(120), ''].join('\n')
  + ['5', '00:00:20,000 --> 00:00:24,000', 'Filler cue three ' + 'z'.repeat(120), ''].join('\n')
  + ['6', '00:00:25,000 --> 00:00:29,000', 'Filler cue four ' + 'w'.repeat(120), ''].join('\n');
const HEALTHY_VTT = ['WEBVTT', '', '00:00:01.000 --> 00:00:04.000', 'Hello sync check line one padpadpad', '', '00:00:05.000 --> 00:00:09.000', 'Second cue with enough body to survive probes', ''].join('\n');

// ─── 1. NATSUKI ───────────────────────────────────────────────────────────
await t('natsuki: imdb-keyed search shapes candidates (lang map, HI flag, host rewrite)', async () => {
  const body = JSON.stringify({
    imdbId: 'tt1375666',
    subtitles: [
      { sid: '1', language: 'English', langCode: 'en', url: 'https://natsuki.hls.lol/s/1.srt', hearingImpaired: false },
      { sid: '2', language: 'Korean', langCode: 'ko', url: 'https://natsuki.maybeoneday.ch/s/2.srt', hearingImpaired: true },
      { sid: '3', language: 'Klingon', langCode: 'tlh', url: 'https://natsuki.hls.lol/s/3.srt' },
    ],
  });
  const f = fakeFetcher([
    ['https://natsuki.hls.lol/subs?', () => ({ status: 200, headers: {}, data: body })],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't1',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  const refs = r.tracks.map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, '')));
  const nat = refs.filter((x) => x.p === 'natsuki');
  assert.equal(nat.length, 2, `expected 2 natsuki candidates, got ${nat.length}: ${JSON.stringify(refs.map((x) => x.p))}`);
  assert.equal(nat[0].l, 'en');
  assert.equal(nat[1].l, 'ko');
});

await t('natsuki: wrong-content imdbId echo guard drops the whole set', async () => {
  const body = JSON.stringify({ imdbId: 'tt9999999', subtitles: [{ language: 'English', langCode: 'en', url: 'https://natsuki.hls.lol/s/1.srt' }] });
  const f = fakeFetcher([
    ['https://natsuki.hls.lol/subs?', () => ({ status: 200, headers: {}, data: body })],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't2',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const nat = r.tracks.filter((t) => String(t.url).includes('subtitle-file')).map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''))).filter((x) => x.p === 'natsuki');
  assert.equal(nat.length, 0, 'wrong-content natsuki rows must be dropped');
});

await t('natsuki: search AND download present the atlantic.st Origin/Referer (measured 403 class)', async () => {
  const f = fakeFetcher([
    ['https://natsuki.hls.lol/subs?', () => ({ status: 200, headers: {}, data: JSON.stringify({ imdbId: 'tt1375666', subtitles: [{ language: 'English', langCode: 'en', url: 'https://natsuki.hls.lol/s/9.srt' }] }) })],
    ['https://natsuki.hls.lol/s/9.srt', (href, opts) => {
      assert.equal(opts.headers['Origin'], 'https://atlantic.st', 'download must carry the Origin gate');
      assert.equal(opts.headers['Referer'], 'https://atlantic.st/', 'download must carry the Referer gate');
      return { status: 200, headers: {}, data: HEALTHY_SRT };
    }],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't3',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const natTrack = r.tracks.find((t) => {
    const ref = SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''));
    return ref?.p === 'natsuki';
  });
  assert.ok(natTrack, 'natsuki track expected');
  const ref = SP.decodeTrackRef(String(natTrack.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''));
  const vtt = await SP.materializeTrack(f, {}, ref, { storeLookup: () => null });
  assert.ok(vtt && vtt.includes('Hello sync check'), 'natsuki SRT must materialize to VTT');
  assert.ok(f.seen.some((s) => s.href.includes('/s/9.srt') && s.opts.headers?.Origin === 'https://atlantic.st'));
});

// ─── 2. SUBTITLECAT ───────────────────────────────────────────────────────
await t('subtitlecat: title-keyed search (TMDB name+year), langSet filter, MT demotion flag', async () => {
  const searchHtml = '<html><body>' +
    '<a href="subs/137566/Inception.2010.1080p.BluRay.x264.html">real</a>' +
    '<a href="subs/137567/translate.Inception.2010.html">mt</a>' +
    '<!-- xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx -->' +
    '</body></html>';
  const detailHtml = '<html><body>' +
    '<a href="/subs/137566/Inception.2010.1080p.BluRay.x264-en.srt">en</a>' +
    '<a href="/subs/137566/Inception.2010.1080p.BluRay.x264-ko.srt">ko</a>' +
    '<a href="/subs/137566/Inception.2010.1080p.BluRay.x264-tlh.srt">tlh</a>' +
    '<!-- xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx -->' +
    '</body></html>';
  const f = fakeFetcher([
    ['https://subtitlecat.com/index.php?search=', () => ({ status: 200, headers: {}, data: searchHtml })],
    ['https://subtitlecat.com/subs/137566/Inception.2010.1080p.BluRay.x264.html', () => ({ status: 200, headers: {}, data: detailHtml })],
    ['https://api.themoviedb.org/3/movie/27205', () => ({ status: 200, headers: {}, data: JSON.stringify({ title: 'Inception', release_date: '2010-07-16' }) })],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't4',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  const refs = r.tracks.map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, '')));
  const sc = refs.filter((x) => x.p === 'subtitlecat');
  assert.equal(sc.length, 2, `expected en+ko subtitlecat rows, got ${sc.length}`);
  assert.ok(sc.some((x) => x.l === 'ko'), 'ko row expected');
  assert.ok(sc.every((x) => /^https:\/\/subtitlecat\.com\//.test(x.u)), 'subtitlecat refs must stay on the allowlist host');
});

await t('subtitlecat: TV queries are episode-matched, wrong-episode pages dropped', async () => {
  const searchHtml = '<html><body>' +
    '<a href="subs/1396/Game.of.Thrones.S01E01.720p.html">right ep</a>' +
    '<a href="subs/1396/Game.of.Thrones.S02E01.720p.html">wrong ep</a>' +
    '<!-- xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx -->' +
    '</body></html>';
  const detailHtml = '<html><body><a href="/subs/1396/Game.of.Thrones.S01E01.720p-en.srt">en</a><!-- xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx --></body></html>';
  const f = fakeFetcher([
    ['https://subtitlecat.com/index.php?search=Game%20of%20Thrones%20S01E01', () => ({ status: 200, headers: {}, data: searchHtml })],
    ['https://subtitlecat.com/subs/1396/Game.of.Thrones.S01E01.720p.html', () => ({ status: 200, headers: {}, data: detailHtml })],
    ['https://api.themoviedb.org/3/tv/1396', () => ({ status: 200, headers: {}, data: JSON.stringify({ name: 'Game of Thrones', first_air_date: '2011-04-17' }) })],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt0944947', tmdbId: 1396, type: 'tv', season: 1, episode: 1, hostUrl: 'https://addon.test', syncId: 't5',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const refs = r.tracks.map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''))).filter((x) => x.p === 'subtitlecat');
  assert.equal(refs.length, 1, `episode-matched row expected, got ${refs.length}`);
  assert.ok(refs[0].u.includes('S01E01'), 'the S01E01 page must win');
});

// ─── 3. ANONYMOUS OPENSUBTITLES ───────────────────────────────────────────
const OSUB_XML_OK = (rows) => `<?xml version="1.0" encoding="utf-8"?><methodResponse><params><param><value><struct>
  <member><name>status</name><value><string>200 OK</string></value></member>
  <member><name>data</name><value><array><data>${rows}</data></array></value></member>
</struct></value></param></params></methodResponse>`;
const OSUB_ROW = (id, lang3) => `<value><struct>
  <member><name>IDSubtitleFile</name><value><string>${id}</string></value></member>
  <member><name>SubLanguageID</name><value><string>${lang3}</string></value></member>
  <member><name>MovieReleaseName</name><value><string>Inception.2010.1080p.BluRay.x264</string></value></member>
  <member><name>MovieFPS</name><value><string>23.976</string></value></member>
  <member><name>SubRating</name><value><string>9.0</string></value></member>
  <member><name>SubDownloadsCnt</name><value><string>12345</string></value></member>
  <member><name>SubHearingImpaired</name><value><string>0</string></value></member>
  <member><name>SubAutoTranslation</name><value><string>0</string></value></member>
  <member><name>SubFromTrusted</name><value><string>1</string></value></member>
  <member><name>MatchedBy</name><value><string>imdbid</string></value></member>
</struct></value>`;
const OS_TOKEN_XML = '<?xml version="1.0"?><methodResponse><params><param><value><struct><member><name>token</name><value><string>TOK123</string></value></member><member><name>status</name><value><string>200 OK</string></value></member></struct></value></param></params></methodResponse>';
const osAdPayload = '1\n00:00:00,001 --> 04:00:00,003\nBecome OpenSubtitles.org VIP Member \nto get subtitles -> osdb.link/vip';
const osRoutes = (rowsXml, fileBody = HEALTHY_SRT) => [
  ['https://api.opensubtitles.org/xml-rpc', (href, opts) => {
    const body = String(opts.data || '');
    if (body.includes('LogIn')) return { status: 200, headers: {}, data: OS_TOKEN_XML };
    if (body.includes('SearchSubtitles')) return { status: 200, headers: {}, data: OSUB_XML_OK(rowsXml) };
    if (body.includes('DownloadSubtitles')) {
      return { status: 200, headers: {}, data: `<?xml version="1.0"?><methodResponse><params><param><value><struct><member><name>data</name><value><array><data><value><struct><member><name>data</name><value><string>${Buffer.from(fileBody).toString('base64')}</string></value></member></struct></value></data></array></value></member></struct></value></param></params></methodResponse>` };
    }
    return { status: 200, headers: {}, data: OS_TOKEN_XML };
  }],
];

await t('osub: anonymous search shapes candidates (ISO map, fps/rating/trusted ride scoring)', async () => {
  const f = fakeFetcher(osRoutes(OSUB_ROW('111', 'eng') + OSUB_ROW('222', 'kor')));
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375001', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't6',
    primaryLangs: ['en'], secondaryLangs: ['ko'], dual: false, keys: {},
  });
  const refs = r.tracks.map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''))).filter((x) => x.p === 'osub');
  assert.equal(refs.length, 2, `expected eng+kor osub rows, got ${refs.length}`);
  assert.ok(refs.every((x) => /^\d+$/.test(x.u)), 'osub refs carry the numeric IDSubtitleFile');
});

await t('osub: SubBad rows are dropped before ranking', async () => {
  const badRow = OSUB_ROW('333', 'eng').replace('<member><name>SubFromTrusted</name>', '<member><name>SubBad</name><value><string>1</string></value></member><member><name>SubFromTrusted</name>');
  const f = fakeFetcher(osRoutes(OSUB_ROW('444', 'eng') + badRow));
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375002', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't7',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const ids = r.tracks.map((t) => SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''))).filter((x) => x.p === 'osub').map((x) => x.u);
  assert.deepEqual(ids, ['444'], 'SubBad row must not ship');
});

await t('osub: measured ad-wall — canary download of the VIP ad suppresses the layer (honest empty)', async () => {
  const f = fakeFetcher(osRoutes(OSUB_ROW('555', 'eng'), osAdPayload));
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375999', tmdbId: 27299, type: 'movie', hostUrl: 'https://addon.test', syncId: 't8',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const osubTracks = r.tracks.filter((t) => {
    const ref = SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''));
    return ref?.p === 'osub';
  });
  assert.equal(osubTracks.length, 0, 'ad-walled layer must ship ZERO tracks');
  assert.ok(r.logs.some((l) => l.includes('ad-wall') || l.includes('ad-walled')), `suppression log expected, logs: ${r.logs.join(' | ')}`);
});

await t('osub: a REAL file download materializes; OS ad LINES inside real files are stripped', async () => {
  OSUB._resetAdwallForTest(); // the adwall test above armed the 30min process-global suppression
  const cue = (n, min, text) => [String(n), `00:${String(min).padStart(2, '0')}:00,000 --> 00:${String(min).padStart(2, '0')}:04,000`, text, ''].join('\n');
  const realWithAd = [
    cue(1, 1, 'Real dialogue line padpadpadpad'),
    cue(2, 5, 'Opensubtitles.org - Advertise your product here'),
    ...Array.from({ length: 20 }, (_, i) => cue(i + 3, 10 + i, `Filler dialogue line ${i + 1} with plenty of body text`)),
  ].join('\n');
  const f = fakeFetcher(osRoutes(OSUB_ROW('666', 'eng'), realWithAd));
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375777', tmdbId: 27277, type: 'movie', hostUrl: 'https://addon.test', syncId: 't9',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  const osubTrack = r.tracks.find((t) => {
    const ref = SP.decodeTrackRef(String(t.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''));
    return ref?.p === 'osub';
  });
  assert.ok(osubTrack, 'osub track expected');
  const ref = SP.decodeTrackRef(String(osubTrack.url).split('/subtitle-file/')[1].replace(/\.vtt.*$/, ''));
  const vtt = await SP.materializeTrack(f, {}, ref, { storeLookup: () => null });
  assert.ok(vtt.includes('Real dialogue line'), 'real cue must survive');
  assert.ok(!/opensubtitles\.org|advertise your/i.test(vtt), 'OS ad lines must be stripped');
});

await t('osub: XML-RPC parser handles nested struct/array shapes', async () => {
  const xml = OS_TOKEN_XML;
  const parsed = OSUB._internals.parseXmlRpcResponse(xml);
  assert.equal(parsed.token, 'TOK123');
  assert.equal(parsed.status, '200 OK');
});

// ─── 4. ENV FALLBACK KEYS (free SubDL/Wyzie layer) ────────────────────────
await t('env fallback: a zero-key install searches SubDL when SUBDL_API_KEY is armed', async () => {
  process.env.SUBDL_API_KEY = 'free-test-key';
  SP._resetEnvKeysCacheForTest();
  let sawKey = null;
  const f = fakeFetcher([
    ['https://api.subdl.com/', (href, opts) => {
      sawKey = String(href);
      return { status: 200, headers: {}, data: JSON.stringify({ status: true, subtitles: [] }) };
    }],
  ]);
  const r = await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't10',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: {},
  });
  assert.ok(sawKey && sawKey.includes('api_key=free-test-key'), `env key must ride the search: ${sawKey}`);
  delete process.env.SUBDL_API_KEY;
  OSUB._resetAdwallForTest();
});

await t('env fallback: install-pasted keys WIN over the env underlay', async () => {
  process.env.SUBDL_API_KEY = 'free-test-key';
  SP._resetEnvKeysCacheForTest();
  let sawKey = null;
  const f = fakeFetcher([
    ['https://api.subdl.com/', (href) => { sawKey = String(href); return { status: 200, headers: {}, data: JSON.stringify({ status: true, subtitles: [] }) }; }],
  ]);
  await SP.fetchProviderSubtitles(f, {}, {
    imdbId: 'tt1375666', tmdbId: 27205, type: 'movie', hostUrl: 'https://addon.test', syncId: 't11',
    primaryLangs: ['en'], secondaryLangs: [], dual: false, keys: { subdl_api_key: 'user-pasted' },
  });
  assert.ok(sawKey.includes('api_key=user-pasted'), 'pasted key must win');
  delete process.env.SUBDL_API_KEY;
});

// ─── 5. SOURCE PINS ───────────────────────────────────────────────────────
await t('source pins: the four keyless layers + allowlists + env keys are wired', async () => {
  const fs = await import('node:fs');
  const prov = fs.readFileSync(new URL('../src/utils/subtitleProviders.js', import.meta.url), 'utf8');
  for (const marker of [
    'const KEYLESS_SEARCHERS = [searchGranite, searchNatsuki, searchSubtitleCat, searchOpenSubtitlesWrapper];',
    "export const KEYLESS_PROVIDER_IDS = Object.freeze(['granite', 'natsuki', 'subtitlecat', 'osub']);",
    "natsuki: /^natsuki\\.hls\\.lol$/,",
    "subtitlecat: /^(www\\.)?subtitlecat\\.com$/,",
    "const KEYLESS_SANITIZE_PROVIDERS = new Set(['granite', 'natsuki', 'subtitlecat', 'osub']);",
    "osub.OS_AD_RE.test(c.text || '')",
    "} else if (ref.p === 'natsuki') {",
    "} else if (ref.p === 'subtitlecat') {",
    "} else if (ref.p === 'osub') {",
    "return { ...envProviderKeys() };",
    // r19: the keys line is conditional on keysDisabled (the Subtitles toggle
    // gates ONLY the keyed providers — the env underlay zeroes with them).
    "const keys = opts.keysDisabled ? {} : { ...envProviderKeys(), ...(opts.keys || {}) };",
  ]) {
    assert.ok(prov.includes(marker), `marker missing: ${marker}`);
  }
  const osubSrc = fs.readFileSync(new URL('../src/utils/opensubtitlesXmlRpc.cjs', import.meta.url), 'utf8');
  for (const marker of [
    "const USER_AGENT = 'PhoeniXStremio v1.0';",
    'OSUB_ADWALL',
    'ADWALL_SUPPRESS_MS',
    'DownloadSubtitles',
  ]) {
    assert.ok(osubSrc.includes(marker), `osub marker missing: ${marker}`);
  }
});

console.log(`\ntask285r18_unit: ${pass} pass / ${fail} fail`);
if (failures.length) {
  console.log('FAILURES:');
  for (const f of failures) console.log('  -', f);
  process.exit(1);
}
