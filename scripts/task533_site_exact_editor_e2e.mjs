// Task 533 — real-browser E2E (default :7788).
// Owner: "Now check the official site and make it same to same with same working without
// any changes and modifications … The new you just created is showing glitches while
// scrolling up and down. Make it stable no background scrolling only show scroll for the
// pop up badge editor only."
// Every expected value below was measured from the LIVE site's compiled code
// (research/xp_live: DrbiHMha.js dialog primitives, CZFfwgtP.js BadgeEditDialog,
// entry.CV5VNVki.css tokens + the live en i18n messages), not from memory:
//   A (standalone 1280×900) — SITE-EXACT FIDELITY: backdrop black/60 + blur variant,
//     shell = grid rows auto/1fr/auto + p-16 + overflow hidden + rounded 14 + the ring
//     shadow, ≤768×672, body = the DialogScrollBody law (-mx-16, overflow-y auto, the
//     site's scrollbar colours), content px-16 gap-20 two columns 1.05fr/1fr, Space
//     Grotesk 16px title, 44px ✕, the site's labels ("Match pattern (regex)", Background,
//     Border, Text), 240px looks menu, 3-col look cards on #06080C, 36×32 colour swatch,
//     16px dots ×12, footer border-t + right-aligned outline Done (h-40).
//   B (standalone 430×932) — PHONE CAPS: the shell maxes at calc(100dvh-2rem), ONLY the
//     body scrolls internally, the scrollers carry overscroll-behavior:contain, the
//     preview stays visible, the footer Done stretches (col-reverse).
//   C (standalone 900×600 — a SHORT viewport) — the scroll-lock on a page of its own:
//     html+body overflow hidden while open, the page cannot scroll, the popup body can,
//     close restores the page byte-exactly.
//   D (REAL embed 390×844) — STABILITY: with the box open the parent page is locked, a
//     wheel over the dimmed area moves nothing, the box's rect is IDENTICAL across 500ms
//     of samples (no drift, no per-frame glitch), Escape closes and focus returns.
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

const openEditor = async (page) => {
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await wait(350); // entrance animation + font settle
};

