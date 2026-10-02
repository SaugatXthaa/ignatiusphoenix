#!/usr/bin/env node
// Task 159f — fresh isolated re-check of the 15 sweep-zeros from the
// 15:56Z forced sweep. Sequential with 4s gaps (Render parallel-sweep
// fake-zero class needs conc-1 isolated rounds). IDs match the harness
// classes used by task159_source_sweep.mjs so results are comparable.
// Usage: node scripts/task159f_down_recheck.mjs

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';

const CASES = [
  { sid: 'primeshows', t: 'movie', id: 'tt1375666' },
  { sid: 'primeshows', t: 'series', id: 'tt0903747:1:1' },
  { sid: 'verhdlink', t: 'movie', id: 'tt1375666' },
  { sid: 'acermovies', t: 'movie', id: 'tt1375666' },
  { sid: 'anibd', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'cineby', t: 'movie', id: 'tt1375666' },
  { sid: 'zxcstream', t: 'movie', id: 'tt1375666' },
  { sid: 'videasy', t: 'movie', id: 'tt1375666' },
  { sid: 'animesdigital', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'anichan', t: 'series', id: 'tt22248376:1:1' },
  { sid: 'framextv', t: 'movie', id: 'tt1375666' },
  { sid: 'stellar', t: 'movie', id: 'tt1375666' },
  { sid: 'videasyto', t: 'movie', id: 'tt1375666' },
  { sid: 'movielinkbd', t: 'movie', id: 'tt1375666' },
  { sid: 'nxsha', t: 'movie', id: 'tt1375666' },
  { sid: 'anisnatch', t: 'series', id: 'tt0903747:1:1' },
];

for (const c of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${c.sid}?type=${c.t}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(90_000) });
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const first = j.results && j.results[0] ? String(j.results[0].url || '').slice(0, 80) : '';
    console.log(`${c.sid.padEnd(14)} ${c.t.padEnd(7)} count=${String(j.count ?? 0).padStart(3)} ${String(dt).padStart(6)}s ${j.error ? 'ERR=' + String(j.error).slice(0, 60) : ''} ${j.timedOut ? 'TIMEDOUT' : ''} ${first}`);
  } catch (e) {
    console.log(`${c.sid.padEnd(14)} ${c.t.padEnd(7)} PROBE-FAIL ${String(e?.message || e).slice(0, 60)}`);
  }
  await new Promise(res => setTimeout(res, 4_000));
}
console.log('done');
