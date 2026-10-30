#!/usr/bin/env node
// Task 151 — pass 3 for the 10 persistent anime zeros: separate DEAD from
// CATALOG-COVERAGE. Movies-only-tagged suspects probe Your Name (tt3313772,
// the Task 150 movie-path control); series sources probe AoT S1E1
// (tt2560140:1:1). Captured scraper logs printed for fast-bail zeros.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const PLAN = [
  { id: 'acermovies',   type: 'movie',  idv: 'tt3313772', why: 'Movies-Only tags' },
  { id: 'hindmovie',    type: 'movie',  idv: 'tt3313772', why: 'no Series tag' },
  { id: 'vegamovies2',  type: 'movie',  idv: 'tt3313772', why: 'movies-focused tags' },
  { id: 'anibd',        type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'pantyflix',    type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'cineby',       type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'desiflix',     type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'framextv',     type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'castle',       type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
  { id: 'nxsha',        type: 'series', idv: 'tt2560140:1:1', why: '2nd series title' },
];

for (const p of PLAN) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${PROD}/debug/source/${p.id}?type=${p.type}&id=${p.idv}`, { signal: AbortSignal.timeout(50_000) });
    const j = await res.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n=== ${p.id} (${p.why}; ${p.type} ${p.idv}) count=${j.count} ${dt}s${j.timedOut ? ' TIMEDOUT' : ''}`);
    const logs = (j.logs || []).filter((l) => !/^\[(warn|err)\]?$/.test(l));
    for (const l of logs.slice(0, 6)) console.log(`   | ${l.slice(0, 150)}`);
    if (j.results?.[0]) console.log(`   → ${j.results[0].meta?.title?.slice(0, 80) || j.results[0].url?.slice(0, 80)}`);
  } catch (e) {
    console.log(`\n=== ${p.id} FETCH_FAIL ${e.name} ${(Date.now() - t0) / 1000}s`);
  }
  await new Promise((r) => setTimeout(r, 5_000));
}
console.log('\ndiag done');
