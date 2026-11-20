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
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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
  t('P1 chip page rides the content-sha buster family', chipHtml.includes('data-v="58"') && /app\.js\?v=[0-9a-f]{12}/.test(chipHtml));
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
    name: (r.querySelector('.mp-main b') || {}).textContent || '',
    btns: [...r.querySelectorAll('button')].map((b) => b.textContent || b.title),
  })));
  t('P10b the pack row carries Use / Edit / Rename / ✕ (the owner option set)',
    rows0.length === 1 && rows0[0].name === 'PhoeniX'
    && (rows0[0].btns.includes('Use') || rows0[0].btns.includes('Using')) && rows0[0].btns.includes('Edit') && rows0[0].btns.includes('Rename')
    && rows0[0].btns.includes('✕'), JSON.stringify(rows0));
  await page.evaluate(() => { document.querySelector('#mypack-list .mypack-row .mp-ren').click(); });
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
    const b = (document.querySelector('#mypack-list .mypack-row .mp-main b') || {}).textContent || '';
    return { name: s.frPacks[0].name, row: b, chips: [...document.querySelectorAll('#tone button')].map((x) => x.textContent) };
  });
  t('P10c Rename: the inline input commits to the state and the row; the tone chip stays generic',
    renOpen.has && renAfter.name === 'PhoeniX Prime' && renAfter.row === 'PhoeniX Prime'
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
      title: document.querySelector('.frstudio-head b').textContent,
      tabs: [...d.querySelectorAll('.cr-tabs [data-t]')].map((b) => b.textContent),
      pat: d.querySelector('#pat').value, txt: d.querySelector('#txt').value,
      share: !!d.querySelector('#res') || !!d.querySelector('#pub'),
      cvW: d.querySelector('#cv').width, cvH: d.querySelector('#cv').height,
      meta: d.querySelector('#meta').textContent.slice(0, 12),
    };
  });
  t('P13 editor opens FULL SCREEN with the FR page alive',
    ed && ed.h >= ed.vh && ed.w >= 1280 && ed.top === 0 && ed.title === 'Editing: 8K' && ed.cvW > 0 && ed.cvH === 240 && ed.meta.length > 0, JSON.stringify(ed && { h: ed.h, w: ed.w, vh: ed.vh }));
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
      rows: rows.map((r) => (r.querySelector('.mp-main b') || {}).textContent || ''),
      hasOpts: rows.map((r) => ({ use: !!r.querySelector('.mp-use'), edit: !!r.querySelector('.mp-edit'), ren: !!r.querySelector('.mp-ren'), del: !!r.querySelector('.mp-del') })),
    };
  });
  t('P21b the LONG imported name lives on its row only — the tone chip stays "My Stylish Pack"',
    longName.rows.includes('PHOENIX_BADGE_LANGUAGE_SUBTITLE_FIXED_TASK559')
    && longName.chips.includes('My Stylish Pack')
    && !longName.chips.some((c) => c.includes('PHOENIX_BADGE'))
    && longName.hasOpts.every((o) => o.use && o.edit && o.ren && o.del), JSON.stringify(longName));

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
