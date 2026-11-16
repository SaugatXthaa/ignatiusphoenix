#!/usr/bin/env node
// Task 578 scroll correctness (v2 — dy uses 22.2*T, T read from the lamp).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = '7355';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'ignore', 'ignore'] });
const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log(`${p ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`); };
try {
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 620 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(400); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(900);
  const geo = () => {
    const nav = document.querySelector('.sidebar-nav');
    const layer = nav.querySelector('.nl-layer');
    const lamp = layer.querySelector('.nl-lamp');
    const items = [...nav.querySelectorAll('.nav-item')];
    const nb = nav.getBoundingClientRect();
    const cs = getComputedStyle(lamp);
    const T = (parseFloat(cs.width) || 28) / 28;
    const lb = lamp.getBoundingClientRect();
    const ring = [lb.left + 14 * T - nb.left, lb.top + 5 * T - nb.top];
    const glassY = ring[1] + 22.2 * T;
    const hooks = [...layer.querySelectorAll('.nl-hook')];
    const idx = items.findIndex((it) => it.hasAttribute('aria-current'));
    const ic = items[idx].querySelector(':scope > svg').getBoundingClientRect();
    const iconY = ic.top + ic.height / 2 - nb.top;
    const hr = hooks[idx].getBoundingClientRect();
    const hs = parseFloat(getComputedStyle(hooks[idx]).width) / 20;
    const tip = [hr.left + 17.2 * hs - nb.left, hr.top + 7.5 * hs - nb.top];
    return { T, scrollable: nav.scrollHeight > nav.clientHeight + 1, st: nav.scrollTop, ring, glassY, iconY, tip, hooked: nav.dataset.nlHooked === '1', navW: nb.width };
  };
  let g = await page.evaluate(geo);
  ok('620px viewport makes the nav scrollable', g.scrollable);
  ok('pre-scroll: hooked + glass on selected row', g.hooked && Math.abs(g.glassY - g.iconY) < 3, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)}`);
  await page.evaluate(() => { document.querySelector('.sidebar-nav').scrollTop = 150; });
  await sleep(600);
  g = await page.evaluate(geo);
  ok('after scroll(150): tip still inside ring', Math.hypot(g.tip[0] - g.ring[0], g.tip[1] - g.ring[1]) < 2.6 * g.T, `tip-ring ${Math.hypot(g.tip[0] - g.ring[0], g.tip[1] - g.ring[1]).toFixed(1)}`);
  ok('after scroll(150): glass still lights the selected row', Math.abs(g.glassY - g.iconY) < 3, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)}`);
  await page.evaluate(() => { const n = document.querySelector('.sidebar-nav'); n.scrollTop = n.scrollHeight; });
  await sleep(600);
  g = await page.evaluate(geo);
  ok('at bottom: tip still inside ring', Math.hypot(g.tip[0] - g.ring[0], g.tip[1] - g.ring[1]) < 2.6 * g.T, `tip-ring ${Math.hypot(g.tip[0] - g.ring[0], g.tip[1] - g.ring[1]).toFixed(1)}`);
  ok('at bottom: glass on selected row', Math.abs(g.glassY - g.iconY) < 3, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)}`);
  const rows = await page.$$('.nav-item');
  const rb = await rows[8].boundingBox();
  await page.mouse.click(rb.x + rb.width - 50, rb.y + rb.height / 2);
  await sleep(2400);
  const cur = await page.evaluate(() => document.querySelector('.nav-item[aria-current] span').textContent);
  g = await page.evaluate(geo);
  ok('post-scroll section pick selects (bar law shrank to mini)', /Status/.test(cur) && g.navW < 80, `cur "${cur.trim()}" navW ${g.navW}`);
  ok('post-scroll hook lands glass on the new row (mini T)', Math.abs(g.glassY - g.iconY) < 3, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)} T=${g.T}`);
  ok('zero pageerrors', errs.length === 0, errs.slice(0, 3).join('|'));
  await page.screenshot({ path: '/tmp/render/t578_scrolled.png' });
  await browser.close();
} catch (e) { ok('harness done', false, String(e).slice(0, 300)); } finally { server.kill('SIGKILL'); }
const fails = results.filter((r) => !r).length;
console.log(`\n== scroll verify v2: ${results.length - fails}/${results.length} ==`);
process.exit(fails ? 1 : 0);
