// Task 318j — browser direct console navigation with injected cookie
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { chromium } = require('playwright');

const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const out = { at: new Date().toISOString() };

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
await ctx.addCookies([{ name: 'ui', value: JWT, domain: '.febbox.com', path: '/' }]);
const page = await ctx.newPage();
const apiCalls = [];
page.on('response', async (r) => {
  const u = r.url();
  if (/febbox\.com/.test(u) && !/\.(js|css|png|jpg|woff)/.test(u)) {
    let body = '';
    try { body = (await r.text()).slice(0, 150); } catch {}
    apiCalls.push({ url: u.slice(0, 110), status: r.status(), ct: r.headers()['content-type']?.slice(0, 30), body });
  }
});

// 1) console root — login-gate check
try {
  const resp = await page.goto('https://www.febbox.com/console', { waitUntil: 'domcontentloaded', timeout: 45000 });
  out.consoleUrl = page.url();
  out.consoleStatus = resp.status();
  await page.waitForTimeout(3000);
  out.consoleText = (await page.evaluate(() => document.body.innerText)).slice(0, 200);
} catch (e) { out.consoleErr = e.message; }

// 2) the exact quality API as navigation (session cookies now include cf_clearance etc.)
try {
  const resp2 = await page.goto('https://www.febbox.com/console/video_quality_list?fid=2605016&share_key=Bp1Hw1MK', { waitUntil: 'domcontentloaded', timeout: 45000 });
  out.vqUrl = page.url();
  out.vqStatus = resp2.status();
  out.vqBody = (await page.evaluate(() => document.body.innerText)).slice(0, 300);
} catch (e) { out.vqErr = e.message; }

// 3) share page + click into the file to trigger the player path
try {
  await page.goto('https://www.febbox.com/share/Bp1Hw1MK', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  const clicked = await page.evaluate(() => {
    const el = document.querySelector('.file_item, .file-name, [onclick*="quality"], a[href*="video"]');
    if (el) { el.click(); return el.className || el.tagName; }
    return null;
  });
  out.clicked = clicked;
  await page.waitForTimeout(5000);
  out.afterClickUrl = page.url();
  out.afterClickHasQuality = await page.evaluate(() => !!document.querySelector('.file_quality'));
} catch (e) { out.shareErr = e.message; }

out.apiCalls = apiCalls.slice(0, 12);
await browser.close();
writeFileSync('/tmp/task318j_browser2.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2).slice(0, 3000));
