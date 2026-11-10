// Task 521 diagnosis probe — the badge↔regex tool switch INSIDE the real
// configure embed (the owner's environment), plus dialog/toast geometry.
// Stands up no server: expects one on :7788 (already running).
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('PARENT pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('PARENT console: ' + m.text()); });

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
// legal gate (first visit): consent, then the app boots
const consent = page.locator('button', { hasText: 'I CONSENT' });
if (await consent.count()) { await consent.click(); }
await page.waitForTimeout(1800);

// Open the Stream Badge tab (tab bar buttons carry the tab id in the parent app).
const tabBtn = page.locator('button', { hasText: 'Stream Badge' }).first();
if (await tabBtn.count() === 0) {
  console.log('FAIL  Stream Badge tab button not found — tab labels: ');
  console.log(await page.locator('.tabs button, [role="tab"]').allTextContents());
  process.exit(1);
}
await tabBtn.click();
await page.waitForSelector('.badges-embed-host iframe', { timeout: 15000 });
console.log('ok    Stream Badge tab open, iframe mounted');

const frameEl = page.locator('.badges-embed-host iframe');
let frame = await (await frameEl.elementHandle()).contentFrame();
// wait for chip boot inside the frame
await frame.waitForSelector('.sub.tabs', { timeout: 20000 });
console.log('ok    chip booted inside the embed');

// capture iframe-internal errors via an init script bridge
await frame.evaluate(() => {
  window.__errs = [];
  window.addEventListener('error', (e) => window.__errs.push('frame error: ' + e.message));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('frame rejection: ' + ((e.reason && e.reason.message) || String(e.reason))));
});

// THE SWITCH: click the Regex link inside the embed iframe
const t0 = Date.now();
await frame.click('.tools a[href="regex.html"]');
// wait for the regex page to boot inside the SAME frame
try {
  await frame.waitForSelector('#rx-presets, .sub.tabs button[data-tab="rx-start"], .rx-app, body', { timeout: 20000 });
  // detect what the frame actually is now
  const info = await frame.evaluate(() => ({
    url: location.href,
    title: document.title,
    hasRxTabs: !!document.querySelector('button[data-tab^="rx-"]'),
    hasBadgeTabs: !!document.querySelector('.sub.tabs button[data-tab="start"]'),
    errs: window.__errs || [],
  }));
  console.log(`SWITCH done in ${Date.now() - t0} ms → ${info.url} title="${info.title}" rxTabs=${info.hasRxTabs} badgeTabs=${info.hasBadgeTabs}`);
  if (info.errs.length) console.log('FRAME ERRS:', info.errs.slice(0, 6));
} catch (e) {
  console.log(`FAIL  switch did not complete in 20s: ${e.message.split('\n')[0]}`);
  const info = await frame.evaluate(() => ({ url: location.href, title: document.title, errs: window.__errs || [] })).catch(() => ({ url: '?', title: '?', errs: ['frame eval failed'] }));
  console.log('frame now:', JSON.stringify(info));
}

// back-switch: Badges link inside regex page
try {
  frame = await (await frameEl.elementHandle()).contentFrame();
  const t1 = Date.now();
  await frame.click('.tools a[href="./"]');
  await frame.waitForSelector('.sub.tabs button[data-tab="start"]', { timeout: 20000 });
  console.log(`BACK-switch done in ${Date.now() - t1} ms → badges tab bar back`);
} catch (e) {
  console.log('FAIL  back-switch did not complete in 20s: ' + e.message.split('\n')[0]);
}

// Dialog geometry probe: open "Reset everything" (Start tab) inside the embed and
// measure where the dialog box lands relative to the PARENT viewport.
frame = await (await frameEl.elementHandle()).contentFrame();
await frame.click('.sub.tabs button[data-tab="start"]');
await frame.click('#btn-reset');
await frame.waitForSelector('.dlg-backdrop', { timeout: 5000 });
const geom = await frame.evaluate(() => {
  const dlg = document.querySelector('.dlg');
  const band = window.chipBand && window.chipBand();
  const r = dlg.getBoundingClientRect();
  return { dlgTopDoc: r.top + window.scrollY, dlgH: r.height, band: band && { top: band.top, h: band.height }, bodyH: document.body.scrollHeight };
});
const box = await page.locator('.badges-embed-box').boundingBox();
const parentScroll = await page.evaluate(() => window.scrollY);
const dlgTopParentView = geom.dlgTopDoc - (box.y + parentScroll) * -1 + box.y; // frame-doc top maps to parent box.y - scrollInside
// simpler: parent-visible band starts at box.y (when the box top is on screen) — compute where the dialog renders in parent coords
const dlgParentY = box.y + (geom.dlgTopDoc - 0); // box top in parent coords + doc-Y inside frame (frame starts at doc 0)
console.log('DIALOG geometry (embed):', JSON.stringify({ ...geom, parentBoxTop: Math.round(box.y), parentScroll, dlgParentViewportY: Math.round(dlgParentY - parentScroll) }));
console.log('PARENT-VISIBLE band inside frame ≈ doc-Y', Math.round(parentScroll - box.y < 0 ? 0 : 0), '→', Math.round(parentScroll - box.y + 900), `(parent viewport 900px, box top ${Math.round(box.y)}, scrolled ${Math.round(parentScroll)})`);

if (errs.length) console.log('PARENT ERRS:', errs.slice(0, 8)); else console.log('ok    zero parent console/page errors');
await browser.close();
