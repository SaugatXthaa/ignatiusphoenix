#!/usr/bin/env node
// Task 655 unit floor — THE BOOT-TIME EAGER HYDRATE.
// Real-SQL via a local file: database (the r13 sqlPool door) — the FULL
// store stack runs: fixture rows are inserted with the same gzipped
// serializeCards shape the resolver's flush writes, the eager hydrate
// reads them across install scopes, memSave lands them in the process-
// local tier, and loadBundle then answers MEM-FIRST (no Turso/DB query,
// no coin-flip) with revived URL cards.
//   A. The eager leg: fresh rows for the two hot titles hydrate across
//      BOTH install scopes; the decoy title, the EXPIRED row, the corrupt
//      gz row and the empty-cards row never hydrate; counters report
//      honestly (keys/entries/bytes).
//   B. Mem-first proof: loadBundle on every hydrated scope key answers
//      from the mem tier (mem.hits increments, store.hydrates does NOT)
//      with URL-instance cards — the Task 611 contract, byte-for-byte.
//   C. THE TS-NON-REGRESSION LAW: a saveEntries flush with an OLDER ts
//      can never clobber the eager-landed (newer) mem row — the newer ts
//      wins per (key, sourceId).
//   D. Kill-switch + fail-open: STREAM_CACHE_EAGER_HYDRATE=0 → zeros,
//      counters unmoved; hostile suffixes (LIKE wildcards, empties) are
//      sanitized and never throw.
//   E. Source laws: the cacheKeeper passes parseId into restoreHotKeys and
//      fires eagerHydrateFromDb detached; the suffix mirrors the resolver's
//      contentKey tail exactly (`${parsed.id}[:S<n>:E<m>]`); CARD_SHAPE
//      versioning keys the fixtures (never the addon VERSION).
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import crypto from 'node:crypto';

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

// CARD_SHAPE_VERSION pin — the fixtures key on the REAL constant (grepped,
// never hardcoded): a shape bump legitimately orphans rows, and this suite
// must follow it, not fight it.
const storeSrc = readFileSync(path.join(ROOT, 'src/utils/streamCacheStore.cjs'), 'utf8');
const shapeVer = (storeSrc.match(/const CARD_SHAPE_VERSION = '([^']+)'/) || [])[1];
assert.ok(shapeVer, 'CARD_SHAPE_VERSION found in store source');

// The file DB (one per suite process — the store initializes once).
const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'task655-'));
const dbPath = path.join(tmpDir, 'unit.db');
process.env.DATABASE_URL = `file://${dbPath}`; // the r13 dialect regex wants file:// + absolute path
process.env.STREAM_CACHE_MEM = '1';
delete process.env.STREAM_CACHE_DB;
delete process.env.STREAM_CACHE_EAGER_HYDRATE;
delete process.env.STREAM_CACHE_EAGER_HYDRATE_TIMEOUT_MS;

const keyOf = (type, tail) => `c${shapeVer}:${type}:${tail}`;
const require_ = createRequire(import.meta.url);
const libsql = require_('@libsql/client');
const store = await import(`${ROOT}/src/utils/streamCacheStore.cjs`);

// ── fixtures ──────────────────────────────────────────────────────────────
const mkCard = (name, href) => ({ url: new URL(href), name, title: name, quality: '1080p', behaviorHints: { notWebReady: false } });
const cardsA = [mkCard('A-vidlink', 'https://a.example/vidlink.mp4'), mkCard('A-bcdn', 'https://a.example/bcdn.mp4')];
const cardsB = [mkCard('B-single', 'https://b.example/only.mkv')];
const cardsC = [mkCard('C-ep1', 'https://c.example/got.s01e01.mp4')];
const gz = (cards) => store.serializeCards(cards); // the exact flush shape

