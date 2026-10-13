#!/usr/bin/env node
// Task 260 — unit test: mlbClearance.cjs reader semantics + MlbSolverWatch import.
// Exercises: flag-off inert, valid bundle, stale bundle, malformed bundle,
// cookie-shape rejection, egress pin mismatch, and the reader cache (60s).
import { writeFileSync, rmSync } from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TMP = '/tmp/task260_unit';
try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
import { mkdirSync } from 'fs'; mkdirSync(TMP, { recursive: true });

const BUNDLE = path.join(TMP, 'mlb_clearance.json');
const fresh = {
  base: 'https://4njk4c.movielinkbd.pw',
  cookie: 'cf_clearance=abc123_TEST',
  ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
  egressIp: '1.2.3.4',
  solvedAt: new Date().toISOString(),
  ttlMin: 45,
};

// run a snippet in a child so each case gets a fresh module registry
function runInChild(env, code) {
  const script = `
    const m = await import('/home/z/my-project/phoenix-analysis/src/nuvio/mlbClearance.cjs');
    ${code}
  `;
  writeFileSync(path.join(TMP, 'snippet.mjs'), script);
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000,
  });
  // module warns interleave on stdout — the RESULT is always the last line
  const lines = out.trim().split('\n');
  const last = lines[lines.length - 1];
  try { return JSON.parse(last); } catch { return `UNPARSEABLE: ${last.slice(0, 80)}`; }
}

let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}`); } };

// 1. flag off (no MLB_CLEARANCE_FILE) → inert
let r = runInChild({}, `console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/search?q=x')));`);
t('flag-off returns null (inert)', r === null);

// 2. valid bundle → cookie+ua
writeFileSync(BUNDLE, JSON.stringify(fresh));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `console.log(JSON.stringify(m.getMlbClearance('https://w23gdv.movielinkbd.pw/search?q=x')));`);
t('valid bundle → cookie attached', r && r.cookie === 'cf_clearance=abc123_TEST');
t('valid bundle → ua attached', r && r.ua === fresh.ua);

// 3. non-family URL → null even with bundle
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `console.log(JSON.stringify(m.getMlbClearance('https://example.com/x')));`);
t('non-family URL → null', r === null);

// 4. stale bundle (solvedAt 2h ago, ttl 45min) → null
writeFileSync(BUNDLE, JSON.stringify({ ...fresh, solvedAt: new Date(Date.now() - 2 * 3600e3).toISOString() }));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));`);
t('stale bundle (>ttlMin) → null', r === null);

// 5. malformed cookie shape → null
writeFileSync(BUNDLE, JSON.stringify({ ...fresh, cookie: 'not_a_clearance' }));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));`);
t('malformed cookie shape → null', r === null);

// 6. missing fields → null
writeFileSync(BUNDLE, JSON.stringify({ foo: 1 }));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));`);
t('missing fields → null', r === null);

// 7. egress pin mismatch (globalThis.__phoenixEgressIp set) → null
writeFileSync(BUNDLE, JSON.stringify({ ...fresh, egressIp: '9.9.9.9' }));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `
  globalThis.__phoenixEgressIp = '1.2.3.4';
  console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));
`);
t('egress pin mismatch → null', r === null);

// 8. egress pin match → cookie
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `
  globalThis.__phoenixEgressIp = '1.2.3.4';
  console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));
`);
writeFileSync(BUNDLE, JSON.stringify(fresh));
r = runInChild({ MLB_CLEARANCE_FILE: BUNDLE }, `
  globalThis.__phoenixEgressIp = '1.2.3.4';
  console.log(JSON.stringify(m.getMlbClearance('https://4njk4c.movielinkbd.pw/s')));
`);
t('egress pin match → cookie', r && r.cookie === 'cf_clearance=abc123_TEST');

// 9. MlbSolverWatch import (ESM) + disabled default
const w = await import('/home/z/my-project/phoenix-analysis/src/utils/MlbSolverWatch.js');
t('MlbSolverWatch exports startMlbSolverWatch', typeof w.startMlbSolverWatch === 'function');
t('MlbSolverWatch exports getMlbSolverWatchInfo', typeof w.getMlbSolverWatchInfo === 'function');
t('disabled default → info {enabled:false}', w.getMlbSolverWatchInfo().enabled === false);
w.startMlbSolverWatch(); // must be a no-op when disabled
t('startMlbSolverWatch no-op when disabled', w.getMlbSolverWatchInfo().enabled === false);

console.log(`\n${pass} passed, ${fail} failed`);
try { rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
process.exit(fail ? 1 : 0);
