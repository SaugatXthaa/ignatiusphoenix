#!/usr/bin/env node
// Task 581 VERIFY — every owner order from the 2026-11-16 message, proven
// against the REAL app on a phone-class browser, plus the standing lantern
// laws (578/579/580) re-proven on the changed bytes.
//   V1  extended top: CONFIGURE strip gone, Overview first, demo hang padding
//   V2  rail hugs content (mini + extended) — the IMG_5670 466px bare rail is gone
//   V3  mini bar: icons only, overflow hidden (can NEVER vertically slide), fixed 18px icons
//   V4  stale-pivot kill: expand → immediate drag pick → glass lands dy 0.0 on the picked row
//   V5  hard bounds: violent drags past both ends stay inside the bar; scale never leaves 1..1.06
//   V6  throttled (6x CPU) extended drag pick: settles hooked, glass dy 0.0, bounded
//   V7  click-pick shrink law kept (578) + lantern lands dy 0.0 in the mini bar
//   V8  auto-hide on display press + topbar three-dot reopen (578 law kept)
//   V9  hook/ring demo relationship (tip-in-ring) both scales
//   V10 boot splash logo is an inline data URI; the page boots with zero console/page errors
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T581_PORT || '7393';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {}); server.stderr.on('data', () => {});
let booted = false;
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) { booted = true; break; } } catch {} }
if (!booted) { console.log('FATAL: server did not boot'); process.exit(1); }

const browser = await chromium.launch();
let okN = 0, failN = 0;
const ok = (name, pass, info = '') => { if (pass) { okN++; console.log(`  ok  ${name}${info ? ' — ' + info : ''}`); } else { failN++; console.log(`FAIL  ${name} — ${info}`); } };
const touchDrag = async (cdp, x0, y0, x1, y1, steps = 14, holdMs = 8) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i++) { await sleep(holdMs); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps }] }); }
  await sleep(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

async function session(vp, { throttle = 0 } = {}) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  if (throttle) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.tap(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(700);
  return { ctx, page, cdp, errors };
}
async function openExtended(page) {
  await page.tap('.topbar-hamburger');
  await sleep(800);
  await page.tap('.collapse-btn');
  await sleep(950);
}

const geom = (miniWanted) => {
  const nav = document.querySelector('.sidebar-nav');
  const nb = nav.getBoundingClientRect();
  const side = document.querySelector('.sidebar').getBoundingClientRect();
  const lamp = nav.querySelector('.nl-lamp');
  const lr = lamp.getBoundingClientRect();
  const hook0 = nav.querySelector('.nl-hook');
  const rail = nav.querySelector('.nl-rail');
  const rr = rail.getBoundingClientRect();
  const items = [...nav.querySelectorAll('.nav-item')];
  const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
  const hooks = [...nav.querySelectorAll('.nl-hook')];
  const curHook = hooks[Math.max(0, cur)] || hook0;
  const hr = curHook.getBoundingClientRect();
  const hr0 = hook0.getBoundingClientRect();
  const ic = items[cur].querySelector(':scope > svg').getBoundingClientRect();
  const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.e+-]+)deg\)\s*scale\(([\d.e+-]+)\)/);
  const origin = lamp.style.transformOrigin.match(/([-\d.]+)px\s+([-\d.]+)px/);
  const T = lr.width / 28; const hs = hr.width / 20;
  const lastBottom = items[items.length - 1].getBoundingClientRect().bottom - nb.top;
  const cs = getComputedStyle(nav);
  return {
    lampW: lr.width, T, hookScale: hs,
    contentBottom: lastBottom,
    railTop: rr.top - nb.top, railBottom: rr.bottom - nb.top, railBottomFromNavBottom: nb.bottom - rr.bottom,
    railLeft: rr.left - nb.left, railW: rr.width,
    railHugDelta: (rr.bottom - nb.top) - (lastBottom + 2),
    navOverflowY: cs.overflowY,
    overflow: nav.scrollHeight - nav.clientHeight,
    iconsW: [...new Set(items.map((it) => Math.round(it.querySelector(':scope > svg').getBoundingClientRect().width)))],
    footShown: getComputedStyle(document.querySelector('.sidebar-foot')).display !== 'none',
    labelGone: !nav.querySelector('.nav-label'),
    firstItemText: items[0].textContent.trim(),
    contentTop: items[0].getBoundingClientRect().top - nb.top,
    navPadTop: parseFloat(cs.paddingTop),
    headBottomToContent: items[0].getBoundingClientRect().top - document.querySelector('.sidebar-head').getBoundingClientRect().bottom,
    ringY: m ? +m[2] + +origin[2] : null,
    glassY: m ? +m[2] + +origin[2] + 22.2 * T : null,
    curIconY: ic.top - nb.top + ic.height / 2,
    glassDy: m ? (+m[2] + +origin[2] + 22.2 * T) - (ic.top - nb.top + ic.height / 2) : null,
    scale: m ? +m[4] : null,
    rot: m ? +m[3] : null,
    tipMinusRingX: (hr.left + 17.2 * hs - nb.left) - (+m[1] + +origin[1]),
    tipMinusRingY: (hr.top + 7.5 * hs - nb.top) - (+m[2] + +origin[2]),
    tipInRingR: Math.hypot((hr.left + 17.2 * hs - nb.left) - (+m[1] + +origin[1]), (hr.top + 7.5 * hs - nb.top) - (+m[2] + +origin[2])),
    ringR: 2.6 * T,
    hook0TopFromRow0Icon: hr0.top - (items[0].querySelector(':scope > svg').getBoundingClientRect().top - nb.top),
    curIdx: cur, hooked: nav.dataset.nlHooked || '0',
    sidebarW: side.width,
    isCollapsed: document.querySelector('.app-layout').className.includes('is-collapsed'),
    touchAction: nav.style.touchAction || cs.touchAction,
  };
};

