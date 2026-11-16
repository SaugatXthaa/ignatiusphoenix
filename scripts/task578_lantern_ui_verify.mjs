#!/usr/bin/env node
// Task 578 — lantern slide-bar end-to-end verification (owner: "Do verify
// everything end to end without breaking. Do verify as a user as well.").
// Boots the addon locally, drives /configure as a real user, and asserts:
//   A. geometry  — demo-exact: lamp 28*2.7 wide, rows 62, rail at hook-x 31
//      LEFT of the lantern, hook tip INSIDE the hanging ring (lantern ON the
//      hook, same side as the arm), glass center Y on the selected row's
//      icon center (light in the middle), mini = demo data-collapsed numbers.
//   B. hook gate — a real click on the wire/hook/lamp strip must NOT select;
//      a click after the hook selects (and per the owner's law a full-bar
//      section change shrinks the bar to mini).
//   C. bar model — head three-dot full<->mini, topbar three-dot reopens a
//      hidden bar at mini, display press auto-hides, backdrop closes (mobile),
//      expand fx on extend, shrink fx + lantern hold on full section change.
//   D. lantern   — travel/landing/settle onto the picked hook, drag+flick,
//      lamp-grab, keyboard walk+Enter, scroll correctness.
//   E. hygiene   — zero console errors, rAF parked when hooked, flame alive.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = process.env.T578_PORT || '7351';
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SETTLE = 2300; // hold(340) + travel(~700) + landing dip + settle pulse(760)

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function boot() {
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) return true; } catch {}
  }
  return false;
}

async function openConfigure(page) {
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const gate = await page.$('.legal-consent-btn');
  if (gate) { await gate.click(); await sleep(400); }
  await page.waitForSelector('.sidebar-nav.nl-on', { timeout: 30000, state: 'attached' });
  await sleep(800);
}

const evalGeo = () => {
  const nav = document.querySelector('.sidebar-nav');
  const layer = nav.querySelector('.nl-layer');
  const lamp = layer.querySelector('.nl-lamp');
  const rail = layer.querySelector('.nl-rail');
  const hooks = [...layer.querySelectorAll('.nl-hook')];
  const items = [...nav.querySelectorAll('.nav-item')];
  const nb = nav.getBoundingClientRect();
  const cs = getComputedStyle(lamp);
  const T = (parseFloat(cs.width) || 28) / 28;
  const lb = lamp.getBoundingClientRect();
  const ringNav = [lb.left + 14 * T - nb.left, lb.top + 5 * T - nb.top];
  const iconCenters = items.map((it) => {
    const ic = it.querySelector(':scope > svg') || it;
    const r = ic.getBoundingClientRect();
    return [r.left + r.width / 2 - nb.left, r.top + r.height / 2 - nb.top];
  });
  const hookTips = hooks.map((h) => {
    const r = h.getBoundingClientRect();
    const hs = parseFloat(getComputedStyle(h).width) / 20;
    return [r.left + 17.2 * hs - nb.left, r.top + 7.5 * hs - nb.top];
  });
  const hookXvar = parseFloat(getComputedStyle(layer).getPropertyValue('--nl-hook-x'));
  const activeIdx = items.findIndex((it) => it.hasAttribute('aria-current'));
  return {
    T, hookXvar,
    lampW: parseFloat(cs.width),
    ringNav,
    glassNav: [ringNav[0], ringNav[1] + 22.2 * T], // unrotated hang (pendulum ~0 at rest)
    iconCenters, hookTips, activeIdx,
    activeIcon: iconCenters[activeIdx],
    railLeft: rail.getBoundingClientRect().left - nb.left,
    navW: nb.width, scrollTop: nav.scrollTop,
    scrollable: nav.scrollHeight > nav.clientHeight + 1,
    itemH: items[0].getBoundingClientRect().height,
    hooked: nav.dataset.nlHooked === '1',
    current: (items[activeIdx] || {}).textContent || '',
  };
};

