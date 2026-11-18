/* ═══ ERA RECORD — Task 594 (2026-11-19) ═══ This script's editor/gallery surfaces were
   REMOVED by owner order: "Remove our old editor completely with gallery badges as well and
   upgrade everything with this new badge editor" — the Task-529 ✎ modal box, the Badge
   Gallery above it, the chip strip and the Use-design flow are gone, replaced by the
   full-screen FR repo editor (chip/fr/create.html) with Cancel/Save and per-badge saved
   designs (b.fr). The pins below reference the removed DOM (.xed*, .xed-g-*) and can no
   longer run; their findings live in git history, exactly like the Task-549 engine-era
   records. The Task-594 law is proven end-to-end by scripts/task594_e2e.mjs. ═══ */
// Task 538 — real-browser E2E for the Badger laws (default :7788; pass a base URL for production).
// The owner's four orders, each pinned below in the user's own surfaces:
//   A family tags (data-v=40 / ?v=53 ×4 / CHIP_V 44 / regex 41 / manifest.version matches the VERSION constant in src/index.js / configure ?v=547 ×2 / html pin ?v=301)
//   B the credits sections are GONE from every tab (footer + credit-list + borrow-credit + the hint's credit promise)
//   C the NEW CATEGORY label (+ New category button, created name, paste button sits BELOW it)
//   D COPY/PASTE CATEGORY (the Nintle/Badger law): COPY CATEGORY beside + ADD on every open
//     category; the paste restores the name, every badge and the EXACT on/off toggle states
//     in one press; a second paste adds a second copy; an empty paste refuses honestly
//   E the Badger Badge Gallery inside the editor box: exists ONLY while the box is open,
//     sits ABOVE the near-black preview, "(N shown / M total)" count, "Search badges..."
//     filters name+pattern, a tile click switches the editing target (search text survives),
//     the active tile follows live edits (name + on/off dim)
//   F zero console errors through every phase
// Run: node scripts/task538_badger_laws_e2e.mjs [BASE]
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) : '') + (got !== undefined ? ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const consoleGuard = (page, bag) => {
  page.on('pageerror', (e) => bag.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return; // the borrow phase probes external-ish image URLs on purpose
    bag.push('console: ' + m.text());
  });
};
const errs = [];

// ── A. family tags ──
{
  const [chip, regex, cat, manifest, confHtml, confJs] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/public/configure.js?v=289').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chip.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chip.match(/\?v=53/g) || []).length === 4, (chip.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 (regex.js v=27 / bridge v=51 family-wide)',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('regex.js?v=27') && regex.includes('embed-bridge.js?v=53'));
  t('A4 catalog.js CHIP_V "46"', cat.includes('window.CHIP_V = "53"'));
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  t('A6 the served /chip/ HTML carries no credits markup', !/(?:id="credits"|credit-list|borrow-credit)/.test(chip));
  t('A7 configure.js rides ?v=547 chip busters ×2', (confJs.match(/\?v=547/g) || []).length === 2, (confJs.match(/\?v=547/g) || []).length);
  t('A8 the served /configure keeps the Task-354 content-sha tag law', /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml));
  const appJs = await fetch(BASE + '/chip/app.js?v=53').then((r) => r.text());
  t('A9 app.js serves the Task-538 laws (copy/paste + gallery, credits path gone)',
    appJs.includes("'COPY CATEGORY'") && appJs.includes('streamBadge.categoryClipboard.v1') && appJs.includes('xedRenderGallery') && !/renderCredits|credit-list|borrow-credit/.test(appJs));
}

// shared boot: a fresh standalone chip page
async function freshPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.removeItem('chip:v1'); localStorage.removeItem('streamBadge.categoryClipboard.v1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }); // boot marker (renderAll ran; the badges tab itself may be hidden)
  return { ctx, page };
}

