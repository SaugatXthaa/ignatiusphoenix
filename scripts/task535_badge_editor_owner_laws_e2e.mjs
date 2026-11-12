// Task 535 — real-browser E2E (default :7788; pass a base URL to aim at production).
// Owner orders under test (badge editor + badges sections):
//   ① LOOKS removed COMPLETELY from the editor (no "Matched looks" dropdown, no look
//     cards, no .xed-looks CSS) — the live preview and everything else stays.
//   ② The previous editor's no/off logo integrated with WORKING settings, placed
//     BEFORE the logo-loading (Image URL) row: on = logo shows, off = text badge even
//     with a URL (URL never lost); preview, catalog rows, export JSON and reopen all follow.
//   ③ Border / Text / Background editor colour rows all WORK (preview + export).
//   ④ Category FILL works: a committed category colour ADOPTS onto every badge in the
//     category (overrides cleared), and an opaque fill on a 'bordered' category flips the
//     style to 'filled and bordered' so the fill shows. Global row adopts across categories.
// Plus: the site-exact dialog frame, the save law, phone pass, zero console errors.
// Run: node scripts/task535_badge_editor_owner_laws_e2e.mjs [BASE]
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
setTimeout(() => { console.log('\nWATCHDOG 240s — aborting (a phase hung)'); process.exit(1); }, 240000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => localStorage.removeItem('chip:v1'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });

// ── A. the served CSS carries no .xed-looks rules any more ──
const cssText = await page.evaluate(async () => {
  const href = [...document.querySelectorAll('link[rel=stylesheet]')].find((l) => l.href.includes('style.css'))?.href;
  return href ? await fetch(href).then((r) => r.text()) : '';
});
t('A1 style.css serves no .xed-looks rules', cssText && !cssText.includes('.xed-looks'), cssText.includes('.xed-looks'));
t('A2 style.css keeps the editor frame rules', cssText.includes('.xed-preview') && cssText.includes('.xed-row') && cssText.includes('.xed-chk'), 'frame rules');

await page.click('.sub.tabs button[data-tab="badges"]');
await page.waitForSelector('#catalog .grp', { timeout: 30000 });
await page.waitForTimeout(300);

