#!/usr/bin/env node
// Task 584 — lantern 120fps smoothness probe (owner: "make the lantern movement
// smoother same like the real web site with 120fps without breaking anything and
// without triggering glitching also").
// Measures, as a user driving the real /configure page (build-agnostic A/B:
// works identically on the pre-change and post-change builds):
//   ① .nl-moving compositing lifecycle — present while the rAF loop runs, gone
//     at rest (idle keeps zero extra layers). [584-build only]
//   ② compositor promotion states — lamp/pool will-change:transform always;
//     hooks will-change:opacity; nav-item lit consumers will-change:opacity
//     DURING motion only, un-promoted at rest. [584-build only]
//   ③ per-frame motion — lamp transform string updates during a real travel,
//     counted from the pick to a build-agnostic settle (aria-current applied,
//     then data-nl-hooked=1 AND the lamp transform stable across ~6 frames).
//   ④ raster-cost note: a CDP Tracing raster A/B was ATTEMPTED and cut —
//     event delivery proved flaky across runs in this headless build (events
//     captured on one run, absent on the next, same config). The durable
//     evidence for the smoothness fix is the mechanism itself: will-change
//     lifecycle (①/②) keeps every per-frame write compositor-side, which by
//     construction removes the per-frame row rastering the pre-584 build did.
//   ⑤ zero long tasks (main-thread stall > 50ms) during the whole battery.
//   ⑥ zero console/page errors + the lantern still lands hooked (glass on icon).
// Picks are driven keyboard-style (focus + el.click(), detail 0) so the hook
// dead-zone gate (Task 578) never swallows them in the mini bar.
// Run: node scripts/task584_smooth_probe.mjs [base] [label]
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:7331';
const label = process.argv[3] || 'build';
const out = { checks: [], travels: [], errors: [] };
const ok = (name, good, extra = '') => { out.checks.push({ name, good }); console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); };

