#!/usr/bin/env node
// Task 210 — ISOLATED sequential re-probe of the zero-yield sources.
// Prior audits proved concurrency contention creates false zeros (Task 143:
// animo/animesuge/nxsha all delivered isolated). This runs each source ONE AT
// A TIME with generous timeouts and captures the debug route's own logs array
// so every failure is classified from evidence, not guessed.
// Usage: node scripts/task210_isolated_probe.mjs [BASE]   (default local :7161)

const BASE = process.argv[2] || 'http://127.0.0.1:7161';
const TARGETS = [
  ['multishows', 'movie', 'tt1375666'],
  ['peckle', 'movie', 'tt1375666'],
  ['imdbplay', 'movie', 'tt1375666'],
  ['reanime', 'series', 'tt22248376:1:1'],
  ['cinebyrocks', 'movie', 'tt1375666'],
  ['nikastream', 'series', 'tt22248376:1:1'],
  ['animecube', 'series', 'tt22248376:1:1'],
  ['vegamovies2', 'movie', 'tt1375666'],
  ['katdrama', 'movie', 'tt1375666'],
  ['movielinkbd', 'movie', 'tt1375666'],
  ['anisnatch', 'movie', 'tt1375666'],
  ['movieblast', 'movie', 'tt1375666'],
  ['atlantic', 'movie', 'tt1375666'],
  ['cineby', 'movie', 'tt1375666'],
  ['videasy', 'movie', 'tt1375666'],
  ['videasyto', 'movie', 'tt1375666'],
];

const out = {};
for (const [sid, type, id] of TARGETS) {
  const t0 = Date.now();
  let j;
  try {
    j = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${encodeURIComponent(id)}`,
      { signal: AbortSignal.timeout(75000) }).then(r => r.json());
  } catch (e) {
    console.log(`${sid.padEnd(14)} [${type}] FETCH-FAIL ${e.message}`);
    out[sid] = { error: e.message };
    continue;
  }
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  const logs = j.logs || [];
  console.log(`${sid.padEnd(14)} [${type}] count=${j.count} @${dt}s`);
  for (const l of logs.slice(-18)) console.log('    ' + String(l).slice(0, 200));
  out[sid] = { type, id, count: j.count, ms: j.durationMs, logs };
}
const { writeFileSync } = await import('node:fs');
writeFileSync(new URL('./task210_isolated_results.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('\nsaved → scripts/task210_isolated_results.json');
