#!/usr/bin/env node
// Task 473 MEASURE v3 — one click per evaluate (fresh JS context each time),
// retry-wrapped. Measures attr-flip + canvas-var settle per bulb press.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7333';
const EXPECTED = process.env.EXPECTED_VERSION || '1.9.263';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7333' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('FATAL: server did not come up on :7333'); process.exit(2); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  if (man.version !== EXPECTED) { console.log(`FATAL: manifest ${man.version} ≠ ${EXPECTED}`); server.kill('SIGKILL'); process.exit(2); }
  console.log(`server up, version ${man.version} ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 25000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn').catch(() => {}); }
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  await sleep(3500);

  // ONE press per evaluate; MutationObserver armed fresh; bounded waits.
  const pressOnce = () => page.evaluate(() => new Promise((resolve) => {
    const before = document.documentElement.dataset.theme;
    const to = before === 'dark' ? 'light' : 'dark';
    const bgBefore = getComputedStyle(document.body).backgroundColor;
    const btns = [...document.querySelectorAll('.top-actions button')];
    const bulb = btns.find((b) => (b.getAttribute('aria-label') || '').includes('mode'));
    if (!bulb) { resolve({ err: 'no bulb' }); return; }
    const t0 = performance.now();
    let done = false;
    const fin = (attrMs, bgMs) => { if (!done) { done = true; resolve({ before, to, attrMs, bgMs, bgBefore }); } };
    const ro = new MutationObserver(() => {
      if (document.documentElement.dataset.theme === to) {
        const attrMs = performance.now() - t0;
        const t1 = performance.now();
        const poll = () => {
          if (getComputedStyle(document.body).backgroundColor !== bgBefore) fin(attrMs, performance.now() - t1);
          else if (performance.now() - t1 > 3000) fin(attrMs, -1);
          else requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      }
    });
    ro.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    bulb.click();
    setTimeout(() => { ro.disconnect(); fin(-1, -1); }, 4000);
  }));

  const samples = [];
  for (let i = 0; i < 3; i++) {
    let r = null;
    for (let a = 0; a < 2 && !r; a++) {
      try { r = await Promise.race([pressOnce(), sleep(8000).then(() => null)]); } catch (e) { console.log(`  press${i} attempt${a} err: ${String(e).split('\n')[0].slice(0, 90)}`); await sleep(1500); }
    }
    samples.push(r || { err: 'unmeasured' });
    await sleep(600);
  }
  console.log('  ① bulb samples:', JSON.stringify(samples));

  // ── ①c quickTheme path: activate a Look preset, then measure the bulb ──
  const nav = await page.evaluate(() => {
    const navBtn = [...document.querySelectorAll('.nav-item')].find((b) => /Themes/i.test(b.textContent || ''));
    if (navBtn) { navBtn.click(); return true; }
    return false;
  }).catch(() => false);
  await sleep(700);
  const look = await page.evaluate(() => {
    const card = document.querySelector('.lk');
    if (!card) return false;
    card.click();
    return true;
  }).catch(() => false);
  await sleep(700);
  const qtSamples = [];
  if (nav && look) {
    for (let i = 0; i < 2; i++) {
      let r = null;
      try { r = await Promise.race([pressOnce(), sleep(8000).then(() => null)]); } catch (e) { console.log(`  qtPress${i} err: ${String(e).split('\n')[0].slice(0, 90)}`); }
      qtSamples.push(r || { err: 'unmeasured' });
      await sleep(600);
    }
  }
  console.log(`  ①c quickTheme samples (nav=${nav} lookApplied=${look}):`, JSON.stringify(qtSamples));
  // restore stock for the footer leg
  await page.evaluate(() => {
    const navBtn = [...document.querySelectorAll('.nav-item')].find((b) => /Themes/i.test(b.textContent || ''));
    if (navBtn) navBtn.click();
  }).catch(() => {});
  await sleep(500);
  await page.evaluate(() => {
    const reset = [...document.querySelectorAll('button')].find((b) => /Reset themes/i.test(b.textContent || ''));
    if (reset) reset.click();
  }).catch(() => {});
  await sleep(700);

  const foot = await page.evaluate(() => {
    const f = document.querySelector('footer.app-footer');
    if (!f) return { missing: true, theme: document.documentElement.dataset.theme };
    const cs = getComputedStyle(f);
    return { theme: document.documentElement.dataset.theme, bg: cs.backgroundColor, borderTop: cs.borderTopWidth };
  }).catch((e) => ({ evalErr: String(e).split('\n')[0] }));
  console.log('  ② footer:', JSON.stringify(foot));

  const st = await page.evaluate(() => ({
    host: !!document.querySelector('.status-embed-host'),
    iframe: !!document.querySelector('.status-embed-host iframe'),
  })).catch((e) => ({ evalErr: String(e).split('\n')[0] }));
  console.log('  ③ status embed:', JSON.stringify(st));

  const errs = errors.filter((e) => !/favicon|sw\.js|Failed to load resource.*(404|503)/.test(e));
  console.log(`  console errors: ${errs.length}${errs.length ? ' :: ' + errs.slice(0, 2).join(' | ') : ''}`);
  await browser.close();
  console.log('MEASURE DONE');
} finally { server.kill('SIGKILL'); }
