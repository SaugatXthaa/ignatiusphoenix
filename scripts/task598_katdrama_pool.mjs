// Task 598 — katdrama pool-candidate probes.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const P = [
  { type: 'series', idRaw: 'tmdb:93405:3:1', label: 'Squid Game S3E1' },
  { type: 'movie', idRaw: 'tmdb:438695', label: 'Dune 2' },
  { type: 'movie', idRaw: 'tmdb:10872600', label: 'Spider-Man NWH' },
  { type: 'movie', idRaw: 'tmdb:8178634', label: 'RRR' },
];
for (const e of P) {
  const q = new URLSearchParams({ type: e.type, id: e.idRaw, wait: '22000' });
  try {
    const res = await fetch(`${BASE}/debug/source/katdrama?${q}`, { signal: AbortSignal.timeout(70000) });
    const j = await res.json().catch(async () => ({ parseError: 1 }));
    console.log('== katdrama ' + e.label + ' [' + e.type + '] → count=' + (j.count ?? '?'));
    for (const l of (j.logs || []).filter(l => /card|match|NO |error/i.test(l)).slice(-3)) console.log('    ' + l.slice(0, 140));
  } catch (err) { console.log('== katdrama ' + e.label + ' FAIL ' + err.message); }
}
console.log('DONE');
