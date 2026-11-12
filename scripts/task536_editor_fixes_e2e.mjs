// Task 536 — real-browser E2E (default :7788; pass a base URL to aim at production).
// The owner's three defect reports, each verified against its root cause:
//   ① "on and off logo is not showing in the badge editor" — the Show-logo-image switch
//     now renders for BORROWED badges too (Task 535 skipped them, so the owner's borrowed
//     pack had no switch at all); off hides the borrowed image, on brings it back, and the
//     state rides the export JSON + a close/reopen.
//   ② "when typing url or name of the badge in badge editor its start to glitch and it
//     doesnot show the editor pop up box" — root cause: the mono fields (Image URL /
//     pattern / hex) rendered 12px, below iOS Safari's 16px focus threshold → auto-zoom
//     cropped the absolutely-positioned box to a stray slice. Law A pins the phone 16px
//     no-zoom sizes (desktop keeps the exact site bytes); law E types into Name and Image
//     URL in the REAL embed and requires the box to stay inside the parent's visible band
//     at every keystroke; law F proves the new visual-viewport placement clamp through the
//     real resize-event path.
//   ③ "editor for new badges background color is not working properly" — a NEW badge
//     follows its category, a 'bordered' category paints no background, so an opaque
//     Background pick changed nothing visible. Law D: on a bordered category the pick now
//     flips the badge to 'filled and bordered' and the fill SHOWS (preview + export).
// Run: node scripts/task536_editor_fixes_e2e.mjs [BASE]
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
setTimeout(() => { console.log('\nWATCHDOG 300s — aborting (a phase hung)'); process.exit(1); }, 300000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();

// ── A+B. the iOS no-zoom-on-focus law: every focusable box input ≥16px on a phone,
//        the desktop bytes untouched (site-exact 14px / mono 12px). ──
{
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('#catalog .brow .sq[title="Edit"]', { timeout: 30000 });
  await page.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page.waitForSelector('.xed');
  const fs = await page.evaluate(() => ({
    name: getComputedStyle(document.querySelector('.xed [aria-label="Name"]')).fontSize,
    img: getComputedStyle(document.querySelector('.xed [aria-label="Image URL"]')).fontSize,
    pat: getComputedStyle(document.querySelector('.xed [aria-label="Match pattern (regex)"]')).fontSize,
    hex: getComputedStyle(document.querySelector('[data-xed-color="fill"] .xed-hex')).fontSize,
  }));
  t('A1 phone: Name input renders 16px (no iOS auto-zoom)', fs.name === '16px', fs.name);
  t('A2 phone: Image URL (mono) renders 16px', fs.img === '16px', fs.img);
  t('A3 phone: Match pattern (mono) renders 16px', fs.pat === '16px', fs.pat);
  t('A4 phone: Background hex (mono) renders 16px', fs.hex === '16px', fs.hex);
  await page.keyboard.press('Escape');
  const errsA = [];
  page.on('pageerror', (e) => errsA.push(e.message));
  await ctx.close();

  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page2 = await ctx2.newPage();
  await page2.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page2.click('.sub.tabs button[data-tab="badges"]');
  await page2.waitForSelector('#catalog .brow .sq[title="Edit"]', { timeout: 30000 });
  await page2.locator('#catalog .brow .sq[title="Edit"]').first().click();
  await page2.waitForSelector('.xed');
  const fs2 = await page2.evaluate(() => ({
    name: getComputedStyle(document.querySelector('.xed [aria-label="Name"]')).fontSize,
    img: getComputedStyle(document.querySelector('.xed [aria-label="Image URL"]')).fontSize,
    hex: getComputedStyle(document.querySelector('[data-xed-color="fill"] .xed-hex')).fontSize,
  }));
  t('B1 desktop: Name stays the site-exact 14px', fs2.name === '14px', fs2.name);
  t('B2 desktop: Image URL (mono) stays the site-exact 12px', fs2.img === '12px', fs2.img);
  t('B3 desktop: hex (mono) stays the site-exact 12px', fs2.hex === '12px', fs2.hex);
  await page2.keyboard.press('Escape');
  await ctx2.close();
}

// ── C. the no/off logo switch on a BORROWED badge (the owner's exact complaint). ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: 'A Quiet Place 4K 1080p REMUX\nThe Bear S02 1080p WEB-DL\nDune 4K HDR REMUX\nArcane S01 2160p WEBRip\nReserved Title Five\nReserved Title Six\nReserved Title Seven',
      groups: [{ id: 'g-bor', name: 'Borrowed', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'filled', open: true }],
      badges: [{ id: 'bb-remux', g: 'g-bor', n: 'REMUX', p: '(?i)\\bremux\\b', on: true, base: true,
        img: 'https://example.com/remux-logo.png', fill: 'none', border: 'none', text: 'none',
        style: 'filled and bordered', borrowed: true }],
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('#catalog .grp', { timeout: 30000 });
  const rowHasImg = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === 'REMUX' || x.querySelector('.badge-img'));
    return r ? !!r.querySelector('.badge-img') : null;
  });
  t('C1 the borrowed badge renders its borrowed image in the catalog row', rowHasImg === true, rowHasImg);
  const row = page.locator('.brow', { has: page.locator('.badge-img[src*="remux-logo"]') }).first();
  await row.locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  const sw = await page.evaluate(() => {
    const chk = document.querySelector('.xed [aria-label="Show logo image"]');
    return { present: !!chk, checked: chk ? chk.checked : null, beforeImg: !!document.querySelector('[data-xed-label] , .xed-preview img') };
  });
  t('C2 the editor SHOWS the Show-logo-image switch on a borrowed badge (the fix)', sw.present === true, sw.present);
  t('C3 the switch starts ON (the borrowed logo shows)', sw.checked === true, sw.checked);
  t('C4 the live preview carries the borrowed image', await page.locator('.xed-preview img').count() === 1);
  await page.locator('.xed [aria-label="Show logo image"]').uncheck();
  await sleep(250);
  t('C5 OFF: the preview falls back to a text badge (no image)', await page.locator('.xed-preview img').count() === 0);
  const exp1 = await page.evaluate(() => document.querySelector('#out').value);
  t('C6 OFF: the export JSON carries no imageURL for the badge', exp1.includes('remux-logo.png') === false, exp1.includes('remux-logo.png'));
  await page.locator('.xed [aria-label="Show logo image"]').check();
  await sleep(250);
  t('C7 ON: the borrowed image returns in the preview', await page.locator('.xed-preview img').count() === 1);
  const exp2 = await page.evaluate(() => document.querySelector('#out').value);
  t('C8 ON: the export JSON carries the imageURL again', exp2.includes('remux-logo.png') === true);
  await page.keyboard.press('Escape');
  await sleep(200);
  await row.locator('.sq[title="Edit"]').click();
  await page.waitForSelector('.xed');
  const sw2 = await page.evaluate(() => document.querySelector('.xed [aria-label="Show logo image"]').checked);
  t('C9 close/reopen restores the switch (ON)', sw2 === true, sw2);
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ── D. the NEW-badge Background flip on a bordered category (the owner's complaint ③). ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('chip:v1', JSON.stringify({
      v: 1, mode: 'text', theme: 'ash', preset: 'ash', tab: 'badges',
      titles: 'A Quiet Place 4K 1080p REMUX\nThe Bear S02 1080p WEB-DL\nDune 4K HDR REMUX\nArcane S01 2160p WEBRip\nReserved Title Five\nReserved Title Six\nReserved Title Seven',
      groups: [{ id: 'g-bord', name: 'Bordered', fill: '#101418', border: '#2a2f36', text: '#e8e8ec', style: 'bordered', open: true }],
      badges: [],
    }));
  });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.sub.tabs button[data-tab="badges"]', { timeout: 30000 });
  await page.click('.sub.tabs button[data-tab="badges"]');
  await page.waitForSelector('.grp[data-gid="g-bord"] .add-badge', { timeout: 30000 });
  await page.click('.grp[data-gid="g-bord"] .btn.add-badge:has-text("+ ADD")'); // Task 538: pick + ADD, not the new COPY CATEGORY
  await page.waitForSelector('.xed');
  const before = await page.evaluate(() => {
    const chip = document.querySelector('.xed-preview .xbadge');
    const s = getComputedStyle(chip);
    return { bg: s.backgroundColor, style: document.querySelector('[data-xed-style]').value };
  });
  t('D1 the NEW badge follows the bordered category (no background painted)', before.bg === 'rgba(0, 0, 0, 0)', before.bg);
  await page.evaluate(() => {
    const inp = document.querySelector('[data-xed-color="fill"] input[type=color]');
    inp.value = '#00a8e1';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(250);
  const after = await page.evaluate(() => {
    const chip = document.querySelector('.xed-preview .xbadge');
    const s = getComputedStyle(chip);
    return { bg: s.backgroundColor, style: document.querySelector('[data-xed-style]').value };
  });
  t('D2 the opaque Background pick now SHOWS (rgb(0,168,225))', after.bg === 'rgb(0, 168, 225)', after.bg);
  t('D3 the style flipped to filled and bordered so the fill can show', after.style === 'filled and bordered', after.style);
  const exp = await page.evaluate(() => document.querySelector('#out').value);
  t('D4 the export carries the fill (tagColor #00A8E1 + the flipped style)', exp.includes('#00A8E1') && exp.includes('filled and bordered'));
  await page.click('[data-xed-color="fill"] .xed-dot.checker');
  await sleep(250);
  const cleared = await page.evaluate(() => ({
    bg: getComputedStyle(document.querySelector('.xed-preview .xbadge')).backgroundColor,
    style: document.querySelector('[data-xed-style]').value,
  }));
  t('D5 the transparent pick flips back to bordered (the site law intact)', cleared.style === 'bordered' && cleared.bg === 'rgba(0, 0, 0, 0)', JSON.stringify(cleared));
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ── E+F. the REAL embed: typing into Name / Image URL must never push the box out of the
//        parent's visible band, and the visual-viewport clamp must hold through the real
//        resize-event path. ──
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  try { const b = page.locator('button:has-text("I CONSENT")'); if (await b.count() && await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(1200); } } catch { /* consented */ }
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Stream Badge'))?.click(); });
  await page.waitForTimeout(1600);
  const chip = page.frames().find((f) => f.url().includes('/chip/'));
  t('E0 the Stream Badge embed iframe is present', !!chip);
  if (chip) {
    await chip.click('.sub.tabs button[data-tab="badges"]');
    await chip.waitForTimeout(300);
    await chip.locator('#catalog .brow .sq[title="Edit"]').first().click();
    await chip.waitForSelector('.xed');
    await sleep(400);
    // F first (clean placement numbers), then the typing storm.
    const band = await chip.evaluate(() => {
      const fe = window.frameElement.getBoundingClientRect();
      return { top: -fe.top, bottom: -fe.top + window.parent.innerHeight };
    });
    // F1 — stub the PARENT's visual viewport to 400px (the iOS keyboard proxy) and fire
    //      the real resize event on the PARENT's visualViewport: the box must re-place
    //      INSIDE the parent's shrunk visible region, mapped into chip coordinates.
    const f1 = await page.evaluate(async () => {
      const fr = document.querySelector('.badges-embed-box iframe');
      const doc = fr.contentDocument;
      Object.defineProperty(window.visualViewport, 'height', { value: 400, configurable: true });
      Object.defineProperty(window.visualViewport, 'offsetTop', { value: 0, configurable: true });
      window.visualViewport.dispatchEvent(new Event('resize')); // the PARENT's visual viewport — the keyboard proxy
      await new Promise((r) => setTimeout(r, 120));
      const r = doc.querySelector('.xed').getBoundingClientRect();
      const fe = fr.getBoundingClientRect();
      const vbTop = -fe.top, vbBottom = -fe.top + 400; // the parent's stubbed visual band, in chip-doc coordinates
      delete window.visualViewport.height; delete window.visualViewport.offsetTop;
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), vbTop: Math.round(vbTop), vbBottom: Math.round(vbBottom) };
    });
    t('F1 keyboard proxy: the box re-places INSIDE the shrunken visual viewport',
      f1.top >= f1.vbTop - 2 && f1.bottom <= f1.vbBottom + 2, JSON.stringify(f1));
    // F2 — restore the real viewport: the box returns to the full band.
    const f2 = await page.evaluate(async () => {
      const fr = document.querySelector('.badges-embed-box iframe');
      const w = fr.contentWindow, doc = fr.contentDocument;
      delete w.visualViewport.height; delete w.visualViewport.offsetTop; // un-stub
      w.visualViewport.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 120));
      const r = doc.querySelector('.xed').getBoundingClientRect();
      const fe = w.frameElement.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), bandTop: Math.round(-fe.top), bandBottom: Math.round(-fe.top + w.parent.innerHeight) };
    });
    t('F2 restore: the box is back inside the full visible band',
      f2.top >= f2.bandTop - 2 && f2.bottom <= f2.bandBottom + 2, JSON.stringify(f2));
    // F3 — the iframe's own visual viewport stub (the iOS input-zoom proxy on the inner doc):
    //      shrink the CHIP's visual viewport to 400px — the box must fit inside it.
    const f3 = await chip.evaluate(async () => {
      Object.defineProperty(window.visualViewport, 'height', { value: 400, configurable: true });
      Object.defineProperty(window.visualViewport, 'offsetTop', { value: 0, configurable: true });
      window.visualViewport.dispatchEvent(new Event('resize'));
      await new Promise((r) => setTimeout(r, 120));
      const r = document.querySelector('.xed').getBoundingClientRect();
      const out = { top: Math.round(r.top), bottom: Math.round(r.bottom) };
      delete window.visualViewport.height; delete window.visualViewport.offsetTop;
      window.visualViewport.dispatchEvent(new Event('resize'));
      return out;
    });
    t('F3 inner-doc zoom proxy: the box honours the iframe visual viewport too',
      f3.top >= -2 && f3.bottom <= 402, JSON.stringify(f3));
    // E — the typing storm: every keystroke must leave the box inside the visible band.
    const name = chip.locator('.xed [aria-label="Name"]');
    await name.click();
    let allIn = true, worst = null;
    for (const ch of 'PHOENIX4K') {
      await name.pressSequentially(ch, { delay: 30 });
      await sleep(90);
      const s = await chip.evaluate(() => {
        const r = document.querySelector('.xed').getBoundingClientRect();
        const fe = window.frameElement.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight };
      });
      if (s.top < s.bandTop - 2 || s.bottom > s.bandBottom + 2) { allIn = false; worst = s; break; }
    }
    t('E1 typing the NAME: the box stays inside the visible band at every keystroke', allIn, JSON.stringify(worst));
    const url = chip.locator('.xed [aria-label="Image URL"]');
    await url.click();
    allIn = true; worst = null;
    for (const ch of 'https://example.com/x.png') {
      await url.pressSequentially(ch, { delay: 15 });
      await sleep(60);
      const s = await chip.evaluate(() => {
        const r = document.querySelector('.xed').getBoundingClientRect();
        const fe = window.frameElement.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight };
      });
      if (s.top < s.bandTop - 2 || s.bottom > s.bandBottom + 2) { allIn = false; worst = s; break; }
    }
    t('E2 typing the IMAGE URL: the box stays inside the visible band at every keystroke', allIn, JSON.stringify(worst));
    // stillness — 6 samples with no interaction (the Task-533 law keeps holding)
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push(await chip.evaluate(() => { const r = document.querySelector('.xed').getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.left * 10) / 10].join(','); }));
      await sleep(100);
    }
    t('E3 the box is EXACTLY still when nothing happens (6 samples identical)', new Set(samples).size === 1, samples.join(' '));
    await page.keyboard.press('Escape');
    await chip.waitForTimeout(200);
    t('E4 Escape closes', await chip.locator('.xed').count() === 0);
    const restored = await page.evaluate(() => ({ de: document.documentElement.style.overflow, b: document.body.style.overflow }));
    t('E5 the parent lock restores on close', restored.de !== 'hidden' && restored.b !== 'hidden', JSON.stringify(restored));
  }
  const errsE = errs.filter((e) => !e.includes('Failed to load resource')); // image 404s from test URLs are expected
  t('E6 zero console/page errors in the embed session', errsE.length === 0, errsE.slice(0, 3).join(' | '));
  await ctx.close();
}

console.log(`\n${pass} ok / ${fail} FAIL`);
if (fail) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
await browser.close();
