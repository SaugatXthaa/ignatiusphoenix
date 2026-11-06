#!/usr/bin/env node
// Task 477 LOCAL e2e (headless, fresh :7347 server, ANONYMOUS — the local
// server has no account DB; the logged-in dirty law runs on production in
// task477_prod_verify). Reproduces the OWNER'S EXACT broken flow on 1.9.268
// and proves the Task-477 revert + geometry law end to end:
//   A. boot: version 1.9.269, served bytes carry the revert + geometry law
//      markers and NOT one byte of the Task-475 volatile layer
//   B. Themes pane: OLED preset card + roundness slider → 38px
//   C. bulb press → canvas flips LIGHT instantly (same-tick pre-paint) and
//      the LIGHT canvas ADOPTS the configured 38px roundness (the 1.9.268
//      bug: light snapped to stock 10px while the slider still read 38)
//   D. move the roundness slider (38 → 20) → canvas STAYS light (the 1.9.268
//      bug: ANY pane edit cleared the volatile override → yank back to dark)
//      + the light canvas re-publishes 20px
//   E. bulb again → back DARK on the OLED preset, radius still 20px
//      (remembered restore re-rides the CURRENT geometry, no stale snapshot)
//   F. stock lane: PhoeniX card → bulb plain flip → slider edit STAYS light
//   G. status embed: reload button rides INSIDE the .section-title flex line
//      (right of the "Provider status" text, same vertical line), svg 18px,
//      meta "Updated —" on the opposite side; press fires POST /api/status/refresh
//   H. zero pageerrors
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = 7347;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'ignore', 'ignore'] });
try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await sleep(500); try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) }); up = r.ok; } catch {} }
  if (!up) { console.log('SERVER FAILED'); process.exit(1); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  if (man.version !== '1.9.269') { console.log(`FATAL: manifest version ${man.version} ≠ 1.9.269 — stale server trap`); server.kill('SIGKILL'); process.exit(2); }
  ok(true, `server up: ${man.version} (pin 1.9.269)`);

  // A. served bytes carry the laws
  const js = await (await fetch(`${BASE}/public/configure.js?v=${Date.now()}`)).text();
  ok(js.includes('const LOOK_GEO_KEYS = ["fs", "font", "surf", "rad", "dens", "anim", "animSpd", "glow", "aur"];'), 'A: served bytes carry LOOK_GEO_KEYS (geometry law)');
  ok(js.includes('{ ...LOOK_DEFAULTS, theme: target === "light" ? "glacier" : "oled", ...geo, uiTheme: target }') &&
     js.includes('{ ...remembered, ...geo, uiTheme: target }'), 'A: both quickTheme branches spread the live geometry');
  ok(!js.includes('setQuickTone') && !js.includes('viewLook') && !js.includes('viewTheme') && !js.includes('viewRef'), 'A: zero Task-475 volatile bytes survive');
  ok(js.includes('if (!look.theme && look.bg === "theme") {') && /paintNow\(next\);\s*\n\s*setTheme\(next\);/.test(js), 'A: bulb writes the REAL theme state (pre-475 law restored)');
  const sh = await (await fetch(`${BASE}/status?embed=1&v=${Date.now()}`)).text();
  ok(sh.includes('.section-title .icon-button') && sh.includes('title.append(reloadBtn)'), 'A: status bytes carry the title-line reload law');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); // the owner's phone class
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // Task 393 consent gate (in-memory-only — re-appears every load): accept
  // before the dashboard renders (task473_verify shape).
  await page.waitForSelector('.legal-consent-btn', { timeout: 25000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) await page.click('.legal-consent-btn').catch(() => {});
  await page.waitForSelector('.top-actions', { timeout: 20000 });
  ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'A: boots dark (r30)');

  const canvas = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    rad: getComputedStyle(document.documentElement).getPropertyValue('--lk-radius').trim(),
  }));
  const bulbLabel = () => page.getAttribute('.top-actions button[aria-label*="mode"]', 'aria-label');

  // B. Themes pane: OLED preset + roundness 38
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Themes/i.test(b.textContent || ''))?.click(); });
  await page.waitForSelector('input[aria-label="Corner roundness"]', { timeout: 20000 });
  await page.locator('.thm', { hasText: 'OLED black' }).first().click();
  await page.evaluate(() => {
    const el = document.querySelector('input[aria-label="Corner roundness"]');
    el.value = '38';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(250); // rAF commit + re-render
  let c = await canvas();
  ok(c.theme === 'dark' && c.rad === '38px', 'B: OLED preset + roundness 38px applied', JSON.stringify(c));

  // C. bulb press → light + the light canvas adopts 38px
  const gotLabel = await bulbLabel() || '';
  ok(/Use light mode/.test(gotLabel), 'C: bulb label announces the canvas tone (dark → Use light mode)', gotLabel);
  await page.click('.top-actions button[aria-label="Use light mode"]');
  c = await canvas(); // read the SAME tick — the Task-473 pre-paint law
  ok(c.theme === 'light', 'C: canvas flips light instantly (same-tick pre-paint)', JSON.stringify(c));
  await sleep(350);
  c = await canvas();
  ok(c.theme === 'light', 'C: canvas settles light (no yank after commit)');
  ok(c.rad === '38px', 'C: GEOMETRY LAW — light canvas adopts the configured 38px roundness', c.rad);
  const statusLines = await page.$$eval('[role="status"]', (els) => els.map((e) => e.textContent || '')).catch(() => []);
  ok(statusLines.some((t) => /Light preset on/.test(t)), 'C: Themes status line reads "Light preset on"', statusLines.join(' | ') || '(none)');

  // D. slider edit while light → STAYS light (the yank bug is dead)
  await page.evaluate(() => {
    const el = document.querySelector('input[aria-label="Corner roundness"]');
    el.value = '20';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  c = await canvas();
  ok(c.theme === 'light', 'D: roundness slider edit does NOT yank the canvas back to dark', JSON.stringify(c));
  ok(c.rad === '20px', 'D: light canvas re-publishes the new 20px', c.rad);

  // E. bulb again → dark on the OLED preset, radius 20 (current geometry rides)
  await page.click('.top-actions button[aria-label="Use dark mode"]');
  await sleep(350);
  c = await canvas();
  ok(c.theme === 'dark' && c.rad === '20px', 'E: flip back lands dark with the CURRENT 20px (no stale 38px snapshot)', JSON.stringify(c));
  const oledOn = await page.locator('.thm.on', { hasText: 'OLED black' }).count();
  ok(oledOn === 1, 'E: the OLED preset card is "on" again (remembered tone restored)');

  // F. stock lane: PhoeniX card → plain flip → slider edit stays light
  await page.locator('.thm', { hasText: /^PhoeniX/ }).first().click();
  await sleep(200);
  await page.click('.top-actions button[aria-label="Use light mode"]');
  await sleep(300);
  c = await canvas();
  ok(c.theme === 'light' && c.rad === '20px', 'F: stock lane plain flip keeps the geometry', JSON.stringify(c));
  await page.evaluate(() => {
    const el = document.querySelector('input[aria-label="Corner roundness"]');
    el.value = '30';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  c = await canvas();
  ok(c.theme === 'light' && c.rad === '30px', 'F: stock-lane slider edit stays light + applies 30px', JSON.stringify(c));

  // G. status embed: reload button in the title line
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Status/i.test(b.textContent || ''))?.click(); });
  await page.waitForSelector('.status-embed-host iframe', { timeout: 20000, state: 'attached' });
  const frame = page.frames().find((f) => f.url().includes('/status'));
  ok(!!frame, 'G: status embed frame found', String(frame?.url()));
  if (frame) {
    await frame.waitForSelector('.section-title .icon-button', { timeout: 20000 });
    const hdr = await frame.evaluate(() => {
      const title = document.querySelector('.section-title');
      const btn = document.querySelector('.section-title button.icon-button');
      const svg = btn?.querySelector('svg');
      const meta = document.querySelector('.section-meta-row .section-meta');
      const tr = title?.getBoundingClientRect(), br = btn?.getBoundingClientRect();
      return {
        inTitle: !!btn && btn.parentElement === title,
        sameLine: !!tr && !!br && Math.abs(tr.top - br.top) < 6,
        rightOfText: !!tr && !!br && br.left > tr.left + tr.width / 3,
        svgW: svg ? getComputedStyle(svg).width : '',
        meta: meta?.textContent || '',
        metaOpposite: !!meta && !!tr && meta.getBoundingClientRect().left > tr.right - 40,
      };
    });
    ok(hdr.inTitle, 'G: reload button rides INSIDE the section-title line', JSON.stringify(hdr));
    ok(hdr.sameLine, 'G: same vertical line as the "Provider status" text', `Δtop=${hdr.sameLine}`);
    ok(hdr.rightOfText, 'G: positioned to the RIGHT of the title text');
    ok(hdr.svgW === '18px', 'G: reload icon a little bit bigger (15px → 18px)', hdr.svgW);
    ok(/^Updated/.test(hdr.meta), 'G: "Updated just now" meta stays on the opposite side', hdr.meta);
    ok(hdr.metaOpposite, 'G: meta sits opposite the title cluster');
    const reqG = page.waitForRequest((r) => r.url().includes('/api/status/refresh') && r.method() === 'POST', { timeout: 15000 }).catch(() => null);
    await frame.click('.section-title button.icon-button').catch(() => null);
    const req = await reqG;
    ok(!!req, 'G: reload press fires POST /api/status/refresh (accept or honest duty-refuse)');
    await sleep(400);
    const spin = await frame.evaluate(() => ({
      disabled: document.querySelector('.section-title button.icon-button')?.hasAttribute('disabled') || false,
      spinning: document.querySelector('.section-title button.icon-button')?.classList.contains('is-spinning') || false,
    }));
    ok(!spin.spinning || spin.disabled, 'G: spin law coherent (spin only with disabled)', JSON.stringify(spin));
  }

  // H. errors (the 429 duty line is honest noise, same as task473_verify)
  const errs = errors.filter((e) => !/favicon|sw\.js|Failed to load resource.*(404|503|429)/.test(e));
  ok(errs.length === 0, 'H: zero pageerrors through the flow', errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\ntask477_local_e2e: ${pass} pass, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
} finally { server.kill('SIGKILL'); }
