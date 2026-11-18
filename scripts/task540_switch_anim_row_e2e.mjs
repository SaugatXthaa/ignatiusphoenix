/* ═══ ERA RECORD — Task 594 (2026-11-19) ═══ This script's editor/gallery surfaces were
   REMOVED by owner order: "Remove our old editor completely with gallery badges as well and
   upgrade everything with this new badge editor" — the Task-529 ✎ modal box, the Badge
   Gallery above it, the chip strip and the Use-design flow are gone, replaced by the
   full-screen FR repo editor (chip/fr/create.html) with Cancel/Save and per-badge saved
   designs (b.fr). The pins below reference the removed DOM (.xed*, .xed-g-*) and can no
   longer run; their findings live in git history, exactly like the Task-549 engine-era
   records. The Task-594 law is proven end-to-end by scripts/task594_e2e.mjs. ═══ */
// Task 540 — real-browser E2E (default :7788; pass a base URL for production).
//   A family tags (data-v=40 / ?v=53 ×4 / CHIP_V 44 / regex 41 / manifest.version matches the VERSION constant in src/index.js /
//     configure ?v=547 ×2 / html pin) + the Task-540 bytes (no-anim law, TWO Border colorCtls)
//   B the category-row law the owner ordered with the screenshot ("Revert back the changes for
//     the badge categories only, and remove this boarder with white circled not another, and
//     move the copy category to that circled place and revert back the previous boarder
//     option"): every category row reads Fill / Border / Text / COPY CATEGORY / + ADD — the
//     Border picker is BACK, the circled per-category STYLE dropdown is GONE (zero selects in
//     any category row), COPY CATEGORY sits in the dropdown's exact slot, the restored Border
//     picker really WORKS (a picked colour reaches the stored pack AND the rendered chips),
//     the editor keeps its own Background/Border/Text rows, the Style-tab global row keeps its
//     3 pickers + its own style dropdown (the "not another" the owner spared)
//   C THE GLITCH FIX LAW — the gallery switch must never replay the entry pop: a genuine open
//     keeps the xedPop animation and the .xed class clean; a tile switch swaps the content
//     with .no-anim, and a per-frame opacity probe over 350ms proves the box NEVER leaves
//     opacity 1 and NO animation ever runs on it (the owner's recording showed exactly that
//     invisible frame). Backdrop instance + scroll lock + search + title/Name/active-tile all
//     hold, on desktop AND on an iPhone-size touch viewport (the owner's recording is a phone).
//   D the exact copy/paste toasts + the renamed pasted category keep working from the new slot
//   E zero console errors through every phase
// Run: node scripts/task540_switch_anim_row_e2e.mjs [BASE] [SHOTDIR]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const SHOTS = process.argv[3] || '/tmp/task540_shots';
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) : '') + (got !== undefined ? ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try { mkdirSync(SHOTS, { recursive: true }); } catch (e) { /* exists */ }

const browser = await chromium.launch();
const consoleGuard = (page, bag) => {
  page.on('pageerror', (e) => bag.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return; // external image probes are allowed to fail
    bag.push('console: ' + m.text());
  });
};
const errs = [];

