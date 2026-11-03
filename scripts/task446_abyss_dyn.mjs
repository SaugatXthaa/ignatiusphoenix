// Task 446 — abyssplayer dynamic analysis: load the embed, capture network
// requests (m3u8/mp4) and the decrypted jwplayer sources.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const embed = process.argv[2] || 'https://player.abyssplayer.com/XBBOzKBen';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'] });
const ctx = await browser.newContext({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  viewport: { width: 1280, height: 720 },
});
const page = await ctx.newPage();
const hits = [];
page.on('request', (r) => {
  const u = r.url();
  if (/\.(m3u8|mp4|ts|vtt|srt)|hls|sora|stream|master/i.test(u) && !/googlesyndication|doubleclick|morphify|modalclonism|quiahussars|decafeligibly/.test(u)) {
    hits.push({ url: u.slice(0, 220), headers: Object.fromEntries(Object.entries(r.headers()).filter(([k]) => ['referer', 'origin'].includes(k))) });
  }
});
// hook jwplayer().setup to capture decrypted sources
await page.addInitScript(() => {
  let realJW;
  Object.defineProperty(window, 'jwplayer', {
    get() { return realJW; },
    set(v) {
      realJW = function (...a) {
        const inst = v.apply(this, a);
        const origSetup = inst.setup.bind(inst);
        inst.setup = (cfg) => {
          try { window.__SOURCES__ = JSON.parse(JSON.stringify(cfg)); } catch {}
          return origSetup(cfg);
        };
        return inst;
      };
      Object.assign(realJW, v);
    },
  });
});
await page.goto(embed, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(9000);
const captured = await page.evaluate(() => window.__SOURCES__ || null).catch(() => null);
console.log('=== captured jwplayer setup config ===');
console.log(JSON.stringify(captured, null, 1)?.slice(0, 3000) || 'none');
console.log('=== network hits (', hits.length, ') ===');
for (const h of hits.slice(0, 25)) console.log(h.url, '| ref:', h.headers.referer || '-', '| origin:', h.headers.origin || '-');
await browser.close();
