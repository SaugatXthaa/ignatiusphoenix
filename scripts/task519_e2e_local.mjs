// Task 519 — real-browser E2E on a running server (default :7788).
// Covers the owner batch "tune, polish, optimize our stream badge section all settings and
// option": (1) the live-update pass is COALESCED — a 60-event color burst converges to the
// right preview + export JSON with no synchronous render storm, and the flush-before-read
// law (Publish/Copy/Download) never serves stale JSON; (2) the badges search box is
// keystroke-coalesced and still filters exactly; (3) the coverage summary stays OPEN across
// re-renders (typing no longer collapses it); (4) the confirm dialog returns focus to its
// opener on close and traps Tab cycling inside; (5) the LAST catalogue can no longer be
// deleted — an honest toast, the pack keeps one category, and the import path is safe;
// (6) pack import still works after the dead-loop removal; (7) zero console/page errors.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));
const frame2 = (p) => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

const browser = await chromium.launch();
const errors = [];

// ---------- A. Badges page, mobile 390x844 — the tune/polish battery ----------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('A pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('A console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });

  // A1. search coalescing: type a filter, the catalog converges to the matching rows only
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(120);
  const allRows = await page.$$eval('#catalog .brow', (r) => r.length);
  await page.fill('#search', 'atmos');
  await frame2(page);
  await page.waitForTimeout(80);
  const filtered = await page.$$eval('#catalog .brow', (r) => r.length);
  const matchTexts = await page.$$eval('#catalog .brow .pv', (r) => r.map((n) => n.textContent.toLowerCase()));
  assert(allRows > 0 && filtered > 0 && filtered < allRows, `search filters the catalog (${allRows} rows → ${filtered} for "atmos")`);
  assert(matchTexts.every((t) => t.includes('atmos')), 'every filtered row actually matches the query');
  await page.fill('#search', '');
  await frame2(page);
  await page.waitForTimeout(80);
  const restored = await page.$$eval('#catalog .brow', (r) => r.length);
  assert(restored === allRows, 'clearing the search restores every row');

  // A2. layout: no horizontal overflow on the search row or the body at 390px
  const oflow = await page.evaluate(() => {
    const row = document.querySelector('#badges .row.nowrap');
    return { row: row.scrollWidth > row.clientWidth, body: document.body.scrollWidth > document.body.clientWidth };
  });
  assert(!oflow.row && !oflow.body, 'no horizontal overflow (search row + body) at 390px');

  // A3. color-drag COALESCING: 60 rapid input events in ONE synchronous burst — the burst
  // itself must not render 60 times (timing bound), and the final frame converges: the
  // preview badges AND the export JSON carry the color.
  await page.click('.sub.tabs button[data-tab="style"]');
  await page.waitForTimeout(120);
  const burst = await page.evaluate(() => {
    const inp = document.querySelector('#global .col input[type=color]');
    inp.value = '#ff0000';
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) inp.dispatchEvent(new Event('input', { bubbles: true }));
    const ms = performance.now() - t0;
    return { ms, jsonDuringBurst: document.getElementById('out').value.includes('"#FF0000"') };
  });
  assert(burst.ms < 150, `the 60-event burst completes without a synchronous render storm (${burst.ms.toFixed(1)} ms — the old per-event pass re-rendered 60×)`);
  assert(!burst.jsonDuringBurst, 'the export JSON is NOT synchronously rebuilt mid-burst (coalesced to the frame)');
  await frame2(page);
  const converged = await page.evaluate(() => ({
    json: document.getElementById('out').value.includes('"#FF0000"'),
    badgeBg: getComputedStyle(document.querySelector('#cards .badge')).backgroundColor,
  }));
  assert(converged.json, 'after the frame the export JSON carries the dragged color (#FF0000)');
  assert(converged.badgeBg === 'rgb(255, 0, 0)', 'the preview badges converge to the dragged color — got ' + converged.badgeBg);

  // A4. flush-before-read: a color change followed IMMEDIATELY by Copy JSON must never
  // copy the stale pack (the coalesced pass is flushed first).
  await page.evaluate(() => {
    const inp = document.querySelector('#global .col input[type=color]');
    inp.value = '#00aa33';
    inp.dispatchEvent(new Event('input', { bubbles: true })); // schedules the rAF pass, does NOT render yet
  });
  assert(await page.evaluate(() => !document.getElementById('out').value.includes('"#00AA33"')), 'right after the input event the rendered JSON is still the old one (coalesced)');
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await page.click('.sub.tabs button[data-tab="export"]');
  await page.click('#btn-copy');
  await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert(clip.includes('"#00AA33"'), 'Copy JSON flushes the pending pass first — the clipboard carries the newest color');

  // A5. coverage summary stays OPEN across re-renders
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForTimeout(120);
  await page.evaluate(() => document.querySelector('#coverage summary').click());
  await page.waitForTimeout(80);
  const openBefore = await page.$eval('#coverage details', (d) => d.open);
  await page.fill('#titles', (await page.$eval('#titles', (t) => t.value)) + '\nInterstellar 2160p HDR');
  await page.waitForTimeout(120);
  const openAfter = await page.$eval('#coverage details', (d) => d.open);
  assert(openBefore && openAfter, 'the coverage details stays open while the titles are edited (was ' + openBefore + ', now ' + openAfter + ')');

  // A6. dialog focus law: focus returns to the opener on Escape; Tab cycles INSIDE the dialog
  const opener = await page.$('#catalog .brow .sq-del');
  await opener.click();
  await page.waitForTimeout(120);
  assert(await page.evaluate(() => document.activeElement.classList.contains('danger')), 'the dialog opens with focus on the destructive action');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  assert(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('sq-del')), 'Escape closes the dialog and returns focus to the ✕ that opened it (Task 519 focus law)');
  await opener.click();
  await page.waitForTimeout(120);
  await page.evaluate(() => document.querySelector('.dlg .dlg-actions .btn:last-child').focus()); // Cancel = last
  await page.keyboard.press('Tab');
  await page.waitForTimeout(60);
  const wrapped = await page.evaluate(() => document.activeElement.closest('.dlg') && document.activeElement.classList.contains('sq'));
  assert(wrapped, 'Tab from the last dialog button wraps INSIDE the dialog (focus trap)');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  assert(await page.evaluate(() => !document.querySelector('.dlg')), 'Escape still closes the dialog');

  // A7. the LAST catalogue can no longer be deleted (the import path reads S.groups[0])
  const g0 = await page.$$eval('#catalog .grp', (g) => g.length);
  assert(g0 > 1, `the factory pack carries ${g0} catalogues`);
  for (let i = 0; i < g0 - 1; i++) {
    // the Delete button sits BEHIND the sliding card — a real tap arrives through the
    // swipe gesture; dispatchEvent drives the same handler programmatically
    await page.dispatchEvent('#catalog .grp-del .btn.danger', 'click');
    await page.waitForTimeout(100);
    await page.click('.dlg .btn.danger');
    await page.waitForTimeout(140);
  }
  const g1 = await page.$$eval('#catalog .grp', (g) => g.length);
  assert(g1 === 1, `deleting catalogues stops at the last one (${g0} → ${g1})`);
  await page.dispatchEvent('#catalog .grp-del .btn.danger', 'click');
  await page.waitForTimeout(100);
  await page.click('.dlg .btn.danger');
  await page.waitForTimeout(140);
  const toast = await page.textContent('#toast');
  const g2 = await page.$$eval('#catalog .grp', (g) => g.length);
  assert(g2 === 1 && toast.includes('Keep at least one catalogue'), 'the last catalogue is REFUSED with the honest toast — pack keeps one category');
  // the guarded editor stays fully usable: import (reads S.groups[0]) works on this 1-group pack
  await page.click('.sub.tabs button[data-tab="start"]');
  await page.waitForTimeout(100);
  await page.click('#btn-import-toggle');
  await page.fill('#import-text', '{"groups":[{"id":"gtest","name":"Test"}],"filters":[{"id":"t1","name":"TEST1","pattern":"(?i)\\\\btest\\\\b","groupId":"gtest","isEnabled":true,"tagColor":"#ff6600","tagStyle":"filled","textColor":"#ffffff","type":"filter"}]}');
  await page.click('#btn-import-paste');
  await page.waitForTimeout(160);
  const imported = await page.evaluate(() => document.body.textContent.includes('TEST1'));
  assert(imported, 'import works on the guarded pack (the old zero-group crash path is closed)');

  const errsA = errors.slice();
  assert(errsA.length === 0, 'zero console/page errors on the Badges page' + (errsA.length ? ' — ' + errsA.join(' | ') : ''));
  await ctx.close();
}

