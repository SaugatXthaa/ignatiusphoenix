#!/usr/bin/env node
/** Series background-cache delivery test: fresh request → wait 50s → refresh. */
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const NEEDLES = ['4khdhub', 'hdhub4u', 'movieshunt', 'moviesdrive', 'uhdmovies'];
const attr = (streams) => {
  const hit = {};
  for (const s of streams) {
    const full = `${s.title || ''}\n${s.name || ''}`.toLowerCase();
    for (const n of NEEDLES) if (full.includes(n)) hit[n] = (hit[n] || 0) + 1;
  }
  return hit;
};
async function hit(label) {
  const t0 = Date.now();
  const j = await fetch(`${BASE}/stream/series/tmdb:1399:1:1.json`, { signal: AbortSignal.timeout(45000) }).then(r => r.json());
  const streams = j.streams || [];
  console.log(`${label}: ${streams.length} in ${Date.now() - t0}ms  ${JSON.stringify(attr(streams))}`);
}
await hit('r1 (cold, starts background chains)');
console.log('...waiting 50s for background chains to settle + cache...');
await new Promise(r => setTimeout(r, 50000));
await hit('r2 (cache-delivery check)');
console.log('...waiting 45s...');
await new Promise(r => setTimeout(r, 45000));
await hit('r3 (cache-delivery check)');
