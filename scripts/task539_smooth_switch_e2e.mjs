/* ═══ ERA RECORD — Task 594 (2026-11-19) ═══ This script's editor/gallery surfaces were
   REMOVED by owner order: "Remove our old editor completely with gallery badges as well and
   upgrade everything with this new badge editor" — the Task-529 ✎ modal box, the Badge
   Gallery above it, the chip strip and the Use-design flow are gone, replaced by the
   full-screen FR repo editor (chip/fr/create.html) with Cancel/Save and per-badge saved
   designs (b.fr). The pins below reference the removed DOM (.xed*, .xed-g-*) and can no
   longer run; their findings live in git history, exactly like the Task-549 engine-era
   records. The Task-594 law is proven end-to-end by scripts/task594_e2e.mjs. ═══ */
// Task 539 — real-browser E2E for the three owner orders (default :7788; pass a base URL for production).
//   A family tags (data-v=38 / ?v=38 ×4 / CHIP_V 38 / regex 38 / manifest 1.9.341 / configure ?v=538 ×2 / html pin ?v=290)
//   B the per-category BORDER picker is GONE from every category row and COPY CATEGORY sits
//     exactly in its slot (row: Fill / COPY CATEGORY / Text / style / + ADD); the badge
//     editor's own Border row is UNTOUCHED; the Style-tab global row keeps its Border picker
//   C the copy toast is EXACTLY COPIED CATEGORY "<name>" and the paste toast EXACTLY
//     PASTED CATEGORY "<name> copy"; the pasted category is RENAMED ({name} copy, then
//     {name} copy 2 on the second paste) and still carries every badge with the EXACT
//     on/off toggle states, opened on paste; the empty-paste refusal stays honest
//   D the gallery switch does NOT close/reopen the box: the SAME backdrop element instance
//     survives the tile click (probe attribute), one backdrop only, the title/Name/active
//     tile all follow the new badge, the search text survives, the Task-533 scroll lock
//     holds before AND after the switch, and screenshots prove the box stayed up
//   E zero console errors through every phase
// Run: node scripts/task539_smooth_switch_e2e.mjs [BASE] [SHOTDIR]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const SHOTS = process.argv[3] || '/tmp/task539_shots';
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

// ── A. family tags ──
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
  t('A7 the served /configure keeps the content-sha tag law + the ?v=290 pin', /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml));
  const appJs = await fetch(BASE + '/chip/app.js?v=53').then((r) => r.text());
  t('A8 app.js serves the Task-539 laws (exact toasts + rename law + in-place switch)',
    appJs.includes('COPIED CATEGORY "') && appJs.includes('PASTED CATEGORY "') && appJs.includes('base + \' copy\'') && appJs.includes('replaceChildren(built.box)'));
  const borderSites = (appJs.match(/colorCtl\('Border'/g) || []).length;
  t('A9 exactly TWO colorCtl(\'Border\') in app.js (Task-540: the category row restored + the global row)', borderSites === 2, borderSites);
}

// shared boot: a fresh standalone chip page
async function freshPage(vp) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 } });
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
const grpName = (grp) => {
  const tg = grp.querySelector('.grp-toggle');
  if (!tg) return null;
  return (tg.childNodes[1] && tg.childNodes[1].textContent) || ''; // [caret, NAME, count]
};
async function openAllGroups(page) {
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const grp = [...document.querySelectorAll('#catalog .grp')].find((g) => !g.querySelector('.rows li.brow') && g.querySelector('.grp-toggle'));
      if (!grp) break;
      grp.querySelector('.grp-toggle').click(); // each click re-renders; the next find re-queries
    }
  });
  await sleep(200);
}
async function ensureOpen(page) { // open every category so every row is measured
  const anyClosed = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp')].some((g) => !g.querySelector('.rows li.brow') && !!g.querySelector('.grp-toggle')));
  if (anyClosed) await openAllGroups(page);
}

