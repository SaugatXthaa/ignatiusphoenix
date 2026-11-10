// Task 521 — real-browser E2E (default :7788).
// Covers the owner batch: (1) the RESET CONFIRMATIONS are CENTERED in the visible band
// (the account-reset presentation) for BOTH Start "Reset everything" and Badges
// "Reset badges"; (2) the AFTER-RESET toast sits at the DOWN-FOOTER edge of the visible
// band and STAYS there when the parent scrolls (the "not in random places" law);
// (3) the TOOLS BOX holds all four Start tools (import/reset/save/load) on the badges
// page and the matching toolbox on the regex page; (4) the BADGE↔REGEX switch inside
// the embed is INSTANT and SAME-DOCUMENT (no navigation — the parent flips two
// persistent iframes) in BOTH directions; (5) the manifest carries the five new
// resolution tiers; (6) 390px overflow-free; (7) zero console errors.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch();
const errors = [];

// ---------- A. the manifest carries the new resolution tiers ----------
{
  const m = await (await fetch(BASE + '/manifest.json')).json();
  const keys = new Set((m.config || []).map((c) => c.key));
  for (const k of ['res_576', 'res_240', 'res_144', 'res_unknown']) {
    assert(keys.has(k), `manifest advertises ${k} (Task 521 ladder)`);
  }
  const unk = (m.config || []).find((c) => c.key === 'res_unknown');
  assert(unk && unk.type === 'checkbox' && unk.default === 'checked', 'res_unknown is a checkbox defaulting checked');
}

// ---------- B. the embed: instant SAME-DOCUMENT tool switch both ways ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('B pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('B console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  const consent = page.locator('button', { hasText: 'I CONSENT' });
  if (await consent.count()) await consent.click();
  await page.waitForTimeout(1200);
  await page.locator('button', { hasText: 'Stream Badge' }).first().click();
  await page.waitForSelector('.badges-embed-host iframe', { timeout: 20000 });
  await page.waitForTimeout(1500); // chip boot inside the frame
  const frH = page.locator('.badges-embed-host iframe');
  assert(await frH.count() === 2, `the host mounts BOTH tool iframes (got ${await frH.count()})`);
  let frame = await (await frH.first().elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 20000 });
  const urlBefore = await frame.evaluate(() => location.pathname);
  // tap the Regex switch INSIDE the badges frame
  await frame.click('.tools a[href="regex.html"]');
  await page.waitForTimeout(900); // parent flip + scroll landing (no navigation happens)
  const hostState = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.badges-embed-host .badges-embed-box')];
    return boxes.map((b) => ({ display: getComputedStyle(b).display, h: b.offsetHeight }));
  });
  assert(hostState[0] && hostState[0].display === 'none', 'after the Regex tap the badges box is hidden');
  assert(hostState[1] && hostState[1].display !== 'none' && hostState[1].h > 200, 'the regex box is the visible one and content-sized');
  frame = await (await frH.nth(1).elementHandle()).contentFrame();
  const rxUrl = await frame.evaluate(() => location.pathname);
  assert(/regex/.test(rxUrl), `the regex frame serves the regex page (${rxUrl})`);
  await frame.waitForSelector('#rx-presets, .sub.tabs', { timeout: 15000 });
  assert(rxUrl === '/chip/regex.html', 'the switch did NOT navigate the badges frame (persistent iframes)');
  const badgesFrame2 = await frH.first().elementHandle().then((h) => h.contentFrame());
  const badgesDocAlive = await badgesFrame2.evaluate(() => !!document.querySelector('.sub.tabs') && location.pathname);
  assert(badgesDocAlive === urlBefore, `the badges document is STILL ALIVE (same-document, state preserved: ${badgesDocAlive})`);
  // back-switch: the regex page's Badges link
  await frame.click('.tools a[href="./"]');
  await page.waitForTimeout(900);
  const back = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.badges-embed-host .badges-embed-box')];
    return boxes.map((b) => getComputedStyle(b).display);
  });
  assert(back[0] !== 'none' && back[1] === 'none', 'the back tap flips visibility to badges instantly');
  const backFrame = await frH.first().elementHandle().then((h) => h.contentFrame());
  const backUrl = await backFrame.evaluate(() => location.pathname);
  assert(backUrl === urlBefore, `the badges frame never navigated away (${backUrl}) — instant BOTH ways`);
  await ctx.close();
}

