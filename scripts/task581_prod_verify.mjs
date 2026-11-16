#!/usr/bin/env node
// Task 581 PRODUCTION verify — the Task-581 laws against the deployed 1.9.379:
// CONFIGURE strip gone / Overview first / top gap = demo hang only, rail hugs
// content (mini+extended), mini overflow hidden (never slides) + fixed icons,
// splash data-URI logo, hook tip-in-ring + glass-on-row, boot clean.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
let okN = 0, failN = 0;
const ok = (name, pass, info = '') => { if (pass) { okN++; console.log(`PASS  ${name}${info ? ' — ' + info : ''}`); } else { failN++; console.log(`FAIL  ${name} — ${info}`); } };

const html = await (await fetch(`${BASE}/configure`, { headers: { 'cache-control': 'no-cache' } })).text();
ok('PROD splash logo is the inline data URI (Task 581)', html.includes('src="data:image/png;base64,'));
ok('PROD splash no longer fetches /public/logo.png', !/boot-splash[\s\S]{0,2500}?src="\/public\/logo\.png"/.test(html));
const ver = await (await fetch(`${BASE}/manifest.json`)).json();
ok('PROD version 1.9.382', ver.version === '1.9.382', ver.version);

async function session(vp) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(800); }
  await page.waitForSelector('.sidebar-nav', { timeout: 45000, state: 'attached' });
  await sleep(900);
  return { ctx, page, errors };
}
const geom = () => {
  const nav = document.querySelector('.sidebar-nav');
  const nb = nav.getBoundingClientRect();
  const lamp = nav.querySelector('.nl-lamp');
  const hooks = [...nav.querySelectorAll('.nl-hook')];
  const items = [...nav.querySelectorAll('.nav-item')];
  const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
  const hr = (hooks[Math.max(0, cur)] || hooks[0]).getBoundingClientRect();
  const rr = nav.querySelector('.nl-rail').getBoundingClientRect();
  const ic = items[cur].querySelector(':scope > svg').getBoundingClientRect();
  const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.e+-]+)deg\)\s*scale\(([\d.e+-]+)\)/);
  const origin = lamp.style.transformOrigin.match(/([-\d.]+)px\s+([-\d.]+)px/);
  const T = lamp.getBoundingClientRect().width / 28; const hs = hr.width / 20;
  const lastBottom = items[items.length - 1].getBoundingClientRect().bottom - nb.top;
  return {
    labelGone: !nav.querySelector('.nav-label'), first: items[0].textContent.trim(),
    headToContent: items[0].getBoundingClientRect().top - document.querySelector('.sidebar-head').getBoundingClientRect().bottom,
    padTop: parseFloat(getComputedStyle(nav).paddingTop),
    railHugDelta: (rr.bottom - nb.top) - (lastBottom + 2),
    overflow: nav.scrollHeight - nav.clientHeight, ovY: getComputedStyle(nav).overflowY,
    icons: [...new Set(items.map((it) => Math.round(it.querySelector(':scope > svg').getBoundingClientRect().width)))],
    foot: getComputedStyle(document.querySelector('.sidebar-foot')).display !== 'none',
    tipInRing: Math.hypot((hr.left + 17.2 * hs - nb.left) - (+m[1] + +origin[1]), (hr.top + 7.5 * hs - nb.top) - (+m[2] + +origin[2])),
    ringR: 2.6 * T,
    glassDy: m ? (+m[2] + +origin[2] + 22.2 * T) - (ic.top - nb.top + ic.height / 2) : null,
    scale: m ? +m[4] : null, hooked: nav.dataset.nlHooked || '0', cur,
  };
};

// extended drawer walk
{
  const { ctx, page, errors } = await session({ width: 390, height: 844 });
  await page.tap('.topbar-hamburger'); await sleep(900);
  await page.tap('.collapse-btn'); await sleep(1100);
  let g = await page.evaluate(geom);
  ok('PROD extended: CONFIGURE strip gone + Overview first', g.labelGone && g.first === 'Overview', g.first);
  ok('PROD extended: top gap = demo hang formula only', Math.abs(g.headToContent - g.padTop) < 2.5, `${g.headToContent.toFixed(1)} vs ${g.padTop.toFixed(1)}`);
  ok('PROD extended: rail hugs content (was 150px bare)', Math.abs(g.railHugDelta) < 3, `${g.railHugDelta.toFixed(1)}`);
  ok('PROD extended: hook tip inside ring + glass on row', g.tipInRing < g.ringR && Math.abs(g.glassDy) < 1.5, `tip ${g.tipInRing.toFixed(2)}<${g.ringR.toFixed(2)} dy ${g.glassDy.toFixed(2)}`);
  ok('PROD extended: overflow 0', g.overflow === 0, `${g.overflow}`);
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][3].click(); });
  await sleep(2400);
  g = await page.evaluate(geom);
  ok('PROD mini: overflow hidden (never vertically slides) + icons only 18px + foot hidden', g.ovY === 'hidden' && g.overflow === 0 && JSON.stringify(g.icons) === '[18]' && !g.foot, `ovY ${g.ovY} icons ${JSON.stringify(g.icons)}`);
  ok('PROD mini: rail hugs content + lantern hooked dy 0.0', Math.abs(g.railHugDelta) < 3 && g.hooked === '1' && Math.abs(g.glassDy) < 1.5, `hug ${g.railHugDelta.toFixed(1)} dy ${g.glassDy.toFixed(2)}`);
  ok('PROD zero page/console errors through the whole walk', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}
await browser.close();
console.log(`\n== TASK 581 PRODUCTION VERIFY: ${okN} pass, ${failN} FAIL ==`);
process.exit(failN ? 1 : 0);