const NOW = Date.now();
const FRESH = NOW - 60_000;
const TTL = 180 * 60_000;
const rows = [
  // the two install scopes of the movie hot key (fresh, usable)
  [keyOf('movie', 'sync:abc|tt7504726'), 'vidlink', gz(cardsA), FRESH, TTL],
  [keyOf('movie', 'cfg:deadbeef|tt7504726'), 'bcdn', gz(cardsB), FRESH, TTL],
  // the series hot key (fresh, usable)
  [keyOf('series', 'sync:abc|tt0944947:S1:E1'), 'goplay', gz(cardsC), FRESH, TTL],
  // the classes that must NEVER hydrate:
  [keyOf('movie', 'sync:abc|tt7504726'), 'expired-src', gz(cardsA), NOW - 10 * 60_000, 60_000], // ts+ttl in the past
  [keyOf('movie', 'sync:abc|tt7504726'), 'corrupt-src', Buffer.from('not-gzip-at-all'), FRESH, TTL], // corrupt gz
  [keyOf('movie', 'sync:abc|tt7504726'), 'empty-src', gz([{ url: 'a-plain-string-not-a-URL-instance', name: 'string-url-card' }]), FRESH, TTL], // serializes, revives EMPTY (no URL instance, no externalUrl)
  [keyOf('movie', 'sync:abc|tt9999999'), 'decoy-src', gz(cardsA), FRESH, TTL], // decoy title
];
const client = libsql.createClient({ url: `file://${dbPath}` });
await client.execute(`CREATE TABLE IF NOT EXISTS stream_cache (
  content_key TEXT NOT NULL, source_id TEXT NOT NULL, data BLOB NOT NULL,
  ts INTEGER NOT NULL, ttl_ms INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
  PRIMARY KEY (content_key, source_id))`);
for (const [k, s, data, ts, ttl] of rows) {
  await client.execute({
    sql: 'INSERT INTO stream_cache (content_key, source_id, data, ts, ttl_ms) VALUES (?,?,?,?,?)',
    args: [k, s, data, ts, ttl],
  });
}

const stats0 = store.stats();

await t('A1 eager leg hydrates the fresh rows across both scopes, honest counters', async () => {
  const r = await store.eagerHydrateFromDb([
    { type: 'movie', suffix: 'tt7504726' },
    { type: 'series', suffix: 'tt0944947:S1:E1' },
  ]);
  assert.equal(r.keys, 3, `3 distinct keys (2 movie scopes + 1 series), got ${r.keys}`);
  assert.equal(r.entries, 3, `3 usable entries (expired/corrupt/empty never hydrate), got ${r.entries}`);
  assert.ok(r.bytes > 0, 'bytes > 0');
  const st = store.stats();
  assert.equal(st.eager.runs, stats0.eager.runs + 1, 'eager.runs +1');
  assert.equal(st.eager.entries, stats0.eager.entries + 3, 'eager.entries +3');
  assert.equal(st.eager.keys, stats0.eager.keys + 3, 'eager.keys +3');
});

await t('A2 the decoy title never lands in mem via the eager leg (lazy DB path still finds it by design)', async () => {
  const st = store.stats();
  assert.equal(st.mem.keys, 3, `exactly the 3 hydrated scope keys in mem, got ${st.mem.keys}`);
  const before = store.stats();
  const decoy = await store.loadBundle('movie', 'sync:abc|tt9999999');
  assert.ok(decoy && decoy.get('decoy-src'), 'the fixture DB holds the decoy row — the LAZY path may find it');
  const after = store.stats();
  assert.equal(after.mem.hits, before.mem.hits, 'decoy was NOT answered from mem (the eager leg never touched it)');
  assert.equal(after.hydrates, before.hydrates + 1, 'the decoy load went to the DB (hydrates +1) — the eager/mem boundary held');
});

await t('B mem-first: loadBundle answers from the tier with revived URL cards, hydrates NOT incremented', async () => {
  const before = store.stats();
  const out = await store.loadBundle('movie', 'sync:abc|tt7504726');
  assert.ok(out instanceof Map, 'Map shape');
  const e = out.get('vidlink');
  assert.ok(e, 'vidlink entry present');
  assert.equal(e.cards.length, 2, '2 cards');
  assert.ok(e.cards[0].url instanceof URL, 'card url is a URL instance (the revive contract)');
  assert.ok(e.cards[0].url.href.startsWith('https://'), 'usable href');
  const after = store.stats();
  assert.equal(after.mem.hits, before.mem.hits + 1, 'mem.hits +1 (the tier answered FIRST)');
  assert.equal(after.hydrates, before.hydrates, 'store.hydrates unchanged (no DB query ran)');
  const out2 = await store.loadBundle('series', 'sync:abc|tt0944947:S1:E1');
  assert.ok(out2.get('goplay'), 'series scope key hydrated too');
  const out3 = await store.loadBundle('movie', 'cfg:deadbeef|tt7504726');
  assert.ok(out3.get('bcdn'), 'second movie scope key hydrated too');
});