// ── A. family tags + the Task-540 bytes ──
{
  const [chip, regex, cat, manifest, confHtml, confJs] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/public/configure.js?v=301').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chip.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chip.match(/\?v=53/g) || []).length === 4, (chip.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 (regex.js v=27 / bridge v=48 family-wide)',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('regex.js?v=27') && regex.includes('embed-bridge.js?v=53'));
  t('A4 catalog.js CHIP_V "46"', cat.includes('window.CHIP_V = "53"'));
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  t('A6 configure.js rides ?v=547 chip busters ×2', (confJs.match(/\?v=547/g) || []).length === 2, (confJs.match(/\?v=547/g) || []).length);
  t('A7 the served /configure keeps the content-sha tag law', /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml));
  const appJs = await fetch(BASE + '/chip/app.js?v=53').then((r) => r.text());
  const cssJs = await fetch(BASE + '/chip/style.css?v=53').then((r) => r.text());
  t('A8 app.js serves the Task-540 no-anim switch law (buildXedBox(b, opts) + noAnim + in-place swap)',
    appJs.includes('buildXedBox(b, opts = {})') && appJs.includes("opts.noAnim") && appJs.includes('buildXedBox(nb, { noAnim: true })') && appJs.includes('replaceChildren(built.box)'));
  t('A9 exactly TWO colorCtl(\'Border\') in app.js (the category row RESTORED + the Style-tab global row)',
    (appJs.match(/colorCtl\('Border'/g) || []).length === 2, (appJs.match(/colorCtl\('Border'/g) || []).length);
  t('A10 style.css carries .xed.no-anim{animation:none} and keeps the genuine-open pop',
    cssJs.includes('.xed.no-anim{animation:none}') && cssJs.includes('animation:xedPop .1s ease'));
  t('A11 the exact toasts + rename law from Task 539 ride along',
    appJs.includes('COPIED CATEGORY "') && appJs.includes('PASTED CATEGORY "') && appJs.includes("base + ' copy'"));
}

// shared boot: a fresh standalone chip page
async function freshPage(vp, opts = {}) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, ...opts });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.removeItem('chip:v1'); localStorage.removeItem('streamBadge.categoryClipboard.v1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  return { ctx, page };
}
async function openBadges(page) {
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await sleep(150);
}
async function ensureOpen(page) { // open every category so every row is measured
  const anyClosed = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp')].some((g) => !g.querySelector('.rows li.brow') && !!g.querySelector('.grp-toggle')));
  if (!anyClosed) return;
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const grp = [...document.querySelectorAll('#catalog .grp')].find((g) => !g.querySelector('.rows li.brow') && g.querySelector('.grp-toggle'));
      if (!grp) break;
      grp.querySelector('.grp-toggle').click(); // each click re-renders; the next find re-queries
    }
  });
  await sleep(200);
}