// ---------- A. SITE-EXACT FIDELITY (1280×900) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  watch(page, 'A');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await openEditor(page);
  const m = await page.evaluate(() => {
    const cs = (n) => getComputedStyle(n);
    const box = document.querySelector('.xed');
    const bd = document.querySelector('.xed-backdrop');
    const body = document.querySelector('.xed-body');
    const content = document.querySelector('.xed-content');
    const head = document.querySelector('.xed-head');
    const h2 = head.querySelector('h2');
    const x = document.querySelector('.xed-x');
    const foot = document.querySelector('.xed-foot');
    const done = document.querySelector('.xed-done');
    const rows = box.getBoundingClientRect();
    const tracks = cs(box).gridTemplateRows.split(' ').map(parseFloat); // computed = RESOLVED px tracks
    const lbls = [...box.querySelectorAll('.xed-lbl')].map(l => l.textContent);
    const fillRow = box.querySelector('[data-xed-color="fill"]');
    const swatch = fillRow.querySelector('input[type=color]');
    const dots = [...fillRow.querySelectorAll('.xed-dot')].filter(d => !d.classList.contains('inh'));
    const dot = dots[0];
    const looksMenu = document.querySelector('.xed-looks-menu');
    const looksBtn = document.querySelector('.xed-looks-btn');
    const grid = document.querySelector('.xed-looks-grid');
    const card = grid.querySelector('.xed-look');
    return {
      bdBg: cs(bd).backgroundColor,
      bdBlur: cs(bd).backdropFilter,
      display: cs(box).display,
      tracks: tracks.length,
      track1Auto: tracks[0] < 60,
      track3Small: tracks[2] < 120,
      pad: cs(box).padding, radius: cs(box).borderRadius,
      shadow: cs(box).boxShadow, borderW: parseFloat(cs(box).borderTopWidth),
      overflow: cs(box).overflow,
      w: Math.round(rows.width), maxH: Math.round(rows.height),
      bodyMx: cs(body).marginLeft + '/' + cs(body).marginRight,
      bodyOv: cs(body).overflowY, bodySbColor: cs(body).scrollbarColor,
      contentPad: cs(content).padding, contentGap: cs(content).columnGap,
      contentCols: cs(content).gridTemplateColumns.split(' ').length,
      headFont: cs(h2).fontFamily, headSize: cs(h2).fontSize, headWeight: cs(h2).fontWeight,
      xW: Math.round(x.getBoundingClientRect().width), xH: Math.round(x.getBoundingClientRect().height),
      footBorder: cs(foot).borderTopWidth, footJustify: cs(foot).justifyContent,
      doneH: Math.round(done.getBoundingClientRect().height), doneRadius: cs(done).borderRadius,
      lbls,
      swatchW: Math.round(swatch.getBoundingClientRect().width), swatchH: Math.round(swatch.getBoundingClientRect().height),
      dotW: Math.round(dot.getBoundingClientRect().width), dotN: dots.length,
      menuW: 0, // measured separately below (the menu must be open to measure)
      gridCols: cs(grid).gridTemplateColumns.split(' ').length,
      cardBg: cs(card).backgroundColor,
      onCard: document.querySelector('.xed-look.on') ? cs(document.querySelector('.xed-look.on')).borderColor : null,
      inH: Math.round(document.querySelector('.xed [aria-label="Name"]').getBoundingClientRect().height),
      monoFont: cs(document.querySelector('.xed [aria-label="Match pattern (regex)"]')).fontFamily,
    };
  });
  assert(m.bdBg === 'rgba(0, 0, 0, 0.6)' || m.bdBg === 'rgba(0, 0, 0, 0.4)', `A: the backdrop is the site's black/60 (or the blur variant black/40: ${m.bdBg})`);
  assert(m.bdBg === 'rgba(0, 0, 0, 0.4)' && m.bdBlur.includes('blur'), `A: the backdrop carries the site's backdrop-blur law (${m.bdBlur})`);
  assert(m.display === 'grid' && m.tracks === 3 && m.track1Auto && m.track3Small, `A: the shell is the site's grid-rows-[auto_minmax(0,1fr)_auto] (${m.tracks} resolved tracks, auto header ${m.track1Auto}, auto footer ${m.track3Small})`);
  assert(m.pad === '16px' && m.radius === '14px', `A: p-4 + rounded-xl (${m.pad}, ${m.radius})`);
  assert(m.overflow === 'hidden', `A: the shell itself never scrolls (overflow ${m.overflow})`);
  assert(m.borderW === 0, `A: no border — the site's ring-1 is the box-shadow (border ${m.borderW}px)`);
  assert(m.shadow.includes('rgba(235, 235, 238, 0.1)'), 'A: the ring is ring-1 ring-foreground/10');
  assert(m.w <= 768.5 && m.maxH <= 672.5, `A: the shell caps at the site's sm:max-w-3xl × sm:max-h-168 (${m.w}×${m.maxH})`);
  assert(m.bodyMx === '0px/-16px' || m.bodyMx === '-16px/-16px', `A: the body is the DialogScrollBody -mx-4 law (${m.bodyMx})`);
  assert(m.bodyOv === 'auto', `A: ONLY the popup body scrolls (overflow-y ${m.bodyOv})`);
  assert(m.bodySbColor.includes('rgba(255, 255, 255, 0.08)'), `A: the site's scrollbar thumb colour (${m.bodySbColor})`);
  assert(m.contentPad === '16px' && m.contentGap === '20px', `A: the content carries px-4 py-4 + gap-5 (${m.contentPad}, ${m.contentGap})`);
  assert(m.contentCols === 2, `A: the desktop body is the site's 1.05fr/1fr grid (${m.contentCols} cols)`);
  assert(m.headFont.includes('Space Grotesk') && m.headSize === '16px' && m.headWeight === '600', `A: the title is the site's font-heading text-base semibold (${m.headFont.split(',')[0]}, ${m.headSize})`);
  assert(m.xW === 44 && m.xH === 44, `A: the ✕ is the site's 44px ghost button (${m.xW}×${m.xH})`);
  assert(parseFloat(m.footBorder) > 0, `A: the footer carries the site's border-t (${m.footBorder})`);
  assert(m.footJustify === 'flex-end', `A: the footer is sm:justify-end (${m.footJustify})`);
  assert(m.doneH === 40 && m.doneRadius === '8px', `A: Done is the site's outline h-10 rounded-lg button (${m.doneH}px, ${m.doneRadius})`);
  assert(m.lbls.join('|') === 'Name|Image URL|Match pattern (regex)|Background|Border|Text|Category|Style', `A: the labels are the site's exact strings (${m.lbls.join(' / ')})`);
  assert(m.swatchW === 36 && m.swatchH === 32, `A: the colour swatch is the site's w-9 h-8 (${m.swatchW}×${m.swatchH})`);
  assert(m.dotW === 16 && m.dotN === 11, `A: the dot row is the site's size-4 presets ×10 + the rainbow custom (${m.dotN} × ${m.dotW}px)`);
  await page.click('.xed-looks-btn'); // open the scope menu before measuring (hidden = 0px)
  await wait(120);
  const menuW = await page.evaluate(() => Math.round(document.querySelector('.xed-looks-menu').getBoundingClientRect().width));
  assert(menuW === 240, `A: the looks menu is the site's w-60 (${menuW}px)`);
  await page.click('.xed-looks-btn'); // close it again
  await wait(80);
  assert(m.gridCols === 3, `A: the looks grid is the site's grid-cols-3 (${m.gridCols})`);
  assert(m.cardBg === 'rgb(6, 8, 12)', `A: the look cards sit on bg-nuvio-surface (${m.cardBg})`);
  assert(m.onCard === 'rgb(116, 111, 255)', `A: the active look carries the site's border-primary (${m.onCard})`);
  assert(m.inH === 32, `A: the inputs are the site's h-8 (${m.inH}px)`);
  assert(m.monoFont.includes('monospace'), `A: the pattern field is the mono face (${m.monoFont.split(',')[0]} — the site's font-mono stack)`);
  // the ✕ / Escape / Done close laws + focus return
  await page.keyboard.press('Escape');
  await wait(80);
  assert(await page.locator('.xed').count() === 0, 'A: Escape closes');
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await page.click('.xed-done');
  await wait(80);
  assert(await page.locator('.xed').count() === 0, 'A: Done closes');
  const focusT = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('title'));
  assert(focusT === 'Edit', `A: focus returns to the opener ✎ (got ${JSON.stringify(focusT)})`);
  const errsA = errors.filter(e => e.startsWith('A '));
  assert(errsA.length === 0, 'A: zero console/page errors' + (errsA.length ? ' — ' + errsA.join(' | ') : ''));
  await ctx.close();
}

