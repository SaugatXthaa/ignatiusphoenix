#!/usr/bin/env node
// Task 472 VERIFY — browser proof that the 3D tilt removal is complete and
// the fast-scroll glitch root is dead, on a booted local server (one-shot
// spawn → verify → kill; FATAL unless the manifest is EXACTLY 1.9.263 — the
// Task-471 stale-server lesson: a leftover pre-fix server once fed a verify
// run the old build and produced 5 bogus fails).
//   ① served bytes: zero tilt engine signatures in /public/configure.js
//   ② no __phxGyro, no .tilt-status, aurora layer display-gated OFF by default
//   ③ THE GLITCH ROOT: scripted touch-drag fling on the Sources list + fast
//     scroll up/down + synthetic deviceorientation events → ZERO inline
//     transform / will-change writes on any managed card (the 1.9.262 device
//     path transformed every visible card mid-fling = the iOS tile starver)
//   ④ Themes: no "3D tilt"/"Tilt degrees" UI; Hover glow + Page animation ship
//   ⑤ hover glow KEPT and live: toggle → data-look-glow=on → mouse hover
//     writes --mx/--my and lights the ::before radial
//   ⑥ aurora gate both states (off: display none; on: block, byte-identical)
//   ⑦ zero console errors / page errors through the whole flow
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7332';
const EXPECTED = '1.9.263';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7332' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

