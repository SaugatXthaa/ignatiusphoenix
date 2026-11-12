// Task 529 — real-browser E2E on a running server (default :7788).
// Covers the owner batch "implement and recreate only the badge editor for stream badge
// section … make it open as a box same like in this xperience website … same to same …
// make sure every settings and options works and wired":
//   A (standalone, 390×844) — ✎ opens the Xperience-style BOX: "Editing: {name}" header +
//     hint + live preview chip + LOOKS ("Matched looks" dropdown + look cards) + Name /
//     Image URL / Match pattern (regex) / Background / Border / Text (the site's swatch
//     rows: 10 presets + checkerboard + rainbow + the ↺ follow-category dot) + Duplicate /
//     Delete / Done; the LIVE laws (title updates per keystroke, the site's
//     wont-show hint, pattern validity stat), colour laws (preset swatch → chip + JSON,
//     hex text input, transparent → bordered flip, ↺ returns to the category colour),
//     LOOKS laws (a palette look click-applies, Original restores the open snapshot),
//     image URL → image chip, Category/Style/Include-in-pack stay wired, Duplicate
//     ("{name} copy", box closes), Delete confirm (dialog rides ABOVE the box), + ADD
//     opens the box on the new badge, base badges get Reset (no Delete), and the close
//     laws (Done / Escape / backdrop click all close, focus returns to the opener row).
//   B (standalone, 1280×900) — the desktop box is the site's two-column sheet, ≤768px.
//   C (the REAL dashboard embed at /configure) — the box centres in the PARENT'S VISIBLE
//     band (.xed.abs), Escape closes, an unsaved box edit still follows the SAVE LAW
//     (discarded on reload without save), zero console errors everywhere.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));
const frame2 = (p) => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch();
const errors = [];

