// Hunt 3: the stylepack studio (second editor) — open + typing + console.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 300)); });

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(3500);
const createBtn = page.locator('button:has-text("CREATE A STYLISH PACK")');
console.log('create-stylish button:', await createBtn.count());
if (await createBtn.count()) {
  await createBtn.first().click({ timeout: 8000 });
  await page.waitForTimeout(2000);
  const sheet = await page.$('.frstudio-backdrop, .frstudio');
  console.log('studio sheet open:', !!sheet);
  const frameEl = await page.$('.frstudio-frame');
  console.log('studio frame src:', (await frameEl.getAttribute('src') || '').slice(0, 60));
  await page.waitForTimeout(4000);
  const f = await frameEl.contentFrame();
  // find text inputs in the studio
  const inputs = await f.$$('input[type="text"], input[type="search"]');
  console.log('studio text inputs:', inputs.length);
  const first = f.locator('input[type="text"], input[type="search"]').first();
  if (await first.count()) {
    await first.click({ timeout: 8000 });
    await first.pressSequentially('Hunt Pack', { delay: 40 });
    const v = await first.inputValue();
    console.log('typed in studio input:', JSON.stringify(v), 'ok:', v.includes('Hunt'));
  }
}
console.log('errors:', errors.length ? errors.slice(0, 8) : 'none');
await browser.close();
