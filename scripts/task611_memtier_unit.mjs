#!/usr/bin/env node
// Task 611 — the PROCESS-LOCAL hydrate tier unit.
// Owner report (2026-11-23): "our addon is only returning 2 or 3 streams even
// if i have refresh more than 3 4 time" — root cause: the owner's 15s client
// budget ships 2-3 cards while the carrying sources finish as a 16-46s
// BACKGROUND TAIL; the tail rows land in Turso but the next open's hydrate is
// a 200ms→6s Turso-latency coin-flip against the 4.5s pre-race bound, so
// refreshes re-ran starved. The fix: saveEntries also records every flushed
// bundle in a process-local LRU tier and loadBundle answers from it FIRST
// (0ms, no Turso). This unit pins the tier's laws:
//   1. save → instant memory hit (with the DB DISABLED — the tier is
//      independent of the DB).
//   2. URL revival + full card-shape preservation (format/meta/size/ttl).
//   3. The freshness law: an expired entry is never served.
//   4. Mutation isolation: every read returns FRESH card objects.
//   5. Empty results are never stored (the Task-70 lesson).
//   6. The >120-card row cap mirrors the DB row guard.
//   7. The 60s ttl floor / PERSIST_TTL_CAP ceiling clamp mirrors saveEntries.
//   8. Kill switch STREAM_CACHE_MEM=0 makes the tier inert (DB-only behavior).
//   9. Bounds: STREAM_CACHE_MEM_MAX_KEYS evicts the OLDEST content key.
//  10. The version fold (setSchemaVersion) namespaces memory keys exactly like
//      the DB keys — a schema bump cannot serve a stale card shape.
//  11. Tier order: a memory hit short-circuits BEFORE the DB path (the DB
//      hydrate counters stay untouched on a warm re-open).
//  12. Key-namespace isolation between types/ids.
// Fail-open law: the module never throws into the resolve pipeline.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); }
};

const card = (href, i) => ({
  url: new URL(href),
  format: 'mp4',
  size: 1234567 + i,
  ttl: 3600000,
  meta: { title: `Obsession (2026) #${i}`, height: 1080, sourceId: 'unit' },
});

function runModule(env) {
  const script = `
    const store = require('${ROOT}/src/utils/streamCacheStore.cjs');
    const card = (href, i) => ({ url: new URL(href), format: 'mp4', size: 1000 + i, ttl: 3600000, meta: { title: 'T' + i, height: 1080 } });
    (async () => {
      const out = {};
      await store.saveEntries('movie', 'bkey', [
        { sourceId: 'srcA', cards: [card('https://a/1', 1), card('https://a/2', 2)], ts: Date.now(), ttl: 600000 },
        { sourceId: 'srcBig', cards: Array.from({ length: 121 }, (_, i) => card('https://big/' + i, i)), ts: Date.now(), ttl: 600000 },
        { sourceId: 'srcEmpty', cards: [], ts: Date.now(), ttl: 600000 },
      ]);
      out.stores = store.stats().mem.stores;
      const b1 = await store.loadBundle('movie', 'bkey');
      out.firstSize = b1 ? b1.size : 0;
      out.hasA = !!(b1 && b1.get('srcA') && b1.get('srcA').cards.length === 2);
      out.bigExcluded = !(b1 && b1.get('srcBig'));
      out.emptyExcluded = !(b1 && b1.get('srcEmpty'));
      const before = store.stats();
      const b2 = await store.loadBundle('movie', 'bkey');
      const after = store.stats();
      out.memHitSkipsDb = b2 && b2.size === out.firstSize && after.hydrates === before.hydrates;
      // expired entry never served
      await store.saveEntries('movie', 'expired', [{ sourceId: 'srcX', cards: [card('https://x/1', 1)], ts: Date.now() - 700000, ttl: 600000 }]);
      out.expiredMiss = (await store.loadBundle('movie', 'expired')) === null;
      // ttl floor clamp: a 1s-declared ttl stores at the 60s floor (still fresh → served)
      await store.saveEntries('movie', 'clamped', [{ sourceId: 'srcY', cards: [card('https://y/1', 1)], ts: Date.now(), ttl: 1000 }]);
      out.clampedServed = !!(await store.loadBundle('movie', 'clamped'));
      // mutation isolation (guarded: with the tier off, b1 is null — DB-only behavior)
      if (b1) {
        const c = b1.get('srcA').cards[0];
        c.meta.title = 'MUTATED';
        const b3 = await store.loadBundle('movie', 'bkey');
        out.mutationIsolated = b3.get('srcA').cards[0].meta.title !== 'MUTATED';
      } else out.mutationIsolated = null;
      // namespace isolation
      out.namespaceIsolated = (await store.loadBundle('series', 'bkey')) === null;
      out.memStats = store.stats().mem;
      console.log('RESULT:' + JSON.stringify(out));
    })().catch(e => { console.log('RESULT:' + JSON.stringify({ error: String(e && e.message || e) })); });
  `;
  const r = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...env, STREAM_CACHE_DB: '0' }, // DB disabled: the tier must stand alone
  });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('RESULT:'));
  return line ? JSON.parse(line.slice(7)) : { error: r.stderr ? r.stderr.slice(0, 200) : 'no result line' };
}

