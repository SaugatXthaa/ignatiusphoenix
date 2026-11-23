// Task 616: probe down sources with bounded concurrency (foreground).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const DOWN = ['animo','playimdb','videasy','animesdigital','imdbplay','animotvslash','bollyflix','rogmovies','moviesmod','tenies','gotaku','animecube','anisnatch','movies4u','vidbolt'];
const WAIT = 20000;

async function probe(src, type, id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${id}&wait=${WAIT}`, { signal: AbortSignal.timeout(WAIT + 25000) });
    const j = await res.json();
    const logs = (j.logs || []).slice(-2).map(l => l.slice(0, 130));
    return `${src} [${type}]: count=${j.count ?? 0} ms=${j.durationMs}${logs.length ? ' | ' + logs.join(' ~ ') : ''}`;
  } catch (e) {
    return `${src} [${type}]: PROBE-ERROR ${String(e.message || e).slice(0, 80)} (${Date.now() - t0}ms)`;
  }
}

async function pool(items, worker, size) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await worker(items[idx]);
    }
  }));
  return out;
}

(async () => {
  const r1 = await pool(DOWN, (s) => probe(s, 'movie', 'tt0113243'), 4);
  for (const l of r1) console.log(l);
  console.log('--- series round (only sources that delivered 0 on movie) ---');
  const zero = r1.filter(l => l.includes('count=0')).map(l => l.split(' ')[0]);
  if (zero.length) {
    const r2 = await pool(zero, (s) => probe(s, 'series', 'tmdb:1399:1:1'), 4);
    for (const l of r2) console.log(l);
  }
})();
