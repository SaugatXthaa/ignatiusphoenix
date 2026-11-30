#!/usr/bin/env node
// Task 643 — ancestry of the heavy nodes: walk the profile's call tree UP
// from the burners to name the ENTRY POINT that pulls them onto the main
// loop. Usage: node scripts/task643_ancestry.mjs [profile] [nameRegex]
import { readFileSync } from 'node:fs';

const profPath = process.argv[2] || '/tmp/task643/task643_sweep_window_v2.cpuprofile';
const wantRe = new RegExp(process.argv[3] || 'parseCues|cuesToVtt|normalizeToVtt|tsToMs');
const prof = JSON.parse(readFileSync(profPath, 'utf8'));

const nodesById = new Map();
for (const n of prof.nodes) nodesById.set(n.id, n);
const parentOf = new Map();
for (const n of prof.nodes) for (const c of n.children || []) parentOf.set(c, n.id);

const selfUs = new Map();
const samples = prof.samples || [];
const deltas = prof.timeDeltas || [];
for (let i = 0; i < samples.length; i++) {
  const d = deltas[i] ?? 0;
  if (d <= 0) continue;
  selfUs.set(samples[i], (selfUs.get(samples[i]) || 0) + d);
}

const base = (u) => (u ? String(u).replace(/^.*[\\/]/, '') : '(native)');
// aggregate self-time by FULL ancestor chain for wanted leaf functions
const byChain = new Map();
for (const [id, us] of selfUs) {
  const n = nodesById.get(id);
  if (!n || !wantRe.test(n.callFrame.functionName)) continue;
  const chain = [];
  let cur = id;
  for (let depth = 0; depth < 40 && cur !== undefined; depth++) {
    const pn = nodesById.get(cur);
    if (!pn) break;
    const fn = pn.callFrame.functionName || '(anonymous)';
    if (fn !== '(idle)') chain.push(`${fn}@${base(pn.callFrame.url)}:${pn.callFrame.lineNumber + 1}`);
    cur = parentOf.get(cur);
  }
  const key = chain.slice(0, 14).reverse().join(' <- ');
  byChain.set(key, (byChain.get(key) || 0) + us);
}
const rows = [...byChain.entries()].sort((a, b) => b[1] - a[1]);
const total = rows.reduce((a, r) => a + r[1], 0);
console.log(`WANTED self-time total: ${(total / 1e6).toFixed(3)}s across ${rows.length} distinct chains\n`);
for (const [k, us] of rows.slice(0, 12)) {
  console.log(`${(us / 1e6).toFixed(3)}s  ${(100 * us / total).toFixed(0)}%`);
  console.log(`    ${k}`);
}
