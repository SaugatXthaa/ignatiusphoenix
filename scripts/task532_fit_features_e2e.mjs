// Task 532 — real-browser E2E (default :7788).
// Owner: "Fix this make it fit perfectly for the pop up editor. Without scrolling up and
// down. Also check and make it work for matching badges option all kinds of." + the
// upstream chip upgrade (Tone, Color by importance, Expressive designs, wider layout).
//   A (standalone 430×932) — FIT: the editor box holds EVERYTHING with zero internal
//     scrolling (body scrollHeight ≤ clientHeight), ≤672px cap, every key control inside
//     the box's visible rect; the phone Looks strip is horizontal (no vertical overflow).
//   B (standalone 1280×900) — desktop keeps the site's two-column dialog, also zero-scroll.
//   C (REAL embed 430×932) — GLUE: while the box is open the parent page scrolls and the
//     box STAYS in the visible band (the rAF glue law — position:fixed-like behaviour).
//   D — MATCHING ALL KINDS: pattern editing drives the live stat + export JSON + preview
//     for base badges, +ADD custom badges in new catalogues, and image-URL badges.
//   E — the upstream features: Tone (Color/Mono/B&W + mono picker + embed-disabled law),
//     Color by Importance (hero/info/warn tiers, group restore), the 8 Expressive designs
//     (real artwork loads, image mode, -tier artwork URLs), wider 1760px layout, catalog
//     tiers data. Zero console errors everywhere.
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
const watch = (page, tag) => {
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
};

