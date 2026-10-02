#!/usr/bin/env node
// Task 159g2 — clean isolated probes for the ambiguous zeros (log capture is
// process-wide and got cross-contaminated during concurrent work). System is
// idle now (no sweep); 10s gaps; print FULL captured logs so each source's own
// lines are visible. Also 3x re-roll for anisnatch (flapped vs PLAY_OK today).
// Usage: node scripts/task159g2_clean_diag.mjs

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';

const CASES = [
  { sid: 'primeshows', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'verhdlink', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'animesdigital', t: 'series', id: 'tt22248376:1:1', rolls: 1 },
  { sid: 'anichan', t: 'series', id: 'tt22248376:1:1', rolls: 1 },
  { sid: 'anisnatch', t: 'series', id: 'tt0903747:1:1', rolls: 3 },
];

for (const c of CASES) {
  console.log(`\n════ ${c.sid} (${c.t} ${c.id})`);
  for (let i = 1; i <= c.rolls; i++) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${c.sid}?type=${c.t}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(90_000) });
      const j = await r.json();
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  roll${i}: count=${j.count ?? 0} ${dt}s${j.timedOut ? ' TIMEDOUT' : ''}${j.error ? ' ERR=' + String(j.error).slice(0, 70) : ''}`);
      for (const l of (j.logs || []).slice(0, 25)) console.log('    |', l.slice(0, 190));
      if (j.count > 0) break;
    } catch (e) {
      console.log(`  roll${i}: PROBE-FAIL ${String(e?.message || e).slice(0, 70)}`);
    }
    if (i < c.rolls) await new Promise(res => setTimeout(res, 5_000));
  }
  await new Promise(res => setTimeout(res, 10_000));
}
console.log('\ndone');