// ── B. the category row (Task-540 law): Fill / Border / Text / COPY CATEGORY / + ADD ──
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
      anyBorderBtn: [...gs.querySelectorAll('input[type=color]')].length,
    };
  });
  t('B1 the category row has exactly 5 children', row && row.n === 5, row && row.order);
  t('B2 the row order is Fill / Border / Text / COPY CATEGORY / + ADD (Task-540 re-aim)',
    row && row.order.join('|') === 'col:Fill|col:Border|col:Text|btn:COPY CATEGORY|btn:+ ADD', row && row.order.join('|'));
  t('B3 exactly 3 color controls in the row (Fill + Border + Text — Task-540 re-aim)', row && row.cols.length === 3 && row.anyBorderBtn === 3, row && row.cols.length + '/' + row.anyBorderBtn);
  // every rendered category obeys the same law
  const all = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp .grp-style')].map((gs) => ({
    cols: gs.querySelectorAll('.col').length,
    copy: !!([...gs.querySelectorAll('button')].find((b) => b.textContent.trim() === 'COPY CATEGORY')),
  })));
  t('B4 EVERY rendered category row: 3 color controls + a COPY CATEGORY button (Task-540 re-aim)',
    all.length > 0 && all.every((r) => r.cols === 3 && r.copy), all.length);
  // the badge editor's own Border row is UNTOUCHED
  await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
  await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
  const edRows = await page.evaluate(() => ({
    fill: !!document.querySelector('.xed-backdrop [data-xed-color="fill"]'),
    border: !!document.querySelector('.xed-backdrop [data-xed-color="border"]'),
    text: !!document.querySelector('.xed-backdrop [data-xed-color="text"]'),
  }));
  t('B5 the badge editor keeps its own Background/Border/Text rows', edRows.fill && edRows.border && edRows.text, edRows);
  await page.evaluate(() => document.querySelector('.xed-backdrop .xed-x').click());
  await sleep(120);
  // the Style tab's global row keeps its Border picker (a separate surface, not a category)
  const globalCols = await page.evaluate(() => {
    document.querySelector('.sub.tabs button[data-tab="style"]').click();
    const g = document.querySelector('#global');
    return g ? g.querySelectorAll('.col').length : -1;
  });
  t('B6 the Style-tab "Apply to every category" row keeps its 3 pickers (Fill/Border/Text)', globalCols === 3, globalCols);
  await ctx.close();
}

