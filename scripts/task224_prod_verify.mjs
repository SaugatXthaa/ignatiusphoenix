// Task 224 — prod verification of gogo mapping + secondaries.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const CASES = [
  ['One Piece S1E1', 'tmdb:37854:1:1'],
  ['One Piece S21E1095 (absolute)', 'tmdb:37854:21:1095'],
  ['Demon Slayer S1E1', 'tmdb:85937:1:1'],
  ['Demon Slayer S3E1 (cumulative=34)', 'tmdb:85937:3:1'],
  ['Frieren S2E1', 'tmdb:209867:2:1'],
  ['MHA S8E1 (Final Season)', 'tmdb:65930:8:1'],
];
const out = [];
for (const [name, id] of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/gogoanime?type=series&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    const count = Array.isArray(j.results) ? j.results.length : null;
    const logs = (j.logs || []).map((l) => String(l));
    const cards = logs.find((l) => /card\(s\) \(/)?.slice(0, 160) || null;
    const noMatch = logs.find((l) => /no series match|not anime|→ 0/.test(l))?.slice(0, 140) || null;
    const firstTitle = Array.isArray(j.results) && j.results[0]?.title ? String(j.results[0].title).slice(0, 100) : null;
    console.log(`\n== ${name} [${id}] ${Date.now() - t0}ms count=${count}`);
    if (cards) console.log('   ' + cards);
    if (noMatch) console.log('   ' + noMatch);
    if (firstTitle) console.log('   title: ' + firstTitle);
    out.push({ name, id, count, cards, noMatch, firstTitle });
  } catch (e) {
    console.log(`\n== ${name} ERR ${e.message}`);
    out.push({ name, id, error: e.message });
  }
  await new Promise((r) => setTimeout(r, 2500));
}
const fs = await import('fs');
fs.writeFileSync(new URL('./task224_prod_verify.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('\nsaved scripts/task224_prod_verify.json');
