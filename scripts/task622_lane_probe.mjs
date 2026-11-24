// Task 622 — direct in-process lane probe with FULL console capture.
// Boots specific source classes directly (no server), runs both probes,
// prints every log line so failure causes are visible end to end.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const which = process.argv[2] || '';
const laneType = process.argv[3] || 'both';

process.env.DISABLED_SOURCES = '';
// avoid the Turso store paths; pure lane probes
process.env.USERSTORE_DISABLE = '1';

const { Fetcher } = require_('../src/utils/Fetcher.js');
const logger = { debug: () => {}, info: () => {}, warn: (...a) => console.log('[w]', ...a), error: (...a) => console.log('[e]', ...a) };
const fetcher = new Fetcher(logger);

const { createSources } = require_('../src/source/index.js');
const sources = createSources(fetcher);

const TARGETS = (which || '').split(',').filter(Boolean);
const PROBES = [
  { type: 'movie', id: 'tmdb:1726' },      // Iron Man
  { type: 'series', id: 'tmdb:209867:1:1' }, // Frieren S1E1
];
const want = PROBES.filter(p => laneType === 'both' || p.type === laneType);

const { TmdbId, ImdbId } = require_('../src/utils/index.js');

for (const t of TARGETS) {
  const src = sources.find(s => s.id === t);
  if (!src) { console.log(`source '${t}' NOT FOUND; have: ${sources.map(s => s.id).join(',')}`); continue; }
  console.log(`\n########## ${t} (${src.constructor.name}) ##########`);
  for (const p of want) {
    let parsed;
    try {
      parsed = p.id.startsWith('tmdb:') ? TmdbId.fromString(p.id.replace('tmdb:', '')) : ImdbId.fromString(p.id);
    } catch (e) { console.log('id parse fail', e.message); continue; }
    const ctx = { hostUrl: new URL('http://127.0.0.1:7000/'), id: '', ip: '127.0.0.1', config: { multi: 'on', en: 'on' }, addonConfig: {} };
    const t0 = Date.now();
    try {
      const res = await Promise.race([
        src.handleInternal(ctx, p.type, parsed),
        new Promise(r => setTimeout(() => r({ __timeout: true }), 50000)),
      ]);
      const dt = Date.now() - t0;
      if (res?.__timeout) { console.log(`[${p.type}] TIMEOUT @${dt}ms`); continue; }
      console.log(`[${p.type}] -> ${Array.isArray(res) ? res.length : '?'} cards @${dt}ms`);
      (res || []).slice(0, 3).forEach(c => console.log('   card:', String(c?.meta?.title || '').slice(0, 90), '| h:', c?.meta?.height, '| url:', String(c?.url?.href || c?.url || '').slice(0, 80)));
    } catch (e) {
      console.log(`[${p.type}] THREW @${Date.now() - t0}ms:`, String(e?.message || e).slice(0, 200));
    }
  }
}
process.exit(0);
