#!/usr/bin/env node
// Task 657 — THE TAIL COMPLETION LAW + THE SWR KEY STABILIZATION unit pins.
// Owner: "Again same issues more than 5 refreshes it shows instantly only 2
// streams. Fix it properly please." Pins:
//   A. tailScrapeTimeoutMs math (the exported pure helper): 35s→70s, 45s→90s,
//      env-max bound, 30s-headroom floor, garbage-safe defaults.
//   B. handleSource applies the helper ONLY on budgetExpired (tail-started)
//      chains; the in-budget race wall passes perSrcTimeoutMs UNCHANGED.
//   C. the env hatch STREAM_TAIL_SOURCE_TIMEOUT_MS is honored (const def).
//   D. the /stream SWR key uses the PRE-GATE swrSourceUniverse, and that
//      capture sits BEFORE the r24 static-content gate + the monitor-down
//      gate in the route (position pins — the churn fix's whole point).
'use strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log(`  ok ${pass} - ${name}`); }
  else { fail++; console.log(`  NOT OK ${fail} - ${name}`); }
}

// ── A. the pure helper ──────────────────────────────────────────────────────
const { tailScrapeTimeoutMs } = await import(join(root, 'src/utils/StreamResolver.js'));
ok(tailScrapeTimeoutMs(35000, 90000) === 70000, 'A1 35s race wall → 70s tail wall (perSrc×2)');
ok(tailScrapeTimeoutMs(45000, 90000) === 90000, 'A2 45s race wall → 90s tail wall (perSrc×2, under the cap)');
ok(tailScrapeTimeoutMs(50000, 90000) === 90000, 'A3 50s race wall clamps to the 90s tail cap');
ok(tailScrapeTimeoutMs(35000, 60000) === 60000, 'A4 a tighter env cap wins (60s)');
ok(tailScrapeTimeoutMs(10000, 90000) === 40000, 'A5 small race wall → ×2 (the +30s headroom floor never dominates)');
ok(tailScrapeTimeoutMs(60000, 90000) === 90000, 'A6 60s race wall → +30s headroom (90000) equal to the cap');
ok(tailScrapeTimeoutMs(0, 90000) === 30000, 'A7 garbage perSrc → 30s honest floor (never 0/Infinity)');
ok(tailScrapeTimeoutMs(45000) === 90000, 'A8 the tailMax arg is optional (default 90s)');

// ── B/C. the resolver wiring (source-text pins on StreamResolver.js) ───────
const resolverSrc = readFileSync(join(root, 'src/utils/StreamResolver.js'), 'utf8');
ok(/const TAIL_SOURCE_TIMEOUT_MAX_MS = Math\.max\(30000, parseInt\(process\.env\.STREAM_TAIL_SOURCE_TIMEOUT_MS, 10\) \|\| 90000\);/.test(resolverSrc),
  'C1 the env hatch STREAM_TAIL_SOURCE_TIMEOUT_MS (default 90s, 30s floor) is defined');
ok(/const effTimeoutMs = budgetExpired\s*\?\s*tailScrapeTimeoutMs\(perSrcTimeoutMs, TAIL_SOURCE_TIMEOUT_MAX_MS\)\s*:\s*perSrcTimeoutMs;/.test(resolverSrc),
  'B1 handleSource: tail chains (budgetExpired) get the extended wall, in-budget chains keep perSrcTimeoutMs BYTE-UNCHANGED');
ok(/const sourceResults = await withTimeout\(source\.handle\(ctx, type, id\), effTimeoutMs, source\.id\);/.test(resolverSrc),
  'B2 the withTimeout call consumes effTimeoutMs');
ok(resolverSrc.includes('tailScrapeTimeoutMs(perSrcTimeoutMs, TAIL_SOURCE_TIMEOUT_MAX_MS)') &&
   resolverSrc.indexOf('export function tailScrapeTimeoutMs') < resolverSrc.indexOf('tailScrapeTimeoutMs(perSrcTimeoutMs, TAIL_SOURCE_TIMEOUT_MAX_MS)'),
  'B3 the helper is exported at module scope and reachable from handleSource');
ok(/in-budget race timeouts are BYTE-UNCHANGED/.test(resolverSrc), 'B4 the Task-439 race law is documented at the edit site');

// ── D. the SWR key stabilization (source-text pins on index.js) ────────────
const indexSrc = readFileSync(join(root, 'src/index.js'), 'utf8');
ok(/const swrSourceUniverse = activeSources\.map\(\(s\) => s\.id\)\.join\(','\);/.test(indexSrc),
  'D1 the pre-gate source universe is captured');
const capUniverse = indexSrc.indexOf('const swrSourceUniverse');
const capStatic = indexSrc.indexOf('const staticIds = new Set');
const capDown = indexSrc.indexOf('const downIds = new Set');
ok(capUniverse > -1 && capStatic > -1 && capUniverse < capStatic,
  'D2 the capture sits BEFORE the r24 static-content gate');
ok(capUniverse > -1 && capDown > -1 && capUniverse < capDown,
  'D3 the capture sits BEFORE the monitor-down gate');
ok(/swrSourceUniverse,\n  \]\);/.test(indexSrc) || /swrSourceUniverse,\s*\n\s*\]\);/.test(indexSrc),
  'D4 the SWR key folds swrSourceUniverse (not the post-gate activeSources)');
ok(!/type, id, hostUrlFromReq\(req\),\s*\n\s*activeSources\.map\(\(s\) => s\.id\)\.join\(','\),/.test(indexSrc),
  'D5 the OLD post-gate key material is gone from the keyFor call');

console.log(`\ntask657_tail_completion_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
