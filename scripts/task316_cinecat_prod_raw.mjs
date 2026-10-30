// Task 316 — dump full prod debug JSON for cinecat Hacksaw Ridge + Frieren
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
for (const t of [
  { label: 'Hacksaw', type: 'movie', id: 'tmdb:324786' },
  { label: 'Frieren S2E1', type: 'series', id: 'tmdb:209867:2:1' },
]) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/debug/source/cinecat?type=${t.type}&id=${encodeURIComponent(t.id)}&full=1&wait=2000`, { signal: AbortSignal.timeout(120000) });
  const j = await r.json();
  console.log(`\n===== ${t.label} (${Date.now() - t0}ms) count=${j.count} dur=${j.durationMs} =====`);
  console.log('LOGS:\n' + (j.logs || []).join('\n'));
  for (const res of j.results || []) {
    console.log(`CARD: format=${res.format} metaTitle=${res.meta?.title} url=${String(res.url).slice(0, 110)}`);
  }
}
