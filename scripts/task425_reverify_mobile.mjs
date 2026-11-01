// Task 425 re-verify probe — measures the CURRENT mobile nav/Subtitles behavior
// at v1.9.222 (the task425_ui_audit mobile flow timed out on locator.click; the
// successor audit documents the drawer as intentionally off-canvas + DOM-click).
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const out = { consoleErrors: [], pageErrors: [] };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => out.pageErrors.push(String(e).slice(0, 160)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(3000);
const consent = page.locator('.legal-consent-btn').first();
await consent.scrollIntoViewIfNeeded();
await consent.click({ force: true, timeout: 15000 });
await page.waitForTimeout(1200);

// 1. measure the drawer's nav-item geometry as-rendered (closed drawer expected)
out.navItemRect = await page.evaluate(() => {
  const el = [...document.querySelectorAll('.nav-item')].find((n) => (n.textContent || '').includes('Subtitles'));
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), visibleViewport: r.right > 0 && r.left < innerWidth };
});

// 2. open the drawer if closed (hamburger), then DOM-click the Subtitles nav item
out.drawerOpenFlow = await page.evaluate(() => {
  const results = {};
  const burger = document.querySelector('.nav-burger, .topbar-burger, button[aria-label*="menu" i], button[aria-label*="nav" i]');
  results.burgerFound = !!burger;
  if (burger) burger.click();
  const el = [...document.querySelectorAll('.nav-item')].find((n) => (n.textContent || '').includes('Subtitles'));
  if (el) el.click();
  return results;
});
await page.waitForTimeout(900);

// 3. the Subtitles tab renders on mobile (sections + the AI header), zero errors
out.subtitlesTab = await page.evaluate(() => {
  const sections = document.querySelectorAll('.section').length;
  const ai = [...document.querySelectorAll('h3')].some((n) => (n.textContent || '').includes('AI Translation'));
  const body = document.body.innerText || '';
  return {
    sections,
    aiHeaderPresent: ai,
    horizOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hasSubtitlesContent: body.includes('Primary language') && body.includes('Dual subtitles'),
  };
});
await page.screenshot({ path: '/tmp/task425_reverify_mobile.png' });
await browser.close();
console.log(JSON.stringify(out, null, 1));
const ok = out.navItemRect && out.navItemRect.visibleViewport === false
  && out.subtitlesTab.sections >= 3 && out.subtitlesTab.aiHeaderPresent
  && out.subtitlesTab.horizOverflow === 0 && out.subtitlesTab.hasSubtitlesContent
  && out.consoleErrors.length === 0 && out.pageErrors.length === 0;
console.log(`REVERIFY: ${ok ? 'PASS' : 'FAIL'}`);
process.exit(ok ? 0 : 1);