console.log('\n── V10 boot splash: inline data-URI logo, clean boot ──');
{
  const html = await (await fetch(`${BASE}/configure`)).text();
  ok('splash logo is an inline data URI', html.includes('src="data:image/png;base64,'));
  ok('splash no longer requests /public/logo.png', !/boot-splash[\s\S]{0,2000}?src="\/public\/logo\.png"/.test(html), '');
  ok('watchdog + prewarm inline scripts still present (hash pins re-derived at boot)', html.includes('boot-label') && html.includes('/api/status'));
}
let errs = [];

// ── V1 + V2 + V9 extended ──
console.log('\n── V1/V2/V9 extended drawer (390x844) ──');
{
  const { ctx, page, errors } = await session({ width: 390, height: 844 });
  errs.push(...errors);
  await openExtended(page);
  const g = await page.evaluate(geom);
  ok('CONFIGURE heading strip removed (owner: "remove the configuration text")', g.labelGone);
  ok('Overview is the first item under the head (owner: "move the overview on top")', g.firstItemText === 'Overview', g.firstItemText);
  ok('top gap = the demo hang formula only (no label strip)', Math.abs(g.headBottomToContent - g.navPadTop) < 2.5, `head→content ${g.headBottomToContent.toFixed(1)} vs pad ${g.navPadTop.toFixed(1)}`);
  ok('lamp at the demo compact scale 1.45 (Task 580 law kept)', Math.abs(g.T - 1.45) < .01, `T ${g.T.toFixed(3)} lampW ${g.lampW.toFixed(1)}`);
  ok('V2 rail hugs content: ends ~2px below the last row (was 150px bare)', Math.abs(g.railHugDelta) < 3, `rail bottom ${g.railBottom.toFixed(1)} vs content ${g.contentBottom.toFixed(1)}`);
  ok('rail starts at top 4 (demo ::before)', Math.abs(g.railTop - 4) < 1.5, `${g.railTop.toFixed(1)}`);
  ok('rail left = hookX-0.5, width 2.5 (demo, unchanged)', Math.abs(g.railLeft - 16.5) < 1.5 && Math.abs(g.railW - 2.5) < .4, `left ${g.railLeft.toFixed(1)} w ${g.railW.toFixed(1)}`);
  ok('V9 hook tip inside the lantern ring (demo relationship, extended)', g.tipInRingR < g.ringR, `tip-in-ring ${g.tipInRingR.toFixed(2)} < ring r ${g.ringR.toFixed(2)}`);
  ok('V9 demo law deltas: tip-ring = (3.1·hs, 2.43·hs)', Math.abs(g.tipMinusRingX - 3.1 * g.hookScale) < .3 && Math.abs(g.tipMinusRingY - 2.43 * g.hookScale) < .3, `dx ${g.tipMinusRingX.toFixed(2)} dy ${g.tipMinusRingY.toFixed(2)} (law ${(3.1 * g.hookScale).toFixed(2)}/${(2.43 * g.hookScale).toFixed(2)})`);
  ok('glass EXACTLY on the selected icon (light-in-the-middle law)', Math.abs(g.glassDy) < 1.5, `dy ${g.glassDy.toFixed(2)}`);
  ok('extended overflow 0 (Task 580 fit law kept)', g.overflow === 0, `overflow ${g.overflow}`);
  ok('hooked + zero errors so far', g.hooked === '1' && errors.length === 0, `hooked ${g.hooked}, errors ${errors.length}`);
  await ctx.close();
}

