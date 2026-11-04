#!/usr/bin/env node
// Task 460: production stream availability probe (read-only, real-user door).
// Usage: node scripts/task460_prod_stream_probe.mjs <ttId> [ttId2 ...]
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ids = process.argv.slice(2);
if (!ids.length) { console.error('usage: task460_prod_stream_probe <ttId...>'); process.exit(1); }
for (const id of ids) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/stream/movie/${id}.json`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => null);
    const streams = (j && j.streams) || [];
    const bySrc = {};
    for (const s of streams) {
      const k = s._src || '?';
      bySrc[k] = (bySrc[k] || 0) + 1;
    }
    const order = Object.entries(bySrc).sort((a, b) => b[1] - a[1]);
    console.log(`\n== ${id}: ${streams.length} cards in ${((Date.now()-t0)/1000).toFixed(1)}s ==`);
    console.log(order.map(([k, v]) => `${k}:${v}`).join(' '));
    if (!streams.length) console.log('EMPTY RESPONSE BODY:', JSON.stringify(j).slice(0, 200));
  } catch (e) {
    console.log(`\n== ${id}: ERROR ${e.message} after ${((Date.now()-t0)/1000).toFixed(1)}s ==`);
  }
}
