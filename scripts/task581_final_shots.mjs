#!/usr/bin/env node
// Task 581 final visual: production phone screenshots (extended + mini) for the
// owner-view check — saved under download/.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
const gate = await page.$('.legal-consent-btn');
if (gate) { await gate.tap(); await sleep(800); }
await page.waitForSelector('.sidebar-nav', { timeout: 45000, state: 'attached' });
await sleep(1200);
await page.tap('.topbar-hamburger'); await sleep(900);
await page.tap('.collapse-btn'); await sleep(1300);
await page.screenshot({ path: '/home/z/my-project/download/task581_prod_extended.png' });
await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][3].click(); });
await sleep(2200);
await page.screenshot({ path: '/home/z/my-project/download/task581_prod_mini.png' });
await browser.close();
console.log('shots saved');
process.exit(0);
