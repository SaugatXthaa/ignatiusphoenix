// Task 255 — source-level E2E: real production chains through the fixed
// gofile resolver. RogMovies (Dhamaal 4 — Task 254's 2160p gofile post) and
// MoviesMod (Inception). Cards carrying store-*.gofile.io direct links = the
// gofile legs restored.
const path = require('node:path');
const fs = require('node:fs');

(async () => {
  const rog = require(path.join(process.cwd(), 'src/nuvio/rogmovies.cjs'));
  console.log('== RogMovies: Dhamaal 4 (tt27548557) ==');
  let t0 = Date.now();
  try {
    const cards = await rog.getStreams('tt27548557', 'movie', null, null);
    console.log(`cards: ${(cards || []).length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    for (const c of (cards || []).slice(0, 8)) {
      console.log(`  - [${c.quality || c.name || '?'}] ${(c.url || '').slice(0, 100)}`);
    }
  } catch (e) { console.log('rog ERR', String(e.message).slice(0, 100)); }

  const mm = require(path.join(process.cwd(), 'src/nuvio/moviesmod.cjs'));
  console.log('== MoviesMod: Inception (tt1375666) ==');
  t0 = Date.now();
  try {
    const cards = await mm.getStreams('tt1375666', 'movie', null, null);
    console.log(`cards: ${(cards || []).length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    for (const c of (cards || []).slice(0, 8)) {
      console.log(`  - [${c.quality || c.name || '?'}] ${(c.url || '').slice(0, 100)}`);
    }
  } catch (e) { console.log('mm ERR', String(e.message).slice(0, 100)); }
})();
