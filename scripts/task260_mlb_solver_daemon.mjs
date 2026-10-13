#!/usr/bin/env node
// Task 260 — movielinkbd solver DAEMON (same-dyno deployment shape for Render)
//
// Runs the Task 260 decision cycle on a loop, writing a VERIFIED cf_clearance
// bundle the addon's flag-gated reader (src/nuvio/mlbClearance.cjs) picks up.
//
// WHY A SEPARATE PROCESS: a crashing Chromium can never take the addon down —
// the daemon isolates the browser. It must run ON THE SAME DYNO as the addon
// (cf_clearance is bound to the solving IP + UA; a bundle minted anywhere
// else is worthless to the addon).
//
// Render enablement (Starter+ dyno, render shell):
//   npm i playwright --no-save && npx playwright install --with-deps chromium
//   MLB_CLEARANCE_FILE=/tmp/mlb_clearance.json node scripts/task260_mlb_solver_daemon.mjs &
//   (addon env) MLB_CLEARANCE_FILE=/tmp/mlb_clearance.json
//   (optional in-addon loop for visibility) MLB_SOLVER_WATCH=1
//
// Note: measured 2026-10-13, CF rejects every automated-browser technique on
// datacenter egress (headless-shell, new-headless, headed/Xvfb — Task 260).
// The daemon exists for the day the family relaxes the challenge or the dyno
// IP pool yields a better-reputation address; until then it records honest
// CHALLENGE_UNSOLVED verdicts every cycle. --once runs a single cycle.
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CYCLE = path.join(__dirname, 'task260_mlb_solver_cycle.mjs');
const INTERVAL_MIN = Number(process.env.MLB_SOLVER_INTERVAL_MIN || 20);
const ONCE = process.argv.includes('--once');
const WRITE = process.env.MLB_CLEARANCE_FILE || '/tmp/mlb_clearance.json';

function runCycle() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CYCLE, '--write', WRITE], { stdio: ['ignore', 'inherit', 'inherit'] });
    const killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* */ } resolve(false); }, 8 * 60 * 1000);
    child.on('exit', () => { clearTimeout(killer); resolve(true); });
  });
}

console.log(`[mlbSolverDaemon] every ${INTERVAL_MIN}min, bundle → ${WRITE}${ONCE ? ' (--once)' : ''}`);
if (ONCE) { await runCycle(); process.exit(0); }
for (;;) {
  await runCycle();
  await new Promise(r => setTimeout(r, INTERVAL_MIN * 60 * 1000));
}
