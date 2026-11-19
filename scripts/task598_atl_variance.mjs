// Task 598 — atlantic title-variance probe.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const titles = [
  { t: 'movie', id: 'tmdb:1726', label: 'Iron Man' },
  { t: 'movie', id: 'tmdb:155', label: 'The Dark Knight' },
  { t: 'series', id: 'tmdb:1396:1:1', label: 'Breaking Bad S1E1' },
  { t: 'series', id: 'tmdb:93405:1:1', label: 'Squid Game S1E1' },
];
for (const t of titles) {
  const q = new URLSearchParams({ type: t.t, id: t.id, wait: '25000' });
  try {
    const res = await fetch(`${BASE}/debug/source/atlantic?${q}`, { signal: AbortSignal.timeout(70000) });
    const j = await res.json().catch(async () => ({ parseError: 1 }));
    const lanes = (j.logs || []).filter(l => /fetcher fail|ok \+|cards in|gate\[|fs-embed|chione/.test(l)).slice(-7);
    console.log('== ' + t.label + ' → count=' + (j.count ?? '?'));
    for (const l of lanes) console.log('    ' + l.slice(0, 150));
  } catch (e) { console.log('== ' + t.label + ' FAIL ' + e.message); }
}
console.log('DONE');
