// Task 607: deep diagnostics for the 10 verified-down sources — full logs.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const MOVIE = 'tmdb:693134'; // Dune: Part Two
const TV = 'tmdb:209867:1:1'; // Frieren S1E1
const SRC = {
  animegg: ['series', TV], animo: ['series', TV], playimdb: ['movie', MOVIE],
  videasy: ['movie', MOVIE], animesdigital: ['series', TV], nikastream: ['movie', MOVIE],
  bollyflix: ['movie', MOVIE], anisnatch: ['series', TV], gogoanime: ['series', TV],
  movies4u: ['movie', MOVIE],
};
const only = process.argv.slice(2);
for (const [src, [type, id]] of Object.entries(SRC)) {
  if (only.length && !only.includes(src)) continue;
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${id}&wait=16000`, { signal: AbortSignal.timeout(50000) });
    const j = await r.json().catch(() => null);
    console.log(`\n########## ${src} (${type}) ${Date.now() - t0}ms n=${j?.results?.length ?? '?'} ##########`);
    (j?.logs || []).forEach(l => console.log('  ' + l));
  } catch (e) {
    console.log(`\n########## ${src} FETCH-FAIL ${e.message}`);
  }
}
