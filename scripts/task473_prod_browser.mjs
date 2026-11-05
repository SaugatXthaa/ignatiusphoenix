#!/usr/bin/env node
// Task 473 PROD browser check — the reload button pressed on the LIVE page
// (same-origin, the user's actual deployment). One sweep, then done.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 120)));
let refreshStatus = null;
page.on('response', (r) => { if (r.url().includes('/api/status/refresh')) refreshStatus = r.status(); });

try {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 30000 });
  await page.click('.legal-consent-btn');
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  // footer transparency on PROD (dark)
  const foot = await page.evaluate(() => {
    const f = document.querySelector('footer.app-footer');
    const cs = getComputedStyle(f);
    return { bg: cs.backgroundColor, bt: cs.borderTopWidth };
  });
  console.log('footer prod:', JSON.stringify(foot), foot.bg === 'rgba(0, 0, 0, 0)' && foot.bt === '0px' ? 'OK' : 'BAD');
  // open Status tab, wait for the embed
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Status/i.test(b.textContent || ''))?.click(); });
  await page.waitForSelector('.status-embed-host iframe', { timeout: 30000, state: 'attached' });
  let frame = null;
  for (let i = 0; i < 40 && !frame; i++) {
    frame = page.frames().find((f) => f.url().includes('/status'));
    if (!frame) await new Promise((r) => setTimeout(r, 500));
  }
  if (!frame) throw new Error('status frame never navigated');
  await frame.waitForSelector('.section-meta-row', { timeout: 30000 });
  const hdr = await frame.evaluate(() => ({
    meta: document.querySelector('.section-meta')?.textContent || '',
    btn: !!document.querySelector('.section-meta-row button.icon-button'),
  }));
  console.log('embed header prod:', JSON.stringify(hdr));
  // The reveal edge (Status tab opened) fires autoRecheck() itself (Task 473
  // behavior) — a sweep is often ALREADY running by now, which is the feature
  // working. Observe: if sweeping, the spinning disabled button IS the proof;
  // only when idle do we click and capture the POST.
  let st = await frame.evaluate(() => {
    const b = document.querySelector('.section-meta-row button.icon-button');
    return { disabled: b?.hasAttribute('disabled') || false, spinning: b?.classList.contains('is-spinning') || false, meta: document.querySelector('.section-meta')?.textContent || '' };
  });
  console.log('embed sweep state:', JSON.stringify(st));
  if (!st.disabled) {
    const reqP = page.waitForRequest((r) => r.url().includes('/api/status/refresh') && r.method() === 'POST', { timeout: 20000 });
    await frame.click('.section-meta-row button.icon-button');
    const req = await reqP.catch(() => null);
    console.log('reload press → POST fired:', !!req);
    for (let i = 0; i < 20 && refreshStatus == null; i++) await new Promise((r) => setTimeout(r, 500));
    console.log('POST /api/status/refresh →', refreshStatus, '(200 = sweep started, 429 = duty-guarded — both prove the wiring)');
  } else {
    console.log('sweep already running (reveal-edge auto re-check) — spinning disabled button = wiring live');
  }
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    st = await frame.evaluate(() => ({
      spinning: document.querySelector('.section-meta-row button.icon-button')?.classList.contains('is-spinning') || false,
      meta: document.querySelector('.section-meta')?.textContent || '',
    }));
    if (/Live re-check running|checked/.test(st.meta) || st.spinning) break;
  }
  console.log('after press:', JSON.stringify(st));
  // bulb press on prod
  const bulb = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.top-actions button')].find((x) => (x.getAttribute('aria-label') || '').includes('mode'));
    const before = document.documentElement.dataset.theme;
    b.click();
    return { before, after: document.documentElement.dataset.theme, sync: document.documentElement.dataset.theme !== before };
  });
  console.log('bulb prod:', JSON.stringify(bulb), bulb.sync ? 'OK (sync flip)' : 'BAD');
  console.log('console/page errors:', errors.length ? errors.slice(0, 3) : 'none');
} finally { await browser.close(); }
