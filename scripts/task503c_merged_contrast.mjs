// Task 503c — the contrast: one merged all-sources round vs the antarctica subset.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const url = `${BASE}/debug/stream?type=series&id=tt0903747:1:1&wait=28000`;
const t0 = Date.now();
const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
const j = await res.json().catch(() => null);
const ms = Date.now() - t0;
console.log(`merged round: HTTP ${res.status}, ${ms}ms, totalStreams = ${j.totalStreams}, sourceCount = ${j.sourceCount}, partial = ${j.partial}`);
const srcs = Array.isArray(j.sources) ? j.sources : [];
const delivering = srcs.filter((s) => (s.count || 0) > 0);
console.log(`sources delivering: ${delivering.length}/${srcs.length}`);
for (const s of delivering.slice(0, 25)) console.log(`  ${String(s.id || s.source || '').padEnd(18)} ${s.count}`);
const antRow = srcs.find((s) => s.id === 'antarctica');
console.log(`antarctica row: ${JSON.stringify(antRow || 'ABSENT')}`);
