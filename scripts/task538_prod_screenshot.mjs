// Task 538 — production visual proof: the Badges tab laws (COPY CATEGORY beside + ADD,
// + New category, Paste category below it) on the live production /chip/ page.
import { chromium } from 'playwright';
const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => { localStorage.removeItem('chip:v1'); localStorage.removeItem('streamBadge.categoryClipboard.v1'); });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
await page.waitForTimeout(400);
// open the first category so its + ADD / COPY CATEGORY row shows
await page.evaluate(() => { const b = document.querySelector('#catalog .grp-toggle'); if (b && b.getAttribute('aria-expanded') === 'false') b.click(); });
await page.waitForTimeout(300);
await page.screenshot({ path: '/tmp/task538_prod_badges_tab.png' });
// copy the first category, then press Paste category → the copy appears
await page.locator('#catalog .grp').first().locator('.btn.add-badge', { hasText: 'COPY CATEGORY' }).click();
await page.waitForTimeout(200);
await page.click('#btn-paste-cat');
await page.waitForTimeout(400);
await page.locator('#catalog .grp').last().scrollIntoViewIfNeeded();
await page.screenshot({ path: '/tmp/task538_prod_pasted.png' });
// the gallery search in action
await page.locator('.brow .sq[title="Edit"]').first().click();
await page.waitForSelector('.xed');
await page.fill('.xed-g-search', 'dolby');
await page.waitForTimeout(300);
await page.screenshot({ path: '/tmp/task538_prod_gallery_search.png' });
console.log('screenshots captured');
await browser.close();
