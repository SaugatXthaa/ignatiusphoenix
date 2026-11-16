#!/usr/bin/env node
// Task 580 PRODUCTION visual walk — deployed 1.9.377 as a real phone user:
// mini bar, extended bar, tap-a-row (black-box check), all screenshotted.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
const gate = await page.$('.legal-consent-btn');
if (gate) { await gate.tap(); await sleep(800); }
await page.waitForSelector('.sidebar-nav', { timeout: 60000, state: 'attached' });
await sleep(1200);
await page.tap('.topbar-hamburger'); await sleep(900);
await page.screenshot({ path: '/tmp/render/p580_mini.png' });
await page.tap('.sidebar .collapse-btn'); await sleep(1000);
await page.screenshot({ path: '/tmp/render/p580_ext.png' });
// tap Sources (real touch) → the black-box check on the deployed build
const rows = await page.$$('.sidebar-nav .nav-item');
const rb = await rows[1].boundingBox();
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 }] });
await sleep(110);
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await sleep(1600);
const tapState = await page.evaluate(() => {
  const r = document.querySelectorAll('.sidebar-nav .nav-item')[1];
  return { bg: getComputedStyle(r).backgroundColor, collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed') };
});
console.log('post-tap bg:', tapState.bg, 'shrunk-to-mini:', tapState.collapsed);
await page.screenshot({ path: '/tmp/render/p580_tapped.png' });
console.log('page errors:', errors.length);
await browser.close();
