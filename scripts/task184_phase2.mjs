#!/usr/bin/env node
// Task 184 phase 2: convergence rounds + deep re-probe of zero sources
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const ID = 'tt22084616';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function mergedRound(n) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/stream/movie/${ID}.json`, { signal: AbortSignal.timeout(75000) });
  const j = await r.json();
  const streams = j.streams || [];
  const bySrc = {};
  for (const s of streams) {
    const k = s._src || 'unknown';
    bySrc[k] = (bySrc[k] || 0) + 1;
  }
  const fourK = streams.filter(s => /2160|4k|remux/i.test((s.name || '') + (s.title || ''))).length;
  console.log(`R${n}: total=${streams.length} 4K=${fourK} srcs=${Object.keys(bySrc).length} @${((Date.now() - t0) / 1000).toFixed(1)}s cc=${r.headers.get('cache-control')}`);
  console.log('   ', JSON.stringify(bySrc));
  return bySrc;
}

async function deepProbe(src, waitMs = 8000) {
  const r = await fetch(`${BASE}/debug/source/${src}?type=movie&id=${ID}&wait=${waitMs}`, { signal: AbortSignal.timeout(65000) });
  const j = await r.json();
  console.log(`\n===== ${src} count=${j.count ?? 0} timedOut=${!!j.timedOut} @${((j.durationMs || 0) / 1000).toFixed(1)}s`);
  for (const l of (j.logs || []).slice(0, 40)) console.log('  |', l);
  const counts = {};
  for (const s of (j.results || [])) {
    const host = (s.url || '').split('/')[2] || 'nohost';
    counts[host] = (counts[host] || 0) + 1;
  }
  console.log('  HOSTS:', JSON.stringify(counts));
}

console.log('=== CONVERGENCE ROUNDS ===');
for (const n of [2, 3]) await mergedRound(n);
await sleep(4000);

console.log('\n=== DEEP RE-PROBES ===');
for (const src of ['fourkhdhubone', 'vegamovies2', 'movieshuntv2', 'moviesdrivev2', 'zxcstream']) { // Task 185: 4khdhub → fourkhdhubone (registration removed, same scraper)
  await deepProbe(src);
  await sleep(3000);
}
