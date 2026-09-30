#!/usr/bin/env node
// Task 146: castle search rows inspection — which row does the matcher pick for Infinity Castle?
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
// import internals
const castleUrl = new URL('../src/nuvio/castle.cjs', import.meta.url).href;
const castle = await import(castleUrl);
const mod = await import(new URL('../src/nuvio/castle.cjs', import.meta.url).href);

// re-implement search using exported primitives (searchByKeyword is not exported — use getStreams path? simpler: call internal via getStreams with CASTLE_DEBUG)
process.env.CASTLE_DEBUG = '1';

const tmdbId = { title: 'Demon Slayer: Kimetsu no Yaiba Infinity Castle', year: 2025, id: 1311031 };
const streams = await mod.getStreams(tmdbId, 'movie', null, null);
console.log('\n→ streams returned:', streams.length);
for (const s of streams) console.log('  ', s.name, '|', (s.url || '').slice(0, 90));

// Also test a TV title to see matching behavior there
console.log('\n── TV check: Demon Slayer S1E1 ──');
const st2 = await mod.getStreams({ title: 'Demon Slayer: Kimetsu no Yaiba', year: 2019, id: 85937 }, 'tv', 1, 1);
console.log('→ streams:', st2.length, st2.map(s => s.name));
