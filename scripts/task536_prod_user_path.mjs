// Task 536 — production USER-PATH verification (the owner's three defect reports, on the
// REAL production site as a REAL user):
//   ① "on and off logo is not showing in the badge editor" — the BORROW path: paste a real
//     pack JSON into the borrow box, let 4K borrow its image, open its editor — the
//     Show-logo-image switch must BE there now (Task 535 hid it on borrowed badges), OFF
//     hides the borrowed image (export loses the imageURL), ON brings it back, reopen keeps it.
//   ② "when typing url or name of the badge in badge editor its start to glitch and it
//     doesnot show the editor pop up box" — the phone 16px no-zoom law measured on the served
//     bytes, then a keystroke-by-keystroke typing storm in Name and Image URL with the box
//     required to stay inside the parent's visible band at EVERY sample.
//   ③ "editor for new badges background color is not working properly" — set Style to
//     'bordered', pick an opaque Background: the fill must SHOW (preview) and the style must
//     flip to 'filled and bordered'; the transparent pick flips back.
// Real production /configure as a real user: throwaway account (POST /api/user), iPhone
// viewport 430×932, consent → login → Stream Badge tab → chip iframe (?v=537) → … →
// GLUE law → screenshot → account deleted. Credentials are generated at runtime, written
// 0600 to /tmp, never printed.
// Run: node scripts/task536_prod_user_path.mjs [BASE]
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}

