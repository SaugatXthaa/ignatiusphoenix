#!/usr/bin/env node
// Task 654 — name the CURRENT owner of the fresh-boot CPU storm (v1.9.473).
// Boot the app locally under V8's sampling profiler (--prof, log written
// continuously so SIGKILL at window end is safe), record the /health lag
// timeline, optionally fire first-refresh /stream requests like a real user
// racing the boot, then produce node --prof-process sections for
// self-time attribution. Observation-only: touches no app code.
// Usage: node task654_boot_storm_profile.mjs --tag boot1 --requests --window 330

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = '/home/z/my-project/phoenix-analysis';
const OUT = '/tmp/prof654';
const PORT = 7100;
const BASE = `http://127.0.0.1:${PORT}`;

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : dflt;
}
const has = (name) => process.argv.includes(name);
const TAG = arg('--tag', 'boot1');
const WITH_REQUESTS = has('--requests');
const WINDOW_MS = Number(arg('--window', '330')) * 1000;

const REQUESTS = [
  { t: 45_000, url: '/stream/movie/tt1375666.json', label: 'movie inception' },
  { t: 70_000, url: '/stream/movie/tt7504726.json', label: 'movie cotw' },
  { t: 95_000, url: '/stream/series/tt0944947:1:1.json', label: 'series got' },
  { t: 120_000, url: '/stream/series/tmdb:209867:1:1.json', label: 'series frieren' },
];

const dir = join(OUT, TAG);
mkdirSync(dir, { recursive: true });
const logPath = join(dir, 'boot.log');
const childLog = [];

const child = spawn('node', ['--prof', 'src/index.js'], {
  cwd: REPO,
  env: { ...process.env, PORT: String(PORT), RENDER_EXTERNAL_URL: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (d) => childLog.push(d.toString()));
child.stderr.on('data', (d) => childLog.push(d.toString()));
const t0 = Date.now();
console.log(`[${TAG}] booted pid=${child.pid} at ${new Date(t0).toISOString()} requests=${WITH_REQUESTS} window=${WINDOW_MS / 1000}s`);

async function health() {
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

const timeline = [];
let up = false;
const deadlineUp = Date.now() + 90_000;
while (Date.now() < deadlineUp) {
  const h = await health();
  if (h) { up = true; break; }
  await new Promise((r) => setTimeout(r, 1500));
}
console.log(`[${TAG}] /health up=${up} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const results = [];
const fired = new Set();
const pollEvery = 3000;
while (Date.now() - t0 < WINDOW_MS) {
  const t = Date.now() - t0;
  if (WITH_REQUESTS) {
    for (const req of REQUESTS) {
      if (t >= req.t && !fired.has(req.url)) {
        fired.add(req.url);
        const started = Date.now();
        let cards = -1, names = new Set(), err = null;
        try {
          const r = await fetch(`${BASE}${req.url}`, { signal: AbortSignal.timeout(75_000) });
          const j = await r.json();
          const arr = Array.isArray(j?.streams) ? j.streams : [];
          cards = arr.length;
          for (const s of arr) { if (s?.name) names.add(String(s.name).split('\n')[0].slice(0, 24)); }
        } catch (e) { err = String(e?.message || e).slice(0, 80); }
        const wallMs = Date.now() - started;
        results.push({ atSec: +(t / 1000).toFixed(1), label: req.label, wallMs, cards, distinctNames: names.size, err });
        console.log(`[${TAG}] REQ ${req.label} @${(t / 1000).toFixed(0)}s wall=${(wallMs / 1000).toFixed(1)}s cards=${cards} names=${names.size} ${err || ''}`);
      }
    }
  }
  const h = await health();
  if (h) {
    timeline.push({
      tSec: +(t / 1000).toFixed(1),
      lagMs: h.loopLag?.lastMs ?? null,
      max10minMs: h.loopLag?.max10minMs ?? null,
      spikes: h.loopLag?.spikes ?? null,
      sweepRunning: !!h.sweep?.sweepRunning,
      activeProbes: h.sweep?.activeProbes ?? null,
      ckLastPassMs: h.cacheKeeper?.stats?.lastPassMs ?? null,
      ckWarmed: h.cacheKeeper?.stats?.lastPassWarmed ?? null,
      rssMB: h.memoryMB?.rss ?? null,
    });
  }
  await new Promise((r) => setTimeout(r, pollEvery));
}

// SIGKILL — the V8 log is written continuously, samples up to here survive.
const wallSec = ((Date.now() - t0) / 1000).toFixed(1);
child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 1500));

writeFileSync(join(dir, 'timeline.json'), JSON.stringify({ up, wallSec, timeline, results }, null, 1));
writeFileSync(logPath, childLog.join(''));
console.log(`[${TAG}] killed after ${wallSec}s; timeline=${timeline.length} samples`);

// Lag-spike evidence from the app's own watchdog log lines.
const logText = childLog.join('');
const lagLines = logText.split('\n').filter((l) => l.includes('[loop-lag]'));
writeFileSync(join(dir, 'looplag_lines.txt'), lagLines.join('\n'));
console.log(`[${TAG}] [loop-lag] lines: ${lagLines.length}`);
for (const l of lagLines.slice(0, 12)) console.log('  ', l.slice(0, 160));

// Build the CPU profiles. Main thread + worker_threads each get an isolate
// log (isolate-<addr>-<pid>-v8.log). Remove any log from a previous boot first.
const isoLogs = readdirSync(REPO).filter((f) => f.startsWith('isolate-') && f.endsWith('-v8.log'));
if (!isoLogs.length) { console.error(`[${TAG}] NO isolate logs found in ${REPO}`); process.exit(1); }
for (const iso of isoLogs) {
  const isoPath = join(REPO, iso);
  const isWorker = /-v8\.log$/.test(iso) && isoLogs.length > 1 && iso !== isoLogs.sort()[0];
  const profOut = join(dir, isWorker ? 'worker_profile.txt' : 'main_profile.txt');
  await new Promise((res) => {
    const p = spawn('node', ['--prof-process', isoPath], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', () => { writeFileSync(profOut, out + (err ? `\n[stderr]\n${err}` : '')); res(); });
  });
  console.log(`[${TAG}] profile ${isWorker ? 'worker' : 'main'} written: ${profOut} (${(readFileSync(profOut).length / 1024).toFixed(0)} KB)`);
}

// Print the sections that name the owner (main isolate).
const mainPath = join(dir, 'main_profile.txt');
const text = readFileSync(mainPath, 'utf8');
const sec = (title) => {
  const i = text.indexOf(title);
  if (i < 0) return '';
  const j = text.indexOf('[', i + title.length);
  return text.slice(i, j < 0 ? i + 3500 : j);
};
console.log('=== [Summary] ===\n' + sec('[Summary]').split('\n').slice(0, 14).join('\n'));
console.log('=== [JavaScript] (top 22) ===\n' + sec('[JavaScript]').split('\n').slice(0, 24).join('\n'));
console.log('=== [C++] (top 12) ===\n' + sec('[C++]').split('\n').slice(0, 14).join('\n'));
console.log('=== [GC] ===\n' + sec('[GC]').split('\n').slice(0, 6).join('\n'));
const bu = sec('[Bottom up (heavy) profile]');
console.log('=== [Bottom up] (top 28 lines) ===\n' + bu.split('\n').slice(0, 30).join('\n'));
process.exit(0);
