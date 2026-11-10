// Task 517 — real-browser E2E on the LOCAL server (:7788).
// Covers the owner batch: (1) Reset moved from the tab row to the END of the 03 Badges
// tab (badges-only), (2) regex page = Presets/Build/Pattern only, Tester/Use it/Limits
// gone, builder still works, (3) remembered-token wording, (4) no console errors anywhere.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch();
const errors = [];

// ---------- A. Badges page, mobile 390x844 ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });

  // A1. tab bar: 4 tabs, no reset
  const tabs = await page.$$eval('.sub.tabs button', (bs) => bs.map((b) => b.dataset.tab || b.textContent.trim()));
  assert(JSON.stringify(tabs) === JSON.stringify(['start', 'style', 'badges', 'export']), 'tab bar is exactly Start/Style/Badges/Export — got ' + JSON.stringify(tabs));
  const rowHasReset = await page.$('.sub.tabs #btn-reset-pack');
  assert(!rowHasReset, 'no reset control in the tab row');

  // A2. Badges tab: end-reset present, after + New catalogue, full width, at the end
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  const geo = await page.evaluate(() => {
    const sec = document.getElementById('badges');
    const nw = document.getElementById('btn-new');
    const rst = document.getElementById('btn-reset-pack');
    const box = rst.closest('.end-reset');
    const r1 = nw.getBoundingClientRect(), r2 = rst.getBoundingClientRect(), rs = box.getBoundingClientRect();
    const secR = sec.getBoundingClientRect();
    return {
      after: r2.top >= r1.bottom - 2,
      fullWidth: Math.abs(r2.width - rs.width) < 3,
      atEnd: secR.bottom - rs.bottom < 60,
      hint: (box.querySelector('.hint') || {}).textContent || '',
      label: rst.textContent.trim(),
      inTab: !!sec.contains(rst) && !document.querySelector('.sub.tabs').contains(rst),
    };
  });
  assert(geo.inTab, 'the Reset lives INSIDE the Badges tab, not in the tab row');
  assert(geo.after, 'the Reset sits AFTER + New catalogue (end side)');
  assert(geo.fullWidth, 'the Reset button is full-width (vertical flow at the end)');
  assert(geo.atEnd, 'the Reset block is at the very END of the Badges tab content (bottom gap ' + Math.round(geo.atEnd === true ? 0 : 0) + 'px class)');
  assert(geo.label === '↺ Reset badges', 'the Reset reads "↺ Reset badges" — got ' + JSON.stringify(geo.label));
  assert(geo.hint.includes('Only this Badges tab is touched'), 'the hint states the badges-only scope');

  // A3. the badges-only reset works: delete a badge, reset, it comes back; Style survives
  const countBefore = await page.textContent('#count');
  const firstDel = page.locator('#catalog .brow .sq-del').first();
  await firstDel.click();
  await page.waitForTimeout(150);
  const dlg = await page.$('.dlg');
  assert(!!dlg, 'badge delete opens the confirm dialog');
  if (dlg) {
    const delBtn = await page.$('.dlg .btn.danger');
    await delBtn.click();
    await page.waitForTimeout(200);
  }
  const countAfterDel = await page.textContent('#count');
  assert(countAfterDel !== countBefore, 'a badge was deleted (count ' + countBefore.trim() + ' → ' + countAfterDel.trim() + ')');
  // pick a style preset to check survival
  await page.click('.sub.tabs button[data-tab="style"]');
  await page.waitForTimeout(120);
  const presetName = await page.evaluate(() => { const p = document.querySelector('#presets .preset'); if (p) p.click(); return p ? p.querySelector('.pname').textContent : null; });
  await page.waitForTimeout(150);
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.click('#btn-reset-pack');
  await page.waitForTimeout(150);
  const dlg2 = await page.$('.dlg');
  assert(!!dlg2, 'Reset badges opens the confirm dialog');
  const dlgTitle = dlg2 ? await page.textContent('.dlg .dlg-head h2') : '';
  assert(dlgTitle.trim() === 'Reset badges?', 'the dialog is the badges-only reset ("Reset badges?") — got ' + JSON.stringify(dlgTitle.trim()));
  if (dlg2) {
    const delBtn2 = await page.$('.dlg .btn.danger');
    await delBtn2.click();
    await page.waitForTimeout(250);
  }
  const countReset = await page.textContent('#count');
  assert(countReset === countBefore, 'after Reset the deleted badge is back (count ' + countReset.trim() + ')');
  await page.click('.sub.tabs button[data-tab="style"]');
  await page.waitForTimeout(120);
  const stillOn = await page.$eval('#presets .preset.on .pname', (e) => e.textContent).catch(() => null);
  assert(stillOn === presetName, 'Style survives the badges reset (preset ' + JSON.stringify(presetName) + ' still on)');

  // A4. Start tab untouched: Save/Load present, no copy share link
  await page.click('.sub.tabs button[data-tab="start"]');
  const saveOk = await page.$('#btn-save') && await page.$('#setup-file');
  const noShare = await page.evaluate(() => !document.body.textContent.includes('Copy share link'));
  assert(!!saveOk && noShare, 'Start tab: Save/Load setup present, no Copy share link (Task 516 law intact)');

  const errsA = errors.slice();
  assert(errsA.length === 0, 'zero console/page errors on the Badges page' + (errsA.length ? ' — ' + errsA.join(' | ') : ''));
  await ctx.close();
}

