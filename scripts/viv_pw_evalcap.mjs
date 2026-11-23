// Capture the DECRYPTED app source by wrapping global eval in an init script,
// then grep it for the HMAC secret, nonce derivation and x-cv.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36',
  viewport: { width: 1366, height: 900 }, locale: 'en-US',
});
await ctx.addInitScript(() => {
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  window.__evalSources = [];
  const origEval = window.eval;
  window.eval = function (src) {
    try {
      if (typeof src === 'string' && src.length > 1000) window.__evalSources.push(src);
    } catch { }
    return origEval(src);
  };
});

const page = await ctx.newPage();
await page.goto('https://vivarium.st/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(12000);
const meta = await page.evaluate(() => (window.__evalSources || []).map(s => s.length));
console.log('eval sources:', JSON.stringify(meta));
const srcs = await page.evaluate(() => window.__evalSources || []);
if (srcs.length) {
  const joined = srcs.join('\n/*----*/\n');
  writeFileSync('/tmp/viv_decrypted.js', joined);
  console.log('saved /tmp/viv_decrypted.js len=', joined.length);
  for (const pat of ['51e87f5e8e951aa213fe48de7478cc0bf0e06b4eaa53cd948f97afd1b5f2b596', '54d46c90b2dd', 'x-cv', 'x-sig', 'x-nonce', 'x-ts', '94092f52501e', 'hmac', 'HMAC']) {
    const i = joined.indexOf(pat);
    console.log(pat, '→', i >= 0 ? 'FOUND @' + i : 'absent');
    if (i >= 0 && (pat === 'x-sig' || pat === 'x-cv' || pat === 'hmac' || pat === 'HMAC')) {
      console.log('   ctx:', joined.slice(Math.max(0, i - 150), i + 200).replace(/\n/g, ' '));
    }
  }
}
await browser.close();
