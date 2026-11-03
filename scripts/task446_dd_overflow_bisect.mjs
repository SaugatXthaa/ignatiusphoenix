// Task 446 r3 — bisect the trigger: measure overflow after each interaction
// step (AI toggle → pill click → 1 pick → 6 picks → close → reopen).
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

const measure = (label) => page.evaluate((lbl) => {
  const vw = document.documentElement.clientWidth;
  const wide = [];
  for (const n of document.querySelectorAll('.main-col *')) {
    const r = n.getBoundingClientRect();
    if (r.width > 0 && r.right > vw + 1) {
      wide.push({ tag: n.tagName.toLowerCase(), cls: String(n.className).slice(0, 40), right: Math.round(r.right), w: Math.round(r.width), text: (n.textContent || '').trim().slice(0, 36) });
    }
  }
  wide.sort((a, b) => b.right - a.right);
  return { label: lbl, vw, bodySW: document.body.scrollWidth, top: wide.slice(0, 6) };
}, label);

// AI translation ON
await page.getByRole('switch', { name: /AI translation on\/off/i }).click();
await page.waitForTimeout(500);
console.log(JSON.stringify(await measure('after AI toggle'), null, 1));

// click Gemini pill
await page.locator('.sub-type-card', { hasText: 'Google Gemini' }).first().click();
await page.waitForTimeout(400);
console.log(JSON.stringify(await measure('after Gemini pill'), null, 1));

// open target dropdown
const ddBox = page.locator('button.sub-dd-box').last();
await ddBox.scrollIntoViewIfNeeded();
await ddBox.click();
await page.waitForTimeout(500);
console.log(JSON.stringify(await measure('panel open, 0 picks'), null, 1));

// pick 1 language
const panel = page.locator('.sub-dd-panel').last();
await panel.locator('.sub-dd-row', { hasText: 'Arabic (Saudi Arabia)' }).first().click();
await page.waitForTimeout(300);
console.log(JSON.stringify(await measure('panel open, 1 pick'), null, 1));

// pick to 6
for (const name of ['Arabic (Tunisia)', 'Arabic (Syria)', 'Arabic (Iraq)', 'Arabic (Jordan)', 'Arabic (Kuwait)']) {
  await panel.locator('.sub-dd-row', { hasText: name }).first().click();
  await page.waitForTimeout(120);
}
console.log(JSON.stringify(await measure('panel open, 6 picks'), null, 1));

// close panel
await page.mouse.click(10, 300);
await page.waitForTimeout(400);
console.log(JSON.stringify(await measure('panel closed, 6 picks'), null, 1));

// reopen
await ddBox.click();
await page.waitForTimeout(600);
console.log(JSON.stringify(await measure('panel reopened'), null, 1));
await page.screenshot({ path: '/tmp/render/task446_bisect.png' });
await browser.close();
