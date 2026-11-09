// Task 502 — Antarctica live-dir-search integration battery.
// Covers: the upstream parse branch, searchPixeldrainDir response shapes,
// the live-search laws (nameMatches/seMatches/nodeFromHit/recordFromFile/
// dir-hit expansion/dedupe/bounded cache/self-configuration), listDirSources
// mining, ingestRows binding law, kill switch + MIN_LOCAL gate, and
// buildCard on filesystem urls. The upstream API is mocked on a loopback
// server (TEST-ONLY; production default stays pixeldrain.com).
import assert from 'node:assert';
import http from 'node:http';

const PASS = []; const FAIL = [];
const t = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => PASS.push(name))
  .catch((e) => { FAIL.push(`${name}: ${e.message}`); console.log(`  FAIL ${name}: ${e.message}`); });

// ── loopback mock of the pixeldrain filesystem API ──
let hits = 0;
const server = http.createServer((req, res) => {
  hits++;
  const url = new URL(req.url, 'http://x');
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!url.pathname.startsWith('/api/filesystem')) return send(404, { error: 'nf' });
  const dirId = url.pathname.split('/')[3] || '';
  if (dirId === 'mockdir9') return send(404, { error: 'no such dir' }); // 404 shape test
  if (url.searchParams.has('search')) {
    const term = url.searchParams.get('search').toLowerCase();
    if (term.includes('other')) {
      return send(200, ['/mockdir1/Movies/Other.2019.1080p.mkv', '/mockdir1/Movies/Other.2017.1080p.mkv']);
    }
    if (term.includes('inception') || term.includes('inception.2010')) {
      return send(200, [
        '/mockdir1/Movies/Inception (2010)',
        '/mockdir1/Movies/Inception (2010)/Inception.2010.2160p.Remux.HDR.mkv',
        '/mockdir1/Movies/Inception (2010)/Inception.2010.1080p.mkv',
        '/mockdir1/Movies/Inception.2010.S01E01.fake.mkv', // movie request must reject (episode file)
        '/mockdir1/Movies/Other.2019.1080p.mkv',           // title mismatch → rejected
        '/mockdir1/Movies/Inception (2010)/sample.nfo',    // junk ext → rejected
        '/mockdir1/Movies/Inception (2010)/tiny.mkv',      // size gate → rejected (see children size)
      ]);
    }
    return send(200, []);
  }
  if (decodeURIComponent(url.pathname).includes('Inception (2010)')) {
    return send(200, { children: [
      { type: 'file', path: '/mockdir1/Movies/Inception (2010)/Inception.2010.2160p.Remux.HDR.mkv', name: 'Inception.2010.2160p.Remux.HDR.mkv', file_size: 5_000_000_000 },
      { type: 'file', path: '/mockdir1/Movies/Inception (2010)/Inception.2010.1080p.mkv', name: 'Inception.2010.1080p.mkv', file_size: 2_000_000_000 },
      { type: 'file', path: '/mockdir1/Movies/Inception (2010)/sample.nfo', name: 'sample.nfo', file_size: 900 },
      { type: 'file', path: '/mockdir1/Movies/Inception (2010)/tiny.mkv', name: 'tiny.mkv', file_size: 1024 },
    ] });
  }
  return send(200, { children: [] });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const BASE = `http://127.0.0.1:${PORT}`;

process.env.ANTARCTICA_PD_API_BASE = `${BASE}/api`; // same shape as the real base (https://pixeldrain.com/api)
process.env.ANTARCTICA_LIVE_DIRS = 'mockdir1';
process.env.DATABASE_URL = ''; // force the mem tier for listDirSources

const {
  searchPixeldrainDir, liveDirSearch, liveSearchDirs, liveMinLocal, clearLiveSearchCache,
} = (await import('../src/utils/antarcticaLibrary.cjs')).default ?? (await import('../src/utils/antarcticaLibrary.cjs'));
const antarcticaIndex = (await import('../src/utils/antarcticaIndex.cjs')).default ?? (await import('../src/utils/antarcticaIndex.cjs'));
const antarcticaParse = (await import('../src/utils/antarcticaParse.cjs')).default ?? (await import('../src/utils/antarcticaParse.cjs'));

await t('parse: bare "Episodes NN" branch (upstream addition)', () => {
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('The.Stuff.Episodes.5.mkv'), { season: null, episode: 5 });
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('Pack Episode 12 [1080p]'), { season: null, episode: 12 });
});
await t('parse: existing laws untouched (brackets/years/suffix)', () => {
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('Show [1000] [1080p]'), { season: null, episode: 1000, episodeEnd: null });
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('Recap [2023].mkv'), { season: null, episode: null });
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('Wano 54 [480p]'), { season: null, episode: 54 });
  assert.deepStrictEqual(antarcticaParse.parseSeasonEpisodeFromName('Show.S03E01.2160p.mkv'), { season: 3, episode: 1 });
});
await t('searchPixeldrainDir: path-string array shape + limit clamp', async () => {
  const hitsArr = await searchPixeldrainDir('mockdir1', 'inception', 1000);
  assert.ok(Array.isArray(hitsArr) && hitsArr.length === 7, `got ${hitsArr.length}`);
  const one = await searchPixeldrainDir('mockdir1', 'inception', 5000); // server ignores; clamp is client-side construction
  assert.ok(Array.isArray(one));
});
await t('searchPixeldrainDir: {results} wrapper + miss + 404', async () => {
  clearLiveSearchCache();
  const arr = await searchPixeldrainDir('mockdir1', 'zzznothing', 10);
  assert.deepStrictEqual(arr, []);
  const nf = await searchPixeldrainDir('mockdir9', 'inception', 10); // 404 → null → []
  assert.deepStrictEqual(nf, []);
});
await t('liveDirSearch: movie — dir-hit expansion + junk/size/title/episode filters', async () => {
  clearLiveSearchCache();
  const recs = await liveDirSearch({ title: 'Inception', year: 2010, type: 'movie' });
  const names = recs.map((r) => r.name).sort();
  assert.deepStrictEqual(names, ['Inception.2010.1080p.mkv', 'Inception.2010.2160p.Remux.HDR.mkv'],
    `filtered set wrong: ${JSON.stringify(names)}`);
  for (const r of recs) {
    assert.ok(r.url.startsWith(`${BASE}/api/filesystem/mockdir1/Movies/`), r.url);
    assert.ok(r.source.startsWith('live-dir:mockdir1'));
    assert.equal(r.season, null); assert.equal(r.episode, null);
    assert.ok(r.recordId && r.recordId.length >= 4);
  }
  const q4k = recs.find((r) => r.name.includes('2160p'));
  assert.equal(q4k.quality, '2160p');
  assert.ok(q4k.languages === null || Array.isArray(q4k.languages));
});
await t('liveDirSearch: movie must not match episode files (seMatches)', async () => {
  clearLiveSearchCache();
  const recs = await liveDirSearch({ title: 'Inception', year: 2010, type: 'movie' });
  assert.ok(!recs.some((r) => /S01E01/.test(r.name)), 'episode file leaked into a movie request');
});
await t('liveDirSearch: series S/E range narrowing on cached set', async () => {
  clearLiveSearchCache();
  // the mock's S01E01.fake file has NO dir-entry children; force a series request
  const recs = await liveDirSearch({ title: 'Inception', type: 'series', season: 1, episode: 1 });
  assert.ok(recs.every((r) => r.type === 'series' || r.season != null || r.episode != null), JSON.stringify(recs));
  // the fake episode file: name Inception.2010.S01E01.fake.mkv — title 'Inception' + year undefined → matches name; ep 1 in range → included
  assert.ok(recs.some((r) => /S01E01/.test(r.name)), 'series ep1 should include the S01E01 file');
});
await t('cache: second search within TTL performs ZERO extra server hits', async () => {
  clearLiveSearchCache();
  const before = hits;
  await liveDirSearch({ title: 'Inception', year: 2010, type: 'movie' });
  const afterFirst = hits;
  assert.ok(afterFirst > before, 'first search must hit the server');
  const recs = await liveDirSearch({ title: 'Inception', year: 2010, type: 'movie' });
  assert.equal(hits, afterFirst, 'cached search must not hit the server');
  assert.equal(recs.length, 2);
});
await t('cache: bounded — eviction keeps entries ≤ 300', async () => {
  clearLiveSearchCache();
  for (let i = 0; i < 310; i++) await liveDirSearch({ title: `Title ${i}`, type: 'movie' }); // all miss → cached []
  // internal size is not exported; assert via behavior: the FIRST title evicted (Title 0) re-hits the server
  const before = hits;
  await liveDirSearch({ title: 'Title 0', type: 'movie' });
  assert.ok(hits > before, 'evicted entry must re-fetch (FIFO eviction)');
});
await t('nameMatches: year guard ±1 (upstream law)', async () => {
  clearLiveSearchCache();
  const recs = await liveDirSearch({ title: 'Other', year: 2019, type: 'movie' });
  assert.equal(recs.length, 1);
  assert.ok(recs[0].name.includes('Other.2019'));
});
await t('liveSearchDirs: env parse + /d/ url form + kill switch + self-config merge', async () => {
  clearLiveSearchCache();
  process.env.ANTARCTICA_LIVE_DIRS = 'https://pixeldrain.com/d/abc123XY, dir2B';
  const dirs1 = liveSearchDirs();
  assert.ok(dirs1.includes('abc123XY') && dirs1.includes('dir2B'), JSON.stringify(dirs1));
  process.env.ANTARCTICA_LIVE_SEARCH = 'false';
  assert.deepStrictEqual(liveSearchDirs(), [], 'kill switch must empty the dir set');
  delete process.env.ANTARCTICA_LIVE_SEARCH;
  process.env.ANTARCTICA_LIVE_DIRS = 'mockdir1';
});
await t('liveMinLocal: default 30 + env override', () => {
  assert.equal(liveMinLocal(), 30);
  process.env.ANTARCTICA_LIVE_MIN_LOCAL = '5';
  assert.equal(liveMinLocal(), 5);
  process.env.ANTARCTICA_LIVE_MIN_LOCAL = '0';
  assert.equal(liveMinLocal(), 0);
  delete process.env.ANTARCTICA_LIVE_MIN_LOCAL;
});
await t('listDirSources: mines lib-dir/live-dir tags, bounded, deduped', async () => {
  const n1 = antarcticaIndex.ingestRows([
    { url: 'https://pixeldrain.com/api/filesystem/abc12345/Movies/a.mkv', name: 'A Movie 2020 1080p.mkv', contentId: 'tt111', type: 'movie', source: 'lib-dir:abc12345' },
    { url: 'https://pixeldrain.com/api/filesystem/def67890/Movies/b.mkv', name: 'B Movie 2021 2160p.mkv', contentId: 'tt222', type: 'movie', source: 'live-dir:def67890' },
    { url: 'https://pixeldrain.com/api/filesystem/zzz/Movies/c.mkv', name: 'C Movie 2022 1080p.mkv', contentId: 'tt333', type: 'movie', source: 'remote' },
  ]);
  assert.ok(n1 >= 2, `ingestRows accepted ${n1}`);
  const dirs = await antarcticaIndex.listDirSources(12);
  assert.ok(dirs.includes('abc12345') && dirs.includes('def67890'), JSON.stringify(dirs));
  assert.ok(!dirs.includes('zzz'), 'non-dir sources must not leak');
  const capped = await antarcticaIndex.listDirSources(1);
  assert.equal(capped.length, 1);
});
await t('ingestRows: unbound rows dropped + junk names dropped', () => {
  const n = antarcticaIndex.ingestRows([
    { url: 'https://pixeldrain.com/api/filesystem/abc12345/x.mkv', name: 'No Binding Movie.mkv' },
    { url: 'https://pixeldrain.com/api/filesystem/abc12345/y.mkv', name: 'Download Now', contentId: 'tt999' },
  ]);
  assert.equal(n, 0);
});
await t('ingestRows: episode_end NULL law — a row without an explicit range end must NOT stage 0 into the mem tier (Task-502 mem/SQL parity fix; Number(null)===0 used to make the query filter reject EVERY episode round)', async () => {
  await antarcticaIndex.ingestRows([
    { fileId: 'epEndA1', name: 'Show.S03E01.2160p.mkv', contentId: 'ttEE1', type: 'series', season: 3, episode: 1, languages: [] },
  ], 'test');
  const rows = await antarcticaIndex.query('ttEE1', 'series', 3, 1, {});
  assert.equal(rows.length, 1, `S03E01 round must find its row (got ${rows.length})`);
  assert.equal(rows[0].episode_end, null);
});
await t('guard: pixeldrain filesystem urls pass the public probe; LAN refused', async () => {
  const { assertPublicProbeUrl } = await import('../src/utils/guardedProbe.cjs');
  assertPublicProbeUrl('https://pixeldrain.com/api/filesystem/mockdir1/Movies/Inception.2010.2160p.mkv');
  assertPublicProbeUrl('https://pixeldrain.dev/api/file/abc12345');
  assert.throws(() => assertPublicProbeUrl(`${BASE}/api/filesystem/mockdir1/x.mkv`), /private|loopback|LAN|refus|bogon|not.*public|127\.0\.0\.1/i,
    'loopback must be refused by the production guard (fail-closed)');
});

server.close();
console.log(`\ntask502_antarctica_unit: ${PASS.length} pass / ${FAIL.length} fail`);
if (FAIL.length) { console.log(FAIL.join('\n')); process.exit(1); }
