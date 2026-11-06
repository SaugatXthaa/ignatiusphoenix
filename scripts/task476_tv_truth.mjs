// Task 476 TV/anime ground truth: capture the exact query params the site
// sends for a TV episode and an anime episode (seasonId/episodeId semantics),
// plus the decrypted payload shapes (multi-audio? dub/sub markers?).
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const mode = process.argv[2] || 'tv'; // tv | anime
const target = mode === 'anime' ? 'https://www.movy.sx/anime/loner-life-in-another-world-g9rqp' : 'https://www.movy.sx/tv/94605'; // 94605 = Arcane; anime 209867 = Frieren
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  viewport: { width: 1280, height: 800 },
});
await ctx.addInitScript(() => {
  window.__caps = [];
  const orig = JSON.parse;
  JSON.parse = function (...args) {
    try {
      if (typeof args[0] === 'string' && args[0].includes('"sources"')) window.__caps.push({ plain: args[0].slice(0, 6000) });
    } catch {}
    return orig.apply(this, args);
  };
});
const page = await ctx.newPage();
const reqs = [];
page.on('request', (r) => {
  const u = r.url();
  if (u.includes('wecollege.net') || u.includes('movy.sx/backend')) reqs.push(u);
});
page.on('response', async (r) => {
  const u = r.url();
  if (u.includes('/seed')) {
    try { console.log('SEED RESP:', (await r.json()).seed); } catch {}
  }
});
console.log('navigating', target);
await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(4500);
// find first playable episode / play button
let clicked = false;
for (const sel of ['button:has-text("Play now")', 'button:has-text("Play")', '[class*="episode"] button', '[class*="play"]']) {
  const loc = page.locator(sel).first();
  if (await loc.count().catch(() => 0)) {
    try { await loc.click({ timeout: 4000 }); clicked = true; console.log('clicked', sel); break; } catch {}
  }
}
if (!clicked) {
  const texts = await page.evaluate(() => Array.from(document.querySelectorAll('button, a')).map((e) => `${e.tagName}:${(e.textContent || '').trim().slice(0, 40)}`).filter((t) => t.length > 2).slice(0, 50));
  console.log('labels:', JSON.stringify(texts));
}
await page.waitForTimeout(10000);
console.log('--- wecollege requests ---');
for (const u of reqs.slice(0, 10)) console.log(' ', u.slice(0, 300));
const caps = await page.evaluate(() => window.__caps || []);
console.log('captures:', caps.length);
if (caps.length) {
  const fs = await import('fs');
  fs.writeFileSync(`/tmp/mv_${mode}_truth.json`, JSON.stringify({ reqs, caps }, null, 1));
  console.log('plain head:', caps[0].plain.slice(0, 400));
}
await browser.close();
