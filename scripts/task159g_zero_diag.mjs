#!/usr/bin/env node
// Task 159g — zero-source diagnosis via /debug/source captured logs.
// For each remaining sweep-zero: 1 isolated probe (movie-appropriate id),
// print the last log lines that explain WHY it yielded zero (upstream 4xx/5xx,
// search-empty, cooldown, embed-dead...). zxcstream gets 3 re-rolls (documented
// sentinel/embed 502-flap class).
// Usage: node scripts/task159g_zero_diag.mjs

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

const CASES = [
  { sid: 'primeshows', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'verhdlink', t: 'movie', id: 'tt1375666', rolls: 2 },
  { sid: 'anibd', t: 'series', id: 'tt22248376:1:1', rolls: 1 },
  { sid: 'cineby', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'zxcstream', t: 'movie', id: 'tt1375666', rolls: 3 },
  { sid: 'videasy', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'animesdigital', t: 'series', id: 'tt22248376:1:1', rolls: 1 },
  { sid: 'anichan', t: 'series', id: 'tt22248376:1:1', rolls: 1 },
  { sid: 'framextv', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'videasyto', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'movielinkbd', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'nxsha', t: 'movie', id: 'tt1375666', rolls: 1 },
  { sid: 'anisnatch', t: 'series', id: 'tt0903747:1:1', rolls: 1 },
];

const interesting = (l) =>
  /403|429|502|503|500|TIMEOUT|timeout|error|Error|ERROR|fail|Fail|FAIL|cooldown|Cooldown|blocked|challenge|ENOTFOUND|ECONN|zero|No results|no results|0 stream|empty|down|dead|upstream|speedrace|token|embed|Byse|sentinel/i.test(l);

for (const c of CASES) {
  console.log(`\n════ ${c.sid} (${c.t} ${c.id})`);
  for (let i = 1; i <= c.rolls; i++) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${c.sid}?type=${c.t}&id=${encodeURIComponent(c.id)}`, { signal: AbortSignal.timeout(90_000) });
      const j = await r.json();
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  roll${i}: count=${j.count ?? 0} ${dt}s${j.timedOut ? ' TIMEDOUT' : ''}${j.error ? ' ERR=' + String(j.error).slice(0, 70) : ''}`);
      const logs = (j.logs || []).filter(interesting);
      for (const l of logs.slice(0, 12)) console.log('    |', l.slice(0, 190));
      if (j.count > 0) break;
    } catch (e) {
      console.log(`  roll${i}: PROBE-FAIL ${String(e?.message || e).slice(0, 70)}`);
    }
    if (i < c.rolls) await new Promise(res => setTimeout(res, 3_000));
  }
  await new Promise(res => setTimeout(res, 3_000));
}
console.log('\ndone');
