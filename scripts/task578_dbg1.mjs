#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = '7352';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'ignore', 'ignore'] });
try {
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(600); }
  await sleep(1500);
  const dump = await page.evaluate(() => {
    const nav = document.querySelector('.sidebar-nav');
    const layout = document.querySelector('.app-layout');
    const sidebar = document.querySelector('.sidebar');
    const cs = sidebar ? getComputedStyle(sidebar) : null;
    return {
      layoutCls: layout ? layout.className : 'NO LAYOUT',
      sidebarRect: sidebar ? JSON.stringify(sidebar.getBoundingClientRect()) : 'none',
      sidebarVis: cs ? cs.visibility : null,
      sidebarDisplay: cs ? cs.display : null,
      navRect: nav ? JSON.stringify(nav.getBoundingClientRect()) : 'none',
      bodyCls: document.body.className,
      innerW: window.innerWidth,
      hasGate: !!document.querySelector('.legal-gate-modal'),
    };
  });
  console.log(JSON.stringify(dump, null, 2));
  console.log('pageerrors:', errs.slice(0, 5));
  await browser.close();
} finally { server.kill('SIGKILL'); }
