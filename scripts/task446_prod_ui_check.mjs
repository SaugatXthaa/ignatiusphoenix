// Task 446 — PRODUCTION verification of the dropdown overflow fix on the
// owner's reported surface (img_5372): 390px viewport, Subtitles tab, AI on,
// 6 Arabic targets, panel open → zero horizontal overflow on PROD.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(6000);
await page.locator('.legal-consent-btn').click({ timeout: 30000 });
await page.waitForTimeout(1500);
await page.locator('.topbar-hamburger').click();
await page.waitForTimeout(700);
await page.locator('.nav-item', { hasText: 'Subtitles' }).first().click();
await page.waitForTimeout(700);
await page.locator('.drawer-backdrop.is-open').click().catch(() => {});
await page.waitForTimeout(900);

// AI translation ON
await page.getByRole('switch', { name: /AI translation on\/off/i }).click();
await page.waitForTimeout(700);

const ddBox = page.locator('button.sub-dd-box').last();
await ddBox.scrollIntoViewIfNeeded();
await ddBox.click();
await page.waitForTimeout(700);
const panel = page.locator('.sub-dd-panel').last();
for (const name of ['Arabic (Saudi Arabia)', 'Arabic (Tunisia)', 'Arabic (Syria)', 'Arabic (Iraq)', 'Arabic (Jordan)', 'Arabic (Kuwait)']) {
  await panel.locator('.sub-dd-row', { hasText: name }).first().click();
  await page.waitForTimeout(140);
}
await page.waitForTimeout(600);

const m = await page.evaluate(() => ({
  vw: document.documentElement.clientWidth,
  bodySW: document.body.scrollWidth,
  docSW: document.documentElement.scrollWidth,
}));
console.log('PROD overflow check:', JSON.stringify(m), m.bodySW <= m.vw + 1 ? '→ CLEAN ✅' : '→ OVERFLOW ❌');

// close + reopen so the closed box carries the long value, then check again
await page.mouse.click(10, 300);
await page.waitForTimeout(400);
await ddBox.click();
await page.waitForTimeout(800);
const m2 = await page.evaluate(() => ({ vw: document.documentElement.clientWidth, bodySW: document.body.scrollWidth }));
console.log('PROD reopened:', JSON.stringify(m2), m2.bodySW <= m2.vw + 1 ? '→ CLEAN ✅' : '→ OVERFLOW ❌');
await page.screenshot({ path: '/tmp/render/task446_prod_fixed.png' });
await browser.close();
