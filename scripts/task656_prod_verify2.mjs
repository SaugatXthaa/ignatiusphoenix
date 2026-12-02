#!/usr/bin/env node
// Task 656 PROD VERIFY #2 — the corrected proof on the settled 1.9.475 boot.
// Verify #1 rode the fresh-boot storm window (the known Task-654 residual:
// boot+66s..+7min collapses first rounds even sweep-idle) and its sweep-proof
// shape handed the forced sweep a legal 10s quiet BEFORE the user round
// started — its first wave (5 workers x parallel baskets) launched as
// designed. THIS verify proves the fix's actual law: a user session IN
// FLIGHT when the sweep wants to start defers the sweep (activeProbes stay
// flat), and the rounds carry idle-class yields.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOST = 'ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const stallsSeen = new Set();
let maxLast = 0;
async function healthOnce(tag) {
  try {
    const h = await (await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).json();
    const last = h.loopLag?.lastMs ?? 0;
    if (last > maxLast) maxLast = last;
    for (const st of h.loopStallRecent || []) {
      if (!stallsSeen.has(st.at)) {
        stallsSeen.add(st.at);
        console.log(`    [${tag}] stall-ring: at=${st.at} lagMs=${st.lagMs}`);
      }
    }
    return h;
  } catch { return null; }
}
async function round(type, id, tag) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/stremio/${UUID}/stream/${type}/${encodeURIComponent(id)}.json`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const j = await r.json();
    const streams = j.streams || [];
    const bySrc = {};
    for (const s of streams) { const k = s._src || '?'; bySrc[k] = (bySrc[k] || 0) + 1; }
    const h = await healthOnce(tag);
    return { status: r.status, wall: Date.now() - t0, count: streams.length, fams: Object.keys(bySrc).length, bySrc, sweep: h?.sweep?.sweepRunning, activeProbes: h?.sweep?.activeProbes };
  } catch (e) {
    return { status: 0, wall: Date.now() - t0, count: 0, fams: 0, bySrc: {}, err: String(e?.message || e).slice(0, 80) };
  }
}
const show = (tag, res) => {
  console.log(`${tag}: status=${res.status} wall=${res.wall}ms count=${res.count} families=${res.fams} [sweepRunning=${res.sweep} activeProbes=${res.activeProbes}] ${res.err || ''}`);
  if (res.count) console.log(`    census: ${Object.entries(res.bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ').slice(0, 260)}`);
};

(async () => {
  console.log(`=== TASK 656 PROD VERIFY #2 — settled boot, session-first sweep proof ===`);
  const h0 = await healthOnce('start');
  console.log(`version=${h0?.version} uptimeSinceBoot=14:14 boot | sweep=${h0?.sweep?.sweepRunning} count=${h0?.sweep?.sweepCount} activeProbes=${h0?.sweep?.activeProbes}`);

  console.log(`\n--- Phase A: settled-boot yields (owner title + GOT convergence) ---`);
  const ownerR1 = await round('movie', 'tt29355505', 'OWNER-R1');
  show('OWNER-R1 (settled)', ownerR1);
  await sleep(3000);
  const gotR1 = await round('series', 'tt0944947:1:1', 'GOT-R1');
  show('GOT-R1 (settled, expect convergence class)', gotR1);
  await sleep(3000);
  const ownerR2 = await round('movie', 'tt29355505', 'OWNER-R2');
  show('OWNER-R2', ownerR2);
  await sleep(3000);

  console.log(`\n--- Phase B: THE CORRECTED SWEEP-PROOF — force sweep, user round starts INSIDE the 10s settle window ---`);
  let forceRes = 'n/a';
  try {
    const r = await fetch(`${BASE}/api/status/refresh`, {
      method: 'POST',
      headers: { 'User-Agent': UA, Origin: `https://${HOST}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    forceRes = `${r.status} started=${(await r.json().catch(() => ({}))).started ?? ''}`;
  } catch (e) { forceRes = 'ERR ' + e.message; }
  console.log(`force: ${forceRes}; user round starting ~1s later (fgPressure up BEFORE the sweep's 10s quiet can complete)`);
  await sleep(1000);
  const pf1 = await round('movie', 'tt0110912', 'PULP-R1');
  show('PULP-R1 (sweep wants to start; must defer)', pf1);
  await sleep(2000);
  const pf2 = await round('movie', 'tt0110912', 'PULP-R2');
  show('PULP-R2 (session continuous)', pf2);
  await sleep(2000);
  const pf3 = await round('movie', 'tt0110912', 'PULP-R3');
  show('PULP-R3 (session continuous)', pf3);

  console.log(`\n--- Phase C: session ended — 10s quiet elapses, the sweep MUST start (no starvation deadlock) ---`);
  await sleep(14000);
  const hEnd = await healthOnce('end');
  console.log(`sweep after session: running=${hEnd?.sweep?.sweepRunning} activeProbes=${hEnd?.sweep?.activeProbes} (must be probing now)`);
  const pf4 = await round('movie', 'tt0110912', 'PULP-R4');
  show('PULP-R4 (sweep now live; convergence via SWR revalidate)', pf4);

  console.log(`\n=== SUMMARY ===`);
  console.log(`settled: OWNER ${ownerR1.count}c/${ownerR1.fams}f ${Math.round(ownerR1.wall / 1000)}s, GOT ${gotR1.count}c/${gotR1.fams}f, OWNER-R2 ${ownerR2.count}c/${ownerR2.fams}f`);
  console.log(`sweep-proof (session-first): PULP ${pf1.count}c/${pf1.fams}f -> ${pf2.count}c/${pf2.fams}f -> ${pf3.count}c/${pf3.fams}f (activeProbes during: ${pf1.activeProbes}/${pf2.activeProbes}/${pf3.activeProbes})`);
  console.log(`sweep-resume: activeProbes=${hEnd?.sweep?.activeProbes} running=${hEnd?.sweep?.sweepRunning}; PULP-R4 ${pf4.count}c/${pf4.fams}f`);
  console.log(`maxLast=${maxLast}ms stallRingUnique=${stallsSeen.size}`);
  process.exit(0);
})();
