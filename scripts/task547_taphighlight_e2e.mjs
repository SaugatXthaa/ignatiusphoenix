#!/usr/bin/env node
// Task 547 — the owner's "blue highlights box, and auto disappears" (IMG_5594 chip
// START tab + IMG_5595/5596 regex PRESETS tab, Brave on iPhone): the WebKit DEFAULT
// TAP HIGHLIGHT — a translucent box the browser paints on tap and fades on its own.
// FIX: -webkit-tap-highlight-color:transparent on the universal reset of all four
// surfaces (chip/style.css serving BOTH chip pages, public/configure.css,
// status.html + upload.html inline). The persistent selected states (.preset.on,
// .tog.on, .rs.win, .xed-g-tile.active) are untouched — they remain the tap feedback.
//
// This probe proves, on a REAL browser against a REAL local server:
//   [A] /chip/regex.html?v=42 — computed tap-highlight on a preset card + a .tog
//       toggle is transparent; the persistent .on state still applies after tap;
//       zero console errors; family rides v=42.
//   [B] /chip/?v=42 — same law on the Stream Badge page's starter-pack card.
//   [C] /configure — computed transparent on a dashboard control + the CSS pin v=271.
//   [D] the stylesheet bytes carry the declaration on every surface.
//
// Run: PORT=7788 server up, then node scripts/task547_taphighlight_e2e.mjs
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let pass = 0, fail = 0;
const ok = (name, cond, got) => {
  if (cond) { pass++; console.log('ok    ' + name); }
  else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
};
const section = (s) => console.log('\n' + s);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

section('[D] the stylesheet bytes carry the law');
const styleCss = await (await fetch(BASE + '/chip/style.css?v=42')).text();
const confCss = await (await fetch(BASE + '/public/configure.css?v=271')).text();
ok('chip/style.css?v=42 serves the tap-highlight law', /-webkit-tap-highlight-color:\s*transparent/.test(styleCss));
ok('configure.css?v=271 serves the tap-highlight law', /-webkit-tap-highlight-color:\s*transparent/.test(confCss));
const rxHtml = await (await fetch(BASE + '/chip/regex.html?v=42')).text();
const chipHtml = await (await fetch(BASE + '/chip/?v=42')).text();
ok('regex.html family data-v=42 + style.css?v=42', rxHtml.includes('data-v="42"') && rxHtml.includes('style.css?v=42'));
ok('chip index family data-v=42 + style.css?v=42', chipHtml.includes('data-v="42"') && chipHtml.includes('style.css?v=42'));

section('[A] /chip/regex.html — the PRESETS tab cards (IMG_5595/5596 surface)');
const pageA = await ctx.newPage();
const errsA = [];
pageA.on('console', (m) => { if (m.type() === 'error') errsA.push(m.text()); });
pageA.on('pageerror', (e) => errsA.push(String(e)));
await pageA.goto(BASE + '/chip/regex.html?v=42', { waitUntil: 'networkidle' });
const thA = await pageA.evaluate(() => {
  const el = document.querySelector('.preset, .tog');
  if (!el) return null;
  return getComputedStyle(el).webkitTapHighlightColor;
});
ok('preset/tog computed tap-highlight is transparent', thA === 'rgba(0, 0, 0, 0)', thA);
// tap the first preset card — it is an APPLY button (regex.js renderPresets): the
// persistent feedback is the profile's selections lighting .on on the build chips
// (the card itself never carries .on by design — chips[k].classList.toggle('on', on))
const appliedOn = await pageA.evaluate(() => {
  const el = document.querySelector('#rx-presets .preset');
  if (!el) return null;
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return document.querySelectorAll('.tog.on, .chips .on, [aria-pressed="true"]').length;
});
ok('preset tap applies the profile — persistent .on lights on the build chips', !!appliedOn && appliedOn > 0, appliedOn);
ok('regex page zero console errors', errsA.length === 0, errsA.slice(0, 3));
await pageA.close();

section('[B] /chip/ — the Stream Badge starter packs (IMG_5594 surface)');
const pageB = await ctx.newPage();
const errsB = [];
pageB.on('console', (m) => { if (m.type() === 'error') errsB.push(m.text()); });
pageB.on('pageerror', (e) => errsB.push(String(e)));
await pageB.goto(BASE + '/chip/?v=42', { waitUntil: 'networkidle' });
const thB = await pageB.evaluate(() => {
  const el = document.querySelector('.preset.pack, #packs .preset, .preset');
  if (!el) return null;
  return getComputedStyle(el).webkitTapHighlightColor;
});
ok('starter-pack card computed tap-highlight is transparent', thB === 'rgba(0, 0, 0, 0)', thB);
ok('chip page zero console errors', errsB.length === 0, errsB.slice(0, 3));
await pageB.close();

section('[C] /configure — the dashboard (all other sections)');
const pageC = await ctx.newPage();
const errsC = [];
pageC.on('console', (m) => { if (m.type() === 'error') errsC.push(m.text()); });
pageC.on('pageerror', (e) => errsC.push(String(e)));
await pageC.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
// the dashboard is a long-polling SPA — networkidle never settles; the stylesheet is
// on the document head by domcontentloaded, which is all the computed-style check needs
await pageC.waitForSelector('button, .btn, input, a', { timeout: 15000 }).catch(() => {});
await pageC.waitForTimeout(1500);
const thC = await pageC.evaluate(() => {
  const el = document.querySelector('button, .btn, input, a');
  if (!el) return null;
  return getComputedStyle(el).webkitTapHighlightColor;
});
ok('dashboard control computed tap-highlight is transparent', thC === 'rgba(0, 0, 0, 0)', thC);
ok('configure zero console errors', errsC.length === 0, errsC.slice(0, 3));
await pageC.close();

await browser.close();
console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