// ---------- A. FIT at phone size (standalone 430×932) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
  const page = await ctx.newPage();
  watch(page, 'A');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await wait(350); // entrance animation + font settle
  const m = await page.evaluate(() => {
    const box = document.querySelector('.xed');
    const body = box.querySelector('.xed-body');
    const r = box.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const inside = (sel) => {
      const n = body.parentElement.querySelector(sel) || box.querySelector(sel);
      if (!n) return null;
      const q = n.getBoundingClientRect();
      return q.top >= r.top - 1 && q.bottom <= r.bottom + 1 && q.left >= r.left - 1 && q.right <= r.right + 1;
    };
    const grid = body.querySelector('.xed-looks-grid');
    const gr = grid.getBoundingClientRect();
    return {
      boxH: Math.round(r.height), boxTop: Math.round(r.top), boxBottom: Math.round(r.bottom),
      vh: window.innerHeight,
      bodyOverflowY: body.scrollHeight - body.clientHeight,
      bodyScrollable: getComputedStyle(body).overflowY,
      trio: !!box.querySelector('.xed-trio'),
      trioControls: box.querySelectorAll('.xed-trio select, .xed-trio input').length,
      looksHOverflow: grid.scrollWidth - grid.clientWidth,
      looksVOverflow: grid.scrollHeight - grid.clientHeight,
      previewHiddenOnPhone: getComputedStyle(box.querySelector('.xed-preview')).display === 'none',
      footHiddenOnPhone: getComputedStyle(box.querySelector('.xed-foot')).display === 'none',
      inlineDone: getComputedStyle(box.querySelector('.xed-done-inline')).display !== 'none',
      name: inside('.xed [aria-label="Name"]'),
      img: inside('.xed [aria-label="Image URL"]'),
      pat: inside('.xed [aria-label="Match pattern (regex)"]'),
      fill: inside('[data-xed-color="fill"]'),
      text: inside('[data-xed-color="text"]'),
      trioIn: inside('.xed-trio'),
      actions: inside('.xed-actions'),
      done: inside('.xed-done-inline'),
    };
  });
  assert(m.bodyOverflowY <= 2, `A: ZERO internal scroll — body overflow ${m.bodyOverflowY}px (scrollable=${m.bodyScrollable})`);
  assert(m.boxH <= 680, `A: the box honours the cap (${m.boxH}px ≤ 680, viewport ${m.vh})`);
  assert(m.trio && m.trioControls >= 3, 'A: the trio row carries Category + Style + Include (3+ controls)');
  assert(m.looksVOverflow <= 2, `A: the phone Looks strip does not grow tall (vertical overflow ${m.looksVOverflow}px)`);
  assert(m.previewHiddenOnPhone, 'A: the big preview panel yields to the Original look card on the phone');
  assert(m.footHiddenOnPhone && m.inlineDone, 'A: the inline Done replaces the footer row on the phone');
  for (const [k, label] of [['name', 'Name'], ['img', 'Image URL'], ['pat', 'Match pattern'], ['fill', 'Background row'], ['text', 'Text row'], ['trioIn', 'trio row'], ['actions', 'actions row']]) {
    assert(m[k] === true, `A: the ${label} sits inside the visible box`);
  }
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ---------- B. desktop keeps the site's two-column dialog, also zero-scroll ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  watch(page, 'B');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await wait(350);
  const m = await page.evaluate(() => {
    const box = document.querySelector('.xed'), body = box.querySelector('.xed-body');
    const cols = getComputedStyle(body).gridTemplateColumns.split(' ').length;
    return { cols, overflow: body.scrollHeight - body.clientHeight, boxH: Math.round(box.getBoundingClientRect().height) };
  });
  assert(m.cols === 2, `B: desktop keeps the two-column dialog (${m.cols} columns)`);
  assert(m.overflow <= 2, `B: desktop body has zero internal scroll (${m.overflow}px)`);
  assert(m.boxH <= 680, `B: desktop box within the cap (${m.boxH}px)`);
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ---------- C. GLUE in the real embed (430×932): the box stays in the visible band ----------
{
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
  const page = await ctx.newPage();
  watch(page, 'C');
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  try { const b = page.locator('button:has-text("I CONSENT")'); if (await b.count() && await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(1200); } } catch { /* already consented */ }
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1600);
  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  assert(!!chip, 'C: the Stream Badge embed iframe is present');
  if (chip) {
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(250);
    await chip.locator('#catalog .brow .sq[title="Edit"]').first().click();
    await chip.waitForSelector('.xed');
    await wait(400);
    const bandOf = () => chip.evaluate(() => {
      const box = document.querySelector('.xed');
      const r = box.getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      const bandTop = -fe.top, bandBottom = bandTop + window.parent.innerHeight;
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), bandTop: Math.round(bandTop), bandBottom: Math.round(bandBottom), headerVisible: document.querySelector('.xed-head').getBoundingClientRect().bottom > fe.top };
    });
    const b0 = await bandOf();
    assert(b0.absish !== false && b0.top >= b0.bandTop - 2 && b0.bottom <= b0.bandBottom + 2, `C: open centred in the visible band (${b0.top}..${b0.bottom} in ${b0.bandTop}..${b0.bandBottom})`);
    // scroll the OUTER page — the box must stay glued (the Task-532 rAF law)
    await page.evaluate(() => window.scrollBy(0, 320));
    await wait(250);
    const b1 = await bandOf();
    assert(b1.top >= b1.bandTop - 2 && b1.bottom <= b1.bandBottom + 2, `C: after +320px scroll the box is STILL in the band (${b1.top}..${b1.bottom} in ${b1.bandTop}..${b1.bandBottom})`);
    assert(b1.headerVisible, 'C: the Editing header stays on screen through the scroll');
    await page.evaluate(() => window.scrollBy(0, -640));
    await wait(250);
    const b2 = await bandOf();
    assert(b2.top >= b2.bandTop - 2 && b2.bottom <= b2.bandBottom + 2, `C: after −640px scroll the box is STILL in the band (${b2.top}..${b2.bottom} in ${b2.bandTop}..${b2.bandBottom})`);
    // the fit law holds in the embed too
    const fit = await chip.evaluate(() => {
      const body = document.querySelector('.xed-body');
      return { overflow: body.scrollHeight - body.clientHeight, boxH: Math.round(document.querySelector('.xed').getBoundingClientRect().height) };
    });
    assert(fit.overflow <= 2, `C: the embed box has zero internal scroll (${fit.overflow}px)`);
    assert(fit.boxH <= 680, `C: the embed box honours the cap (${fit.boxH}px)`);
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(100);
    assert(await chip.locator('.xed').count() === 0, 'C: Escape closes the box');
  }
  await ctx.close();
}