// ---------- B. PHONE CAPS (430×932) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
  const page = await ctx.newPage();
  watch(page, 'B');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await openEditor(page);
  const m = await page.evaluate(() => {
    const box = document.querySelector('.xed');
    const body = document.querySelector('.xed-body');
    const looks = document.querySelector('.xed-looks-scroll');
    const foot = document.querySelector('.xed-foot');
    const r = box.getBoundingClientRect();
    return {
      w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight,
      bodyOv: getComputedStyle(body).overflowY,
      bodyScrollable: (body.scrollHeight - body.clientHeight) > 0 || (body.scrollTop = 60, body.scrollTop > 0),
      looksMaxH: getComputedStyle(looks).maxHeight,
      looksOv: getComputedStyle(looks).overflowY,
      bodyContain: getComputedStyle(body).overscrollBehavior,
      looksContain: getComputedStyle(looks).overscrollBehavior,
      previewVisible: getComputedStyle(document.querySelector('.xed-preview')).display !== 'none',
      footDir: getComputedStyle(foot).flexDirection,
      doneW: Math.round(document.querySelector('.xed-done').getBoundingClientRect().width),
      boxW: Math.round(document.querySelector('.xed-done').closest('.xed').getBoundingClientRect().width - 32),
    };
  });
  assert(m.w <= m.vw - 31 && m.w >= m.vw - 33, `B: the shell is the site's max-w-[calc(100%-2rem)] (${m.w} in ${m.vw})`);
  assert(m.h <= m.vh - 31, `B: the shell maxes at calc(100dvh-2rem) (${m.h} ≤ ${m.vh - 32})`);
  assert(m.bodyOv === 'auto' && m.bodyScrollable, 'B: the popup body scrolls internally (the ONLY scroller)');
  assert(m.looksMaxH === '288px' && m.looksOv === 'auto', `B: the looks area keeps the site's max-h-72 law (${m.looksMaxH})`);
  assert(m.bodyContain === 'contain' && m.looksContain === 'contain', `B: the scrollers carry overscroll-behavior:contain (${m.bodyContain}/${m.looksContain}) — internal scroll never chains to the page`);
  assert(m.previewVisible, 'B: the preview panel stays visible (the site law, no phone compaction)');
  assert(m.footDir === 'column-reverse', `B: the phone footer is the site's flex-col-reverse (${m.footDir})`);
  assert(m.doneW >= m.boxW - 2, `B: the Done stretches on the phone (${m.doneW} ≥ box content ${m.boxW})`);
  await page.keyboard.press('Escape');
  const errsB = errors.filter(e => e.startsWith('B '));
  assert(errsB.length === 0, 'B: zero console/page errors' + (errsB.length ? ' — ' + errsB.join(' | ') : ''));
  await ctx.close();
}

