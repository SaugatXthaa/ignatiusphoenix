// Find the title-page URL shape that fires /api/es for a TMDB id, and capture
// the app's own successful signed ES call + cookies.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
let lastEs = null;
page.on('request', (req) => {
  if (req.url().includes('/api/es')) {
    lastEs = { url: req.url(), headers: req.headers(), at: Date.now() };
    console.log('ES REQ:', req.url().slice(0, 130));
    const h = req.headers();
    for (const k of ['x-ts', 'x-cv', 'x-nonce', 'x-sig']) console.log('  ', k, '=', String(h[k] || '').slice(0, 80));
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES RESP ${res.status()} len=${body.length} :: ${body.slice(0, 220).replace(/\n/g, ' ')}`);
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);

const candidates = [
  '/watch/movie/1339713',
  '/title/movie/1339713',
  '/movie/1339713',
  '/watch/1339713',
  '/browse/movie?id=1339713',
  '/search?q=obsession',
  '/search/obsession',
];
for (const path of candidates) {
  if (lastEs) break;
  console.log('trying', path);
  try {
    await page.goto('https://vivarium.st' + path, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(7000);
    console.log('  landed:', page.url(), 'es:', !!lastEs);
  } catch (e) { console.log('  nav fail:', e.message.slice(0, 80)); }
}

const cookies = await ctx.cookies('https://vivarium.st');
writeFileSync('/tmp/viv_cookies.json', JSON.stringify(cookies, null, 2));
console.log('cookies:', cookies.map(c => c.name).join(','));
if (lastEs) {
  writeFileSync('/tmp/viv_last_es.json', JSON.stringify(lastEs, null, 2));
  console.log('last ES saved');
}
await browser.close();