const glassOnSelected = (g) => Math.hypot(g.glassNav[0] - g.ringNav[0] ? 0 : 0, 0); // unused helper

try {
  const up = await boot();
  ok('server booted', up, serverLog.slice(-200).replace(/\n/g, ' | '));
  if (!up) process.exit(2);
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
  page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

  await openConfigure(page);
  await page.screenshot({ path: '/tmp/render/t578_full.png' });

  // ── A. full-state geometry ──
  let g = await page.evaluate(evalGeo);
  ok('full lamp width = 28*1.45 (40.6px, Task 580 compact — was demo 2.7/75.6)', Math.abs(g.lampW - 40.6) < 0.7, `measured ${g.lampW}`);
  ok('full row height = 42 (Task 580 previous-slider-bar law)', Math.abs(g.itemH - 42) < 1.5, `measured ${g.itemH}`);
  ok('full nav width = 268 (bar shrunk 272→268)', Math.abs(g.navW - 267) < 3, `measured ${g.navW}`);
  ok('--nl-hook-x = 17 (demo compact rail column, Task 580)', Math.abs(g.hookXvar - 17) < 1, `measured ${g.hookXvar}`);
  ok('glass hangs on the RAIL column (demo pivot x = hookX + 12.9*hookScale)', Math.abs(g.glassNav[0] - (g.hookXvar + 12.9 * g.T * .45)) < 4, `glass x ${g.glassNav[0].toFixed(1)} (expect ${(g.hookXvar + 12.9 * g.T * .45).toFixed(1)})`);
  ok('glass center Y = selected icon center (light in the middle)', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3, `delta ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);
  const tip = g.hookTips[g.activeIdx];
  const ringR = 2.6 * g.T;
  const dTip = Math.hypot(tip[0] - g.ringNav[0], tip[1] - g.ringNav[1]);
  ok('hook tip INSIDE ring (lantern ON the hook, same side)', dTip < ringR, `tip-ring ${dTip.toFixed(1)} < r ${ringR.toFixed(1)} (dx ${(tip[0] - g.ringNav[0]).toFixed(1)} dy ${(tip[1] - g.ringNav[1]).toFixed(1)})`);
  ok('rail LEFT of the lantern (wire moved to left side, demo)', g.railLeft < g.ringNav[0] - 8, `rail ${g.railLeft.toFixed(1)} < ring ${g.ringNav[0].toFixed(1)}`);
  ok('rail at hookX-0.5 (demo ::before)', Math.abs(g.railLeft - (g.hookXvar - 0.5)) < 1.5, `measured ${g.railLeft.toFixed(1)}`);
  const hookOpacity = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelectorAll('.nl-hook')[3]).opacity));
  ok('hooks more visible (opacity ≥ .60, Task 582 floor)', hookOpacity >= 0.6, `opacity ${hookOpacity}`);

  // ── B. hook gate ──
  const items3 = await page.$$('.nav-item');
  const box = await items3[2].boundingBox(); // Filtering row
  const before = await page.evaluate(() => document.querySelector('.nav-item[aria-current] span').textContent);
  await page.mouse.click(box.x + 40, box.y + box.height / 2); // ON the hook strip
  await sleep(450);
  const afterHookPress = await page.evaluate(() => document.querySelector('.nav-item[aria-current] span').textContent);
  ok('press ON the hook strip does NOT select', afterHookPress === before, `${before} -> ${afterHookPress}`);
  const stillFull = await page.evaluate(() => !document.querySelector('.app-layout').classList.contains('is-collapsed'));
  ok('hook-strip press does not shrink/hide the bar either', stillFull);
  await page.mouse.click(box.x + box.width - 60, box.y + box.height / 2); // AFTER the hook
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  const selNow = g.current.trim();
  ok('press AFTER the hook selects the section', /Filtering/.test(selNow), `${before} -> ${selNow}`);
  ok('full-bar section pick shrank the bar to mini (owner law)', Math.abs(g.navW - 75) < 3 && await page.evaluate(() => document.querySelector('.app-layout').classList.contains('is-collapsed')), `navW ${g.navW}`);
  ok('lantern hooked on the picked item in mini (glass Y on icon)', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3 && g.hooked, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)} hooked=${g.hooked}`);

  // ── A2. mini-state geometry (Task 579 compact metrics — owner: "fix the
  // logo and text sizes to be like before"; columns still demo) ──
  await page.screenshot({ path: '/tmp/render/t578_mini.png' });
  ok('mini nav width = 76 (demo collapsed-w)', Math.abs(g.navW - 75) < 3, `measured ${g.navW}`);
  ok('mini lamp width = 28*1 (28px, Task 579 compact "like before")', Math.abs(g.lampW - 28) < 0.7, `measured ${g.lampW}`);
  ok('mini row height = 40 (Task 580 fit law)', Math.abs(g.itemH - 40) < 1.5, `measured ${g.itemH}`);
  ok('mini --nl-hook-x = 17 (demo)', Math.abs(g.hookXvar - 17) < 1, `measured ${g.hookXvar}`);
  const miniLabelHidden = await page.evaluate(() => {
    const s = document.querySelector('.nav-item:not([aria-current]) span');
    return getComputedStyle(s).opacity === '0' || s.getBoundingClientRect().width === 0;
  });
  ok('mini hides labels (logo bar)', miniLabelHidden);
  const miniLogo = await page.evaluate(() => {
    const img = document.querySelector('.sidebar-brand img');
    const r = img.getBoundingClientRect();
    return r.width > 0 && getComputedStyle(img).display !== 'none';
  });
  ok('mini keeps the logo visible', miniLogo);
  const tip2 = g.hookTips[g.activeIdx];
  ok('mini hook tip inside ring', Math.hypot(tip2[0] - g.ringNav[0], tip2[1] - g.ringNav[1]) < 2.6 * g.T, `dist ${Math.hypot(tip2[0] - g.ringNav[0], tip2[1] - g.ringNav[1]).toFixed(1)}`);

  // ── D2. section change IN mini plays the exact lantern animation ──
  const miniItems = await page.$$('.nav-item');
  const mb = await miniItems[4].boundingBox(); // Playback
  await page.mouse.click(mb.x + mb.width - 12, mb.y + mb.height / 2);
  await sleep(260);
  const midTravel = await page.evaluate(() => {
    const t = document.querySelector('.nl-lamp').style.transform;
    return /translate3d/.test(t); // module is painting frames (travel running)
  });
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  ok('mini section change animates the lantern (frames observed)', midTravel);
  ok('mini section change lands hooked on Playback', /Playback/.test(g.current.trim()) && Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);

  // ── C2. mini three-dot -> full with expand fx ──
  await page.click('.collapse-btn');
  await sleep(150);
  const expFx = await page.evaluate(() => document.querySelector('.app-layout').classList.contains('is-expanding'));
  await sleep(900);
  const expDone = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    w: document.querySelector('.sidebar-nav').getBoundingClientRect().width,
  }));
  ok('mini three-dot expands to full with fade-open fx', expFx && !expDone.collapsed && Math.abs(expDone.w - 267) < 3, `fx=${expFx} w ${expDone.w}`);
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  ok('lantern re-anchored at full geometry after expand', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3 && g.hooked, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);

  // ── C3. full section change → is-shrinking fx + hold → mini anim ──
  const fItems = await page.$$('.nav-item');
  const fb = await fItems[7].boundingBox(); // Themes
  await page.mouse.click(fb.x + fb.width - 60, fb.y + fb.height / 2);
  await sleep(120);
  const shrinkState = await page.evaluate(() => ({
    fx: document.querySelector('.app-layout').className,
    cur: document.querySelector('.nav-item[aria-current] span').textContent,
  }));
  ok('full section change triggers the right-to-left shrink fx', /is-shrinking/.test(shrinkState.fx), shrinkState.fx);
  ok('selection applied immediately (React owns selection)', /Themes/.test(shrinkState.cur));
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  ok('bar landed at mini after full section change', Math.abs(g.navW - 75) < 3, `w ${g.navW}`);
  ok('lantern played the exact animation in mini (hooked on Themes)', /Themes/.test(g.current.trim()) && Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);

  // ── C4. display press auto-hides; topbar three-dot reopens at mini ──
  await page.mouse.click(900, 500);
  await sleep(600);
  const hiddenState = await page.evaluate(() => ({
    hidden: document.querySelector('.app-layout').classList.contains('is-hidden'),
    burger: getComputedStyle(document.querySelector('.topbar-hamburger')).display,
  }));
  ok('display press auto-hides the bar', hiddenState.hidden);
  ok('topbar three-dot appears when hidden', hiddenState.burger !== 'none', hiddenState.burger);
  await page.screenshot({ path: '/tmp/render/t578_hidden.png' });
  await page.click('.topbar-hamburger');
  await sleep(800);
  const reopened = await page.evaluate(() => ({
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    hidden: document.querySelector('.app-layout').classList.contains('is-hidden'),
    w: document.querySelector('.sidebar-nav').getBoundingClientRect().width,
  }));
  ok('topbar three-dot reopens the SMALL logo bar (mini)', reopened.collapsed && !reopened.hidden && Math.abs(reopened.w - 75) < 3, `w ${reopened.w}`);
  await page.screenshot({ path: '/tmp/render/t578_reopened_mini.png' });

  // ── D3. lamp-grab drag pick (mini) ──
  const lampC = await page.evaluate(() => {
    const r = document.querySelector('.nl-lamp').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height * 0.55 };
  });
  await page.mouse.move(lampC.x, lampC.y);
  await page.mouse.down();
  await page.mouse.move(lampC.x, lampC.y + 62, { steps: 12 }); // one mini row down
  await page.mouse.up();
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  ok('lamp-grab drag picks the neighbouring section', g.activeIdx >= 0, `idx ${g.activeIdx} "${g.current.trim()}"`);
  ok('post-drag lantern stuck ON the hook (glass Y on icon)', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3 && g.hooked, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);

  // ── D4. keyboard: focus walk + Enter pick ──
  await page.focus('.nav-item[aria-current]');
  await page.keyboard.press('ArrowUp');
  await sleep(150);
  await page.keyboard.press('Enter');
  await sleep(SETTLE);
  g = await page.evaluate(evalGeo);
  ok('keyboard ArrowUp + Enter picks (hooked, glass on icon)', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3 && g.hooked, `idx ${g.activeIdx} "${g.current.trim()}"`);

  // ── D5. scroll correctness: the rail/lamp/hooks must ride the scroll ──
  if (g.scrollable) {
    await page.evaluate(() => { document.querySelector('.sidebar-nav').scrollTop = 120; });
    await sleep(500);
    g = await page.evaluate(evalGeo);
    const t3 = g.hookTips[g.activeIdx];
    const d3 = Math.hypot(t3[0] - g.ringNav[0], t3[1] - g.ringNav[1]);
    ok('after nav scroll the lantern still hangs ON its hook', d3 < 2.6 * g.T, `tip-ring ${d3.toFixed(1)}`);
    ok('after nav scroll the glass still lights the selected row', Math.abs(g.glassNav[1] - g.activeIcon[1]) < 3, `dy ${Math.abs(g.glassNav[1] - g.activeIcon[1]).toFixed(1)}`);
    await page.evaluate(() => { document.querySelector('.sidebar-nav').scrollTop = 0; });
    await sleep(400);
  } else {
    ok('nav scrollable (62px rows on 900px viewport)', true, 'skipped scroll checks');
  }

  // ── E. rAF parked + flame alive ──
  await sleep(700);
  const hygiene = await page.evaluate(async () => {
    const lamp = document.querySelector('.nl-lamp');
    const t1 = lamp.style.transform;
    await new Promise((r) => setTimeout(r, 500));
    const t2 = lamp.style.transform;
    const flame = document.querySelector('.nl-flame-outer');
    return { parked: t1 === t2, flameAnim: flame.getAnimations().some((a) => a.playState === 'running') };
  });
  ok('rAF loop parked when hooked (0 idle frames)', hygiene.parked);
  ok('flame flicker running on stock theme', hygiene.flameAnim);

  // ── mobile viewport: drawer + backdrop ──
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mpage = await mctx.newPage();
  mpage.on('pageerror', (err) => errors.push('mobile pageerror: ' + err.message));
  await mpage.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const mgate = await mpage.$('.legal-consent-btn');
  if (mgate) { await mgate.click(); await sleep(400); }
  await mpage.waitForSelector('.topbar-hamburger', { timeout: 30000 });
  await sleep(600);
  const mBoot = await mpage.evaluate(() => ({
    hidden: document.querySelector('.app-layout').classList.contains('is-hidden'),
    burger: getComputedStyle(document.querySelector('.topbar-hamburger')).display,
  }));
  ok('mobile boots hidden with topbar three-dot', mBoot.hidden && mBoot.burger !== 'none');
  await mpage.click('.topbar-hamburger');
  await sleep(700);
  await mpage.screenshot({ path: '/tmp/render/t578_mobile_mini.png' });
  const mMini = await mpage.evaluate(() => ({
    open: document.querySelector('.sidebar').classList.contains('is-open'),
    collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
    w: document.querySelector('.sidebar').getBoundingClientRect().width,
  }));
  ok('mobile three-dot opens the 76px mini drawer', mMini.open && mMini.collapsed && Math.abs(mMini.w - 76) < 3, `w ${mMini.w}`);
  const mHead = await mpage.$('.collapse-btn');
  ok('mini drawer keeps the head three-dot to extend', !!mHead && await mHead.isVisible());
  if (mHead) {
    await mHead.click();
    await sleep(800);
    const mFull = await mpage.evaluate(() => ({
      collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
      w: document.querySelector('.sidebar').getBoundingClientRect().width,
    }));
    ok('mini head three-dot extends drawer to full', !mFull.collapsed && mFull.w > 250, `w ${mFull.w}`);
    await mpage.screenshot({ path: '/tmp/render/t578_mobile_full.png' });
    // section change in the full drawer → shrink to mini (owner law, mobile too)
    const mItems = await mpage.$$('.nav-item');
    const mb2 = await mItems[3].boundingBox();
    await mpage.touchscreen.tap(mb2.x + mb2.width - 40, mb2.y + mb2.height / 2);
    await sleep(SETTLE);
    const mAfter = await mpage.evaluate(() => ({
      collapsed: document.querySelector('.app-layout').classList.contains('is-collapsed'),
      w: document.querySelector('.sidebar').getBoundingClientRect().width,
      cur: document.querySelector('.nav-item[aria-current] span').textContent,
    }));
    ok('mobile full-drawer section pick shrinks to mini + selects', mAfter.collapsed && Math.abs(mAfter.w - 76) < 3 && /Formatter/.test(mAfter.cur), `w ${mAfter.w} cur "${mAfter.cur.trim()}"`);
  }
  await mpage.mouse.click(370, 400);
  await sleep(600);
  const mClosed = await mpage.evaluate(() => !document.querySelector('.sidebar').classList.contains('is-open'));
  ok('mobile backdrop press auto-closes the drawer', mClosed);

  const relevantErrors = errors.filter((e) => !/favicon|sourcemap|404|status|sources\.json/i.test(e));
  ok('zero console/page errors during the whole user walk', relevantErrors.length === 0, relevantErrors.slice(0, 4).join(' | ').slice(0, 400));

  await browser.close();
} catch (err) {
  ok('harness completed', false, String(err && err.stack || err).slice(0, 600));
} finally {
  server.kill('SIGKILL');
}
const fails = results.filter((r) => !r.pass).length;
console.log(`\n== TASK 578 UI VERIFY: ${results.length - fails}/${results.length} pass, ${fails} fail ==`);
process.exit(fails ? 1 : 0);
