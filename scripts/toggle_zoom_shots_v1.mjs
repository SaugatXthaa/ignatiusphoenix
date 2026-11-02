// Task 436 — zoomed element shots of the new switches (deviceScaleFactor 3).
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7163';
const OUT = '/tmp/render';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 3 });
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(1200);

const nav = page.locator('.nav-item', { hasText: 'Subtitles' }).first();
await nav.click();
await page.waitForTimeout(900);

const sw = page.locator('.switch').first();
await sw.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await sw.screenshot({ path: `${OUT}/zoom_switch_dark_off.png` });
await sw.click(); await page.waitForTimeout(400);
await sw.screenshot({ path: `${OUT}/zoom_switch_dark_on.png` });
await sw.click(); await page.waitForTimeout(200);

// hover state (thumb raised further)
await sw.hover(); await page.waitForTimeout(400);
await sw.screenshot({ path: `${OUT}/zoom_switch_dark_hover.png` });

// light theme — via the REAL Themes-tab control (the look engine re-asserts
// data-theme every 4s, so a raw dataset write gets reverted)
await page.locator('.nav-item', { hasText: 'Themes' }).first().click();
await page.waitForTimeout(700);
let lightClicked = false;
const snowCard = page.locator('button, [role="button"], .thm', { hasText: /Snow white/i }).first();
if (await snowCard.isVisible().catch(() => false)) { await snowCard.click(); lightClicked = true; }
console.log(`light control clicked: ${lightClicked}`);
await page.waitForTimeout(600);
await page.locator('.nav-item', { hasText: 'Subtitles' }).first().click();
await page.waitForTimeout(800);
await sw.screenshot({ path: `${OUT}/zoom_switch_light_off.png` });
const tone = await page.evaluate(() => document.documentElement.dataset.theme);
console.log(`data-theme now: ${tone}`);
await sw.click(); await page.waitForTimeout(400);
await sw.screenshot({ path: `${OUT}/zoom_switch_light_on.png` });
await sw.click();

// .toggle-switch variant: iterate tabs
await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
let ts = null;
const navCount = await page.locator('.nav-item').count();
for (let i = 0; i < navCount && !ts; i++) {
  const t = page.locator('.nav-item').nth(i);
  await t.click().catch(() => {});
  await page.waitForTimeout(600);
  const locs = page.locator('.toggle-switch');
  const n = await locs.count();
  for (let j = 0; j < n; j++) {
    if (await locs.nth(j).isVisible().catch(() => false)) { ts = locs.nth(j); break; }
  }
}
if (ts) {
  await ts.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  await ts.screenshot({ path: `${OUT}/zoom_toggle_dark_off.png` });
  await ts.click(); await page.waitForTimeout(400);
  await ts.screenshot({ path: `${OUT}/zoom_toggle_dark_on.png` });
  await ts.click();
  console.log('toggle-switch zoomed');
} else console.log('no toggle-switch found');

await browser.close();
console.log('DONE');
