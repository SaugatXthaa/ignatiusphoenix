// Task 598 — class-fitting probes for the ambiguous rows.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const P = [
  { id: 'asiantv',      type: 'series', idRaw: 'tmdb:93405:1:1' },   // Squid Game S1E1 (its Task-416 pool)
  { id: 'onetouchtv',   type: 'series', idRaw: 'tmdb:1399:1:1' },    // GoT S1E1
  { id: 'onetouchtv-m', src: 'onetouchtv', type: 'movie', idRaw: 'tmdb:1726' }, // Iron Man
  { id: 'animotvslash', type: 'series', idRaw: 'tmdb:209867:1:1' },  // Frieren S1E1 (anime lane)
  { id: 'animecube',    type: 'series', idRaw: 'tmdb:101172:1:1' },  // Swallowed Star S1E1 (donghua)
  { id: 'katdrama-s',   src: 'katdrama', type: 'series', idRaw: 'tmdb:93405:1:1' }, // katdrama with Squid Game
];
const CONC = 3;
for (let i = 0; i < P.length; i += CONC) {
  await Promise.all(P.slice(i, i + CONC).map(async (entry) => {
    const q = new URLSearchParams({ type: entry.type, id: entry.idRaw, wait: '28000' });
    try {
      const res = await fetch(`${BASE}/debug/source/${entry.src || entry.id}?${q}`, { signal: AbortSignal.timeout(75000) });
      const j = await res.json().catch(async () => ({ parseError: true }));
      console.log(`\n===== ${entry.id} [${entry.type}] count=${j.count ?? '?'}`);
      for (const l of (j.logs || []).slice(0, 14)) console.log('  ' + l.slice(0, 170));
      for (const r of (j.results || []).slice(0, 2)) console.log('  card: ' + String(r.url || '').slice(0, 100));
    } catch (e) { console.log(`\n===== ${entry.id} FAIL: ${e.message}`); }
  }));
}
console.log('\nDONE');
