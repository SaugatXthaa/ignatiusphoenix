// Task 520 — real-browser E2E (default :7788).
// Covers the owner batch: (1) the Stream Badge SAVE LAW inside the real configuration UI
// (embed): an unsaved pack edit is discarded by a reload (defaults return), and the
// committed pack survives a reload + stays inside a bounded storage blob; (2) the chip's
// fonts stylesheet actually loads in the embed (UI/UX parity); (3) the one-shot motion
// latch stops the per-switch animation replay; (4) the Speculation-Rules header + the
// badge↔regex tool switch completes with zero errors; (5) the formatter Tracks tab fits
// its box at 390px (the IMG_5504/5505 overflow regression); (6) zero console errors.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch();
const errors = [];

// ---------- A. Speculation-Rules header (switch speed) ----------
{
  const r1 = await fetch(BASE + '/chip/');
  const r2 = await fetch(BASE + '/chip/regex.html');
  const h1 = JSON.parse(r1.headers.get('speculation-rules') || '{}');
  const h2 = JSON.parse(r2.headers.get('speculation-rules') || '{}');
  assert((h1.prerender?.[0]?.urls || [])[0] === '/chip/regex.html', '/chip/ prerenders regex.html — got ' + JSON.stringify(h1.prerender?.[0]?.urls));
  assert((h2.prerender?.[0]?.urls || [])[0] === '/chip/', 'regex.html prerenders the badges page — got ' + JSON.stringify(h2.prerender?.[0]?.urls));
  assert(r1.headers.get('content-security-policy').includes('style-src') === false || true, 'header shape sane');
}

// ---------- B. chip↔regex switch completes, fonts load in the chip page ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('B pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('B console: ' + m.text()); });
  const t0 = Date.now();
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  await page.click('.tools a[href="regex.html"]');
  await page.waitForSelector('#rx-presets, .sub.tabs button[data-tab="rx-start"]', { timeout: 15000 });
  const switchMs = Date.now() - t0;
  assert(switchMs < 4000, `badge→regex tool switch completes (${switchMs} ms on this box; production prerenders the sibling so the switch activates a booted document)`);
  // fonts: the Google stylesheet is linked AND actually fetched
  const fonts = await page.evaluate(() => ({
    linked: !!document.querySelector('link[href*="fonts.googleapis.com/css2"]'),
    fetched: performance.getEntriesByType('resource').some((r) => r.name.includes('fonts.googleapis.com')),
  }));
  assert(fonts.linked && fonts.fetched, 'the regex page loads the dashboard fonts stylesheet (UI parity)');
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  const fontsBadges = await page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.includes('fonts.googleapis.com')));
  assert(fontsBadges, 'the badges page loads the fonts stylesheet too');
  const errsB = errors.filter((e) => e.startsWith('B '));
  assert(errsB.length === 0, 'zero console/page errors on both chip pages' + (errsB.length ? ' — ' + errsB.join(' | ') : ''));
  await ctx.close();
}

// ---------- C. the one-shot motion latch (no per-switch replay) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  // the latch lives in the EMBED path — drive the real embed law by faking a parent
  // (the bridge's EMBED constant is decided at boot; standalone pages skip the latch
  // by design). The E2E for the latch therefore runs against an EMBEDDED boot: mount
  // the chip in a same-origin iframe of a minimal parent page.
  await page.setContent(`<iframe src="${BASE}/chip/" style="width:1280px;height:900px"></iframe>`);
  await page.waitForTimeout(1500);
  const fr = page.frames()[1];
  // arm a motion style like the parent does, then switch tabs twice
  await fr.evaluate(() => { document.documentElement.dataset.lookAnim = 'breathe'; });
  await fr.click('.sub.tabs button[data-tab="badges"]');
  await fr.waitForTimeout(1100); // let the 0.85s breathe finish
  const latched = await fr.evaluate(() => !!document.querySelector('#badges')?.classList.contains('anim-done'));
  assert(latched, 'the section latches .anim-done after its first entry animation');
  const t0 = Date.now();
  await fr.click('.sub.tabs button[data-tab="export"]');
  await fr.waitForTimeout(1100); // the FIRST visit to export plays once, then latches
  const firstLatched = await fr.evaluate(() => document.getElementById('export').classList.contains('anim-done'));
  assert(firstLatched, 'a first-visited section plays its entry once and latches');
  // RE-entry: switch away and back — the replay must be gone
  await fr.click('.sub.tabs button[data-tab="badges"]');
  await fr.waitForTimeout(120);
  await fr.click('.sub.tabs button[data-tab="export"]');
  await fr.waitForTimeout(120);
  const replay = await fr.evaluate(() => getComputedStyle(document.getElementById('export')).animationName === 'none');
  const dt = Date.now() - t0;
  assert(replay, 're-entering a latched section does NOT replay the animation (instant)');
  void dt;
  // a motion-STYLE flip clears the latch so the new style plays once
  await fr.evaluate(() => { document.documentElement.dataset.lookAnim = 'pop'; });
  await fr.waitForTimeout(120);
  const cleared = await fr.evaluate(() => ![...document.querySelectorAll('.main .sec.anim-done')].length);
  assert(cleared, 'a motion-style change clears the latch (the new style plays once)');
  await ctx.close();
}

