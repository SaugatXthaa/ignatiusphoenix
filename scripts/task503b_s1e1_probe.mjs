// Task 503b — decisive check: One Piece S1E1 index-row presence.
// Isolated probe + queryHits delta: hits+1 with count<seed ⇒ rows found but
// card-filtered; hits+0 ⇒ no rows match the query at all.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
async function stats() {
  const j = await (await fetch(`${BASE}/debug/streamcache`, { signal: AbortSignal.timeout(20000) })).json();
  return j.antarcticaIndex;
}
async function probe(type, id) {
  const url = `${BASE}/debug/source/antarctica?type=${type}&id=${encodeURIComponent(id)}&wait=8000`;
  const t0 = Date.now();
  const j = await (await fetch(url, { signal: AbortSignal.timeout(60000) })).json();
  return { count: j.count || 0, logs: (j.logs || []).filter((l) => l.includes('[antarctica]')), ms: Date.now() - t0, timedOut: j.timedOut };
}
const before = await stats();
const r = await probe('series', 'tmdb:37854:1:1');
const after = await stats();
console.log('before: queries=%d hits=%d', before.queries, before.queryHits);
console.log('after : queries=%d hits=%d', after.queries, after.queryHits);
console.log(`S1E1 probe: count=${r.count} timedOut=${r.timedOut} ms=${r.ms}`);
for (const l of r.logs) console.log('log:', l.slice(0, 150));
