#!/usr/bin/env node
// Task 473 prod focused probe — the reload POST, definitively.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
page.on('console', (m) => console.log('  [console]', m.type(), m.text().slice(0, 110)));
page.on('request', (r) => { if (r.url().includes('/api/status')) console.log('  [req]', r.method(), r.url().slice(BASE.length), r.postData() ? 'body=' + r.postData().slice(0, 40) : ''); });
page.on('response', (r) => { if (r.url().includes('/api/status')) console.log('  [res]', r.status(), r.url().slice(BASE.length)); });
try {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 30000 });
  await page.click('.legal-consent-btn');
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Status/i.test(b.textContent || ''))?.click(); });
  let frame = null;
  for (let i = 0; i < 60 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/status')); if (!frame) await new Promise((r) => setTimeout(r, 500)); }
  await frame.waitForSelector('.section-meta-row button.icon-button', { timeout: 30000 });
  // wait until the button is ENABLED (initial load done, no sweep)
  let enabled = false;
  for (let i = 0; i < 60 && !enabled; i++) {
    enabled = await frame.evaluate(() => { const b = document.querySelector('.section-meta-row button.icon-button'); return b && !b.hasAttribute('disabled'); });
    if (!enabled) await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('button enabled:', enabled);
  if (enabled) {
    console.log('--- CLICKING RELOAD NOW ---');
    await frame.click('.section-meta-row button.icon-button');
    await new Promise((r) => setTimeout(r, 8000));
    const after = await frame.evaluate(() => ({
      spinning: document.querySelector('.section-meta-row button.icon-button')?.classList.contains('is-spinning') || false,
      disabled: document.querySelector('.section-meta-row button.icon-button')?.hasAttribute('disabled') || false,
      meta: document.querySelector('.section-meta')?.textContent || '',
    }));
    console.log('after 8s:', JSON.stringify(after));
  }
} finally { await browser.close(); }
