#!/usr/bin/env node
// Task 645 — WINDOW B: /debug/subs-ONLY CPU profile under the 0.1-CPU pin
// emulation. Clean attribution: the sweep is deferred to NEVER
// (PHOENIX_SWEEP_FIRST_DELAY_MS=999999999) so the ONLY load is the unified
// subtitle engine via /debug/subs (Frieren S1E1 probes) — the window whose
// production correlation produced the 27.3s stall class (Task-644-verify ③).
// Usage: node scripts/task645_prof_b.mjs [windowSeconds=260]
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, openSync, appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = 7352;
const BASE = `http://127.0.0.1:${PORT}`;
const PROF_DIR = '/tmp/task645b';
const WINDOW_S = Number(process.argv[2]) || 260;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(PROF_DIR, { recursive: true });
const logFd = openSync(`${PROF_DIR}/boot_b.log`, 'a');
const profDirBefore = new Set(readdirSync(PROF_DIR));

const nodeArgs = [
  '--cpu-prof', `--cpu-prof-dir=${PROF_DIR}`,
  '--cpu-prof-interval=500',
  'src/index.js',
];
const env = {
  ...process.env,
  PORT: String(PORT),
  PHOENIX_SWEEP_FIRST_DELAY_MS: '999999999', // sweep NEVER starts — subs-only attribution
};
const child = spawn('taskset', ['-c', '0', 'node', ...nodeArgs], {
  cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
child.stdout.on('data', (d) => appendFileSync(logFd, d));
child.stderr.on('data', (d) => appendFileSync(logFd, d));
const pgid = child.pid;
console.log(`CHILD: pid=${child.pid} pgid=${pgid} (taskset -c 0, 1-core pin; sweep deferred to never)`);

const throttle = spawn('python3', [path.join(__dirname, 'task645_throttle.py'), String(pgid), '10'], { stdio: 'ignore' });
console.log(`THROTTLE: pgid=${pgid} run=10ms/stop=90ms per 100ms (0.1 CPU emulation)`);
const cleanup = async () => {
  try { throttle.kill('SIGKILL'); } catch { }
  try { process.kill(-pgid, 'SIGCONT'); } catch { }
};
process.on('SIGINT', () => { cleanup(); process.exit(1); });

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
  await cleanup();
  try { process.kill(-pgid, 'SIGKILL'); } catch { }
  process.exit(1);
}
console.log(`SERVER UP: version=${up.version} (t+${Math.round((Date.now() - t0) / 1000)}s) — sweep disabled, ZERO user traffic except the subs probes below`);

let maxLast = 0;
const stallSamples = [];
const seenStalls = new Set();
const newStalls = [];
const iv = setInterval(async () => {
  try {
    const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const last = j.loopLag?.lastMs ?? 0;
    const tSec = Math.round((Date.now() - t0) / 1000);
    if (last > maxLast) maxLast = last;
    if (last >= 1000) stallSamples.push({ t: tSec, last });
    for (const st of j.loopStallRecent || []) {
      if (!seenStalls.has(st.at)) {
        seenStalls.add(st.at);
        newStalls.push({ at: st.at, lagMs: st.lagMs, sweepRunning: st.sweep?.sweepRunning, activeProbes: st.sweep?.activeProbes });
        console.log(`  [t+${tSec}s] NEW loopStallRecent: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} activeProbes=${st.sweep?.activeProbes}`);
      }
    }
  } catch { }
}, 2000);

async function subsProbe(n) {
  const s = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/subs?type=series&id=${encodeURIComponent('tmdb:209867:1:1')}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(220000) });
    const j = await r.json();
    console.log(`SUBS PROBE ${n} (t+${Math.round((Date.now() - t0) / 1000)}s): status=${r.status} wall=${Date.now() - s}ms count=${j.count} timedOut=${j.timedOut} byProvider=${JSON.stringify(j.byProvider || {}).slice(0, 140)}`);
  } catch (e) {
    console.log(`SUBS PROBE ${n} (t+${Math.round((Date.now() - t0) / 1000)}s): wall=${Date.now() - s}ms ERR ${String(e?.message || e).slice(0, 60)}`);
  }
}

console.log(`WINDOW B (subs-only): ${WINDOW_S}s; probes at t+15s and t+105s`);
await sleep(15000);
await subsProbe(1);
await sleep(90000);
await subsProbe(2);
const remain = WINDOW_S * 1000 - (Date.now() - t0);
if (remain > 0) await sleep(remain);
clearInterval(iv);
console.log(`window closed (t+${Math.round((Date.now() - t0) / 1000)}s) — clean exit for profile flush`);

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
console.log(`WATCHDOG ENTRIES >=5s this window: ${newStalls.length}`);
for (const s of newStalls) console.log(`  ${s.at} lagMs=${s.lagMs} sweepRunning=${s.sweepRunning} activeProbes=${s.activeProbes}`);
try {
  const log = readFileSync(`${PROF_DIR}/boot_b.log`, 'utf8');
  const lines = log.split('\n').filter((l) => /subs|fetchUnifiedSubs|subtitle/i.test(l));
  console.log('SUBS ENGINE PROOF (boot log, first 6):');
  console.log(lines.slice(0, 6).map((l) => l.slice(0, 150)).join('\n') || '(no subs lines matched)');
} catch { }
if (files.length === 0) process.exitCode = 1;
