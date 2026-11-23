// Hook crypto.subtle.importKey inside the booted page to capture the LIVE
// HMAC signing key bytes; correlate with the ES calls that follow.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  window.__importedKeys = [];
  const orig = crypto.subtle.importKey.bind(crypto.subtle);
  crypto.subtle.importKey = function (fmt, keyData, alg, extractable, usages) {
    try {
      let hex = '';
      if (fmt === 'raw' && keyData && keyData.length) {
        const u8 = new Uint8Array(keyData.buffer || keyData);
        for (const b of u8) hex += b.toString(16).padStart(2, '0');
        window.__importedKeys.push({ alg: String(alg && alg.name || alg), usages: String(usages), hex, at: Date.now() });
      } else {
        window.__importedKeys.push({ alg: String(alg && alg.name || alg), usages: String(usages), fmt, at: Date.now() });
      }
    } catch (e) { }
    return orig(fmt, keyData, alg, extractable, usages);
  };
});

const page = await ctx.newPage();
let esHeaders = [];
page.on('request', (req) => {
  if (req.url().includes('/api/')) {
    const h = req.headers();
    if (h['x-sig']) esHeaders.push({ url: req.url(), ts: h['x-ts'], cv: h['x-cv'], nonce: h['x-nonce'], sig: h['x-sig'], at: Date.now() });
  }
});

await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(9000);
await page.evaluate(() => { const s = document.querySelector('div[class*="DiscordInvite"]'); if (s) s.remove(); });
await page.waitForSelector('button[class*="playBtn"]', { timeout: 15000 }).catch(() => { });
const play = await page.$('button[class*="playBtn"]');
for (let i = 0; i < 4 && !play; i++) { await page.waitForTimeout(3000); }
if (play) { await play.click({ force: true }); await page.waitForTimeout(6000); }

const keys = await page.evaluate(() => window.__importedKeys || []);
console.log('imported keys:', keys.length);
for (const k of keys) {
  console.log(`  alg=${k.alg} usages=${k.usages} fmt=${k.fmt || 'raw'} len=${(k.hex || '').length / 2} hex=${(k.hex || '').slice(0, 64)}${(k.hex || '').length > 64 ? '…' : ''} at=+${k.at}`);
}
console.log('signed calls:', esHeaders.length);
for (const c of esHeaders.slice(0, 6)) {
  console.log('  ', c.url.replace('https://vivarium.st', '').slice(0, 60), 'ts=' + c.ts, 'cv=' + c.cv, 'nonce=' + String(c.nonce || '').slice(0, 22) + '…', 'at=+' + c.at);
}
writeFileSync('/tmp/viv_keys.json', JSON.stringify({ keys, esHeaders }, null, 2));
await browser.close();
