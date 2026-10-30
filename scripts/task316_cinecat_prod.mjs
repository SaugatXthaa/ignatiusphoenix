// Task 316 — cinecat on PROD (Render egress) — compare with local
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const TITLES = [
  { label: 'Hacksaw Ridge', type: 'movie', id: 'tmdb:324786' },
  { label: 'Inception', type: 'movie', id: 'tmdb:27205' },
  { label: 'Dune 2', type: 'movie', id: 'tmdb:693134' },
  { label: 'Shawshank', type: 'movie', id: 'tmdb:278' },
  { label: 'BreakingBad S1E1', type: 'series', id: 'tmdb:1396:1:1' },
  { label: 'Frieren S2E1', type: 'series', id: 'tmdb:209867:2:1' },
];
const out = [];
for (const t of TITLES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/cinecat?type=${t.type}&id=${encodeURIComponent(t.id)}`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => ({}));
    const results = j.results || j.streams || [];
    const logs = j.logs || j.log || [];
    const logArr = Array.isArray(logs) ? logs : [logs];
    const legsLine = logArr.find((l) => /legs done/.test(String(l))) || '';
    const engineLine = logArr.find((l) => /engine wave/.test(String(l))) || '';
    const titles = results.map((x) => String(x.name || x.title || '').replace(/^Cinecat - /, '')).slice(0, 12);
    out.push({ ...t, ms: Date.now() - t0, n: results.length });
    console.log(`${t.label}: ${results.length} cards @${Date.now() - t0}ms`);
    console.log(`   ${String(engineLine).slice(0, 200)}`);
    console.log(`   ${String(legsLine).slice(0, 220)}`);
    if (t.n === undefined || results.length <= 2) console.log(`   names: ${titles.join(' | ')}`);
  } catch (e) { console.log(`${t.label}: ERR ${e.message}`); }
}
console.log('\nTOTALS: ' + out.map(o => `${o.label}=${o.n ?? 'ERR'}`).join(' '));
