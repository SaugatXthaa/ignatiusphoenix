// Task 69: final production matrix — fresh-boot convergence on a movie +
// series, then steady-state re-open latency.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function hit(path) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(120000) });
  const d = await res.json();
  return { ms: Date.now() - t0, count: (d.streams || []).length, cache: res.headers.get('cache-control'), json: d };
}
function bySource(streams) {
  const by = {};
  for (const s of streams) {
    const m = /phoenix-([a-z0-9_]+)-/i.exec(s.behaviorHints?.bingeGroup || '');
    by[m ? m[1] : '?'] = (by[m ? m[1] : '?'] || 0) + 1;
  }
  return Object.entries(by).sort((a, b) => b[1] - a[1]);
}

console.log('=== MOVIE Inception tt1375666 (fresh boot) ===');
for (let r = 1; r <= 3; r++) {
  const a = await hit('/stream/movie/tt1375666.json');
  console.log(`r${r}: ${a.count} cards in ${(a.ms / 1000).toFixed(1)}s cache=${a.cache}`);
  if (r === 3) console.log('   ' + bySource(a.json.streams).slice(0, 12).map(([k, v]) => `${k}:${v}`).join(' '));
  await sleep(1200);
}
console.log('=== SERIES Squid Game S1E1 ===');
for (let r = 1; r <= 2; r++) {
  const a = await hit('/stream/series/tt10919420:1:1.json');
  const subs = a.json.streams.filter(s => Array.isArray(s.subtitles) && s.subtitles.length > 0).length;
  const html = a.json.streams.filter(s => /\.html?(?:$|\?)/i.test(s.url || '') && !/zxcstream|zorox/.test(s.url || '')).length;
  console.log(`r${r}: ${a.count} cards in ${(a.ms / 1000).toFixed(1)}s cache=${a.cache} subs=${subs}/${a.count} html=${html}`);
  await sleep(1200);
}
console.log('=== steady-state re-opens (Inception r4-r5) ===');
for (let r = 4; r <= 5; r++) {
  const a = await hit('/stream/movie/tt1375666.json');
  console.log(`r${r}: ${a.count} cards in ${(a.ms / 1000).toFixed(1)}s cache=${a.cache}`);
  await sleep(1200);
}