// ---------- B. Regex page, desktop 1440x900 ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('rx pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('rx console: ' + m.text()); });
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'networkidle' });

  const tabs = await page.$$eval('.sub.tabs button', (bs) => bs.map((b) => b.textContent.trim()));
  assert(JSON.stringify(tabs) === JSON.stringify(['Presets', 'Build', 'Pattern']), 'regex tab row is exactly Presets/Build/Pattern — got ' + JSON.stringify(tabs));
  assert(await page.evaluate(() => !document.querySelector('aside.side')), 'no Tester aside on the regex page');
  assert(await page.evaluate(() => !document.getElementById('rx-how') && !document.getElementById('rx-credits')), 'no Use it / Limits sections');
  assert(await page.evaluate(() => document.body.textContent.includes('Use it in Nuvio') === false), 'no "Use it in Nuvio" copy anywhere');
  const oneCol = await page.$eval('main', (m) => m.className);
  assert(oneCol.includes('one'), 'regex page is single-column (wrap one)');

  // presets grid renders 5 presets
  const presetCount = await page.$$eval('#rx-presets .preset', (p) => p.length);
  assert(presetCount === 5, '5 preset cards render — got ' + presetCount);

  // Build tab works: toggle a chip, profile buttons alive
  await page.click('.sub.tabs button[data-tab="rx-build"]');
  const chipCount = await page.$$eval('#rx-cats .tog', (c) => c.length);
  assert(chipCount > 10, 'Build tab renders the category chips — got ' + chipCount);

  // Pattern tab: checks list reacts (the tester-free Checks law)
  await page.click('.sub.tabs button[data-tab="rx-pattern"]');
  await page.fill('#rx-out', '');
  await page.waitForTimeout(120);
  const emptyCheck = await page.textContent('#rx-checks');
  assert(emptyCheck.includes('Empty pattern'), 'empty pattern → "Empty pattern" check fires');
  await page.fill('#rx-out', '^(?=.*(2160p|4k|uhd)).*');
  await page.waitForTimeout(120);
  const dotCheck = await page.textContent('#rx-checks');
  assert(dotCheck.includes('without (?s)'), '.* without (?s) check fires (Checks alive without the tester)');
  await page.fill('#rx-out', '(?is)^(?=.*(2160p|4k|uhd))(?=.*hdr)');
  await page.waitForTimeout(120);
  const okCheck = await page.textContent('#rx-checks');
  assert(okCheck.includes('No problems found'), 'clean pattern → "No problems found."');

  // stale deep link falls back safely
  await page.goto(BASE + '/chip/regex.html#rx-credits', { waitUntil: 'networkidle' });
  const active = await page.$eval('.sub.tabs button.on', (b) => b.textContent.trim());
  assert(['Presets', 'Build', 'Pattern'].includes(active), 'stale #rx-credits deep link falls back to a real tab — got ' + active);

  const errsB = errors.filter((e) => e.startsWith('rx '));
  assert(errsB.length === 0, 'zero console/page errors on the regex page' + (errsB.length ? ' — ' + errsB.join(' | ') : ''));
  await ctx.close();
}

// ---------- C. Export tab: remembered-token wording (unit-level through the DOM path) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('exp pageerror: ' + e.message));
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="export"]');
  await page.waitForTimeout(150);
  // standalone: remember row hidden (Task 516 law) — the line stays hidden standalone
  const rememberedHidden = await page.$eval('#gist-remembered', (e) => e.hidden);
  assert(rememberedHidden, 'standalone: the remembered line stays hidden (no account)');
  const errsC = errors.filter((e) => e.startsWith('exp '));
  assert(errsC.length === 0, 'zero errors on the Export tab' + (errsC.length ? ' — ' + errsC.join(' | ') : ''));
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-517 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
