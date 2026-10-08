#!/usr/bin/env node
// Task 210 — dump the scraper log tails for the zero-yield sources from the
// Task 143 audit results JSON, so each failure class is visible before repair.
import { readFileSync } from 'node:fs';

const ZERO = new Set((process.argv.slice(2).length ? process.argv.slice(2) : [
  'multishows', 'peckle', 'cineby', 'videasy', 'imdbplay', 'reanime',
  'cinebyrocks', 'nikastream', 'animecube', 'vegamovies2', 'videasyto',
  'katdrama', 'movielinkbd', 'anisnatch', 'movieblast', 'atlantic',
]));
const d = JSON.parse(readFileSync(new URL('./task143_audit_results.json', import.meta.url), 'utf8'));
for (const row of d.all) {
  if (!ZERO.has(row.source)) continue;
  console.log(`\n===== ${row.source} [${row.tag}] count=${row.count} dt=${row.durationMs ?? row.dt ?? '?'}ms err=${row.error ?? '-'} =====`);
  const logs = row.logs || row.tail || [];
  if (!logs.length) { console.log('  (no logs captured)'); continue; }
  for (const l of logs.slice(-14)) console.log('  ' + String(l).slice(0, 220));
}
