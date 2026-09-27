#!/usr/bin/env node
// Task 112: boot the addon once on :7100 and run the full regression roster
// against it in-process (background processes are reaped between sandbox
// commands, so boot + all suites must share one command).
import { spawn } from 'child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://localhost:7100';

const child = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: '7100', STREAM_CLIENT_BUDGET_MS: '40000' },
  stdio: ['ignore', 'ignore', 'ignore'],
  detached: true,
});

for (let i = 0; i < 90; i++) {
  try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 1000));
}
console.log('server up on :7100\n');

const suites = [
  ['scripts/task110_config_sync.mjs', 'config-sync (registry add/delete proof)'],
  ['scripts/task112_nxsha_regression.mjs', 'task112 nxsha re-add regression'],
  ['scripts/task98_e2e.mjs', 'task98 config E2E'],
  ['scripts/task100_unit.mjs', 'task100 unit'],
  ['scripts/task99_e2e_1440.mjs', 'task99 e2e 1440'],
  ['scripts/task101_scenario_preview.mjs', 'task101 scenario preview'],
  ['scripts/task101_scenario_unit.mjs', 'task101 scenario unit'],
  ['scripts/task105_scenario_all_options.mjs', 'task105 scenario all-options'],
];

let failed = 0;
for (const [script, label] of suites) {
  console.log(`\n═══ ${label} — ${script} ═══`);
  const r = spawn('node', [script], {
    cwd: ROOT,
    env: { ...process.env, BASE },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const code = await new Promise(res => r.on('exit', res));
  if (code !== 0) { failed++; console.log(`  ↑ SUITE FAILED (${code})`); }
}

// formatter matrix boots its OWN server (kills ours?) — run last
console.log('\n═══ task99b formatter matrix ═══');
const m = spawn('node', ['scripts/task99b_formatter_matrix.mjs'], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
const mcode = await new Promise(res => m.on('exit', res));
if (mcode !== 0) { failed++; console.log('  ↑ MATRIX FAILED'); }

console.log(`\n══════ REGRESSION ROSTER: ${failed} suite failure(s) ══════`);
try { process.kill(-child.pid, 'SIGKILL'); } catch {}
process.exit(failed === 0 ? 0 : 1);
