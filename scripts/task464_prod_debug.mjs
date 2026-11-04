#!/usr/bin/env node
// Task 464 — Q-sweep step 3: production /debug/source diagnosis for every
// source the monitor reports down (0-46% uptime over the 8h window).
// For each: run the REAL engine path on PRODUCTION with a known title and
// capture the failure stage (dns / status / parse / zero) from the captured
// console lines. No fixes here — evidence only.
import { readFileSync } from 'fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sources = process.argv.slice(2);
const id = 'tmdb:1081003'; // a stable, popular movie probe title

for (const s of sources) {
  const url = `${BASE}/debug/source/${s}?type=movie&id=${id}&wait=2500`;
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 75000);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(to);
    const j = await r.json().catch(() => null);
    if (!j) { console.log(`\n### ${s}: non-JSON (HTTP ${r.status})`); continue; }
    const results = j.results || j.streams || [];
    const logs = j.capturedLogs || j.logs || [];
    const errLines = logs.filter((l) => /error|fail|ENOTFOUND|ECONN|404|403|timeout|NXDOMAIN|dns|invalid|unable|cannot/i.test(l)).slice(-6);
    console.log(`\n### ${s}: results=${results.length} in ${j.ms || '?'}ms`);
    for (const l of errLines) console.log('   |', String(l).slice(0, 220));
    if (!errLines.length && !results.length) {
      for (const l of logs.slice(-4)) console.log('   .', String(l).slice(0, 200));
    }
  } catch (e) {
    console.log(`\n### ${s}: probe-error ${String(e.message).slice(0, 120)}`);
  }
}
