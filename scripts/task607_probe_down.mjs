// Task 607: batch-verify the down sources on PRODUCTION /debug/source with
// real probes (concurrency 5, 40s cap each). Prints verdict + first cards.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
// movie probe: Spider-Man: Brand New Day is not ideal for all; use a stable
// recent movie (Dune Part Two tmdb:693134) + series (GoT-like Frieren 209867 S1E1) for anime.
const MOVIE = 'tmdb:693134';
const TV = 'tmdb:209867:1:1';

// Anime-leaning sources get the TV probe; movie/series sources get both.
const ANIME_SOURCES = ['animegg','animesalt','gogoanime','animeflix','anichan','animesuge','animotvslash','gotaku','animesdigital','nekowatch','hianime','animekai','itachi','toonworld4all','vidora','atlantic'];
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [
  // the fresh-DOWN list from the monitor sweep (2026-11-20 22:06-22:08Z)
  'animeflix','animo','animegg','peckle','playimdb','videasy','animesdigital',
  'rivestream','desiflix','anichan','animesuge','animotvslash','bollyflix',
  'nikastream','tenies','animesalt','gotaku','gogoanime','anisnatch','movies4u',
];

async function probe(src) {
  const isAnime = ANIME_SOURCES.includes(src);
  const id = isAnime ? TV : MOVIE;
  const type = isAnime ? 'series' : 'movie';
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${id}&wait=14000`, { signal: AbortSignal.timeout(45000) });
    const j = await r.json().catch(() => null);
    const ms = Date.now() - t0;
    if (!j) return { src, up: false, n: 0, ms, err: 'bad-json http=' + r.status };
    const results = j.results || [];
    return { src, up: results.length > 0, n: results.length, ms, logs: j.logs || [] };
  } catch (e) {
    return { src, up: false, n: 0, ms: Date.now() - t0, err: e.message };
  }
}

const pool = [...targets];
const out = [];
async function worker() {
  while (pool.length) {
    const s = pool.shift();
    const r = await probe(s);
    out.push(r);
    console.log(`${r.up ? 'UP  ' : 'DOWN'} ${s.padEnd(14)} n=${String(r.n).padEnd(4)} ${r.ms}ms ${r.err || ''}`);
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
console.log('\n=== SUMMARY ===');
const up = out.filter(r => r.up), down = out.filter(r => !r.up);
console.log('UP:', up.map(r => r.src).join(' '));
console.log('DOWN:', down.map(r => r.src).join(' '));
// Dump the last meaningful log lines for the DOWN ones (error causes)
for (const d of down) {
  const interesting = (d.logs || []).filter(l => /fail|error|refus|timeout|404|403|429|0 card|no real|dead/i.test(l)).slice(-6);
  if (interesting.length) console.log(`\n--- ${d.src} logs ---\n` + interesting.map(l => '  ' + l).join('\n'));
}
