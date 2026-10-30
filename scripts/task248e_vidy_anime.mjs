// Task 248e — capture the REAL vidy.st ANIME flow in Chromium
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const seen = [];
page.on('request', req => {
  const u = req.url();
  if (/wecollege\.net|anime\.vidy\.st/.test(u) && !/\.(js|css|png|woff)/.test(u)) seen.push({ kind: 'REQ', url: u });
});
page.on('response', async res => {
  const u = res.url();
  if (/wecollege\.net|anime\.vidy\.st/.test(u) && !/\.(js|css|png|woff)/.test(u)) {
    let body = '';
    try { body = (await res.text()).slice(0, 4000); } catch (e) { body = 'ERR ' + e.message; }
    seen.push({ kind: 'RES', url: u, status: res.status(), body });
  }
});
await page.goto('https://vidy.st/anime/21/1', { waitUntil: 'networkidle', timeout: 60000 }).catch(e => console.log('goto:', e.message));
await page.waitForTimeout(12000);
await browser.close();
for (const s of seen) {
  console.log('===', s.kind, s.status || '', s.url.slice(0, 200));
  if (s.body) console.log(s.body.slice(0, 2200));
}
