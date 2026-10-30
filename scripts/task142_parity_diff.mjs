#!/usr/bin/env node
// Task 150 — Task 142 parity sweep: our FIELD_REGISTRY vs the OFFICIAL
// AIOStreams v2 Custom Formatter reference (docs.aiostreams.viren070.me/
// reference/custom-formatter, fetched 2026-10-01 into task150_v2_reference.txt).
// Rule: no guessing — every documented token must resolve in our engine.
import { readFileSync } from 'fs';

const ref = readFileSync('/home/z/my-project/scripts/task150_v2_reference.txt', 'utf8');
const src = readFileSync('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs', 'utf8');

// documented tokens from the reference text
const documented = new Set();
for (const m of ref.matchAll(/\{([a-z]+(?:\.[a-zA-Z0-9]+)+)/g)) documented.add(m[1]);
// strip example-ish leftovers: keep only section.property where section is a known group
const GROUPS = new Set(['stream', 'metadata', 'user', 'track', 'service', 'addon', 'config', 'source', 'debug', 'tools']);
const docByGroup = {};
for (const t of documented) {
  const [g, p] = t.split('.');
  if (!GROUPS.has(g) || !p) continue;
  (docByGroup[g] = docByGroup[g] || new Set()).add(p.toLowerCase());
}

// our registry: pull the FIELD_REGISTRY block from source and eval it
const block = src.slice(src.indexOf('const FIELD_REGISTRY'), src.indexOf('const CANONICAL_FIELDS'));
const FIELD_REGISTRY = new Function(`${block}; return FIELD_REGISTRY;`)();

let missingTotal = 0, extraTotal = 0;
for (const g of Object.keys(docByGroup).sort()) {
  const ours = new Set((FIELD_REGISTRY[g] || []).map((p) => String(p).toLowerCase()));
  const missing = [...docByGroup[g]].filter((p) => !ours.has(p.toLowerCase())).sort();
  const extra = (FIELD_REGISTRY[g] || []).filter((p) => !docByGroup[g].has(String(p).toLowerCase())).sort();
  console.log(`\n== ${g} == documented=${docByGroup[g].size} ours=${ours.size}`);
  if (missing.length) { missingTotal += missing.length; console.log('  MISSING in ours:', missing.join(', ')); }
  if (extra.length) { extraTotal += extra.length; console.log('  addon-only extras (kept):', extra.join(', ')); }
  if (!missing.length && !extra.length) console.log('  exact parity');
}

// modifiers documented: collect ::modifier occurrences in the reference
const mods = new Set();
for (const m of ref.matchAll(/::([a-zA-Z0-9_]+)/g)) mods.add(m[1]);
console.log('\n== modifiers documented ==\n ', [...mods].sort().join(', '));
console.log(`\nTOTAL missing=${missingTotal} extras=${extraTotal}`);
