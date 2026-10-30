#!/usr/bin/env node
// Task 257 — direct source driver: instantiate real source classes and call
// handleInternal with console wide open (no ALS capture), so swallowed
// exceptions and silent bail paths are fully visible.
// Usage: node scripts/task257_direct_driver.mjs <sourceId> <type> <imdbId>

const sid = process.argv[2];
const type = process.argv[3] || 'movie';
const imdb = process.argv[4] || 'tt1375666';

process.on('unhandledRejection', (e) => console.error('[UNHANDLED]', e?.stack || e));

const registryMod = await import('../src/source/index.js');
const createSources = registryMod.createSources;
if (!createSources) { console.error('no createSources export found'); process.exit(1); }
const { Fetcher } = await import('../src/utils/index.js');
const registry = createSources(new Fetcher());
const source = registry.find(s => s.id === sid);
if (!source) { console.error(`source ${sid} not in registry`); process.exit(1); }

const ctx = {
  hostUrl: new URL('http://127.0.0.1:7161'),
  id: 'task257-direct',
  ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
};

// id parsing: the addon passes TmdbId/ImdbId objects; reproduce via the addon's parser
const { ImdbId } = await import('../src/utils/index.js');
const parsed = ImdbId.fromString(imdb);

const t0 = Date.now();
try {
  const results = await source.handleInternal(ctx, type, parsed);
  console.log(`\n>>> ${sid} ${type} ${imdb}: ${Array.isArray(results) ? results.length : '?'} results in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  for (const r of (results || []).slice(0, 5)) console.log('   ', String(r.url).slice(0, 110));
} catch (e) {
  console.log(`\n>>> ${sid} THREW in ${((Date.now() - t0) / 1000).toFixed(1)}s:`, e?.stack || e);
}
process.exit(0);