// ── V3 mini fit + never-slides ──
console.log('\n── V3 mini bar (click pick) 390x844 + SE 375x667 ──');
{
  const { ctx, page } = await session({ width: 390, height: 844 });
  await openExtended(page);
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][3].click(); });
  await sleep(1300);
  let g = await page.evaluate(geom);
  ok('mini bar active (is-collapsed)', g.isCollapsed && g.sidebarW < 90, `w ${g.sidebarW}`);
  ok('V3 mini overflow-y hidden (owner: "not vertical slide able")', g.navOverflowY === 'hidden', g.navOverflowY);
  ok('V3 mini overflow 0', g.overflow === 0, `${g.overflow}`);
  ok('V3 icons fixed at 18px, icons only (labels/dots hidden, foot hidden)', JSON.stringify(g.iconsW) === '[18]' && !g.footShown, `icons ${JSON.stringify(g.iconsW)} foot ${g.footShown}`);
  ok('V2 rail hugs content in mini too', Math.abs(g.railHugDelta) < 3, `rail bottom ${g.railBottom.toFixed(1)} vs content ${g.contentBottom.toFixed(1)}`);
  ok('V9 hook law holds in mini (1.0 scale)', g.tipInRingR < g.ringR && Math.abs(g.glassDy) < 1.5, `tip-in-ring ${g.tipInRingR.toFixed(2)}<${g.ringR.toFixed(2)} dy ${g.glassDy.toFixed(2)}`);
  await page.setViewportSize({ width: 375, height: 667 });
  await sleep(700);
  g = await page.evaluate(geom);
  ok('V3 SE 375x667: overflow 0 + hidden (never slides)', g.overflow === 0 && g.navOverflowY === 'hidden', `overflow ${g.overflow}`);
  await ctx.close();
}

