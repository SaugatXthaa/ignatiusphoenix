#!/usr/bin/env node
// Task 473 diag — WHEN does the main frame navigate after boot/consent?
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7334';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7334' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('FATAL boot'); process.exit(2); }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  const t0 = Date.now();
  const rel = () => `+${Date.now() - t0}ms`;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log(`${rel()} MAIN-NAV -> ${f.url()}`); });
  page.on('console', (m) => { const t = m.text(); if (/reload|navigat|consent/i.test(t)) console.log(`${rel()} console: ${t.slice(0, 100)}`); });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  console.log(`${rel()} goto done`);
  await page.waitForSelector('.legal-gate-modal', { timeout: 25000 }).catch(() => {});
  const gate = await page.$('.legal-consent-btn');
  console.log(`${rel()} gate present: ${!!gate}`);
  if (gate) { await gate.click(); console.log(`${rel()} gate clicked`); }
  for (let i = 0; i < 12; i++) {
    await sleep(1000);
    const tb = await page.$('.top-actions button').catch(() => null);
    console.log(`${rel()} tick${i} topbar=${!!tb} gate=${!!(await page.$('.legal-consent-btn').catch(() => null))}`);
    if (tb && i >= 5) break;
  }
  console.log(`${rel()} waiting 5 more s to catch late navs`);
  await sleep(5000);
  await browser.close();
} finally { server.kill('SIGKILL'); }
