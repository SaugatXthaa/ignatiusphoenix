#!/usr/bin/env node
// Task 579 REPRO v2 — real trusted touch input via CDP (closest to the iPhone).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T579_PORT || '7381';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

const browser = await chromium.launch();
const out = (k, v) => console.log(`\n== ${k} ==\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);

async function phoneSession(vp) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(800);
  await page.tap('.topbar-hamburger');
  await sleep(700);
  return { ctx, page, cdp, errors };
}

const touchDrag = async (cdp, x0, y0, x1, y1, steps = 14, holdMs = 8) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i++) {
    await sleep(holdMs);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] });
  }
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

// ── R1/R2/R3 at iPhone 13 size ──
{
  const { ctx, page, cdp, errors } = await phoneSession({ width: 390, height: 844 });
  out('R1 mini drawer fit (390x844)', await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const side = document.querySelector('.sidebar');
    const cs = getComputedStyle(nav);
    return {
      sidebarW: side.getBoundingClientRect().width,
      overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1,
      touchAction: nav.style.touchAction || cs.touchAction,
      headH: document.querySelector('.sidebar-head').getBoundingClientRect().height,
      footH: document.querySelector('.sidebar-foot').getBoundingClientRect().height,
      rows: [...nav.querySelectorAll('.nav-item')].slice(0, 2).map((r) => r.getBoundingClientRect().height),
      gap: cs.rowGap, padTop: cs.paddingTop, innerH: window.innerHeight,
    };
  }));

  // R2 black box: trusted tap on row 3, sample background right after
  const rows = await page.$$('.sidebar-nav .nav-item');
  const rb = await rows[2].boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }] });
  await sleep(60);
  const bgActive = await page.evaluate(() => {
    const r = document.querySelectorAll('.sidebar-nav .nav-item')[2];
    return { active: getComputedStyle(r).backgroundColor, scale: getComputedStyle(r).scale };
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(80);
  const bgAfter = await page.evaluate(() => {
    const r = document.querySelectorAll('.sidebar-nav .nav-item')[2];
    return { bg: getComputedStyle(r).backgroundColor, hover: r.matches(':hover'), matchesActive: r.matches(':active') };
  });
  await sleep(600);
  const bgLate = await page.evaluate(() => {
    const r = document.querySelectorAll('.sidebar-nav .nav-item')[2];
    return { bg: getComputedStyle(r).backgroundColor, hover: r.matches(':hover') };
  });
  out('R2 black box (row3)', { during: bgActive, after80ms: bgAfter, late: bgLate, surface2: await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--surface-2')) });

  // R3 trusted touch drag from the lamp
  await sleep(500);
  const lamp = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.y };
  });
  const before = await page.evaluate(() => ({
    tfY: document.querySelector('.nl-lamp').style.transform,
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  await touchDrag(cdp, lamp.x, lamp.y, lamp.x, lamp.y + 90, 14);
  await sleep(1000);
  out('R3 trusted touch drag of lamp (390x844)', {
    before,
    after: await page.evaluate(() => ({
      tf: document.querySelector('.nl-lamp').style.transform,
      scroll: document.querySelector('.sidebar-nav').scrollTop,
      active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
      hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
      collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    })),
  });
  await ctx.close();
}

// ── R1b at iPhone SE size ──
{
  const { ctx, page } = await phoneSession({ width: 375, height: 667 });
  out('R1b mini drawer fit (375x667 SE)', await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return {
      overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1,
      touchAction: nav.style.touchAction || getComputedStyle(nav).touchAction,
      footH: document.querySelector('.sidebar-foot').getBoundingClientRect().height,
      innerH: window.innerHeight,
    };
  }));
  await ctx.close();
}

// ── R4/R5 desktop ──
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(500); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(900);

  // R4 drag pick from full bar
  const dlamp = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(dlamp.x, dlamp.y);
  await page.mouse.down();
  await page.mouse.move(dlamp.x, dlamp.y + 130, { steps: 14 });
  await page.mouse.up();
  await sleep(250);
  out('R4 drag pick on FULL bar → shrink?', await page.evaluate(() => {
    const app = document.querySelector('.app-layout');
    return { collapsedMid: app.classList.contains('is-collapsed'), fx: [...app.classList].filter((c) => c.startsWith('is-')) };
  }));
  await sleep(1400);

  // R5 nav scroll → state change?
  await page.evaluate(() => { const n = document.querySelector('.sidebar-nav'); n.scrollTop = 80; n.dispatchEvent(new Event('scroll')); });
  await sleep(400);
  out('R5 after nav scroll (bar in mini after R4)', await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    scrollTop: document.querySelector('.sidebar-nav').scrollTop,
    hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
  })));

  // R4c: a CLICK pick on full bar (law that must STAY) — reopen full first
  await page.click('.collapse-btn'); await sleep(800);
  const rows = await page.$$('.sidebar-nav .nav-item');
  const rb = await rows[5].boundingBox();
  await page.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await sleep(250);
  out('R4c CLICK pick on FULL bar → shrink (must stay true)', await page.evaluate(() => ({
    collapsedMid: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    fx: [...document.querySelector('.app-layout').classList].filter((c) => c.startsWith('is-')),
  })));
  await ctx.close();
}

console.log('\ndone');
await browser.close();
server.kill();
process.exit(0);
