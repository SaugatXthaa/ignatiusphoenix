// Task 554 — real-browser E2E on a running server (default :7788).
// Owner: "fix this issue its showing in random places fix it to show in middle while
// deleteing in stream badge sections" (IMG_5597/5598: the DELETE CATEGORY confirm box
// landed at a different spot on every delete). The Task-514 anchor-to-the-tapped-button
// placement is RETIRED — EVERY confirm dialog now renders dead-center of the visible band
// (the Task-521 account-reset presentation).
//   A (standalone, 390×844) — the REAL user path: swipe a category card left, press its
//     slide-panel Delete → the dialog is VIEWPORT-centered (the stylesheet's fixed
//     centering); a badge ✕ delete and Start-tab "Reset everything" likewise; Cancel /
//     Escape close without deleting; zero console errors.
//   B (the REAL dashboard embed at /configure, 390×844) — Stream Badge tab iframe:
//     swipe-delete a category and ✕-delete a badge along the real path → the dialog rides
//     .abs and is measured dead-center of the chipBand ∩ document band (the exact law
//     confirmDialog implements), plus "Reset badges" stays centered; Escape/Cancel close;
//     zero console errors.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The exact embed placement law confirmDialog implements (band ∩ document overlap,
// dead-center, clamped 8px) — the expected top the measured box must match.
const expectedCenterTop = (band, dh, bodyBottom) => {
  const bandBottom = Math.min(band.top + band.height, bodyBottom);
  let top = band.top + Math.max(8, (band.height - dh) / 2);
  top = Math.max(band.top + 8, Math.min(top, bandBottom - dh - 8));
  return Math.max(band.top + 8, top);
};

const browser = await chromium.launch();
const errors = [];
const swipeOpen = async (page, frame) => {
  // Task 516's REAL gesture: drag the category card right-to-left past the 52px latch so
  // the red slide-panel Delete is exposed — no synthetic confirmDialog() shortcuts.
  const slider = frame.locator('#catalog .grp .grp-inner').first();
  const box = await slider.boundingBox(); // main-frame viewport coords (frame-translated)
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width - 24, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width - 24 - i * 12, y);
  await page.mouse.up();
  await wait(430); // the .18s latch animation + the Task-516 swipeSup guard (350ms) expiring — a tap inside that window is swallowed by the card's own anti-double-action law
};
// The centered measurements, taken inside the dialog's own document.
const measure = (frame) => frame.evaluate(() => {
  const box = document.querySelector('.dlg');
  const r = box.getBoundingClientRect();
  const fe = window.frameElement ? window.frameElement.getBoundingClientRect() : null;
  const zoom = (() => { try { const z = parseFloat(getComputedStyle(document.body).zoom); return Number.isFinite(z) && z > 0 ? z : 1; } catch (e) { return 1; } })();
  const band = fe ? { top: -fe.top / zoom, height: window.parent.innerHeight / zoom } : null;
  const bodyBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
  return {
    abs: box.classList.contains('abs'),
    left: r.left, top: r.top, w: r.width, h: r.height,
    vw: window.innerWidth, vh: window.innerHeight,
    band, bodyBottom, title: document.getElementById('dlg-title').textContent,
  };
});

// ---------- A. standalone, 390×844 — the real path, stylesheet-centered ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('A pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('A console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(200);

  // A1. category slide-delete → DELETE CATEGORY dialog, dead-center of the viewport
  const grpCount = await page.locator('#catalog .grp').count();
  await swipeOpen(page, page);
  await page.locator('#catalog .grp').first().locator('.grp-del .btn.danger').click();
  await page.waitForSelector('.dlg', { timeout: 3000 });
  let m = await measure(page);
  assert(m.title === 'Delete category?', `the dialog is the category delete ("${m.title}")`);
  assert(!m.abs, 'standalone: the dialog is the stylesheet-fixed variant (no .abs)');
  const cx = m.left + m.w / 2, cy = m.top + m.h / 2;
  assert(Math.abs(cx - m.vw / 2) <= 2, `standalone category delete: horizontally centered (${Math.round(cx)} vs viewport ${m.vw / 2})`);
  assert(Math.abs(cy - m.vh / 2) <= 2, `standalone category delete: vertically centered (${Math.round(cy)} vs viewport ${m.vh / 2}) — the middle the owner asked for`);
  await page.locator('.dlg .btn:not(.danger)').click(); // Cancel
  await page.waitForTimeout(80);
  assert(await page.locator('.dlg').count() === 0, 'Cancel closes the dialog');
  assert(await page.locator('#catalog .grp').count() === grpCount, 'Cancel deleted nothing');

  // A2. Escape closes too
  await swipeOpen(page, page);
  await page.locator('#catalog .grp').first().locator('.grp-del .btn.danger').click();
  await page.waitForSelector('.dlg');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  assert(await page.locator('.dlg').count() === 0, 'Escape closes the category delete dialog');
  assert(await page.locator('#catalog .grp').count() === grpCount, 'Escape deleted nothing');

  // A3. badge ✕ delete → dead-center as well (the second "random place" surface)
  const badgeCount = await page.locator('#catalog .brow').count();
  await page.locator('#catalog .brow .sq-del').first().click();
  await page.waitForSelector('.dlg');
  m = await measure(page);
  assert(m.title === 'Delete badge?', `the dialog is the badge delete ("${m.title}")`);
  assert(Math.abs(m.left + m.w / 2 - m.vw / 2) <= 2 && Math.abs(m.top + m.h / 2 - m.vh / 2) <= 2,
    'standalone badge delete: dead-center of the viewport (both axes)');
  await page.locator('.dlg .btn.danger').click(); // confirm Delete — the real law end-to-end
  await page.waitForTimeout(120);
  assert(await page.locator('.dlg').count() === 0, 'confirm closes the dialog');
  assert(await page.locator('#catalog .brow').count() === badgeCount - 1, 'the confirmed delete removed the badge');

  // A4. Start-tab "Reset everything" stays centered (the Task-521 presentation, unchanged)
  await page.click('.sub.tabs button[data-tab="start"]');
  await page.waitForTimeout(120);
  await page.click('#btn-reset');
  await page.waitForSelector('.dlg');
  m = await measure(page);
  assert(m.title === 'Reset everything?', `the dialog is the full reset ("${m.title}")`);
  assert(Math.abs(m.left + m.w / 2 - m.vw / 2) <= 2 && Math.abs(m.top + m.h / 2 - m.vh / 2) <= 2,
    'standalone Reset everything: still dead-center (Task 521 law intact)');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  assert(await page.locator('.dlg').count() === 0, 'Escape closes the reset dialog');
  await ctx.close();
}

