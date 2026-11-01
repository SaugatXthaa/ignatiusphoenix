// Task 425 — config UI audit: drive /configure in headless Chromium at desktop
// + mobile viewports, visit every tab, collect console errors, layout
// overflows (horizontal scroll / element clipping), and screenshot each tab.
// Evidence-backed gaps only.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const out = { consoleErrors: [], pageErrors: [], tabs: {} };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => out.pageErrors.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(3500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(1500);


const TABS = ['overview', 'sources', 'filtering', 'formatter', 'playback', 'subtitles', 'themes', 'status', 'account'];
for (const tab of TABS) {
  const info = { found: false, horizOverflow: null, clipped: [] };
  try {
    const label = tab.charAt(0).toUpperCase() + tab.slice(1);
    const btn = page.locator('.nav-item', { hasText: label }).first();
    info.found = (await btn.count()) > 0;
    if (info.found) {
      await btn.click();
      await page.waitForTimeout(900);
      info.horizOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      // elements overflowing the viewport horizontally (real clipping candidates)
      info.clipped = await page.evaluate(() => {
        const bad = [];
        const vw = document.documentElement.clientWidth;
        for (const el of document.querySelectorAll('button, input, select, h1, h2, h3, p, td, th')) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > vw + 8 || r.left < -8)) {
            bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} right=${Math.round(r.right)} text=${(el.textContent || '').trim().slice(0, 40)}`);
            if (bad.length >= 6) break;
          }
        }
        return bad;
      });
      await page.screenshot({ path: `/tmp/ui_${tab}.png`, fullPage: false });
    }
  } catch (e) { info.error = String(e).slice(0, 120); }
  out.tabs[tab] = info;
}

// mobile viewport pass on the Subtitles tab (the active work surface)
const mob = await ctx.browser().newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mpage = await mob.newPage();
mpage.on('pageerror', (e) => out.pageErrors.push('mobile: ' + String(e).slice(0, 160)));
await mpage.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await mpage.waitForTimeout(3500);
await mpage.locator('.legal-consent-btn').click({ timeout: 15000 });
await mpage.waitForTimeout(1500);

try {
  await mpage.locator(".nav-item", { hasText: "Subtitles" }).first().click();
  await mpage.waitForTimeout(900);
  out.mobileSubtitles = await mpage.evaluate(() => ({
    horizOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    clipped: (() => {
      const bad = []; const vw = document.documentElement.clientWidth;
      for (const el of document.querySelectorAll('button, input, select, p, label')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 8 || r.left < -8)) { bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} right=${Math.round(r.right)}`); if (bad.length >= 6) break; }
      }
      return bad;
    })(),
  }));
  await mpage.screenshot({ path: '/tmp/ui_mobile_subtitles.png' });
} catch (e) { out.mobileSubtitles = { error: String(e).slice(0, 120) }; }

console.log(JSON.stringify(out, null, 1));
await browser.close();
