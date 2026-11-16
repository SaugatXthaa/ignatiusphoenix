#!/usr/bin/env node
// Task 578 SAME-TO-SAME proof — loads the reference demo (codeboss.app
// lantern demo) and our /configure side by side and diffs the measured
// geometry: lamp size, row height, icon column, rail column, ring->glass
// hang, hook-tip-in-ring, glass-on-selected-row. The owner's gate:
// "verify first is it same to same and same to same animation and all
// designs or not".
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = '7356';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'ignore', 'ignore'] });

const measureDemo = () => {
  const nav = document.querySelector('.lantern');
  const lamp = nav.querySelector('.lantern-lamp');
  const links = [...nav.querySelectorAll('.lantern-link')];
  const nb = nav.getBoundingClientRect();
  const cs = getComputedStyle(lamp);
  const T = (parseFloat(cs.width) || 28) / 28;
  const lb = lamp.getBoundingClientRect();
  const ring = [lb.left + 14 * T, lb.top + 5 * T];
  const active = links.find((l) => l.hasAttribute('aria-current')) || links[0];
  const icon = active.querySelector('.lantern-icon').getBoundingClientRect();
  const hook = active.querySelector('.lantern-hook');
  const hr = hook.getBoundingClientRect();
  const hs = parseFloat(getComputedStyle(hook).width) / 20;
  const tip = [hr.left + 17.2 * hs, hr.top + 7.5 * hs];
  const railBefore = getComputedStyle(nav.querySelector('.lantern-list'), '::before');
  return {
    T,
    lampW: parseFloat(cs.width),
    rowH: active.getBoundingClientRect().height,
    iconX: icon.left - nb.left,
    iconSize: icon.width,
    ringX: ring[0] - nb.left,
    glassY: ring[1] + 22.2 * T,
    iconCY: icon.top + icon.height / 2,
    tipInRing: Math.hypot(tip[0] - ring[0], tip[1] - ring[1]),
    ringR: 2.6 * T,
    railLeft: parseFloat(railBefore.left),
    railW: parseFloat(railBefore.width),
    gap: parseFloat(getComputedStyle(nav.querySelector('.lantern-list')).rowGap),
    navW: nb.width,
  };
};
const measureOurs = () => {
  const nav = document.querySelector('.sidebar-nav');
  const layer = nav.querySelector('.nl-layer');
  const lamp = layer.querySelector('.nl-lamp');
  const items = [...nav.querySelectorAll('.nav-item')];
  const nb = nav.getBoundingClientRect();
  const cs = getComputedStyle(lamp);
  const T = (parseFloat(cs.width) || 28) / 28;
  const lb = lamp.getBoundingClientRect();
  const ring = [lb.left + 14 * T, lb.top + 5 * T];
  const idx = items.findIndex((it) => it.hasAttribute('aria-current'));
  const icon = items[idx].querySelector(':scope > svg').getBoundingClientRect();
  const hook = layer.querySelectorAll('.nl-hook')[idx];
  const hr = hook.getBoundingClientRect();
  const hs = parseFloat(getComputedStyle(hook).width) / 20;
  const tip = [hr.left + 17.2 * hs, hr.top + 7.5 * hs];
  const rail = layer.querySelector('.nl-rail').getBoundingClientRect();
  const label = items[idx].querySelector('span:not(.nav-badge)');
  return {
    T,
    lampW: parseFloat(cs.width),
    rowH: items[idx].getBoundingClientRect().height,
    iconX: icon.left - nb.left,
    iconSize: icon.width,
    ringX: ring[0] - nb.left,
    glassY: ring[1] + 22.2 * T,
    iconCY: icon.top + icon.height / 2,
    tipInRing: Math.hypot(tip[0] - ring[0], tip[1] - ring[1]),
    ringR: 2.6 * T,
    railLeft: rail.left - nb.left,
    railW: rail.width,
    gap: 10,
    navW: nb.width,
    labelClip: label.scrollWidth - label.clientWidth,
  };
};
const diff = (a, b, keys) => keys.map((k) => `${k}: demo ${typeof a[k] === 'number' ? a[k].toFixed(1) : a[k]} / ours ${typeof b[k] === 'number' ? b[k].toFixed(1) : b[k]}`).join('\n  ');

try {
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
  // demo
  await page.goto('https://codeboss.app/demos/lantern/index.html', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await sleep(1200);
  const demo = await page.evaluate(measureDemo);
  await page.screenshot({ path: '/tmp/render/t578_demo_ref.png' });
  // ours
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(400); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(900);
  const ours = await page.evaluate(measureOurs);
  await page.screenshot({ path: '/tmp/render/t578_ours_ref.png' });

  const keys = ['T', 'lampW', 'rowH', 'iconX', 'iconSize', 'ringX', 'glassY', 'iconCY', 'tipInRing', 'ringR', 'railLeft', 'railW', 'gap', 'navW'];
  console.log('== demo vs ours (viewport-relative nav geometry, selected row) ==\n  ' + diff(demo, ours, keys));
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const checks = [
    ['lamp size (28*2.7)', near(demo.lampW, ours.lampW, 1)],
    ['row height 62', near(demo.rowH, ours.rowH, 1.5)],
    ['icon column x 98', near(demo.iconX, ours.iconX, 2)],
    ['icon size 22', near(demo.iconSize, ours.iconSize, 1)],
    ['ring column x (hookX+12.9*hook)', near(demo.ringX, ours.ringX, 2)],
    ['ring->glass hang (22.2*T)', near(demo.glassY - (demo.iconCY), ours.glassY - ours.iconCY, 2)],
    ['glass ON selected row center', near(demo.glassY, demo.iconCY, 3) && near(ours.glassY, ours.iconCY, 3)],
    ['hook tip inside ring', demo.tipInRing < demo.ringR && ours.tipInRing < ours.ringR],
    ['rail left edge (hookX-0.5)', near(demo.railLeft, ours.railLeft, 1.5)],
    ['rail width 2.5', near(demo.railW, ours.railW, .4)],
    ['bar width (268 demo widget / 267 our nav minus border)', near(demo.navW, ours.navW + 1, 2)],
  ];
  let fails = 0;
  for (const [n, p] of checks) { console.log(`${p ? 'PASS' : 'FAIL'}  same-to-same: ${n}`); if (!p) fails++; }
  console.log(`\nlabel clip (ours, px overflow): ${ours.labelClip}`);
  console.log(`== SAME-TO-SAME: ${checks.length - fails}/${checks.length} ==`);
  await browser.close();
  process.exit(fails ? 1 : 0);
} finally { server.kill('SIGKILL'); }
