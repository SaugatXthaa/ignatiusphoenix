// Task 436 — targeted visual check of the upgraded toggle (uiverse look).
// Expects a server on :7163. Captures both switch classes off/on, dark +
// light themes (light via data-theme override — tests the var mapping).
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7163';
const OUT = '/tmp/render';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(1200);

async function snap(name, sel) {
  await page.waitForTimeout(300);
  const locs = page.locator(sel);
  const n = await locs.count();
  for (let i = 0; i < n; i++) {
    const el = locs.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const box = await el.boundingBox();
    if (!box) continue;
    const vp = page.viewportSize();
    const x = Math.max(0, Math.min(box.x - 170, vp.width - 350));
    const y = Math.max(0, Math.min(box.y - 38, vp.height - 106));
    await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x, y, width: Math.min(350, vp.width), height: Math.min(106, vp.height) } });
    return el;
  }
  return null;
}

async function gotoTab(name) {
  const t = page.locator('.nav-item', { hasText: name }).first();
  if (await t.isVisible().catch(() => false)) { await t.click(); await page.waitForTimeout(900); return true; }
  return false;
}

// Subtitles tab: .switch (providers on/off etc.)
await gotoTab('Subtitles');
const sw = await snap('switch_dark_off', '.switch');
if (sw) {
  await sw.click(); await page.waitForTimeout(350);
  {
    const vp = page.viewportSize();
    const b = await sw.boundingBox();
    const x = Math.max(0, Math.min(b.x - 170, vp.width - 350));
    const y = Math.max(0, Math.min(b.y - 38, vp.height - 106));
    await page.screenshot({ path: `${OUT}/switch_dark_on.png`, clip: { x, y, width: 350, height: 106 } });
  }
  await sw.click(); await page.waitForTimeout(250);
  console.log('switch dark captured');
} else console.log('NO .switch on Subtitles');

// a .toggle-switch: iterate ALL nav tabs until one is visible
let ts = null;
const navCount = await page.locator('.nav-item').count();
console.log(`nav items: ${navCount}`);
for (let i = 0; i < navCount && !ts; i++) {
  const t = page.locator('.nav-item').nth(i);
  const label = (await t.textContent().catch(() => '')) || '';
  await t.click().catch(() => {});
  await page.waitForTimeout(700);
  ts = await snap(`toggle_dark_off`, '.toggle-switch');
  if (ts) console.log(`toggle-switch found on tab "${label.trim().slice(0, 24)}"`);
}
if (ts) {
  await ts.click(); await page.waitForTimeout(350);
  {
    const vp = page.viewportSize();
    const b = await ts.boundingBox();
    const x = Math.max(0, Math.min(b.x - 170, vp.width - 350));
    const y = Math.max(0, Math.min(b.y - 38, vp.height - 106));
    await page.screenshot({ path: `${OUT}/toggle_dark_on.png`, clip: { x, y, width: 350, height: 106 } });
  }
  await ts.click(); await page.waitForTimeout(250);
} else console.log('NO .toggle-switch found on tried tabs');

// light theme mapping
await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
await page.waitForTimeout(500);
await gotoTab('Subtitles');
const swl = await snap('switch_light_off', '.switch');
if (swl) console.log('switch light captured'); else console.log('NO .switch light');

await browser.close();
console.log('DONE');