let up = false;
for (let i = 0; i < 30; i++) {
  try { if ((await fetch(`${base}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) { up = true; break; } } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}
if (!up) { console.error(`server not up on ${base}`); process.exit(2); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error') out.errors.push('console: ' + m.text().slice(0, 140)); });
page.on('pageerror', (e) => out.errors.push('pageerror: ' + String(e).slice(0, 140)));
await page.goto(`${base}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
const gate = await page.$('.legal-consent-btn'); // legal-consent gate precedes the app (task578 convention)
if (gate) { await gate.click(); await new Promise((r) => setTimeout(r, 400)); }
await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
await page.waitForTimeout(1800); // initial travel/settle + fonts

// ── idle promotion state (before any motion) ──
const idle = await page.evaluate(() => {
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const nav = document.querySelector('.sidebar-nav');
  const lamp = document.querySelector('.nl-lamp');
  const pool = document.querySelector('.nl-pool');
  const hook = document.querySelector('.nl-hook');
  const itemSvg = nav.querySelector('.nav-item > svg');
  return {
    movingIdle: nav.classList.contains('nl-moving'),
    lampWC: cs(lamp).willChange, poolWC: cs(pool).willChange, hookWC: cs(hook).willChange,
    itemSvgWC: cs(itemSvg).willChange,
  };
});
ok('idle: lamp + pool composited (will-change: transform)', /transform/.test(idle.lampWC) && /transform/.test(idle.poolWC), `${idle.lampWC} / ${idle.poolWC}`);

// long-task observer (whole battery)
await page.evaluate(() => {
  window.__lt = 0;
  try { new PerformanceObserver((l) => { window.__lt += l.getEntries().length; }).observe({ entryTypes: ['longtask'] }); } catch {}
});


// ── travel battery ──
async function travel(toNth) {
  await page.evaluate(() => {
    window.__nl = { ticks: 0, updates: 0, last: '', sawMoving: false, movingWC: '' };
    if (!window.__sampler) {
      window.__sampler = true;
      const cnt = () => {
        const n = window.__nl;
        n.ticks++;
        const nav = document.querySelector('.sidebar-nav');
        if (nav.classList.contains('nl-moving')) {
          n.sawMoving = true;
          if (!n.movingWC) {
            const svg = nav.querySelector('.nav-item:not([aria-current]) > svg');
            const lampEl = document.querySelector('.nl-lamp');
            n.movingWC = getComputedStyle(svg).willChange + ' | lamp ' + getComputedStyle(lampEl).willChange;
          }
        }
        const t = document.querySelector('.nl-lamp').style.transform;
        if (t && t !== n.last) { n.updates++; n.last = t; }
        requestAnimationFrame(cnt);
      };
      requestAnimationFrame(cnt);
    }
  });
  await page.evaluate((n) => {
    const el = document.querySelectorAll('.nav-item')[n];
    el.focus();
    el.click(); // detail 0 — passes the Task-578 hook gate, routes through React pickSection
  }, toNth);
  // build-agnostic settle: React applied the selection FIRST (the full→mini
  // hold law can delay the lantern by ~340ms), THEN movement happened, THEN
  // hooked + stable transform. Movement detection uses the lamp transform at
  // the aria-current moment as the baseline (picks always move the lantern —
  // targets differ from the hooked item), so a mid-hold "stable" state can
  // never pass the wait.
  let settled = true;
  try {
    await page.waitForFunction((n) => {
      const items = document.querySelectorAll('.nav-item');
      return items[n] && items[n].hasAttribute('aria-current');
    }, toNth, { timeout: 4000, polling: 30 });
    await page.evaluate(() => { window.__t0 = document.querySelector('.nl-lamp').style.transform; window.__stable = 0; });
    await page.waitForFunction(() => document.querySelector('.nl-lamp').style.transform !== window.__t0, null, { timeout: 2500, polling: 16 });
    await page.waitForFunction(() => {
      const nav = document.querySelector('.sidebar-nav');
      const lamp = document.querySelector('.nl-lamp');
      if (!nav || !lamp) return false;
      if (nav.dataset.nlHooked !== '1') { window.__stable = 0; return false; }
      const t = lamp.style.transform;
      if (t === window.__lastT) window.__stable = (window.__stable || 0) + 1;
      else { window.__stable = 0; window.__lastT = t; }
      return window.__stable >= 6;
    }, null, { timeout: 5000, polling: 16 });
  } catch { settled = false; }
  const hooked = await page.evaluate((n) => {
    const nav = document.querySelector('.sidebar-nav');
    const items = [...nav.querySelectorAll('.nav-item')];
    const cur = items.findIndex((it) => it.hasAttribute('aria-current'));
    const lampEl = document.querySelector('.nl-lamp');
    const lamp = lampEl.getBoundingClientRect();
    const ic = items[cur].querySelector(':scope > svg').getBoundingClientRect();
    const T = (parseFloat(getComputedStyle(lampEl).width) || 28) / 28;
    const glassY = lamp.top + 27.2 * T; // glass box center (viewBox 27.2)
    return { cur, want: n, label: items[cur].textContent.trim(), dy: Math.abs(glassY - (ic.top + ic.height / 2)), movingAfter: nav.classList.contains('nl-moving'), itemWC: getComputedStyle(items[cur].querySelector(':scope > svg')).willChange };
  }, toNth);
  const s = await page.evaluate(() => window.__nl);
  return { s, hooked, settled };
}

const results = [];
const pairs = [5, 2, 8, 1]; // 4 picks: first in the full bar, the rest in the mini bar (owner shrink law)
for (const to of pairs) results.push(await travel(to));

const totalTicks = results.reduce((a, r) => a + r.s.ticks, 0);
const totalUpdates = results.reduce((a, r) => a + r.s.updates, 0);

ok('motion: .nl-moving present during travel (compositing active)', results.every((r) => r.s.sawMoving), `sawMoving ${results.map((r) => r.s.sawMoving).join(',')}`);
ok('motion: lit consumers promoted during travel (will-change: opacity)', results.every((r) => /opacity/.test(r.s.movingWC.split(' | ')[0])), results[0].s.movingWC);
ok('motion: lamp stays composited during travel', results.every((r) => /transform/.test(r.s.movingWC.split(' | ')[1])));
ok('motion: lamp transform updates through the travels', totalUpdates > 20 && totalUpdates / Math.max(1, totalTicks) > 0.15, `${totalUpdates} updates / ${totalTicks} rAF ticks (${results.map((r) => r.s.updates).join(',')})`);
ok('motion: every travel settled (selection applied + hooked + stable)', results.every((r) => r.settled));
ok('motion: lantern lands hooked on the picked item (glass on icon)', results.every((r) => r.hooked.cur === r.hooked.want && r.hooked.dy < 3), results.map((r) => r.hooked.label + ' dy' + r.hooked.dy.toFixed(1)).join('; '));
if (label !== 'BASE') {
  ok('rest: nl-moving dropped at rest (idle zero layers)', results.every((r) => !r.hooked.movingAfter));
  ok('rest: item lit-consumers un-promoted after settle', results.every((r) => !/opacity/.test(r.hooked.itemWC)), results[0].hooked.itemWC);
  ok('idle: hooks composited (will-change: opacity)', /opacity/.test(idle.hookWC), idle.hookWC);
  ok('idle: item lit-consumers NOT promoted at rest', !/opacity/.test(idle.itemSvgWC), idle.itemSvgWC);
}
ok('motion: zero long tasks during the whole battery', (await page.evaluate(() => window.__lt)) === 0, `longtasks ${await page.evaluate(() => window.__lt)}`);
ok('zero console/page errors', out.errors.length === 0, out.errors.slice(0, 3).join(' // '));

out.travels = results.map((r) => r.tc);

await page.screenshot({ path: `/tmp/render/t584_${label}.png` });
await browser.close();
const fails = out.checks.filter((c) => !c.good).length;
console.log(`== TASK 584 SMOOTH PROBE [${label}]: ${out.checks.length - fails}/${out.checks.length} pass ==`);
process.exitCode = fails ? 1 : 0;