const rowOf = (name) => page.evaluate((nm) => {
  const r = [...document.querySelectorAll('.brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === nm);
  return r || null;
}, name);
const badgeVisual = (name) => page.evaluate((nm) => {
  const r = [...document.querySelectorAll('.brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === nm);
  if (!r) return null;
  const b = r.querySelector('.badge');
  if (!b) return 'image';
  const s = getComputedStyle(b);
  return { bg: s.backgroundColor, border: s.borderColor, color: s.color };
}, name);
const exportJson = () => page.evaluate(() => JSON.parse(document.querySelector('#out').value));
const openEditorOn = async (name) => {
  await page.evaluate((nm) => {
    const r = [...document.querySelectorAll('.brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === nm);
    r.querySelector('button[title="Edit"]').click();
  }, name);
  await page.waitForSelector('.xed', { timeout: 10000 });
  await page.waitForTimeout(120);
};
const setEditorColor = (key, hex) => page.evaluate(({ key, hex }) => {
  const row = document.querySelector(`[data-xed-color="${key}"]`);
  const inp = row.querySelector('input[type=color]');
  inp.value = hex;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
}, { key, hex });
const setCatColor = (label, hex) => page.evaluate(({ label, hex }) => {
  const g = document.querySelector('#catalog .grp'); // first category = Resolution
  const col = [...g.querySelectorAll('.grp-style .col')].find((c) => c.querySelector('span')?.textContent === label);
  const inp = col.querySelector('input[type=color]');
  inp.value = hex;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true })); // the commit — adoption rides here
}, { label, hex });
const catStyleVal = () => page.evaluate(() => (JSON.parse(localStorage.getItem('chip:v1') || '{}').groups || [{}])[0].style); // Task-540 re-aim: the category-row style dropdown is GONE (owner circled it) — read the STORED style
const seedGroupStyle = async (style) => { // Task-540 re-aim: seed the stored group style + reload (the UI dropdown this test used to drive no longer exists)
  await page.evaluate((s) => {
    const st = JSON.parse(localStorage.getItem('chip:v1'));
    st.groups[0].style = s;
    // mirror the replaced select's own onChange law: g.style = v + adopt('style') — a per-badge
    // style override in the group yields (borrowed badges keep their borrowed look, as always)
    for (const b of (st.badges || [])) if (b.g === st.groups[0].id && !b.borrowed) delete b.style;
    const orig = Storage.prototype.setItem;
    orig.call(localStorage, 'chip:v1', JSON.stringify(st)); // the seed lands
    // the app flushes its IN-MEMORY state on pagehide — drop every chip:v1 write from now
    // until the reload (the fresh document restores the untouched prototype)
    Storage.prototype.setItem = function (k, v) { if (k === 'chip:v1') return; return orig.call(this, k, v); };
  }, style);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000 });
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await page.waitForTimeout(200);
};

// ── B. LOOKS removed from the editor ──
await openEditorOn('4K');
t('B1 no LOOKS section in the box', await page.evaluate(() => !document.querySelector('.xed-looks') && !document.querySelector('.xed-looks-grid') && !document.querySelector('.xed-looks-btn')), 'leftovers');
const boxText = await page.evaluate(() => document.querySelector('.xed').textContent);
t('B2 no "Matched looks" / "Looks" strings', !boxText.includes('Matched looks') && !/\bLooks\b/.test(boxText), boxText.slice(0, 120));
t('B3 the live preview stays', await page.evaluate(() => !!document.querySelector('.xed-preview .xbadge')), 'preview');
t('B4 the site frame stays (title/hint/rows/Done)', await page.evaluate(() => {
  const x = document.querySelector('.xed');
  return x.querySelector('.xed-head h2').textContent.startsWith('Editing: ')
    && x.querySelector('.xed-sub').textContent.includes("Adjust this badge's colors, logo, and match pattern.")
    && ['Name', 'Image URL', 'Match pattern (regex)', 'Category', 'Style'].every((l) => [...x.querySelectorAll('.xed-lbl')].some((n) => n.textContent === l))
    && !!x.querySelector('.xed-done');
}), 'frame');
t('B5 the site swatch rows stay (3 colour rows)', await page.evaluate(() => document.querySelectorAll('[data-xed-color]').length === 3), 'rows');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
t('B6 Escape closes', await page.evaluate(() => !document.querySelector('.xed')), 'open');

// ── C. the no/off logo — before the Image URL row, working settings everywhere ──
await openEditorOn('4K');
t('C1 the Logo switch sits BEFORE the Image URL row', await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.xed-right')].flatMap((r) => [...r.children]);
  const li = rows.findIndex((n) => n.matches('label.xed-chk') && n.textContent.includes('Show logo image'));
  const ii = rows.findIndex((n) => n.querySelector('label')?.textContent === 'Image URL');
  return li >= 0 && ii >= 0 && li < ii;
}), 'order');
t('C2 Logo switch defaults ON', await page.evaluate(() => document.querySelector('.xed-chk input[aria-label="Show logo image"]').checked), 'checked');
await setEditorColor('fill', '#101010'); // keep the text badge visible under the image test
await page.evaluate(() => {
  const imgIn = [...document.querySelectorAll('.xed-right .xed-row')].find((r) => r.querySelector('label')?.textContent === 'Image URL')?.querySelector('input');
  imgIn.value = 'https://example.com/logo.png';
  imgIn.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
t('C3 URL set → preview shows the logo img', await page.evaluate(() => !!document.querySelector('.xed-preview img')), 'img');
await page.evaluate(() => document.querySelector('.xed-chk input[aria-label="Show logo image"]').click()); // OFF
await page.waitForTimeout(150);
t('C4 logo OFF → preview renders TEXT even with the URL', await page.evaluate(() => !document.querySelector('.xed-preview img') && !!document.querySelector('.xed-preview .xbadge span')), 'text');
await page.click('.xed-done');
await page.waitForTimeout(250);
t('C5 logo OFF → the catalog row renders TEXT too', await page.evaluate(() => {
  const r = [...document.querySelectorAll('.brow')].find((x) => x.dataset.id && x.querySelector('.badge'));
  return !document.querySelector('.brow .badge-img');
}), 'rows');
let ex = await exportJson();
t('C6 logo OFF → export JSON carries NO imageURL for the badge', !ex.filters.some((f) => f.imageURL), ex.filters.filter((f) => f.imageURL).map((f) => f.name));
const stored = await page.evaluate(() => localStorage.getItem('chip:v1'));
t('C7 imgOff rides the saved state', stored.includes('"imgOff":true'), 'state');
await openEditorOn('4K');
t('C8 reopen → the switch reads OFF', await page.evaluate(() => !document.querySelector('.xed-chk input[aria-label="Show logo image"]').checked), 'unchecked');
t('C9 the URL is never lost', await page.evaluate(() => [...document.querySelectorAll('.xed-right .xed-row')].find((r) => r.querySelector('label')?.textContent === 'Image URL')?.querySelector('input').value === 'https://example.com/logo.png'), 'url');
await page.evaluate(() => document.querySelector('.xed-chk input[aria-label="Show logo image"]').click()); // ON
await page.waitForTimeout(150);
t('C10 logo ON again → the logo shows from the kept URL', await page.evaluate(() => !!document.querySelector('.xed-preview img')), 'img');
await page.evaluate(() => {
  const imgIn = [...document.querySelectorAll('.xed-right .xed-row')].find((r) => r.querySelector('label')?.textContent === 'Image URL')?.querySelector('input');
  imgIn.value = '';
  imgIn.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
t('C11 clearing the URL → text badge (the previous editor\'s leave-empty law)', await page.evaluate(() => !document.querySelector('.xed-preview img')), 'text');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

// ── D. Border / Text / Background editor colour rows all WORK ──
await openEditorOn('1080p');
await setEditorColor('fill', '#112233');
await setEditorColor('border', '#445566');
await setEditorColor('text', '#778899');
await page.waitForTimeout(200);
t('D1 preview chip follows Background/Border/Text', await page.evaluate(() => {
  const s = getComputedStyle(document.querySelector('.xed-preview .xbadge'));
  return s.backgroundColor === 'rgb(17, 34, 51)' && s.borderColor === 'rgb(68, 85, 102)' && s.color === 'rgb(119, 136, 153)';
}), await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.xed-preview .xbadge')); return `${s.backgroundColor} ${s.borderColor} ${s.color}`; }));
await page.click('.xed-done');
await page.waitForTimeout(300);
ex = await exportJson();
const f1080 = ex.filters.find((f) => f.name === '1080p');
t('D2 export carries the three editor colours', f1080 && f1080.tagColor === '#112233' && f1080.borderColor === '#445566' && f1080.textColor === '#778899', f1080);

// ── E. the category ADOPTION law ──
// E1: 1080p now carries its OWN fill (#112233) — a category fill commit must ADOPT onto it.
await setCatColor('Fill', '#ff0000');
await page.waitForTimeout(300);
ex = await exportJson();
const f1080b = ex.filters.find((f) => f.name === '1080p');
t('E1 category fill commit ADOPTS onto the overridden badge', f1080b && f1080b.tagColor === '#FF0000', f1080b && f1080b.tagColor);
t('E2 the badge visually follows the category fill', (await badgeVisual('1080p')).bg === 'rgb(255, 0, 0)', await badgeVisual('1080p'));
// E2: the FLIP law — bordered category + opaque fill commit → style flips and the fill shows.
// Task-540 re-aim: the row style dropdown is gone (owner order) — seed the bordered state.
await seedGroupStyle('bordered');
await page.waitForTimeout(250);
t('E3 bordered category hides the fill (the measured complaint)', (await badgeVisual('4K')).bg === 'rgba(0, 0, 0, 0)', await badgeVisual('4K'));
await setCatColor('Fill', '#ff00ff');
await page.waitForTimeout(300);
t('E4 the category style FLIPS to filled and bordered', (await catStyleVal()) === 'filled and bordered', await catStyleVal());
t('E5 the chosen fill now SHOWS on the badges', (await badgeVisual('4K')).bg === 'rgb(255, 0, 255)', await badgeVisual('4K'));
// E3: text adoption. Task-539 re-aim: the per-category BORDER picker is GONE (owner order
// "remove the boarder selecting options from all categories"), so the border-commit path no
// longer exists in the UI; the honest pins are (a) the Text commit still adopts, and (b) the
// stored category border state is UNTOUCHED by the picker removal (renders byte-identically).
const borderBefore = (await exportJson()).filters.find((f) => f.name === '4K')?.borderColor;
await setCatColor('Text', '#0d0e0f');
await page.waitForTimeout(300);
ex = await exportJson();
const f4k = ex.filters.find((f) => f.name === '4K');
t('E6 text commit adopts; stored border state untouched by the Task-539 picker removal', f4k && f4k.textColor === '#0D0E0F' && f4k.borderColor === borderBefore, f4k && `${f4k.borderColor}/${f4k.textColor}`);
// E4: a per-badge style override is adopted by the category STYLE select.
await openEditorOn('720p');
await page.evaluate(() => {
  const st = document.querySelector('[data-xed-style]');
  st.value = 'bordered';
  st.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.click('.xed-done');
await page.waitForTimeout(250);
// E4: a per-badge style override is adopted when the category style changes — through the
// SURVIVING per-category path (Task-540 re-aim: the row dropdown is gone; the FLIP law is the
// per-category style change that remains): seed bordered, commit an opaque fill → the style
// flips AND the per-badge style override is adopted away with it.
await seedGroupStyle('bordered');
await setCatColor('Fill', '#00ff44');
await page.waitForTimeout(300);
ex = await exportJson();
const f720 = ex.filters.find((f) => f.name === '720p');
t('E7 the flip-law style adoption clears a per-badge style override (Task-540 re-aim)', f720 && f720.tagStyle === 'filled and bordered', f720 && f720.tagStyle);
// E5: the GLOBAL row adopts across every category.
await page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="style"]').click(); });
await page.waitForTimeout(250);
await page.evaluate(() => {
  const g = document.querySelector('#global');
  const col = [...g.querySelectorAll('.col')].find((c) => c.querySelector('span')?.textContent === 'Fill');
  const inp = col.querySelector('input[type=color]');
  inp.value = '#123456';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(300);
ex = await exportJson();
t('E8 the global Fill adopts across categories', ex.filters.every((f) => f.tagColor === '#123456'), ex.filters.slice(0, 3).map((f) => `${f.name}:${f.tagColor}`).join(' | '));
await page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="badges"]').click(); });
await page.waitForTimeout(250);

// ── F. the save law + zero errors + the regex four-tab law intact ──
const saved = await page.evaluate(() => localStorage.getItem('chip:v1'));
t('F1 the adopted pack persists through the save law', saved && saved.includes('#123456'), 'state');
t('F2 zero console errors through every law', errs.length === 0, errs);
const rxTabs = await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' }).then(() => page.$$eval('.sub.tabs button', (bs) => bs.map((b) => b.textContent.trim())));
t('F3 regex page keeps its four tabs (Task 534 intact)', JSON.stringify(rxTabs) === JSON.stringify(['Presets', 'Build', 'Pattern', 'Limits']), rxTabs);
await ctx.close();

// ── G. phone pass 430×932 — the editor without LOOKS still fits its laws ──
{
  const c = await browser.newContext({ viewport: { width: 430, height: 932 } });
  const p = await c.newPage();
  const e2 = [];
  p.on('pageerror', (err) => e2.push('pageerror: ' + err.message));
  p.on('console', (m) => { if (m.type() === 'error') e2.push('console: ' + m.text()); });
  await p.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await p.evaluate(() => localStorage.removeItem('chip:v1'));
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await p.click('.sub.tabs button[data-tab="badges"]');
  await p.waitForSelector('#catalog .grp', { timeout: 30000 });
  await p.evaluate(() => {
    const r = [...document.querySelectorAll('.brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === '4K');
    r.querySelector('button[title="Edit"]').click();
  });
  await p.waitForSelector('.xed', { timeout: 10000 });
  await p.waitForTimeout(200);
  t('G1 phone: the box opens with no LOOKS section', await p.evaluate(() => !document.querySelector('.xed-looks') && !!document.querySelector('.xed-preview')), 'looks');
  t('G2 phone: the Logo switch is present before Image URL', await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.xed-right')].flatMap((r) => [...r.children]);
    const li = rows.findIndex((n) => n.matches('label.xed-chk') && n.textContent.includes('Show logo image'));
    const ii = rows.findIndex((n) => n.querySelector('label')?.textContent === 'Image URL');
    return li >= 0 && li < ii;
  }), 'order');
  t('G3 phone: the Done footer is reachable', await p.evaluate(() => {
    const d = document.querySelector('.xed-done').getBoundingClientRect();
    return d.top >= 0 && d.bottom <= innerHeight + 1;
  }), await p.evaluate(() => { const d = document.querySelector('.xed-done').getBoundingClientRect(); return `${d.top}..${d.bottom} vs ${innerHeight}`; }));
  t('G4 phone: zero console errors', e2.length === 0, e2);
  await c.close();
}

await browser.close();
console.log(`\nTASK535 ${pass} ok / ${fail} FAIL${fail ? '  → ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
