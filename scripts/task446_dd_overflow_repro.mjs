// Task 446 — repro probe for the owner's overflow report (img_5372):
// "after selecting country languages its showing this … going outside of the
// box". Mobile viewport, Subtitles tab, AI translation ON, Gemini picked,
// 6 Arabic targets, panel OPEN — then measure every element whose bounding
// box crosses the layout viewport, and screenshot for the record.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(900);
// mobile: open the hamburger drawer first, then pick the tab
await page.locator('.topbar-hamburger').click();
await page.waitForTimeout(500);
await page.locator('.nav-item', { hasText: 'Subtitles' }).first().click();
await page.waitForTimeout(500);
await page.locator('.drawer-backdrop.is-open').click().catch(() => {});
await page.waitForTimeout(600);

// AI translation ON
await page.getByRole('switch', { name: /AI translation on\/off/i }).click();
await page.waitForTimeout(500);

// pick Gemini provider pill (first pill in the AI section)
const geminiPill = page.locator('.sub-type-card', { hasText: 'Google Gemini' }).first();
await geminiPill.click();
await page.waitForTimeout(400);

// open the target-languages dropdown and tick 6 Arabic entries
const ddBox = page.locator('button.sub-dd-box').last(); // the trTargets picker is the last dropdown in the card
await ddBox.scrollIntoViewIfNeeded();
await ddBox.click();
await page.waitForTimeout(500);
const panel = page.locator('.sub-dd-panel').last();
const pickNames = ['Arabic (Saudi Arabia)', 'Arabic (Tunisia)', 'Arabic (Syria)', 'Arabic (Iraq)', 'Arabic (Jordan)', 'Arabic (Kuwait)'];
for (const name of pickNames) {
  await panel.locator('.sub-dd-row', { hasText: name }).first().click();
  await page.waitForTimeout(120);
}
// close, reopen so the closed box carries the long joined value, then reopen
await page.mouse.click(10, 300);
await page.waitForTimeout(300);
await ddBox.click();
await page.waitForTimeout(600);

const report = await page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const out = { vw, scrollWidth: document.documentElement.scrollWidth, bodyScrollWidth: document.body.scrollWidth, offenders: [] };
  const all = document.querySelectorAll('*');
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
      out.offenders.push({
        tag: el.tagName.toLowerCase(),
        cls: String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).slice(0, 60),
        left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width),
        text: (el.textContent || '').trim().slice(0, 40),
      });
    }
  }
  out.offenders.sort((a, b) => b.right - a.right);
  out.offenders = out.offenders.slice(0, 25);
  return out;
});
console.log(JSON.stringify(report, null, 1));
console.log('pageErrors:', JSON.stringify(errs));

// scroll the offending card into view for a representative screenshot
await page.screenshot({ path: '/tmp/render/task446_overflow.png', fullPage: false });
await browser.close();