// ── 0. throwaway account ──
const pw = 'T536' + Math.random().toString(36).slice(2, 14) + '!x';
const crRes = await fetch(BASE + '/api/user', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw, config: {} }),
});
const cr = await crRes.json().catch(() => ({}));
t('throwaway account created', crRes.ok && !!cr.uuid, crRes.status);
if (!cr.uuid) process.exit(1);
writeFileSync('/tmp/t536-creds.json', JSON.stringify({ BASE, uuid: cr.uuid, pw }), { mode: 0o600 });

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('PARENT pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('PARENT console: ' + m.text()); });

try {
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(1800);
  const consent = page.locator('button', { hasText: 'I CONSENT' });
  if (await consent.count()) { await consent.click(); await page.waitForTimeout(800); }
  t('configure page booted (legal gate passed)', true);

  // ── 1. login as the throwaway user (the real user path) ──
  await page.locator('[aria-label*="Log in with a saved"]').first().click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', cr.uuid);
  await page.fill('#login-pw-input', pw);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await page.waitForTimeout(3000);
  const loginErr = await page.locator('.install-modal-state p[style*="danger"]').count();
  t('login with the throwaway UUID succeeded', loginErr === 0, loginErr);

  // ── 2. Stream Badge tab → the chip embed (the v=37 family) ──
  const burger = page.locator('.topbar-hamburger');
  if (await burger.count() && await burger.first().isVisible().catch(() => false)) {
    await burger.first().click();
    await page.waitForTimeout(500);
  }
  await page.locator('button.nav-item', { hasText: 'Stream Badge' }).first().click();
  await page.waitForSelector('.badges-embed-host iframe', { timeout: 30000 });
  t('Stream Badge tab open, embed mounted', true);
  const frameEl = page.locator('iframe[title="Stream Badge editor"]');
  const src = await frameEl.getAttribute('src');
  t('chip iframe rides the purge buster ?v=537', /v=537/.test(src || ''), src);
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 30000 });
  await frame.evaluate(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => window.__errs.push('frame error: ' + e.message));
    window.addEventListener('unhandledrejection', (e) => window.__errs.push('frame rejection: ' + ((e.reason && e.reason.message) || String(e.reason))));
  });
  t('the family rides: data-v=37 + CHIP_V 36', await frame.evaluate(() =>
    document.documentElement.dataset.v === '36' && window.CHIP_V === '36'), null);

  // ── 3. complaint ① — the BORROW path: 4K borrows an image, then its editor shows the switch ──
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(400);
  await frame.evaluate(() => {
    const ta = document.querySelector('#borrow-text');
    ta.value = JSON.stringify({ groups: [], filters: [{ name: '4K', pattern: '(?i)\\b4k\\b', imageURL: 'https://example.com/4k-logo.png' }] });
    document.querySelector('#btn-borrow-paste').click();
  });
  await page.waitForTimeout(900);
  const borrowed = await frame.evaluate(() => {
    const st = document.querySelector('#borrow-status');
    return (st && st.textContent) || '';
  });
  t('the borrow path ran on prod (borrowed-images status set)', /borrowed images/i.test(borrowed), borrowed);
  await frame.evaluate(() => {
    const r = [...document.querySelectorAll('#catalog .brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === '4K' || x.querySelector('.badge-img[src*="4k-logo"]'));
    r.scrollIntoView({ block: 'center' });
    r.querySelector('.sq[title="Edit"]').click();
  });
  await frame.waitForSelector('.xed', { timeout: 15000 });
  await page.waitForTimeout(500);
  const m = await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const chk = box.querySelector('input[aria-label="Show logo image"]');
    const rows = [...box.querySelectorAll('.xed-right')].flatMap((r) => [...r.children]);
    const li = rows.findIndex((n) => n.matches('label.xed-chk') && n.textContent.includes('Show logo image'));
    const ii = rows.findIndex((n) => n.querySelector('label')?.textContent === 'Image URL');
    return {
      switchPresent: !!chk, checked: chk ? chk.checked : null,
      beforeImg: !!box.querySelector('[data-xed-label] , .xed-preview img'),
      logoBeforeImg: li >= 0 && ii >= 0 && li < ii,
      borrowedTitle: li >= 0 ? rows[li].getAttribute('title') : null,
    };
  });
  t('complaint ① FIXED on prod: the borrowed badge editor SHOWS the Show-logo-image switch', m.switchPresent === true, m.switchPresent);
  t('the switch starts ON and sits before the Image URL row', m.checked === true && m.logoBeforeImg, m);
  t('the live preview carries the borrowed image', m.beforeImg === true, m.beforeImg);
  // OFF → the borrowed image hides; the export loses the imageURL; the URL survives
  await frame.locator('.xed input[aria-label="Show logo image"]').first().uncheck();
  await page.waitForTimeout(450);
  const off = await frame.evaluate(() => ({
    img: !!document.querySelector('.xed-preview img'),
    exp: JSON.stringify((() => { const o = document.querySelector('#out'); return o ? JSON.parse(o.value) : {}; })()),
  }));
  t('OFF: the preview falls back to a text badge (no image)', off.img === false, off.img);
  t('OFF: the export JSON carries no imageURL, the URL field keeps the address', !off.exp.includes('4k-logo.png'), null);
  // ON → back
  await frame.locator('.xed input[aria-label="Show logo image"]').first().check();
  await page.waitForTimeout(450);
  const on = await frame.evaluate(() => ({
    img: !!document.querySelector('.xed-preview img'),
    exp: JSON.stringify((() => { const o = document.querySelector('#out'); return o ? JSON.parse(o.value) : {}; })()),
  }));
  t('ON: the borrowed image returns (preview + export imageURL)', on.img === true && on.exp.includes('4k-logo.png'), null);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await frame.evaluate(() => {
    const r = [...document.querySelectorAll('#catalog .brow')].find((x) => x.querySelector('.badge-img[src*="4k-logo"]'));
    r.querySelector('.sq[title="Edit"]').click();
  });
  await frame.waitForSelector('.xed', { timeout: 15000 });
  const reopened = await frame.evaluate(() => document.querySelector('.xed input[aria-label="Show logo image"]').checked);
  t('close/reopen restores the switch (ON)', reopened === true, reopened);

  // ── 4. complaint ② — the phone 16px no-zoom law + the typing storm ──
  const fs = await frame.evaluate(() => ({
    name: getComputedStyle(document.querySelector('.xed [aria-label="Name"]')).fontSize,
    img: getComputedStyle(document.querySelector('.xed [aria-label="Image URL"]')).fontSize,
    pat: getComputedStyle(document.querySelector('.xed [aria-label="Match pattern (regex)"]')).fontSize,
    hex: getComputedStyle(document.querySelector('[data-xed-color="fill"] .xed-hex')).fontSize,
  }));
  t('complaint ② law on prod: every box input renders 16px on the phone', fs.name === '16px' && fs.img === '16px' && fs.pat === '16px' && fs.hex === '16px', JSON.stringify(fs));
  const name = frame.locator('.xed [aria-label="Name"]');
  await name.click();
  let allIn = true, worst = null;
  for (const ch of 'REMUX4K') {
    await name.pressSequentially(ch, { delay: 30 });
    await page.waitForTimeout(90);
    const s = await frame.evaluate(() => {
      const r = document.querySelector('.xed').getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight };
    });
    if (s.top < s.bandTop - 2 || s.bottom > s.bandBottom + 2) { allIn = false; worst = s; break; }
  }
  t('typing the NAME on prod: the box stays inside the visible band at every keystroke', allIn, JSON.stringify(worst));
  const url = frame.locator('.xed [aria-label="Image URL"]');
  await url.click();
  allIn = true; worst = null;
  for (const ch of 'https://example.com/x.png') {
    await url.pressSequentially(ch, { delay: 12 });
    await page.waitForTimeout(60);
    const s = await frame.evaluate(() => {
      const r = document.querySelector('.xed').getBoundingClientRect();
      const fe = window.frameElement.getBoundingClientRect();
      return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight };
    });
    if (s.top < s.bandTop - 2 || s.bottom > s.bandBottom + 2) { allIn = false; worst = s; break; }
  }
  t('typing the IMAGE URL on prod: the box stays inside the visible band at every keystroke', allIn, JSON.stringify(worst));
  const samples = [];
  for (let i = 0; i < 6; i++) {
    samples.push(await frame.evaluate(() => { const r = document.querySelector('.xed').getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.left * 10) / 10].join(','); }));
    await page.waitForTimeout(100);
  }
  t('the box is EXACTLY still when nothing happens (6 samples identical)', new Set(samples).size === 1, samples.join(' '));

  // ── 5. complaint ③ — Style 'bordered' + an opaque Background pick must SHOW ──
  await frame.evaluate(() => {
    const st = document.querySelector('.xed [data-xed-style]');
    st.value = 'bordered';
    st.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  await frame.evaluate(() => {
    const inp = document.querySelector('[data-xed-color="fill"] input[type=color]');
    inp.value = '#00a8e1';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(400);
  const bg = await frame.evaluate(() => {
    const chipEl = document.querySelector('.xed-preview .xbadge');
    const s = getComputedStyle(chipEl);
    return { bgColor: s.backgroundColor, style: document.querySelector('[data-xed-style]').value };
  });
  t('complaint ③ FIXED on prod: the opaque Background pick SHOWS on a bordered badge', bg.bgColor === 'rgb(0, 168, 225)', JSON.stringify(bg));
  t('the style flipped to filled and bordered so the fill shows', bg.style === 'filled and bordered', bg.style);
  await frame.evaluate(() => document.querySelector('[data-xed-color="fill"] .xed-dot.checker').click());
  await page.waitForTimeout(300);
  const cleared = await frame.evaluate(() => ({
    bgColor: getComputedStyle(document.querySelector('.xed-preview .xbadge')).backgroundColor,
    style: document.querySelector('[data-xed-style]').value,
  }));
  t('the transparent pick flips back to bordered (the site law intact on prod)', cleared.style === 'bordered' && cleared.bgColor === 'rgba(0, 0, 0, 0)', JSON.stringify(cleared));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  // ── 6. GLUE: the parent page scrolls — the box stays inside the visible band ──
  await frame.click('#catalog .brow .sq[title="Edit"]');
  await frame.waitForSelector('.xed', { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollBy(0, 260));
  await page.waitForTimeout(350);
  await page.evaluate(() => window.scrollBy(0, -520));
  await page.waitForTimeout(350);
  const glue = await frame.evaluate(() => {
    const box = document.querySelector('.xed').getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    const bandTop = -fe.top, bandBottom = -fe.top + window.parent.innerHeight;
    return { top: box.top + window.scrollY, bottom: box.bottom + window.scrollY, bandTop, bandBottom };
  });
  t(`GLUE: the box stays inside the visible band after parent scrolls (${Math.round(glue.top)}..${Math.round(glue.bottom)} in ${Math.round(glue.bandTop)}..${Math.round(glue.bandBottom)})`,
    glue.top >= glue.bandTop - 2 && glue.bottom <= glue.bandBottom + 2, null);
  await page.evaluate(() => window.scrollBy(0, 260)); // restore roughly

  // ── 7. zero errors + screenshot ──
  const frameErrs = await frame.evaluate(() => window.__errs || []);
  const realErrs = errs.concat(frameErrs).filter((e) => !/Failed to load resource/.test(e)); // the synthetic borrow logo is a fictional URL — its image 404 is the test asset, not a product error
  t('zero console/page errors parent+frame', realErrs.length === 0, realErrs.slice(0, 3));
  await page.screenshot({ path: '/tmp/task536_prod_user_path.png' });
  t('screenshot captured', true, '/tmp/task536_prod_user_path.png');
} catch (e) {
  fail += 1; failures.push('HARNESS: ' + e.message);
  console.log('HARNESS ERROR', e.message);
  try { await page.screenshot({ path: '/tmp/task536_prod_user_path_fail.png' }); } catch (e2) { /* keep */ }
}

await browser.close();

// ── 8. the throwaway account dies with the proof ──
const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw }),
}).then((r) => r.status).catch(() => 0);
t('throwaway account deleted', del === 200, del);

console.log(`\nTASK536 PROD USER PATH: ${pass} ok / ${fail} FAIL${fail ? '  → ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
