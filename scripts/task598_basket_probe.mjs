// Task 598 — monitor-basket fidelity probes.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const P = [
  { id: 'desiflix', type: 'movie', idRaw: 'tmdb:438695', label: 'Dune 2' },
  { id: 'desiflix', type: 'movie', idRaw: 'tmdb:27205', label: 'Inception' },
  { id: 'desiflix', type: 'movie', idRaw: 'tmdb:324857', label: 'Spider-Man NWH' },
  { id: 'rivestream', type: 'movie', idRaw: 'tmdb:438695', label: 'Dune 2' },
  { id: 'rivestream', type: 'movie', idRaw: 'tmdb:27205', label: 'Inception' },
  { id: 'onetouchtv', type: 'series', idRaw: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
  { id: 'onetouchtv', type: 'series', idRaw: 'tmdb:66732:1:1', label: 'Stranger Things S1E1' },
];
const CONC = 3;
for (let i = 0; i < P.length; i += CONC) {
  await Promise.all(P.slice(i, i + CONC).map(async (e) => {
    const q = new URLSearchParams({ type: e.type, id: e.idRaw, wait: '24000' });
    try {
      const res = await fetch(`${BASE}/debug/source/${e.id}?${q}`, { signal: AbortSignal.timeout(70000) });
      const j = await res.json().catch(async () => ({ parseError: 1 }));
      console.log('== ' + e.id + ' ' + e.label + ' → count=' + (j.count ?? '?') + ' in ' + Math.round((j.durationMs || 0) / 1000) + 's');
      for (const l of (j.logs || []).filter(l => /playable|no results|error|timeout|match/i.test(l)).slice(-3)) console.log('    ' + l.slice(0, 140));
    } catch (err) { console.log('== ' + e.id + ' ' + e.label + ' FAIL ' + err.message); }
  }));
}
console.log('DONE');
