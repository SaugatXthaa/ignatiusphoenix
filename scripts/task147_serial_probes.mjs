#!/usr/bin/env node
// Task 147: isolated SERIAL re-probe of suspect sources — one request at a
// time, no concurrent console bleed, full captured logs per source.
const BASE = 'http://127.0.0.1:7167';

const PROBES = [
  // [sourceId, type, id, why]
  ['verhdlink', 'movie', 'tt1375666', 'page fetch 1/2 failed'],
  ['acermovies', 'movie', 'tt1375666', 'relay empty resolve'],
  ['pantyflix', 'series', 'tt22248376:1:1', 'silent ZERO no logs'],
  ['cineby', 'movie', 'tt1375666', 'speedracelight cached 5xx'],
  ['videasy', 'movie', 'tt1375666', 'speedracelight cached 5xx'],
  ['videasyto', 'movie', 'tt1375666', 'speedracelight seed 502'],
  ['movielinkbd', 'movie', 'tt1375666', 'log bleed unclear'],
  ['stellar', 'movie', 'tt1375666', 'resolve timeout 21s'],
  ['zxcstream', 'movie', 'tt1375666', 'token POST 404/302'],
  ['animezey', 'series', 'tt22248376:1:1', 'cooldown 429 class'],
  ['raflix', 'movie', 'tt1375666', '0 stream(s)'],
  ['imdbplay', 'movie', 'tt1375666', 'decrypted 3 but ZERO'],
  ['persianstremio', 'movie', 'tt1375666', 'upstream 503'],
  ['moviesdrivev2', 'movie', 'tt1375666', 'wrong-post match'],
  ['anikoto', 'movie', 'tt5311514', 'GOAWAY error'],
  ['animegg', 'movie', 'tt5311514', 'ZERO on anime movie'],
  ['animeflix', 'movie', 'tt5311514', 'ZERO on anime movie'],
  ['animesuge', 'movie', 'tt5311514', 'ZERO on anime movie'],
  ['movieblast', 'series', 'tt0903747:1:1', 'ZERO on series'],
  ['anisnatch', 'series', 'tt22248376:1:1', 'ZERO 31s both'],
];

async function probe(sid, type, id) {
  const r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${id}`, { signal: AbortSignal.timeout(70000) });
  return r.json();
}

for (const [sid, type, id, why] of PROBES) {
  const t0 = Date.now();
  const j = await probe(sid, type, id);
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  const verdict = j.timedOut ? 'TIMEOUT' : j.error ? 'ERROR' : j.count > 0 ? `OK n=${j.count}` : 'ZERO';
  console.log(`\n########## ${sid} [${type} ${id}] ${verdict} ${dt}s — probed because: ${why}`);
  if (j.error) console.log(`  error: ${j.error}`);
  for (const l of j.logs || []) console.log(`  | ${l.slice(0, 200)}`);
  if (j.results?.length) {
    for (const r of j.results.slice(0, 3)) console.log(`  → ${r.format} ${String(r.url).slice(0, 110)}`);
  }
}
console.log('\nDONE');
