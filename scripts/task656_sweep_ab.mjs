#!/usr/bin/env node
// Task 656 A/B — the owner's collapse class, isolated on prod 1.9.474.
// Hypothesis: user-path rounds DURING a live SourceMonitor sweep collapse
// (17 cards measured 13:43Z during sweep #9) vs full yield when idle
// (105 cards measured 13:51Z, sweep idle). The owner's 10:18Z complaint
// window rode sweeps #3/#4 exactly the same way.
// Phase A: force a real sweep (the configure-UI refresh path), then run 4
//          sequential user-path rounds on a COLD title (Shawshank).
// Phase B: wait for sweeping=false, then 3 rounds on another COLD title
//          (Matrix). Cold-vs-cold, the only variable is the sweep.
import { execSync } from 'node:child_process';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOST = 'ignatiusphoenix-7u20.onrender.com';

const PHASE_A = { label: 'Shawshank', type: 'movie', id: 'tt0111161', rounds: 4 };
const PHASE_B = { label: 'Matrix', type: 'movie', id: 'tt0133093', rounds: 3 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const seenStalls = new Set();
let watcherOn = true;
let sweepSamples = { live: 0, idle: 0 };
async function watcher(tag) {
  while (watcherOn) {
    try {
      const h = await (await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).json();
      const sw = h.sweep || {};
      if (sw.sweepRunning) sweepSamples.live++; else sweepSamples.idle++;
      for (const st of h.loopStallRecent || []) {
        if (!seenStalls.has(st.at)) {
          seenStalls.add(st.at);
          console.log(`  [${tag}][watcher] NEW stall: at=${st.at} lagMs=${st.lagMs} sweepRunning=${sw.sweepRunning}`);
        }
      }
    } catch { }
    await sleep(3000);
  }
}

async function health() {
  try {
    return await (await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })).json();
  } catch { return null; }
}

async function sweepLive() {
  const h = await health();
  const sw = (h && h.sweep) || {};
  return { running: !!sw.sweepRunning, count: sw.sweepCount ?? '-' };
}

async function round(type, id, rn) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/stremio/${UUID}/stream/${type}/${id}.json`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const j = await r.json();
    const streams = j.streams || [];
    const bySrc = {};
    for (const s of streams) { const k = s._src || '?'; bySrc[k] = (bySrc[k] || 0) + 1; }
    const fams = Object.keys(bySrc).length;
    return { status: r.status, wall: Date.now() - t0, count: streams.length, fams, bySrc, cc: r.headers.get('cache-control') };
  } catch (e) {
    return { status: 0, wall: Date.now() - t0, count: 0, fams: 0, bySrc: {}, err: String(e?.message || e).slice(0, 80) };
  }
}

const w = watcher('ab');
(async () => {
  console.log(`=== TASK 656 A/B — sweep-live vs sweep-idle, cold titles, user path ===`);
  let pre = await health();
  console.log(`pre: version=${pre?.version} sweepRunning=${pre?.sweep?.sweepRunning} sweepCount=${pre?.sweep?.sweepCount} rss=${pre?.memoryMB?.rss}MB`);

  // ---- Phase A: force sweep, resolve during it ----
  console.log(`\n--- Phase A: forcing sweep (POST /api/status/refresh) ---`);
  let forceRes = 'n/a';
  try {
    const r = await fetch(`${BASE}/api/status/refresh`, {
      method: 'POST',
      headers: { 'User-Agent': UA, Origin: `https://${HOST}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    forceRes = `${r.status} ${JSON.stringify(await r.json().catch(() => ({}))).slice(0, 200)}`;
  } catch (e) { forceRes = 'ERR ' + e.message; }
  console.log(`force: ${forceRes}`);
  await sleep(6000);
  const liveA = await sweepLive();
  console.log(`sweep state after force: running=${liveA.running} count=${liveA.count}`);
  if (!liveA.running) console.log('  NOTE: sweep not running after force — Phase A still proceeds (natural sweep may be live)');

  const A = [];
  for (let r = 1; r <= PHASE_A.rounds; r++) {
    const live = await sweepLive();
    const res = await round(PHASE_A.type, PHASE_A.id, r);
    A.push({ r, live, ...res });
    console.log(`A-R${r} [sweep:${live.running ? 'LIVE' : 'idle'}#${live.count}] status=${res.status} wall=${res.wall}ms count=${res.count} families=${res.fams} cc=${res.cc || '-'} ${res.err || ''}`);
    console.log(`     census: ${Object.entries(res.bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
    await sleep(2000);
  }

  // ---- wait for the sweep to end (cap 40 min) ----
  console.log(`\n--- waiting for sweep end (cap 40 min) ---`);
  const t0 = Date.now();
  let stillLive = true;
  while (Date.now() - t0 < 40 * 60 * 1000) {
    const live = await sweepLive();
    if (!live.running) { stillLive = false; console.log(`sweep idle after ${Math.round((Date.now() - t0) / 1000)}s (count=${live.count})`); break; }
    process.stdout.write(`.`);
    await sleep(15000);
  }
  if (stillLive) console.log(`\n  sweep STILL live after 40min cap — running Phase B anyway (marked)`);

  // ---- Phase B: idle, cold title ----
  console.log(`\n--- Phase B: idle rounds on Matrix ---`);
  const B = [];
  for (let r = 1; r <= PHASE_B.rounds; r++) {
    const live = await sweepLive();
    const res = await round(PHASE_B.type, PHASE_B.id, r);
    B.push({ r, live, ...res });
    console.log(`B-R${r} [sweep:${live.running ? 'LIVE' : 'idle'}#${live.count}] status=${res.status} wall=${res.wall}ms count=${res.count} families=${res.fams} cc=${res.cc || '-'} ${res.err || ''}`);
    console.log(`     census: ${Object.entries(res.bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ') || '-'}`);
    await sleep(2000);
  }

  watcherOn = false;
  await sleep(3400);
  console.log(`\n=== SUMMARY ===`);
  const s = (arr) => arr.map((x) => `R${x.r}:${x.count}c/${x.fams}f/${Math.round(x.wall / 1000)}s`).join('  ');
  console.log(`Phase A (sweep ${A[0].live.running ? 'LIVE' : 'idle'}): ${s(A)}`);
  console.log(`Phase B (sweep ${B[0].live.running ? 'LIVE' : 'idle'}): ${s(B)}`);
  console.log(`watcher: sweepLiveSamples=${sweepSamples.live} sweepIdleSamples=${sweepSamples.idle} newStalls=${seenStalls.size - 0}`);
  process.exit(0);
})();
