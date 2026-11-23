// Task 616: probe each down source solo on production to classify why.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const DOWN = ['animo','playimdb','videasy','animesdigital','imdbplay','vivarium','animotvslash','bollyflix','rogmovies','moviesmod','tenies','gotaku','animecube','anisnatch','movies4u','vidbolt'];
const probes = [
  { id: '*', type: 'movie',  ids: ['tt0113243'] },        // Se7en — movies
  { id: '*', type: 'series', ids: ['tmdb:1399:1:1'] },     // GoT S1E1
];
const WAIT = 20000;

async function probe(src, type, id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${id}&wait=${WAIT}`, { signal: AbortSignal.timeout(WAIT + 20000) });
    const j = await res.json();
    const count = j.count ?? 0;
    const logs = (j.logs || []).slice(-3).map(l => l.slice(0, 150));
    return { src, type, id, count, ms: j.durationMs, logs };
  } catch (e) {
    return { src, type, id, count: -1, ms: Date.now() - t0, logs: ['PROBE ERROR ' + (e.message || e)] };
  }
}

(async () => {
  for (const src of DOWN) {
    const m = await probe(src, 'movie', 'tt0113243');
    console.log(`${src} [movie]: count=${m.count} ms=${m.ms}${m.logs.length ? '  | ' + m.logs.join(' ~ ') : ''}`);
  }
  console.log('--- series round ---');
  for (const src of DOWN) {
    const s = await probe(src, 'series', 'tmdb:1399:1:1');
    console.log(`${src} [series]: count=${s.count} ms=${s.ms}${s.logs.length ? '  | ' + s.logs.join(' ~ ') : ''}`);
  }
})();
