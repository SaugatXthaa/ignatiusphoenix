// Task 318i — headless browser: inject ui cookie, load febbox share page, observe auth state
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { chromium } = require('playwright');

const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const out = { at: new Date().toISOString() };

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', viewport: { width: 1280, height: 800 } });
// inject cookie for all febbox domains
for (const domain of ['febbox.com', 'www.febbox.com']) {
  await ctx.addCookies([{ name: 'ui', value: JWT, domain, path: '/', httpOnly: false, secure: false }]);
}
const page = await ctx.newPage();
const apiCalls = [];
page.on('response', async (r) => {
  const u = r.url();
  if (/video_quality_list|file_share_list|login|user/i.test(u)) {
    let body = '';
    try { body = (await r.text()).slice(0, 200); } catch {}
    apiCalls.push({ url: u.slice(0, 120), status: r.status(), body });
  }
});
try {
  await page.goto('https://www.febbox.com/share/Bp1Hw1MK', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(6000);
  out.title = await page.title();
  out.url = page.url();
  out.bodyText = (await page.evaluate(() => document.body.innerText)).slice(0, 500);
  // look for login indicator / quality rows
  out.hasQualityRows = await page.evaluate(() => !!document.querySelector('.file_quality'));
  out.cookies = (await ctx.cookies('https://www.febbox.com')).map(c => ({ name: c.name, value: String(c.value).slice(0, 30) }));
} catch (e) { out.error = e.message; }
out.apiCalls = apiCalls.slice(0, 15);
await browser.close();
writeFileSync('/tmp/task318i_browser.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2).slice(0, 2500));
