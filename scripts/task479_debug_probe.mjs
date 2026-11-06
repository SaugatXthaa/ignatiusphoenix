#!/usr/bin/env node
// Task 479 debug probe — post-walk Account section state + Status section shape.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 120)));
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForSelector('.legal-consent-btn', { timeout: 30000 });
await page.click('.legal-consent-btn');
await page.waitForSelector('.top-actions button', { timeout: 45000 });
await sleep(1200);

// Status section shape
await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /status/i.test(b.textContent || ''))?.click(); });
await sleep(2500);
const st = await page.evaluate(() => {
  const secs = [...document.querySelectorAll('.section')];
  const active = secs.find((s) => s.offsetParent !== null) || null;
  const activeAll = secs.filter((s) => s.offsetParent !== null).map((s) => (s.querySelector('.section-title')?.textContent || '').trim().slice(0, 30));
  const stSec = secs.find((s) => /provider status/i.test(s.querySelector('.section-title')?.textContent || ''));
  return {
    visibleSections: activeAll,
    statusHasIframe: stSec ? !!stSec.querySelector('iframe') : null,
    statusIframeSrc: stSec?.querySelector('iframe')?.src?.slice(0, 80) || null,
    statusInputs: stSec ? stSec.querySelectorAll('input, select, button').length : -1,
  };
});
console.log('STATUS:', JSON.stringify(st));

// Account section + save button state
await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /account/i.test(b.textContent || ''))?.click(); });
await sleep(1200);
const acc = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')].map((b) => ({ t: (b.textContent || '').trim().slice(0, 40), visible: b.offsetParent !== null || b.getClientRects().length > 0, disabled: b.disabled }));
  const save = btns.filter((b) => /save configuration|save into/i.test(b.t));
  return { save, totalBtns: btns.length, sample: btns.filter((b) => b.visible).slice(0, 12).map((b) => b.t) };
});
console.log('ACCOUNT:', JSON.stringify(acc, null, 1));
console.log('pageerrors:', JSON.stringify(errs));
await browser.close();