// ---------- D. MATCHING ALL KINDS ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const page = await ctx.newPage();
  watch(page, 'D');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  const json = async () => { await frame2(page); await wait(60); return JSON.parse(await page.inputValue('#out')); };

  // D1. a BASE badge (Resolution group) — pattern edit flows to the export
  await page.locator('#catalog .brow[data-id="r-4k"] .sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i)\\b(?:4k|2160p|uhd|mykind)\\b');
  await wait(100);
  const stat = await page.textContent('.xed-stat');
  assert(stat.startsWith('Valid. Matches ') && stat !== 'Valid. Matches 0 of ', `D1: base badge live stat (${stat.trim()})`);
  await page.click('.xed-done');
  await wait(120);
  let j = await json();
  assert((j.filters.find(f => f.id === 'r-4k').pattern || '').includes('mykind'), 'D1: the base badge pattern reached the export JSON');

  // D2. a CUSTOM badge in a NEW CATALOGUE — + NEW CATALOGUE → + ADD → pattern edit → preview
  await page.click('#btn-new');
  await wait(150);
  await page.locator('.grp').last().locator('.btn.add-badge').click();
  await page.waitForSelector('.xed');
  await page.fill('.xed [aria-label="Name"]', 'KINDPROBE');
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i)\\bkindprobe\\b');
  await wait(100);
  const stat2 = await page.textContent('.xed-stat');
  assert(stat2.startsWith('Valid. Matches '), `D2: custom-badge live stat (${stat2.trim()})`);
  await page.click('.xed-done');
  await wait(120);
  j = await json();
  const probe = j.filters.find(f => f.name === 'KINDPROBE');
  assert(!!probe && probe.pattern.includes('kindprobe'), 'D2: the custom badge in the new catalogue carries its pattern in the export');
  // re-edit: the box restores the saved values (all kinds reopen wired)
  await page.fill('#search', 'kindprobe');
  await wait(200);
  await page.locator('#catalog .brow[data-id]:not([data-id=""]) .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  assert((await page.inputValue('.xed [aria-label="Match pattern (regex)"]')).includes('kindprobe'), 'D2: reopening the custom badge restores its pattern');
  assert((await page.inputValue('.xed [aria-label="Name"]')) === 'KINDPROBE', 'D2: reopening restores the name');
  await page.keyboard.press('Escape');
  await page.fill('#search', '');
  await wait(150);

  // D3. an IMAGE-URL badge (the borrowed kind's path) — pattern still edits + applies.
  // The badge's group is collapsed by default — the search opens every group's matches.
  await page.fill('#search', 'dv');
  await wait(250);
  await page.locator('#catalog .brow[data-id="v-dv"] .sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  await page.fill('.xed [aria-label="Image URL"]', `${BASE}/chip/badges/white/v-dv.png`);
  await page.fill('.xed [aria-label="Match pattern (regex)"]', '(?i)(?:\\bdolby[ ._-]?vision\\b|\\bdovi\\b|\\bdv\\b|visionkind)');
  await wait(120);
  const stat3 = await page.textContent('.xed-stat');
  assert(stat3.startsWith('Valid. Matches '), `D3: image-badge live stat (${stat3.trim()})`);
  const prevHasImg = await page.evaluate(() => !!document.querySelector('.xed-preview .xbadge img'));
  assert(prevHasImg, 'D3: the preview switched to the image chip');
  await page.click('.xed-done');
  await wait(120);
  await page.fill('#search', '');
  await wait(200);
  j = await json();
  const dv = j.filters.find(f => f.id === 'v-dv');
  assert((dv.pattern || '').includes('visionkind') && !!dv.imageURL, 'D3: the image badge keeps pattern + imageURL in the export');
  // D4. the preview cards re-render with the edited patterns (matching works for all kinds)
  await page.fill('#titles', 'Movie.2024.2160p.UHD.MyKind\nShow.S01.1080p.WEB-DL\nDoc.Dolby.Vision.2023.VisionKind');
  await frame2(page); await wait(150);
  const hits = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#cards .card')];
    return cards.map(c => [...c.querySelectorAll('.badge, .badge-img')].map(b => (b.tagName === 'IMG' ? b.alt : b.textContent.trim())).join(','));
  });
  assert(hits[0].includes('4K'), `D4: the edited base badge lights on a matching title (${hits[0]})`);
  assert(hits[2].includes('DV'), `D4: the edited image badge lights on a matching title (${hits[2]})`);
  const errsD = errors.filter(e => e.startsWith('D '));
  assert(errsD.length === 0, 'D: zero console/page errors in the matching battery' + (errsD.length ? ' — ' + errsD.join(' | ') : ''));
  await ctx.close();
}