// ---------- C. SCROLL-LOCK on a page of its own (900×520 — short viewport) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 520 } });
  const page = await ctx.newPage();
  watch(page, 'C');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  // the tab FIRST (Playwright may scroll to reach it), then the scroll probe, then the box —
  // so the lock captures the position the test actually left the page at
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(150);
  // make the page scrollable so the lock is provable, and kill smooth-scroll for determinism
  await page.evaluate(() => { document.body.style.minHeight = '3000px'; document.documentElement.style.scrollBehavior = 'auto'; });
  await page.evaluate(() => window.scrollTo(0, 200));
  await wait(300);
  const pre = await page.evaluate(() => ({ y: window.scrollY, de: document.documentElement.getAttribute('style') || '', b: document.body.getAttribute('style') || '' }));
  assert(pre.y === 200, `C: the page scrolls before the box opens (scrollY ${pre.y})`);
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  await wait(350);
  const locked = await page.evaluate(() => ({
    deOv: document.documentElement.style.overflow, bOv: document.body.style.overflow,
    deComputed: getComputedStyle(document.documentElement).overflow,
    y: window.scrollY,
  }));
  assert(locked.deOv === 'hidden' && locked.bOv === 'hidden', 'C: html+body are overflow-hidden while the box is open');
  assert(locked.deComputed === 'hidden', 'C: the lock is live (computed overflow hidden)');
  assert(locked.y === 200, `C: the scroll position is pinned (${locked.y})`);
  const fit = await page.evaluate(() => {
    const r = document.querySelector('.xed').getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), vh: innerHeight };
  });
  assert(fit.top >= 0 && fit.bottom <= fit.vh, `C: the box fits the short viewport entirely (${fit.top}..${fit.bottom} in 0..${fit.vh}, height ${fit.h} = the min(672, 100dvh-2rem) cap) — header and Done reachable with NO page scroll`);
  const bdBox = await page.locator('.xed-backdrop').boundingBox();
  await page.mouse.move(bdBox.x + 8, bdBox.y + 8);
  await page.mouse.wheel(0, 400);
  await wait(250);
  const yAfter = await page.evaluate(() => window.scrollY);
  assert(yAfter === 200, `C: a wheel on the dimmed area cannot scroll the page while the box is open (${yAfter})`);
  const bodyOverflow = await page.evaluate(() => document.querySelector('.xed-body').scrollHeight - document.querySelector('.xed-body').clientHeight);
  assert(bodyOverflow > 0, `C: the popup body overflows its cap at this short viewport (${bodyOverflow}px — there is something to scroll)`);
  const bodyScrolls = await page.evaluate(() => { const b = document.querySelector('.xed-body'); const s0 = b.scrollTop; b.scrollTop = s0 + 40; return b.scrollTop > s0; });
  assert(bodyScrolls, 'C: the POPUP body still scrolls (the only scroller)');
  await page.click('.xed-done');
  await wait(100);
  const restored = await page.evaluate(() => ({ de: document.documentElement.getAttribute('style') || '', b: document.body.getAttribute('style') || '' }));
  assert(restored.de === pre.de.replace('scroll-behavior: auto;', '').trim() || restored.de === pre.de, 'C: close restores html byte-exactly');
  await page.mouse.wheel(0, 300);
  await wait(200);
  const yPost = await page.evaluate(() => window.scrollY);
  assert(yPost > pre.y, `C: the page scrolls again after close (${pre.y} → ${yPost})`);
  await page.evaluate(() => { document.body.style.minHeight = ''; window.scrollTo(0, 0); });
  const errsC = errors.filter(e => e.startsWith('C '));
  assert(errsC.length === 0, 'C: zero console/page errors' + (errsC.length ? ' — ' + errsC.join(' | ') : ''));
  await ctx.close();
}