try {
  // ── boot + version FATAL gate ──
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('FATAL: server did not come up on :7332'); process.exit(2); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  if (man.version !== EXPECTED) { console.log(`FATAL: manifest version ${man.version} ≠ ${EXPECTED} — stale server trap (Task 471 lesson)`); server.kill('SIGKILL'); process.exit(2); }
  console.log(`server up, version ${man.version} ✓`);

  // ── ① served bytes carry zero tilt signatures (comment-stripped: the code
  //     legitimately carries Task-472 removal NOTES naming the old symbols) ──
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, '');
  const servedJs = await (await fetch(`${BASE}/public/configure.js`)).text();
  const sjs = strip(servedJs);
  ok(!/__phxGyro|createGyroCalibrator|TILT_VERTICAL_CAP/.test(sjs) && !/addEventListener\("deviceorientation|addEventListener\("devicemotion/.test(sjs) && !/DeviceOrientationEvent|requestPermission/.test(sjs), "① served configure.js: zero gyro/bus signatures in code");
  ok(!/perspective\(800px\)/.test(sjs) && !/Tilt degrees/.test(sjs) && !/label: "3D tilt"/.test(sjs) && !/TiltStatusRow/.test(sjs), "① served configure.js: zero tilt engine/UI strings in code");
  const servedCss = await (await fetch(`${BASE}/public/configure.css`)).text();
  ok(!/\.tilt-status/.test(strip(servedCss)), "① served configure.css: zero .tilt-status rules in code");
  ok(/html\[data-look-aur="on"\] \.look-aur \{ display: block; \}/.test(servedCss), "① served configure.css: aurora gate shipped");

  // ── browser (iPhone-class touch context) ──
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.legal-gate-modal', { timeout: 20000 });
  await page.click('.legal-consent-btn');
  await page.waitForSelector('.sidebar-nav', { timeout: 30000 });
  await page.waitForSelector('.content .section', { timeout: 30000 });

  // ── ② bus/row/aurora defaults ──
  ok(await page.evaluate(() => window.__phxGyro === undefined), "② window.__phxGyro is undefined");
  ok(await page.evaluate(() => !document.querySelector('.tilt-status')), "② no .tilt-status node anywhere");
  ok(await page.evaluate(() => document.documentElement.dataset.lookAur === 'off'), "② data-look-aur=off at the stock defaults");
  ok(await page.evaluate(() => getComputedStyle(document.querySelector('.look-aur')).display === 'none'), "② aurora layer display:none at the stock defaults (zero orb layers)");

  // ── ③ THE GLITCH ROOT — instrument + touch-drag fling + fast scroll + gyro ──
  // mobile layout: the sidebar is an off-canvas drawer — open it, pick the tab
  const gotoTab = async (label) => {
    await page.click('.topbar-hamburger');
    await page.waitForSelector('.sidebar.is-open', { timeout: 10000 });
    await page.click(`.sidebar-nav .nav-item:has-text("${label}")`);
    await sleep(350);
  };
  await gotoTab("Sources");
  await page.waitForSelector('.content .section', { timeout: 30000 });
  await page.evaluate(() => {
    window.__phxProbe = { styleWrites: 0, transformWrites: 0, willChangeWrites: 0 };
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type !== 'attributes') continue;
        const el = m.target;
        if (!(el.matches && el.matches('.section, .summary-panel, .kpi-card'))) continue;
        window.__phxProbe.styleWrites++;
        if (el.style.transform) window.__phxProbe.transformWrites++;
        if (el.style.willChange) window.__phxProbe.willChangeWrites++;
      }
    });
    mo.observe(document.querySelector('.content'), { attributes: true, subtree: true, attributeFilter: ['style'] });
    window.__phxProbeDone = () => mo.disconnect();
  });
  // real touch drag (CDP touch stream → pointermove pointerType=touch + scroll)
  const cdp = await ctx.newCDPSession(page);
  const drag = async (x, y, dy, steps) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + Math.round((dy * i) / steps) }] });
      await sleep(12);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  for (let round = 0; round < 3; round++) {
    await drag(195, 600, -420, 22);  // fast fling DOWN the list
    await sleep(60);
    await drag(195, 200, 420, 22);   // fast fling back UP
    await sleep(60);
    await page.evaluate(() => { window.scrollBy(0, 1600); });
    await sleep(40);
    await page.evaluate(() => { window.scrollBy(0, -1600); });
    await sleep(40);
  }
  // the old engine's OTHER wake: synthetic gyro events (device path)
  await page.evaluate(() => {
    for (const [type, beta, gamma] of [['deviceorientation', 72, 28], ['deviceorientationabsolute', 40, -60], ['deviceorientation', 95, 5]]) {
      try { window.dispatchEvent(new DeviceOrientationEvent(type, { beta, gamma })); } catch {}
    }
  });
  await sleep(250);
  const probe = await page.evaluate(() => {
    window.__phxProbeDone();
    let inline = 0;
    for (const el of document.querySelectorAll('.section, .summary-panel, .kpi-card')) {
      if (el.style.transform || el.style.willChange) inline++;
    }
    return { ...window.__phxProbe, inlineAtRest: inline, gyro: window.__phxGyro === undefined };
  });
  ok(probe.transformWrites === 0 && probe.willChangeWrites === 0 && probe.inlineAtRest === 0,
    `③ touch-drag fling + fast scroll + gyro events → ZERO card transform/will-change writes (styleWrites=${probe.styleWrites}, transformWrites=${probe.transformWrites}, willChange=${probe.willChangeWrites}, inlineAtRest=${probe.inlineAtRest})`);
  ok(probe.gyro, "③ __phxGyro still undefined after deviceorientation dispatch (device path gone)");

  // ── ④ Themes: no tilt UI, glow + page animation present ──
  await gotoTab("Themes");
  await page.waitForSelector('.content .look-sw', { timeout: 20000 });
  const bodyText = await page.evaluate(() => document.querySelector('.content').textContent);
  ok(!/3D tilt/.test(bodyText), "④ no '3D tilt' toggle in Themes");
  ok(!/Tilt degrees/.test(bodyText), "④ no 'Tilt degrees' dial in Themes");
  ok(/Hover glow/.test(bodyText) && /Page animation/.test(bodyText) && /Animation speed/.test(bodyText), "④ Motion section ships Page animation + Animation speed + Hover glow");

  // ── ⑤ hover glow KEPT and live ──
  await page.click('.look-sw:has-text("Hover glow") .toggle-switch');
  await sleep(120);
  ok(await page.evaluate(() => document.documentElement.dataset.lookGlow === 'on'), "⑤ toggle → data-look-glow=on");
  const firstSection = page.locator('.content .section').first();
  await firstSection.scrollIntoViewIfNeeded();
  const box = await firstSection.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await sleep(80);
  const glow = await page.evaluate(async () => {
    const el = document.querySelector('.content .section');
    // the radial fades in via `transition: opacity .3s` — poll to completion
    // instead of sampling mid-transition
    for (let i = 0; i < 40; i++) {
      if (getComputedStyle(el, '::before').opacity === '1') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    return {
      mx: el.style.getPropertyValue('--mx'),
      my: el.style.getPropertyValue('--my'),
      beforeOpacity: getComputedStyle(el, '::before').opacity,
    };
  });
  ok(glow.mx !== '' && glow.my !== '', `⑤ mouse hover writes the radial position (--mx=${glow.mx}, --my=${glow.my})`);
  ok(glow.beforeOpacity === '1', `⑤ radial lights on hover (::before opacity=${glow.beforeOpacity})`);
  // touch finger still moves the radial (Task 471 semantics preserved)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width * 0.6, y: box.y + box.height * 0.6 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width * 0.7, y: box.y + box.height * 0.7 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(80);
  const glow2 = await page.evaluate(() => {
    const el = document.querySelector('.content .section');
    return { mx: el.style.getPropertyValue('--mx'), my: el.style.getPropertyValue('--my') };
  });
  ok(glow2.mx !== '' && glow2.my !== '', `⑤ touch finger moves the radial (--mx=${glow2.mx}, --my=${glow2.my})`);
  // and glow ON still never transforms cards during a drag
  await drag(195, 600, -420, 20);
  await sleep(80);
  const inlineAfterGlowDrag = await page.evaluate(() => {
    let n = 0;
    for (const el of document.querySelectorAll('.section, .summary-panel, .kpi-card')) if (el.style.transform || el.style.willChange) n++;
    return n;
  });
  ok(inlineAfterGlowDrag === 0, `⑤ glow-on drag still writes ZERO card transforms (${inlineAfterGlowDrag})`);

  // ── ⑥ aurora gate both states ──
  const auroraOn = await page.evaluate(() => {
    const wrap = [...document.querySelectorAll('.content .lk-rg-wrap, .content .lab')].find((n) => /Aurora glow/i.test(n.textContent));
    return !!wrap;
  });
  if (auroraOn) {
    const setAur = async (v) => page.evaluate((val) => {
      const lab = [...document.querySelectorAll('.content .lab')].find((n) => /Aurora glow/i.test(n.textContent));
      const scope = lab.closest('.section');
      const input = scope.querySelector('input[type="range"]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(input, String(val));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
    await setAur(40);
    await sleep(150);
    ok(await page.evaluate(() => document.documentElement.dataset.lookAur === 'on' && getComputedStyle(document.querySelector('.look-aur')).display === 'block'), "⑥ aurora 40% → layer display:block (rendering unchanged when on)");
    await setAur(0);
    await sleep(150);
    ok(await page.evaluate(() => document.documentElement.dataset.lookAur === 'off' && getComputedStyle(document.querySelector('.look-aur')).display === 'none'), "⑥ aurora 0 → layer display:none again (zero orb layers)");
  } else {
    ok(false, "⑥ Aurora glow range not found in Themes");
  }

  // ── ⑦ console/page errors ──
  ok(consoleErrors.length === 0, `⑦ zero console/page errors through the whole flow${consoleErrors.length ? " — " + consoleErrors.slice(0, 3).join(" | ") : ""}`);

  await browser.close();
  console.log(`\ntask472_verify: ${pass} pass / ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
} catch (e) {
  console.log('VERIFY ERROR:', e && e.message);
  process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  await sleep(200);
}
