// Task 316 — cinecat per-title battery on the LOCAL server (full chain),
// measuring per-leg card counts from the /debug/source captured logs.
const BASE = process.env.BATTERY_BASE || 'http://localhost:7199';
const TITLES = [
  { label: 'Hacksaw Ridge', type: 'movie', id: 'tmdb:324786' },
  { label: 'Inception', type: 'movie', id: 'tmdb:27205' },
  { label: 'Dune 2', type: 'movie', id: 'tmdb:693134' },
  { label: 'RRR', type: 'movie', id: 'tmdb:675360' },
  { label: 'Shawshank', type: 'movie', id: 'tmdb:278' },
  { label: 'BreakingBad S1E1', type: 'series', id: 'tmdb:1396:1:1' },
  { label: 'Frieren S2E1', type: 'series', id: 'tmdb:209867:2:1' },
  { label: 'Solo Leveling S1E1', type: 'series', id: 'tmdb:127532:1:1' },
];
const out = [];
for (const t of TITLES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/cinecat?type=${t.type}&id=${encodeURIComponent(t.id)}`, { signal: AbortSignal.timeout(90000) });
    const j = await r.json().catch(() => ({}));
    const results = j.results || j.streams || [];
    const logs = j.logs || j.log || [];
    const legsLine = (Array.isArray(logs) ? logs : [logs]).find((l) => /legs done/.test(String(l))) || '';
    const servers = [...new Set(results.map((x) => String(x.name || '').replace(/^Cinecat - /, '')))];
    out.push({ ...t, ms: Date.now() - t0, n: results.length, servers, legsLine: String(legsLine).slice(0, 220) });
    console.log(`${t.label}: ${results.length} cards @${Date.now() - t0}ms servers=[${servers.join(',')}]`);
    console.log(`   ${legsLine}`);
  } catch (e) { console.log(`${t.label}: ERR ${e.message}`); out.push({ ...t, error: e.message }); }
}
console.log('\nTOTALS: ' + out.map(o => `${o.label}=${o.n ?? 'ERR'}`).join(' '));
