// Task 540 — production visual proofs (phone-size, like the owner's screenshots).
//   1) the category row with the Border picker RESTORED and COPY CATEGORY in the
//      old style-dropdown's slot (Fill / Border / Text / COPY CATEGORY / + ADD)
//   2) the restored Border picker WORKING (a picked colour reaches the rendered chips)
//   3) the gallery switch WITHOUT the close/reopen glitch: per-frame opacity probe
//      over 350ms — the box must never leave opacity 1 — plus before/after shots
//   4) a genuine open for contrast (the entry pop still runs there)
// Run: node scripts/task540_prod_shots.mjs [BASE] [DIR]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const DIR = process.argv[3] || '/home/z/my-project/download/task540_prod_shots';
setTimeout(() => { console.log('WATCHDOG 300s'); process.exit(1); }, 300000).unref();
try { mkdirSync(DIR, { recursive: true }); } catch (e) { /* exists */ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });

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

// shot 1 — the first category row: Fill / Border / Text / COPY CATEGORY / + ADD
const rowOrder = await page.evaluate(() => {
  const gs = document.querySelector('#catalog .grp .grp-style');
  return gs ? [...gs.children].map((k) => k.classList.contains('col') ? ('col:' + (k.querySelector('span')?.textContent || '?')) : 'btn:' + (k.textContent || '').trim()).join(' | ') : '(no row)';
});
await page.locator('#catalog .grp .grp-style').first().scrollIntoViewIfNeeded();
await sleep(200);
await page.screenshot({ path: DIR + '/1_category_row_border_restored.png' });
console.log('shot1 row order: ' + rowOrder);

// shot 2 — the restored Border picker WORKS: pick a colour, chips follow
await page.evaluate(() => {
  const gs = document.querySelector('#catalog .grp .grp-style');
  const borderCol = [...gs.querySelectorAll('.col')].find((c) => c.querySelector('span')?.textContent === 'Border');
  const inp = borderCol && borderCol.querySelector('input[type=color]');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inp, '#ff0505');
  inp.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(900);
const stored = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('chip:v1') || 'null');
  return s && (s.groups || []).map((g) => g.border);
});
await page.screenshot({ path: DIR + '/2_border_pick_reaches_chips.png' });
console.log('shot2 stored group borders: ' + JSON.stringify(stored));

// undo the pick so the demo pack stays untouched-looking
await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('chip:v1') || 'null');
  if (s && s.groups) { s.groups[0].border = ''; localStorage.setItem('chip:v1', JSON.stringify(s)); }
});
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
await sleep(300);

// shots 3+4 — the gallery switch WITHOUT the glitch (per-frame probe) on the phone viewport
await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
await sleep(400); // the genuine open's pop finishes here
await page.screenshot({ path: DIR + '/3_genuine_open_entry_pop.png' });
const openCls = await page.evaluate(() => document.querySelector('.xed-backdrop .xed').className);
console.log('shot3 genuine-open box class (pop kept, no .no-anim): ' + openCls);

const probe = await page.evaluate(() => {
  const tile = [...document.querySelectorAll('.xed-g-tile')].find((x) => !x.classList.contains('active'));
  if (!tile) return null;
  const target = tile.querySelector('.xed-g-name').textContent;
  return new Promise((resolve) => {
    const samples = [];
    const t0 = performance.now();
    const tick = () => {
      const xed = document.querySelector('.xed-backdrop .xed');
      samples.push(xed ? getComputedStyle(xed).opacity : 'GONE');
      if (performance.now() - t0 < 350) requestAnimationFrame(tick);
      else resolve({ target, uniq: [...new Set(samples)] });
    };
    tile.click();
    requestAnimationFrame(tick);
  });
});
const after = await page.evaluate(() => ({
  backdrops: document.querySelectorAll('.xed-backdrop').length,
  cls: document.querySelector('.xed-backdrop .xed').className,
  title: document.querySelector('#xed-title')?.textContent || '',
  lock: document.documentElement.style.overflow === 'hidden' && document.body.style.overflow === 'hidden',
}));
await sleep(250);
await page.screenshot({ path: DIR + '/4_after_switch_box_still_up.png' });
console.log('shot4 switch probe: opacity samples ' + JSON.stringify(probe && probe.uniq) + ' → target "' + (probe && probe.target) + '"');
console.log('shot4 after: backdrops=' + after.backdrops + ' class has .no-anim=' + after.cls.includes('no-anim') + ' title="' + after.title + '" scrollLock=' + after.lock);

// close, restore
await page.evaluate(() => document.querySelector('.xed-backdrop .xed-x').click());
await sleep(200);
await page.evaluate(() => localStorage.removeItem('chip:v1'));

const okShot = !!(probe && probe.uniq.length === 1 && probe.uniq[0] === '1') && after.backdrops === 1 && after.cls.includes('no-anim') && errs.length === 0;
console.log('ERRORS: ' + (errs.length ? errs.join(' || ') : 'none'));
console.log(okShot ? 'TASK540 PROD SHOTS ALL GREEN' : 'TASK540 PROD SHOTS: FAILURES ABOVE');
process.exit(okShot ? 0 : 1);
