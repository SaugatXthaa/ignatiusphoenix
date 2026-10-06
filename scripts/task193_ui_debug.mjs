// Task 193b: prod UI e2e debug — capture network + card message on account create
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });
page.on('response', async (r) => {
  if (r.url().includes('/api/config/')) {
    let body = '';
    try { body = (await r.text()).slice(0, 200); } catch {}
    console.log(`[net] ${r.request().method()} ${r.url().replace(BASE, '')} → ${r.status()} ${body}`);
  }
});

await page.addInitScript(() => {
  localStorage.setItem('phoenix-config', JSON.stringify({
    selectedSources: { solo: true, castle: true },
    selectedQualities: { res_1080: true, res_720: true },
    subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
    groupBy: 'none', sortBy: 'quality', providerOrder: ['solo', 'castle'],
    maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
  }));
  localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'v1', name: 'Profile 1', config: JSON.parse(localStorage.getItem('phoenix-config')), at: 1700000000000 }]));
  localStorage.setItem('phoenix-active-version', 'v1');
});

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('input[aria-label="Account password"]', { timeout: 30000 });
const pw = 'task193pass' + Math.random().toString(36).slice(2, 6);
await page.fill('input[aria-label="Account password"]', pw);
const btn = page.locator('button:has-text("Create account")');
console.log('button visible:', await btn.isVisible(), 'enabled:', await btn.isEnabled());
await btn.click();
// poll for authed state up to 30s
let authed = false;
for (let i = 0; i < 15; i++) {
  await page.waitForTimeout(2000);
  authed = (await page.evaluate(() => document.body.innerText.includes('Signed in')));
  if (authed) break;
}
const msg = await page.evaluate(() => {
  const t = document.body.innerText;
  const m = t.match(/(Account saved[^\n]*|Save failed[^\n]*|Password must[^\n]*)/);
  return m ? m[0] : '(no account message)';
});
console.log('authed:', authed, '| message:', msg);
console.log('ERRORS:', errs.slice(0, 4).join(' || ') || 'none');
await browser.close();