// ---------- E. the upstream features ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const page = await ctx.newPage();
  watch(page, 'E');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  const json = async () => { await frame2(page); await wait(60); return JSON.parse(await page.inputValue('#out')); };

  // E1. catalog tiers data + the two new segments exist
  const tiers = await page.evaluate(() => window.CATALOG.tiers);
  assert(tiers && tiers.hero === '#ffd54a' && tiers.info === '#8a8a93' && tiers.warn === '#ff6b6b', 'E1: the catalog carries the importance tiers (hero/info/warn)');
  await page.click('.sub.tabs button[data-tab="style"]');
  await page.waitForTimeout(150);
  assert(await page.locator('#tone button').count() === 3, 'E1: the Tone segment has Color/Mono/B-W');
  assert(await page.locator('#colorby button').count() === 2, 'E1: the Color-by segment has Group/Importance');
  assert((await page.textContent('#tone-note')).includes('palette'), 'E1: the tone note is wired');
  assert(await page.locator('#mono-row').isHidden(), 'E1: the Mono picker hides on Color');

  // E2. Color by Importance — the upstream law: restyle('both') puts the tier colour on the
  // BORDER and mixc(tier,.22) (its dark tint) on the fill — assert that exact math.
  await page.locator('#colorby button', { hasText: 'Importance' }).click();
  await wait(250);
  let j = await json();
  const mix22 = (h) => { const n = parseInt(h.slice(1), 16); return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255].map(x => Math.min(255, Math.round(x * .22)).toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const f4k = j.filters.find(f => f.id === 'r-4k'), fcam = j.filters.find(f => f.id === 'q-cam'), fhevc = j.filters.find(f => f.id === 'c-hevc');
  assert(f4k.borderColor === '#FFD54A' && f4k.tagColor === mix22('#ffd54a'), `E2: 4K wears the hero gold border + its tint fill (${f4k.borderColor}/${f4k.tagColor})`);
  assert(fcam.borderColor === '#FF6B6B' && fcam.tagColor === mix22('#ff6b6b'), `E2: CAM wears the warning red (${fcam.borderColor}/${fcam.tagColor})`);
  assert(fhevc.borderColor === '#8A8A93' && fhevc.tagColor === mix22('#8a8a93'), `E2: HEVC wears the muted info (${fhevc.borderColor}/${fhevc.tagColor})`);
  assert((await page.textContent('#colorby-note')).includes('Gold'), 'E2: the importance note is wired');
  await page.locator('#colorby button', { hasText: 'Group' }).click();
  await wait(250);
  j = await json();
  assert(j.filters.find(f => f.id === 'r-4k').tagColor !== '#FFD54A', 'E2: Group restores the category colour');

  // E3. Tone Mono — text badges desaturate to one colour; B/W to greys; the picker is wired
  await page.locator('#tone button', { hasText: 'Mono' }).click();
  await wait(250);
  j = await json();
  const mono = j.filters.find(f => f.id === 'r-1080');
  const mc = mono.tagColor.replace('#', '');
  // the Mono law: ONE colour (the picker's #8fb4ff default) shaded by brightness — the
  // channel ORDERING of the tint must match the picker colour's (blue > green > red)
  assert(parseInt(mc.slice(4, 6), 16) > parseInt(mc.slice(2, 4), 16) && parseInt(mc.slice(2, 4), 16) > parseInt(mc.slice(0, 2), 16), `E3: Mono tints to the picker's hue shaded by brightness (${mono.tagColor})`);
  assert(await page.locator('#mono-row').isVisible(), 'E3: the Mono picker shows on Mono');
  await page.fill('#mono-color', '#ff0000');
  await frame2(page); await wait(150);
  j = await json();
  const monoR = j.filters.find(f => f.id === 'r-1080').tagColor.replace('#', '');
  assert(parseInt(monoR.slice(0, 2), 16) > parseInt(monoR.slice(4, 6), 16), `E3: the Mono colour picker drives the tint (${j.filters.find(f => f.id === 'r-1080').tagColor})`);
  await page.locator('#tone button', { hasText: 'B/W' }).click();
  await wait(250);
  j = await json();
  const bw = j.filters.find(f => f.id === 'q-remux').tagColor.replace('#', '');
  assert(bw.slice(0, 2) === bw.slice(2, 4) && bw.slice(2, 4) === bw.slice(4, 6), `E3: B/W is pure greyscale (${j.filters.find(f => f.id === 'q-remux').tagColor})`);
  await page.locator('#tone button', { hasText: 'Color' }).click();
  await wait(200);

  // E4. Expressive designs — the group renders, a design switches to image mode, art loads
  assert((await page.textContent('#designs')).includes('Expressive'), 'E4: the Expressive group label renders');
  const gemCard = page.locator('#designs .preset', { hasText: 'Gem' });
  assert(await gemCard.count() === 1, 'E4: the Gem design card is present');
  await gemCard.click();
  await wait(400);
  j = await json();
  const art = j.filters.map(f => f.imageURL || '').filter(Boolean);
  assert(art.length > 0 && art[0].includes('/gem'), `E4: Gem switches to image mode with gem artwork (${art[0] || 'none'})`);
  const artLoaded = await page.evaluate(async () => {
    const urls = [...document.querySelectorAll('#cards .card .badge-img')].slice(0, 4).map(i => i.src);
    const loads = await Promise.all(urls.map(u => new Promise(res => { const im = new Image(); im.onload = () => res(true); im.onerror = () => res(false); im.src = u; })));
    return loads.every(Boolean);
  });
  assert(artLoaded, 'E4: the Expressive artwork really loads (HTTP 200 via the server)');
  // E5. the importance tiers pick -tier artwork in image mode
  await page.locator('#colorby button', { hasText: 'Importance' }).click();
  await wait(400);
  j = await json();
  const tierArt = j.filters.map(f => f.imageURL || '').filter(u => u.includes('-tier'));
  assert(tierArt.length > 0 && tierArt[0].includes('-tier/'), `E5: Importance rides the -tier artwork dirs (${tierArt[0] || 'none'})`);
  const errsE = errors.filter(e => e.startsWith('E '));
  assert(errsE.length === 0, 'E: zero console/page errors in the feature battery' + (errsE.length ? ' — ' + errsE.join(' | ') : ''));

  // E6. the wider layout law on the regex page (the two-column wrap)
  const p2 = await ctx.newPage();
  watch(p2, 'E6');
  await p2.setViewportSize({ width: 1760, height: 900 });
  await p2.goto(BASE + '/chip/regex.html', { waitUntil: 'networkidle' });
  const wide = await p2.evaluate(() => {
    const w = document.querySelector('.wrap');
    return { maxW: getComputedStyle(w).maxWidth, cols: getComputedStyle(w).gridTemplateColumns.split(' ').length };
  });
  assert(wide.maxW === '1760px', `E6: the wrap widens to 1760px on ≥1700px screens (${wide.maxW})`);
  assert(wide.cols === 2 && (await p2.evaluate(() => getComputedStyle(document.querySelector('.wrap').querySelector('.side')).width)) === '520px', 'E6: the side panel widens to 520px');
  await ctx.close();
}

const all = errors.filter(e => !e.includes('Failed to load resource') || !e.includes('favicon'));
assert(all.length === 0, 'zero console/page errors overall' + (all.length ? ' — ' + all.join(' | ') : ''));
await browser.close();
console.log(fails === 0 ? '\nTASK-532 E2E ALL GREEN' : `\nTASK-532 E2E: ${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
