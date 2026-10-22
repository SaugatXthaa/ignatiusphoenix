// t316 — cinecat logs for RRR (zero) + Hacksaw (4) with the new legs
const BASE = 'http://localhost:7161';
for (const t of [
  { label: 'RRR', type: 'movie', id: 'tmdb:675360' },
  { label: 'Hacksaw', type: 'movie', id: 'tmdb:324786' },
]) {
  const r = await fetch(`${BASE}/debug/source/cinecat?type=${t.type}&id=${encodeURIComponent(t.id)}&wait=1000`, { signal: AbortSignal.timeout(90000) });
  const j = await r.json();
  console.log(`\n== ${t.label}: count=${j.count} dur=${j.durationMs}`);
  for (const l of j.logs || []) console.log('  ', String(l).slice(0, 240));
}
