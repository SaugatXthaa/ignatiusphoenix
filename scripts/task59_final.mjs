#!/usr/bin/env node
// Task 59 FINAL validation: true-cold boot behavior (r1) + user refresh (r2/r3)
// across movie/series/kdrama for the user-reported family.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const wait = ms => new Promise(r => setTimeout(r, ms));
const WATCH = ['bollyflix', 'desiflix', 'hdhub4uv2', 'uhdmovies', 'stellar', 'rivestream', 'movieshuntv2', 'moviesdrivev2', 'hindmoviez'];

async function merged(label, spec) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/stream?type=${spec.type}&id=${encodeURIComponent(spec.id)}`, { signal: AbortSignal.timeout(95000) });
    const data = await res.json();
    const rows = data.sources || [];
    const live = rows.filter(r => r.count > 0);
    console.log(`${label}: total=${data.totalStreams} live_sources=${live.length} partial=${data.partial} wall=${((Date.now() - t0) / 1000).toFixed(1)}s`);
    for (const w of WATCH) {
      const r = rows.find(x => x.id === w);
      if (r && r.count > 0) console.log(`   ✓ ${w.padEnd(14)} count=${r.count} dur=${(r.durationMs / 1000).toFixed(1)}s`);
      else if (r) console.log(`   ✗ ${w.padEnd(14)} count=0 status=${r.status} dur=${(r.durationMs / 1000).toFixed(1)}s queue=${(r.queueMs / 1000).toFixed(1)}s`);
      else console.log(`   ⏳ ${w.padEnd(14)} background (will cache)`);
    }
    return live.length;
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); return -1; }
}

const INCEPTION = { type: 'movie', id: 'tmdb:27205' };
const GOT = { type: 'series', id: 'tmdb:1399:1:1' };
const SQUID = { type: 'series', id: 'tmdb:93405:1:1' };

console.log('=== INCEPTION (true cold boot, all caches empty) ===');
await merged('r1 cold ', INCEPTION);
await wait(20000);
await merged('r2 +20s ', INCEPTION);
await wait(15000);
await merged('r3 +15s ', INCEPTION);

console.log('\n=== GOT S1E1 (series) ===');
await merged('r1 ', GOT);
await wait(25000);
await merged('r2 ', GOT);

console.log('\n=== SQUID GAME S1E1 (kdrama) ===');
await merged('r1 ', SQUID);
await wait(25000);
await merged('r2 ', SQUID);
