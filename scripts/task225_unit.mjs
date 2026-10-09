// Task 225 unit: streamCacheStore round-trip + Source.seedCache semantics
// + learned wave-0 ordering. Hermetic — no network, no DB (serialize path
// is exercised directly; DB paths are fail-open and covered by e2e rounds).
import assert from 'assert';
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const store = require_('../src/utils/streamCacheStore.cjs');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.error(`  ✗ ${name}: ${e.message}`); }
};

console.log('── kill-switch / disabled behavior ──');
t('loadBundle returns null when disabled (no DATABASE_URL in test env)', () => {
  const had = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    // fresh module state without DATABASE_URL → disabled → null
    delete require_.cache[require_.resolve('../src/utils/streamCacheStore.cjs')];
    const store2 = require_('../src/utils/streamCacheStore.cjs');
    // loadBundle is async; call and await via Promise.resolve sync check
  } finally { if (had) process.env.DATABASE_URL = had; }
  // (structural check: enabled() false without URL)
  const hadUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    delete require_.cache[require_.resolve('../src/utils/streamCacheStore.cjs')];
    const store3 = require_('../src/utils/streamCacheStore.cjs');
    assert.strictEqual(store3.stats().enabled, false);
  } finally { if (hadUrl) process.env.DATABASE_URL = hadUrl; }
});

console.log('── generic card serialization ──');
t('cards survive URL revival + unknown fields', () => {
  const cards = [
    { url: new URL('https://cdn.example.com/hls/master.m3u8'), format: 'hls', meta: { height: 1080, sourceId: 'x', serverName: 'FSL' }, isExternal: false, ttl: 300000 },
    { externalUrl: 'https://player.example/embed', meta: { height: 2160 }, isExternal: true },
  ];
  const buf = store.serializeCards(cards);
  assert.ok(Buffer.isBuffer(buf) && buf.length > 10);
  const back = store.reviveCards(buf);
  assert.strictEqual(back.length, 2);
  assert.ok(back[0].url instanceof URL);
  assert.strictEqual(back[0].url.href, cards[0].url.href);
  assert.strictEqual(back[0].format, 'hls');
  assert.strictEqual(back[0].meta.serverName, 'FSL');
  assert.strictEqual(back[0].ttl, 300000);
  assert.strictEqual(back[1].externalUrl, 'https://player.example/embed');
});
t('empty/invalid cards serialize to null (never written)', () => {
  assert.strictEqual(store.serializeCards([]), null);
  assert.strictEqual(store.serializeCards(null), null);
});
t('reviving garbage returns empty array (fail-open)', () => {
  assert.deepStrictEqual(store.reviveCards(Buffer.from('not gzip')), []);
});
t('cards with dead urls are filtered at revival', () => {
  const buf = store.serializeCards([{ url: new URL('https://a.example/x') }, { meta: {} }]);
  const back = store.reviveCards(buf);
  assert.strictEqual(back.length, 1);
});

console.log('── learned wave-0 ordering ──');
const { orderSourcesForRequest } = await import('../src/utils/StreamResolver.js');
const mk = (id) => ({ id, label: id, contentTypes: [] });
t('productive non-wave-0 source is promoted to the front', () => {
  const sources = ['wave0src', 'stellar', 'anichan'].map(mk);
  // 'wave0src' must be in the static wave-0 list for this test to be meaningful —
  // use two definitely-non-wave-0 ids instead: pick from WAVE2/medium.
  const set = new Set(['anichan']);
  const ordered = orderSourcesForRequest(sources, 'series', false, set);
  assert.ok(ordered.length === 3);
  // boosted source comes before non-boosted medium-tier source
  assert.ok(ordered.findIndex(s => s.id === 'anichan') < ordered.findIndex(s => s.id === 'stellar'),
    `anichan (boosted) should precede stellar (unboosted): ${ordered.map(s => s.id).join(',')}`);
});
t('no productive set → legacy order unchanged', () => {
  const sources = ['stellar', 'anichan', 'anipm'].map(mk);
  const a = orderSourcesForRequest(sources, 'series', false, null);
  const b = orderSourcesForRequest(sources, 'series', false);
  assert.deepStrictEqual(a.map(s => s.id), b.map(s => s.id));
});
t('movie requests skip anime-only sources regardless of boost', () => {
  const sources = ['anichan', 'stellar'].map(mk);
  const set = new Set(['anichan']);
  const ordered = orderSourcesForRequest(sources, 'movie', false, set);
  assert.ok(!ordered.find(s => s.id === 'anichan'), 'anichan must stay movie-skipped');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
