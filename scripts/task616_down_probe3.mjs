// Task 616: down sources — anime titles for anime-only lanes + monitor-known titles.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const WAIT = 20000;

const animeProbes = [
  ['gotaku', 'series', 'tmdb:209867:1:1'],        // Frieren S1E1
  ['animesdigital', 'series', 'tmdb:209867:1:1'],
  ['animecube', 'series', 'tmdb:209867:1:1'],
  ['animo', 'series', 'tmdb:209867:1:1'],
  ['animotvslash', 'series', 'tmdb:209867:1:1'],
  ['anisnatch', 'series', 'tmdb:209867:1:1'],
  // rogmovies/moviesmod: known Hindi-dual titles
  ['rogmovies', 'movie', 'tt15239678'],           // Dune 2
  ['moviesmod', 'movie', 'tt15239678'],
  ['bollyflix', 'movie', 'tt15239678'],
  ['videasy', 'movie', 'tt0113243'],
  ['playimdb', 'movie', 'tt0113243'],
  ['movies4u', 'movie', 'tt15239678'],
  ['vidbolt', 'movie', 'tt15239678'],
];

async function probe(src, type, id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${id}&wait=${WAIT}`, { signal: AbortSignal.timeout(WAIT + 25000) });
    const j = await res.json();
    const logs = (j.logs || []).slice(-2).map(l => l.slice(0, 140));
    return `${src} [${type}]: count=${j.count ?? 0} ms=${j.durationMs}${logs.length ? ' | ' + logs.join(' ~ ') : ''}`;
  } catch (e) {
    return `${src} [${type}]: PROBE-ERROR ${String(e.message || e).slice(0, 80)}`;
  }
}

async function pool(items, worker, size) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await worker(items[idx]); }
  }));
  return out;
}

(async () => {
  const r = await pool(animeProbes, ([s, t, id]) => probe(s, t, id), 4);
  for (const l of r) console.log(l);
})();
