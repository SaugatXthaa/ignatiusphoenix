#!/usr/bin/env node
/** Task 186c: isolate handleInternal rejection — getTmdbId / getTmdbNameAndYear */
import { Fetcher } from '../src/utils/Fetcher.js';
import { getTmdbId, getTmdbNameAndYear } from '../src/utils/index.js';

const fetcher = new Fetcher(console);
const ctx = { hostUrl: new URL('http://localhost:7000/'), id: 'task186c-local', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };

for (const id of ['tt1375666', 'tt4154796', 'tt22248376:1:1']) {
  try {
    const tmdbId = await getTmdbId(fetcher, ctx, id);
    console.log(`${id} -> tmdb`, JSON.stringify(tmdbId));
    try {
      const [name, year] = await getTmdbNameAndYear(fetcher, ctx, tmdbId);
      console.log(`   name/year: ${name} (${year})`);
    } catch (e) {
      console.log(`   getTmdbNameAndYear FAILED:`, e?.message, e?.cause?.message || '');
    }
  } catch (e) {
    console.log(`${id} getTmdbId FAILED:`, e?.message, e?.cause?.message || '', e?.stack?.split('\n')[1] || '');
  }
}
