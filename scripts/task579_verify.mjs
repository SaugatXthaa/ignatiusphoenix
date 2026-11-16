#!/usr/bin/env node
// Task 579 VERIFY — post-fix end-to-end proof of the owner's five orders:
//   V1. mini bar compact "like before" (lamp 28, rows 42, icons 18) and it
//       FITS: no overflow on iPhone 13 AND iPhone SE sizes
//   V2. no BLACK BOX: the touch hover-guard rule exists and on a touch
//       context a hovered/last-tapped row shows NO background box
//   V3. lantern drag on touch WORKS even when the nav is scrollable (the
//       full drawer on a phone) — lamp follows the finger, nav does not
//       scroll, gesture not cancelled
//   V4. a lantern DRAG pick on the FULL bar does NOT shrink to mini (the
//       section changes, the bar stays extended)
//   V5. a CLICK pick on the full bar still shrinks (the Task-578 law kept);
//       scrolling never changes the bar or the section
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T579V_PORT || '7391';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {});
server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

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

// ── desktop ──
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('desktop: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('desktop console: ' + m.text()); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(500); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(900);

  // V-mini geometry via three-dot shrink
  await page.click('.collapse-btn');
  await sleep(900);
  const mini = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const lamp = nav.querySelector('.nl-lamp');
    const row = nav.querySelector('.nav-item');
    const icon = row.querySelector('svg');
    return {
      lampW: lamp.getBoundingClientRect().width,
      rowH: row.getBoundingClientRect().height,
      iconW: parseFloat(getComputedStyle(icon).width),
      hookX: parseFloat(getComputedStyle(nav).getPropertyValue('--nl-hook-x')),
      overflow: nav.scrollHeight - nav.clientHeight,
      barW: document.querySelector('.sidebar').getBoundingClientRect().width,
    };
  });
  ok('V1a mini lamp = 28px (like before, was 40.6)', Math.abs(mini.lampW - 28) < 0.7, `measured ${mini.lampW}`);
  ok('V1b mini row = 40px (Task 580 fit law, was 42/56)', Math.abs(mini.rowH - 40) < 1.5, `measured ${mini.rowH}`);
  ok('V1c mini icon = 18px (like before, was 20)', Math.abs(mini.iconW - 18) < 1, `measured ${mini.iconW}`);
  ok('V1d mini hook column 17 + bar 76 kept (demo)', Math.abs(mini.hookX - 17) < 1 && Math.abs(mini.barW - 76) < 3, `hookX ${mini.hookX} bar ${mini.barW}`);

  // V4: DRAG pick on FULL bar must NOT shrink — extend first
  await page.click('.collapse-btn');
  await sleep(900);
  const before4 = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  const dlamp = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(dlamp.x, dlamp.y);
  await page.mouse.down();
  await page.mouse.move(dlamp.x, dlamp.y + 130, { steps: 14 });
  await page.mouse.up();
  await sleep(200);
  const mid4 = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    fx: [...document.querySelector('.app-layout').classList].filter((c) => c.startsWith('is-')),
  }));
  await sleep(1800);
  const after4 = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
    hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
    w: document.querySelector('.sidebar').getBoundingClientRect().width,
  }));
  ok('V4a drag pick on FULL bar: NO shrink mid-animation', !mid4.collapsed && !mid4.fx.includes('is-shrinking'), `fx ${mid4.fx.join(',')}`);
  ok('V4b drag pick on FULL bar: still extended 1.8s later', !after4.collapsed && Math.abs(after4.w - 268) < 4, `w ${after4.w}`);
  ok('V4c drag pick changed the section', after4.active !== before4.active && after4.active >= 0, `${before4.active} -> ${after4.active}`);
  ok('V4d lantern re-hooked on the picked row', after4.hooked, 'data-nl-hooked=1');

  // V5: CLICK pick on full bar STILL shrinks (Task-578 law kept)
  const rows5 = await page.$$('.sidebar-nav .nav-item');
  const rb5 = await rows5[6].boundingBox();
  await page.mouse.click(rb5.x + rb5.width - 30, rb5.y + rb5.height / 2);
  await sleep(250);
  const mid5 = await page.evaluate(() => document.querySelector('.app-layout').classList.contains('is-collapsed'));
  ok('V5a click pick on FULL bar shrinks to mini (law kept)', mid5 === true);
  await sleep(1800);

  // V5b: scrolling never changes bar/section
  const stateBefore5b = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  await page.evaluate(() => { const n = document.querySelector('.sidebar-nav'); n.scrollTop = Math.min(60, n.scrollHeight); n.dispatchEvent(new Event('scroll')); });
  await sleep(500);
  const stateAfter5b = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
    scrollTop: document.querySelector('.sidebar-nav').scrollTop,
  }));
  ok('V5b nav scroll changes neither bar nor section', stateBefore5b.collapsed === stateAfter5b.collapsed && stateBefore5b.active === stateAfter5b.active, `scrolled ${stateAfter5b.scrollTop}px`);
  await ctx.close();
}

