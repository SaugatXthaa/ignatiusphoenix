// Full app-drive capture: boot vivarium.st in Playwright, search Obsession,
// open the title, capture the app's own signed /api/es calls + responses +
// cookies. Then export the cookie jar for Node replay tests.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 },
  locale: 'en-US',
});
await ctx.addInitScript(() => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  window.chrome = { runtime: {} };
  Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
});

const page = await ctx.newPage();
const esCalls = [];
page.on('request', (req) => {
  if (req.url().includes('/api/es')) {
    esCalls.push({ url: req.url(), headers: req.headers(), ts: Date.now() });
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES ${res.status()} len=${body.length} :: ${body.slice(0, 160).replace(/\n/g, ' ')}`);
    } catch (e) { console.log('ES body read fail:', e.message); }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(10000);

// find the search input
const input = await page.$('input[type="text"], input[type="search"], input[placeholder]');
if (!input) {
  console.log('NO INPUT FOUND — snapshot:');
  console.log((await page.evaluate(() => document.body.innerHTML.slice(0, 1200))));
  await browser.close();
  process.exit(1);
}
await input.click();
await input.type('obsession', { delay: 100 });
await page.waitForTimeout(6000);

// click the first result if present
const card = await page.$('[class*="card"], [class*="poster"], [class*="result"], a[href*="/title"], a[href*="/watch"]');
if (card) {
  console.log('clicking first card');
  await card.click();
  await page.waitForTimeout(12000); // title page fires /api/es
} else {
  console.log('no card to click');
}

console.log('\nES calls captured:', esCalls.length);
for (const c of esCalls) {
  console.log('CALL', c.url.slice(0, 120));
  for (const k of ['x-ts', 'x-cv', 'x-nonce', 'x-sig', 'cookie']) {
    if (c.headers[k]) console.log('   ', k, '=', String(c.headers[k]).slice(0, 220));
  }
}

// export cookies
const cookies = await ctx.cookies('https://vivarium.st');
writeFileSync('/tmp/viv_cookies.json', JSON.stringify(cookies, null, 2));
console.log('cookies saved:', cookies.map(c => c.name).join(','));
await browser.close();
