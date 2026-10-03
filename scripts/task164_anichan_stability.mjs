// Task 164: AniChan stability watch (track ②) — multi-title prod E2E rounds.
// Usage: node scripts/task164_anichan_stability.mjs [round]
// Measures anichan card counts across 3 anime titles on the REAL prod
// stream route, spaced 4s (Render free-tier fake-zero protocol: staggered).
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const ROUND = process.argv[2] || '1';
const ANIME = [
  ['tt22248376:1:1', 'Frieren S1E1'],
  ['tt12343534:1:1', 'JujutsuKaisen S1E1'],
  ['tt13616990:1:1', 'SpyXFamily S1E1'],
];
const srcOf = s => s._src || s.sourceIdentifier || '?';

console.log(`=== AniChan stability round ${ROUND} @ ${new Date().toISOString()} ===`);
for (const [id, name] of ANIME) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${PROD}/stream/series/${id}.json`, { signal: AbortSignal.timeout(115000) });
    const j = await r.json().catch(() => null);
    const streams = j?.streams || [];
    const counts = {};
    for (const s of streams) counts[srcOf(s)] = (counts[srcOf(s)] || 0) + 1;
    const anichan = streams.filter(s => srcOf(s) === 'anichan');
    console.log(`${name} (${id}): HTTP ${r.status} total=${streams.length} ${((Date.now() - t0) / 1000).toFixed(1)}s | anichan=${anichan.length}`);
    const a = anichan[0];
    if (a) console.log(`   [anichan] ${((a.title || a.name || '').replace(/\n/g, ' · ')).slice(0, 130)}`);
  } catch (e) {
    console.log(`${name} (${id}): ERROR ${String(e?.message || e).slice(0, 70)}`);
  }
  await new Promise(r => setTimeout(r, 15000));
}
