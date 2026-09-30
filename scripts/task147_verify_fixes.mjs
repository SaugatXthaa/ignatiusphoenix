// Task 147: serial verification of every fix (isolated, no bleed)
const BASE = 'http://127.0.0.1:7167';
const PROBES = [
  ['pantyflix', 'movie', 'tt1375666', 'gdflix new4+busycdn chain'],
  ['animesuge', 'movie', 'tt5311514', 'episode/list hop contract'],
  ['moviesdrivev2', 'movie', 'tt1375666', 'new5 origin'],
  ['zxcstream', 'movie', 'tt1375666', '7th route + new FIELD_MAP'],
  ['imdbplay', 'movie', 'tt1375666', 'per-host token + unified transport'],
  ['verhdlink', 'movie', 'tt1375666', 'down-cache fast-fail'],
  ['videasyto', 'movie', 'tt1375666', 'srlSeed fast-fail'],
  ['animesuge', 'series', 'tt22248376:1:1', 'regression: series still works'],
];
for (const [sid, type, id, why] of PROBES) {
  const t0 = Date.now();
  let j;
  try {
    const r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${id}`, { signal: AbortSignal.timeout(70000) });
    j = await r.json();
  } catch (e) { j = { error: e.message }; }
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  const verdict = j.timedOut ? 'TIMEOUT' : j.error ? 'ERROR' : j.count > 0 ? `OK n=${j.count}` : 'ZERO';
  console.log(`\n### ${sid} [${type}] ${verdict} ${dt}s — ${why}`);
  if (j.error) console.log('  error:', String(j.error).slice(0, 120));
  for (const l of (j.logs || []).slice(0, 6)) console.log('  | ' + l.slice(0, 170));
  if (j.results?.length) for (const r of j.results.slice(0, 2)) console.log('  → ' + r.format + ' ' + String(r.url).slice(0, 100));
}
