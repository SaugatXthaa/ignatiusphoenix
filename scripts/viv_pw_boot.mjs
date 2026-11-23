// Vivarium live-boot capture with Playwright: patch webdriver, load the site,
// let the anti-tamper loader boot, then search a title and capture the signed
// /api/es request headers (x-cv, x-ts, x-sig, x-nonce) + response.
import { chromium } from 'playwright';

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
const apiCalls = [];
page.on('request', (req) => {
  const u = req.url();
  if (u.includes('/api/')) {
    apiCalls.push({ url: u, headers: req.headers(), method: req.method() });
  }
});
page.on('response', async (res) => {
  const u = res.url();
  if (u.includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES RESPONSE ${res.status()} len=${body.length} head=${body.slice(0, 200)}`);
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
const state = await page.evaluate(() => ({
  nextChildren: (document.getElementById('__next') || {}).childElementCount,
  bodyLen: document.body.innerHTML.length,
  scripts: performance.getEntriesByType('resource').filter(r => r.name.includes('.js')).length,
}));
console.log('boot state:', JSON.stringify(state));
console.log('api calls so far:', apiCalls.length);

// Try typing a search if an input exists
const input = await page.$('input');
if (input) {
  await input.type('Obsession', { delay: 120 });
  await page.waitForTimeout(9000);
  console.log('after search, api calls:', apiCalls.length);
}

for (const c of apiCalls) {
  const h = c.headers || {};
  console.log('CALL', c.method, c.url.slice(0, 90));
  for (const k of ['x-ts', 'x-cv', 'x-nonce', 'x-sig', 'user-agent', 'referer', 'cookie']) {
    if (h[k]) console.log('   ', k, '=', String(h[k]).slice(0, 90));
  }
}
await browser.close();
