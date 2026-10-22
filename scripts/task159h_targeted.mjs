#!/usr/bin/env node
// Task 159h — targeted probes to finish classification:
//  - anichan with AoT (catalog-miss vs drift)
//  - anisnatch movie + AoT series (was byte-verified PLAY_OK this morning)
//  - primeshows series (expect same Quick-check zero as movie)
// Usage: node scripts/task159h_targeted.mjs

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const CASES = [
  { sid: 'anichan', t: 'series', id: 'tt2560140:1:1' },
  { sid: 'anisnatch', t: 'movie', id: 'tt1375666' },
  { sid: 'anisnatch', t: 'series', id: 'tt2560140:1:1' },
  { sid: 'primeshows', t: 'series', id: 'tt0903747:1:1' },
];

for (const c of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${c.sid}?type=${c.t}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(90_000) });
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const own = (j.logs || []).filter(l => l.includes(`[${c.sid}]`) || l.toLowerCase().includes(c.sid)).slice(0, 6);
    console.log(`${c.sid.padEnd(11)} ${c.t.padEnd(7)} ${c.id.padEnd(16)} count=${String(j.count ?? 0).padStart(3)} ${dt}s${j.timedOut ? ' TIMEDOUT' : ''}`);
    for (const l of own) console.log('    |', l.slice(0, 170));
  } catch (e) {
    console.log(`${c.sid.padEnd(11)} ${c.t.padEnd(7)} PROBE-FAIL ${String(e?.message || e).slice(0, 60)}`);
  }
  await new Promise(res => setTimeout(res, 5_000));
}
console.log('done');
