// Task 69: production verification — round convergence + latency on fresh
// titles, compared against the pre-fix baseline (r1 0 / r2 22 / r3 41 / r4 70
// / r5 76, every round 40-63s).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function hit(path) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE + path, { signal: AbortSignal.timeout(120000) });
    const d = await res.json();
    return { ms: Date.now() - t0, count: (d.streams || []).length, cache: res.headers.get('cache-control'), json: d };
  } catch (e) { return { ms: Date.now() - t0, count: -1, error: String(e).slice(0, 80) }; }
}

function bySource(streams) {
  const by = {};
  for (const s of streams) {
    const m = /phoenix-([a-z0-9_]+)-/i.exec(s.behaviorHints?.bingeGroup || '');
    const k = m ? m[1] : '?';
    by[k] = (by[k] || 0) + 1;
  }
  return Object.entries(by).sort((a, b) => b[1] - a[1]);
}

const id = process.env.PROBE_ID || 'tt1160419'; // Dune — pre-fix baseline exists
const path = `/stream/movie/${id}.json`;
console.log(`=== MOVIE ${id} (pre-fix: r1 0 / r2 22 / r3 41 / r4 70 / r5 76 @ 40-63s) ===`);
for (let r = 1; r <= 3; r++) {
  const a = await hit(path);
  console.log(`r${r}: ${a.count} cards in ${(a.ms / 1000).toFixed(1)}s cache=${a.cache}`);
  if (a.count > 0 && r === 3) console.log('   ' + bySource(a.json.streams).slice(0, 14).map(([k, v]) => `${k}:${v}`).join(' '));
  if (r < 3) await sleep(1500);
}

console.log(`=== debug telemetry ${id} ===`);
const dbg = await hit(`/debug/stream?type=movie&id=${id}`);
console.log(`debug: ${dbg.json.totalStreams} cards in ${(dbg.ms / 1000).toFixed(1)}s partial=${dbg.json.partial} earlyShip=${JSON.stringify(dbg.json.earlyShip)} settled=${(dbg.json.sources || []).length}`);

console.log('=== SERIES JJK S1E1 (anime must still deliver) ===');
const s1 = await hit('/stream/series/tmdb:95479:1:1.json');
console.log(`r1: ${s1.count} cards in ${(s1.ms / 1000).toFixed(1)}s`);
if (s1.count > 0) {
  const b = bySource(s1.json.streams);
  const animeSrcs = b.filter(([k]) => /anime|hianime|anikai|anichan|anibd|anikage|anikoto|allwish|nikastream|reamine|reamime|zxc|2dhive|anidoor|itachi|animesuge|animesdigital|anineko|animotv|anikototv/i.test(k));
  console.log('   anime-class cards: ' + animeSrcs.map(([k, v]) => `${k}:${v}`).join(' '));
  const html = s1.json.streams.filter(s => /\.html?(?:$|\?)/i.test(s.url || '') && !/zxcstream|zorox/.test(s.url || '')).length;
  const subs = s1.json.streams.filter(s => Array.isArray(s.subtitles) && s.subtitles.length > 0).length;
  console.log(`   html=${html} (must 0), subs=${subs}/${s1.count}`);
}