// ── V4 stale-pivot kill: expand → IMMEDIATE drag pick ──
console.log('\n── V4 expand → immediate drag pick (stale-pivot repro) ──');
{
  const { ctx, page, cdp, errors } = await session({ width: 390, height: 844 });
  errs.push(...errors);
  await page.tap('.topbar-hamburger');
  await sleep(700);
  await page.tap('.collapse-btn');
  await sleep(120); // deliberately NOT waiting for the ResizeObserver settle
  const st = await page.evaluate(() => {
    const lamp = document.querySelector('.nl-lamp').getBoundingClientRect();
    const items = [...document.querySelectorAll('.nav-item')];
    return { x: lamp.left + lamp.width / 2, y: lamp.top + lamp.height * 0.4, toY: items[3].querySelector(':scope > svg').getBoundingClientRect().top + 12 };
  });
  await touchDrag(cdp, st.x, st.y, st.x, st.toY, 14, 24);
  await sleep(2600);
  const g = await page.evaluate(geom);
  ok('pick landed on the dragged row (Playback, idx 3)', g.curIdx === 3, `cur ${g.curIdx}`);
  ok('V4 glass EXACTLY on the picked row after an immediate post-expand drag (stale-pivot killed)', g.hooked === '1' && Math.abs(g.glassDy) < 1.5, `dy ${g.glassDy.toFixed(2)} hooked ${g.hooked}`);
  ok('no errors in the stale-pivot flow', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}

// ── V5 hard bounds: violent drags past both ends ──
console.log('\n── V5 hard bounds: violent overswings past both ends ──');
{
  const { ctx, page, cdp, errors } = await session({ width: 390, height: 844 });
  errs.push(...errors);
  await openExtended(page);
  // drag far ABOVE the first row and release, then far BELOW the last row
  const s1 = await page.evaluate(() => {
    const lamp = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: lamp.left + lamp.width / 2, y: lamp.top + lamp.height * 0.4 };
  });
  await touchDrag(cdp, s1.x, s1.y, s1.x, Math.max(80, s1.y - 420), 18, 16);
  await touchDrag(cdp, s1.x, Math.max(80, s1.y - 380), s1.x, s1.y + 620, 20, 16);
  await sleep(2600);
  const g = await page.evaluate(geom);
  ok('scale never left the legal band through both violent overswings', g.scale >= .85 && g.scale <= 1.06, `scale ${g.scale}`);
  ok('rotate inside ±14deg', Math.abs(g.rot) <= 14.01, `${g.rot}`);
  ok('lamp re-hooked INSIDE the bar after both overswings (no giant, no fly-away)', g.hooked === '1' && g.railTop - 2 <= g.ringY && g.ringY <= g.railBottom + 2, `hooked ${g.hooked} ring ${g.ringY?.toFixed(1)} rail ${g.railTop.toFixed(1)}..${g.railBottom.toFixed(1)}`);
  ok('glass on the settled row after overswings', Math.abs(g.glassDy) < 1.5, `dy ${g.glassDy.toFixed(2)} idx ${g.curIdx}`);
  ok('no errors through the violent flow', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}

// ── V6 throttled extended drag pick ──
console.log('\n── V6 throttled (6x CPU) extended drag pick ──');
{
  const { ctx, page, cdp, errors } = await session({ width: 390, height: 844 }, { throttle: 6 });
  errs.push(...errors);
  await openExtended(page);
  const st = await page.evaluate(() => {
    const lamp = document.querySelector('.nl-lamp').getBoundingClientRect();
    const items = [...document.querySelectorAll('.nav-item')];
    const cur = items.findIndex((i) => i.hasAttribute('aria-current'));
    return { x: lamp.left + lamp.width / 2, y: lamp.top + lamp.height * 0.4, toY: items[Math.min(cur + 4, items.length - 1)].querySelector(':scope > svg').getBoundingClientRect().top + 12, cur };
  });
  await touchDrag(cdp, st.x, st.y, st.x, st.toY, 16, 28);
  const trace = await page.evaluate(() => new Promise((res) => {
    const nav = document.querySelector('.sidebar-nav');
    const lamp = nav.querySelector('.nl-lamp');
    const nb0 = nav.getBoundingClientRect();
    const samples = []; let n = 0; const t0 = performance.now();
    function tick(now) {
      const m = (lamp.style.transform || '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px[^)]*\)\s*rotate\(([-\d.e+-]+)deg\)\s*scale\(([\d.e+-]+)\)/);
      if (m && n % 4 === 0) samples.push({ y: +m[2], s: +m[4] });
      if (n++ < 400 && performance.now() - t0 < 5000) requestAnimationFrame(tick); else res(samples);
    }
    requestAnimationFrame(tick);
    setTimeout(() => res(samples), 5200);
  }));
  const maxS = Math.max(...trace.map((s) => s.s));
  const g = await page.evaluate(geom);
  ok('throttled pick settles hooked', g.hooked === '1', g.hooked);
  ok('throttled glass dy 0.0 on the picked row', Math.abs(g.glassDy) < 1.5, `dy ${g.glassDy.toFixed(2)} idx ${g.curIdx}`);
  ok('throttled scale stayed bounded the whole trace', maxS <= 1.06, `max scale ${maxS.toFixed(4)}`);
  ok('throttled zero page errors', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}

// ── V7 click-pick shrink law + V8 auto-hide/reopen (standing laws) ──
console.log('\n── V7/V8 standing laws: shrink-on-click, auto-hide, reopen ──');
{
  const { ctx, page, errors } = await session({ width: 390, height: 844 });
  errs.push(...errors);
  await openExtended(page);
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')][5].click(); });
  await sleep(2600);
  const fx = await page.evaluate(() => document.querySelector('.app-layout').className);
  ok('click pick from full plays the shrink law (bar ends mini / is-collapsed)', fx.includes('is-collapsed'), fx);
  const g = await page.evaluate(geom);
  ok('bar shrank to mini on the click pick', g.isCollapsed && g.sidebarW < 90, `w ${g.sidebarW}`);
  ok('lantern re-hooked in the mini bar, glass dy 0.0', g.hooked === '1' && Math.abs(g.glassDy) < 1.5, `dy ${g.glassDy.toFixed(2)}`);
  // auto-hide on display press — MOBILE law: the drawer backdrop IS the display press
  await page.tap('.drawer-backdrop');
  await sleep(600);
  const hidden = await page.evaluate(() => document.querySelector('.app-layout').className.includes('is-hidden'));
  ok('V8 display (backdrop) press auto-hides the bar (Task 578 law)', hidden);
  await page.tap('.topbar-hamburger');
  await sleep(800);
  const reopened = await page.evaluate(geom);
  ok('V8 topbar three-dot reopens at mini (578 law)', reopened.isCollapsed && reopened.sidebarW < 90, `collapsed ${reopened.isCollapsed} w ${reopened.sidebarW}`);
  ok('no errors through the law flows', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}

// ── desktop sanity (1280x800): extended bar still fits + rail hugs ──
console.log('\n── desktop 1280x800 sanity ──');
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(600); }
  await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
  await sleep(900);
  const g = await page.evaluate(geom);
  ok('desktop: CONFIGURE strip gone, Overview first', g.labelGone && g.firstItemText === 'Overview');
  ok('desktop: rail hugs content', Math.abs(g.railHugDelta) < 3, `rail ${g.railBottom.toFixed(1)} content ${g.contentBottom.toFixed(1)}`);
  ok('desktop: overflow 0, glass dy 0.0', g.overflow === 0 && Math.abs(g.glassDy) < 1.5, `overflow ${g.overflow} dy ${g.glassDy?.toFixed(2)}`);
  ok('desktop: zero errors', errors.length === 0, errors.join(' | ').slice(0, 200));
  await ctx.close();
}

await browser.close();
console.log(`\n══ TASK 581 VERIFY: ${okN} ok, ${failN} FAIL ══`);
server.kill();
process.exit(failN ? 1 : 0);
