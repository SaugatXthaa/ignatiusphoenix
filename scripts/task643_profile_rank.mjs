#!/usr/bin/env node
// Task 643 — rank SELF-TIME in a .cpuprofile captured across the live sweep
// window. Names the next event-loop burner after Task 642 killed spawnSync.
// Supports time-bucketed ranking (the storm burst lives in sub-windows; the
// idle tail must not dilute it).
// Usage: node scripts/task643_profile_rank.mjs [profilePath] [bucketSeconds]
import { readFileSync } from 'node:fs';

const profPath = process.argv[2] || '/tmp/task643/task643_sweep_window_v2.cpuprofile';
const BUCKET_S = Number(process.argv[3]) || 0;
const prof = JSON.parse(readFileSync(profPath, 'utf8'));

const nodesById = new Map();
for (const n of prof.nodes) nodesById.set(n.id, n);

const samples = prof.samples || [];
const deltas = prof.timeDeltas || [];
let totalUs = 0, wallUs = 0;
// per-node and per-(bucket,node) self-time
const selfUs = new Map();
const bucketUs = new Map(); // bucketIdx -> Map(nodeId -> us)
for (let i = 0; i < samples.length; i++) {
  const d = deltas[i] ?? 0;
  if (d <= 0) continue;
  wallUs += d; totalUs += d;
  const id = samples[i];
  selfUs.set(id, (selfUs.get(id) || 0) + d);
  if (BUCKET_S > 0) {
    const b = Math.min(Math.floor(wallUs / (BUCKET_S * 1e6)), 9999);
    if (!bucketUs.has(b)) bucketUs.set(b, new Map());
    const m = bucketUs.get(b);
    m.set(id, (m.get(id) || 0) + d);
  }
}
const totalSec = wallUs / 1e6;

const base = (u) => (u ? String(u).replace(/^.*[\\/]/, '').replace(/^file:\/\//, '') : '(native)');
function loc(n) {
  const cf = n.callFrame;
  const file = base(cf.url);
  const ln = cf.url ? `:${cf.lineNumber + 1}` : '';
  return `${file}${ln}`;
}
function isIdle(n) {
  const cf = n.callFrame;
  return cf.functionName === '(idle)' || cf.functionName === '(program)' && !cf.url;
}
function rowFor(id, us) {
  const n = nodesById.get(id);
  if (!n) return null;
  const cf = n.callFrame;
  return { name: cf.functionName || '(anonymous)', loc: loc(n), us, pct: (us / wallUs) * 100 };
}

const allRows = [];
for (const [id, us] of selfUs) { const r = rowFor(id, us); if (r) allRows.push(r); }
allRows.sort((a, b) => b.us - a.us);
const idleUs = allRows.filter((r) => r.name === '(idle)').reduce((a, r) => a + r.us, 0);
const busy = allRows.filter((r) => r.name !== '(idle)');
const busySec = busy.reduce((a, r) => a + r.us, 0) / 1e6;

console.log(`PROFILE: ${profPath}`);
console.log(`WINDOW: ${totalSec.toFixed(1)}s wall-sampled (${samples.length} samples); BUSY(main-loop CPU)=${busySec.toFixed(2)}s (${((busySec / totalSec) * 100).toFixed(1)}%); idle=${(idleUs / 1e6).toFixed(1)}s`);
console.log(`\n=== TOP 25 BUSY FUNCTIONS BY SELF-TIME (whole window) ===`);
for (const r of busy.slice(0, 25)) {
  console.log(`${(r.us / 1e6).toFixed(3).padStart(8)}s  ${(r.pct).toFixed(2).padStart(5)}%  ${r.name.slice(0, 55)}  @ ${r.loc.slice(0, 72)}`);
}

const byFile = new Map();
for (const r of busy) byFile.set(r.loc.split(':')[0], (byFile.get(r.loc.split(':')[0]) || 0) + r.us);
const fileRows = [...byFile.entries()].sort((a, b) => b[1] - a[1]);
console.log(`\n=== TOP 15 FILES BY BUSY SELF-TIME ===`);
for (const [f, us] of fileRows.slice(0, 15)) {
  console.log(`${(us / 1e6).toFixed(3).padStart(8)}s  ${((us / wallUs) * 100).toFixed(2).padStart(5)}%  ${f.slice(0, 80)}`);
}

if (BUCKET_S > 0) {
  console.log(`\n=== BURST BUCKETS (${BUCKET_S}s) — top 5 busy per bucket ===`);
  const buckets = [...bucketUs.keys()].sort((a, b) => a - b);
  for (const b of buckets) {
    const m = bucketUs.get(b);
    const rows = [];
    for (const [id, us] of m) {
      const n = nodesById.get(id);
      if (!n) continue;
      if (n.callFrame.functionName === '(idle)') continue;
      rows.push(rowFor(id, us));
    }
    rows.sort((a, b) => b.us - a.us);
    const bBusy = rows.reduce((a, r) => a + r.us, 0) / 1e6;
    const tops = rows.slice(0, 5).map((r) => `${r.name.slice(0, 34)}@${r.loc.split(':')[0].slice(0, 26)}:${(r.us / 1e6).toFixed(2)}s`).join(' | ');
    console.log(`t=${String(b * BUCKET_S).padStart(3)}-${String((b + 1) * BUCKET_S).padStart(3)}s busy=${bBusy.toFixed(2)}s  ${tops}`);
  }
}

console.log(`\n=== FREEZE-FAMILY SCAN (busy self-time) ===`);
const fams = [
  ['spawnSync/execFileSync', /spawnSync|execFileSync/],
  ['execFile/child_process', /execFile|child_process/],
  ['curl (any)', /curl/],
  ['zlib/gzip', /zlib|gunzip|gzip/i],
  ['crypto sync', /createHash|pbkdf2Sync|scryptSync|hkdfSync|Cipher|Decipher/],
  ['JSON parse/stringify', /JSON|parseJson|stringify/i],
  ['RegExp', /RegExp/],
  ['GC', /garbage collector/],
  ['subtitle engine', /subtitle|parseCues|vtt|srt/i],
  ['sqlite', /sqlite/i],
  ['readFileSync family', /readFileSync|writeFileSync|existsSync|statSync/],
  ['cheerio/html parse', /cheerio|htmlparser|parseHTML/i],
];
for (const [label, re] of fams) {
  const hit = busy.filter((r) => re.test(r.name) || re.test(r.loc));
  const us = hit.reduce((a, r) => a + r.us, 0);
  const top3 = hit.slice(0, 2).map((r) => `${r.name.slice(0, 36)}@${r.loc.slice(0, 40)} ${(r.us / 1e6).toFixed(2)}s`).join(' | ');
  console.log(`${label}: ${(us / 1e6).toFixed(3)}s (${((us / wallUs) * 100).toFixed(1)}%)${top3 ? '  top: ' + top3 : ''}`);
}
