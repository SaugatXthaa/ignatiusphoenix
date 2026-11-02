// Task 437 — same-to-same toggle check: our two switch variants (off/on,
// dark/light) captured at 3x next to the uiverse reference markup rendered
// from the owner's spec (2em×1em @ 17px). Expects a server on :7163.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7163';
const OUT = '/tmp/render437';
mkdirSync(OUT, { recursive: true });

// The EXACT uiverse reference from the owner's spec (light theme constants).
const refHtml = `<!DOCTYPE html><html><head><style>
  body { margin: 0; background: #e8e8e8; display: flex; gap: 40px; padding: 30px; align-items: center; }
  .switch {
    --switch_width: 2em; --switch_height: 1em;
    --thumb_color: #e8e8e8; --track_color: #e8e8e8; --track_active_color: #888; --outline_color: #000;
    font-size: 17px; position: relative; display: inline-block; width: var(--switch_width); height: var(--switch_height);
  }
  .switch input { opacity: 0; width: 0; height: 0; }
  .slider { box-sizing: border-box; border: 2px solid var(--outline_color); position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0; background-color: var(--track_color); transition: .15s; border-radius: var(--switch_height); }
  .slider:before { box-sizing: border-box; position: absolute; content: ""; height: var(--switch_height); width: var(--switch_height); border: 2px solid var(--outline_color); border-radius: 100%; left: -2px; bottom: -2px; background-color: var(--thumb_color); transform: translateY(-0.2em); box-shadow: 0 0.2em 0 var(--outline_color); transition: .15s; }
  input:checked + .slider { background-color: var(--track_active_color); }
  input:checked + .slider:before { transform: translateX(calc(var(--switch_width) - var(--switch_height))) translateY(-0.2em); }
</style></head><body>
  <label class="switch"><input type="checkbox"><span class="slider"></span></label>
  <label class="switch"><input type="checkbox" checked><span class="slider"></span></label>
</body></html>`;

writeFileSync('/tmp/render437/ref.html', refHtml);

const browser = await chromium.launch();

// Reference shots
const refPage = await browser.newPage({ viewport: { width: 400, height: 120 }, deviceScaleFactor: 3 });
await refPage.goto('file:///tmp/render437/ref.html');
await refPage.waitForTimeout(300);
await refPage.screenshot({ path: `${OUT}/ref_off_on.png` });

// Our shots: dark + light, .toggle-switch and .switch, off and on
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 3 });
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(2500);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(1200);

async function setTheme(t) {
  await page.evaluate((theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('phoenix-theme', theme); } catch {}
  }, t);
  await page.waitForTimeout(400);
}

async function gotoTab(name) {
  const t = page.locator('.nav-item', { hasText: name }).first();
  if (await t.isVisible().catch(() => false)) { await t.click(); await page.waitForTimeout(900); return true; }
  return false;
}

async function snapEl(sel, on, path) {
  const locs = page.locator(sel);
  const n = await locs.count();
  for (let i = 0; i < n; i++) {
    const el = locs.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const isOn = (await el.getAttribute('class'))?.includes('is-on');
    if (isOn !== on) continue;
    await el.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await el.screenshot({ path });
    return true;
  }
  return false;
}

for (const theme of ['dark', 'light']) {
  await setTheme(theme);
  // .switch lives on the Subtitles tab
  await gotoTab('Subtitles');
  for (const [sel, tag] of [['.switch', 'sw']]) {
    if (await snapEl(sel, false, `${OUT}/${theme}_${tag}_off.png`)) {
      const locs = page.locator(sel);
      const n = await locs.count();
      for (let i = 0; i < n; i++) {
        const el = locs.nth(i);
        if ((await el.isVisible().catch(() => false)) && !((await el.getAttribute('class'))?.includes('is-on'))) {
          await el.click(); await page.waitForTimeout(350);
          await el.screenshot({ path: `${OUT}/${theme}_${tag}_on.png` });
          await el.click(); await page.waitForTimeout(350);
          break;
        }
      }
    } else console.log(`MISS ${theme} ${tag} off`);
  }
  // .toggle-switch: iterate nav tabs until one is visible
  await gotoTab('Subtitles');
  let done = false;
  const navCount = await page.locator('.nav-item').count();
  for (let i = 0; i < navCount && !done; i++) {
    const t = page.locator('.nav-item').nth(i);
    const label = (await t.textContent().catch(() => '')) || '';
    await t.click().catch(() => {});
    await page.waitForTimeout(700);
    if (await snapEl('.toggle-switch', false, `${OUT}/${theme}_tsw_off.png`)) {
      const locs = page.locator('.toggle-switch');
      const n = await locs.count();
      for (let j = 0; j < n; j++) {
        const el = locs.nth(j);
        if ((await el.isVisible().catch(() => false)) && !((await el.getAttribute('class'))?.includes('is-on'))) {
          await el.click(); await page.waitForTimeout(350);
          await el.screenshot({ path: `${OUT}/${theme}_tsw_on.png` });
          await el.click(); await page.waitForTimeout(350);
          done = true;
          break;
        }
      }
    }
    if (done) console.log(`toggle-switch captured on tab "${label.trim().slice(0, 24)}" (${theme})`);
  }
  if (!done) console.log(`MISS ${theme} tsw`);
}
console.log('shots done');
await browser.close();