// ---------- D. STABILITY in the REAL embed (390×844) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  watch(page, 'D');
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  try { const b = page.locator('button:has-text("I CONSENT")'); if (await b.count() && await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(1200); } } catch { /* consented */ }
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1600);
  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  assert(!!chip, 'D: the Stream Badge embed iframe is present');
  if (chip) {
    await page.mouse.wheel(0, 240);
    await wait(200);
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(250);
    await chip.locator('#catalog .brow .sq[title="Edit"]').first().click();
    await chip.waitForSelector('.xed');
    await wait(400);
    const parentLocked = await page.evaluate(() => ({ de: document.documentElement.style.overflow, b: document.body.style.overflow }));
    const preY = await page.evaluate(() => window.scrollY); // the LOCKED position — Playwright's iframe-into-view scroll happened before the lock captured
    assert(parentLocked.de === 'hidden' && parentLocked.b === 'hidden', 'D: the parent dashboard page is scroll-locked while the box is open');
    const chipLocked = await chip.evaluate(() => ({ de: document.documentElement.style.overflow, b: document.body.style.overflow }));
    assert(chipLocked.de === 'hidden' && chipLocked.b === 'hidden', 'D: the chip document is scroll-locked too');
    // wheel over the DIMMED area (outside the box) — nothing may move
    const bd = await chip.locator('.xed-backdrop').boundingBox();
    await page.mouse.move(bd.x + 8, bd.y + 8);
    await page.mouse.wheel(0, 320);
    await wait(250);
    const y1 = await page.evaluate(() => window.scrollY);
    assert(Math.abs(y1 - preY) <= 1, `D: a wheel on the dimmed area moves nothing (${preY} → ${y1})`);
    // the box must be EXACTLY still — 6 rect samples over 500ms, zero drift (the glitch law)
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push(await chip.evaluate(() => { const r = document.querySelector('.xed').getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.left * 10) / 10].join(','); }));
      await wait(100);
    }
    assert(new Set(samples).size === 1, `D: the box is EXACTLY still — 6 samples over 500ms identical (${samples.join(' ')})`);
    // and still inside the parent's visible band
    const band = await chip.evaluate(() => {
      const r = document.querySelector('.xed').getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), bandTop: Math.round(-fe.top), bandBottom: Math.round(-fe.top + window.parent.innerHeight) };
    });
    assert(band.top >= band.bandTop - 2 && band.bottom <= band.bandBottom + 2, `D: the box sits inside the visible band (${band.top}..${band.bottom} in ${band.bandTop}..${band.bandBottom})`);
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(150);
    assert(await chip.locator('.xed').count() === 0, 'D: Escape closes');
    const restored = await page.evaluate(() => ({ de: document.documentElement.style.overflow, b: document.body.style.overflow }));
    assert(restored.de !== 'hidden' && restored.b !== 'hidden', 'D: the parent lock RESTORES on close');
    await page.mouse.wheel(0, 300);
    await wait(250);
    const yPost = await page.evaluate(() => window.scrollY);
    assert(yPost - preY > 20, `D: the parent page scrolls again after close (${preY} → ${yPost})`);
  }
  const errsD = errors.filter(e => e.startsWith('D '));
  assert(errsD.length === 0, 'D: zero console/page errors' + (errsD.length ? ' — ' + errsD.join(' | ') : ''));
  await ctx.close();
}

// ---------- E. THEME QUARANTINE (the production user-path catch): with a parent theme
// active (html[data-look] + --chipHead), the theme's h2/radius laws must NOT reach the
// editor box — the title stays Space Grotesk and the radii stay the site's ----------
{
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await ctx.newPage();
  watch(page, 'E');
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    document.documentElement.dataset.look = 'on';
    document.documentElement.style.setProperty('--chipHead', '"Comic Sans MS", cursive');
    document.documentElement.style.setProperty('--boxR', '22px');
  });
  await openEditor(page);
  const q = await page.evaluate(() => ({
    title: getComputedStyle(document.querySelector('.xed-head h2')).fontFamily,
    titleTt: getComputedStyle(document.querySelector('.xed-head h2')).textTransform,
    inRad: getComputedStyle(document.querySelector('.xed [aria-label="Name"]')).borderRadius,
    doneRad: getComputedStyle(document.querySelector('.xed-done')).borderRadius,
    xRad: getComputedStyle(document.querySelector('.xed-x')).borderRadius,
  }));
  assert(q.title.includes('Space Grotesk') && !q.title.includes('Comic Sans'), `E: the theme head font cannot reach the dialog title (${q.title.split(',')[0]})`);
  assert(q.titleTt === 'none', `E: the chip page's UPPERCASE h2 law cannot reach the title (${q.titleTt})`);
  assert(q.inRad === '10px', `E: the theme radius cannot re-round the editor inputs (${q.inRad})`);
  assert(q.doneRad === '8px' && q.xRad === '8px', `E: the theme radius cannot re-round the buttons/✕ (${q.doneRad}/${q.xRad})`);
  await page.keyboard.press('Escape');
  const errsE = errors.filter(e => e.startsWith('E '));
  assert(errsE.length === 0, 'E: zero console/page errors' + (errsE.length ? ' — ' + errsE.join(' | ') : ''));
  await ctx.close();
}

const favicon = errors.filter(e => e.includes('Failed to load resource') && e.includes('favicon'));
const all = errors.filter(e => !favicon.includes(e));
assert(all.length === 0, 'zero console/page errors overall' + (all.length ? ' — ' + all.join(' | ') : ''));
await browser.close();
console.log(fails ? `\nTASK-533 E2E: ${fails} FAILURE(S)` : '\nTASK-533 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
