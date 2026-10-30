#!/usr/bin/env node
// Task 262 recon — TMDB season structures for Conan/Naruto + ani.pm catalog
// shapes (flat vs per-season) to choose absolute-episode spot-check shapes.
const K = '439c478a771f35c05022f9feabcca01c';

async function tmdb(id) {
  const r = await fetch(`https://api.themoviedb.org/3/tv/${id}?api_key=${K}`, { signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return {
    name: j.name,
    seasons: (j.seasons || []).map(s => ({ n: s.season_number, eps: s.episode_count, name: s.name })).filter(s => s.eps > 0),
    lastAir: j.last_air_date,
  };
}

async function anipm(q) {
  const r = await fetch(`https://ani.pm/api/anime/search?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  return (j.items || []).slice(0, 6).map(i => ({ id: i.id, title: i.title, native: i.native, type: i.type, epCount: i.episodeCount, sub: i.subCount, dub: i.dubCount, season: i.season }));
}

console.log('── TMDB structures ──');
for (const [label, id] of [['Conan tt0242376→30983', 30983], ['Naruto→31910', 31910], ['Shippuden→31911', 31911]]) {
  try {
    const t = await tmdb(id);
    const total = t.seasons.filter(s => s.n > 0).reduce((a, s) => a + s.eps, 0);
    console.log(`${label}: ${t.name} | seasons: ${t.seasons.map(s => `S${s.n}=${s.eps}`).join(' ')} | absTotal(S+)=${total} | lastAir=${t.lastAir}`);
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); }
}

console.log('\n── ani.pm catalog shapes ──');
for (const q of ['Detective Conan', 'Meitantei Conan', 'Case Closed', 'Naruto', 'Naruto Shippuden']) {
  try {
    const rows = await anipm(q);
    console.log(`q="${q}":`);
    for (const r of rows) console.log(`  id=${r.id} "${r.title}" (${r.native}) type=${r.type} epCount=${r.epCount} sub=${r.sub} dub=${r.dub} season=${r.season}`);
  } catch (e) { console.log(`q="${q}": ERROR ${e.message}`); }
}
