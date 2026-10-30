// Task 55 final production verification
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function j(url, timeoutMs = 90000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return res.json();
}

console.log('=== 1. Atlantic isolated (Inception movie / Frieren anime / GoT series) ===');
for (const [label, type, id] of [
  ['Inception movie ', 'movie', 'tmdb:27205'],
  ['Frieren S2E1    ', 'series', 'tmdb:209867:2:1'],
  ['GoT S1E1        ', 'series', 'tmdb:1399:1:1'],
]) {
  const d = await j(`${BASE}/debug/source/atlantic?type=${type}&id=${encodeURIComponent(id)}`);
  const cards = (d.results || []).map(r => `${r.meta?.height}p`).join(',');
  console.log(`  ${label}: count=${d.get ? '' : ''}${d.count} [${cards}] ${d.durationMs}ms timedOut=${!!d.timedOut}`);
  await sleep(8000);
}

console.log('\n=== 2. Full resolve Inception — refresh 1 then refresh 2 ===');
let r1 = await j(`${BASE}/stream/movie/tmdb:27205.json`);
let s1 = r1.streams || [];
console.log(`  r1: ${s1.length} cards | Atlantic=${s1.filter(s => /Atlantic/.test(s.name)).length} | 4K=${s1.filter(s => /4K/.test(s.name)).length} | subs=${s1.filter(s => s.subtitles?.length).length}/${s1.length}`);
await sleep(20000);
let r2 = await j(`${BASE}/stream/movie/tmdb:27205.json`);
let s2 = r2.streams || [];
const atl2 = s2.filter(s => /Atlantic/.test(s.name));
console.log(`  r2: ${s2.length} cards | Atlantic=${atl2.length} | 4KHDHub=${s2.filter(s => /4KHDHub/.test(s.name)).length} | subs=${s2.filter(s => s.subtitles?.length).length}/${s2.length}`);
for (const s of atl2) console.log(`    ${String(s.name).slice(0, 75)}`);

console.log('\n=== 3. Doraemon (user title) — no html cards, subs everywhere ===');
let dr = await j(`${BASE}/stream/movie/tmdb:265712.json`);
let ds = dr.streams || [];
const htmlCards = ds.filter(s => /zxcstream\.xyz\/embed\//.test(String(s.url)) && !/proxy/.test(String(s.url)));
console.log(`  cards=${ds.length} | html cards=${htmlCards.length} (must be 0) | ZXC=${ds.filter(s => /ZXC/.test(s.name)).length} | subs=${ds.filter(s => s.subtitles?.length).length}/${ds.length} | 4K=${ds.filter(s => /4K/.test(s.name)).length}`);

console.log('\n=== 4. ZXC isolated — honest zero while their backend is down ===');
const z = await j(`${BASE}/debug/source/zxcstream?type=movie&id=tmdb:265712`);
console.log(`  count=${z.count} (player-page card eliminated)`);
for (const l of (z.logs || []).slice(-3)) console.log('   LOG:', String(l).slice(0, 120));

console.log('\nDONE');