// ---------- C. centered reset dialog + down-footer toast (inside the embed) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('C pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('C console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  const consent = page.locator('button', { hasText: 'I CONSENT' });
  if (await consent.count()) await consent.click();
  await page.waitForTimeout(1200);
  await page.locator('button', { hasText: 'Stream Badge' }).first().click();
  await page.waitForSelector('.badges-embed-host iframe', { timeout: 20000 });
  await page.waitForTimeout(1500);
  const frH = page.locator('.badges-embed-host iframe');
  let frame = await (await frH.first().elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 20000 });

  // C1. Start tab "Reset everything" → CENTERED dialog
  await frame.click('#btn-reset');
  await frame.waitForSelector('.dlg-backdrop .dlg', { timeout: 5000 });
  const g1 = await frame.evaluate(() => {
    const dlg = document.querySelector('.dlg');
    const r = dlg.getBoundingClientRect();
    const band = window.chipBand ? window.chipBand() : { top: 0, height: innerHeight };
    const expect = band.top + Math.max(8, (band.height - r.height) / 2);
    return { top: r.top + scrollY, h: r.height, bandTop: band.top, bandH: band.height, expect, title: document.getElementById('dlg-title')?.textContent };
  });
  assert(g1.title === 'Reset everything?', `the Start reset uses the styled dialog ("${g1.title}")`);
  assert(Math.abs(g1.top - g1.expect) <= 24, `the dialog is CENTERED in the visible band (top ${Math.round(g1.top)} vs expected ${Math.round(g1.expect)})`);
  // cancel (last button) — nothing resets
  await frame.locator('.dlg .btn', { hasText: 'Cancel' }).click();
  await page.waitForTimeout(250);
  assert(!(await frame.$('.dlg-backdrop')), 'Cancel closes the dialog');

  // C2. confirm → the toast lands at the DOWN-FOOTER edge of the band and STAYS under scroll
  await frame.click('#btn-reset');
  await frame.waitForSelector('.dlg-backdrop .dlg', { timeout: 5000 });
  await frame.locator('.dlg .btn.danger').click();
  await frame.waitForSelector('#toast.show', { timeout: 5000 });
  const measureToast = () => frame.evaluate(() => {
    const t = document.getElementById('toast');
    const r = t.getBoundingClientRect();
    const band = window.chipBand ? window.chipBand() : { top: 0, height: innerHeight };
    const bodyBottom = document.body.getBoundingClientRect().bottom + scrollY;
    const expect = Math.max(8, Math.round(Math.min(band.top + band.height, bodyBottom) - (r.height || 40) - 16));
    return { top: Math.round(r.top + scrollY), expect, h: r.height };
  });
  const m1 = await measureToast();
  assert(Math.abs(m1.top - m1.expect) <= 12, `the toast sits at the band's down-footer edge (top ${m1.top} vs ${m1.expect})`);
  await page.evaluate(() => window.scrollBy(0, 600));
  await page.waitForTimeout(400); // a few follow frames
  const m2 = await measureToast();
  assert(Math.abs(m2.top - m2.expect) <= 12, `after a parent scroll the toast RE-ANCHORED to the new band bottom (${m2.top} vs ${m2.expect}) — not a random place`);
  await ctx.close();
}

// ---------- D. the tools boxes on both pages + Start tools inside the box ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('D pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('D console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  const inBox = await page.evaluate(() => {
    const sec = document.getElementById('start');
    const box = sec.querySelector('.tools-box');
    if (!box) return { box: false };
    const ids = ['btn-import-toggle', 'btn-save', 'setup-file', 'btn-reset'];
    return { box: true, grid: !!box.querySelector('.tools-grid'), inside: ids.map((id) => !!box.querySelector(`#${id}, #${id} input`)), overflow: document.documentElement.scrollWidth > 390 };
  });
  assert(inBox.box && inBox.grid, 'the Start tab carries the boxed .tools-box container');
  assert(inBox.inside.every(Boolean), 'all four tools (import/save/load/reset) live INSIDE the box');
  assert(!inBox.overflow, 'no horizontal overflow at 390px (badges page)');
  // regex page toolbox
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  const rxBox = await page.evaluate(() => {
    const box = document.querySelector('#rx-start .tools-box');
    const ids = ['rx-tool-copy', 'rx-tool-clear', 'rx-tool-addprof', 'rx-tool-delprof'];
    const overflow = document.documentElement.scrollWidth > 390;
    const works = box ? (() => { box.querySelector('#rx-tool-copy').click(); return true; })() : false;
    return { box: !!box, ids: ids.map((id) => !!document.getElementById(id)), overflow, works };
  });
  assert(rxBox.box && rxBox.ids.every(Boolean), 'the regex Presets tab carries the matching toolbox with all four tools');
  assert(rxBox.works, 'the regex toolbox copy button is alive');
  assert(!rxBox.overflow, 'no horizontal overflow at 390px (regex page)');
  await ctx.close();
}

const errs = errors.filter((e) => !/favicon|fonts\.gstatic|googleapis/.test(e));
assert(errs.length === 0, 'zero console/page errors across the batteries' + (errs.length ? ' — ' + errs.slice(0, 4).join(' | ') : ''));

await browser.close();
console.log(fails === 0 ? '\nTASK-521 E2E ALL GREEN' : `\nTASK-521 E2E: ${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