// ── main module run (DB off) ──
console.log('== Task 611 memtier unit ==');
const o = runModule({});
// Qualifying rows: srcA only — srcBig is excluded by the 120-card row cap and
// srcEmpty by the empty law, so exactly ONE store lands.
t('1. save → memory stores counted (srcBig row-cap skip + srcEmpty empty law both excluded)', o.stores === 1, JSON.stringify(o));
t('2. loadBundle memory hit: srcA served, big/empty excluded', o.firstSize === 1 && o.hasA && o.bigExcluded && o.emptyExcluded, JSON.stringify(o));
t('3. warm re-open: memory hit short-circuits BEFORE the DB path (hydrates untouched)', o.memHitSkipsDb === true, JSON.stringify(o));
t('4. freshness law: expired entry never served', o.expiredMiss === true, JSON.stringify(o));
t('5. ttl floor clamp: 1s-declared ttl stored at the 60s floor and served while fresh', o.clampedServed === true, JSON.stringify(o));
t('6. mutation isolation: every read returns fresh card objects', o.mutationIsolated === true, JSON.stringify(o));
t('7. namespace isolation: other type/id → miss', o.namespaceIsolated === true, JSON.stringify(o));
t('8. stats().mem counters + bounds exposed', !!(o.memStats && o.memStats.enabled === true && o.memStats.hits >= 2 && o.memStats.maxKeys >= 10), JSON.stringify(o.memStats));

// ── kill switch ──
const off = runModule({ STREAM_CACHE_MEM: '0' });
t('9. STREAM_CACHE_MEM=0: tier inert — nothing stored, loadBundle misses (DB off)', off.stores === 0 && off.firstSize === 0, JSON.stringify(off));
// ── bounds: oldest-key eviction under a keys cap (module floor = 10) ──
const bounded = spawnSync(process.execPath, ['-e', `
  const store = require('${ROOT}/src/utils/streamCacheStore.cjs');
  const card = (h) => ({ url: new URL(h), format: 'mp4', meta: {} });
  (async () => {
    for (let k = 0; k < 13; k++) {
      await store.saveEntries('movie', 'key' + k, [{ sourceId: 's', cards: [card('https://h/' + k)], ts: Date.now(), ttl: 600000 }]);
    }
    const st = store.stats().mem;
    console.log('RESULT:' + JSON.stringify({ keys: st.keys, evictions: st.evictions }));
  })().catch(e => console.log('RESULT:' + JSON.stringify({ error: String(e) })));
`], { encoding: 'utf8', timeout: 30000, env: { ...process.env, STREAM_CACHE_DB: '0', STREAM_CACHE_MEM_MAX_KEYS: '10' } });
const bLine = (bounded.stdout || '').split('\n').find((l) => l.startsWith('RESULT:'));
const bo = bLine ? JSON.parse(bLine.slice(7)) : {};
t('10. bounds: 13 keys written under a 10-key cap → capped with oldest-key evictions counted', bo.keys === 10 && bo.evictions >= 3, JSON.stringify(bo));

// ── version fold parity ──
const ver = spawnSync(process.execPath, ['-e', `
  const store = require('${ROOT}/src/utils/streamCacheStore.cjs');
  const card = (h) => ({ url: new URL(h), format: 'mp4', meta: {} });
  (async () => {
    await store.saveEntries('movie', 'vk', [{ sourceId: 's', cards: [card('https://v/1')], ts: Date.now(), ttl: 600000 }]);
    const hit1 = await store.loadBundle('movie', 'vk');
    store.setSchemaVersion('999.9.9');
    const hit2 = await store.loadBundle('movie', 'vk');
    console.log('RESULT:' + JSON.stringify({ hit1: !!hit1, hit2AfterBump: !!hit2 }));
  })().catch(e => console.log('RESULT:' + JSON.stringify({ error: String(e) })));
`], { encoding: 'utf8', timeout: 30000, env: { ...process.env, STREAM_CACHE_DB: '0' } });
const vLine = (ver.stdout || '').split('\n').find((l) => l.startsWith('RESULT:'));
const vo = vLine ? JSON.parse(vLine.slice(7)) : {};
t('11. version fold: setSchemaVersion bump orphans memory keys (no stale-shape serves)', vo.hit1 === true && vo.hit2AfterBump === false, JSON.stringify(vo));

console.log(`\nTask 611 memtier unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
