#!/usr/bin/env node
// Task 188 — ISOLATED re-probe of the bug-hunt audit's zero-yield suspects.
// Task 143 precedent: full-sweep zeros on prod free-tier are often self-
// inflicted contention (3-concurrent cache-bypassed scrapes). Sequential,
// 4s-gapped probes of exactly the flagged rows separate real breakage from
// contention. Verdicts: RECOVERED (isolated delivers) / CONFIRMED-ZERO.
import fs from 'fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task188_reprobe.json';
const GAP_MS = 4000;

// [sourceId, type, id, why]
const PROBES = [
  ['multishows', 'movie', 'tt1375666', 'both-type zero'],
  ['multishows', 'series', 'tt0903747:1:1', 'both-type zero'],
  ['anibd', 'series', 'tt22248376:1:1', 'both-type zero'],
  ['animo', 'series', 'tt22248376:1:1', 'both-type zero'],
  ['pantyflix', 'series', 'tt22248376:1:1', 'both-type zero'],
  ['pantyflix', 'movie', 'tt1375666', 'both-type zero'],
  ['hindmoviez', 'movie', 'tt1375666', 'both-type zero'],
  ['persianstremio', 'movie', 'tt1375666', 'both-type zero'],
  ['anichan', 'series', 'tt22248376:1:1', 'both-type zero'],
  ['nikastream', 'series', 'tt22248376:1:1', 'both-type zero'],
  ['videasy', 'movie', 'tt1375666', 'both-type zero (speedracelight class)'],
  ['videasyto', 'movie', 'tt1375666', 'zero @0.0s (speedracelight class)'],
  ['cineby', 'movie', 'tt1375666', 'both-type zero (speedracelight class)'],
  ['allwish', 'series', 'tt22248376:1:1', 'both-type zero + audit T/O'],
  ['anisnatch', 'movie', 'tt1375666', 'both-type zero (cooldown class)'],
  ['nxsha', 'movie', 'tt1375666', 'both-type zero (cooldown class)'],
  ['uhdmovies', 'movie', 'tt1375666', 'movie zero'],
  ['imdbplay', 'movie', 'tt1375666', 'movie zero'],
  ['movieshuntv2', 'series', 'tt0903747:1:1', 'series zero'],
  ['moviesdrivev2', 'series', 'tt0903747:1:1', 'series zero'],
  ['stellar', 'series', 'tt0903747:1:1', 'series zero'],
  ['dexter', 'series', 'tt0903747:1:1', 'series zero'],
  ['movieblast', 'series', 'tt0903747:1:1', 'series zero'],
  ['rivestream', 'movie', 'tt1375666', 'movie zero'],
];

const rows = [];
for (const [id, type, pid, why] of PROBES) {
  const t0 = Date.now();
  let count = null, error = null, ms = 0;
  try {
    const r = await fetch(`${BASE}/debug/source/${id}?type=${type}&id=${pid}`, { signal: AbortSignal.timeout(110000) });
    const j = await r.json();
    count = j.count ?? null;
    error = j.error ? String(j.error).slice(0, 60) : null;
    ms = j.durationMs ?? (Date.now() - t0);
  } catch (e) {
    error = 'probe: ' + String(e?.message || e).slice(0, 50);
  }
  const verdict = count > 0 ? 'RECOVERED' : 'CONFIRMED-ZERO';
  rows.push({ id, type, pid, why, count, ms, error, verdict, at: new Date().toISOString() });
  console.log(`[${rows.length}/${PROBES.length}] ${verdict.padEnd(15)} ${id.padEnd(15)} ${type.padEnd(7)} count=${count} ${ms}ms ${error || ''}`);
  fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
  await new Promise(r => setTimeout(r, GAP_MS));
}
const rec = rows.filter(r => r.verdict === 'RECOVERED').length;
console.log(`\nisolated re-probe: ${rec}/${rows.length} RECOVERED (contention artifact), ${rows.length - rec} CONFIRMED-ZERO`);