await t('C ts-non-regression: an OLDER saveEntries flush can never clobber the eager-landed row', async () => {
  const before = await store.loadBundle('movie', 'sync:abc|tt7504726');
  const oldTs = before.get('vidlink').ts - 5 * 60_000;
  await store.saveEntries('movie', 'sync:abc|tt7504726', [
    { sourceId: 'vidlink', cards: [mkCard('A-stale-attempt', 'https://a.example/older.mp4')], ts: oldTs, ttl: TTL },
  ]);
  const after = await store.loadBundle('movie', 'sync:abc|tt7504726');
  assert.equal(after.get('vidlink').ts, before.get('vidlink').ts, 'mem ts kept the NEWER eager value');
  assert.equal(after.get('vidlink').cards[0].name, 'A-vidlink', 'mem cards kept the eager bundle (the older flush did not land)');
});

await t('D1 kill-switch: STREAM_CACHE_EAGER_HYDRATE=0 → zeros, counters unmoved', async () => {
  process.env.STREAM_CACHE_EAGER_HYDRATE = '0';
  try {
    const before = store.stats();
    const r = await store.eagerHydrateFromDb([{ suffix: 'tt7504726' }]);
    assert.deepEqual(r, { keys: 0, entries: 0, bytes: 0 }, 'zeros');
    const after = store.stats();
    assert.equal(after.eager.runs, before.eager.runs, 'runs unmoved');
    assert.equal(after.eager.entries, before.eager.entries, 'entries unmoved');
    assert.equal(after.eager.enabled, false, 'stats().eager.enabled honest');
  } finally {
    delete process.env.STREAM_CACHE_EAGER_HYDRATE;
  }
});

await t('D2 hostile suffixes sanitized, never throw', async () => {
  const r = await store.eagerHydrateFromDb([
    { suffix: '%|tt7504726%-DROP-TABLE' }, // wildcards stripped → sanitized tail cannot match, no injection
    { suffix: '' }, // empty → filtered
    'a-plain-string', // tolerated scalar form
    null, undefined, 42, // garbage → String() + filtered
  ]);
  assert.deepEqual(Object.keys(r).sort(), ['bytes', 'entries', 'keys'], 'same summary shape');
  assert.equal(r.entries, 0, 'no fixture matches the sanitized tails');
});

await t('D3 db-off fail-open: STREAM_CACHE_DB=0 → zeros even with a set DATABASE_URL', async () => {
  process.env.STREAM_CACHE_DB = '0';
  try {
    const r = await store.eagerHydrateFromDb([{ suffix: 'tt7504726' }]);
    assert.deepEqual(r, { keys: 0, entries: 0, bytes: 0 }, 'zeros');
  } finally {
    delete process.env.STREAM_CACHE_DB;
  }
});

await t('E source laws: the keeper wiring + the suffix mirror', async () => {
  const ck = readFileSync(path.join(ROOT, 'src/utils/cacheKeeper.js'), 'utf8');
  assert.ok(/restoreHotKeys\(logger, parseId\)\.catch/.test(ck), 'startCacheKeeper passes parseId into restoreHotKeys');
  assert.ok(/eagerHydrateFromDb\(eagerPairs\)/.test(ck), 'restoreHotKeys fires eagerHydrateFromDb');
  assert.ok(parsedSuffixMirror(ck), 'the suffix mirrors the resolver tail exactly: parsed.id + :S<n>:E<parsed.episode||1>');
  const resolver = readFileSync(path.join(ROOT, 'src/utils/StreamResolver.js'), 'utf8');
  assert.ok(resolver.includes('`' + '${installScope}|${id.id || id}${id.season ? `:S${id.season}:E${id.episode || 1}`' + " : ''}`"), 'resolver contentKey tail unchanged (the mirror target)');
  const keyLine = storeSrc.match(/const keyOf[^\n]*/)[0];
  assert.ok(keyLine.includes('CARD_SHAPE_VERSION') && !keyLine.includes('${VERSION}') && !/1\.9\./.test(keyLine), 'keyOf folds only CARD_SHAPE_VERSION — never the addon VERSION (the Task-640b law)');
});

function parsedSuffixMirror(src) {
  return /suffix: `\$\{parsed\.id\}\$\{parsed\.season \? `:S\$\{parsed\.season\}:E\$\{parsed\.episode \|\| 1\}` : ''\}`/.test(src)
    || /suffix:\s*`\$\{parsed\.id\}\$\{parsed\.season[\s\S]{0,80}parsed\.episode \|\| 1/.test(src);
}

rmSync(tmpDir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
process.exit(0);