// ── B. the category row: Fill / Border / Text / COPY CATEGORY / + ADD — zero selects ──
{
  const { ctx, page } = await freshPage();
  await openBadges(page);
  await ensureOpen(page);
  const row = await page.evaluate(() => {
    const gs = document.querySelector('#catalog .grp .grp-style');
    if (!gs) return null;
    const kids = [...gs.children];
    return {
      n: kids.length,
      cols: kids.filter((k) => k.classList.contains('col')),
      order: kids.map((k) => k.classList.contains('col') ? ('col:' + (k.querySelector('span')?.textContent || '?'))
        : (k.tagName === 'SELECT' ? 'select' : 'btn:' + (k.textContent || '').trim())),
    };
  });
  t('B1 the category row has exactly 5 children', row && row.n === 5, row && row.order);
  t('B2 the row order is Fill / Border / Text / COPY CATEGORY / + ADD (Border RESTORED, COPY CATEGORY in the dropdown\'s slot)',
    row && row.order.join('|') === 'col:Fill|col:Border|col:Text|btn:COPY CATEGORY|btn:+ ADD', row && row.order.join('|'));
  t('B3 the row carries 3 color controls (Fill + Border + Text)', row && row.cols.length === 3, row && row.cols.length);
  const all = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp .grp-style')].map((gs) => ({
    cols: gs.querySelectorAll('.col').length,
    selects: gs.querySelectorAll('select').length,
    copy: !!([...gs.querySelectorAll('button')].find((b) => b.textContent.trim() === 'COPY CATEGORY')),
    border: !![...gs.querySelectorAll('.col')].find((c) => c.querySelector('span')?.textContent === 'Border'),
  })));
  t('B4 EVERY rendered category row: 3 color controls incl. Border + a COPY CATEGORY button', all.length > 0 && all.every((r) => r.cols === 3 && r.copy && r.border), all.length);
  t('B5 ZERO style dropdowns in ANY category row (the circled "bordered" select is gone)', all.every((r) => r.selects === 0), all.map((r) => r.selects).join(','));
  // the restored Border picker really WORKS: pick a colour → the stored pack + the rendered chips follow
  // (liveUpdate saves through rAFs + save()'s own debounce — wait the flush out before reading the store)
  const picked = '#ff0505';
  await page.evaluate((hex) => {
    const gs = document.querySelector('#catalog .grp .grp-style');
    const borderCol = [...gs.querySelectorAll('.col')].find((c) => c.querySelector('span')?.textContent === 'Border');
    const inp = borderCol && borderCol.querySelector('input[type=color]');
    if (!inp) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, hex);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }, picked);
  await sleep(900);
  const work = await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('chip:v1') || 'null');
    const chips = [...document.querySelector('#catalog .grp').querySelectorAll('.pv [style]')]
      .map((n) => n.style.borderColor).filter((v) => v && v !== 'transparent');
    return { ok: true, storedBorders: stored ? (stored.groups || []).map((g) => g.border) : null, chips };
  });
  t('B6 the restored Border picker WORKS: the pick reaches the stored pack AND the rendered chips',
    work.ok && Array.isArray(work.storedBorders) && work.storedBorders[0] === picked && work.chips.length > 0, work);
  // the badge editor keeps its own Border row; the Style-tab global row keeps 3 pickers + its select
  await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
  await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
  const edRows = await page.evaluate(() => ({
    fill: !!document.querySelector('.xed-backdrop [data-xed-color="fill"]'),
    border: !!document.querySelector('.xed-backdrop [data-xed-color="border"]'),
    text: !!document.querySelector('.xed-backdrop [data-xed-color="text"]'),
  }));
  t('B7 the badge editor keeps its own Background/Border/Text rows', edRows.fill && edRows.border && edRows.text, edRows);
  await page.evaluate(() => document.querySelector('.xed-backdrop .xed-x').click());
  await sleep(120);
  const globalRow = await page.evaluate(() => {
    document.querySelector('.sub.tabs button[data-tab="style"]').click();
    const g = document.querySelector('#global');
    return g ? { cols: g.querySelectorAll('.col').length, selects: g.querySelectorAll('select').length } : null;
  });
  t('B8 the Style-tab "Apply to every category" row keeps its 3 pickers + its own style dropdown (the "not another")',
    globalRow && globalRow.cols === 3 && globalRow.selects === 1, globalRow);
  await ctx.close();
}

