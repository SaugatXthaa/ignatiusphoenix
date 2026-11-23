// Full UI flow: hero Play → title page → find and click the player play →
// capture /api/es + response. Print the title page's clickable shape.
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
    console.log('    cookie =', String(h['cookie'] || '').slice(0, 240));
  }
});
page.on('response', async (res) => {
  if (res.url().includes('/api/es')) {
    try {
      const body = await res.text();
      console.log(`ES RESP ${res.status()} len=${body.length}`);
      console.log('   head:', body.slice(0, 400).replace(/\n/g, ' '));
      writeFileSync('/tmp/viv_es_body.txt', body);
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
await page.evaluate(() => { const s = document.querySelector('div[class*="DiscordInvite"]'); if (s) s.remove(); });
await page.waitForSelector('button[class*="playBtn"]', { timeout: 15000 }).catch(() => { });
let play = await page.$('button[class*="playBtn"]');
for (let i = 0; i < 4 && !play; i++) {
  await page.waitForTimeout(3000);
  play = await page.$('button[class*="playBtn"]');
}
if (!play) { console.log('no hero play button after retries'); process.exit(1); }
await play.click({ force: true });
console.log('clicked hero Play');
await page.waitForTimeout(9000);
console.log('landed:', page.url());

// dump clickable shape of the title page
const shape = await page.evaluate(() => {
  const els = [...document.querySelectorAll('button, [role=button], [class*="play" i], [class*="Play" i]')];
  return els.slice(0, 30).map(e => e.tagName + ' cls=' + String(e.className).slice(0, 55) + ' txt=' + (e.textContent || '').trim().slice(0, 20));
});
console.log('title-page clickables:');
for (const s of shape) console.log('  ', s);

// click the most promising: anything with 'play' in class/text
const target = await page.$('[class*="play" i]:not(button[class*="playBtn"])') || await page.$('button[class*="play" i]');
if (target) {
  console.log('clicking candidate');
  await target.click({ force: true }).catch((e) => console.log('click fail:', e.message.slice(0, 80)));
  await page.waitForTimeout(12000);
}
console.log('es captured:', !!esInfo);
const cookies = await ctx.cookies('https://vivarium.st');
writeFileSync('/tmp/viv_cookies.json', JSON.stringify(cookies, null, 2));
if (esInfo) writeFileSync('/tmp/viv_es_req.json', JSON.stringify(esInfo, null, 2));
await browser.close();