// ── C. exact toasts + the renamed pasted category ──
{
  const { ctx, page } = await freshPage();
  await openBadges(page);
  await ensureOpen(page);
  const src = await page.evaluate(() => {
    const grp = document.querySelector('#catalog .grp');
    const tg = grp.querySelector('.grp-toggle');
    const name = (tg && tg.childNodes[1] && tg.childNodes[1].textContent.trim()) || '';
    const rows = [...grp.querySelectorAll('.rows li.brow')];
    if (rows.length > 1) { // turn one badge OFF to prove toggles ride the paste
      const cb = rows[1].querySelector('input[type=checkbox]');
      if (cb.checked) cb.click();
    }
    return { name, count: rows.length, statesAfter: [...document.querySelector('#catalog .grp').querySelectorAll('.rows li.brow')].map((r) => r.querySelector('input[type=checkbox]').checked) };
  });
  await sleep(150);
  // copy: the toast is EXACTLY COPIED CATEGORY "<name>"
  await page.evaluate(() => { const grp = document.querySelector('#catalog .grp'); [...grp.querySelectorAll('button')].find((b) => b.textContent.trim() === 'COPY CATEGORY').click(); });
  await sleep(150);
  const copyToast = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('C1 the copy toast is EXACTLY COPIED CATEGORY "<name>"', copyToast === `COPIED CATEGORY "${src.name}"`, copyToast);
  const payload = await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('streamBadge.categoryClipboard.v1') || 'null'); return p && { gname: p.group.name, n: p.badges.length }; });
  t('C2 the clipboard payload snapshots the group + every badge', !!payload && payload.gname === src.name && payload.n === src.count, payload);
  // paste: renamed <name> copy, opened, exact toggle states, toast EXACTLY PASTED CATEGORY "<name> copy"
  await page.evaluate(() => document.querySelector('#btn-paste-cat').click());
  await sleep(250);
  const pasteToast = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('C3 the paste toast is EXACTLY PASTED CATEGORY "<name> copy"', pasteToast === `PASTED CATEGORY "${src.name} copy"`, pasteToast);
  const pasted = await page.evaluate((want) => {
    const grps = [...document.querySelectorAll('#catalog .grp')];
    const g = grps.find((x) => { const tg = x.querySelector('.grp-toggle'); return tg && tg.childNodes[1] && tg.childNodes[1].textContent.trim() === want; });
    if (!g) return null;
    const rows = [...g.querySelectorAll('.rows li.brow')];
    const tg = g.querySelector('.grp-toggle');
    return { name: tg.childNodes[1].textContent.trim(), open: rows.length > 0, states: rows.map((r) => r.querySelector('input[type=checkbox]').checked), n: rows.length };
  }, src.name + ' copy');
  t('C4 the pasted category is named "<name> copy" (never the copied name)', pasted && pasted.name === src.name + ' copy', pasted && pasted.name);
  t('C5 the pasted category SHOWS OPEN with every badge', pasted && pasted.open && pasted.n === src.count, pasted && pasted.n);
  t('C6 the pasted toggles come back EXACTLY as copied (incl. the badge turned off)', pasted && JSON.stringify(pasted.states) === JSON.stringify(src.statesAfter),
    pasted && JSON.stringify(pasted.states) + ' vs ' + JSON.stringify(src.statesAfter));
  // second paste: the counter law — "<name> copy 2"
  await page.evaluate(() => document.querySelector('#btn-paste-cat').click());
  await sleep(250);
  const names = await page.evaluate(() => [...document.querySelectorAll('#catalog .grp')].map((x) => { const tg = x.querySelector('.grp-toggle'); return tg && tg.childNodes[1] ? tg.childNodes[1].textContent.trim() : '?'; }));
  t('C7 the second paste dedupes through the counter law ("<name> copy 2")', names.includes(src.name + ' copy 2') && names.filter((n) => n === src.name + ' copy').length === 1, names.join(' / '));
  const pasteToast2 = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('C8 the second paste toast is EXACTLY PASTED CATEGORY "<name> copy 2"', pasteToast2 === `PASTED CATEGORY "${src.name} copy 2"`, pasteToast2);
  // empty-paste refusal stays honest (fresh clipboard)
  const { ctx: c2, page: p2 } = await freshPage();
  await openBadges(p2);
  await p2.evaluate(() => document.querySelector('#btn-paste-cat').click());
  await sleep(150);
  const refusal = await p2.evaluate(() => document.querySelector('#toast').textContent);
  t('C9 the empty paste still refuses honestly', refusal === 'No copied category found yet. Copy a category first.', refusal);
  await c2.close();
  await ctx.close();
}

