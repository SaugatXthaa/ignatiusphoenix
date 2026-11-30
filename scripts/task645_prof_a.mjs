#!/usr/bin/env node
// Task 645 — WINDOW A: SWEEP-ONLY CPU profile under the 0.1-CPU pin emulation.
// The user order: "run that 0.1-CPU cgroup-pinned profile (sweep-only +
// /debug/subs windows, ancestry on both isolates) to name the residual owner."
// cgroup is read-only in this sandbox -> the pin is emulated
// (scripts/task645_throttle.py, 10ms-run/90ms-stop per 100ms = cpu.max
// "10000 100000" granularity, process-group-wide). This window fires ZERO
// user traffic: the first sweep (deferred 8s) is the ONLY load — the
// production class that trips 6.0-7.9s stalls with no traffic at all.
// Usage: node scripts/task645_prof_a.mjs [windowSeconds=240]
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, openSync, appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = 7351;
const BASE = `http://127.0.0.1:${PORT}`;
const PROF_DIR = '/tmp/task645a';
const WINDOW_S = Number(process.argv[2]) || 240;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(PROF_DIR, { recursive: true });
const logFd = openSync(`${PROF_DIR}/boot_a.log`, 'a');
const profDirBefore = new Set(readdirSync(PROF_DIR));

const nodeArgs = [
  '--cpu-prof', `--cpu-prof-dir=${PROF_DIR}`,
  '--cpu-prof-interval=500',
  'src/index.js',
];
const env = {
  ...process.env,
  PORT: String(PORT),
  PHOENIX_SWEEP_FIRST_DELAY_MS: '8000',
};
// taskset 1-core pin (the 643 contention-shape law) + detached so the child is
// its own process-group leader -> the throttle hits the whole group.
const child = spawn('taskset', ['-c', '0', 'node', ...nodeArgs], {
  cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
child.stdout.on('data', (d) => appendFileSync(logFd, d));
child.stderr.on('data', (d) => appendFileSync(logFd, d));
const pgid = child.pid; // detached: pid == pgid
console.log(`CHILD: pid=${child.pid} pgid=${pgid} (taskset -c 0, 1-core pin)`);

const throttle = spawn('python3', [path.join(__dirname, 'task645_throttle.py'), String(pgid), '10'], { stdio: 'ignore' });
console.log(`THROTTLE: pgid=${pgid} run=10ms/stop=90ms per 100ms (0.1 CPU emulation)`);
const cleanup = async (reason) => {
  try { throttle.kill('SIGKILL'); } catch { }
  try { process.kill(-pgid, 'SIGCONT'); } catch { }
  try { process.kill(-pgid, 'SIGCONT'); } catch { }
};
process.on('SIGINT', () => { cleanup('sigint'); process.exit(1); });

// ── wait for /health (generous budget: boot itself runs at 10% CPU) ──
const t0 = Date.now();
let up = null;
while (Date.now() - t0 < 300_000) {
  try {
    const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (j.version) { up = j; break; }
  } catch { }
  await sleep(2000);
}
if (!up) {
  console.log('FATAL: server did not come up in 300s under the 0.1-CPU pin');
  await cleanup('fatal');
  try { process.kill(-pgid, 'SIGKILL'); } catch { }
  process.exit(1);
}
console.log(`SERVER UP: version=${up.version} (t+${Math.round((Date.now() - t0) / 1000)}s) — sweep deferred 8s from boot, ZERO user traffic this window`);

// ── stall watcher (the runner is UNthrottled — its fetches stay responsive
// and read the server's OWN watchdog telemetry) ──
let maxLast = 0;
const stallSamples = [];
const seenStalls = new Set();
const newStalls = [];
const sweepMarks = [];
const iv = setInterval(async () => {
  try {
    const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const last = j.loopLag?.lastMs ?? 0;
    const tSec = Math.round((Date.now() - t0) / 1000);
    if (last > maxLast) maxLast = last;
    if (last >= 1000) stallSamples.push({ t: tSec, last });
    const sw = j.sweep || {};
    sweepMarks.push({ t: tSec, running: !!sw.sweepRunning, count: sw.sweepCount, probes: sw.activeProbes });
    for (const st of j.loopStallRecent || []) {
      if (!seenStalls.has(st.at)) {
        seenStalls.add(st.at);
        newStalls.push({ at: st.at, lagMs: st.lagMs, sweepRunning: st.sweep?.sweepRunning, activeProbes: st.sweep?.activeProbes });
        console.log(`  [t+${tSec}s] NEW loopStallRecent: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} activeProbes=${st.sweep?.activeProbes}`);
      }
    }
  } catch { }
}, 2000);

console.log(`WINDOW A (sweep-only): ${WINDOW_S}s — no waves, no subs probes, no traffic`);
await sleep(WINDOW_S * 1000);
clearInterval(iv);
console.log(`window closed (t+${Math.round((Date.now() - t0) / 1000)}s) — clean exit for profile flush`);

// clean exit: kill throttle FIRST, CONT the group, SIGINT the child
try { throttle.kill('SIGKILL'); } catch { }
try { process.kill(-pgid, 'SIGCONT'); } catch { }
child.kill('SIGINT');
const exitCode = await new Promise((res) => {
  const to = setTimeout(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { } res(-1); }, 45000);
  child.on('exit', (c) => { clearTimeout(to); res(c); });
});
console.log(`child exit=${exitCode}`);
try { process.kill(-pgid, 'SIGCONT'); } catch { }

const files = readdirSync(PROF_DIR).filter((f) => f.endsWith('.cpuprofile') && !profDirBefore.has(f));
console.log(`PROFILES (${files.length}):`);
for (const f of files) {
  const st = statSync(path.join(PROF_DIR, f));
  console.log(`  ${f}  sizeMB=${(st.size / 1048576).toFixed(2)}`);
}
console.log(`LOCAL LOOP (server watchdog): maxLast=${maxLast}ms; samples>=1s: ${stallSamples.length}`);
if (stallSamples.length) {
  const compact = stallSamples.filter((_, i) => i === 0 || i === stallSamples.length - 1 || stallSamples[i - 1].last < 1000);
  console.log(`  first/last-of-each-run: ${JSON.stringify(compact.slice(0, 24))}`);
}
console.log(`WATCHDOG ENTRIES >=5s this window: ${newStalls.length}`);
for (const s of newStalls) console.log(`  ${s.at} lagMs=${s.lagMs} sweepRunning=${s.sweepRunning} activeProbes=${s.activeProbes}`);
const onSweep = sweepMarks.filter((m) => m.running).length;
console.log(`SWEEP COVERAGE: running in ${onSweep}/${sweepMarks.length} samples; max activeProbes=${Math.max(0, ...sweepMarks.map((m) => m.probes))}`);
try {
  const log = readFileSync(`${PROF_DIR}/boot_a.log`, 'utf8');
  const lines = log.split('\n').filter((l) => /sweep|Sweep|SWEEP/i.test(l));
  console.log('SWEEP PROOF (boot log, first 6):');
  console.log(lines.slice(0, 6).map((l) => l.slice(0, 150)).join('\n') || '(no sweep lines matched)');
} catch { }
if (files.length === 0) process.exitCode = 1;
