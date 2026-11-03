// Task 446 r2 — origin finder: which element's own min-content forces the
// card wider than the mobile viewport, and what the ancestor chain looks like.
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

const report = await page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  // 1) ancestor chain from the provider pill grid
  const chain = [];
  let el = document.querySelector('.sub-type-grid');
  while (el && el !== document.body) {
    const r = el.getBoundingClientRect();
    chain.push({
      tag: el.tagName.toLowerCase(),
      cls: String(el.className).slice(0, 50) || '(none)',
      style: (el.getAttribute('style') || '').slice(0, 80),
      w: Math.round(r.width),
    });
    el = el.parentElement;
  }
  // 2) find ORIGINS: leaves whose own scrollWidth exceeds the viewport —
  //    i.e. elements whose own content (not children stretching) is wide.
  const origins = [];
  for (const n of document.querySelectorAll('*')) {
    const r = n.getBoundingClientRect();
    if (r.width <= 0) continue;
    const sw = n.scrollWidth;
    // candidate: own scrollWidth beyond viewport AND no child box that wide
    let childMax = 0;
    for (const c of n.children) childMax = Math.max(childMax, c.getBoundingClientRect().width);
    if (sw > vw + 1 && childMax < sw - 2) {
      origins.push({
        tag: n.tagName.toLowerCase(),
        cls: String(n.className).slice(0, 50),
        sw, w: Math.round(r.width),
        text: (n.textContent || '').trim().slice(0, 90),
      });
    }
  }
  origins.sort((a, b) => b.sw - a.sw);
  return { vw, chain, origins: origins.slice(0, 12) };
});
console.log(JSON.stringify(report, null, 1));
await browser.close();
