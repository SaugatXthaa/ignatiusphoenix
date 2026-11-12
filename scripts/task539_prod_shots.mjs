// Task 539 — production visual proofs (phone-size, like the owner's screenshots).
// Shots: 1) a category row WITHOUT the Border picker, COPY CATEGORY in its slot
//        2) the EXACT COPIED CATEGORY "X" toast
//        3) the EXACT PASTED CATEGORY "X copy" toast with the pasted category open
// Run: node scripts/task539_prod_shots.mjs [BASE] [DIR]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const DIR = process.argv[3] || '/home/z/my-project/download/task539_prod_shots';
setTimeout(() => { console.log('WATCHDOG 240s'); process.exit(1); }, 240000).unref();
try { mkdirSync(DIR, { recursive: true }); } catch (e) { /* exists */ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => { localStorage.removeItem('chip:v1'); localStorage.removeItem('streamBadge.categoryClipboard.v1'); });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
await sleep(300);
await page.evaluate(() => {
  for (let i = 0; i < 40; i++) {
    const grp = [...document.querySelectorAll('#catalog .grp')].find((g) => !g.querySelector('.rows li.brow') && g.querySelector('.grp-toggle'));
    if (!grp) break;
    grp.querySelector('.grp-toggle').click();
  }
});
await sleep(400);
// shot 1 — the first category row (Fill / COPY CATEGORY / Text / style / + ADD)
await page.locator('#catalog .grp').first().locator('.grp-style').scrollIntoViewIfNeeded();
await page.screenshot({ path: DIR + '/1_category_row_no_border_picker.png' });
// shot 2 — the exact copy toast
const srcName = await page.evaluate(() => { const tg = document.querySelector('#catalog .grp .grp-toggle'); return tg.childNodes[1].textContent.trim(); });
await page.evaluate(() => { const grp = document.querySelector('#catalog .grp'); [...grp.querySelectorAll('button')].find((b) => b.textContent.trim() === 'COPY CATEGORY').click(); });
await sleep(400);
await page.screenshot({ path: DIR + '/2_copied_toast.png' });
// shot 3 — paste: renamed category open + the exact toast
await page.evaluate(() => document.querySelector('#btn-paste-cat').click());
await sleep(500);
await page.evaluate(() => { const t = document.querySelector('#toast'); t.scrollIntoView({ block: 'center' }); });
await sleep(200);
await page.screenshot({ path: DIR + '/3_pasted_toast_renamed.png' });
// shot 4 — the editor + gallery mid-switch (smooth in-place switch, box stays up)
await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
await sleep(400);
await page.evaluate(() => { const tiles = [...document.querySelectorAll('.xed-g-tile')]; const t2 = tiles.find((x) => !x.classList.contains('active')); if (t2) t2.click(); });
await sleep(350);
await page.screenshot({ path: DIR + '/4_editor_after_inplace_switch.png' });
console.log('shots saved:', DIR, '| source category was:', srcName);
await browser.close();
