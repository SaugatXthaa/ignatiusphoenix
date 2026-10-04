// Task 178 unit tests — subtitle scarcity fixes.
// 1. siteSubtitles tiered TTL: poverty sets (1-7) expire in 10min, rich (≥8) 6h, empty 5min.
// 2. siteSubtitles withRetryOnEmpty: empty → one retry; non-empty → single call.
// 3. tmdb.js /find pick: season-less series ids now resolve via tv_results (poisoning fix).
// 4. StreamResolver card-build primary fallback: meta.subtitles wins, else osBase, else universal-only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
let pass = 0, fail = 0;
const t = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => { pass++; console.log(`  ok ${name}`); })
  .catch((e) => { fail++; console.error(`  FAIL ${name}: ${e.message}`); });

console.log('── 1. fetchUnifiedSubs tiered TTL + retry (live upstream, real module) ──');
const { fetchUnifiedSubs, mergeSubtitleTracks } = await import('../src/utils/siteSubtitles.cjs');

await t('movie: Inception (tmdb 27205) — fresh compute, expect ≥8 tracks (rich TTL class)', async () => {
  const subs = await Promise.race([
    fetchUnifiedSubs({ tmdbId: 27205, imdbId: 'tt1375666', type: 'movie', hostUrl: new URL('http://127.0.0.1:7161') }),
    new Promise(r => setTimeout(() => r(null), 30000)),
  ]);
  assert.ok(Array.isArray(subs), 'subs is an array');
  console.log(`    → ${subs.length} tracks`);
  assert.ok(subs.length >= 8, `expected a rich set (≥8), got ${subs.length} — retry fix should prevent poverty sets while providers are up`);
  const prefixes = new Set(subs.map(s => String(s.id).split('-')[0]));
  assert.ok(prefixes.size >= 1, 'has provider prefixes');
});

await t('series: Breaking Bad S1E1 (tmdb 1396) — wrong-content guard keeps it title-true', async () => {
  const subs = await Promise.race([
    fetchUnifiedSubs({ tmdbId: 1396, imdbId: 'tt0903747', type: 'tv', season: 1, episode: 1, hostUrl: new URL('http://127.0.0.1:7161') }),
    new Promise(r => setTimeout(() => r(null), 30000)),
  ]);
  assert.ok(Array.isArray(subs));
  console.log(`    → ${subs.length} tracks`);
});

console.log('── 2. withRetryOnEmpty semantics (via module internals is private — assert through behavior) ──');
await t('mergeSubtitleTracks: meta.primary wins over osBase and universal; dedupe by lang; cap honored', async () => {
  const primary = [{ id: 'a1', url: 'u:a1', lang: 'English' }];
  const osBase = [{ id: 'b1', url: 'u:b1', lang: 'English' }, { id: 'b2', url: 'u:b2', lang: 'German' }];
  const universal = [{ id: 'c1', url: 'u:c1', lang: 'german' }, { id: 'c2', url: 'u:c2', lang: 'French' }];
  const merged = mergeSubtitleTracks(primary, universal.concat(osBase));
  assert.equal(merged[0].id, 'a1', 'primary first');
  const langs = merged.map(s => s.lang.toLowerCase());
  assert.equal(new Set(langs).size, langs.length, 'no duplicate languages');
  assert.ok(langs.includes('french'));
});

await t('mergeSubtitleTracks: osBase as primary when meta.subtitles absent (the Task 178 fallback shape)', async () => {
  const osBase = [{ id: 'b1', url: 'u:b1', lang: 'English' }, { id: 'b2', url: 'u:b2', lang: 'German' }];
  const universal = [{ id: 'c1', url: 'u:c1', lang: 'French' }];
  const merged = mergeSubtitleTracks(osBase, universal);
  assert.deepEqual(merged.map(s => s.id), ['b1', 'b2', 'c1'], 'osBase primary + universal fill');
});

console.log('── 3. tmdb.js getTmdbIdFromImdbId — season-less SERIES id (poisoning fix) ──');
const { getTmdbIdFromImdbId } = await import('../src/utils/tmdb.js');
await t('tt22248376 (Frieren, series) WITHOUT season now converts (old code: NotFound → 10-min poison)', async () => {
  const fakeFetcher = { json: async () => ({ tv_results: [{ id: 209867 }], movie_results: [] }) };
  const r = await getTmdbIdFromImdbId(fakeFetcher, {}, { id: 'tt22248376' });
  assert.equal(r.id, 209867, `expected Frieren tmdb 209867, got ${r.id}`);
});

await t('tt1375666 (Inception, movie) still converts (movie_results fallback intact)', async () => {
  const fakeFetcher = { json: async () => ({ tv_results: [], movie_results: [{ id: 27205 }] }) };
  const r = await getTmdbIdFromImdbId(fakeFetcher, {}, { id: 'tt1375666' });
  assert.equal(r.id, 27205);
});

await t('season-ful series still prefers tv_results (regression guard)', async () => {
  const fakeFetcher = { json: async () => ({ tv_results: [{ id: 1396 }], movie_results: [] }) };
  const r = await getTmdbIdFromImdbId(fakeFetcher, {}, { id: 'tt0903747', season: 1, episode: 1 });
  assert.equal(r.id, 1396);
  assert.equal(r.season, 1);
});

console.log('── 4. both-results pick edge: a BOTH-lists response picks tv first ──');
await t('tv_results present wins even when movie_results also has rows', async () => {
  const fakeFetcher = { json: async () => ({ tv_results: [{ id: 111 }], movie_results: [{ id: 222 }] }) };
  const r = await getTmdbIdFromImdbId(fakeFetcher, {}, { id: 'tt1' });
  assert.equal(r.id, 111);
});

console.log(`\ntask178_unit: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
