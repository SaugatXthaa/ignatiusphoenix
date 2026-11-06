// Task 476 ground-truth capture: run movy.sx in a real browser, hook
// JSON.parse to capture the decrypted sources payload alongside the raw
// encrypted response and the seed param — a perfect (seed, body, plain) triple.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  viewport: { width: 1280, height: 800 },
});
await ctx.addInitScript(() => {
  window.__captures = [];
  const orig = JSON.parse;
  JSON.parse = function (...args) {
    try {
      if (typeof args[0] === 'string' && args[0].includes('"sources"')) {
        window.__captures.push({ plain: args[0].slice(0, 4000) });
      }
    } catch {}
    return orig.apply(this, args);
  };
});
const page = await ctx.newPage();
const raw = { seed: null, body: null, url: null };
page.on('response', async (r) => {
  const u = r.url();
  try {
    if (u.includes('api.wecollege.net/seed')) {
      raw.seed = (await r.json()).seed;
    } else if (u.includes('/sources')) {
      raw.url = u;
      raw.body = await r.text();
    }
  } catch {}
});
console.log('navigating…');
await page.goto('https://www.movy.sx/movie/272', { waitUntil: 'domcontentloaded', timeout: 60000 });
// find and click the play button
await page.waitForTimeout(4000);
const btns = await page.locator('button, a').all();
console.log('buttons:', btns.length);
let clicked = false;
for (const sel of ['button:has-text("Play now")', 'button:has-text("Play")', '[class*="play"]']) {
  const loc = page.locator(sel).first();
  if (await loc.count().catch(() => 0)) {
    try { await loc.click({ timeout: 5000 }); clicked = true; console.log('clicked', sel); break; } catch {}
  }
}
if (!clicked) {
  // dump candidate texts
  const texts = await page.evaluate(() => Array.from(document.querySelectorAll('button, a')).map((e) => e.textContent?.trim()).filter(Boolean).slice(0, 40));
  console.log('candidate labels:', texts);
}
await page.waitForTimeout(9000);
const caps = await page.evaluate(() => window.__captures || []);
console.log('captures:', caps.length, 'seed:', raw.seed, 'body len:', raw.body?.length);
if (caps.length) {
  const fs = await import('fs');
  fs.writeFileSync('/tmp/mv_triple.json', JSON.stringify({ seed: raw.seed, url: raw.url, body: raw.body, plain: caps[0].plain }, null, 1));
  console.log('TRIPLE SAVED. plain head:', caps[0].plain.slice(0, 200));
} else if (raw.body) {
  const fs = await import('fs');
  fs.writeFileSync('/tmp/mv_triple.json', JSON.stringify({ seed: raw.seed, url: raw.url, body: raw.body, plain: null }, null, 1));
  console.log('body saved, no plain captured');
}
await browser.close();
