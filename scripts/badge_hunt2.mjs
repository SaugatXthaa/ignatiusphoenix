// Hunt 2: navigate to the Badges tab, open the ✎ editor on a real badge row.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message.slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 300)); });

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(3500);

// go to Badges tab
await page.click('button:has-text("Badges")').catch(() => { });
await page.waitForTimeout(1500);
// badge rows: find VISIBLE edit buttons only
const editButtons = await page.$$('button[class*="edit"], button[title*="Edit"], button[aria-label*="edit" i]');
const vis = [];
for (const b of editButtons) { try { if (await b.isVisible()) vis.push(b); } catch { } }
console.log('visible edit buttons:', vis.length, 'of', editButtons.length);
// click the first visible one and observe
if (vis.length) {
  await vis[0].click({ timeout: 8000 });
  await page.waitForTimeout(1500);
  const xed = await page.$('.frstudio-backdrop, .frstudio');
  console.log('editor sheet (.frstudio) visible:', !!xed);
  if (xed) {
    // the FR editor iframe
    const frameEl = await page.$('.frstudio-frame');
    console.log('frstudio-frame:', !!frameEl, 'src:', (await frameEl.getAttribute('src') || '').slice(0, 60));
    const loading = await page.$('.frstudio-loading');
    console.log('loading veil still visible after 1.5s:', !!loading);
    await page.waitForTimeout(4500);
    const loading2 = await page.$('.frstudio-loading');
    console.log('loading veil gone after iframe load:', !loading2);
    // typing hunt INSIDE the iframe — the editor opens on the LOOKS tab; the
    // user path is Next: Text → type in #txt, then Next: Regex → #pat/#pw
    const f = await frameEl.contentFrame();
    const goText = await f.$('[data-go="text"]');
    if (goText) { await goText.click(); await page.waitForTimeout(600); }
    const txt = f.locator('#txt');
    const pat = f.locator('#pat');
    console.log('after tab nav — #txt:', !!txt, ' #pat:', !!pat);
    if (txt) {
      await txt.click();
      await txt.fill('');
      await txt.pressSequentially('Hunt', { delay: 40 });
      const v1 = await txt.inputValue();
      console.log('typed in #txt:', JSON.stringify(v1), 'ok:', v1 === 'Hunt');
    }
    // regex tab: walk the full user path text → icon → bg → shape → pat
    for (const step of ['icon', 'bg', 'shape', 'pat']) {
      const btn = f.locator(`[data-go="${step}"]`);
      if (await btn.count()) { await btn.first().click({ timeout: 8000 }); await page.waitForTimeout(500); }
      else console.log('nav button missing for', step);
    }
    const pw = f.locator('#pw');
    if (pw) {
      await pw.click();
      await pw.pressSequentially('4K, HDR', { delay: 30 });
      const v3 = await pw.inputValue();
      console.log('typed in #pw:', JSON.stringify(v3), 'ok:', v3.includes('4K'));
      const patVal = await pat.inputValue();
      console.log('easy-regex wrote #pat:', JSON.stringify(patVal.slice(0, 60)));
    }
    const pat2 = f.locator('#pat');
    if (await pat2.count()) {
      await pat2.click();
      await pat2.pressSequentially('x', { delay: 30 });
      const v2 = await pat2.inputValue();
      console.log('typed in #pat ok:', v2.length > 0);
    }
  }
}
console.log('errors:', errors.length ? errors.slice(0, 8) : 'none');
await browser.close();
