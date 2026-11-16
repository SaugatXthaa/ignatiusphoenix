#!/usr/bin/env node
// Task 578 PRODUCTION verify — runs the same-to-same geometry measurements
// and the owner's key flows against https://ignatiusphoenix-7u20.onrender.com
// (the deployed build), as a user would. Task 579: expected version now 1.9.376.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log(`${p ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`); };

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
  const hooks = [...layer.querySelectorAll('.nl-hook')];
  const idx = items.findIndex((it) => it.hasAttribute('aria-current'));
  const ic = items[idx].querySelector(':scope > svg').getBoundingClientRect();
  const icon = [ic.left + ic.width / 2 - nb.left, ic.top + ic.height / 2 - nb.top];
  const hr = hooks[idx].getBoundingClientRect();
  const hs = parseFloat(getComputedStyle(hooks[idx]).width) / 20;
  const tip = [hr.left + 17.2 * hs - nb.left, hr.top + 7.5 * hs - nb.top];
  const rail = layer.querySelector('.nl-rail').getBoundingClientRect();
  return {
    T, lampW: parseFloat(cs.width), navW: nb.width,
    ringX: ring[0], glassY: ring[1] + 22.2 * T, iconY: icon[1],
    tipInRing: Math.hypot(tip[0] - ring[0], tip[1] - ring[1]), ringR: 2.6 * T,
    railLeft: rail.left - nb.left,
    hooked: nav.dataset.nlHooked === '1',
    cur: (items[idx]?.textContent || '').trim(),
  };
};

try {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(500); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 45000, state: 'attached' });
  await sleep(1500); // cold-start render can be slow
  const ver = await (await fetch(`${BASE}/health`)).json();
  ok('production version 1.9.381', ver.version === '1.9.381', ver.version);

  let g = await page.evaluate(geo);
  ok('PROD lamp 40.6px (28*1.45 demo compact, Task 580)', Math.abs(g.lampW - 40.6) < 0.7, `measured ${g.lampW}`);
  ok('PROD bar 267-268px (demo width, shrunk from 272)', g.navW > 264 && g.navW < 270, `measured ${g.navW}`);
  ok('PROD rail at hookX-0.5=16.5 LEFT of the lantern (compact column)', Math.abs(g.railLeft - 16.5) < 1.5 && g.railLeft < g.ringX - 8, `rail ${g.railLeft.toFixed(1)} ring ${g.ringX.toFixed(1)}`);
  ok('PROD hook tip INSIDE ring (lamp ON the hook, same side)', g.tipInRing < g.ringR, `${g.tipInRing.toFixed(1)} < ${g.ringR.toFixed(1)}`);
  ok('PROD glass on selected row center (light in the middle)', Math.abs(g.glassY - g.iconY) < 3 && g.hooked, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)}`);
  ok('PROD hooks visible ≥ .60 (Task 582 floor)', await page.evaluate(() => parseFloat(getComputedStyle(document.querySelectorAll('.nl-hook')[4]).opacity)) >= 0.6);
  await page.screenshot({ path: '/tmp/render/t578_prod_full.png' });

  // hook gate: press the hook strip → nothing; press after the hook → select + shrink to mini
  const rows = await page.$$('.nav-item');
  const rb = await rows[2].boundingBox();
  const before = g.cur;
  await page.mouse.click(rb.x + 40, rb.y + rb.height / 2);
  await sleep(500);
  const still = (await page.evaluate(geo)).cur;
  ok('PROD press ON hook does not select', still === before);
  await page.mouse.click(rb.x + rb.width - 60, rb.y + rb.height / 2);
  await sleep(2400);
  g = await page.evaluate(geo);
  ok('PROD press after hook selects + bar shrinks to mini', /Filtering/.test(g.cur) && Math.abs(g.navW - 75) < 3, `cur "${g.cur}" w ${g.navW}`);
  ok('PROD lantern hooked in mini (dy 0)', Math.abs(g.glassY - g.iconY) < 3, `dy ${Math.abs(g.glassY - g.iconY).toFixed(1)}`);
  await page.screenshot({ path: '/tmp/render/t578_prod_mini.png' });

  // display press auto-hide + reopen
  await page.mouse.click(900, 500);
  await sleep(700);
  const hidden = await page.evaluate(() => document.querySelector('.app-layout').classList.contains('is-hidden'));
  ok('PROD display press auto-hides', hidden);
  await page.click('.topbar-hamburger');
  await sleep(900);
  const reopened = await page.evaluate(() => ({
    c: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    h: document.querySelector('.app-layout').classList.contains('is-hidden'),
    w: document.querySelector('.sidebar-nav').getBoundingClientRect().width,
  }));
  ok('PROD topbar three-dot reopens the small logo bar', reopened.c && !reopened.h && Math.abs(reopened.w - 75) < 3, `w ${reopened.w}`);
  ok('PROD zero pageerrors', errs.length === 0, errs.slice(0, 3).join('|'));
  await browser.close();
} catch (e) { ok('prod harness done', false, String(e).slice(0, 300)); }
const fails = results.filter((r) => !r).length;
console.log(`\n== PRODUCTION VERIFY: ${results.length - fails}/${results.length} ==`);
process.exit(fails ? 1 : 0);