// ---------- B. the REAL dashboard embed, 390×844 — dead-center of the visible band ----------
// TASK554_SKIP_EMBED=1 skips this section (production /configure sits behind the account
// login; the embed band law runs against the local server where the dashboard is open).
const SKIP_EMBED = process.env.TASK554_SKIP_EMBED === '1';
if (SKIP_EMBED) console.log('skip  embed section (TASK554_SKIP_EMBED=1 — production /configure needs the account login)');
else {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('B pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('B console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  try {
    const btn = page.locator('button:has-text("I CONSENT")');
    if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1200); }
  } catch { /* already consented */ }
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1500);
  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  assert(!!chip, 'the Stream Badge embed iframe is present');
  if (chip) {
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(250);

    // B1. the REAL swipe path in the embed → the dialog dead-center of the visible band
    await swipeOpen(page, chip);
    await chip.locator('#catalog .grp').first().locator('.grp-del .btn.danger').click();
    await chip.waitForSelector('.dlg', { timeout: 3000 });
    await wait(120); // let the placement write its inline top
    let m = await measure(chip);
    const expTop = expectedCenterTop(m.band, m.h, m.bodyBottom);
    assert(m.abs, 'embed: the dialog is the .abs band-positioned variant');
    assert(m.title === 'Delete category?', `the embed dialog is the category delete ("${m.title}")`);
    assert(Math.abs(m.left + m.w / 2 - m.vw / 2) <= 2, `embed category delete: horizontally centered (${Math.round(m.left + m.w / 2)} vs doc ${m.vw / 2})`);
    assert(Math.abs(m.top - expTop) <= 2, `embed category delete: dead-center of the VISIBLE band (top ${Math.round(m.top)} vs law ${Math.round(expTop)}) — the middle the owner asked for`);
    assert(m.top >= m.band.top + 6 && m.top + m.h <= m.band.top + m.band.height + 6, 'the dialog sits INSIDE the parent\'s visible band');
    await chip.locator('.dlg .btn:not(.danger)').click();
    await chip.waitForTimeout(80);
    assert(await chip.locator('.dlg').count() === 0, 'Cancel closes the embed dialog');

    // B2. badge ✕ delete → same centered band law along the real path
    await chip.locator('#catalog .brow .sq-del').first().click();
    await chip.waitForSelector('.dlg');
    await wait(120);
    m = await measure(chip);
    const expTop2 = expectedCenterTop(m.band, m.h, m.bodyBottom);
    assert(m.title === 'Delete badge?', `the embed dialog is the badge delete ("${m.title}")`);
    assert(Math.abs(m.left + m.w / 2 - m.vw / 2) <= 2 && Math.abs(m.top - expTop2) <= 2,
      `embed badge delete: dead-center of the visible band (top ${Math.round(m.top)} vs law ${Math.round(expTop2)})`);
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(80);
    assert(await chip.locator('.dlg').count() === 0, 'Escape closes the embed badge delete');

    // B3. "Reset badges" stays centered (the Task-521 presentation, unchanged)
    await chip.click('#btn-reset-pack');
    await chip.waitForSelector('.dlg');
    await wait(120);
    m = await measure(chip);
    assert(m.title === 'Reset badges?', `the embed dialog is the scoped reset ("${m.title}")`);
    const expTop3 = expectedCenterTop(m.band, m.h, m.bodyBottom);
    assert(Math.abs(m.left + m.w / 2 - m.vw / 2) <= 2 && Math.abs(m.top - expTop3) <= 2,
      'embed Reset badges: still dead-center of the visible band (Task 521 law intact)');
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(60);
    await page.evaluate(() => { try { localStorage.removeItem('chip:v1'); } catch (e) {} });
  }
  const errsB = errors.filter((e) => e.startsWith('B '));
  assert(errsB.length === 0, 'zero console/page errors in the embed battery' + (errsB.length ? ' — ' + errsB.join(' | ') : ''));
  await ctx.close();
}

const errsGlobal = errors.filter((e) => !e.startsWith('A ') && !e.startsWith('B '));
assert(errsGlobal.length === 0, 'zero console/page errors in the standalone battery' + (errsGlobal.length ? ' — ' + errsGlobal.join(' | ') : ''));

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-554 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
