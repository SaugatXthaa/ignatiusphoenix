#!/usr/bin/env node
// Task 191 — nxsha cors.lol quota-window revival watcher (+ multishows unblock tripwire).
// User ask (post-Task-190): "watch /debug/source/nxsha over the coming hours for a
// cors.lol quota-window revival, or have me recheck multishows if Render's IP ever
// gets unblocked."
//
// Cycle (every 10 min, sequential +5s gaps — Task 190 conventions):
//   1. prod /debug/source/nxsha  movie  tt1375666        (Task 190: 39 streams when transport works)
//   2. prod /debug/source/nxsha  series tt22248376:1:1   (Task 190: 16 streams; always :s:e — Task 149 footgun)
//   3. prod /debug/source/multishows movie tt22084616    (Spider-Man BND = known in-catalog title; Inception is a catalog gap)
//   4. sandbox cors.lol health vs example.com            (200 = window-open correlate, 429 = shared-quota closed)
// Verdicts recorded per cycle; firstRevivalAt / firstUnblockAt sticky. History bounded.
// SURVIVAL: this sandbox reaps detached background processes — run with --once in a
// foreground shell per cycle (each cycle ≈ 2-6 min, well under the 10-min tool cap).
// Durable coming-hours coverage = prod auto-revival (Task 190) + SourceMonitor history.
import fs from 'fs';

process.on('uncaughtException', e => { try { console.log('[task191] uncaught', String(e).slice(0, 120)); } catch {} });
process.on('unhandledRejection', e => { try { console.log('[task191] unhandledRejection', String(e).slice(0, 120)); } catch {} });

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task191_nxsha_watch.json';
const GAP_MS = 5000;
const CYCLE_MS = 10 * 60 * 1000;
const MAX_CYCLES = 200; // ~33h at 10 min
const ONCE = process.argv.includes('--once');
const PROBE_MS = 100000; // per-probe cap; worst-case cycle ≈ 3×100s + gaps + relay ≈ 5.4 min

const state = {
  startedAt: new Date().toISOString(),
  cycles: [],           // bounded: last MAX_CYCLES
  firstRevivalAt: null, // nxsha count > 0 (cors.lol window open + transport win)
  firstUnblockAt: null, // multishows count > 0 (Render IP unblock signal → user recheck)
  lastVerdict: 'PENDING',
};

function save() { try { fs.writeFileSync(OUT, JSON.stringify(state, null, 1)); } catch {} }

async function debugSource(id, type, pid) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${id}?type=${type}&id=${pid}`, { signal: AbortSignal.timeout(PROBE_MS) });
    const j = await r.json();
    return { count: j.count ?? null, ms: Date.now() - t0, status: r.status,
      logs: (j.logs || []).slice(-3).map(l => String(l).slice(0, 120)) };
  } catch (e) {
    return { count: null, ms: Date.now() - t0, error: String(e?.message || e).slice(0, 60) };
  }
}

async function corsLolHealth() {
  const t0 = Date.now();
  try {
    const r = await fetch('https://api.cors.lol/?url=https%3A%2F%2Fexample.com', { signal: AbortSignal.timeout(13000) });
    const reader = r.body.getReader();
    const { value } = await reader.read();
    try { reader.cancel().catch(() => {}); } catch {}
    return { status: r.status, verdict: r.status === 200 && value?.length ? 'WINDOW_OPEN' : `HTTP-${r.status}`, ms: Date.now() - t0 };
  } catch (e) {
    return { status: null, verdict: 'NETERR', error: String(e?.cause?.code || e?.message || e).slice(0, 60), ms: Date.now() - t0 };
  }
}

console.log(`[task191] watcher started ${state.startedAt} — cycle every 10 min, history ${OUT}${ONCE ? ' [single-cycle mode]' : ''}`);
for (let cycle = (state.cycles.at(-1)?.cycle ?? 0) + 1; cycle <= MAX_CYCLES; cycle++) {
  const at = new Date().toISOString();
  const nxMovie  = await debugSource('nxsha', 'movie', 'tt1375666');
  save();
  await new Promise(r => setTimeout(r, GAP_MS));
  const nxSeries = await debugSource('nxsha', 'series', 'tt22248376:1:1');
  save();
  await new Promise(r => setTimeout(r, GAP_MS));
  const msMovie  = await debugSource('multishows', 'movie', 'tt22084616');
  const cors     = await corsLolHealth();

  const revived   = (nxMovie.count ?? 0) > 0 || (nxSeries.count ?? 0) > 0;
  const unblocked = (msMovie.count ?? 0) > 0;
  if (revived && !state.firstRevivalAt)   state.firstRevivalAt  = at;
  if (unblocked && !state.firstUnblockAt) state.firstUnblockAt = at;
  state.lastVerdict = revived ? 'NXSHA_REVIVED' : (unblocked ? 'MULTISHOWS_UNBLOCKED' : 'STILL_BLOCKED');

  const row = { at, cycle, nxMovie, nxSeries, msMovie, cors, verdict: state.lastVerdict };
  state.cycles.push(row);
  if (state.cycles.length > MAX_CYCLES) state.cycles.shift();
  save();

  console.log(`[task191] #${cycle} ${at} nx(m)=${nxMovie.count ?? 'ERR'}@${nxMovie.ms}ms nx(s)=${nxSeries.count ?? 'ERR'}@${nxSeries.ms}ms ms(spider)=${msMovie.count ?? 'ERR'} cors=${cors.verdict} → ${state.lastVerdict}`);
  if (revived)   console.log(`[task191] *** NXSHA REVIVAL (cors.lol window) first=${state.firstRevivalAt} ***`);
  if (unblocked) console.log(`[task191] *** MULTISHOWS UNBLOCKED — user should recheck multishows first=${state.firstUnblockAt} ***`);
  if (ONCE) { console.log('[task191] --once: cycle complete'); break; }
  if (cycle < MAX_CYCLES) await new Promise(r => setTimeout(r, CYCLE_MS));
}
console.log('[task191] watcher stopping');
