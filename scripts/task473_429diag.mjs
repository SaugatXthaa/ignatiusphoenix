#!/usr/bin/env node
// task473 diag — which request 429s on the local dashboard?
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const server = spawn('node', ['src/index.js'], { cwd: '/home/z/my-project/phoenix-analysis', env: { ...process.env, PORT: '7336' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await sleep(500); try { up = (await fetch('http://127.0.0.1:7336/manifest.json', { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url().slice(0, 120)); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('console-err:', m.text().slice(0, 140)); });
  await page.goto('http://127.0.0.1:7336/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 25000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) await page.click('.legal-consent-btn').catch(() => {});
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  // walk tabs like the audit does (Subtitles tab etc.)
  for (const name of ['Subtitles', 'Sources', 'Themes']) {
    await page.evaluate((n) => { [...document.querySelectorAll('.nav-item')].find((b) => (b.textContent || '').includes(n))?.click(); }, name).catch(() => {});
    await sleep(1200);
  }
  await sleep(2000);
  await browser.close();
  console.log('DIAG DONE');
} finally { server.kill('SIGKILL'); }