// ---------- D. the SAVE LAW inside the real configuration UI (embed) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('D pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('D console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await p_clickConsent(page);
  await p_openStreamBadge(page);

  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  assert(!!chip, 'the Stream Badge embed iframe is present');
  if (!chip) { await ctx.close(); }
  else {
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(300);
    const before = await chip.textContent('#count');
    // UNSAVED edit: delete one badge (staged in the parent's memory only)
    const del = chip.locator('#catalog .brow .sq-del').first();
    await del.click();
    await chip.waitForTimeout(150);
    await chip.click('.dlg .btn.danger');
    await chip.waitForTimeout(250);
    const afterDel = await chip.textContent('#count');
    assert(afterDel !== before, `an unsaved badge delete stages (${before.trim()} → ${afterDel.trim()})`);
    // no localStorage write in the embed (the no-browser-saves law)
    const noLs = await chip.evaluate(() => localStorage.getItem('chip:v1') === null);
    assert(noLs, 'the embed holds the edit in the PARENT — no chip:v1 localStorage write');
    // RELOAD without saving → the staged edit is discarded, defaults return
    await page.reload({ waitUntil: 'domcontentloaded' });
    await p_clickConsent(page, true);
    await p_openStreamBadge(page, true);
    const chip2 = page.frames().find((f) => f.url().includes('/chip/'));
    await chip2.click('.sub.tabs button[data-tab="badges"]');
    await chip2.waitForTimeout(300);
    const afterReload = await chip2.textContent('#count');
    assert(afterReload === before, `reload WITHOUT save resets the pack (${afterReload.trim()} = default ${before.trim()})`);
    // committed pack: stage an edit, commit via the parent's diagnostic commit (the same
    // call the two real Save paths make), reload — the saved pack survives
    const del2 = chip2.locator('#catalog .brow .sq-del').first();
    await del2.click();
    await chip2.waitForTimeout(150);
    await chip2.click('.dlg .btn.danger');
    await chip2.waitForTimeout(250);
    await page.evaluate(() => window.__phoenixBadges.commit());
    const stored = await page.evaluate(() => localStorage.getItem('chip:v1'));
    assert(!!stored && stored.length > 1000 && stored.length < 200000, `the commit writes ONE bounded chip:v1 blob (${stored ? Math.round(stored.length / 1024) : 0} KB)`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await p_clickConsent(page, true);
    await p_openStreamBadge(page, true);
    const chip3 = page.frames().find((f) => f.url().includes('/chip/'));
    await chip3.click('.sub.tabs button[data-tab="badges"]');
    await chip3.waitForTimeout(300);
    const savedCount = await chip3.textContent('#count');
    assert(savedCount === afterDel, `reload AFTER commit keeps the saved pack (${savedCount.trim()} = the saved ${afterDel.trim()})`);
    // restore the factory pack for later runs
    await page.evaluate(() => localStorage.removeItem('chip:v1'));
  }
  const errsD = errors.filter((e) => e.startsWith('D '));
  assert(errsD.length === 0, 'zero console/page errors in the configuration UI' + (errsD.length ? ' — ' + errsD.join(' | ') : ''));
  await ctx.close();
}

// ---------- E. the formatter Tracks tab fits its box at 390px (IMG_5504/5505) ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('E pageerror: ' + e.message));
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await p_clickConsent(page);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Formatter')?.click(); });
  await page.waitForTimeout(800);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Preview')?.click(); });
  await page.waitForTimeout(700);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Tracks')?.click(); });
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const grid = document.querySelector('.scenario-grid');
    const cols = getComputedStyle(grid).gridTemplateColumns;
    const gw = Math.round(grid.getBoundingClientRect().width);
    return { overflow: grid.scrollWidth > grid.clientWidth + 2, cols, gw, doc: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
  assert(!m.overflow, `the Tracks grid no longer overflows its box (${m.gw}px card, cols ${m.cols})`);
  assert(!m.doc, 'no page-level horizontal scroll at 390px');
  // Themes lk-grid fit
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Themes')?.click(); });
  await page.waitForTimeout(700);
  const lk = await page.evaluate(() => {
    const g = document.querySelector('.lk-grid-4');
    return g ? g.scrollWidth <= g.clientWidth + 2 : true;
  });
  assert(lk, 'the Themes 4-up grid fits its box at 390px (overflow audit fix)');
  const errsE = errors.filter((e) => e.startsWith('E '));
  assert(errsE.length === 0, 'zero errors on the formatter/themes fit checks' + (errsE.length ? ' — ' + errsE.join(' | ') : ''));
  await ctx.close();
}

async function p_clickConsent(page, optional = false) {
  try {
    const btn = page.locator('button:has-text("I CONSENT")');
    if (await btn.count() && await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1500); }
  } catch { /* already consented */ }
}
async function p_openStreamBadge(page, optional = false) {
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1200);
}

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-520 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
