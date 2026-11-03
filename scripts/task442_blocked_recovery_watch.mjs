#!/usr/bin/env node
// Task 442: recovery-window watcher for the 4 upstream-blocked sources (Task 441 verdicts).
//   bollyflix      — gdflix funnel new8 CF-403 wall vs Render egress (Task 361-era class)
//   anisnatch      — CF challenge on /video/* player pages from datacenter egress (v1.4.7)
//   videasy        — showbox provider pool answers {status:EMPTY} for every imdb (pool dead)
//   persianstremio — vercel 503 flapping upstream
// Pattern: same as the movielinkbd (task260/265) and t4a (task276) watchers —
//   multi-title ladder, bounded cycle history JSON, firstRecoveryAt stamps,
//   single-shot by default, `--watch N [gapMin]` for continuous runs on user hardware.
// Probe surface: PROD /debug/source/<src> solo probes, cache-bypassing, niche-correct titles
//   (the exact ids validated in Task 441: Jawan 872906, AoT 1429, Endgame 4154796,
//    Shawshank 0111161 control, The Salesman 375315).
// Usage:
//   node scripts/task442_blocked_recovery_watch.mjs            # one cycle, prints verdicts
//   node scripts/task442_blocked_recovery_watch.mjs --watch 48 # 48 cycles, 30min apart
//   CYCLES=48 GAP_MIN=30 node scripts/...                      # env form

import fs from 'node:fs';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const STATE_FILE = new URL('./task442_blocked_watch.json', import.meta.url).pathname;
const HISTORY_MAX = 200;

// Ladder rungs: first rung = the Task-441-validated probe; extra rungs widen the
// recovery lens (a source counts RECOVERED if ANY rung delivers >=1 stream).
const LADDER = [
  { src: 'bollyflix', tests: [
    { type: 'movie', id: 'tmdb:872906', label: 'Jawan' },
    { type: 'movie', id: 'tmdb:857598', label: 'Pushpa2' },
  ]},
  { src: 'anisnatch', tests: [
    { type: 'series', id: 'tmdb:1429:1:1', label: 'AoT S1E1' },
    { type: 'series', id: 'tmdb:31910:1:1', label: 'Naruto S1E1' },
  ]},
  { src: 'videasy', tests: [
    { type: 'movie', id: 'tt4154796', label: 'Endgame' },
    { type: 'movie', id: 'tt0111161', label: 'Shawshank' },
  ]},
  { src: 'persianstremio', tests: [
    { type: 'movie', id: 'tmdb:375315', label: 'TheSalesman' },
  ]},
];

const argv = process.argv.slice(2);
const watchIdx = argv.indexOf('--watch');
const CYCLES = watchIdx >= 0 ? parseInt(argv[watchIdx + 1] || '1', 10)
  : parseInt(process.env.CYCLES || '1', 10);
const GAP_MS = watchIdx >= 0 ? parseInt(argv[watchIdx + 2] || '30', 10) * 60_000
  : parseInt(process.env.GAP_MIN || '30', 10) * 60_000;

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { startedAt: null, firstRecoveryAt: {}, lastRecoveredAt: {}, cycles: [] }; }
}
function saveState(s) {
  s.cycles = s.cycles.slice(-HISTORY_MAX);
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

async function hitSource(src, t) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${src}?type=${t.type}&id=${encodeURIComponent(t.id)}`, {
      signal: AbortSignal.timeout(95000),
    });
    const ms = Date.now() - t0;
    const bodyText = await res.text();
    if (!res.ok) return { ok: false, ms, detail: `HTTP ${res.status}: ${bodyText.slice(0, 140)}` };
    let j;
    try { j = JSON.parse(bodyText); } catch { return { ok: false, ms, detail: `NON-JSON: ${bodyText.slice(0, 140)}` }; }
    const streams = Array.isArray(j) ? j : (j.results || []);
    return { ok: streams.length > 0, ms, detail: `${streams.length} streams` };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, detail: 'ERR ' + (e.message || e).slice(0, 80) };
  }
}

async function cycle(state, n) {
  const stamp = new Date().toISOString();
  const entry = { at: stamp, sources: {} };
  let anyRecovery = false;
  for (const { src, tests } of LADDER) {
    const rungs = [];
    for (const t of tests) {
      const r = await hitSource(src, t);
      rungs.push({ label: t.label, ok: r.ok, ms: r.ms, detail: r.detail });
      if (r.ok) break; // one delivering rung is enough for this source this cycle
    }
    const ok = rungs.some(r => r.ok);
    entry.sources[src] = { ok, rungs: rungs.map(r => `${r.label}:${r.ok ? 'OK' : 'zero'}(${r.ms}ms)` .slice(0, 90)) };
    if (ok) {
      anyRecovery = true;
      if (!state.firstRecoveryAt[src]) state.firstRecoveryAt[src] = stamp;
      state.lastRecoveredAt[src] = stamp;
    }
    console.log(`  [cyc${n}] ${src.padEnd(16)} ${ok ? 'RECOVERED ✓' : 'still blocked'} | ${entry.sources[src].rungs.join(' ; ')}`);
  }
  state.cycles.push(entry);
  return anyRecovery;
}

const state = loadState();
if (!state.startedAt) state.startedAt = new Date().toISOString();
console.log(`Task 442 blocked-source recovery watch — ${CYCLES} cycle(s), gap ${GAP_MS / 60000}min, base ${BASE}`);
for (let n = 1; n <= CYCLES; n++) {
  const recovered = await cycle(state, n);
  saveState(state);
  if (recovered) {
    const rec = LADDER.map(l => l.src).filter(s => state.lastRecoveredAt[s] === state.cycles.at(-1).at);
    console.log(`\n*** RECOVERY WINDOW OPEN: ${rec.join(', ')} at ${state.cycles.at(-1).at} — re-probe the full source and update Task 441 verdicts if it holds. ***`);
  }
  if (n < CYCLES) await new Promise(r => setTimeout(r, GAP_MS));
}
console.log(`\nState: ${STATE_FILE}`);
console.log('firstRecoveryAt:', JSON.stringify(state.firstRecoveryAt));
console.log(`cycles recorded: ${state.cycles.length}`);
