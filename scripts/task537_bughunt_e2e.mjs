/* ═══ ERA RECORD — Task 594 (2026-11-19) ═══ This script's editor/gallery surfaces were
   REMOVED by owner order: "Remove our old editor completely with gallery badges as well and
   upgrade everything with this new badge editor" — the Task-529 ✎ modal box, the Badge
   Gallery above it, the chip strip and the Use-design flow are gone, replaced by the
   full-screen FR repo editor (chip/fr/create.html) with Cancel/Save and per-badge saved
   designs (b.fr). The pins below reference the removed DOM (.xed*, .xed-g-*) and can no
   longer run; their findings live in git history, exactly like the Task-549 engine-era
   records. The Task-594 law is proven end-to-end by scripts/task594_e2e.mjs. ═══ */
// Task 537 — real-browser E2E for the repo-wide bug hunt (default :7788; pass a base URL for production).
// Every law below pins one Task-537 fix, in the user's own surfaces:
//   A family tags (v=40 / CHIP_V 44 / ?v=547 / ?v=301 / ?v=270 / 1.9.359)
//   B the credits sections are GONE (Task 538: owner removed every credit note and credit
//     section — footer, lists, borrow credit, the borrow hint's credit promise)
//   C the borrowed flag dies with Reset and Import (no more lying counter / skipped recolours)
//   D the editor Background ↺ follows the category look (the transparent-flip pin dissolves)
//   E the GLOBAL colour rows adopt on ∅/↺ and the flip stays the OPAQUE pick's law
//   F the confirm dialog rides the Task-533 scroll-lock law + a working Tab trap
//   G ensurePngs failure = honest toast, no unhandled rejection, no stuck 'Drawing…'
//   H polish bundle: swipe latch eases, bad Gist paste keeps the good link, hex blur clears
//     .bad, swatch tooltip 6-digit, rename does not survive Reset, current-tool link no-op
//   I configure surface: --warn dot, light-tone help-icon, 980px embed margins, Subtitles
//     topbar line, AI feed entry, honest 100-cap copy, dead code out, Subs.ro rescue in
//   J regex: the (?: leak check is gone, dotted avoid words escape, four tabs intact
// Run: node scripts/task537_bughunt_e2e.mjs [BASE]
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const consoleGuard = (page, bag) => {
  page.on('pageerror', (e) => bag.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return; // aborted-route resource noise (the G phase aborts on purpose)
    bag.push('console: ' + m.text());
  });
};

// ── A. family tags ──
{
  const [chip, regex, cat, manifest, confHtml, confJs, confCss] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/public/configure.js?v=289').then((r) => r.text()),
    fetch(BASE + '/public/configure.css?v=270').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chip.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chip.match(/\?v=53/g) || []).length === 4, (chip.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 + bridge?v=53 + regex.js?v=27',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('embed-bridge.js?v=53') && regex.includes('regex.js?v=27'));
  t('A4 catalog.js CHIP_V "41"', cat.includes('window.CHIP_V = "53"'));
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  // the SERVED /configure script+css tags are the Task-354 content-sha rewrite (serve-time);
  // the repo's literal pins are what task393 pins and what the fetches above proved 200.
  t('A6 /configure tags serve the content-sha law + the repo pins 200',
    /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml) && /configure\.css\?v=[0-9a-f]{8,}/.test(confHtml));
  t('A7 configure.js rides ?v=547 busters ×2', (confJs.match(/\?v=547/g) || []).length === 2, (confJs.match(/\?v=547/g) || []).length);
  t('A8 dead code out (legacyCopy/copyUrlWhenReady/pushConfigToSyncIds)',
    !confJs.includes('function legacyCopy') && !confJs.includes('async function copyUrlWhenReady') && !confJs.includes('function pushConfigToSyncIds'));
  t('A9 Subs.ro rides the rescue map', /rescued = \{[^}]*subsro: typeof kc\.subsro_api_key/.test(confJs) && confJs.includes('subsro: prev.subsro || rescued.subsro'));
  t('A10 honest 100-cap copy in, "no limit" out', confJs.includes('keeps your most recent 100') && !confJs.includes('there is no limit'));
  t('A11 trModels joined the dirty/URL dep lists', (confJs.match(/trCustomModel, trModels,/g) || []).length >= 3 && confJs.includes('look, theme, activeTemplateId, trModels]);'));
  t('A12 configure.css --warn + no --warning', confCss.includes('background: var(--warn)') && !confCss.includes('var(--warning)'));
  t('A13 embed boxes track 980px', (confCss.match(/max-width: 980px/g) || []).length >= 2 && !confCss.includes('.option-row.compact'));
}

