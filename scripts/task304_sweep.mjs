// Task 304 — 6-source durable repair: prod re-verification sweep.
// vegamovies2 / rogmovies / anichan (fixed in Task 301 fix phase — must STILL
// deliver), bollyflix / animecube / mapple (honest zeros — re-attempt).
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

const PROBES = [
  { id: 'vegamovies2', type: 'movie', tid: 'tmdb:693134', label: 'Dune2 (Bollywood-adjacent catalog)' },
  { id: 'vegamovies2', type: 'series', tid: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1 (season-pack class)' },
  { id: 'rogmovies', type: 'movie', tid: 'tt8178634', label: 'RRR (Task-301 catalog-correct title)' },
  { id: 'rogmovies', type: 'series', tid: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1' },
  { id: 'anichan', type: 'series', tid: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1 (Task-301 revived title)' },
  { id: 'anichan', type: 'series', tid: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
  { id: 'bollyflix', type: 'movie', tid: 'tt8178634', label: 'RRR' },
  { id: 'bollyflix', type: 'movie', tid: 'tt2119532', label: 'Hacksaw Ridge' },
  { id: 'animecube', type: 'series', tid: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1' },
  { id: 'animecube', type: 'movie', tid: 'tmdb:229192', label: 'Demon Hunter (donghua-catalog probe, Task 301)' },
  { id: 'mapple', type: 'movie', tid: 'tmdb:1081003', label: 'Supergirl (Task-288 verified title)' },
  { id: 'mapple', type: 'series', tid: 'tmdb:209867:1:1', label: 'Frieren S1E1' },
];

for (const p of PROBES) {
  const url = `${BASE}/debug/source/${p.id}?type=${p.type}&id=${encodeURIComponent(p.tid)}&wait=30000`;
  const t0 = Date.now();
  try {
    const r = await fetch(url);
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`[${p.id}] ${p.label} → count=${j.count} in ${j.durationMs}ms (wall ${dt}s)`);
    if ((j.logs || []).length) console.log('   logs:', j.logs.slice(0, 3).join(' | ').slice(0, 220));
  } catch (e) {
    console.log(`[${p.id}] ${p.label} → PROBE ERROR: ${e.message}`);
  }
}
process.exit(0);