// ── C. the gallery switch NEVER replays the entry pop (the glitch fix, probed per frame) ──
async function switchBattery(page, label, shotPrefix) {
  await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
  await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
  await sleep(250); // the genuine open's pop is free to finish here
  const openState = await page.evaluate(() => {
    const xed = document.querySelector('.xed-backdrop .xed');
    return { cls: xed.className, anims: xed.getAnimations().map((a) => a.animationName) };
  });
  t(label + '1 a genuine open keeps the entry pop (no .no-anim on the opened box)', !openState.cls.includes('no-anim'), openState.cls);
  await page.evaluate(() => { document.querySelector('.xed-backdrop').dataset.probe = '1'; });
  const lockBefore = await page.evaluate(() => document.documentElement.style.overflow === 'hidden' && document.body.style.overflow === 'hidden');
  const search = await page.$('.xed-g-search');
  await search.fill('4K');
  await sleep(200);
  const countText = await page.evaluate(() => document.querySelector('.xed-g-count').textContent);
  t(label + '2 the gallery search filters (count reads (N shown / M total))', /\(\d+ shown \/ \d+ total\)/.test(countText), countText);
  await page.screenshot({ path: SHOTS + '/' + shotPrefix + '_before_switch.png' });
  // THE PROBE: click the tile and sample the LIVE box every frame for 350ms —
  // opacity must never leave 1 and no animation may ever run on it.
  const probe = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.xed-g-tile')].find((x) => !x.classList.contains('active'));
    if (!tile) return null;
    const target = { bid: tile.dataset.bid, name: tile.querySelector('.xed-g-name').textContent };
    return new Promise((resolve) => {
      const samples = [];
      const t0 = performance.now();
      const tick = () => {
        const xed = document.querySelector('.xed-backdrop .xed'); // RE-query every frame — the content is swapped in place
        if (!xed) { samples.push({ gone: true }); }
        else {
          const cs = getComputedStyle(xed);
          samples.push({ o: cs.opacity, a: xed.getAnimations().map((x) => x.animationName).join(',') || '-', cls: xed.className.includes('no-anim') });
        }
        if (performance.now() - t0 < 350) requestAnimationFrame(tick);
        else resolve({ target, samples });
      };
      tile.click();
      requestAnimationFrame(tick);
    });
  });
  const after = await page.evaluate(() => {
    const bd = document.querySelector('.xed-backdrop');
    const xed = document.querySelector('.xed-backdrop .xed');
    return {
      sameInstance: !!bd && bd.dataset.probe === '1',
      backdrops: document.querySelectorAll('.xed-backdrop').length,
      title: document.querySelector('#xed-title')?.textContent || '',
      nameIn: document.querySelector('.xed-right input[aria-label="Name"]')?.value || '',
      activeBid: document.querySelector('.xed-g-tile.active')?.dataset.bid || null,
      searchKept: document.querySelector('.xed-g-search')?.value || '',
      lock: document.documentElement.style.overflow === 'hidden' && document.body.style.overflow === 'hidden',
      cls: xed ? xed.className : '(none)',
      animsNow: xed ? xed.getAnimations().map((a) => a.animationName) : ['(none)'],
    };
  });
  const n = probe ? probe.samples.length : 0;
  t(label + '3 the per-frame probe sampled the live box (~20+ frames over 350ms)', n >= 15, n);
  t(label + '4 the box NEVER left opacity 1 during the switch (no invisible frame — the owner\'s glitch)',
    !!probe && probe.samples.every((s) => !s.gone && s.o === '1'), probe && [...new Set(probe.samples.map((s) => s.gone ? 'GONE' : s.o))].join(','));
  t(label + '5 NO animation ever ran on the swapped-in box (the xedPop replay was the glitch)',
    !!probe && probe.samples.every((s) => !s.gone && s.a === '-'), probe && [...new Set(probe.samples.map((s) => s.gone ? 'GONE' : s.a))].join(','));
  t(label + '6 the swapped box carries .no-anim (switch ≠ open)', after.cls.includes('no-anim'), after.cls);
  t(label + '7 the SAME backdrop element instance survives the switch (no close/reopen)', after.sameInstance, after.sameInstance);
  t(label + '8 exactly ONE backdrop in the DOM after the switch', after.backdrops === 1, after.backdrops);
  t(label + '9 the box now edits the clicked badge (title + Name follow)', after.title === 'Editing: ' + (probe && probe.target.name) && after.nameIn === (probe && probe.target.name), after.title + ' / ' + after.nameIn);
  t(label + '10 the clicked tile is the .active tile', after.activeBid === (probe && probe.target.bid), after.activeBid);
  t(label + '11 the search text survives the switch (Task-538 law kept)', after.searchKept === '4K', after.searchKept);
  t(label + '12 the Task-533 scroll lock holds before AND after the switch', lockBefore && after.lock, lockBefore + '/' + after.lock);
  await page.screenshot({ path: SHOTS + '/' + shotPrefix + '_after_switch.png' });
  // a second switch back — the law must hold on EVERY switch
  await page.evaluate(() => { const s = document.querySelector('.xed-g-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(150);
  const probe2 = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.xed-g-tile')].find((x) => !x.classList.contains('active'));
    if (!tile) return null;
    return new Promise((resolve) => {
      const samples = [];
      const t0 = performance.now();
      const tick = () => {
        const xed = document.querySelector('.xed-backdrop .xed');
        samples.push(xed ? getComputedStyle(xed).opacity : 'GONE');
        if (performance.now() - t0 < 350) requestAnimationFrame(tick);
        else resolve({ samples: [...new Set(samples)] });
      };
      tile.click();
      requestAnimationFrame(tick);
    });
  });
  t(label + '13 the SECOND switch is equally clean (opacity pinned at 1 throughout)',
    !!probe2 && probe2.samples.length === 1 && probe2.samples[0] === '1', probe2 && probe2.samples.join(','));
  const still = await page.evaluate(() => ({ n: document.querySelectorAll('.xed-backdrop').length, same: document.querySelector('.xed-backdrop')?.dataset.probe === '1' }));
  t(label + '14 still the same single backdrop after two switches', still.n === 1 && still.same, still);
}
{
  const { ctx, page } = await freshPage({ width: 1280, height: 900 });
  await openBadges(page);
  await ensureOpen(page);
  await switchBattery(page, 'C', 't540_desktop');
  await ctx.close();
}
{
  // the owner's recording is an iPhone — run the same battery on a phone-size touch viewport
  const { ctx, page } = await freshPage({ width: 390, height: 844 }, { deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await openBadges(page);
  await ensureOpen(page);
  await switchBattery(page, 'P', 't540_phone');
  await page.screenshot({ path: SHOTS + '/t540_phone_full.png' });
  await ctx.close();
}

// ── D. copy/paste category from the new slot: exact toasts + the rename law ──
{
  const { ctx, page } = await freshPage();
  await openBadges(page);
  await ensureOpen(page);
  const src = await page.evaluate(() => {
    const grp = document.querySelector('#catalog .grp');
    const tg = grp.querySelector('.grp-toggle');
    const name = (tg && tg.childNodes[1] && tg.childNodes[1].textContent.trim()) || '';
    const rows = [...grp.querySelectorAll('.rows li.brow')];
    if (rows.length > 1) {
      const cb = rows[1].querySelector('input[type=checkbox]');
      if (cb.checked) cb.click();
    }
    return { name, count: rows.length, statesAfter: [...document.querySelector('#catalog .grp').querySelectorAll('.rows li.brow')].map((r) => r.querySelector('input[type=checkbox]').checked) };
  });
  await sleep(150);
  await page.evaluate(() => { const grp = document.querySelector('#catalog .grp'); [...grp.querySelectorAll('button')].find((b) => b.textContent.trim() === 'COPY CATEGORY').click(); });
  await sleep(150);
  const copyToast = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('D1 the copy toast is EXACTLY COPIED CATEGORY "<name>" (copy lives in its new slot)', copyToast === `COPIED CATEGORY "${src.name}"`, copyToast);
  await page.evaluate(() => document.querySelector('#btn-paste-cat').click());
  await sleep(250);
  const pasteToast = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('D2 the paste toast is EXACTLY PASTED CATEGORY "<name> copy"', pasteToast === `PASTED CATEGORY "${src.name} copy"`, pasteToast);
  const pasted = await page.evaluate((want) => {
    const grps = [...document.querySelectorAll('#catalog .grp')];
    const g = grps.find((x) => { const tg = x.querySelector('.grp-toggle'); return tg && tg.childNodes[1] && tg.childNodes[1].textContent.trim() === want; });
    if (!g) return null;
    const rows = [...g.querySelectorAll('.rows li.brow')];
    return { name: g.querySelector('.grp-toggle').childNodes[1].textContent.trim(), n: rows.length, states: rows.map((r) => r.querySelector('input[type=checkbox]').checked) };
  }, src.name + ' copy');
  t('D3 the pasted category is renamed "<name> copy", opened, exact toggles',
    pasted && pasted.name === src.name + ' copy' && pasted.n === src.count && JSON.stringify(pasted.states) === JSON.stringify(src.statesAfter), pasted);
  await ctx.close();
}

// ── E. zero console errors ──
t('E1 zero console errors through every phase', errs.length === 0, errs.slice(0, 4));

console.log(`\n${pass} ok / ${fail} FAIL`);
if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); }
await browser.close();
process.exit(fail ? 1 : 0);
