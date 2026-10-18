// Task 294 — final mirror of the user's img_5213 state (custom gradient,
// angle 93°, aurora 47%) + full-page shots for the worklog
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 900 }, hasTouch: true });
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 160)));
await page.goto('http://127.0.0.1:7199/configure', { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(2500);
await page.click('.topbar-hamburger');
await page.waitForTimeout(400);
await page.locator('.nav-item', { hasText: 'Themes' }).first().click();
await page.waitForTimeout(900);
await page.evaluate(async () => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const findBtn = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
  findBtn('Custom gradient')?.click();
  await new Promise((r) => setTimeout(r, 250));
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  setVal(ranges.find((r) => r.getAttribute('aria-label') === 'Angle'), 93);
  setVal(ranges.find((r) => r.getAttribute('aria-label') === 'Aurora glow'), 47);
  await new Promise((r) => setTimeout(r, 700));
});
await page.screenshot({ path: '/home/z/my-project/task294/final_user_state.png' });
// scroll to the sliders like img_5213
const ang = page.locator('.lk-rg input[type="range"][aria-label="Angle"]');
await ang.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: '/home/z/my-project/task294/final_user_state_sliders.png' });
await browser.close();
console.log('final shots saved');
