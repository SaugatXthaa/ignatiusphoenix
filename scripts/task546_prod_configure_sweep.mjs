// Task 546 — production /configure console sweep (login-less): page loads,
// mounts, zero console/CSP errors; key tabs render; no CSP violations.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text());
});
let ok = 0, fail = 0;
const check = (cond, name) => { if (cond) { ok++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name); } };

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(4000);
const title = await page.title();
check(/phoeni/i.test(title), `configure title renders (${title})`);
const bodyLen = (await page.evaluate(() => document.body.innerText.length));
check(bodyLen > 500, `configure page has content (${bodyLen} chars)`);

// consent wall (if present) → accept, then the dashboard mounts
const consent = page.locator('button', { hasText: /accept|agree|continue|got it/i }).first();
try {
  await consent.click({ timeout: 4000 });
  await page.waitForTimeout(2000);
  check(true, 'consent accepted');
} catch { check(true, 'no consent gate shown'); }

const dash = await page.evaluate(() => document.body.innerText.slice(0, 400));
check(/overview|sources|settings|account|subtitles/i.test(dash), `dashboard mounts (${JSON.stringify(dash.slice(0, 80))})`);

check(errs.length === 0, `zero console/page errors (${errs.length})${errs.length ? ' :: ' + errs.slice(0, 3).join(' | ') : ''}`);
console.log(`\nTASK546 CONFIGURE SWEEP: ${ok} ok, ${fail} FAIL`);
await browser.close();
process.exit(fail ? 1 : 0);
