#!/usr/bin/env node
// Task 585 — glowing-dot latency probe (owner: "when the lantern finally fits
// then exact time to glow this dot, it has latency when lantern fits after some
// time only it show glowing dot ... fix the light to glow after lantern
// animations finish and stays then glow immediatly not when lantern starts the
// animation or after long time").
// Measures, as a user driving the real /configure page (build-agnostic A/B —
// run it against PROD 1.9.381 = shipped baseline and against the local fix):
//   per pick, a per-frame rAF sampler records the lamp Y (style.transform),
//   data-nl-hooked, and the aria-current item's .nl-dot computed opacity, then:
//   ① fit→glow latency — first frame the lamp parks (|Y - finalY| < 1.5px) to
//     the first frame data-nl-hooked flips back to "1". Shipped 1.9.381 measures
//     ~830-880ms (task585_gate_timing_sim: the full physics-rest gate trails the
//     fit waiting on invisible pendulum micro-motion); the Task-585 law is the
//     dot fires AT the fit (touchdown, in sync with settlePulse) → ≤ 120ms.
//   ② dot glow — same anchor to computed opacity ≥ .9 on the visible-dot path
//     (drag pick on the FULL bar; click picks shrink to mini where the dot is
//     display:none by the Task-580 law, so the flag is the truth there).
//   ③ no early flash — the owner's "not when lantern starts the animation": on
//     a click pick from the full bar the flag must be ABSENT mid-hold
//     (pick+80ms..+300ms, lamp still parked). Shipped flashes the new item's
//     dot ~340ms before the lantern even lifts.
//   ④ "and stays" — once lit, the flag never gaps for ≥ 800ms.
//   ⑤ don't-break floor — every pick ends hooked (glass on icon ≤ 3px),
//     nl-moving dropped at rest (Task 584 law), zero console/page errors.
// Picks: drag picks (mouse on the lamp, the real visible-dot path) + keyboard-
// style el.click() picks (detail 0 — passes the Task-578 hook gate).
// Run: node scripts/task585_dot_latency.mjs [base] [label]
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:7331';
const label = process.argv[3] || 'build';
const out = { picks: [], checks: [] };
const ok = (name, good, extra = '') => { out.checks.push({ name, good }); console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let up = false;
for (let i = 0; i < 30; i++) {
  try { if ((await fetch(`${base}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) { up = true; break; } } catch {}
  await sleep(1000);
}
if (!up) { console.error(`server not up on ${base}`); process.exit(2); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error') out.errors.push('console: ' + m.text().slice(0, 140)); });
page.on('pageerror', (e) => out.errors.push('pageerror: ' + String(e).slice(0, 140)));
await page.goto(`${base}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
const gate = await page.$('.legal-consent-btn');
if (gate) { await gate.click(); await sleep(400); }
await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
await sleep(1800); // boot travel/settle + fonts

// per-frame sampler — installed once; each pick reads+clears the buffer
await page.evaluate(() => {
  if (window.__s585) return;
  window.__s585 = { buf: [], on: false };
  const parseY = (t) => { const m = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(t || ''); return m ? parseFloat(m[2]) : null; };
  const tick = () => {
    const s = window.__s585;
    if (s.on) {
      const nav = document.querySelector('.sidebar-nav');
      const lamp = document.querySelector('.nl-lamp');
      const cur = nav.querySelector('.nav-item[aria-current="page"]');
      const dot = cur ? cur.querySelector('.nl-dot') : null;
      let dop = null, ddisp = null;
      if (dot) { const cs = getComputedStyle(dot); dop = parseFloat(cs.opacity); ddisp = cs.display; }
      s.buf.push({
        t: performance.now(),
        y: parseY(lamp ? lamp.style.transform : ''),
        flag: nav.dataset.nlHooked === '1',
        moving: nav.classList.contains('nl-moving'),
        dotOn: dop, dotDisp: ddisp,
      });
      if (s.buf.length > 4000) s.buf.shift();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

function analyze(samples, pickT) {
  // final parked Y = median of the last 15 samples that carry a Y
  const ys = samples.filter((s) => s.y !== null);
  if (ys.length < 30) return { err: 'no-samples' };
  const tail = ys.slice(-15).map((s) => s.y).sort((a, b) => a - b);
  const finalY = tail[Math.floor(tail.length / 2)];
  // parked start = first sample of the first run of ≥10 consecutive frames
  // within 1.5px of finalY — a true "fits and stays" anchor. A plain first-
  // crossing lies on the full-bar click pick: the lantern crosses the mini-bar
  // neighborhood MID-FLIGHT while the bar shrink re-targets the springs, and
  // the real touchdown (where the flag fires) lands ~180ms later.
  const parkedStart = (list, t0, fy) => {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.t < t0) continue;
      let run = true;
      for (let k = 0; k < 10 && run; k++) { const q = list[i + k]; if (!q || q.y === null || Math.abs(q.y - fy) >= 1.5) run = false; }
      if (run) return s;
    }
    return null;
  };
  const arrival = parkedStart(ys, pickT, finalY);
  // the RE-light, not the pre-pick leftover: the pick DELETES the flag (select/
  // beginDrag) — find the first absent observation after the pick, then the
  // absent→present transition. On the shipped build that present lands
  // ~830-880ms after the fit; on the fix it lands at the fit (touchdown).
  let sawAbsent = false, flagSet = null, absentT = null;
  for (const s of samples) {
    if (s.t < pickT) continue;
    if (!s.flag) { if (!sawAbsent) absentT = s.t; sawAbsent = true; continue; }
    if (sawAbsent) { flagSet = s; break; }
  }
  // early flash (owner: "not when lantern starts the animation"): flag lit
  // mid-hold while the lamp is still parked on the OLD pivot (≠ final target)
  const flash = samples.find((s) => s.t >= pickT + 80 && s.t <= pickT + 300 && s.flag && Math.abs(s.y - finalY) > 1.5);
  // visible dot: the exact CSS lit condition (flag=1 + displayed + opacity ≥.9)
  // — the flag gate excludes the OLD item's fade-out frames (its aria-current
  // is already gone but opacity lingers ~120ms into the transition).
  const dotSet = samples.find((s) => s.t >= (absentT || pickT) && s.flag && s.dotDisp && s.dotDisp !== 'none' && s.dotOn !== null && s.dotOn >= .9);
  // "and stays": no flag gap between the re-light and +800ms
  let stays = null;
  if (flagSet) {
    const end = flagSet.t + 800;
    const win = samples.filter((s) => s.t >= flagSet.t && s.t <= end);
    stays = win.length > 0 && win.every((s) => s.flag);
  }
  return {
    relit: !!flagSet,
    movingAtFlag: flagSet ? flagSet.moving : null,
    arrivalMs: arrival ? Math.round(arrival.t - pickT) : null,
    flagMs: flagSet ? Math.round(flagSet.t - pickT) : null,
    fitToGlow: arrival && flagSet ? Math.round(flagSet.t - arrival.t) : null,
    dotMs: dotSet ? Math.round(dotSet.t - pickT) : null,
    fitToDot: arrival && dotSet ? Math.round(dotSet.t - arrival.t) : null,
    earlyFlash: !!flash,
    stays: !!stays,
  };
}

async function dragPick(dir) {
  await page.evaluate(() => { const s = window.__s585; s.buf = []; s.on = true; });
  const lamp = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const pickT = await page.evaluate(() => performance.now());
  await page.mouse.move(lamp.x, lamp.y);
  await page.mouse.down();
  await page.mouse.move(lamp.x, lamp.y + dir * 130, { steps: 14 });
  await page.mouse.up();
  await sleep(2200);
  const samples = await page.evaluate(() => { const s = window.__s585; s.on = false; return s.buf.slice(); });
  return { pickT, samples };
}

async function clickPick(nth) {
  await page.evaluate(() => { const s = window.__s585; s.buf = []; s.on = true; });
  const pickT = await page.evaluate(() => performance.now());
  await page.evaluate((n) => {
    const el = document.querySelectorAll('.nav-item')[n];
    el.focus(); el.click(); // detail 0 — passes the Task-578 hook gate
  }, nth);
  await sleep(2200);
  const samples = await page.evaluate(() => { const s = window.__s585; s.on = false; return s.buf.slice(); });
  return { pickT, samples };
}

// ── pick battery ──
// ① drag pick on the FULL bar (visible-dot path, no shrink — Task 579 V4 law)
const r1 = await dragPick(+1);
out.picks.push({ kind: 'drag-full', ...analyze(r1.samples, r1.pickT) });
// ② keyboard click pick from the full bar → shrink + 340ms hold (early-flash path)
const r2 = await clickPick(2);
out.picks.push({ kind: 'click-full-hold', ...analyze(r2.samples, r2.pickT) });
// ③ drag pick in the mini bar (flag-truth path, dot hidden by the 580 law)
const r3 = await dragPick(-1);
out.picks.push({ kind: 'drag-mini', ...analyze(r3.samples, r3.pickT) });
// ④ click pick in the mini bar (no hold — immediate select)
const r4 = await clickPick(6);
out.picks.push({ kind: 'click-mini', ...analyze(r4.samples, r4.pickT) });

for (const p of out.picks) {
  console.log(`  ${p.kind}: parked@${p.arrivalMs}ms flag@${p.flagMs}ms fit→glow ${p.fitToGlow}ms (flag during anim: ${p.movingAtFlag}) dot@${p.dotMs}ms (fit→dot ${p.fitToDot}ms) earlyFlash=${p.earlyFlash} stays=${p.stays}`);
}

// ── asserts ──
const fg = out.picks.map((p) => p.fitToGlow).filter((v) => v !== null && v !== undefined);
ok('A1 fit→lit within ±250ms of the parked fit on every pick (shipped: +800..+1033ms)', out.picks.every((p) => p.relit) && fg.length === out.picks.length && fg.every((v) => v >= -250 && v <= 250), `fitToGlow ${fg.join(',')}ms`);
const dotP = out.picks.find((p) => p.kind === 'drag-full');
ok('A2 visible dot glows ≤ 250ms after the fit (drag pick on full bar)', dotP && dotP.relit && dotP.fitToDot !== null && dotP.fitToDot <= 250, `fitToDot ${dotP ? dotP.fitToDot : 'n/a'}ms`);
ok('A3 no early flash mid-hold on the full-bar click pick', out.picks[1] && out.picks[1].earlyFlash === false, `earlyFlash ${out.picks[1] ? out.picks[1].earlyFlash : 'n/a'}`);
ok('A4 lit state stays (no gap ≥ 800ms after lighting)', out.picks.every((p) => p.stays === true), out.picks.map((p) => p.stays).join(','));
ok('A5 every pick ended parked (lamp reached the target)', out.picks.every((p) => p.arrivalMs !== null), out.picks.map((p) => p.arrivalMs).join(',') + 'ms');

// end-state floor: hooked, glass on the active icon, loop stopped, no nl-moving
const end = await page.evaluate(() => {
  const nav = document.querySelector('.sidebar-nav');
  const items = [...nav.querySelectorAll('.nav-item')];
  const cur = items.findIndex((it) => it.hasAttribute('aria-current'));
  const lampEl = document.querySelector('.nl-lamp');
  const lamp = lampEl.getBoundingClientRect();
  const ic = items[cur] ? items[cur].querySelector(':scope > svg').getBoundingClientRect() : null;
  const T = (parseFloat(getComputedStyle(lampEl).width) || 28) / 28;
  const glassY = lamp.top + 27.2 * T;
  return { hooked: nav.dataset.nlHooked === '1', moving: nav.classList.contains('nl-moving'), dy: ic ? Math.abs(glassY - (ic.top + ic.height / 2)) : 999 };
});
ok('A6 lantern ends hooked on the active row (glass ≤ 3px, Task 581 law)', end.hooked && end.dy < 3, `hooked ${end.hooked} dy ${end.dy.toFixed(1)}`);
ok('A7 loop stopped at rest (nl-moving dropped — Task 584 law kept)', !end.moving, `moving ${end.moving}`);
ok('A8 zero console/page errors', (out.errors || []).length === 0, (out.errors || []).slice(0, 3).join(' // '));

await page.screenshot({ path: `/tmp/render/t585_${label}.png` });
await browser.close();
const fails = out.checks.filter((c) => !c.good).length;
console.log(`== TASK 585 DOT LATENCY [${label}]: ${out.checks.length - fails}/${out.checks.length} pass ==`);
process.exitCode = fails ? 1 : 0;
