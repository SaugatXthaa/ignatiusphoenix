// Task 598 — full-log probe for the sources that returned 0 without visible errors.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const T = {
  movie: { id: 'tmdb:1726', type: 'movie' },
  series: { id: 'tmdb:1396:1:1', type: 'series' },
  anime: { id: 'tmdb:209867:1:1', type: 'series' },
};
const PROBES = [
  { id: 'animesdigital', t: T.anime },
  { id: 'animecube',     t: T.anime },
  { id: 'playimdb',      t: T.movie },
  { id: 'onetouchtv',    t: T.series },
  { id: 'animotvslash',  t: T.series },
  { id: 'asiantv',       t: T.series },
];
const CONC = 3;
for (let i = 0; i < PROBES.length; i += CONC) {
  await Promise.all(PROBES.slice(i, i + CONC).map(async (entry) => {
    const q = new URLSearchParams({ type: entry.t.type, id: entry.t.id, wait: '28000' });
    const t0 = Date.now();
    try {
      const res = await fetch(`${BASE}/debug/source/${entry.id}?${q}`, { signal: AbortSignal.timeout(75000) });
      const j = await res.json().catch(async () => ({ parseError: true }));
      console.log(`\n===== ${entry.id} [${entry.t.type}] count=${j.count ?? '?'} in ${Math.round((Date.now() - t0) / 1000)}s`);
      for (const l of (j.logs || []).slice(0, 40)) console.log('  ' + l.slice(0, 180));
    } catch (e) {
      console.log(`\n===== ${entry.id} PROBE FAIL: ${e.message}`);
    }
  }));
}
console.log('\nDONE');
