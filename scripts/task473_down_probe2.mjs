// Task 473 round 2 — adapter-level probes for the still-unclear down sources.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PROBES = [
  ['bollyflix', 'tt15239678'],          // Dune 2
  ['bollyflix', 'tt0111161'],           // Shawshank
  ['rogmovies', 'tt15239678'],
  ['hdfilme', 'tt15239678'],
  ['videasy', 'tt15239678'],
  ['cineby', 'tt15239678'],
  ['anisnatch', 'tmdb:209867:2:1'],     // Frieren S2E1
  ['animelover', 'tmdb:209867:2:1'],
  ['imdbplay', 'tt0111161'],
  ['anichan', 'tmdb:134667:2:2'],       // Sword S2E2
  ['cinejoyaio', 'tt1375666'],          // Inception
  ['vegamovies2', 'tt0111161'],
];
async function one([src, id], waitMs = 3000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60000);
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?id=${encodeURIComponent(id)}&wait=${waitMs}`, { signal: ctrl.signal });
    const j = await r.json().catch(() => null);
    const n = Array.isArray(j?.results) ? j.results.length : null;
    const err = j?.timedOut ? 'TIMEDOUT' : (j?.error || null);
    const first = Array.isArray(j?.results) && j.results[0] ? (j.results[0].name || j.results[0].title || '').slice(0, 50) : '';
    console.log(`${src.padEnd(14)} ${id.padEnd(18)} ${String(Date.now() - t0).padStart(6)}ms cards=${String(n).padEnd(5)} ${first}${err ? ' ERR=' + String(err).slice(0, 60) : ''}`);
    const logs = Array.isArray(j?.logs) ? j.logs : [];
    const bad = logs.filter((l) => /error|fail|403|429|timeout|ECONN|ENOTFOUND|refused|reset|challenge|5xx|503/i.test(String(l))).slice(0, 4);
    for (const l of bad) console.log('   log>', String(l).slice(0, 150));
    return { src, id, cards: n, err };
  } catch (e) {
    console.log(`${src.padEnd(14)} ${id.padEnd(18)} FETCH-ERR ${String(e?.message || e).slice(0, 80)}`);
  } finally { clearTimeout(t); }
}
async function main() {
  const CONC = 6;
  for (let i = 0; i < PROBES.length; i += CONC) {
    await Promise.all(PROBES.slice(i, i + CONC).map(one));
  }
  console.log('ROUND2 DONE');
}
main();
