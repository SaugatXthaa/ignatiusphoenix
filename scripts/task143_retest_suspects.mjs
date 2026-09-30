#!/usr/bin/env node
// Task 143b — serial re-test of zero/error sources with log capture
const BASE = process.argv[2] === 'prod' ? 'https://ignatiusphoenix-5zrn.onrender.com' : 'http://127.0.0.1:7161';
const SUSPECTS = process.argv.slice(3).length ? process.argv.slice(3) : [
  'acermovies', 'verhdlink', 'peckle', 'cineby', 'animezey', 'zxcstream',
  'videasy', 'raflix', 'hdhub4uv2', 'cinebyrocks', 'framextv', 'movielinkbd',
  'anisnatch', 'moviesdrivev2', 'videasyto', 'nxsha',
];
const PLAN = {
  acermovies: [['movie', 'tt1375666']],
  verhdlink: [['movie', 'tt1375666']],
  peckle: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  cineby: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  animezey: [['series', 'tt22248376:1:1']],
  zxcstream: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  videasy: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  raflix: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  hdhub4uv2: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  cinebyrocks: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  framextv: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  movielinkbd: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  anisnatch: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  moviesdrivev2: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  videasyto: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
  nxsha: [['movie', 'tt1375666'], ['series', 'tt0903747:1:1']],
};
for (const sid of SUSPECTS) {
  for (const [type, id] of (PLAN[sid] || [['movie', 'tt1375666']])) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${encodeURIComponent(id)}`,
        { signal: AbortSignal.timeout(70000) });
      const j = await r.json();
      console.log(`\n===== ${sid} ${type} ${id} — count=${j.count ?? 0} ${(j.durationMs/1000).toFixed(1)}s ${j.timedOut ? 'TIMED_OUT' : ''} ${j.error || ''}`);
      if ((j.count ?? 0) === 0 && Array.isArray(j.logs)) {
        for (const l of j.logs.slice(-25)) console.log('   |', l);
      }
      if ((j.count ?? 0) > 0 && j.results?.[0]) console.log('   sample:', String(j.results[0].url).slice(0, 100));
    } catch (e) {
      console.log(`\n===== ${sid} ${type} ${id} — PROBE FAIL ${(Date.now()-t0)/1000}s: ${e?.message || e}`);
    }
  }
}
