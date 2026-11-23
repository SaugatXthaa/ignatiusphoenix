// Click the hero Play button on the homepage, follow to the title page, watch
// the ES call shape + response. Then reuse the URL shape for Obsession.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
let esCount = 0;
page.on('request', (req) => {
  const u = req.url();
  if (u.includes('/api/')) console.log('REQ', req.method(), u.slice(0, 120));
  if (u.includes('/api/es')) {
    esCount++;
    const h = req.headers();
    console.log('   x-cv=', h['x-cv'], 'x-ts=', h['x-ts'], 'x-nonce=', String(h['x-nonce'] || '').slice(0, 24), 'x-sig=', String(h['x-sig'] || '').slice(0, 20) + '…');
    console.log('   cookie=', String(h['cookie'] || '').slice(0, 160));
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES RESP ${res.status()} len=${body.length} :: ${body.slice(0, 200).replace(/\n/g, ' ')}`);
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(10000);
// dismiss the Discord invite dialog FIRST (remove scrim before any other click)
const removed = await page.evaluate(() => {
  const s = document.querySelector('div[class*="DiscordInvite"]');
  if (s) { s.remove(); return true; }
  return false;
});
console.log('discord scrim removed:', removed);
await page.waitForTimeout(1500);
console.log('url now:', page.url());
// find the play button anywhere (hero may re-render)
await page.waitForSelector('button[class*="playBtn"]', { timeout: 20000 }).catch(() => { });
const play = await page.$('button[class*="playBtn"]');
if (!play) {
  console.log('no play button — page shape:');
  const shape = await page.evaluate(() => [...document.querySelectorAll('button')].slice(0, 15).map(b => b.className + '|' + (b.textContent || '').trim().slice(0, 20)));
  console.log(JSON.stringify(shape, null, 1));
  process.exit(1);
}
await play.click({ force: true });
console.log('clicked Play');
await page.waitForTimeout(15000);
console.log('landed url:', page.url());
console.log('es count:', esCount);
const cookies = await ctx.cookies('https://vivarium.st');
writeFileSync('/tmp/viv_cookies.json', JSON.stringify(cookies, null, 2));
await browser.close();
