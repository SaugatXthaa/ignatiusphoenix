// Task 622 — capture the COMPLETE /api/es request headers from the live app
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
let esHeaders = null;
page.on('request', (req) => {
  if (req.url().includes('/api/es') && !esHeaders) {
    esHeaders = { url: req.url(), headers: req.headers() };
    console.log('ES REQ FULL:', req.url());
    writeFileSync('/tmp/viv_es_headers.json', JSON.stringify(esHeaders, null, 2));
    console.log('saved /tmp/viv_es_headers.json');
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
await page.evaluate(() => { const s = document.querySelector('div[class*="DiscordInvite"]'); if (s) s.remove(); });
await page.waitForSelector('button[class*="playBtn"]', { timeout: 15000 }).catch(() => {});
let play = await page.$('button[class*="playBtn"]');
for (let i = 0; i < 4 && !play; i++) { await page.waitForTimeout(2000); play = await page.$('button[class*="playBtn"]'); }
if (play) { await play.click({ force: true, timeout: 8000 }).catch(() => {}); await page.waitForTimeout(6000); }
await browser.close();
console.log(esHeaders ? 'captured' : 'NOT captured');
process.exit(0);
