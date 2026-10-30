#!/usr/bin/env node
// Task 260 — prod verify @1.9.7: busters + mlbwatch endpoint + full source sweep.
// Sweep targets mirror the Task 259 prod baseline (commit 18fdf37 @1.9.6):
//   cinewave 80 · movix 13 · anichan 11 · moviesmod 4 · hdhub4uv2 5 ·
//   cineby 1 · videasy 3 · katdrama 1 · movielinkbd 0 (honest zero, watched)
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;

const CASES = [
  ['cinewave',    'movie',  'tt1375666'],          // Inception — R2 gate sanity
  ['movix',       'movie',  'tt1375666'],          // veev gate sanity
  ['anichan',     'series', 'tt5679394:1:1'],      // Frieren S1E1 (Task 259: 11)
  ['moviesmod',   'movie',  'tt1375666'],          // naukri ladder (Task 259: 4)
  ['hdhub4uv2',   'movie',  'tt1375666'],
  ['cineby',      'movie',  'tt1375666'],
  ['videasyto',   'movie',  'tt1375666'],
  ['katdrama',    'series', 'tt1375666:1:1'],
  ['movielinkbd', 'movie',  'tt1375666'],          // honest zero (CF wall)
];

let pass = 0, fail = 0;
const rows = [];

// 0. manifest + busters
const man = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const manOk = man.version === '1.9.7';
console.log(`${manOk ? '✓' : '✗'} manifest version = ${man.version} (expect 1.9.7)`);
manOk ? pass++ : fail++;

const html = await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(30000) }).then(r => r.text());
const bOk = html.includes('configure.css?v=158') && html.includes('configure.js?v=193');
console.log(`${bOk ? '✓' : '✗'} busters served = css?v=158 / js?v=193`);
bOk ? pass++ : fail++;

// 1. mlbwatch default-off
const mw = await fetch(`${BASE}/debug/mlbwatch`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
const mwOk = mw.enabled === false;
console.log(`${mwOk ? '✓' : '✗'} /debug/mlbwatch default-off → ${JSON.stringify(mw)}`);
mwOk ? pass++ : fail++;

// 2. per-source sweep
for (const [src, type, id] of CASES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    const ms = Date.now() - t0;
    const n = (typeof j.count === 'number') ? j.count : (Array.isArray(j.results) ? j.results.length : -1);
    const ok = n >= 0 && (src === 'movielinkbd' ? true : n > 0);
    const exp = src === 'movielinkbd' ? ' (honest-zero OK)' : '';
    console.log(`${ok ? '✓' : '✗'} ${src} ${type} ${id} → ${n} cards @${ms}ms${exp}`);
    ok ? pass++ : fail++;
    rows.push({ src, n, ms });
  } catch (e) {
    console.log(`✗ ${src} ${type} ${id} → ERROR ${String(e.message || e).slice(0, 80)} @${Date.now() - t0}ms`);
    fail++;
    rows.push({ src, n: 'ERR', ms: Date.now() - t0 });
  }
}

console.log(`\nPROD VERIFY: ${pass} pass / ${fail} fail`);
console.log('summary:', JSON.stringify(rows));
process.exit(fail ? 1 : 0);
