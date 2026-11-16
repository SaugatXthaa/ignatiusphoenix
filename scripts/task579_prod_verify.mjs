#!/usr/bin/env node
// Task 579 PRODUCTION verify — the five owner orders against the DEPLOYED
// build, driven as a real phone user (trusted CDP touch, two phone sizes).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch();
const touchDrag = async (cdp, x0, y0, x1, y1, steps = 14) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i++) {
    await sleep(10);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] });
  }
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
const errors = [];

const phone = async (w, h) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => errors.push(`${w}x${h}: ` + String(e)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(800); }
  await page.waitForSelector('.sidebar-nav', { timeout: 60000, state: 'attached' });
  await sleep(1200);
  await page.tap('.topbar-hamburger');
  await sleep(900);
  return { ctx, page, cdp };
};

// ── 390x844 ──
{
  const { ctx, page, cdp } = await phone(390, 844);
  const ver = await (await fetch(`${BASE}/health`)).json().then((j) => j.version).catch(() => 'n/a');
  const mini = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const lamp = nav.querySelector('.nl-lamp');
    const row = nav.querySelector('.nav-item');
    return {
      lampW: lamp.getBoundingClientRect().width,
      rowH: row.getBoundingClientRect().height,
      overflow: nav.scrollHeight - nav.clientHeight,
      barW: document.querySelector('.sidebar').getBoundingClientRect().width,
    };
  });
  ok('PROD version 1.9.376', ver === '1.9.376', String(ver));
  ok('PROD mini compact like before: lamp 28', Math.abs(mini.lampW - 28) < 0.7, `measured ${mini.lampW}`);
  ok('PROD mini compact like before: row 42', Math.abs(mini.rowH - 42) < 1.5, `measured ${mini.rowH}`);
  ok('PROD mini bar 76 fits with zero overflow', Math.abs(mini.barW - 76) < 3 && mini.overflow <= 0, `bar ${mini.barW} overflow ${mini.overflow}`);
  await page.screenshot({ path: '/tmp/render/t579_prod_mini.png' });

  // hover-guard on touch
  const guard = await page.evaluate(() => {
    const found = [];
    for (const sheet of document.styleSheets) {
      let list; try { list = sheet.cssRules; } catch { continue; }
      const walk = (rs) => { for (const r of rs) { if (r.media) walk(r.cssRules); else if (r.selectorText && r.selectorText.includes('.nav-item:hover') && r.style.background === 'transparent') found.push(r.parentRule?.media?.mediaText || ''); } };
      walk(list);
    }
    return found.some((m) => (m || '').includes('hover: none')) && matchMedia('(hover: none)').matches;
  });
  ok('PROD touch hover-guard active (no black box)', guard);

  // extend to full → trusted touch drag of the lamp (the previously-dead case)
  const head = await page.$('.sidebar .collapse-btn');
  await head.tap();
  await sleep(1000);
  const full = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { scrollable: nav.scrollHeight > nav.clientHeight + 1, collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed') };
  });
  ok('PROD full drawer scrollable on phone (drag-death precondition)', !full.collapsed && full.scrollable);
  const lamp = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const b = await page.evaluate(() => ({
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  await touchDrag(cdp, lamp.x, lamp.y, lamp.x, lamp.y + 110, 14);
  await sleep(2500);
  const a = await page.evaluate(() => {
    const l = document.querySelector('.nl-lamp');
    const T = parseFloat(getComputedStyle(l).width) / 28;
    const its = [...document.querySelectorAll('.sidebar-nav .nav-item')];
    const ai = its.findIndex((n) => n.hasAttribute('aria-current'));
    const g = l.getBoundingClientRect().top + 27.2 * T;
    const s = ai >= 0 ? its[ai].querySelector(':scope > svg').getBoundingClientRect() : null;
    return {
      active: ai, scroll: document.querySelector('.sidebar-nav').scrollTop,
      collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
      hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
      dy: s ? Math.abs(g - (s.top + s.height / 2)) : NaN,
    };
  });
  ok('PROD lamp touch drag WORKS on the scrollable full drawer (was frozen)', a.active !== b.active && a.active >= 0, `active ${b.active} -> ${a.active}`);
  ok('PROD nav did not scroll during the lamp drag', a.scroll === b.scroll, `${b.scroll} -> ${a.scroll}`);
  ok('PROD drag pick did NOT shrink the full drawer', !a.collapsed);
  ok('PROD lantern hooked on the drag-picked row (dy 0)', a.hooked && Math.abs(a.dy) < 3, `dy ${Number.isNaN(a.dy) ? 'n/a' : a.dy.toFixed(1)}`);

  // click pick on full → shrink law still fires on production
  const rows = await page.$$('.sidebar-nav .nav-item');
  const rb = await rows[6].boundingBox();
  await touchDrag(cdp, rb.x + rb.width - 40, rb.y + rb.height / 2, rb.x + rb.width - 40, rb.y + rb.height / 2, 1);
  await sleep(600);
  const shrunk = await page.evaluate(() => document.querySelector('.app-layout').classList.contains('is-collapsed'));
  ok('PROD click pick on full drawer still shrinks to mini (Task-578 law kept)', shrunk);
  await ctx.close();
}

// ── SE 375x667 ──
{
  const { ctx, page } = await phone(375, 667);
  const fit = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1 };
  });
  ok('PROD mini drawer fits iPhone SE 375x667 (was 123px overflow)', fit.overflow <= 0 && !fit.scrollable, `overflow ${fit.overflow}`);
  await page.screenshot({ path: '/tmp/render/t579_prod_se.png' });
  await ctx.close();
}

console.log('');
const fails = results.filter((r) => !r.pass).length;
console.log(`PRODUCTION TASK-579 VERIFY: ${results.length - fails}/${results.length} pass${fails ? `, ${fails} FAIL` : ''}`);
if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
else console.log('zero page errors');
await browser.close();
process.exit(fails ? 1 : 0);
