#!/usr/bin/env node
// Task 230: direct scraper diagnosis for the instant-bail trio + multishows.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const TARGETS = [
  ['katdrama', '../src/nuvio/katdrama.cjs', { title: 'Queen of Tears', year: 2024, tmdbId: '210474' }, 'tv', 1, 1],
  ['animecube', '../src/nuvio/animecube.cjs', null, 'tv', 1, 1], // tmdb-keyed: Frieren 209867
];

const which = process.argv[2] || 'katdrama';
const t = TARGETS.find(([n]) => n === which);
if (!t) { console.error('unknown target'); process.exit(1); }
const [name, modPath, descriptor, type, season, episode] = t;
const t0 = Date.now();
try {
  const mod = await import(modPath);
  const fn = mod.getStreams || mod.default?.getStreams;
  if (typeof fn !== 'function') { console.log(`[${name}] no getStreams export:`, Object.keys(mod)); process.exit(0); }
  const args = which === 'animecube' ? ['209867', 'tv', 1, 1] : [descriptor, type, season, episode];
  const streams = await Promise.race([
    fn(...args),
    new Promise((r) => setTimeout(() => r('TIMEOUT'), 40000)),
  ]);
  console.log(`[${name}] ${Date.now() - t0}ms → ${Array.isArray(streams) ? streams.length + ' streams' : JSON.stringify(streams)?.slice(0, 200)}`);
  if (Array.isArray(streams)) for (const s of streams.slice(0, 3)) console.log('  sample:', (s.name || s.title || '').slice(0, 100), '|', String(s.url).slice(0, 90));
} catch (e) {
  console.log(`[${name}] ERROR ${Date.now() - t0}ms: ${e?.message || e}`);
  if (e?.stack) console.log(e.stack.split('\n').slice(0, 4).join('\n'));
}
process.exit(0);
