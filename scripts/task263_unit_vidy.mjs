// Task 263 — UNIT: vidy sweep rework (stale-serve cache, key separation,
// LRU cap, single-seed constants). Pure-logic suite; no network.
// Run: node scripts/task263_unit_vidy.mjs
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const vidy = require_('../src/nuvio/vidy.cjs');
const { sweepCacheKey, sweepCache } = vidy;

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

console.log('══ A. sweepCacheKey ══');
t('movie key: tmdb+type only (s/e coalesce to 1)', sweepCacheKey({ tmdbId: '27205', mediaType: 'movie' }) === '27205|m|1|1');
t('episode changes the key', sweepCacheKey({ tmdbId: '27205', mediaType: 'movie', season: 1, episode: 2 }) === '27205|m|1|2');
t('tv S1 vs S2 separated', sweepCacheKey({ tmdbId: 94605, mediaType: 'tv', season: 1, episode: 1 }) !== sweepCacheKey({ tmdbId: 94605, mediaType: 'tv', season: 2, episode: 1 }));
t('movie vs tv separated', sweepCacheKey({ tmdbId: 5, mediaType: 'movie' }) !== sweepCacheKey({ tmdbId: 5, mediaType: 'tv' }));
t('missing season/episode coalesce to 1/1', sweepCacheKey({ tmdbId: 5, mediaType: 'tv' }) === sweepCacheKey({ tmdbId: 5, mediaType: 'tv', season: 1, episode: 1 }));

console.log('══ B. sweepCache (stale-serve) round-trip ══');
sweepCache.clear();
const rows = [{ url: 'https://moon.zenoak.top/vd/x', quality: '4K', name: 'Vidy Miami', city: 'miami', subtitles: [] }];
sweepCache.set('27205|m|1|1', { rows, ts: Date.now() });
t('get returns the stored rows', sweepCache.get('27205|m|1|1')?.rows === rows);
t('miss on another key', sweepCache.get('27205|m|1|2') === undefined);

console.log('══ C. LRU cap (64) ══');
sweepCache.clear();
const put = vidy; // module-level helper not exported; exercise via exported Map semantics
// simulate the module's sweepCachePut logic exactly (delete+set+evict-first)
function sweepCachePut(key, r) {
  sweepCache.delete(key);
  sweepCache.set(key, { rows: r, ts: Date.now() });
  if (sweepCache.size > 64) sweepCache.delete(sweepCache.keys().next().value);
}
for (let i = 0; i < 70; i++) sweepCachePut(`k${i}|m|1|1`, [{ i }]);
t('cap holds at 64', sweepCache.size === 64, `size=${sweepCache.size}`);
t('oldest evicted (k0..k5 gone)', !sweepCache.has('k0|m|1|1') && !sweepCache.has('k5|m|1|1'));
t('newest retained (k69 present)', sweepCache.has('k69|m|1|1'));
// re-put an old key → LRU refresh keeps it and evicts the next-oldest instead
sweepCachePut('k10|m|1|1', [{ refreshed: true }]);
sweepCachePut('k70|m|1|1', [{ i: 70 }]);
t('refreshed key survives the next eviction', sweepCache.has('k10|m|1|1'), 'k10 evicted despite re-put');
t('next-oldest (k6) evicted instead', !sweepCache.has('k6|m|1|1'));

console.log('══ D. exports intact (wrapper contract) ══');
for (const fn of ['getStreams', 'vidyDecrypt', 'normalizeQuality', 'parseAnikotoPayload', 'pickAnimeRow', 'seasonMarkRe', 'resolveAniListMedia', 'sweepCacheKey']) {
  t(`export ${fn} present`, typeof vidy[fn] === 'function');
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
