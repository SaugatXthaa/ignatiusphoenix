#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = '7353';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'ignore', 'ignore'] });
try {
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERR:', m.text().slice(0, 200)); });
  page.on('pageerror', (e) => console.log('PAGE ERR:', e.message.slice(0, 300)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(500); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(800);
  const btn = await page.$('.collapse-btn');
  const bb = await btn.boundingBox();
  console.log('collapse-btn box:', JSON.stringify(bb));
  const cover = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el ? el.className + ' <' + el.tagName + '>' : 'none';
  }, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 });
  console.log('elementFromPoint at btn center:', cover);
  await btn.click();
  for (const t of [100, 300, 600, 1000]) {
    await sleep(t === 100 ? 100 : t - (t === 300 ? 100 : t === 600 ? 300 : 600));
    const s = await page.evaluate(() => {
      const l = document.querySelector('.app-layout');
      const nav = document.querySelector('.sidebar-nav');
      return { cls: l.className, navW: nav.getBoundingClientRect().width.toFixed(1), anim: getComputedStyle(nav).animationName };
    });
    console.log(`t=${t}ms`, JSON.stringify(s));
  }
  await browser.close();
} finally { server.kill('SIGKILL'); }
