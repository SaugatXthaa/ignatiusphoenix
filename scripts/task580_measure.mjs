#!/usr/bin/env node
// Task 580 MEASURE — the owner's five orders on the lantern slide bar, measured
// on the CURRENT build before touching anything:
//   (1) "fix this glitch issue" — reproduce the black box on tap + hook alignment
//   (2) mini bar sections' logos must fit without vertical scrolling
//   (3) "other option" only in the full extended bar
//   (4) full extended bar logos/settings smaller like the PREVIOUS slider bars
// R-runs measure both phone sizes + desktop, mini AND extended, plus real CDP
// touch taps for the box check.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T580_PORT || '7382';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

const browser = await chromium.launch();
const out = (k, v) => console.log(`\n== ${k} ==\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`);

async function session(vp) {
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
  return { ctx, page, cdp, errors };
}

const geo = () => {
  const nav = document.querySelector('.sidebar-nav');
  const side = document.querySelector('.sidebar');
  const rows = [...nav.querySelectorAll('.nav-item')];
  const row0 = rows[0]?.getBoundingClientRect();
  const ic0 = rows[0]?.querySelector(':scope > svg')?.getBoundingClientRect();
  const lbl = rows[0]?.querySelector(':scope > span');
  const foot = document.querySelector('.sidebar-foot');
  const head = document.querySelector('.sidebar-head');
  const lamp = nav.querySelector('.nl-lamp');
  const hooks = [...nav.querySelectorAll('.nl-hook')];
  const nb = nav.getBoundingClientRect();
  const cs = getComputedStyle(rows[0]);
  return {
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    sidebarW: Math.round(side.getBoundingClientRect().width),
    sidebarScroll: side.scrollHeight - side.clientHeight,
    navOverflow: nav.scrollHeight - nav.clientHeight,
    rowCount: rows.length,
    rowH: row0 ? Math.round(row0.height) : null,
    iconW: ic0 ? Math.round(ic0.width) : null,
    font: cs.fontSize + '/' + cs.fontWeight,
    gap: getComputedStyle(nav).gap,
    label: lbl ? lbl.textContent : null,
    headH: Math.round(head.getBoundingClientRect().height),
    footH: foot ? Math.round(foot.getBoundingClientRect().height) : 0,
    footDisplay: foot ? getComputedStyle(foot).display : 'none',
    lampW: lamp ? Math.round(lamp.getBoundingClientRect().width) : null,
    hookCount: hooks.length,
    scrollTop: Math.round(nav.scrollTop),
  };
};

const hookAlign = () => {
  const nav = document.querySelector('.sidebar-nav');
  const rows = [...nav.querySelectorAll('.nav-item')];
  const hooks = [...nav.querySelectorAll('.nl-hook')];
  const nb = nav.getBoundingClientRect();
  return rows.map((r, i) => {
    const ic = r.querySelector(':scope > svg').getBoundingClientRect();
    const h = hooks[i]?.getBoundingClientRect();
    const tipY = h ? h.top + (7.5 / 60) * h.height : null;
    return {
      i, label: r.querySelector(':scope > span')?.textContent,
      iconY: Math.round(ic.top - nb.top + ic.height / 2),
      tipY: tipY == null ? null : Math.round(tipY - nb.top),
      dypx: tipY == null ? null : Math.round((ic.top - nb.top + ic.height / 2) - (tipY - nb.top)),
    };
  });
};

// ── R1: phone 390x844 — mini then extended ──
{
  const { ctx, page, cdp, errors } = await session({ width: 390, height: 844 });
  await page.tap('.topbar-hamburger'); await sleep(800);
  out('R1a mini @390x844', await page.evaluate(geo));
  out('R1a hook align mini', await page.evaluate(hookAlign));
  await page.screenshot({ path: '/tmp/t580-mini-390.png' });
  // extend via the head three-dot
  await page.tap('.sidebar-head .collapse-btn').catch(() => {});
  await sleep(900);
  out('R1b extended @390x844', await page.evaluate(geo));
  out('R1b hook align extended', await page.evaluate(hookAlign));
  // scroll the extended drawer to the bottom and re-check alignment
  await page.evaluate(() => { const n = document.querySelector('.sidebar-nav'); n.scrollTop = n.scrollHeight; });
  await sleep(500);
  out('R1c extended scrolled hook align', await page.evaluate(hookAlign));
  out('R1c scrollTop after scroll', await page.evaluate(() => document.querySelector('.sidebar-nav').scrollTop));
  await page.screenshot({ path: '/tmp/t580-ext-390.png' });
  // tap the Sources row (touch) then check painted background AFTER release
  const row = await page.$$('.nav-item');
  const box = await row[1].boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await sleep(120);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
  out('R1d after tap row1 (Sources)', await page.evaluate(() => {
    const r = document.querySelectorAll('.nav-item')[1];
    const cs = getComputedStyle(r);
    return { bg: cs.backgroundColor, scale: cs.scale, active: r.classList.contains('is-active'), aria: r.getAttribute('aria-current'),
      hoverMatches: r.matches(':hover'), activeMatches: r.matches(':active') };
  }));
  await page.screenshot({ path: '/tmp/t580-tap-390.png' });
  out('R1 errors', errors);
  await ctx.close();
}

// ── R2: iPhone SE 375x667 — mini then extended ──
{
  const { ctx, page, errors } = await session({ width: 375, height: 667 });
  await page.tap('.topbar-hamburger'); await sleep(800);
  out('R2a mini @375x667', await page.evaluate(geo));
  await page.tap('.sidebar-head .collapse-btn').catch(() => {});
  await sleep(900);
  out('R2b extended @375x667', await page.evaluate(geo));
  out('R2 errors', errors);
  await ctx.close();
}

// ── R3: desktop 1280x800 — extended (desktop boots full) ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(900);
  out('R3 desktop extended @1280x800', await page.evaluate(geo));
  out('R3 nav overflow', await page.evaluate(() => { const n = document.querySelector('.sidebar-nav'); return { over: n.scrollHeight - n.clientHeight, sh: n.scrollHeight, ch: n.clientHeight }; }));
  out('R3 errors', errors);
  await ctx.close();
}

await browser.close();
server.kill();
process.exit(0);