// ── B. the credits sections are GONE ──
{
  const { ctx, page } = await freshPage();
  for (const tab of ['start', 'style', 'badges', 'export']) {
    await page.evaluate((tb) => document.querySelector(`.sub.tabs button[data-tab="${tb}"]`).click(), tab);
    await sleep(120);
    const seen = await page.evaluate(() => !!document.querySelector('#credits, #credit-list, #borrow-credit'));
    t(`B1 no credits markup visible on the ${tab.toUpperCase()} tab`, !seen);
  }
  const hint = await page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="style"]').click(); return document.querySelector('#borrow-box .hint').textContent; });
  t('B2 the borrow hint no longer promises a credit below', !/credit below/i.test(hint), hint.slice(-80));
  await ctx.close();
}

// ── C. the NEW CATEGORY label ──
{
  const { ctx, page } = await freshPage();
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  t('C1 the create button reads "+ New category"', (await page.textContent('#btn-new')).trim() === '+ New category');
  t('C2 the paste button sits DIRECTLY BELOW the create button', await page.evaluate(() => document.getElementById('btn-new').nextElementSibling && document.getElementById('btn-new').nextElementSibling.id === 'btn-paste-cat'));
  await page.click('#btn-new');
  await sleep(200);
  const lastGrp = page.locator('#catalog .grp').last();
  const renameVal = await lastGrp.locator('input[aria-label="Category name"]').inputValue();
  t('C3 the created category is born "New category" with its rename row open', renameVal === 'New category', renameVal);
  t('C4 the paste button reads "Paste category"', (await page.textContent('#btn-paste-cat')).trim() === 'Paste category');
  await ctx.close();
}

// ── D. COPY / PASTE CATEGORY (the Badger law) ──
{
  const { ctx, page } = await freshPage();
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  // open EVERY category so each one carries its own + ADD / COPY CATEGORY row
  await page.evaluate(() => {
    document.querySelectorAll('#catalog .grp-toggle').forEach((b) => { if (b.getAttribute('aria-expanded') === 'false') b.click(); });
  });
  await sleep(250);
  const groups = await page.evaluate(() => document.querySelectorAll('#catalog .grp').length);
  const copyBtns = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp-style .add-badge')].filter((b) => b.textContent === 'COPY CATEGORY').length);
  t('D1 COPY CATEGORY sits beside + ADD on EVERY open category', groups >= 2 && copyBtns === groups, { groups, copyBtns });

  // turn ONE badge off inside the first category, then copy it
  const first = page.locator('#catalog .grp').first();
  const offLabel = await first.locator('.brow input[type=checkbox]').first().getAttribute('aria-label');
  await first.locator('.brow input[type=checkbox]').first().uncheck(); // the real user path: click the toggle
  await sleep(200);
  await first.locator('.grp-style .add-badge', { hasText: 'COPY CATEGORY' }).click();
  await sleep(200);
  const copied = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('streamBadge.categoryClipboard.v1') || 'null'); } catch (e) { return null; } });
  t('D2 the copy confirms EXACTLY COPIED CATEGORY "<name>" (Task-539 law)', (await page.textContent('#toast')) === (copied ? `COPIED CATEGORY "${copied.group.name}"` : '?'), await page.textContent('#toast'));
  t('D3 the clipboard payload snapshots group + badges (Badger\u2019s storage law)', !!copied && copied.group && Array.isArray(copied.badges) && copied.badges.length > 0 && copied.version === 1, copied && { name: copied.group && copied.group.name, n: copied.badges && copied.badges.length });

  // paste → the copy appears OPEN at the end with the same name and the same toggles
  await page.click('#btn-paste-cat');
  await sleep(300);
  const pasted = await page.evaluate(() => {
    const g = document.querySelector('#catalog .grp:last-child');
    return {
      name: g.querySelector('.grp-toggle, input[aria-label="Category name"]').textContent || g.querySelector('input[aria-label="Category name"]')?.value,
      open: (g.querySelector('.grp-toggle') || {}).getAttribute ? g.querySelector('.grp-toggle').getAttribute('aria-expanded') : null,
      rows: [...g.querySelectorAll('.brow')].map((r) => ({ label: r.querySelector('input').getAttribute('aria-label'), on: r.querySelector('input').checked })),
    };
  });
  t('D4 the pasted category SHOWS immediately, open, with the copied name', pasted.open === 'true' && pasted.name && copied && pasted.name.includes(copied.group.name) && pasted.rows.length === copied.badges.length, { name: pasted.name, want: copied && copied.group && copied.group.name });
  const origRows = await first.locator('.brow input[type=checkbox]').evaluateAll((els) => els.map((e) => ({ label: e.getAttribute('aria-label'), on: e.checked })));
  t('D5 every pasted badge carries the EXACT copied on/off toggle states', JSON.stringify(origRows) === JSON.stringify(pasted.rows), { orig: origRows.length, pasted: pasted.rows.length });
  t('D6 the badge we turned off before copying is OFF in the paste too',
    pasted.rows.some((r) => r.label === offLabel && r.on === false) && origRows.some((r) => r.label === offLabel && r.on === false), offLabel);
  t('D7 the paste confirms EXACTLY PASTED CATEGORY "<name> copy" (Task-539 law: renamed + short)', (await page.textContent('#toast')) === (copied ? `PASTED CATEGORY "${copied.group.name} copy"` : '?'), await page.textContent('#toast'));

  // a second paste → a second independent copy (unique ids, both survive)
  await page.click('#btn-paste-cat');
  await sleep(300);
  const dup = await page.evaluate(() => ({
    grps: document.querySelectorAll('#catalog .grp').length,
    lastTwoSame: (() => {
      const gs = document.querySelectorAll('#catalog .grp');
      const a = gs[gs.length - 2].querySelector('.grp-toggle'), b = gs[gs.length - 1].querySelector('.grp-toggle');
      return a && b && a.textContent.replace(/[▸▾]\s*/, '').trim().split(/\s*\d+\/\d+$/)[0].trim() === b.textContent.replace(/[▸▾]\s*/, '').trim().split(/\s*\d+\/\d+$/)[0].trim();
    })(),
  }));
  t('D8 a second paste adds a SECOND copy of the same category', dup.grps === groups + 2 && dup.lastTwoSame, dup);

  // an empty clipboard refuses honestly
  const { ctx: ctx2, page: page2 } = await freshPage();
  await page2.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await page2.click('#btn-paste-cat');
  await sleep(200);
  t('D9 an empty clipboard refuses honestly', /No copied category found yet\. Copy a category first\./.test((await page2.textContent('#toast')) || ''), await page2.textContent('#toast'));
  await ctx2.close();
  await ctx.close();
}