// ── phone (390x844, touch, mobile UA-ish) ──
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  page.on('pageerror', (e) => errors.push('phone: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('phone console: ' + m.text()); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(800);
  await page.tap('.topbar-hamburger');
  await sleep(700);

  // V1e fit on 390x844 + SE
  const fit1 = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1 };
  });
  ok('V1e mini drawer fits 390x844 (no scroll)', fit1.overflow <= 0 && !fit1.scrollable, `overflow ${fit1.overflow}`);
  await page.screenshot({ path: '/tmp/render/t579_phone_mini.png' });

  // V2 hover guard: rule exists + no box on hover in touch context
  const hover = await page.evaluate(() => {
    const rules = [];
    for (const sheet of document.styleSheets) {
      let list; try { list = sheet.cssRules; } catch { continue; }
      const walk = (rs) => { for (const r of rs) { if (r.media) walk(r.cssRules); else if (r.selectorText && r.selectorText.includes('.nav-item:hover') && r.style.background) rules.push({ media: r.parentRule?.media?.mediaText || null, sel: r.selectorText, bg: r.style.background }); } };
      walk(list);
    }
    return { hoverNone: matchMedia('(hover: none)').matches, coarse: matchMedia('(pointer: coarse)').matches, rules };
  });
  const guardRule = hover.rules.find((r) => (r.media || '').includes('hover: none') && r.bg === 'transparent');
  ok('V2a touch hover-guard rule present', !!guardRule && hover.hoverNone, guardRule ? `@media (${guardRule.media})` : 'missing');

  const rowV2 = await page.$('.sidebar-nav .nav-item');
  const rbV2 = await rowV2.boundingBox();
  await page.mouse.move(rbV2.x + 60, rbV2.y + rbV2.height / 2); // hover the row
  await sleep(120);
  const bgV2 = await page.evaluate(() => getComputedStyle(document.querySelector('.sidebar-nav .nav-item')).backgroundColor);
  ok('V2b hovered row shows NO box on touch context', bgV2 === 'rgba(0, 0, 0, 0)', `bg ${bgV2}`);

  // V3: extend drawer to FULL (nav becomes scrollable on phone) → touch drag the lamp
  const head = await page.$('.sidebar .collapse-btn');
  await head.tap();
  await sleep(800);
  const full = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return {
      collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
      overflow: nav.scrollHeight - nav.clientHeight,
      scrollable: nav.scrollHeight > nav.clientHeight + 1,
      touchAction: nav.style.touchAction || getComputedStyle(nav).touchAction,
    };
  });
  // Task 580 re-aim: the full drawer on a 390x844 phone now FITS (was 123px
  // of scrollable overflow) — the scrollable-nav laws (V3 drag + V5c native
  // row scroll) are exercised at an SE-height viewport further below.
  ok('V3a full drawer on phone FITS after 580 (was 123px scrollable overflow)', !full.collapsed && !full.scrollable, `overflow ${full.overflow} touch-action ${full.touchAction}`);
  const lamp3 = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const b3 = await page.evaluate(() => ({
    tfY: parseFloat((document.querySelector('.nl-lamp').style.transform.match(/,\s*([\d.\-]+)px/) || [])[1] || '0'),
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  await touchDrag(cdp, lamp3.x, lamp3.y, lamp3.x, lamp3.y + 120, 16);
  await sleep(300);
  const mid3 = await page.evaluate(() => ({
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
  }));
  await sleep(2000);
  const a3 = await page.evaluate(() => ({
    tf: document.querySelector('.nl-lamp').style.transform,
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
    hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    glassY: (() => { const l = document.querySelector('.nl-lamp'); const r = l.getBoundingClientRect(); const T = parseFloat(getComputedStyle(l).width) / 28; return r.top + 27.2 * T; })(),
    iconY: (() => { const its = [...document.querySelectorAll('.sidebar-nav .nav-item')]; const it = its.findIndex((n) => n.hasAttribute('aria-current')); if (it < 0) return NaN; const s = its[it].querySelector(':scope > svg').getBoundingClientRect(); return s.top + s.height / 2; })(),
  }));
  ok('V3b lamp drag on scrollable full drawer: lamp FOLLOWED the finger (was frozen before)', a3.active !== b3.active, `active ${b3.active} -> ${a3.active}`);
  ok('V3c the nav did NOT scroll during the lamp drag', mid3.scroll === b3.scroll, `scroll ${b3.scroll} -> ${mid3.scroll}`);
  ok('V3d drag pick did NOT shrink the full drawer', !a3.collapsed, 'bar still extended');
  ok('V3e lantern re-hooked ON the picked row (glass on icon)', a3.hooked && Math.abs(a3.glassY - a3.iconY) < 3, `dy ${Math.abs(a3.glassY - a3.iconY).toFixed(1)}`);
  await page.screenshot({ path: '/tmp/render/t579_phone_full_after_drag.png' });

  // V5c: row-area touch scroll still scrolls the nav (no hijack the other
  // way) — at SE height the extended bar genuinely overflows, so the
  // scrollable-nav laws stay testable (Task 579 law, 580 context).
  await page.setViewportSize({ width: 375, height: 560 });
  await sleep(500);
  const scPre = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { scrollable: nav.scrollHeight > nav.clientHeight + 1, ta: nav.style.touchAction || getComputedStyle(nav).touchAction };
  });
  ok('V5pre short viewport makes the extended nav scrollable (pre-condition)', scPre.scrollable && scPre.ta.includes('pan-y'), `scrollable ${scPre.scrollable} ta ${scPre.ta}`);
  const rowR = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.sidebar-nav .nav-item')];
    const r = items[3].getBoundingClientRect();
    return { x: r.x + r.width - 30, y: r.y + r.height / 2 };
  });
  await touchDrag(cdp, rowR.x, rowR.y, rowR.x, rowR.y - 100, 12);
  await sleep(700);
  const scrolled = await page.evaluate(() => ({
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  ok('V5c row-area vertical touch still scrolls the nav natively', scrolled.scroll > 0, `scrollTop ${scrolled.scroll}`);
  ok('V5d scroll changed neither bar nor section', !scrolled.collapsed, `active ${scrolled.active}`);
  // V5e: the 579 lamp-drag law on a GENUINELY scrollable nav (the 1.9.376 fix)
  const lamp5 = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const b5 = await page.evaluate(() => ({
    scroll: document.querySelector('.sidebar-nav').scrollTop,
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
  }));
  await touchDrag(cdp, lamp5.x, lamp5.y, lamp5.x, lamp5.y + 90, 14);
  await sleep(300);
  const mid5 = await page.evaluate(() => ({ scroll: document.querySelector('.sidebar-nav').scrollTop }));
  await sleep(2000);
  const a5 = await page.evaluate(() => ({
    active: [...document.querySelectorAll('.sidebar-nav .nav-item')].findIndex((n) => n.hasAttribute('aria-current')),
    hooked: document.querySelector('.sidebar-nav').dataset.nlHooked === '1',
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
  }));
  ok('V5e lamp drag on the scrollable nav still WORKS (579 law kept)', a5.active !== b5.active, `active ${b5.active} -> ${a5.active}`);
  ok('V5f the nav did NOT scroll under the lamp drag', mid5.scroll === b5.scroll, `scroll ${b5.scroll} -> ${mid5.scroll}`);
  ok('V5g lantern re-hooked on the picked row, bar not shrunk', a5.hooked && !a5.collapsed, `hooked ${a5.hooked}`);
  await ctx.close();
}

// ── SE size fit (375x667) ──
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(500); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(700);
  await page.tap('.topbar-hamburger');
  await sleep(700);
  const fit = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    return { overflow: nav.scrollHeight - nav.clientHeight, scrollable: nav.scrollHeight > nav.clientHeight + 1 };
  });
  ok('V1f mini drawer fits iPhone SE 375x667 (was 123px overflow)', fit.overflow <= 0 && !fit.scrollable, `overflow ${fit.overflow}`);
  await page.screenshot({ path: '/tmp/render/t579_se_mini.png' });
  await ctx.close();
}

console.log('');
const fails = results.filter((r) => !r.pass).length;
console.log(`${results.length - fails}/${results.length} PASS${fails ? `, ${fails} FAIL` : ''}`);
if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
else console.log('zero page errors');
await browser.close();
server.kill();
process.exit(fails ? 1 : 0);
