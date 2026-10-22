// Task 69: warm-path verification — subs coverage + convergence tail.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function hit(path) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(120000) });
  const d = await res.json();
  return { ms: Date.now() - t0, count: (d.streams || []).length, cache: res.headers.get('cache-control'), json: d };
}

// JJK r2 — now warm: subs should self-heal (universal subs cached), cards up.
const s2 = await hit('/stream/series/tmdb:95479:1:1.json');
const subs2 = s2.json.streams.filter(s => Array.isArray(s.subtitles) && s.subtitles.length > 0).length;
const html2 = s2.json.streams.filter(s => /\.html?(?:$|\?)/i.test(s.url || '') && !/zxcstream|zorox/.test(s.url || '')).length;
console.log(`JJK r2: ${s2.count} cards in ${(s2.ms / 1000).toFixed(1)}s subs=${subs2}/${s2.count} html=${html2}`);

// Dune r4 — converged total check (pre-fix converged at 76 on r5).
const m4 = await hit('/stream/movie/tt1160419.json');
console.log(`Dune r4: ${m4.count} cards in ${(m4.ms / 1000).toFixed(1)}s cache=${m4.cache}`);

// Warm re-open: fully cached round — should be fast.
const m5 = await hit('/stream/movie/tt1160419.json');
console.log(`Dune r5 (warm re-open): ${m5.count} cards in ${(m5.ms / 1000).toFixed(1)}s cache=${m5.cache}`);