// ---------- B. fresh factory pack at desktop — the preset/style surfaces stay healthy ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('B pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('B console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'networkidle' });
  // every preset card renders and the active one is marked (the SVG-uri cache path)
  const cards = await page.$$eval('#presets .preset', (c) => c.length);
  const on = await page.$$eval('#presets .preset.on', (c) => c.length);
  assert(cards >= 5 && on === 1, `palette cards render with exactly one active (${cards} cards, ${on} on)`);
  await page.click('.sub.tabs button[data-tab="style"]');
  await page.waitForTimeout(120);
  // style tab health: fill-style segment still switches and re-renders (palette preset is active → segment visible)
  await page.click('#fillstyle button:nth-child(3)'); // "Bordered"
  await page.waitForTimeout(120);
  const fsOn = await page.$eval('#fillstyle button:nth-child(3)', (b) => b.classList.contains('on'));
  assert(fsOn, 'the fill-style segment still switches (afterToggle-era sync render kept)');
  const designs = await page.$$eval('#designs img', (i) => i.length);
  const artOk = await page.$$eval('#designs img', (i) => i.every((n) => n.src.startsWith('data:image/svg') || n.src.includes('/badges/')));
  assert(designs >= 12 && artOk, `the designs grid renders with real artwork sources (${designs} minis)`);
  // the design lab (custom artwork) — svgUri cache path
  await page.click('#designs .preset.mine');
  await page.waitForTimeout(200);
  const lab = await page.$eval('#labprev img', (n) => n.src.startsWith('data:image/svg+xml'));
  assert(lab, 'the custom-design lab renders its preview via the URI cache');
  const errsB = errors.filter((e) => e.startsWith('B '));
  assert(errsB.length === 0, 'zero console/page errors on the Style tab' + (errsB.length ? ' — ' + errsB.join(' | ') : ''));
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-519 E2E ALL GREEN');
process.exit(fails ? 1 : 0);
