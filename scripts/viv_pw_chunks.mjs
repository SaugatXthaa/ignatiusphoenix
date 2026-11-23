// Collect every JS chunk the site loads during boot, grep each for the
// signing constants (x-cv value, old/new HMAC secret, nonce derivation).
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });

const page = await ctx.newPage();
const jsBodies = [];
page.on('response', async (res) => {
  const u = res.url();
  if (u.endsWith('.js') || u.includes('/_next/static/chunks/') || u.includes('static/')) {
    try {
      const body = await res.text();
      jsBodies.push({ url: u, len: body.length, body });
    } catch { }
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(14000);
console.log('captured', jsBodies.length, 'static bodies, total KB:', Math.round(jsBodies.reduce((a, b) => a + b.len, 0) / 1024));

const pats = {
  oldSecret: '51e87f5e8e951aa213fe48de7478cc0bf0e06b4eaa53cd948f97afd1b5f2b596',
  oldCv: '94092f52501e',
  liveCv: '54d46c90b2dd',
  xcv: 'x-cv', xsig: 'x-sig', xnonce: 'x-nonce', xts: 'x-ts',
  hmacKey: '6af5200a03de9a234734d3ef385c84490dc4164881e408450b6c35973803bded',
};
for (const b of jsBodies) {
  const hits = Object.entries(pats).filter(([p, v]) => b.body.includes(v)).map(([p]) => p);
  if (hits.length) console.log(b.url.slice(b.url.lastIndexOf('/') + 1, b.url.lastIndexOf('/') + 60), b.len + 'B →', hits.join(','));
}
writeFileSync('/tmp/viv_chunks.json', JSON.stringify(jsBodies.map(b => ({ url: b.url, len: b.len })), null, 2));
// save the full bodies for offline grep
writeFileSync('/tmp/viv_bodies.txt', jsBodies.map(b => `/* ==== ${b.url} (${b.len}) ==== */\n` + b.body).join('\n'));
console.log('full bodies → /tmp/viv_bodies.txt');
await browser.close();
