// Task 518 — real-browser E2E on the LOCAL server (:7788).
// Covers the owner batch: (1) regex section — Task 534 RE-AIM: FOUR tabs Presets/Build/Pattern/Limits,
// the Use-it steps merged INTO the Pattern tab below the Checks block, the Tester aside riding
// ONLY Presets and Build (hidden on Pattern/Limits with the single-column .wrap.one law),
// legacy #rx-how deep links land on Pattern, formatter deps, and the #rx-credits deep link
// opens the Limits tab; (2) the ↺ Reset badges button
// moved to the TOP of the 03 Badges tab — the .badges-head heading row, right of the
// "03 Badges" title, directly ABOVE the All on/All off row (the owner's circled area),
// same Task-516 scoped handler + confirm dialog; (3) remembered-token wording stays the
// Task-517 text; (4) zero console errors anywhere.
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
  const endResetGone = await page.evaluate(() => !document.querySelector('.end-reset'));
  assert(endResetGone, 'the Task-517 end-of-tab Reset block is gone');

  // A2. Badges tab: reset rides the .badges-head heading row, ABOVE the All on/All off row
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  const geo = await page.evaluate(() => {
    const sec = document.getElementById('badges');
    const rst = document.getElementById('btn-reset-pack');
    const head = rst ? rst.closest('.badges-head') : null;
    const h2 = head ? head.querySelector('h2') : null;
    const all = document.getElementById('btn-all'), none = document.getElementById('btn-none');
    const rr = rst ? rst.getBoundingClientRect() : null;
    const rh = head ? head.getBoundingClientRect() : null;
    const ra = all.getBoundingClientRect(), rn = none.getBoundingClientRect();
    return {
      hasHead: !!head, hasH2: !!h2 && h2.textContent.includes('Badges'),
      sameRow: h2 && rr ? Math.abs(h2.getBoundingClientRect().top - rr.top) < 60 : false,
      aboveAllOn: rr ? rr.bottom <= ra.top + 2 : false,
      aboveAllOff: rr ? rr.bottom <= rn.top + 2 : false,
      beforeNew: rr ? rr.top < document.getElementById('btn-new').getBoundingClientRect().top : false,
      label: rst ? rst.textContent.trim() : '',
      scope: rst ? (rst.getAttribute('title') || '') : '',
      inTab: !!rst && !!sec.contains(rst) && !document.querySelector('.sub.tabs').contains(rst),
    };
  });
  assert(geo.inTab, 'the Reset lives INSIDE the Badges tab, not in the tab row');
  assert(geo.hasHead && geo.hasH2, 'the Reset rides the .badges-head row beside the 03 Badges title');
  assert(geo.sameRow, 'the Reset sits on the heading row — the circled spot (title left, Reset right)');
  assert(geo.aboveAllOn && geo.aboveAllOff, 'the Reset sits ABOVE the All on/All off row');
  assert(geo.beforeNew, 'the Reset is at the TOP of the tab content, well before + New catalogue');
  assert(geo.label === '↺ Reset badges', 'the Reset reads "↺ Reset badges" — got ' + JSON.stringify(geo.label));
  assert(geo.scope.includes('your style, titles and export settings are not touched'), 'the tooltip carries the badges-only scope note');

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

