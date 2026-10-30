// Task 287 — local end-to-end: real scraper getStreams → inspect stash →
// verify wrapArtemis card shape and what takeValidatedBody holds.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const atl = require_('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

// Minimal ctx shape the Fetcher tolerates (the real one passes {} too)
const { Fetcher } = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
let fetcher;
try {
  fetcher = new Fetcher({ logger: console });
  console.log('Fetcher constructed');
} catch (e) {
  // try alternate constructor shape
  console.log('Fetcher ctor failed:', e.message);
  process.exit(1);
}

const t0 = Date.now();
const streams = await atl.getStreams(27205, 'movie', null, null, {
  title: 'Inception', year: '2010', imdbId: 'tt1375666', hostUrl: 'https://example.com', fetcher, ctx: {},
});
console.log(`getStreams: ${streams.length} cards in ${Date.now() - t0}ms`);
for (const s of streams) {
  console.log('\ncard:', s.quality, '|', s.title);
  console.log('  url:', decodeURIComponent(s.url).slice(0, 200));
}

// Now crack open the stash: takeValidatedBody is exported — but we need the KEY.
// The stash is keyed by RAW upstream urls (pre-wrap). Extract from card urls.
const { URL } = globalThis;
for (const s of streams) {
  const u = new URL(s.url);
  const raw = u.searchParams.get('url');
  if (!raw) continue;
  const hit = atl.takeValidatedBody(raw);
  console.log(`\nstash[${raw.slice(0, 80)}]:`, hit ? `HIT ${hit.length}b head=${hit.slice(0, 40).replace(/\n/g, '|')}` : 'MISS');
}
