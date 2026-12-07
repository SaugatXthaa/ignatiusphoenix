// Task 664: capture the vivarium PLAY flow — click a catalog card's Play and
// record every /api/* call (method, path, headers, postData, response head).
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
const calls = [];
page.on('request', (req) => {
  const u = req.url();
  if (u.startsWith('https://vivarium.st/api/')) {
    const h = req.headers();
    calls.push({ method: req.method(), path: u.replace('https://vivarium.st', ''), ts: h['x-ts'] || '', cv: h['x-cv'] || '', nonce: h['x-nonce'] || '', sig: h['x-sig'] || '', post: (req.postData() || '').slice(0, 300) });
  }
});
page.on('response', async (res) => {
  const c = calls.find((x) => x.path === res.url().replace('https://vivarium.st', '') && !x.st);
  if (c) { c.st = res.status(); try { c.respHead = (await res.text()).slice(0, 220); } catch {} }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
const t0 = calls.length;

// find the real Play button (body text had "Play") and click it
const clicked = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button, a, [role="button"]'));
  const play = btns.find((b) => (b.innerText || '').trim().toLowerCase() === 'play');
  if (play) { play.click(); return play.outerHTML.slice(0, 200); }
  return null;
});
console.log('clicked play:', clicked);
await page.waitForTimeout(12000);
const newCalls = calls.slice(t0);
console.log('calls during play flow:', newCalls.length);
for (const c of newCalls.slice(0, 25)) {
  console.log(' ', c.method, c.path.slice(0, 80), 'st=' + (c.st || '?'), 'post=' + (c.post ? c.post.slice(0, 120) : '-'));
  if (c.respHead) console.log('     resp:', c.respHead.slice(0, 180).replace(/\n/g, ' '));
}
writeFileSync('/tmp/viv664_playflow.json', JSON.stringify(newCalls, null, 2));
await browser.close();