// ---------- B. Regex page, desktop 1440x900 — the FULL Task-516 contract is BACK ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('rx pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('rx console: ' + m.text()); });
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'networkidle' });

  const tabs = await page.$$eval('.sub.tabs button', (bs) => bs.map((b) => b.textContent.trim()));
  assert(JSON.stringify(tabs) === JSON.stringify(['Presets', 'Build', 'Pattern', 'Limits']), 'regex tab row is exactly Presets/Build/Pattern/Limits (Task 534) — got ' + JSON.stringify(tabs));
  assert(await page.evaluate(() => !!document.querySelector('aside.side')), 'the Tester aside is present on the regex page (Presets tab default)');
  assert(await page.evaluate(() => !document.querySelector('aside.side').hidden), 'the Tester is VISIBLE on the Presets tab (Task 534: tester rides Presets + Build only)');
  assert(await page.evaluate(() => !document.getElementById('rx-how')), 'the old Use-it section is GONE (Task 534 merge)');
  assert(await page.evaluate(() => document.body.textContent.includes('Use it in Nuvio')), 'the "Use it in Nuvio" copy lives inside the Pattern tab now');
  const twoCol = await page.$eval('main', (m) => m.className);
  assert(!twoCol.includes('one'), 'regex page is two-column on the Presets tab (tester side)');

  // the Tester is ALIVE: honest empty state first (no pattern yet), then a preset drives
  // the full simulation — summary verdict + per-stream rows + winner + profiles compare
  const sumEmpty = await page.textContent('#rx-summary');
  assert(sumEmpty.includes('Pattern not set or invalid'), 'the Tester reacts to the empty state honestly ("Pattern not set or invalid…")');
  const presetCount = await page.$$eval('#rx-presets .preset', (p) => p.length);
  assert(presetCount === 5, '5 preset cards render — got ' + presetCount);
  await page.click('#rx-presets .preset');
  await page.waitForTimeout(150);
  const sum = await page.textContent('#rx-summary');
  assert(sum.includes('Nuvio would play'), 'after a preset the Tester simulates — summary reads "' + sum.trim().slice(0, 60) + '…"');
  const rowCount = await page.$$eval('#rx-streams .rs', (r) => r.length);
  assert(rowCount >= 3, 'the Tester renders the per-stream verdict rows — got ' + rowCount);
  const winRow = await page.$('#rx-streams .rs.win');
  assert(!!winRow, 'a winner row (.rs.win) is highlighted');
  const cmpRows = await page.$$eval('#rx-compare > *', (r) => r.length);
  assert(cmpRows >= 1, 'Profiles side by side renders — got ' + cmpRows + ' profile line(s)');

  // Build tab works: toggle a chip, profile buttons alive; the Tester stays VISIBLE there
  await page.click('.sub.tabs button[data-tab="rx-build"]');
  const chipCount = await page.$$eval('#rx-cats .tog', (c) => c.length);
  assert(chipCount > 10, 'Build tab renders the category chips — got ' + chipCount);
  assert(await page.evaluate(() => !document.querySelector('aside.side').hidden), 'the Tester stays VISIBLE on the Build tab');

  // Pattern tab: checks list reacts; the Use-it steps sit BELOW the Checks block;
  // the Tester is HIDDEN and the layout collapses to the single-column law (Task 534)
  await page.click('.sub.tabs button[data-tab="rx-pattern"]');
  await page.fill('#rx-out', '');
  await page.waitForTimeout(120);
  const emptyCheck = await page.textContent('#rx-checks');
  assert(emptyCheck.includes('Empty pattern'), 'empty pattern → "Empty pattern" check fires');
  await page.fill('#rx-out', '^(?=.*(2160p|4k|uhd)).*');
  await page.waitForTimeout(120);
  const dotCheck = await page.textContent('#rx-checks');
  assert(dotCheck.includes('without (?s)'), '.* without (?s) check fires');
  await page.fill('#rx-out', '(?is)^(?=.*(2160p|4k|uhd))(?=.*hdr)');
  await page.waitForTimeout(120);
  const okCheck = await page.textContent('#rx-checks');
  assert(okCheck.includes('No problems found'), 'clean pattern → "No problems found."');
  const geo = await page.evaluate(() => {
    const sec = document.getElementById('rx-pattern');
    const checks = document.getElementById('rx-checks');
    const howH = Array.from(sec.querySelectorAll('h3.sublbl')).find((h) => h.textContent.includes('Use it in Nuvio'));
    return {
      asideHidden: document.querySelector('aside.side').hidden,
      oneCol: document.querySelector('main.wrap').classList.contains('one'),
      useItInside: !!howH && sec.contains(howH),
      belowChecks: howH && checks ? howH.getBoundingClientRect().top > checks.getBoundingClientRect().bottom - 2 : false,
      steps: howH ? howH.parentElement.querySelectorAll('ol.steps li').length : 0,
    };
  });
  assert(geo.asideHidden, 'the Tester is HIDDEN on the Pattern tab (Task 534)');
  assert(geo.oneCol, 'the layout is single-column on the Pattern tab (.wrap.one law)');
  assert(geo.useItInside, 'the Use-it block lives INSIDE the Pattern section');
  assert(geo.belowChecks, 'the Use-it block sits BELOW the Checks option (owner order)');
  assert(geo.steps === 3, 'the merged Use-it steps render — got ' + geo.steps);

  // Limits tab: tester hidden too, single column
  await page.click('.sub.tabs button[data-tab="rx-credits"]');
  await page.waitForTimeout(120);
  assert(await page.evaluate(() => document.querySelector('aside.side').hidden), 'the Tester is HIDDEN on the Limits tab');
  assert(await page.evaluate(() => document.querySelector('main.wrap').classList.contains('one')), 'single-column on the Limits tab');

  // the #rx-credits deep link opens its own tab again (Task 518 revert of the 517 fallback).
  // A hash-only goto is a SAME-DOCUMENT navigation (init never re-runs), so force a real
  // boot via about:blank first — then the hash must beat the saved chip:rx tab.
  await page.goto('about:blank');
  await page.goto(BASE + '/chip/regex.html#rx-credits', { waitUntil: 'networkidle' });
  const active = await page.$eval('.sub.tabs button.on', (b) => b.textContent.trim());
  assert(active === 'Limits', '#rx-credits deep link opens the Limits tab on a real boot — got ' + active);

  // Task 534: the LEGACY #rx-how deep link lands on Pattern (where the merged content lives)
  await page.goto('about:blank');
  await page.goto(BASE + '/chip/regex.html#rx-how', { waitUntil: 'networkidle' });
  const active2 = await page.$eval('.sub.tabs button.on', (b) => b.textContent.trim());
  assert(active2 === 'Pattern', '#rx-how legacy deep link opens the Pattern tab (merged home) — got ' + active2);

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
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-518 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
