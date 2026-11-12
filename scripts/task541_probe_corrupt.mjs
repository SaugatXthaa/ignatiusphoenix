import { chromium } from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.goto('http://127.0.0.1:7788/chip/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => {
  localStorage.setItem('chip:v1', JSON.stringify({ v: 1, groups: [], badges: [], titles: null, mode: 'text' }));
  Storage.prototype.setItem = function () {};
});
await page.reload({ waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1500));
const st = await page.evaluate(() => ({
  grpInner: !!document.querySelector('#catalog .grp-inner'),
  grp: !!document.querySelector('#catalog .grp'),
  banner: document.querySelector('#chip-banner')?.textContent || null,
  stored: localStorage.getItem('chip:v1')?.slice(0, 120),
}));
console.log(JSON.stringify(st, null, 1));
console.log('errs:', errs.slice(0, 5));
await browser.close();
