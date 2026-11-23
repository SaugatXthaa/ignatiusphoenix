// Badge editor open-flow bug hunt: /chip/ → click edit → does .xed appear?
// Console + page errors captured; DOM shape dumped on failure.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message.slice(0, 200)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 200)); });

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(4000);
console.log('title:', await page.title());
const rows = await page.$$('[class*="pack"], [class*="badge"], .row, tr');
console.log('candidate rows:', rows.length);
// find edit buttons
const btns = await page.$$('button');
console.log('buttons:', btns.length);
const labels = [];
for (const b of btns.slice(0, 25)) labels.push((await b.textContent() || '').trim().slice(0, 24));
console.log('labels:', JSON.stringify(labels));
// click the first edit-ish button
const editBtn = await page.$('button:has-text("Edit"), [class*="edit"], button[title*="dit"]');
if (!editBtn) {
  console.log('NO edit button found');
  console.log('body head:', (await page.evaluate(() => document.body.innerHTML.slice(0, 900))));
} else {
  await editBtn.click();
  await page.waitForTimeout(3000);
  const xed = await page.$('.xed');
  console.log('after click: .xed =', !!xed);
  const iframes = await page.$$('iframe');
  console.log('iframes:', iframes.length);
  for (const f of iframes) console.log('  iframe src:', (await f.getAttribute('src') || '').slice(0, 90));
}
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none');
await browser.close();