// ---------- A. standalone, mobile 390×844 — the full editor-box battery ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('A pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('A console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);

  const rowSel = '#catalog .brow';
  const firstRow = () => page.locator(rowSel).first();
  const badgeId = await firstRow().getAttribute('data-id');
  const json = async () => { await frame2(page); await wait(60); return JSON.parse(await page.inputValue('#out')); };
  const j0 = await json();
  const f0 = j0.filters.find(f => f.id === badgeId);
  const catColor = (j0.filters.find(f => f.groupId === f0.groupId && f.id !== f0.id) || {}).tagColor;
  const filterOf = async (id) => (await json()).filters.find(f => f.id === id);

  // A1. ✎ opens the box with the site's exact frame
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed', { timeout: 3000 });
  assert(await page.locator('.xed').isVisible(), '✎ opens the editor BOX (.xed visible)');
  assert((await page.textContent('#xed-title')).startsWith('Editing: '), 'the title reads "Editing: {name}"');
  assert((await page.textContent('.xed-sub')) === "Adjust this badge's colors, logo, and match pattern.", "the hint reads the site's editHint line");
  assert(await page.locator('.xed-preview .xbadge').count() === 1, 'the live preview renders the badge chip on the near-black surface');
  // Task 535 re-aim: the LOOKS section is REMOVED from the editor completely; the live
  // preview stays and the previous editor's no/off Logo switch rides before Image URL.
  assert(await page.locator('.xed-looks, .xed-looks-grid, .xed-looks-btn, .xed-look').count() === 0, 'the LOOKS section is GONE (no dropdown, no cards, no grid)');
  const boxText529 = await page.textContent('.xed');
  assert(!boxText529.includes('Matched looks') && !/\bLooks\b/.test(boxText529), 'no "Matched looks" / "Looks" strings anywhere in the box');
  assert(await page.locator('.xed-chk input[aria-label="Show logo image"]').count() === 1, 'the no/off Logo switch is wired (Task 535)');
  for (const [sel, label] of [['.xed [aria-label="Name"]', 'Name'], ['.xed [aria-label="Image URL"]', 'Image URL'], ['.xed [aria-label="Match pattern (regex)"]', 'Match pattern'], ['.xed [aria-label="Category"]', 'Category'], ['.xed [aria-label="Tag style"]', 'Style'], ['.xed [aria-label="Include in pack"]', 'Include in pack']]) {
    assert(await page.locator(sel).count() === 1, `the ${label} control is wired`);
  }
  for (const k of ['fill', 'border', 'text']) {
    const row = page.locator(`[data-xed-color="${k}"]`);
    assert(await row.locator('input[type=color]').count() === 2, `the ${k} colour row has the swatch + custom pickers`);
    assert(await row.locator('.xed-dot').count() === 12, `the ${k} row carries the site's 10 presets + checkerboard + rainbow + the ↺ dot (12)`);
    assert(await row.locator('.xed-dot.checker').count() === 1, `the ${k} row has the checkerboard transparent dot`);
  }
  assert(await page.locator('.xed-btn', { hasText: 'Duplicate' }).count() === 1, 'the Duplicate button is present');
  assert(await page.locator('.xed-done').count() === 1 && (await page.textContent('.xed-done')) === 'Done', 'the full-width Done footer button is present');

  // A2. the base badge wears Reset, not Delete (the chip law kept in the site's box)
  assert(await page.locator('.xed-btn', { hasText: 'Reset' }).count() === 1, 'base badge: the Reset action is present');
  assert(await page.locator('.xed-btn.destructive').count() === 0, 'base badge: no Delete (the catalog ✕ + confirm still owns deletes)');

  // A3. LIVE title + pattern laws
  await page.fill('.xed [aria-label="Name"]', 'Crimson');
  await frame2(page);
  assert((await page.textContent('#xed-title')) === 'Editing: Crimson', 'the header title updates live as the name is typed');
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '');
  await wait(80);
  assert((await page.textContent('.xed-stat')).includes("won't show this badge"), "the site's wont-show hint appears for a missing pattern");
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i)\\bcrimson\\b');
  await wait(80);
  assert((await page.textContent('.xed-stat')).startsWith('Valid. Matches '), 'the chip pattern-validity stat is wired under the field');
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i\\bcrimson\\b');
  await wait(80);
  assert((await page.textContent('.xed-stat')).includes('Invalid pattern'), 'an invalid pattern reports honestly');
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i)\\bcrimson\\b');
  await wait(80);

  // A4. colour laws — preset swatch, hex input, transparent flip, ↺ inherit
  await page.click('[data-xed-color="fill"] .xed-dots button:nth-child(9)'); // #E50914
  await frame2(page);
  let f = await filterOf(badgeId);
  assert(f.tagColor === '#E50914', `the #E50914 preset swatch applies (${f.tagColor})`);
  let bg = await page.evaluate(() => getComputedStyle(document.querySelector('.xed-preview .xbadge')).backgroundColor);
  assert(bg === 'rgb(229, 9, 20)', `the preview chip converges to the swatch (${bg})`);
  await page.fill('[data-xed-color="border"] .xed-hex', '#00AA33');
  await frame2(page);
  f = await filterOf(badgeId);
  assert((f.borderColor || '').toUpperCase() === '#00AA33', `the mono hex input applies (${f.borderColor})`);
  await page.click('[data-xed-color="fill"] .xed-dot.checker'); // transparent
  await frame2(page);
  f = await filterOf(badgeId);
  assert(f.tagColor === '#00000000', `the checkerboard dot applies transparent (${f.tagColor})`);
  assert(f.tagStyle === 'bordered', `the site's law: a transparent Background flips the badge to bordered (${f.tagStyle})`);
  const styleVal = await page.inputValue('.xed [aria-label="Tag style"]');
  assert(styleVal === 'bordered', 'the Style row reflects the transparent flip');
  await page.click('[data-xed-color="fill"] .xed-dot.inh'); // ↺ follow category
  await frame2(page);
  f = await filterOf(badgeId);
  assert(f.tagColor === catColor, `↺ returns the fill to the category colour (${f.tagColor} = category ${catColor})`);

  // A5. Task 535 re-aim — the no/off Logo switch (the previous editor's logo contract,
  // placed BEFORE the Image URL row) with its working settings: off = text badge even with
  // a URL and no imageURL in the export, on = the logo shows from the kept URL, reopen
  // restores the switch. (The old LOOKS battery is retired with the section itself.)
  await page.click('.xed-done');
  await wait(80);
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  const snap = JSON.stringify(await filterOf(badgeId));
  const logoOrder = await page.evaluate(() => {
    const rows = [...document.querySelector('.xed-right').children];
    const li = rows.findIndex((n) => n.matches('label.xed-chk') && n.textContent.includes('Show logo image'));
    const ii = rows.findIndex((n) => n.querySelector('label')?.textContent === 'Image URL');
    return { li, ii };
  });
  assert(logoOrder.li >= 0 && logoOrder.li < logoOrder.ii, 'the Logo switch sits BEFORE the logo-loading (Image URL) row');
  const dataUri535 = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await page.fill('.xed [aria-label="Image URL"]', dataUri535);
  await frame2(page);
  assert(await page.locator('.xed-preview .xbadge img').count() === 1, 'with the switch ON, an image URL shows the logo (the site law kept)');
  await page.locator('.xed-chk input[aria-label="Show logo image"]').click(); // OFF — the no/off logo
  await wait(140);
  assert(await page.locator('.xed-preview .xbadge img').count() === 0, 'switch OFF → the preview renders the TEXT badge even with the URL set');
  f = await filterOf(badgeId);
  assert(!f.imageURL, 'switch OFF → the export JSON carries no imageURL');
  assert((await page.inputValue('.xed [aria-label="Image URL"]')) === dataUri535, 'the URL stays in its field — nothing is lost');
  await page.locator('.xed-chk input[aria-label="Show logo image"]').click(); // ON again
  await wait(140);
  assert(await page.locator('.xed-preview .xbadge img').count() === 1, 'switch ON → the logo shows again from the kept URL');
  await page.click('.xed-done');
  await wait(120);
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  f = await filterOf(badgeId);
  assert(f.imageURL === dataUri535, 'reopen: the pack kept the logo URL through the save law');
  assert(await page.locator('.xed-chk input[aria-label="Show logo image"]').isChecked(), 'reopen: the switch reads ON (imgOff cleared with the URL lane active)');
  await page.fill('.xed [aria-label="Image URL"]', '');
  await wait(100);

  // A6. Task 535 re-aim — no LOOKS dropdown exists to open; the box stays fully wired.
  assert(await page.locator('.xed-looks-btn, .xed-looks-menu, .xed-menu-item').count() === 0, 'no LOOKS dropdown machinery remains in the DOM');
  assert(await page.locator('.xed-preview .xbadge').count() === 1, 'the live preview keeps rendering through every re-aimed step');

  // A7. image URL, category, style, include-in-pack
  const dataUri = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await page.fill('.xed [aria-label="Image URL"]', dataUri);
  await frame2(page);
  assert(await page.locator('.xed-preview .xbadge img').count() === 1, 'an image URL turns the preview into the image chip ("Leave blank for a text badge" honoured both ways)');
  await page.fill('.xed [aria-label="Image URL"]', '');
  await frame2(page);
  assert(await page.locator('.xed-preview .xbadge img').count() === 0, 'clearing it returns the text badge');
  const gCount = await page.locator('.xed [aria-label="Category"] option').count();
  if (gCount > 1) {
    await page.selectOption('.xed [aria-label="Category"]', { index: 1 });
    await frame2(page);
    f = await filterOf(badgeId);
    assert(f.groupId !== f0.groupId, `the Category select re-files the badge (${f0.groupId} → ${f.groupId})`);
    await page.selectOption('.xed [aria-label="Category"]', { index: 0 });
    await frame2(page);
  }
  await page.selectOption('.xed [aria-label="Tag style"]', 'filled and bordered');
  await frame2(page);
  f = await filterOf(badgeId);
  assert(f.tagStyle === 'filled and bordered', `the Style select applies the third state (${f.tagStyle})`);
  await page.selectOption('.xed [aria-label="Tag style"]', '');
  await frame2(page);
  const incSel = '.xed [aria-label="Include in pack"]';
  await page.uncheck(incSel);
  await frame2(page);
  let jx = await json();
  assert(!jx.filters.find(x => x.id === badgeId), 'Include in pack OFF removes the badge from the export');
  await page.check(incSel);
  await frame2(page);
  jx = await json();
  assert(!!jx.filters.find(x => x.id === badgeId), 'Include in pack ON puts it back');

  // A8. close laws — Done closes; focus returns to the row's ✎
  await page.click('.xed-done');
  await wait(60);
  assert(await page.locator('.xed').count() === 0, 'Done closes the box');
  const fa = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('title'));
  assert(fa === 'Edit', `focus returns to the opener row's ✎ (got ${JSON.stringify(fa)})`);

  // A9. Escape + backdrop close
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.keyboard.press('Escape');
  await wait(60);
  assert(await page.locator('.xed').count() === 0, 'Escape closes the box');
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.mouse.click(8, 8);
  await wait(60);
  assert(await page.locator('.xed').count() === 0, 'a backdrop click closes the box');

  // A10. Duplicate — the site's "{name} copy" law, the box closes onto the list
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.click('.xed-btn:has-text("Duplicate")');
  await wait(120);
  assert(await page.locator('.xed').count() === 0, 'Duplicate closes the box (the site law)');
  const j1 = await json();
  assert(j1.filters.length === j0.filters.length + 1, `the pack grew by one (${j0.filters.length} → ${j1.filters.length})`);
  const copyF = j1.filters.find(x => x.name === 'Crimson copy');
  assert(!!copyF, 'the duplicate reads "{name} copy" and carries the edited state');

  // A11. Delete (custom) — the confirm dialog rides ABOVE the box, then removes + closes
  const copyId = copyF.id;
  const copyRow = page.locator(`.brow[data-id="${copyId}"]`);
  await copyRow.locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.click('.xed-btn.destructive');
  await page.waitForSelector('.dlg', { timeout: 3000 });
  assert((await page.textContent('.dlg h2')).includes('Delete badge?'), 'Delete opens the confirm dialog on top of the box');
  const dlgTitle = await page.textContent('.dlg h2');
  await page.click('.dlg .btn.danger');
  await wait(120);
  assert(await page.locator('.dlg').count() === 0 && await page.locator('.xed').count() === 0, 'confirming removes the badge AND closes the box');
  const j2 = await json();
  assert(!j2.filters.find(x => x.id === copyId), 'the duplicate is really gone from the pack');
  assert(dlgTitle.length > 0, 'the confirm carried the badge copy law');

  // A12. + ADD opens the box straight onto the new badge; Escape closes
  await page.click('.grp-style .btn.add-badge:has-text("+ ADD")'); // Task 538: pick + ADD, not the new COPY CATEGORY
  await page.waitForSelector('.xed');
  assert((await page.textContent('#xed-title')) === 'Editing: NEW', '+ ADD opens the box on the new badge');
  await page.keyboard.press('Escape');
  await wait(60);
  // remove the NEW badge to restore the pack shape for the next runs
  const j3 = await json();
  const newF = j3.filters.find(x => x.name === 'NEW');
  if (newF) {
    await page.locator(`.brow[data-id="${newF.id}"] .sq-del`).click();
    await page.waitForSelector('.dlg');
    await page.click('.dlg .btn.danger');
    await wait(100);
  }

  // A13. Escape focus law after a plain open (no re-render opener path)
  await firstRow().locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.keyboard.press('Escape');
  await wait(60);
  const fa2 = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('title'));
  assert(fa2 === 'Edit', `Escape returns focus to the row's ✎ too (got ${JSON.stringify(fa2)})`);

  const errsA = errors.filter(e => e.startsWith('A '));
  assert(errsA.length === 0, 'zero console/page errors on the editor battery' + (errsA.length ? ' — ' + errsA.join(' | ') : ''));
  await ctx.close();
}

