#!/usr/bin/env node
// Task 581 P5 — measure the EXTENDED drawer (what the owner's IMG_5674 shows):
// top gap anatomy (head / nav-label / pads), hook vs ring vs glass, rail extent,
// then re-run the glitch drag ON the extended bar under CPU throttle.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T581_PORT || '7392';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {}); server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

const browser = await chromium.launch();
const out = (k, v) => console.log(`\n== ${k} ==\n${JSON.stringify(v, null, 1)}`);
const touchDrag = async (cdp, x0, y0, x1, y1, steps = 14, holdMs = 8) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i++) { await sleep(holdMs); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] }); }
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

async function session(vp, throttle) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (throttle) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(800);
  await page.tap('.topbar-hamburger');   // drawer opens at mini
  await sleep(900);
  await page.tap('.collapse-btn');       // extend to full
  await sleep(1000);
  return { ctx, page, cdp, errors };
}

const extendedGeom = () => {
  const nav = document.querySelector('.sidebar-nav');
  const nb = nav.getBoundingClientRect();
  const head = document.querySelector('.sidebar-head').getBoundingClientRect();
  const side = document.querySelector('.sidebar').getBoundingClientRect();
  const label = nav.querySelector('.nav-label');
  const lab = label ? label.getBoundingClientRect() : null;
  const lamp = nav.querySelector('.nl-lamp');
  const lr = lamp.getBoundingClientRect();
  const hook0 = nav.querySelector('.nl-hook');
  const hr = hook0.getBoundingClientRect();
  const rail = nav.querySelector('.nl-rail');
  const rr = rail.getBoundingClientRect();
  const items = [...nav.querySelectorAll('.nav-item')];
  const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
  const ic = items[cur].querySelector(':scope > svg').getBoundingClientRect();
  const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
  const origin = lamp.style.transformOrigin.match(/([-\d.]+)px\s+([-\d.]+)px/);
  const T = lr.width / 28; const hs = hr.width / 20;
  const cs = getComputedStyle(nav);
  return {
    lampW: lr.width, T, hookW: hr.width,
    headH: head.height, navTop: nb.top - head.bottom,
    labelH: lab ? lab.height : null, labelBottomGap: lab ? items[0].getBoundingClientRect().top - lab.bottom : null,
    navPadTop: cs.paddingTop, navPadBottom: cs.paddingBottom,
    icon0Y: items[0].querySelector(':scope > svg').getBoundingClientRect().top - nb.top + 9,
    hook0Top: hr.top - nb.top, hook0TipY: hr.top - nb.top + 7.5 * hs,
    railTop: rr.top - nb.top, railBottom: rr.bottom - nb.top,
    contentTop: items[0].getBoundingClientRect().top - nb.top,
    contentBottom: items[items.length - 1].getBoundingClientRect().bottom - nb.top,
    navH: nb.height, overflow: nav.scrollHeight - nav.clientHeight,
    ringY: m ? +m[2] + +origin[2] : null,
    glassY: m ? +m[2] + +origin[2] + 22.2 * T : null,
    curIconY: ic.top - nb.top + ic.height / 2,
    glassMinusIcon: m ? (+m[2] + +origin[2] + 22.2 * T) - (ic.top - nb.top + ic.height / 2) : null,
    curIdx: cur, hooked: nav.dataset.nlHooked || '0',
    tipMinusRingX: (hr.left + 17.2 * hs - nb.left) - (+m[1] + +origin[1]),
    tipMinusRingY: (hr.top + 7.5 * hs - nb.top) - (+m[2] + +origin[2]),
  };
};

// ── E1: extended geometry, no throttle ──
{
  const { ctx, page } = await session({ width: 390, height: 844 });
  out('E1 extended drawer geometry (390x844)', await page.evaluate(extendedGeom));
  await ctx.close();
}

// ── E2: extended drag under throttle 6x (the video flow) ──
{
  const { ctx, page, cdp, errors } = await session({ width: 390, height: 844 }, 6);
  const st = await page.evaluate(() => {
    const lamp = document.querySelector('.nl-lamp').getBoundingClientRect();
    const items = [...document.querySelectorAll('.nav-item')];
    const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
    return { x: lamp.left + lamp.width / 2, y: lamp.top + lamp.height * 0.4, toY: items[Math.min(cur + 2, items.length - 1)].querySelector(':scope > svg').getBoundingClientRect().top + 10, cur };
  });
  out('E2 drag start (extended)', st);
  await touchDrag(cdp, st.x, st.y, st.x, st.toY, 16, 30);
  const trace = await page.evaluate(() => new Promise((res) => {
    const nav = document.querySelector('.sidebar-nav');
    const lamp = nav.querySelector('.nl-lamp');
    const samples = []; let n = 0; let last = performance.now(); let dtMax = 0; let t0 = performance.now();
    function tick(now) {
      const dt = now - last; last = now; if (n > 2) dtMax = Math.max(dtMax, dt);
      const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.e+-]+)deg\)\s*scale\(([\d.e+-]+)\)/);
      if (m && n % 5 === 0) samples.push({ t: Math.round(now - t0), y: Math.round(+m[2]), s: +(+m[4]).toFixed(4), rot: +(+m[3]).toFixed(2), hooked: nav.dataset.nlHooked || '0' });
      if (n++ < 600 && now - t0 < 6000) requestAnimationFrame(tick); else res({ samples: samples.slice(0, 40), tail: samples.slice(-8), dtMax: Math.round(dtMax), n });
    }
    requestAnimationFrame(tick);
    setTimeout(() => res({ samples: samples.slice(0, 40), tail: samples.slice(-8), dtMax: Math.round(dtMax), timeout: true }), 6200);
  }));
  out('E2 6s trace (throttled, extended)', trace);
  out('E2 end state + errors', { ...await page.evaluate(extendedGeom), errors });
  await ctx.close();
}

// ── E3: extended CLICK pick (shrink law) under throttle — the other video path ──
{
  const { ctx, page, errors } = await session({ width: 390, height: 844 }, 6);
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][5].click(); });
  await sleep(1500);
  const g = await page.evaluate(extendedGeom);
  out('E3 after click pick Playback (throttled)', { curIdx: g.curIdx, glassMinusIcon: g.glassMinusIcon, hooked: g.hooked, lampW: g.lampW, overflow: g.overflow });
  await sleep(2000);
  const g2 = await page.evaluate(extendedGeom);
  out('E3 +2s', { curIdx: g2.curIdx, glassMinusIcon: g2.glassMinusIcon, hooked: g2.hooked, lampW: g2.lampW, navH: g2.navH, labelH: g2.labelH, errors });
  await ctx.close();
}

await browser.close();
server.kill();
process.exit(0);