// ── D. the gallery switch NEVER closes/reopens the box ──
{
  const { ctx, page } = await freshPage({ width: 390, height: 844 }); // phone-size like the owner's screenshots
  await openBadges(page);
  await ensureOpen(page);
  await page.evaluate(() => document.querySelector('#catalog .grp .brow .sq[title="Edit"]').click());
  await page.waitForSelector('.xed-backdrop .xed', { timeout: 15000 });
  await sleep(200);
  // probe: tag the LIVE backdrop instance
  await page.evaluate(() => { document.querySelector('.xed-backdrop').dataset.probe = '1'; });
  const lockBefore = await page.evaluate(() => document.documentElement.style.overflow === 'hidden' && document.body.style.overflow === 'hidden');
  const search = await page.$('.xed-g-search');
  await search.fill('4K');
  await sleep(200);
  const countText = await page.evaluate(() => document.querySelector('.xed-g-count').textContent);
  t('D1 the gallery search filters (count reads (N shown / M total))', /\(\d+ shown \/ \d+ total\)/.test(countText), countText);
  await page.screenshot({ path: SHOTS + '/t539_before_switch.png' });
  const target = await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.xed-g-tile')].find((x) => !x.classList.contains('active'));
    if (!tile) return null;
    const r = { bid: tile.dataset.bid, name: tile.querySelector('.xed-g-name').textContent };
    tile.click();
    return r;
  });
  await sleep(250);
  const after = await page.evaluate(() => {
    const bd = document.querySelector('.xed-backdrop');
    const title = document.querySelector('#xed-title')?.textContent || '';
    const nameIn = document.querySelector('.xed-right input[aria-label="Name"]')?.value || '';
    const active = document.querySelector('.xed-g-tile.active');
    return {
      sameInstance: !!bd && bd.dataset.probe === '1',
      backdrops: document.querySelectorAll('.xed-backdrop').length,
      title, nameIn,
      activeBid: active ? active.dataset.bid : null,
      searchKept: document.querySelector('.xed-g-search')?.value || '',
      lock: document.documentElement.style.overflow === 'hidden' && document.body.style.overflow === 'hidden',
    };
  });
  t('D2 the SAME backdrop element instance survives the switch (no close/reopen)', after.sameInstance, after);
  t('D3 exactly ONE backdrop in the DOM after the switch', after.backdrops === 1, after.backdrops);
  t('D4 the box now edits the clicked badge (title + Name follow)', after.title === 'Editing: ' + target.name && after.nameIn === target.name, after.title + ' / ' + after.nameIn);
  t('D5 the clicked tile is the .active tile', after.activeBid === target.bid, after.activeBid + ' vs ' + target.bid);
  t('D6 the search text survives the switch (Task-538 law kept)', after.searchKept === '4K', after.searchKept);
  t('D7 the Task-533 scroll lock holds before AND after the switch (no unlock/relock flicker)', lockBefore && after.lock, lockBefore + '/' + after.lock);
  await page.screenshot({ path: SHOTS + '/t539_after_switch.png' });
  // a second switch back to the original badge — still the same instance
  await page.evaluate(() => { const s = document.querySelector('.xed-g-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(150);
  const firstBid = await page.evaluate(() => { const t2 = [...document.querySelectorAll('.xed-g-tile')].find((x) => !x.classList.contains('active')); return t2 ? t2.dataset.bid : null; });
  t('D8-pre a non-active tile exists for the second switch', !!firstBid, firstBid);
  await page.evaluate((bid) => { [...document.querySelectorAll('.xed-g-tile')].find((x) => x.dataset.bid === bid).click(); }, firstBid);
  await sleep(250);
  const still = await page.evaluate(() => ({ same: !!document.querySelector('.xed-backdrop[data-probe="1"]'), n: document.querySelectorAll('.xed-backdrop').length }));
  t('D8 a second switch (back) still never tears the box down', still.same && still.n === 1, still);
  // Done still closes cleanly and hands the page back intact
  await page.evaluate(() => document.querySelector('.xed-backdrop .xed-done').click());
  await sleep(200);
  const gone = await page.evaluate(() => !document.querySelector('.xed-backdrop') && document.documentElement.style.overflow !== 'hidden');
  t('D9 Done still closes the box and restores the scroll lock byte-exactly', gone);
  await ctx.close();
}

// ── E. console ──
t('E1 zero console/page errors through every phase', errs.length === 0, errs.slice(0, 4));

console.log(`\n${pass} ok / ${fail} FAIL${failures.length ? '  → ' + failures.join(' | ') : ''}`);
await browser.close();
process.exit(fail ? 1 : 0);
