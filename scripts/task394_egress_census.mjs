#!/usr/bin/env node
// Task 394 census: find scraper-tier files that still dial outbound transports
// (fetch / gotScraping / axios / curl / https.request) WITHOUT an adjacent
// egress-policy call. The Task-390 wave fixed 57 files; this census finds the
// residue. Output: per-file bare-dial lines lacking any guard import/call.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/z/my-project/phoenix-analysis/src';
const GUARD_SIGILS = [
  'assertPublicProbeEntry', 'assertPublicProbeUrl', 'assertPublicProbeHop',
  'assertPublicFinalHop', 'assertPublicDns', 'assertEgress', 'guardedProbeFetch',
  'isPublicHttpUrl', 'egress-guard', 'guardedProbe.cjs', 'egressGatedFetch',
  'assertPublicFinalHopUrl', 'assertPublicFinalHopStatus', 'isPrivateHost',
];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|cjs|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const files = walk(ROOT);
const report = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const hasGuard = GUARD_SIGILS.some((s) => src.includes(s));
  // find outbound dial lines
  const dialPatterns = [
    /(?<![.\w])fetch\(/,
    /\bgotScraping\(/, /\bgot\(/,
    /\baxios[.(]/,
    /execFileSync\(['"]curl/, /exec\(['"]curl/, /spawnSync\(['"]curl/,
    /https\.request\(/, /http\.request\(/,
  ];
  const lines = src.split('\n');
  const dials = [];
  lines.forEach((ln, i) => {
    const t = ln.trim();
    if (t.startsWith('//') || t.startsWith('*')) return;
    for (const re of dialPatterns) {
      if (re.test(ln)) { dials.push({ line: i + 1, text: t.slice(0, 110) }); break; }
    }
  });
  if (dials.length === 0) continue;
  if (!hasGuard) {
    report.push({ file: path.relative(ROOT, f), guarded: false, dials });
  } else {
    // guarded file: report dials that are far (>6 lines) from any guard call —
    // heuristic only; a manual pass decides.
    report.push({ file: path.relative(ROOT, f), guarded: true, dials });
  }
}

const unguarded = report.filter((r) => !r.guarded);
const guarded = report.filter((r) => r.guarded);
console.log(`files scanned: ${files.length}`);
console.log(`\n=== UNGUARDED files with outbound dials (${unguarded.length}) ===`);
for (const r of unguarded) {
  console.log(`\n${r.file}  (${r.dials.length} dials)`);
  for (const d of r.dials.slice(0, 6)) console.log(`  :${d.line}  ${d.text}`);
}
console.log(`\n=== guarded files with dials (spot-check list) (${guarded.length}) ===`);
for (const r of guarded) console.log(`${r.file}  (${r.dials.length} dials)`);
