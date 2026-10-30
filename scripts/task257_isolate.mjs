#!/usr/bin/env node
// Task 257 — isolated zero-yield triage on prod.
// The task143 sweep (concurrency 3, Inception/BB/Frieren) left 20 zero-yield
// sources. Many are EXPECTED (anime-skip on movie rounds) or documented
// weather. This script re-probes each flagged source IN ISOLATION (concurrency
// 2) with the source's KNOWN-GOOD title from prior task baselines, capturing
// scraper logs (full=1&wait=8) so verdicts are measured, not guessed.
//
// Usage: node scripts/task257_isolate.mjs [BASE]   (default = prod)

const BASE = (process.argv[2] || 'https://ignatiusphoenix-r82q.onrender.com').replace(/\/$/, '');

const PROBES = [
  // [source, type, id, note]
  ['multishows', 'movie', 'tt1375666', 'task210 baseline'],
  ['cinefreak', 'movie', 'tt1375666', 'task143 delivered'],
  ['2dhive', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['gogoanime', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['animecube', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['nikastream', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['anichan', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['reanime', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['animo', 'series', 'tt22248376:1:1', 'Frieren baseline'],
  ['rogmovies', 'movie', 'tt1303331', 'Dhamaal 4 (task254 e2e)'],
  ['moviesmod', 'movie', 'tt1303331', 'Dhamaal 4 (task255 gofile)'],
  ['vegamovies2', 'movie', 'tt1303331', 'Dhamaal 4'],
  ['cineby', 'movie', 'tt1375666', 'speedracelight family'],
  ['videasy', 'movie', 'tt1375666', 'speedracelight family'],
  ['videasyto', 'movie', 'tt1375666', 'speedracelight family'],
  ['cinebyrocks', 'movie', 'tt1375666', 'speedracelight family'],
  ['katdrama', 'movie', 'tt1303331', 'Dhamaal 4'],
  ['katdrama', 'series', 'tt6468322:1:1', 'Money Heist S1E1 (task255 harvest)'],
  ['anisnatch', 'movie', 'tt1375666', 'task143 14 cards'],
  ['pantyflix', 'series', 'tt0903747:1:1', 'BB S1E1'],
  ['movieblast', 'series', 'tt0903747:1:1', 'BB S1E1'],
  ['imdbplay', 'series', 'tt0903747:1:1', 'BB S1E1 (sweep RequestError)'],
  ['hindmoviez', 'series', 'tt0903747:1:1', 'BB S1E1 (sweep 30s)'],
  ['dexter', 'series', 'tt0903747:1:1', 'BB S1E1'],
  ['vidy', 'series', 'tt0903747:1:1', 'BB S1E1'],
  ['movielinkbd', 'movie', 'tt1375666', 'watcher-documented down'],
  // cooldown-class sources LAST, fully isolated by concurrency 2
  ['nxsha', 'movie', 'tt1375666', '429+15min cooldown class'],
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function probeOne([sid, type, id, note]) {
  const url = `${BASE}/debug/source/${sid}?type=${type}&id=${encodeURIComponent(id)}&full=1&wait=8`;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(75000) });
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const results = Array.isArray(j.results) ? j.results : [];
    const shapes = results.slice(0, 3).map(s => {
      const u = String(s.url || '');
      if (/\/(proxy|range-proxy|reanime-proxy)/.test(u)) return 'selfhost';
      if (/\.m3u8|\/hls|playlist/.test(u)) return 'hls';
      if (/\.mp4/i.test(u)) return 'mp4';
      if (/pixeldrain/.test(u)) return 'pd';
      if (/gofile/.test(u)) return 'gofile';
      if (/drive|googleusercontent/.test(u)) return 'gdrive';
      return 'other';
    });
    const logs = Array.isArray(j.logs) ? j.logs : [];
    console.log(`\n=== ${sid} ${type} ${id} (${note}) — count=${j.count ?? 0} ${dt}s ${j.error ? 'ERR:' + String(j.error).slice(0, 100) : ''} shapes=[${shapes.join(',')}]`);
    if ((j.count ?? 0) === 0 || j.error) {
      // dump last 25 log lines for diagnosis
      const tail = logs.slice(-25);
      for (const l of tail) console.log(`  | ${String(l).slice(0, 200)}`);
      if (!tail.length) console.log('  | (no captured logs)');
    } else {
      const sample = results[0] ? String(results[0].url || '').slice(0, 110) : '';
      if (sample) console.log(`  sample: ${sample}`);
    }
    return { sid, type, id, count: j.count ?? 0, ms: j.durationMs, err: j.error || null };
  } catch (e) {
    console.log(`\n=== ${sid} ${type} ${id} (${note}) — PROBE FAIL: ${String(e?.message || e).slice(0, 120)}`);
    return { sid, type, id, count: -1, err: String(e?.message || e) };
  }
}

console.log(`== Task 257 isolation probes — ${BASE} — ${PROBES.length} probes, concurrency 2 ==`);
const results = [];
const queue = [...PROBES];
async function worker(wid) {
  while (queue.length) {
    const p = queue.shift();
    results.push(await probeOne(p));
    if (queue.length) await sleep(700); // gentle pacing
  }
}
await Promise.all([worker(1), worker(2)]);

console.log('\n== ISOLATION VERDICTS ==');
for (const r of results) {
  const v = r.count > 0 ? 'DELIVERS' : r.count === 0 ? 'ZERO' : 'PROBE-FAIL';
  console.log(`${v.padEnd(11)} ${r.sid.padEnd(14)} ${r.type.padEnd(7)} ${r.id.padEnd(18)} count=${r.count}${r.err ? ' err=' + String(r.err).slice(0, 80) : ''}`);
}
const zeros = results.filter(r => r.count === 0);
console.log(`\nstill-zero after isolation: ${zeros.map(z => z.sid).join(', ') || 'NONE'}`);