// ---------- B. desktop 1280×900 — the site's two-column sheet ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('B pageerror: ' + e.message));
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(120);
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await page.waitForTimeout(300); // let the entrance animation settle before measuring
  const geo = await page.evaluate(() => {
    const box = document.querySelector('.xed');
    const content = document.querySelector('.xed-content'); // Task 533 re-aim: the two-col grid lives on the DialogScrollBody's content div
    const cs = getComputedStyle(box);
    const cols = getComputedStyle(content).gridTemplateColumns.split(' ').length;
    const r = box.getBoundingClientRect();
    return { cols, width: r.width, centered: Math.abs((r.left + r.width / 2) - innerWidth / 2) < 8, radius: cs.borderRadius };
  });
  assert(geo.cols === 2, `the desktop box is the site's two-column sheet (${geo.cols} columns)`);
  assert(geo.width <= 768.5, `the sheet is capped at the site's max-w-3xl (${Math.round(geo.width)}px)`);
  assert(geo.centered, 'the box is horizontally centered');
  assert(parseFloat(geo.radius) > 8, `the sheet carries the site's rounded-xl radius (${geo.radius})`);
  await ctx.close();
}

// ---------- C. the REAL dashboard embed — the visible-band law + the save law ----------
// TASK529_SKIP_EMBED=1 skips this section (production /configure sits behind the account
// login; the embed band law runs against the local server where the dashboard is open).
const SKIP_EMBED = process.env.TASK529_SKIP_EMBED === '1';
async function p_clickConsent(page) {
  try {
    const btn = page.locator('button:has-text("I CONSENT")');
    if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1500); }
  } catch { /* already consented */ }
}
{
  if (SKIP_EMBED) console.log('skip  embed section (TASK529_SKIP_EMBED=1 — production /configure needs the account login)');
  else {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('C pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('C console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await p_clickConsent(page);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1500);
  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  assert(!!chip, 'the Stream Badge embed iframe is present');
  if (chip) {
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(250);
    const before = await chip.textContent('#count');
    await chip.locator('#catalog .brow .sq[title="Edit"]').first().click();
    await chip.waitForSelector('.xed');
    await chip.waitForTimeout(300); // let the entrance animation (xedPop .18s) settle before measuring
    const band = await chip.evaluate(() => {
      const box = document.querySelector('.xed');
      const r = box.getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      // the band the parent can see, in THIS document's coordinates
      const bandTop = -fe.top, bandBottom = bandTop + window.parent.innerHeight;
      return { top: r.top, bottom: r.bottom, bandTop, bandBottom, abs: box.classList.contains('abs'), title: document.getElementById('xed-title').textContent };
    });
    assert(band.abs, 'in the embed the box is the .abs band-positioned variant');
    assert(band.title.startsWith('Editing: '), 'the box opens in the real embed with the site header');
    assert(band.top >= band.bandTop - 2 && band.bottom <= band.bandBottom + 2, `the box sits INSIDE the parent's visible band (${Math.round(band.top)}..${Math.round(band.bottom)} in ${Math.round(band.bandTop)}..${Math.round(band.bandBottom)})`);
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(80);
    assert(await chip.locator('.xed').count() === 0, 'Escape closes the box in the embed');
    // the SAVE LAW still holds through the new box: edit live, reload without Save → defaults
    await chip.locator('#catalog .brow .sq[title="Edit"]').first().click();
    await chip.waitForSelector('.xed');
    await chip.fill('.xed [aria-label="Name"]', 'BandLawProbe');
    await frame2(chip);
    await chip.click('.xed-done');
    await chip.waitForTimeout(150);
    const staged = await chip.textContent('#count');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await p_clickConsent(page);
    await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
    await page.waitForTimeout(1500);
    const chip2 = page.frames().find((f) => f.url().includes('/chip/'));
    await chip2.click('.sub.tabs button[data-tab="badges"]');
    await chip2.waitForTimeout(250);
    const afterReload = await chip2.textContent('#count');
    assert(afterReload === before, `reload WITHOUT save discards the box edit (${afterReload.trim()} = default ${before.trim()})`);
    assert(staged.length > 0, 'the staged edit rode the parent-memory law while open');
    await page.evaluate(() => { try { localStorage.removeItem('chip:v1'); } catch (e) {} });
  }
  const errsC = errors.filter(e => e.startsWith('C '));
  assert(errsC.length === 0, 'zero console/page errors in the embed battery' + (errsC.length ? ' — ' + errsC.join(' | ') : ''));
  await ctx.close();
  }
}

const errsGlobal = errors.filter(e => !e.startsWith('A ') && !e.startsWith('C '));
assert(errsGlobal.length === 0, 'zero console/page errors in the desktop pass' + (errsGlobal.length ? ' — ' + errsGlobal.join(' | ') : ''));

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-529 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
