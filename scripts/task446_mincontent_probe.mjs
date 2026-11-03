// Task 446 r4 — at the overflowing state, measure each descendant's
// min-content width (style.width='min-content' probe) to find the culprit.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(900);
await page.locator('.topbar-hamburger').click();
await page.waitForTimeout(500);
await page.locator('.nav-item', { hasText: 'Subtitles' }).first().click();
await page.waitForTimeout(500);
await page.locator('.drawer-backdrop.is-open').click().catch(() => {});
await page.waitForTimeout(600);
await page.getByRole('switch', { name: /AI translation on\/off/i }).click();
await page.waitForTimeout(500);
await page.locator('.sub-type-card', { hasText: 'Google Gemini' }).first().click();
await page.waitForTimeout(400);
const ddBox = page.locator('button.sub-dd-box').last();
await ddBox.scrollIntoViewIfNeeded();
await ddBox.click();
await page.waitForTimeout(500);
const panel = page.locator('.sub-dd-panel').last();
for (const name of ['Arabic (Saudi Arabia)', 'Arabic (Tunisia)', 'Arabic (Syria)', 'Arabic (Iraq)', 'Arabic (Jordan)', 'Arabic (Kuwait)']) {
  await panel.locator('.sub-dd-row', { hasText: name }).first().click();
  await page.waitForTimeout(100);
}
await page.waitForTimeout(400);

const report = await page.evaluate(() => {
  const sec = [...document.querySelectorAll('section')].find((s) => (s.textContent || '').includes('Multiple providers'));
  const out = [];
  const walk = (el) => {
    for (const n of el.children) {
      const disp = getComputedStyle(n).display;
      if (disp === 'none') continue;
      const prev = n.style.width;
      n.style.width = 'min-content';
      const mc = n.getBoundingClientRect().width;
      n.style.width = prev;
      if (mc > 391) {
        out.push({ tag: n.tagName.toLowerCase(), cls: String(n.className).slice(0, 44), inline: (n.getAttribute('style') || '').slice(0, 60), mc: Math.round(mc), text: (n.textContent || '').trim().slice(0, 44) });
      }
      walk(n);
    }
  };
  walk(sec);
  out.sort((a, b) => b.mc - a.mc);
  return out.slice(0, 20);
});
console.log(JSON.stringify(report, null, 1));
await browser.close();
