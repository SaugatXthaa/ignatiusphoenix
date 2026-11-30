#!/usr/bin/env node
// Task 645 — WINDOW C: the COMBINED production storm shape under the 0.1-CPU
// pin emulation — first sweep (deferred 8s) + Task-643 cold-resolve waves
// (4 concurrent fresh titles every 40s) + /debug/subs probes riding on top.
// Windows A (sweep-only) and B (subs-only) each ran STALL-FREE at 0.1 CPU
// (maxLast 913ms / 6ms), so the production 5-27s class must come from the
// concurrent shape. If this window reproduces the stalls, the profile names
// the burner; if not, the owner is production-state-specific.
// Usage: node scripts/task645_prof_c.mjs [windowSeconds=300]
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, openSync, appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = 7353;
const BASE = `http://127.0.0.1:${PORT}`;
const PROF_DIR = '/tmp/task645c';
const WINDOW_S = Number(process.argv[2]) || 300;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Task-643 wave roster verbatim
const WAVES = [
  ['tt7504726', 'tt0111161', 'tt0133093', 'tt0114369'],
  ['tt1375666', 'tt0816692', 'tt6751668', 'tt0110912'],
  ['tt0944947:1:1', 'tt0137523', 'tt0080487', 'tt1375666'],
  ['tmdb:209867:1:1', 'tmdb:209867:1:2', 'tt14413964', 'tt0111161'],
  ['tt0944947:1:2', 'tt0944947:1:3', 'tt7504726', 'tt0133093'],
  ['tmdb:209867:1:3', 'tt0816692', 'tt6751668', 'tt0944947:1:1'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(PROF_DIR, { recursive: true });
const logFd = openSync(`${PROF_DIR}/boot_c.log`, 'a');
const profDirBefore = new Set(readdirSync(PROF_DIR));

const nodeArgs = [
  '--cpu-prof', `--cpu-prof-dir=${PROF_DIR}`,
  '--cpu-prof-interval=500',
  'src/index.js',
];
const env = { ...process.env, PORT: String(PORT), PHOENIX_SWEEP_FIRST_DELAY_MS: '8000' };
const child = spawn('taskset', ['-c', '0', 'node', ...nodeArgs], {
  cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
});
child.stdout.on('data', (d) => appendFileSync(logFd, d));
child.stderr.on('data', (d) => appendFileSync(logFd, d));
const pgid = child.pid;
console.log(`CHILD: pid=${child.pid} pgid=${pgid} (taskset -c 0)`);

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
  console.log('FATAL: server did not come up in 300s');
  await cleanup();
  try { process.kill(-pgid, 'SIGKILL'); } catch { }
  process.exit(1);
}
console.log(`SERVER UP: version=${up.version} (t+${Math.round((Date.now() - t0) / 1000)}s)`);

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
    const sw = j.sweep || {};
    for (const st of j.loopStallRecent || []) {
      if (!seenStalls.has(st.at)) {
        seenStalls.add(st.at);
        newStalls.push({ at: st.at, lagMs: st.lagMs, sweepRunning: st.sweep?.sweepRunning, activeProbes: st.sweep?.activeProbes, routes: (st.routes || []).length });
        console.log(`  [t+${tSec}s] NEW loopStallRecent: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} activeProbes=${st.sweep?.activeProbes}`);
      }
    }
  } catch { }
}, 2000);

async function wave(n) {
  const ids = WAVES[(n - 1) % WAVES.length];
  const jobs = ids.map(async (id) => {
    const s = Date.now();
    const type = id.includes(':') && !id.startsWith('tt') ? 'series' : (id.split(':').length > 1 ? 'series' : 'movie');
    try {
      const r = await fetch(`${BASE}/stremio/main/stream/${type}/${encodeURIComponent(id)}.json`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(120000) });
      const j = await r.json().catch(() => ({}));
      return { id, wall: Date.now() - s, status: r.status, count: (j.streams || []).length };
    } catch (e) {
      return { id, wall: Date.now() - s, status: 0, count: 0, err: String(e?.message || e).slice(0, 40) };
    }
  });
  const res = await Promise.all(jobs);
  console.log(`WAVE ${n} (t+${Math.round((Date.now() - t0) / 1000)}s): ${res.map((x) => `${x.id}=${x.wall}ms/${x.count}c${x.err ? ' ERR:' + x.err : ''}`).join('  ')}`);
}

async function subsProbe(n) {
  const s = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/subs?type=series&id=${encodeURIComponent('tmdb:209867:1:2')}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(220000) });
    const j = await r.json();
    console.log(`SUBS PROBE ${n} (t+${Math.round((Date.now() - t0) / 1000)}s): status=${r.status} wall=${Date.now() - s}ms count=${j.count} timedOut=${j.timedOut}`);
  } catch (e) {
    console.log(`SUBS PROBE ${n} (t+${Math.round((Date.now() - t0) / 1000)}s): wall=${Date.now() - s}ms ERR ${String(e?.message || e).slice(0, 60)}`);
  }
}

console.log(`WINDOW C (combined storm): ${WINDOW_S}s — sweep + waves every 40s + subs probes`);
let waveNo = 0;
const waveEvery = 40_000;
const subsTimes = [30_000, 150_000];
let subsNo = 0;
while (Date.now() - t0 < WINDOW_S * 1000) {
  const el = Date.now() - t0;
  if (waveNo < WAVES.length && el >= 15_000 + waveNo * waveEvery) { waveNo++; await wave(waveNo); }
  if (subsNo < subsTimes.length && el >= subsTimes[subsNo]) { subsNo++; await subsProbe(subsNo); }
  await sleep(500);
}
clearInterval(iv);
console.log(`window closed (t+${Math.round((Date.now() - t0) / 1000)}s)`);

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
  console.log(`  run-runs (first/last of each >=1s run): ${JSON.stringify(compact.slice(0, 30))}`);
}
console.log(`WATCHDOG ENTRIES >=5s this window: ${newStalls.length}`);
for (const s of newStalls) console.log(`  ${s.at} lagMs=${s.lagMs} sweepRunning=${s.sweepRunning} activeProbes=${s.activeProbes}`);
if (files.length === 0) process.exitCode = 1;