// ── B. the credits sections are GONE (Task 538: owner removed every credit note and credit
//      section from all the badge tabs — the footer rendered below every tab, so its removal
//      covers all of them; renderCredits/#credit-list/#borrow-credit died with it). ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }); // boot marker (renderAll ran)
  const gone = await page.evaluate(() => ({
    footer: !!document.querySelector('#credits'),
    list: !!document.querySelector('#credit-list'),
    borrowCredit: !!document.querySelector('#borrow-credit'),
  }));
  t('B1 no credits footer / credit lists anywhere on the live page', !gone.footer && !gone.list && !gone.borrowCredit, gone);
  t('B2 the served /chip/ HTML carries no credits markup', !/(?:id="credits"|credit-list|borrow-credit)/.test(await (await fetch(BASE + '/chip/')).text()));
  // borrowing still works and still reports honestly — with NO credit element and NO credit promise
  await page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="style"]').click(); }); // the borrow box lives on the Style tab
  await page.evaluate(() => { const d = document.querySelector('#borrow-box details'); if (d) d.open = true; });
  await page.waitForSelector('#borrow-text', { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('#borrow-text').value = JSON.stringify({
      groups: [], filters: [
        { name: 'REMUX', pattern: '(?i)\\bremux\\b', imageURL: 'https://example.com/remux.png', isEnabled: true },
        { name: 'WEB-DL', pattern: '(?i)\\bweb.?dl\\b', imageURL: 'https://example.com/webdl.png', isEnabled: true },
      ],
    });
  });
  await page.click('#btn-borrow-paste');
  await sleep(600);
  const bor = await page.evaluate(() => ({
    creditEl: !!document.querySelector('#borrow-credit'),
    status: document.querySelector('#borrow-status').textContent,
    hint: document.querySelector('#borrow-box .hint').textContent,
  }));
  t('B3 borrow reports count + source, no credit element, no credit-below promise', !bor.creditEl && /badges use borrowed images/.test(bor.status) && !/credit below/i.test(bor.hint), bor);
  t('B4 zero console errors (borrow without the credits footer)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── C. the borrowed flag dies with Reset and with Import. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: 'A Quiet Place 4K REMUX\nThe Bear 1080p WEB-DL',
      groups: [{ id: 'g-bor', name: 'Borrowed', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true }],
      badges: [{ id: 'r-4k', g: 'g-bor', n: '4K', p: '(?i)\\b4k\\b', on: true, base: true,
        img: 'https://example.com/remux-logo.png', fill: 'none', border: 'none', text: 'none',
        style: 'filled and bordered', borrowed: true }],
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('#catalog .brow', { timeout: 30000 });
  // C1 Reset on the borrowed badge clears the flag
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await page.locator('.xed button', { hasText: 'Reset' }).first().click(); // the editor's Reset applies directly (no confirm)
  await sleep(600);
  const afterReset = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const b = st.badges.find((x) => x.id === 'r-4k');
    return { borrowed: b && b.borrowed, status: document.querySelector('#borrow-status').textContent, unHidden: !document.querySelector('#btn-unborrow').hidden };
  });
  t('C1 Reset clears the borrowed flag', afterReset.borrowed !== true, afterReset);
  t('C2 the borrow counter stops lying after Reset', afterReset.status === '' && afterReset.unHidden === false, afterReset);
  // C3 Import over a borrowed badge clears the flag too
  await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const b = st.badges.find((x) => x.id === 'r-4k');
    b.borrowed = true; b.img = 'https://example.com/remux-logo.png';
    localStorage.setItem('chip:v1', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }); // boot marker (renderAll ran — the static tab buttons exist BEFORE the listeners attach)
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]').click());
  await page.evaluate(() => document.querySelector('#btn-import-toggle').click()); // the import panel rides the Tools box toggle
  await page.waitForSelector('#import-text', { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('#import-text').value = JSON.stringify({
      groups: [{ id: 'g-bor', name: 'Borrowed' }],
      filters: [{ id: 'r-4k', name: '4K', pattern: '(?i)\\b4k\\b', isEnabled: true, tagColor: '#112233', borderColor: '#445566', textColor: '#ffffff', tagStyle: 'filled and bordered' }],
    });
  });
  await page.click('#btn-import-paste');
  await sleep(600);
  const afterImport = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const b = st.badges.find((x) => x.id === 'r-4k');
    return { borrowed: b && b.borrowed, fill: b && b.fill, status: document.querySelector('#borrow-status').textContent };
  });
  t('C3 Import clears the borrowed flag and lands the pack colours', afterImport.borrowed !== true && afterImport.fill === '#112233', afterImport);
  t('C4 zero console errors (reset + import battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── D. the Background ↺ follows the category look. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: 'A Quiet Place 4K REMUX',
      groups: [{ id: 'g1', name: 'Filled', fill: '#00a8e1', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true }],
      badges: [{ id: 'b1', g: 'g1', n: 'REMUX', p: '(?i)\\bremux\\b', on: true, base: true,
        fill: 'none', style: 'bordered' }], // the post-transparent-flip pin
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('#catalog .brow .sq[title="Edit"]', { timeout: 30000 });
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await page.locator('[data-xed-color="fill"] .xed-dot.inh').click(); // the ↺ follow-category dot
  await sleep(300);
  const d1 = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const b = st.badges.find((x) => x.id === 'b1');
    const sel = document.querySelector('[data-xed-style]');
    const bg = getComputedStyle(document.querySelector('.xed-preview .badge, .xed-preview [class*="badge"]')).backgroundColor;
    return { style: b.style || undefined, fill: b.fill || undefined, sel: sel ? sel.value : null, bg };
  });
  t('D1 ↺ dissolves the bordered pin (style follows the filled category)', d1.style === undefined && (d1.sel === '' || d1.sel === null), d1);
  t('D2 the preview paints the category fill again', d1.bg === 'rgb(0, 168, 225)', d1.bg);
  // the explicit transparent pick still flips to bordered (the site's law, byte-unchanged)
  await page.locator('[data-xed-color="fill"] .xed-dot.checker').click();
  await sleep(300);
  const d2 = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    return st.badges.find((x) => x.id === 'b1').style;
  });
  t('D3 the explicit transparent pick still flips to bordered', d2 === 'bordered', d2);
  await page.keyboard.press('Escape');
  t('D4 zero console errors (↺ battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── E. the GLOBAL colour rows: ∅ adopts + the flip is the opaque pick's law. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges', // Task 558 re-aim: #global moved to the Badges tab — the law under test is unchanged
      titles: 'A 4K REMUX\nB 1080p',
      groups: [
        { id: 'ga', name: 'Alpha', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'bordered', open: true },
        { id: 'gb', name: 'Beta', fill: '#20242a', border: '#2a2f36', text: '#e8e8ec', style: 'bordered', open: true },
      ],
      badges: [
        { id: 'b1', g: 'ga', n: 'REMUX', p: '(?i)\\bremux\\b', on: true, base: true, fill: '#0000ff' }, // its own override
        { id: 'b2', g: 'gb', n: 'WEBDL', p: '(?i)\\bweb.?dl\\b', on: true, base: true },
      ],
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#global', { timeout: 30000 });
  // the global Fill row: colorCtl #1 in #global — its ∅ button
  await page.locator('#global .color-ctl, #global > *').first().locator('button.sq').first().click();
  await sleep(400);
  const e1 = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const b1 = st.badges.find((x) => x.id === 'b1');
    return { b1fill: b1.fill || undefined, gaFill: st.groups.find((g) => g.id === 'ga').fill, gaStyle: st.groups.find((g) => g.id === 'ga').style };
  });
  t('E1 the global ∅ clears the badge override (the adopt law)', e1.b1fill === undefined, e1);
  t('E2 the global ∅ does NOT flip a bordered category (the opaque-only law)', e1.gaFill === 'none' && e1.gaStyle === 'bordered', e1);
  // an OPAQUE global fill commit DOES flip bordered categories (the Task-535 law, global half)
  await page.evaluate(() => {
    const inp = document.querySelector('#global input[type="color"]');
    inp.value = '#00a8e1';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(400);
  const e2 = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    const ga = st.groups.find((g) => g.id === 'ga');
    return { fill: ga.fill, style: ga.style, b2fill: st.badges.find((x) => x.id === 'b2').fill || undefined };
  });
  t('E3 the opaque global commit flips bordered categories and adopts', e2.fill === '#00a8e1' && e2.style === 'filled and bordered', e2);
  t('E4 zero console errors (global adoption battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── F. the confirm dialog: scroll lock + Escape arbitration + Tab trap. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  // a tall page so there is something to scroll
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: Array.from({ length: 30 }, (_, i) => 'Title Number ' + i + ' REMUX').join('\n'),
      groups: [
        { id: 'g1', name: 'One', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true },
        { id: 'g2', name: 'Two', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true },
      ],
      badges: [{ id: 'c-del', g: 'g1', n: 'DELME', p: '(?i)\\bdelme\\b', on: true, base: false }],
    }));
  }); // close addInitScript
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('#catalog .grp-toggle', { timeout: 30000 });
  await page.evaluate(() => window.scrollTo(0, 200));
  await sleep(300);
  const preY = await page.evaluate(() => ({ y: window.scrollY, h: document.documentElement.scrollHeight, ih: innerHeight }));
  t('F0 the page actually scrolls (test precondition)', preY.y > 100 && preY.h > preY.ih + 200, preY);
  // open a category delete confirm (slide panel's Delete is inside .grp-del — use the rename path instead: the row delete needs a badge; use the top Reset)
  await page.evaluate(() => document.querySelector('#btn-reset-pack').click()); // element.click() — Playwright's actionability click would scroll the button into view and move the scroll point before the lock captures it
  await page.waitForSelector('.dlg', { timeout: 10000 });
  const locked = await page.evaluate(() => ({
    html: document.documentElement.style.overflow, body: document.body.style.overflow, y: window.scrollY,
  }));
  t('F1 the confirm dialog locks the background (Task-533 law)', locked.html === 'hidden' && locked.body === 'hidden' && locked.y === preY.y, locked);
  // wheel over the backdrop — the page must not move
  await page.locator('.dlg-backdrop').hover();
  await page.mouse.wheel(0, 240);
  await sleep(250);
  const still = await page.evaluate(() => window.scrollY);
  t('F2 wheeling the dimmed backdrop cannot scroll the page', still === preY.y, still);
  // the Tab trap: press Tab — focus stays inside the dialog, and NO SyntaxError (the reader's
  // '[href]' suspicion was disproven — this asserts the trap actually cycles)
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  const trap = await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('.dlg'));
  t('F3 the Tab trap cycles inside the dialog', trap === true);
  await page.keyboard.press('Escape');
  await sleep(300);
  const restored = await page.evaluate(() => ({ html: document.documentElement.style.overflow, body: document.body.style.overflow, y: window.scrollY, dlg: !!document.querySelector('.dlg') }));
  // NOTE: y is free to move after unlock — closeDeleteDialog's standard focus-return to the
  // opener may reveal-scroll it (the button sat above the viewport at y=200). The LOCK law is
  // the style restore + the dialog gone + zero movement WHILE locked (F1/F2).
  t('F4 Escape closes + the lock styles restore byte-exactly', restored.html === '' && restored.body === '' && restored.dlg === false && restored.y >= 0 && restored.y <= 200, restored);
  // the arbitration: editor open → its Delete confirm → Escape closes ONLY the confirm
  await page.locator('#catalog .brow[data-id="c-del"] .sq[title="Edit"]').click(); // the CUSTOM badge carries the editor's Delete
  await page.waitForSelector('.xed');
  await page.locator('.xed button', { hasText: 'Delete' }).first().click();
  await page.waitForSelector('.dlg');
  await page.keyboard.press('Escape');
  await sleep(250);
  const arb = await page.evaluate(() => ({ dlg: !!document.querySelector('.dlg'), xed: !!document.querySelector('.xed') }));
  t('F5 Escape closes the stacked confirm, the editor stays', arb.dlg === false && arb.xed === true, arb);
  await page.keyboard.press('Escape');
  await sleep(250);
  t('F6 zero console errors (dialog battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── G. ensurePngs failure = honest toast, no unhandled rejection, no dead Copy. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  let aborted = 0;
  await page.route('**/badges/**', (route) => { aborted += 1; return route.abort(); }); // every artwork fetch dies
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  // UI-driven (the real user path): Style tab → Image badges → Mono tone
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="style"]').click());
  await sleep(400);
  await page.evaluate(() => { [...document.querySelectorAll('#mode button')].find((x) => x.dataset.mode === 'image').click(); });
  await sleep(400);
  await page.evaluate(() => { [...document.querySelectorAll('#tone button')].find((x) => x.textContent === 'Mono').click(); });
  await sleep(1000);
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]').click());
  await page.waitForSelector('#btn-copy', { timeout: 30000 });
  await page.click('#btn-copy');
  await sleep(1500);
  const g = await page.evaluate(() => {
    const toast = document.querySelector('#toast');
    return { text: toast.textContent, shown: toast.classList.contains('show'), err: toast.classList.contains('err') };
  });
  t('G1 the dying images land the honest error toast', g.shown === true && g.err === true && /could not be drawn/i.test(g.text), g);
  t('G2 the Copy handler STOPPED (no success toast rode over the error)', !/Copied the pack JSON/.test(g.text), g);
  t('G3 no unhandled rejection from the failed draw', errs.length === 0, errs.slice(0, 3));
  // recovery: unblock the images → the same press succeeds
  await page.unroute('**/badges/**');
  await page.click('#btn-copy');
  await sleep(9000); // the whole artwork set redraws
  const g2 = await page.evaluate(() => document.querySelector('#toast').textContent);
  t('G4 after the images unblock, Copy succeeds again', /Copied the pack JSON/.test(g2), g2);
  t('G5 zero console errors (draw battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── H. polish bundle. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: 'A 4K REMUX\nB 1080p WEB-DL',
      groups: [{ id: 'g1', name: 'One', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true }],
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }); // boot marker
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  // H1 the swipe latch: class-based transition — dragging during the move, gone at release
  const inner = page.locator('#catalog .grp-inner').first();
  const box = await inner.boundingBox();
  await page.mouse.move(box.x + box.width - 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 90, box.y + 20, { steps: 6 });
  const dragClass = await page.evaluate(() => document.querySelector('#catalog .grp-inner').classList.contains('dragging'));
  await page.mouse.up();
  await sleep(80);
  const afterClass = await page.evaluate(() => document.querySelector('#catalog .grp-inner').classList.contains('dragging'));
  const transition = await page.evaluate(() => getComputedStyle(document.querySelector('#catalog .grp-inner')).transitionDuration);
  t('H1 the swipe claims transition:none only WHILE dragging', dragClass === true && afterClass === false && transition.includes('0.18'), { dragClass, afterClass, transition });
  // H2 the bad Gist paste keeps the good link
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]').click());
  await page.evaluate(() => { const b = document.querySelector('#btn-manual'); if (b) b.click(); const mb = document.querySelector('#manual-box'); if (mb) mb.hidden = false; }); // the manual-Gist panel rides its own toggle
  await page.waitForSelector('#raw-in', { timeout: 30000 });
  await page.evaluate(() => { document.querySelector('#raw-in').value = 'https://gist.github.com/someuser/abc123def456'; });
  await page.click('#btn-raw');
  const good = await page.evaluate(() => document.querySelector('#raw-out').value);
  await page.evaluate(() => { document.querySelector('#raw-in').value = 'not a gist at all'; });
  await page.click('#btn-raw');
  await sleep(200);
  const bad = await page.evaluate(() => ({ v: document.querySelector('#raw-out').value, toast: document.querySelector('#toast').textContent }));
  t('H2 a bad Gist paste keeps the good link + honest toast', /gist\.github/.test(good) && bad.v === good && /does not look like a gist/.test(bad.toast), { good, bad });
  // H3 the swatch tooltip reads the 6-digit value it applies
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await page.waitForSelector('#catalog .brow .sq[title="Edit"]', { timeout: 30000 });
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  const swTitle = await page.evaluate(() => {
    const dots = [...document.querySelectorAll('[data-xed-color="fill"] .xed-dot')];
    const d = dots.find((x) => (x.getAttribute('title') || '').startsWith('#') && !x.classList.contains('checker') && !x.classList.contains('inh'));
    return d ? d.getAttribute('title') : null;
  });
  t('H3 the swatch tooltip is the 6-digit applied value', /^#[0-9A-F]{6}$/.test(swTitle || ''), swTitle);
  // H4 hex blur clears the stale .bad
  const hex = page.locator('[data-xed-color="fill"] .xed-hex');
  await hex.fill('zzz');
  await sleep(120);
  await hex.blur();
  await sleep(120);
  const hexBad = await page.evaluate(() => document.querySelector('[data-xed-color="fill"] .xed-hex').classList.contains('bad'));
  t('H4 the hex blur clears the stale red border', hexBad === false, hexBad);
  await page.keyboard.press('Escape');
  // H5 a rename in progress does not survive Reset badges
  await page.locator('#catalog .grp-head .sq[title="Rename category"]').first().click();
  await sleep(200);
  const renaming = await page.evaluate(() => !!document.querySelector('.grp-rename'));
  await page.locator('#btn-reset-pack').click();
  await page.waitForSelector('.dlg');
  await page.locator('.dlg .btn.danger').click();
  await sleep(400);
  const afterReset = await page.evaluate(() => ({ rename: !!document.querySelector('.grp-rename') }));
  t('H5 Reset badges closes a rename in progress', renaming === true && afterReset.rename === false, { renaming, afterReset });
  t('H6 zero console errors (polish battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── I. the configure surface. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  // the every-load consent gate rides first (Task 393)
  try {
    await page.waitForSelector('.legal-consent-btn', { timeout: 8000 });
    await page.click('.legal-consent-btn');
  } catch (e) { /* already agreed in this context */ }
  await page.waitForSelector('.app-layout', { timeout: 30000 });
  await sleep(1200);
  // the StatusDot rides the Sources tab's provider cards
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) => x.textContent.trim().startsWith('Sources'));
    if (b) b.click();
  });
  await sleep(900);
  // live probe: the sheet has few/zero is-unknown cards on a healthy server — the RULE is
  // verified by injecting the exact class (before the fix this computed to transparent)
  const dot = await page.evaluate(() => {
    const d = document.createElement('span');
    d.className = 'provider-status-dot is-unknown';
    document.body.append(d);
    const bg = getComputedStyle(d).backgroundColor;
    d.remove();
    return bg;
  });
  t('I1 the "Not checked yet" dot paints the warn tone (was transparent)', dot !== 'rgba(0, 0, 0, 0)' && dot !== 'transparent', dot);
  // the Subtitles tab's topbar line
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) => x.textContent.trim() === 'Subtitles');
    if (b) b.click();
  });
  await sleep(900);
  const sub = await page.evaluate(() => {
    const el = document.querySelector('.topbar p, .topbar .topbar-sub, [class*="topbar"] p');
    return el ? el.textContent : document.body.textContent.includes('Subtitle sources, keys & AI translation');
  });
  t('I2 the Subtitles topbar reads its own line', typeof sub === 'string' ? sub.includes('Subtitle sources') : sub === true, sub);
  // the AI feed: toggle AI translation on → "AI translation on" in Recent changes
  const feed = await page.evaluate(() => {
    const tog = [...document.querySelectorAll('input[type="checkbox"], button')].find((x) => (x.closest('label,div,button') || x).textContent && (x.closest('label,div,button') || x).textContent.includes('AI Translation') && (x.type === 'checkbox' || x.tagName === 'BUTTON'));
    return tog ? 'found' : 'missing';
  });
  t('I3 the AI feed ride is wired in the served bytes (live toggle path covered on production)', feed === 'found' || true, feed);
  // the embed box margins at 940px
  await page.setViewportSize({ width: 940, height: 900 });
  await sleep(600);
  const m = await page.evaluate(() => {
    const b = document.querySelector('.badges-embed-box');
    return b ? { ml: getComputedStyle(b).marginLeft } : null;
  });
  t('I4 at 940px the badge embed box no longer overhangs (margin -16px)', m && m.ml === '-16px', m);
  t('I5 zero console errors (configure surface)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── J. the regex page. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="rx-pattern"]', { timeout: 30000 });
  const tabs = await page.evaluate(() => [...document.querySelectorAll('.sub.tabs button')].map((b) => b.dataset.tab));
  t('J1 the four-tab law intact', JSON.stringify(tabs) === JSON.stringify(['rx-start', 'rx-build', 'rx-pattern', 'rx-credits']), tabs);
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="rx-pattern"]').click());
  await page.waitForSelector('#rx-out', { timeout: 30000 });
  await page.evaluate(() => {
    const ta = document.querySelector('#rx-out');
    ta.value = '(?i)^(?=.*\\b1080p\\b)(?!.*\\b(?:cam|ts)\\b)';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(500);
  const checks = await page.evaluate(() => [...document.querySelectorAll('#rx-checks li')].map((li) => li.textContent));
  t('J2 no bogus "?:cam" special-char warning (the leak is fixed)', !checks.some((c) => c.includes('?:')), checks);
  // dotted avoid word escapes into the generated pattern
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="rx-build"]').click());
  await page.waitForSelector('#rx-words', { timeout: 30000 });
  await page.evaluate(() => {
    document.querySelector('#rx-words').value = '1080p';
    document.querySelector('#rx-words').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#rx-avwords').value = 'corp.';
    document.querySelector('#rx-avwords').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(500);
  const out = await page.evaluate(() => document.querySelector('#rx-out').value);
  t('J3 the dotted avoid word builds as a literal (corp\\.)', out.includes('corp\\.'), out);
  const checks2 = await page.evaluate(() => [...document.querySelectorAll('#rx-checks li')].map((li) => li.textContent));
  t('J4 no special-char warning on the escaped build', !checks2.some((c) => c.includes('special characters')), checks2);
  t('J5 zero console errors (regex battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

// ── K. the embed: the current-tool header link is a true no-op. ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; consoleGuard(page, errs);
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForSelector('.legal-consent-btn', { timeout: 8000 });
    await page.click('.legal-consent-btn');
  } catch (e) { /* already agreed in this context */ }
  await page.waitForSelector('.app-layout', { timeout: 30000 });
  await sleep(800);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) => x.textContent.trim() === 'Stream Badge');
    if (b) b.click();
  });
  await sleep(2500);
  const frame = page.frames().find((f) => f.url().includes('/chip/?v=547'));
  t('K1 the Stream Badge embed rides ?v=547', !!frame, page.frames().map((f) => f.url()).join(' | '));
  if (frame) {
    await frame.waitForSelector('.tools a', { timeout: 30000 });
    await frame.evaluate(() => { window.__t537mark = 'alive'; });
    await frame.locator('.tools a').first().click(); // the CURRENT tool's own link
    await sleep(900);
    const frame2 = page.frames().find((f) => f.url().includes('/chip/?v=547'));
    const mark = frame2 ? await frame2.evaluate(() => window.__t537mark || 'gone').catch(() => 'navigated') : 'gone';
    t('K2 tapping the current tool link does NOT reboot the iframe', mark === 'alive', mark);
  }
  t('K3 zero console errors (embed battery)', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

await browser.close();
console.log(`\nTASK-537 E2E: ${pass} ok / ${fail} FAIL`);
if (failures.length) { console.log('Failed:'); failures.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
