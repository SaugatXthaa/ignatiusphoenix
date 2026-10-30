// Task 294 — visual A/B: pengu vs ours (custom gradient + aurora rendering)
import { chromium } from 'playwright';

const browser = await chromium.launch();

// ── PENGU ──
const p1 = await browser.newPage({ viewport: { width: 420, height: 900 } });
await p1.goto('https://penguplaydemo.netlify.app/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p1.waitForTimeout(3000);
const peng = await p1.evaluate(async () => {
  const out = {};
  out.hasState = typeof s !== 'undefined' && typeof up === 'function';
  if (out.hasState) {
    s.bg = 'custom'; s.bgA = '#ff0000'; s.bgB = '#0000ff'; s.bgAng = 160; s.aur = 80; s.theme = 'oled'; s.surf = 'glass';
    applyLook(); render();
    await new Promise((r) => setTimeout(r, 600));
    out.bodyBg = getComputedStyle(document.body).backgroundImage.slice(0, 120) || getComputedStyle(document.getElementById('bg')).backgroundImage.slice(0, 120);
    out.aurOpacity = getComputedStyle(document.getElementById('aur')).opacity;
  }
  return out;
});
console.log('PENGU state:', JSON.stringify(peng));
await p1.waitForTimeout(800);
await p1.screenshot({ path: '/home/z/my-project/task294/pengu_custom_aur.png' });
// angle sweep screenshot
await p1.evaluate(() => { s.bgAng = 320; applyLook(); });
await p1.waitForTimeout(500);
await p1.screenshot({ path: '/home/z/my-project/task294/pengu_angle320.png' });
await p1.close();

// ── OURS ──
const p2 = await browser.newPage({ viewport: { width: 420, height: 900 } });
await p2.goto('http://127.0.0.1:7199/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p2.waitForTimeout(2500);
await p2.click('.topbar-hamburger');
await p2.waitForTimeout(400);
await p2.locator('.nav-item', { hasText: 'Themes' }).first().click();
await p2.waitForTimeout(900);
const ours = await p2.evaluate(async () => {
  const out = {};
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const findBtn = (txt) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === txt);
  const cg = findBtn('Custom gradient');
  if (cg) cg.click();
  await new Promise((r) => setTimeout(r, 300));
  const colors = [...document.querySelectorAll('input[type="color"]')];
  if (colors[0]) { setter.set.call(colors[0], '#ff0000'); colors[0].dispatchEvent(new Event('input', { bubbles: true })); }
  if (colors[1]) { setter.set.call(colors[1], '#0000ff'); colors[1].dispatchEvent(new Event('input', { bubbles: true })); }
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const ang = ranges.find((r) => r.getAttribute('aria-label') === 'Angle');
  const a = ranges.find((r) => r.getAttribute('aria-label') === 'Aurora glow');
  if (ang) setVal(ang, 160);
  if (a) setVal(a, 80);
  // surface → glass to match pengu comparison
  await new Promise((r) => setTimeout(r, 500));
  out.bodyBg = getComputedStyle(document.body).backgroundImage.slice(0, 120);
  out.aurOpacity = document.querySelector('.look-aur') ? getComputedStyle(document.querySelector('.look-aur')).opacity : 'none';
  return out;
});
console.log('OURS state:', JSON.stringify(ours));
await p2.waitForTimeout(600);
await p2.screenshot({ path: '/home/z/my-project/task294/ours_custom_aur.png' });
await browser.close();
console.log('screens saved');
