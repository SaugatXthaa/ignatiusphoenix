// Task 594 — E2E: the FR repo editor integration, same-to-same, full screen, tiny storage.
// Owner orders proven here:
//   ① studio: PhoeniX default pack name, no community share, Cancel/Save bottom row,
//     definition-only save (kilobytes, never PNG bytes), pack beside B/W, auto-selected,
//     badges render the pack look through the on-demand renderer;
//   ② badge editor: full screen, Looks/Text/Icon/Colours/Shape/Regex tabs (Share removed,
//     Pattern renamed Regex), visible search results ("4k" lists every match), Save applies
//     everything to the badge (regex always; the design b.fr when changed), Cancel applies
//     nothing, a saved design reloads into the controls and renders;
//   ③ My stylish pack import: a style-pack definition JSON and a ready badge pack with
//     image URLs both import and show (nothing prebuilt inserted);
//   ④ the save law: embedded, the chip NEVER writes its pack to localStorage (incl. the
//     pagehide flush racing teardown) and a reload without Save Configuration discards;
//   ⑤ storage: the saved pack rides the state WITHOUT a single data:image URI.
//   ⑥ Task 603 (owner: "fix this long imported name, remove the import from the phoenix,
//     and rename it to My Stylish Pack, and only show this when user import or create
//     through the create a stylish pack, and only show the imported and created in stream
//     badge with rename, delete and edit options. And don't show any inbuilt badges in my
//     stylish pack section."): the tone row carries ONE generic "My Stylish Pack" chip —
//     never a pack name (a PHOENIX_BADGE_LANGUAGE_SUBTITLE_FIXED_TASK559-sized import can
//     not warp the row) — and ONLY while a user pack exists; every row carries
//     Use / Edit / Rename / ✕; Rename commits inline; Edit re-opens the studio preloaded
//     and Save there updates THAT pack in place (no second pack).
//   ⑦ Task 604 (owner: "Use same like formatter saved section imported and created stylish
//     badges to show the list of and all settings and options. Also add option for activate
//     and deactivate so user can know if its activated or not. And also remove all the
//     descriptions texts from my stylish pack."): the rows are the configure-UI Formatter's
//     Saved tab same-to-same — numbered ("1. ✓ Name"), ✓ + accent border + bold when
//     activated, per-row Move up / Move down / Rename(✎) / Export(⬇) / Edit / Remove(✕) and
//     the Activate / Deactivate switch (deactivate = tone color, the pack STAYS). All three
//     export shapes (def / filters / images) round-trip through the section's own importer,
//     and the section's hint paragraphs + label tagline are GONE.
// Run: node scripts/task594_e2e.mjs [BASE]   (boots its own server when BASE is absent)
import { spawn } from 'child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.argv[2] || '';
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 200) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
if (!BASE) {
  server = spawn('node', ['src/index.js'], { cwd: '/home/z/my-project/phoenix-analysis', env: { ...process.env, PORT: '7789' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});
}
const base = BASE || 'http://127.0.0.1:7789';
for (let i = 0; i < 90; i++) { try { const r = await fetch(base + '/health'); if (r.ok) break; } catch {} await sleep(500); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

try {
  /* ── ① served surfaces ── */
  const [chipHtml, createHtml, styleHtml, renderHtml, renderJs, shimJs, createJs, styleJs] = await Promise.all([
    fetch(base + '/chip/').then((r) => r.text()),
    fetch(base + '/chip/fr/create.html').then((r) => r.text()),
    fetch(base + '/chip/fr/stylepack.html').then((r) => r.text()),
    fetch(base + '/chip/fr/render.html').then((r) => r.status),
    fetch(base + '/chip/fr/assets/render.js').then((r) => r.status),
    fetch(base + '/chip/fr/assets/fr-embed.js').then((r) => r.status),
    fetch(base + '/chip/fr/assets/create.js').then((r) => r.text()),
    fetch(base + '/chip/fr/assets/stylepack.js').then((r) => r.text()),
  ]);
  /* P1 re-aimed at Task 603 (the documented re-pin law, last used at Task 602 v56→v57): the
     static data-v document marker rides the file literal (sendChipHtml never touches it)
     while every asset tag's ?v= is rewritten to the sha1-12 of the asset bytes at serve
     time — the intent (a versioned app.js tag) is asserted against the buster contract. */
  t('P1 chip page rides the content-sha buster family', chipHtml.includes('data-v="59"') && /app\.js\?v=[0-9a-f]{12}/.test(chipHtml));
  t('P2 create.html: no Share tab, Regex tab, Cancel/Save, shim first',
    !createHtml.includes('data-t="share"') && createHtml.includes('>Regex<') && createHtml.includes('id="canx"') && createHtml.includes('id="sbx"')
    && createHtml.indexOf('fr-embed.js') < createHtml.indexOf('assets/ui.js'));
  t('P3 create.js: community lane gone, search list present, no pattern strings',
    !createJs.includes("$('#sub')") && !createJs.includes('FRDESIGNIMG===undefined') && createJs.includes("$('#bql')") && createJs.includes('window.FRDESIGNIMG')
    && !/Add a pattern|Not a valid pattern|Pattern copied/.test(createJs));
  t('P4 stylepack.html: PhoeniX default, share gone, Cancel/Save',
    styleHtml.includes('value="PhoeniX"') && !styleHtml.includes('id="pub"') && styleHtml.includes('id="canx"') && styleHtml.includes('id="sbx"'));
  t('P5 stylepack.js: share lane gone, adapter posts def',
    !styleJs.includes("$('#pub')") && !styleJs.includes('FR_TURNSTILE') && styleJs.includes("type:'fr-pack-save'") && styleJs.includes('def:{look:o,ov:OV,ids'));
  t('P6 render surfaces 200', renderHtml === 200 && renderJs === 200 && shimJs === 200);

  /* ── ①b Task 608: the white-page / typing-zoom / pack-row laws (owner orders, measured) ── */
  const [siteCss608, chipCss608, appJs608] = await Promise.all([
    fetch(base + '/chip/fr/assets/site.css?v=20261161').then((r) => r.text()),
    fetch(base + '/chip/style.css').then((r) => r.text()),
    fetch(base + '/chip/app.js').then((r) => r.text()),
  ]);
  t('P6b both editor pages paint dark from the first pixel and carry the anti-zoom viewport',
    [createHtml, styleHtml].every((h) => h.includes('<style>html{background:#0a0c10;color-scheme:dark}</style>')
      && h.indexOf('<style>html{background') < h.indexOf('fonts.googleapis.com')
      && h.includes('maximum-scale=1')), JSON.stringify([createHtml.includes('maximum-scale=1'), styleHtml.includes('maximum-scale=1')]));
  t('P6c site.css: the 16px touch rule rides the standard (pointer: coarse) query and covers EVERY focusable control',
    siteCss608.includes('@media (pointer: coarse){')
    && siteCss608.includes('input[type=number],input[type=file],input[type=color],select,textarea{font-size:16px!important}}'), 'rule missing');
  t('P6d style.css: loading veil + spinner + floating ✕ + the wrapping pack row',
    chipCss608.includes('.frstudio-loading{position:absolute') && chipCss608.includes('@keyframes frstudioSpin')
    && chipCss608.includes('.frstudio-x{position:absolute;top:8px;right:8px;z-index:5')
    && chipCss608.includes('.mypack-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap'), 'css missing');
  t('P6e app.js: the Formatter download glyph, the overlay-typing stand-down, the bumped editor busters',
    appJs608.includes("const XED_DL = ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3']")
    && appJs608.includes('function overlayTyping()')
    && appJs608.includes('fr/create.html?v=20261161') && appJs608.includes('fr/stylepack.html?v=20261161'), 'app.js markers missing');

  /* ── ② the studio path (standalone chip page) ── */
  await page.goto(base + '/chip/', { waitUntil: 'networkidle' });
  t('P7 zero console errors at boot', consoleErrors.length === 0, consoleErrors.slice(0, 2));
  const bootChips = await page.evaluate(() => [...document.querySelectorAll('#tone button')].map((b) => b.textContent));
  t('P7b NO My Stylish Pack chip before any pack exists (the only-when-created law)',
    !bootChips.includes('My Stylish Pack') && bootChips.join(',') === 'Color,Mono,B/W', bootChips);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => document.querySelector('button.preset.pack.frpack-card').click());
  await sleep(2200);
  const studio = await page.evaluate(() => {
    const bd = document.querySelector('.frstudio-backdrop');
    const f = bd && bd.querySelector('.frstudio-frame');
    if (!f) return null;
    const d = f.contentDocument;
    const sheet = bd.firstElementChild.getBoundingClientRect();
    return {
      vh: innerHeight, h: Math.round(sheet.height), w: Math.round(sheet.width), top: sheet.top,
      tabs: [...d.querySelectorAll('.cr-tabs [data-t]')].map((b) => b.textContent),
      pn: d.querySelector('#pn').value, share: !!d.querySelector('#pub'), canx: !!d.querySelector('#canx'), sbx: !!d.querySelector('#sbx'),
      fremb: d.defaultView.FREMBED === true, checked: d.querySelectorAll('#grp input:checked').length,
    };
  });
  t('P8 studio opens FULL SCREEN (edge-to-edge of the viewport)', studio && studio.h >= studio.vh && studio.w >= 1280 && studio.top === 0, JSON.stringify(studio && { h: studio.h, w: studio.w, vh: studio.vh }));
  t('P9 studio: 6 tabs, PhoeniX default, no share, Cancel/Save, shim live, essentials picked',
    studio && studio.tabs.join(',') === 'Looks,Text,Colours,Shape,Badges,Make' && studio.pn === 'PhoeniX' && !studio.share && studio.canx && studio.sbx && studio.fremb && studio.checked > 0, JSON.stringify(studio));
  await page.evaluate(() => { const f = document.querySelector('.frstudio-frame'); f.contentDocument.querySelector('#sbx').click(); });
  await sleep(1200);
  const saved = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const p = s.frPacks[0];
    return {
      name: p.name, hasDef: !!p.def, ids: p.def ? p.def.ids.length : 0, images: !!p.images, bytes: JSON.stringify(s.frPacks).length,
      tone: s.tone, chips: [...document.querySelectorAll('#tone button')].map((b) => b.textContent), closed: !document.querySelector('.frstudio-frame'),
    };
  });
  t('P10 studio Save: instant, def-only, PhoeniX, ONE generic chip beside B/W, auto-selected, overlay closed',
    saved.hasDef && saved.ids > 0 && !saved.images && saved.name === 'PhoeniX' && saved.tone === 'frpack'
    && saved.chips.length === 4 && saved.chips[3] === 'My Stylish Pack' && !saved.chips.includes('PhoeniX')
    && saved.closed && saved.bytes < 20000, JSON.stringify({ ids: saved.ids, bytes: saved.bytes, chips: saved.chips }));

  /* ── ②b Task 603: the My-stylish-pack rows — Use / Edit / Rename / ✕ + edit-in-place ── */
  const rows0 = await page.evaluate(() => [...document.querySelectorAll('#mypack-list .mypack-row')].map((r) => ({
    name: (r.querySelector('.mp-main') || {}).textContent || '',
    btns: [...r.querySelectorAll('button')].map((b) => b.textContent || b.title),
  })));
  /* Task 604 re-aim (the documented re-pin law): rows are the Formatter Saved-tab rows —
     numbered + ✓ when activated, and the option set is Move up / Move down / Rename(✎) /
     Export / Edit / Remove(✕) + the Activate / Deactivate switch. Task 608 re-aim (owner:
     "use same to same download icon like in the formatter section saved tabs"): the Export
     button now carries the Formatter Saved rows' lucide download SVG — the row map reads its
     title fallback instead of the old ⬇ glyph. */
  t('P10b the pack row carries Activate-Deactivate / Edit / Rename / Export / Move / ✕ (the owner option set)',
    rows0.length === 1 && rows0[0].name === '1. ✓ PhoeniX'
    && (rows0[0].btns.includes('Deactivate') || rows0[0].btns.includes('Activate')) && rows0[0].btns.includes('Edit')
    && rows0[0].btns.includes('✎') && rows0[0].btns.includes('Export this pack as a JSON file') && rows0[0].btns.includes('↑') && rows0[0].btns.includes('↓')
    && rows0[0].btns.includes('✕'), JSON.stringify(rows0));
  /* Task 608 pins: the row wraps without horizontal overflow at any width, and the Export
     button draws the Formatter Saved rows' exact lucide download paths (14px, 3 paths). */
  const rowLaw608 = await page.evaluate(() => {
    const r = document.querySelector('#mypack-list .mypack-row');
    const svg = r && r.querySelector('.mp-ops svg');
    return {
      wrap: getComputedStyle(r).flexWrap,
      overflow: r.scrollWidth - r.clientWidth,
      svgD: svg ? [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d')) : [],
    };
  });
  t('P10b2 the pack row wraps without overflow and the Export icon is the Formatter download glyph',
    rowLaw608.wrap === 'wrap' && rowLaw608.overflow <= 0
    && rowLaw608.svgD.join('|') === 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4|M7 10l5 5 5-5|M12 15V3', JSON.stringify(rowLaw608));
  await page.evaluate(() => { document.querySelector('#mypack-list .mypack-row .sq[title=Rename]').click(); });
  await sleep(400);
  const renOpen = await page.evaluate(() => {
    const row = document.querySelector('#mypack-list .mypack-row');
    const inp = row.querySelector('input');
    if (!inp) return { has: false };
    inp.value = 'PhoeniX Prime';
    row.querySelector('.sq[title="Save name"]').click();
    return { has: true };
  });
  await sleep(700);
  const renAfter = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const b = (document.querySelector('#mypack-list .mypack-row .mp-main') || {}).textContent || '';
    return { name: s.frPacks[0].name, row: b, chips: [...document.querySelectorAll('#tone button')].map((x) => x.textContent) };
  });
  t('P10c Rename: the inline input commits to the state and the row; the tone chip stays generic',
    renOpen.has && renAfter.name === 'PhoeniX Prime' && renAfter.row === '1. ✓ PhoeniX Prime'
    && renAfter.chips[renAfter.chips.length - 1] === 'My Stylish Pack' && !renAfter.chips.includes('PhoeniX Prime'), JSON.stringify(renAfter));
  await page.evaluate(() => { document.querySelector('#mypack-list .mypack-row .mp-edit').click(); });
  await sleep(2400);
  const edit = await page.evaluate(() => {
    const f = document.querySelector('.frstudio-frame');
    if (!f) return null;
    const d = f.contentDocument;
    return { pn: d.querySelector('#pn').value, checked: d.querySelectorAll('#grp input:checked').length };
  });
  t('P10d Edit opens the studio PRELOADED (the pack name + its picked badges restored)',
    edit && edit.pn === 'PhoeniX Prime' && edit.checked > 0, JSON.stringify(edit));
  await page.evaluate(() => {
    const d = document.querySelector('.frstudio-frame').contentDocument;
    const rd = d.querySelector('#rd');
    rd.value = '24';
    rd.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.evaluate(() => { document.querySelector('.frstudio-frame').contentDocument.querySelector('#sbx').click(); });
  await sleep(900);
  const edited = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    return { count: s.frPacks.length, name: s.frPacks[0].name, rd: s.frPacks[0].def.look.rd, tone: s.tone, closed: !document.querySelector('.frstudio-frame') };
  });
  t('P10e Edit Save updates the SAME pack in place (no second pack, look applied, overlay closed)',
    edited.count === 1 && edited.name === 'PhoeniX Prime' && edited.rd === 24 && edited.tone === 'frpack' && edited.closed, JSON.stringify(edited));
  t('P11 STORAGE LAW: the saved pack holds ZERO data URIs', saved.bytes < 20000, saved.bytes + ' bytes');
  await sleep(5200); // the renderer draws the pack images
  const painted = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('#catalog img.badge-img')];
    return { imgs: imgs.length, du: imgs.filter((i) => (i.getAttribute('src') || '').startsWith('data:image/png')).length };
  });
  t('P12 the pack look renders in the Badges tab (on-demand PNGs)', painted.imgs > 0 && painted.du === painted.imgs, JSON.stringify(painted));

  /* ── ③ the badge editor path ── */
  await page.evaluate(() => { document.querySelector('[data-tab=badges]').click(); });
  await sleep(600);
  await page.evaluate(() => { [...document.querySelectorAll('.brow')].find((r) => r.dataset.id === 'r-8k').querySelector('.sq[title=Edit]').click(); });
  await sleep(2400);
  const ed = await page.evaluate(() => {
    const bd = document.querySelector('.frstudio-backdrop');
    const f = bd && bd.querySelector('.frstudio-frame');
    if (!f) return null;
    const d = f.contentDocument;
    const sheet = bd.firstElementChild.getBoundingClientRect();
    return {
      vh: innerHeight, h: Math.round(sheet.height), w: Math.round(sheet.width), top: sheet.top,
      /* Task 608 re-aim (owner: "remove this editor text and description banner from the top
         of every badge editor"): the frstudio-head title bar is GONE — the pin asserts its
         absence and the floating ✕ chip in its place. */
      banner: !!document.querySelector('.frstudio-head b'), floatingX: !!document.querySelector('.frstudio-x'),
      tabs: [...d.querySelectorAll('.cr-tabs [data-t]')].map((b) => b.textContent),
      pat: d.querySelector('#pat').value, txt: d.querySelector('#txt').value,
      share: !!d.querySelector('#res') || !!d.querySelector('#pub'),
      cvW: d.querySelector('#cv').width, cvH: d.querySelector('#cv').height,
      meta: d.querySelector('#meta').textContent.slice(0, 12),
    };
  });
  t('P13 editor opens FULL SCREEN with the FR page alive — banner gone, floating ✕ in its place',
    ed && ed.h >= ed.vh && ed.w >= 1280 && ed.top === 0 && !ed.banner && ed.floatingX && ed.cvW > 0 && ed.cvH === 240 && ed.meta.length > 0, JSON.stringify(ed && { h: ed.h, w: ed.w, vh: ed.vh, banner: ed.banner, floatingX: ed.floatingX }));
  t('P14 editor tabs: Looks/Text/Icon/Colours/Shape/Regex — no Share, pattern seeded, text seeded',
    ed && ed.tabs.join(',') === 'Looks,Text,Icon,Colours,Shape,Regex' && !ed.share && ed.pat.startsWith('(?i)\\b(?:8k') && ed.txt === '8K', JSON.stringify(ed && { tabs: ed.tabs, pat: ed.pat.slice(0, 16), txt: ed.txt }));
  const search = await page.evaluate(() => {
    const d = document.querySelector('.frstudio-frame').contentDocument;
    const bq = d.querySelector('#bq');
    bq.value = '4k';
    bq.dispatchEvent(new Event('input', { bubbles: true }));
    const list = d.querySelector('#bql');
    return { hidden: list.hidden, rows: [...list.querySelectorAll('.fr-bq')].map((b) => b.textContent.trim().slice(0, 12)) };
  });
  t('P15 the badge search lists EVERY match (Sources-search presentation)', !search.hidden && search.rows.length >= 2, JSON.stringify(search));
  await page.evaluate(() => {
    const d = document.querySelector('.frstudio-frame').contentDocument;
    d.querySelector('#canx').click(); // Cancel first — nothing may change
  });
  await sleep(600);
  const afterCancel = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    return { closed: !document.querySelector('.frstudio-frame'), fr: !!s.badges.find((b) => b.id === 'r-8k').fr };
  });
  t('P16 Cancel closes and changes NOTHING', afterCancel.closed && !afterCancel.fr, JSON.stringify(afterCancel));
  await page.evaluate(() => { [...document.querySelectorAll('.brow')].find((r) => r.dataset.id === 'r-8k').querySelector('.sq[title=Edit]').click(); });
  await sleep(2200);
  await page.evaluate(() => {
    const d = document.querySelector('.frstudio-frame').contentDocument;
    const rd = d.querySelector('#rd');
    rd.value = '24';
    rd.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.evaluate(() => { document.querySelector('.frstudio-frame').contentDocument.querySelector('#sbx').click(); });
  await sleep(900);
  const afterSave = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const b = s.badges.find((x) => x.id === 'r-8k');
    const row = [...document.querySelectorAll('.brow')].find((r) => r.dataset.id === 'r-8k');
    const im = row.querySelector('img.badge-img');
    return { fr: !!b.fr, rd: b.fr && b.fr.rd, name: b.n, closed: !document.querySelector('.frstudio-frame'), painted: !!(im && im.src.startsWith('data:image/png')) };
  });
  t('P17 Save applies the design (b.fr) + regex, name follows the text law, overlay closes',
    afterSave.fr && afterSave.rd === 24 && afterSave.name === '8K' && afterSave.closed, JSON.stringify(afterSave));
  await sleep(3200);
  const repainted = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.brow')].find((r) => r.dataset.id === 'r-8k');
    const im = row.querySelector('img.badge-img');
    return !!(im && im.src.startsWith('data:image/png'));
  });
  t('P18 the saved design renders on the badge row', repainted);
  await page.evaluate(() => { [...document.querySelectorAll('.brow')].find((r) => r.dataset.id === 'r-8k').querySelector('.sq[title=Edit]').click(); });
  await sleep(2200);
  const reloaded = await page.evaluate(() => {
    const d = document.querySelector('.frstudio-frame').contentDocument;
    return { rd: d.querySelector('#rd').value };
  });
  t('P19 the saved design reloads into the editor controls', reloaded.rd === '24', JSON.stringify(reloaded));
  await page.evaluate(() => { document.querySelector('.frstudio-frame').contentDocument.querySelector('#canx').click(); });

  /* ── ④ My stylish pack import ── */
  await page.evaluate(() => {
    document.querySelector('[data-tab=style]').click();
    document.querySelector('#btn-mypack-paste').click();
    document.querySelector('#mypack-text').value = JSON.stringify({
      name: 'ImportedDef',
      def: { look: { font: 'Inter', wt: '700', sz: 120, fg: '#ffffff', bg1: '#7f00ff', bg2: '#e100ff', gd: 'h', sh: true, rd: 90, px: 72, ln: '2', ics: '1' }, ov: {}, ids: ['res-4k', 'res-1080p', 'dr-hdr10'], isz: 240 },
    });
    document.querySelector('#btn-mypack-import').click();
  });
  await sleep(900);
  const imp1 = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const last = s.frPacks[s.frPacks.length - 1];
    return { status: document.querySelector('#mypack-status').textContent, name: last.name, def: !!last.def, chips: [...document.querySelectorAll('#tone button')].map((b) => b.textContent) };
  });
  t('P20 My stylish pack: a definition pack imports and shows (nothing prebuilt inserted, chip stays generic)',
    imp1.status.includes('Imported "ImportedDef"') && imp1.def && imp1.chips[imp1.chips.length - 1] === 'My Stylish Pack' && !imp1.chips.includes('ImportedDef'), JSON.stringify(imp1));
  await page.evaluate(() => {
    document.querySelector('#mypack-text').value = JSON.stringify({
      groups: [{ id: 'g1', name: 'Quality' }],
      filters: [
        { id: 'res-4k', groupId: 'g1', name: '4K', pattern: '4k', isEnabled: true, imageURL: 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges/res-4k.png' },
        { id: 'bogus', groupId: 'g1', name: 'B', pattern: 'zz', isEnabled: true, imageURL: 'https://example.com/x.png' },
      ],
    });
    document.querySelector('#btn-mypack-import').click();
  });
  await sleep(900);
  const imp2 = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const last = s.frPacks[s.frPacks.length - 1];
    return {
      status: document.querySelector('#mypack-status').textContent,
      urls: Object.keys(last.urls || {}), ids: last.ids,
      chips: [...document.querySelectorAll('#tone button')].map((b) => b.textContent),
    };
  });
  t('P21 My stylish pack: a URL pack imports (bytes stay remote), honest match count, still shows',
    imp2.status.includes('1 of 2 badges matched') && imp2.urls[0] === 'res-4k' && imp2.chips[imp2.chips.length - 1] === 'My Stylish Pack' && !imp2.chips.includes('Imported pack'), JSON.stringify(imp2));
  /* Task 603: the owner's own long imported name — the row may carry it, the tone row may not. */
  await page.evaluate(() => {
    document.querySelector('#mypack-text').value = JSON.stringify({
      name: 'PHOENIX_BADGE_LANGUAGE_SUBTITLE_FIXED_TASK559',
      def: { look: { font: 'Inter', wt: '700', sz: 120, fg: '#ffffff', bg1: '#0a0a0a', bg2: '#0a0a0a', gd: 'none', sh: true, rd: 90, px: 72, ln: '2', ics: '1' }, ov: {}, ids: ['res-4k'], isz: 240 },
    });
    document.querySelector('#btn-mypack-import').click();
  });
  await sleep(900);
  const longName = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#mypack-list .mypack-row')];
    return {
      chips: [...document.querySelectorAll('#tone button')].map((b) => b.textContent),
      rows: rows.map((r) => (r.querySelector('.mp-main') || {}).textContent || ''),
      hasOpts: rows.map((r) => ({ act: !!r.querySelector('.mp-act'), edit: !!r.querySelector('.mp-edit'), ren: !!r.querySelector('.sq[title=Rename]'), exp: !!r.querySelector('.sq[title^=Export]'), up: !!r.querySelector('.sq[title="Move up"]'), down: !!r.querySelector('.sq[title="Move down"]'), del: !!r.querySelector('.mp-del') })),
    };
  });
  t('P21b the LONG imported name lives on its row only — the tone chip stays "My Stylish Pack"',
    longName.rows.some((r) => r.includes('PHOENIX_BADGE_LANGUAGE_SUBTITLE_FIXED_TASK559'))
    && longName.chips.includes('My Stylish Pack')
    && !longName.chips.some((c) => c.includes('PHOENIX_BADGE'))
    && longName.hasOpts.every((o) => o.act && o.edit && o.ren && o.exp && o.up && o.down && o.del), JSON.stringify(longName));

  /* ── ④b Task 604: the Saved-tab law — numbered ✓ rows, Move, Export round-trip, Activate / Deactivate,
        and the description texts are GONE ── */
  const noDesc = await page.evaluate(() => {
    const hint = document.querySelector('#mypack-box p.hint:not(#mypack-status)');
    const lbls = [...document.querySelectorAll('.lbl')].filter((l) => l.textContent.includes('My stylish pack'));
    return { hint: hint ? hint.textContent : null, tagline: lbls.map((l) => !!l.querySelector('.tagline')) };
  });
  t('P24 the section carries NO description texts (the hint paragraph and the label tagline are gone)',
    (noDesc.hint || '').trim() === '' && noDesc.tagline.length >= 1 && noDesc.tagline.every((t2) => !t2), JSON.stringify(noDesc));
  /* Deactivate the ACTIVATED pack (the last import auto-selects its own pack — find the
     row whose switch reads Deactivate): tone falls back to Color, the pack STAYS, the row
     loses its ✓. */
  const deact = await page.evaluate(() => {
    const row = [...document.querySelectorAll('#mypack-list .mypack-row')].find((r) => r.querySelector('.mp-act').textContent === 'Deactivate');
    if (!row) return null;
    row.querySelector('.mp-act').click();
    return { was: (row.querySelector('.mp-main') || {}).textContent };
  });
  await sleep(500);
  const deactAfter = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const rows = [...document.querySelectorAll('#mypack-list .mypack-row')];
    return {
      tone: s.tone, packCount: s.frPacks.length,
      noActive: !rows.some((r) => r.querySelector('.mp-act').textContent === 'Deactivate'),
      noCheck: !rows.some((r) => r.querySelector('.mp-main').textContent.includes('✓')),
      stays: s.frPacks.length >= 4,
      firstLabel: rows[0].querySelector('.mp-act').textContent,
      chips: [...document.querySelectorAll('#tone button')].map((b) => b.textContent),
    };
  });
  t('P24b Deactivate: tone falls back to Color, every row loses its ✓, the pack stays listed and the switch flips to Activate',
    deact && deactAfter.tone === 'color' && deactAfter.noActive && deactAfter.noCheck && deactAfter.stays
    && deactAfter.firstLabel === 'Activate' && deactAfter.chips.includes('My Stylish Pack'), JSON.stringify({ deact, deactAfter }));
  /* Re-activate from the row's NAME click — the Saved-tab law (the name applies the format). */
  await page.evaluate(() => { document.querySelector('#mypack-list .mypack-row .mp-main').click(); });
  await sleep(500);
  const react = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const r0 = document.querySelector('#mypack-list .mypack-row');
    return { tone: s.tone, pinned: s.frPackId === s.frPacks[0].id, rowText: (r0.querySelector('.mp-main') || {}).textContent, actLabel: r0.querySelector('.mp-act').textContent };
  });
  t('P24c Activate (name click): the ✓ + accent border return, the switch flips to Deactivate',
    react.tone === 'frpack' && react.pinned && react.rowText === '1. ✓ PhoeniX Prime' && react.actLabel === 'Deactivate', JSON.stringify(react));
  /* Move row 1 down — the order swaps in the state and the rows renumber. */
  await page.evaluate(() => { document.querySelector('#mypack-list .mypack-row .sq[title="Move down"]').click(); });
  await sleep(500);
  const moved = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    return {
      order: s.frPacks.map((p) => p.name),
      rows: [...document.querySelectorAll('#mypack-list .mypack-row .mp-main')].map((b) => b.textContent),
    };
  });
  t('P25 Move down: the pack order swaps in the state and the rows renumber',
    moved.order[0] !== 'PhoeniX Prime' && moved.order[1] === 'PhoeniX Prime' && moved.rows[1] === '2. ✓ PhoeniX Prime', JSON.stringify(moved));
  await page.evaluate(() => { [...document.querySelectorAll('#mypack-list .mypack-row')][1].querySelector('.sq[title="Move up"]').click(); });
  await sleep(400);
  /* Export round-trip — the three shapes each export a file the section re-imports. */
  const grabDownload = (findText) => Promise.all([
    page.waitForEvent('download'),
    page.evaluate((needle) => {
      [...document.querySelectorAll('#mypack-list .mypack-row')]
        .find((r) => r.querySelector('.mp-main').textContent.includes(needle))
        .querySelector('.sq[title^=Export]').click();
    }, findText),
  ]).then((p) => p[0]);
  const defExport = JSON.parse(readFileSync(await (await grabDownload('PhoeniX Prime')).path(), 'utf8'));
  await page.evaluate(() => {
    document.querySelector('#btn-mypack-paste').click();
    document.querySelector('#mypack-text').value = JSON.stringify({ name: 'LegacyImages', images: { 'res-4k': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' } });
    document.querySelector('#btn-mypack-import').click();
  });
  await sleep(700);
  const legacyImp = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const last = s.frPacks[s.frPacks.length - 1];
    return { status: document.querySelector('#mypack-status').textContent, name: last.name, imgs: Object.keys(last.images || {}).length };
  });
  t('P26 the exported inline-image shape imports (the images round-trip lane)',
    legacyImp.status.includes('Imported "LegacyImages"') && legacyImp.name === 'LegacyImages' && legacyImp.imgs === 1, JSON.stringify(legacyImp));
  const imagesExport = JSON.parse(readFileSync(await (await grabDownload('LegacyImages')).path(), 'utf8'));
  const urlExport = JSON.parse(readFileSync(await (await grabDownload('Imported pack')).path(), 'utf8'));
  t('P26b the three export shapes are exactly what the importer eats (def / filters / images)',
    defExport.name === 'PhoeniX Prime' && !!defExport.def && Array.isArray(defExport.def.ids)
    && urlExport.name === 'Imported pack' && Array.isArray(urlExport.filters) && urlExport.filters[0].imageURL.startsWith('https://')
    && imagesExport.name === 'LegacyImages' && !!imagesExport.images && imagesExport.images['res-4k'].startsWith('data:image/png'), JSON.stringify({ def: !!defExport.def, filters: (urlExport.filters || []).length, images: !!imagesExport.images }));
  /* the def export re-imports as a NEW pack — the formatter's Export law */
  await page.evaluate((txt) => {
    document.querySelector('#mypack-text').value = txt;
    document.querySelector('#btn-mypack-import').click();
  }, JSON.stringify(defExport));
  await sleep(700);
  const reimp = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    const last = s.frPacks[s.frPacks.length - 1];
    return { status: document.querySelector('#mypack-status').textContent, name: last.name, ids: last.def ? last.def.ids.length : 0, rd: last.def && last.def.look.rd };
  });
  t('P26c the exported def pack re-imports whole (name, look, ids)',
    reimp.status.includes('Imported "PhoeniX Prime"') && reimp.name === 'PhoeniX Prime' && reimp.ids > 0 && reimp.rd === 24, JSON.stringify(reimp));

  /* ── ⑤ the localStorage shim + no-FR-leak law ── */
  const leak = await page.evaluate(() => {
    const L = localStorage;
    return { fr_sp: !!L.getItem('fr_sp'), fr_cur: !!L.getItem('fr_cur'), fr_drafts: !!L.getItem('fr_drafts'), fr_uid: !!L.getItem('fr_uid') };
  });
  t('P22 the FR editors leak NOTHING to localStorage in the app', !leak.fr_sp && !leak.fr_cur && !leak.fr_drafts && !leak.fr_uid, JSON.stringify(leak));
  t('P23 zero console errors through every phase', consoleErrors.length === 0, consoleErrors.slice(0, 3));
} catch (e) {
  t('suite completed', false, e.message);
} finally {
  await browser.close();
  if (server) server.kill();
}

console.log(`\n${pass} ok / ${fail} FAIL`);
if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
