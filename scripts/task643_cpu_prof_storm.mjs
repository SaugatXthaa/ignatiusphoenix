#!/usr/bin/env node
// Task 643 v3 — post-642 CPU profile across a LIVE SWEEP WINDOW, storm
// CONTINUOUS (fresh-title cold-resolve waves every 40s over the running first
// sweep — the production stall-window shape). v3 law: NO --cpu-prof-name —
// that flag makes EVERY thread (main + workers) write the SAME file and the
// last exit wins (runs 1-2 analyzed a WORKER isolate, not the main loop).
// Default per-thread naming = distinct files; analyze the MAIN one.
// Usage: node scripts/task643_cpu_prof_storm.mjs [windowSeconds]
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, statSync, openSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const _require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = 7331;
const BASE = `http://127.0.0.1:${PORT}`;
const PROF_DIR = '/tmp/task643';
const WINDOW_S = Number(process.argv[2]) || 300;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// wave roster — 3 fresh cold titles each wave defeat SWR instant-serve so
// cold resolve CPU stays present through the whole window.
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
const logFd = openSync(`${PROF_DIR}/boot_v3.log`, 'a');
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
function haveTaskset() {
  try { return _require('node:child_process').spawnSync('taskset', ['-c', '0', 'true'], { timeout: 5000 }).status === 0; }
  catch { return false; }
}
const useTaskset = haveTaskset();
const cmd = useTaskset ? 'taskset' : 'node';
const argv = useTaskset ? ['-c', '0', 'node', ...nodeArgs] : nodeArgs;
console.log(`CHILD CMD: ${cmd} ${argv.join(' ')}`);
const child = spawn(cmd, argv, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (d) => appendFileSync(logFd, d));
child.stderr.on('data', (d) => appendFileSync(logFd, d));

// ── wait for /health ──
const t0 = Date.now();
let up = false;
while (Date.now() - t0 < 120_000) {
  try {
    const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    if (j.version) { console.log(`SERVER UP: version=${j.version} (t+${Math.round((Date.now() - t0) / 1000)}s)`); up = true; break; }
  } catch { }
  await sleep(1000);
}
if (!up) { console.log('FATAL: server did not come up in 120s'); child.kill('SIGKILL'); process.exit(1); }

// ── loopLag sampler ──
let maxLast = 0; const stallSamples = [];
const samplerIv = setInterval(async () => {
  try {
    const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const last = j.loopLag?.lastMs ?? 0;
    if (last > maxLast) maxLast = last;
    if (last >= 1000) stallSamples.push({ t: Math.round((Date.now() - t0) / 1000), last });
  } catch { }
}, 1000);

// ── waves ──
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

console.log(`WINDOW: ${WINDOW_S}s; sweep defer=8s; ${WAVES.length} waves × 4 concurrent titles every ~40s`);
const waveEvery = 40_000;
let waveNo = 0;
while (Date.now() - t0 < WINDOW_S * 1000) {
  if (waveNo < WAVES.length && Date.now() - t0 >= 15_000 + waveNo * waveEvery) {
    waveNo++;
    await wave(waveNo);
  }
  await sleep(500);
}

console.log(`window closed (t+${Math.round((Date.now() - t0) / 1000)}s) — SIGINT for clean exit + profile flush`);
clearInterval(samplerIv);
child.kill('SIGINT');
const exitCode = await new Promise((res) => {
  const to = setTimeout(() => { child.kill('SIGKILL'); res(-1); }, 30000);
  child.on('exit', (c) => { clearTimeout(to); res(c); });
});
console.log(`child exit=${exitCode}`);

// ── per-thread profile files ──
const files = readdirSync(PROF_DIR).filter((f) => f.endsWith('.cpuprofile') && !profDirBefore.has(f));
console.log(`PROFILES (${files.length}):`);
for (const f of files) {
  const st = statSync(path.join(PROF_DIR, f));
  console.log(`  ${f}  sizeMB=${(st.size / 1048576).toFixed(2)}`);
}

console.log(`LOCAL LOOP: maxLast=${maxLast}ms; stalls>=1s: ${stallSamples.length ? JSON.stringify(stallSamples) : 'none'}`);
try {
  const { readFileSync } = await import('node:fs');
  const log = readFileSync(`${PROF_DIR}/boot_v3.log`, 'utf8');
  const lines = log.split('\n').filter((l) => /SourceMonitor|provider sweep|first sweep|sweep start|monitor sweep|Sweep/i.test(l));
  console.log('SWEEP PROOF (boot log):');
  console.log(lines.slice(0, 8).join('\n') || '(no sweep lines matched)');
} catch { /* log missing */ }
if (files.length === 0) process.exitCode = 1;
