#!/usr/bin/env node
// Task 585 — gate-timing simulation (pre-fix design measurement).
// Re-runs the SHIPPED 1.9.381 lantern spring math EXACTLY as configure.js's
// step() runs it (main k=90 d=18; dip k=600 d=34/15; sq k=700 d=53; pen k=110
// d=8.5 with the landing kick -lastDir*34; flame tau=60ms + the 9px hard-follow
// cap) and measures, per scenario:
//   fit  = the touchdown crossing (mode landing -> settling: dip.x > -.6, where
//          settlePulse() fires — the lantern is on the item and stays)
//   dot  = the full physics-rest gate crossing (settled main .25px/v4 + dip +
//          sq .002 + |pen.a|<.08deg + |pen.w|<.8deg/s + flame<.3px) — where the
//          SHIPPED build sets data-nl-hooked and lights the glowing dot.
// The gap fit->dot is the owner's "after some time only it show glowing dot"
// latency, predicted from the springs before/alongside the live A/B probe
// (scripts/task585_dot_latency.mjs measured 733-834ms on the shipped deploy).
// Run: node scripts/task585_gate_timing_sim.cjs
'use strict';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const springTo = (s, k, d, dt) => { s.v += (-k * (s.x - s.t) - d * s.v) * dt; s.x += s.v * dt; };
const settled = (s, tol, vtol) => Math.abs(s.x - s.t) < tol && Math.abs(s.v) < vtol;

function run({ v0, fps, travel }) {
  const dt = 1 / fps;
  const flameD = 22.2 * 1.45;              // full-bar glass offset (T=1.45)
  const main = { x: 0, v: v0, t: travel }; // release state: still moving toward the picked row
  const dip = { x: -6, v: 0, t: -6 };      // riding high mid-travel (travelTo sets dip.t=-6)
  const sq = { x: 1.04, v: 0, t: 1 };
  const pen = { a: 0, w: 0 };
  const flame = { x: 0, y: flameD - 6, };  // glass-adjacent at release
  let mode = 'travel';
  let lastDir = Math.sign(travel - main.x) || 1;
  let fy = 0;
  let tFit = null, tDot = null;
  for (let i = 0; i < 60 * 20 && (tFit === null || tDot === null); i++) {
    const t = i * dt * 1000;
    if (mode !== 'drag') springTo(main, 90, 18, dt);
    springTo(dip, 600, dip.t < 0 ? 34 : 15, dt);
    springTo(sq, 700, 53, dt);
    const tau = clamp(main.v * 0.02, -8.5, 8.5);
    pen.w += (110 * (tau - pen.a) - 8.5 * pen.w) * dt;
    pen.a += pen.w * dt;
    const rad = pen.a * Math.PI / 180;
    const fx = Math.sin(rad) * flameD;
    fy = main.x + dip.x + Math.cos(rad) * flameD;
    const s = 1 - Math.exp(-dt / 0.06);
    flame.x += (fx - flame.x) * s;
    flame.y += (fy - flame.y) * s;
    if (flame.x - fx > 9) flame.x = fx + 9; else if (fx - flame.x > 9) flame.x = fx - 9;
    if (flame.y - fy > 9) flame.y = fy + 9; else if (fy - flame.y > 9) flame.y = fy - 9;
    if (mode === 'travel' && settled(main, 3, 40)) { mode = 'landing'; dip.t = 0; pen.w -= lastDir * 34; }
    else if (mode === 'landing' && dip.x > -.6) { mode = 'settling'; tFit = t; }
    else if (mode === 'settling'
      && settled(main, .25, 4) && settled(dip, .25, 4) && settled(sq, .002, .05)
      && Math.abs(pen.a) < .08 && Math.abs(pen.w) < .8 && Math.abs(flame.y - fy) < .3) {
      tDot = t; // the SHIPPED gate — where data-nl-hooked (= the glowing dot) lands
    }
  }
  return { fit: Math.round(tFit), dot: Math.round(tDot), gap: Math.round(tDot - tFit) };
}

const scenarios = [
  { v0: 300, fps: 60, travel: 130 },   // the probe's drag-full stroke shape
  { v0: 300, fps: 120, travel: 130 },  // 120Hz display
  { v0: 520, fps: 60, travel: 130 },   // faster stroke
  { v0: 520, fps: 120, travel: 130 },
];
console.log('Task 585 gate-timing sim (shipped 1.9.381 spring math, exact step() constants)');
console.log('  v0     fps   fit(ms)  dot(ms)  gap(fit->dot)');
for (const sc of scenarios) {
  const r = run(sc);
  console.log(`  ${String(sc.v0).padEnd(6)} ${String(sc.fps).padEnd(5)} ${String(r.fit).padEnd(8)} ${String(r.dot).padEnd(8)} ${r.gap}`);
}
