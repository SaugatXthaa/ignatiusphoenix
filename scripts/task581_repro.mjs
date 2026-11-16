#!/usr/bin/env node
// Task 581 REPRO — confirm the giant-lantern glitch (owner video 2026-11-16 17:12)
// before touching anything (don't-guess law).
// Hypothesis under test: the dip spring (k=600, d=15 when dip.t>=0) diverges at
// dt=.032 (30fps / iOS Low Power Mode): |lambda| = sqrt(1 - d*dt + k*dt^2) > 1
// for dt > .025 → oscillation grows ~6.3x per second → lamp flies off-screen and
// iOS renders the filtered layer giant+blurry. CPU throttling forces dropped frames.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T581_PORT || '7391';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {}); server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

const browser = await chromium.launch();
const out = (k, v) => console.log(`\n== ${k} ==\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);
const touchDrag = async (cdp, x0, y0, x1, y1, steps = 14, holdMs = 8) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i++) { await sleep(holdMs); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] }); }
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

async function phoneSession(vp, throttle) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (throttle) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(800);
  await page.tap('.topbar-hamburger');
  await sleep(900);
  return { ctx, page, cdp, errors };
}

const geom = () => {
  const nav = document.querySelector('.sidebar-nav');
  const nb = nav.getBoundingClientRect();
  const lamp = nav.querySelector('.nl-lamp');
  const hook0 = nav.querySelector('.nl-hook');
  const rail = nav.querySelector('.nl-rail');
  const lr = lamp.getBoundingClientRect();
  const hr = hook0.getBoundingClientRect();
  const rr = rail.getBoundingClientRect();
  const items = [...nav.querySelectorAll('.nav-item')];
  const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
  const t = lamp.style.transform || '';
  const m = t.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.]+)deg\)\s*scale\(([\d.]+)\)/);
  const icons = items.map((it) => { const r = it.querySelector(':scope > svg').getBoundingClientRect(); return r.top - nb.top + r.height / 2; });
  const navScroll = { sh: nav.scrollHeight, ch: nav.clientHeight, st: nav.scrollTop };
  return {
    transform: t, parsed: m && { x: +m[1], y: +m[2], rot: +m[3], scale: +m[4] },
    lampW: lr.width, lampH: lr.height,
    hookW: hr.width, hookH: hr.height, hookLeft: hr.left - nb.left, hookTop: hr.top - nb.top,
    railTop: rr.top - nb.top, railBottomFromNavBottom: nb.bottom - rr.bottom, railH: rr.height,
    curIdx: cur, curIconY: icons[cur], icons,
    navScroll, label: !!nav.querySelector('.nav-label'),
    contentBottom: items[items.length - 1].getBoundingClientRect().bottom - nb.top,
    hooked: nav.dataset.nlHooked || '0',
  };
};

// ── P1: baseline geometry + hook/ring relationship at the extended drawer ──
{
  const { ctx, page, errors } = await phoneSession({ width: 390, height: 844 });
  out('P1 extended drawer geometry (390x844, no throttle)', await page.evaluate(geom));
  out('P1 hook/ring demo-relationship check', await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const nb = nav.getBoundingClientRect();
    const lamp = nav.querySelector('.nl-lamp');
    const hook0 = nav.querySelector('.nl-hook');
    const lr = lamp.getBoundingClientRect(); const hr = hook0.getBoundingClientRect();
    const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
    const origin = lamp.style.transformOrigin.match(/([-\d.]+)px\s+([-\d.]+)px/);
    const T = lr.width / 28; const hs = hr.width / 20;
    const ringX = +m[1] + +origin[1] + nb.left;   // ring center abs x = translate + originX
    const ringY = +m[2] + +origin[2] + nb.top;
    const tipX = hr.left + 17.2 * hs; const tipY = hr.top + 7.5 * hs;
    return { T, hookScale: hs, tipMinusRingX: tipX - ringX, tipMinusRingY: tipY - ringY,
      demoLawX: 3.1 * hs, demoLawY: 2.43 * hs, tipInRingR: Math.hypot(tipX - ringX, tipY - ringY), ringR: 2.6 * T };
  }));
  await ctx.close();
}

// ── P2: the video flow under CPU throttle 6x — drag the lamp, release, watch 5s ──
{
  const { ctx, page, cdp, errors } = await phoneSession({ width: 390, height: 844 }, 6);
  const start = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const nb = nav.getBoundingClientRect();
    const lamp = nav.querySelector('.nl-lamp').getBoundingClientRect();
    const items = [...nav.querySelectorAll('.nav-item')];
    const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
    const ir = items[cur].querySelector(':scope > svg').getBoundingClientRect();
    return { lampX: lamp.left + lamp.width / 2, lampY: lamp.top + lamp.height * 0.4, targetY: items[Math.min(cur + 3, items.length - 1)].querySelector(':scope > svg').getBoundingClientRect().top + 20, cur };
  });
  out('P2 drag start', start);
  await touchDrag(cdp, start.lampX, start.lampY, start.lampX, start.targetY, 16, 30);
  // sample 5s: scale / translate / hooked / fps
  const frames = await page.evaluate(() => new Promise((res) => {
    const nav = document.querySelector('.sidebar-nav');
    const lamp = nav.querySelector('.nl-lamp');
    const nb0 = nav.getBoundingClientRect();
    const samples = []; let n = 0; let last = performance.now(); let dtMax = 0;
    function tick(now) {
      const dt = now - last; last = now; if (n > 2 && dt > dtMax) dtMax = dt;
      const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.]+)deg\)\s*scale\(([\d.e+-]+)\)/);
      if (m && n % 6 === 0) samples.push({ t: Math.round(now), y: Math.round(+m[2]), s: +m[4], hooked: nav.dataset.nlHooked || '0' });
      if (now < performance.now() + 1 && n++ < 300) requestAnimationFrame(tick); else res({ samples, dtMax: Math.round(dtMax), lr: lamp.getBoundingClientRect().width });
    }
    requestAnimationFrame(tick);
    setTimeout(() => res({ samples, dtMax: Math.round(dtMax), lr: lamp.getBoundingClientRect().width, timeout: true }), 5200);
  }));
  out('P2 post-drag 5s trace (throttled, every 6th frame)', { dtMaxMs: frames.dtMax, lampW: frames.lr, maxScale: Math.max(...frames.samples.map(s => s.s)), maxY: Math.max(...frames.samples.map(s => Math.abs(s.y))), first20: frames.samples.slice(0, 20), last6: frames.samples.slice(-6) });
  out('P2 end state', { ...await page.evaluate(geom), errors });
  await ctx.close();
}

// ── P3: mini bar after a click pick — overflow law + rail extent ──
{
  const { ctx, page } = await phoneSession({ width: 390, height: 844 });
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][2].click(); });
  await sleep(1300);
  const mini = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const side = document.querySelector('.sidebar');
    const rail = nav.querySelector('.nl-rail');
    const items = [...nav.querySelectorAll('.nav-item')];
    const nb = nav.getBoundingClientRect(); const rr = rail.getBoundingClientRect();
    const sb = side.getBoundingClientRect();
    const icons = items.map((it) => it.querySelector(':scope > svg').getBoundingClientRect().width);
    return {
      isCollapsed: document.querySelector('.app-layout').className.includes('is-collapsed'),
      overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1,
      touchAction: nav.style.touchAction || getComputedStyle(nav).touchAction,
      sidebarW: sb.width, sidebarH: sb.height,
      railH: rr.height, railBottomVsSidebar: sb.bottom - rr.bottom,
      contentBottomVsSidebar: sb.bottom - items[items.length - 1].getBoundingClientRect().bottom,
      iconsW: [...new Set(icons)], rows: items.map((i) => Math.round(i.getBoundingClientRect().height)),
      footShown: getComputedStyle(document.querySelector('.sidebar-foot')).display !== 'none',
      labelShown: !!nav.querySelector('.nav-label') && getComputedStyle(nav.querySelector('.nav-label')).display !== 'none',
      navTopGap: nav.getBoundingClientRect().top - document.querySelector('.sidebar-head').getBoundingClientRect().bottom,
    };
  });
  out('P3 mini bar (click pick) — fit + rail + icon laws', mini);
  // SE size
  await page.setViewportSize({ width: 375, height: 667 });
  await sleep(600);
  out('P3b mini bar SE 375x667', await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1 };
  }));
  await ctx.close();
}

// ── P4: the LIVE demo baseline at the same viewport (mini auto-collapsed) ──
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto('https://codeboss.app/demos/lantern/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(1200);
  const demo = await page.evaluate(() => {
    const nav = document.querySelector('.lantern');
    const nb = nav.getBoundingClientRect();
    const lamp = nav.querySelector('.lantern-lamp');
    const hook0 = nav.querySelector('.lantern-hook');
    const lr = lamp.getBoundingClientRect(); const hr = hook0.getBoundingClientRect();
    const railLike = getComputedStyle(nav.querySelector('.lantern-list'), '::before');
    const list = nav.querySelector('.lantern-list').getBoundingClientRect();
    const items = [...nav.querySelectorAll('.lantern-link')];
    const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
    const origin = lamp.style.transformOrigin.match(/([-\d.]+)px\s+([-\d.]+)px/);
    const T = lr.width / 28; const hs = hr.width / 20;
    return {
      T, hookScale: hs, lampW: lr.width, listTop: list.top - nb.top, listBottomFromNavBottom: nb.bottom - list.bottom,
      hookTopVsRow0: hr.top - nb.top, rail: { w: railLike.width, top: railLike.top },
      tipX: hr.left + 17.2 * hs - nb.left, tipY: hr.top + 7.5 * hs - nb.top,
      ringX: m ? +m[1] + +origin[1] : null, ringY: m ? +m[2] + +origin[2] : null,
      rows: items.map((i) => Math.round(i.getBoundingClientRect().height)), n: items.length,
      navH: nb.height, listH: list.height, overflow: nav.scrollHeight - nav.clientHeight,
    };
  });
  out('P4 demo baseline at 390px (collapsed mini)', demo);
  await ctx.close();
}

await browser.close();
server.kill();
process.exit(0);
