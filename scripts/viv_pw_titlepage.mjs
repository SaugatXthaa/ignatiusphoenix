// Navigate the discovered title-page shape for Obsession 1339713 and capture
// the app's own /api/es request + response + cookies for Node replay tests.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
let esInfo = null;
page.on('request', (req) => {
  if (req.url().includes('/api/es')) {
    esInfo = { url: req.url(), headers: req.headers(), at: Date.now() };
    console.log('ES REQ:', req.url().slice(0, 140));
    const h = req.headers();
    for (const k of ['x-ts', 'x-cv', 'x-nonce', 'x-sig']) console.log('   ', k, '=', String(h[k] || '').slice(0, 90));
    console.log('    cookie =', String(h['cookie'] || '').slice(0, 220));
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES RESP ${res.status()} len=${body.length}`);
      console.log('   head:', body.slice(0, 300).replace(/\n/g, ' '));
      writeFileSync('/tmp/viv_es_body.txt', body);
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
await page.evaluate(() => { const s = document.querySelector('div[class*="DiscordInvite"]'); if (s) s.remove(); });

await page.goto('https://vivarium.st/m/watch-1339713?w=1', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(12000);
console.log('landed:', page.url(), 'es captured:', !!esInfo);

// if no ES yet, click any visible play control on the title page
if (!esInfo) {
  const btn = await page.$('button[class*="play"], button[class*="Play"], [class*="playBtn"]');
  if (btn) {
    console.log('clicking title-page play');
    await btn.click({ force: true }).catch(() => { });
    await page.waitForTimeout(12000);
  } else {
    console.log('no play control found; buttons:', await page.evaluate(() => [...document.querySelectorAll('button')].slice(0, 12).map(b => b.className.toString().slice(0, 40) + '|' + (b.textContent || '').trim().slice(0, 16))));
  }
}
console.log('es captured:', !!esInfo);
const cookies = await ctx.cookies('https://vivarium.st');
writeFileSync('/tmp/viv_cookies.json', JSON.stringify(cookies, null, 2));
if (esInfo) writeFileSync('/tmp/viv_es_req.json', JSON.stringify(esInfo, null, 2));
console.log('cookies:', cookies.map(c => c.name).join(','));
await browser.close();
