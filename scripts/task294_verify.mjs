// Task 294 — verify the fixes visually + programmatically
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://127.0.0.1:7199';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 900 }, hasTouch: true });
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 200)));
await page.goto(`${base}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(2500);
await page.click('.topbar-hamburger');
await page.waitForTimeout(400);
await page.locator('.nav-item', { hasText: 'Themes' }).first().click();
await page.waitForTimeout(900);

const checks = await page.evaluate(async () => {
  const out = {};
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const findBtn = (txt) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === txt);
  // glass + custom gradient + aurora, like the A/B shot
  findBtn('Custom gradient')?.click();
  await new Promise((r) => setTimeout(r, 250));
  const colors = [...document.querySelectorAll('input[type="color"]')];
  if (colors[0]) { setter.set.call(colors[0], '#ff0000'); colors[0].dispatchEvent(new Event('input', { bubbles: true })); }
  if (colors[1]) { setter.set.call(colors[1], '#0000ff'); colors[1].dispatchEvent(new Event('input', { bubbles: true })); }
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  setVal(ranges.find((r) => r.getAttribute('aria-label') === 'Aurora glow'), 80);
  await new Promise((r) => setTimeout(r, 700));
  // switch surface to glass via the segmented control
  const glassBtn = [...document.querySelectorAll('.look-seg button')].find((b) => b.textContent.trim().toLowerCase() === 'glass');
  if (glassBtn) glassBtn.click();
  await new Promise((r) => setTimeout(r, 500));
  out.glassCardBg = getComputedStyle(document.querySelector('.section')).background.slice(0, 140);
  out.bodyBg = getComputedStyle(document.body).backgroundImage.slice(0, 110);
  // --rg-fill is driven
  const a = ranges.find((r) => r.getAttribute('aria-label') === 'Aurora glow');
  out.aurFill = a ? a.style.getPropertyValue('--rg-fill') : null;
  out.aurOpacity = getComputedStyle(document.querySelector('.look-aur')).opacity;
  return out;
});
console.log('CHECKS:', JSON.stringify(checks, null, 1));
await page.screenshot({ path: '/home/z/my-project/task294/ours_fixed_glass.png' });

// slider PRESS glow: hold pointer down on the aurora slider and screenshot
const aurora = page.locator('.lk-rg input[type="range"][aria-label="Aurora glow"]');
await aurora.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
const bb = await aurora.boundingBox();
await page.mouse.move(bb.x + bb.width * 0.4, bb.y + bb.height / 2);
await page.mouse.down();
await page.waitForTimeout(450); // let the halo transition in
const cw = Math.min(420, bb.width + 40), cx = Math.max(0, Math.min(bb.x - 20, 420 - cw));
await page.screenshot({ path: '/home/z/my-project/task294/ours_slider_pressed.png', clip: { x: cx, y: Math.max(0, bb.y - 60), width: cw, height: 130 } });
// capture the thumb's computed box-shadow mid-press
const pressedShadow = await page.evaluate(() => {
  const el = document.querySelector('.lk-rg input[type="range"][aria-label="Aurora glow"]');
  el.matches(':active');
  const dummy = document.createElement('style');
  return getComputedStyle(el).boxShadow.slice(0, 80);
});
console.log('mid-press input boxShadow (input itself stays clean):', pressedShadow || 'none');
await page.mouse.up();
await page.waitForTimeout(400);
await page.screenshot({ path: '/home/z/my-project/task294/ours_slider_released.png', clip: { x: cx, y: Math.max(0, bb.y - 60), width: cw, height: 130 } });

// angle sweep sanity (live bg rotation, glass)
const ang = await page.evaluate(async () => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const a = [...document.querySelectorAll('.lk-rg input[type="range"]')].find((r) => r.getAttribute('aria-label') === 'Angle');
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  setVal(a, 320); await new Promise((r) => setTimeout(r, 300));
  return getComputedStyle(document.body).backgroundImage.slice(0, 120);
});
console.log('angle 320 bg:', ang);

// radius: 30px → themes pane inner boxes + Sources tab option rows
await page.evaluate(async () => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const r = [...document.querySelectorAll('.lk-rg input[type="range"]')].find((x) => x.getAttribute('aria-label') === 'Corner roundness');
  setter.set.call(r, '30'); r.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r2) => setTimeout(r2, 400));
});
await page.screenshot({ path: '/home/z/my-project/task294/ours_radius30_themes.png' });
await page.click('.topbar-hamburger');
await page.waitForTimeout(500);
await page.locator('.nav-item', { hasText: 'Sources' }).first().click();
await page.waitForTimeout(900);
const radChecks = await page.evaluate(() => {
  const g = (s) => { const el = document.querySelector(s); return el ? getComputedStyle(el).borderRadius : 'n/a'; };
  return {
    section: g('.section'), providerCard: g('.provider-card'), streamCard: g('.stream-card'),
    toolButton: g('.tool-button'), presetChip: g('.preset-chip'), optionRow: g('.option-row'),
    qualityDrawer: g('.quality-drawer'), button: g('.button'), input: g('input[type="text"]'),
  };
});
console.log('RADIUS @30px:', JSON.stringify(radChecks, null, 1));
await page.screenshot({ path: '/home/z/my-project/task294/ours_radius30_sources.png' });
await browser.close();
console.log('DONE');