// ── E. the Badger Badge Gallery inside the editor box ──
{
  const { ctx, page } = await freshPage();
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  t('E0 the gallery does NOT exist while the editor is closed', await page.evaluate(() => !document.querySelector('.xed-gal')));
  await page.locator('.brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed', { timeout: 30000 });
  await sleep(200);
  const geo = await page.evaluate(() => {
    const gal = document.querySelector('.xed .xed-gal');
    const prev = document.querySelector('.xed .xed-preview');
    const left = document.querySelector('.xed .xed-left');
    return {
      gal: !!gal, prev: !!prev,
      above: !!(gal && prev && left && left.firstElementChild === gal && gal.nextElementSibling === prev),
      title: gal && gal.querySelector('.xed-g-title') ? gal.querySelector('.xed-g-title').textContent : '',
      count: gal && gal.querySelector('.xed-g-count') ? gal.querySelector('.xed-g-count').textContent : '',
      search: gal && gal.querySelector('.xed-g-search') ? gal.querySelector('.xed-g-search').placeholder : '',
      tiles: gal ? gal.querySelectorAll('.xed-g-tile').length : 0,
      active: gal ? gal.querySelector('.xed-g-tile.active') : null,
      named: [...(gal ? gal.querySelectorAll('.xed-g-tile .xed-g-name') : [])].slice(0, 3).map((n) => n.textContent),
    };
  });
  t('E1 the gallery lives INSIDE the open box, directly ABOVE the near-black preview', geo.gal && geo.prev && geo.above, geo);
  t('E2 the header reads "Badge Gallery" + Badger\u2019s "(N shown / M total)" count', /^Badge Gallery/.test(geo.title) && /^\(\d+ shown \/ \d+ total\)$/.test(geo.count), { title: geo.title, count: geo.count });
  t('E3 the search input is Badger\u2019s "Search badges..."', geo.search === 'Search badges...', geo.search);
  const total = await page.evaluate(() => document.querySelectorAll('.xed-g-tile').length);
  const shown = parseInt((geo.count.match(/\((\d+) shown/) || [])[1] || '0', 10);
  t('E4 the grid shows EVERY badge the pack carries (all categories)', geo.tiles === shown && shown === parseInt((geo.count.match(/\/ (\d+) total\)$/)[1] || '0'), 10) && geo.tiles > 10, { tiles: total, count: geo.count });
  t('E5 each tile is the badge chip + its name', geo.named.length >= 3 && geo.named.every((n) => n && n.length > 0), geo.named);

  // the active tile is the badge being edited
  const editingName = (await page.textContent('#xed-title')).replace(/^Editing: /, '');
  const activeName = await page.evaluate(() => { const a = document.querySelector('.xed-g-tile.active .xed-g-name'); return a ? a.textContent : null; });
  t('E6 the tile of the badge being edited carries .active + aria-pressed', activeName === editingName, { editingName, activeName });

  // search filters name + pattern (Badger's law) and the count follows
  await page.fill('.xed-g-search', '4k');
  await sleep(200);
  const filtered = await page.evaluate(() => ({
    count: document.querySelector('.xed-g-count').textContent,
    tiles: document.querySelectorAll('.xed-g-tile').length,
    names: [...document.querySelectorAll('.xed-g-tile .xed-g-name')].map((n) => n.textContent),
  }));
  t('E7 the search filters the grid + the count line follows', /^\(\d+ shown \/ \d+ total\)$/.test(filtered.count) && filtered.tiles > 0 && filtered.tiles < total, filtered);

  // a tile click switches the editing target — the search text SURVIVES the switch
  const otherName = filtered.names.find((n) => n !== editingName);
  await page.locator('.xed-g-tile', { hasText: otherName }).first().click();
  await sleep(300);
  const after = await page.evaluate(() => ({
    title: document.querySelector('#xed-title').textContent,
    active: document.querySelector('.xed-g-tile.active .xed-g-name') ? document.querySelector('.xed-g-tile.active .xed-g-name').textContent : null,
    search: document.querySelector('.xed-g-search').value,
    galStill: !!document.querySelector('.xed-gal'),
  }));
  t('E8 a tile click switches the editor to that badge, gallery + search survive', after.title === 'Editing: ' + otherName && after.active === otherName && after.search === '4k' && after.galStill, after);

  // live tile sync: rename → the tile name follows; include-off → the tile dims
  await page.fill('.xed input[aria-label="Name"]', 'Renamed Tile');
  await sleep(400); // liveUpdate rides a rAF
  const sync = await page.evaluate(() => ({
    tileName: document.querySelector('.xed-g-tile.active .xed-g-name').textContent,
    boxTitle: document.querySelector('#xed-title').textContent,
  }));
  t('E9 the active tile follows the live rename (Badger\u2019s scheduleBadgePreview law)', sync.tileName === 'Renamed Tile' && sync.boxTitle === 'Editing: Renamed Tile', sync);
  await page.uncheck('.xed input[aria-label="Include in pack"]');
  await sleep(300);
  t('E10 include-off dims the active tile (.is-disabled)', await page.evaluate(() => document.querySelector('.xed-g-tile.active').classList.contains('is-disabled')));
  await page.check('.xed input[aria-label="Include in pack"]');
  await sleep(300);
  t('E11 include-on un-dims the tile', await page.evaluate(() => !document.querySelector('.xed-g-tile.active').classList.contains('is-disabled')));

  // Escape closes and the gallery dies with the box
  await page.keyboard.press('Escape');
  await sleep(200);
  t('E12 the gallery exists ONLY while the box is open', await page.evaluate(() => !document.querySelector('.xed') && !document.querySelector('.xed-gal')));
  await ctx.close();
}

// ── F. zero console errors across every phase ──
t('F1 zero console/page errors through the whole suite', errs.length === 0, errs.slice(0, 4));

await browser.close();
console.log(`\n${pass} ok / ${fail} FAIL${fail ? ' — ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
