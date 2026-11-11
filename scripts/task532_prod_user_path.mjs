// Task 532 — production USER-PATH verification (the owner's asks: "Fix this make it fit
// perfectly for the pop up editor. Without scrolling up and down. Also check and make it
// work for matching badges option all kinds of." + the upstream chip upgrade).
// Real production /configure as a real user: throwaway account (POST /api/user), iPhone
// viewport 430×932, consent → login → Stream Badge tab → chip iframe (?v=530) → ✎ opens
// the box → ① FIT: the box ≤ the 672px cap with ZERO internal scroll and every key control
// inside its visible rect → ② GLUE: the parent page scrolls ± and the box STAYS inside the
// visible band (the rAF law) → ③ the new upstream features live in the embed (Tone + Color
// by segments; the Importance tier math in the export JSON) → screenshot → account deleted.
// Credentials are generated at runtime, written 0600 to /tmp only, never printed.
// Run: node scripts/task532_prod_user_path.mjs [BASE]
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
const pw = 'T532' + Math.random().toString(36).slice(2, 14) + '!x';
const crRes = await fetch(BASE + '/api/user', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw, config: {} }),
});
const cr = await crRes.json().catch(() => ({}));
t('throwaway account created on production', crRes.ok && !!cr.uuid, crRes.status);
if (!cr.uuid) process.exit(1);
writeFileSync('/tmp/t532-creds.json', JSON.stringify({ BASE, uuid: cr.uuid, pw }), { mode: 0o600 });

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

  // ── 2. Stream Badge tab → the chip embed ──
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
  t('chip iframe rides the purge buster ?v=530', /v=530/.test(src || ''), src);
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 30000 });
  t('chip document booted inside the embed (v=30 family)', true);
  await frame.evaluate(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => window.__errs.push('frame error: ' + e.message));
    window.addEventListener('unhandledrejection', (e) => window.__errs.push('frame rejection: ' + ((e.reason && e.reason.message) || String(e.reason))));
  });
  t('the new family rides: data-v=30 + CHIP_V 30', await frame.evaluate(() =>
    document.documentElement.dataset.v === '30' && window.CHIP_V === '30'), null);

  // ── 3. ✎ opens the BOX at phone size — the FIT law ──
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(300);
  const editBtn = frame.locator('#catalog .brow .sq[title="Edit"]').first();
  await editBtn.scrollIntoViewIfNeeded();
  await editBtn.click();
  await frame.waitForSelector('.xed', { timeout: 15000 });
  await page.waitForTimeout(500);
  const m = await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const body = box.querySelector('.xed-body');
    const r = box.getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    const inside = (sel) => {
      const n = box.querySelector(sel);
      if (!n) return false;
      const q = n.getBoundingClientRect();
      return q.top >= r.top - 1 && q.bottom <= r.bottom + 1 && q.left >= r.left - 1 && q.right <= r.right + 1;
    };
    return {
      abs: box.classList.contains('abs'),
      top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, h: r.height,
      bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight,
      bodyOverflow: body.scrollHeight - body.clientHeight,
      trio: !!box.querySelector('.xed-trio'),
      looksStrip: (() => { const g = box.querySelector('.xed-looks-grid'); const cs = getComputedStyle(g); return cs.gridAutoFlow === 'column'; })(),
      name: inside('.xed [aria-label="Name"]'),
      pat: inside('.xed [aria-label="Match pattern (regex)"]'),
      fillRow: inside('[data-xed-color="fill"]'),
      textRow: inside('[data-xed-color="text"]'),
      trioIn: inside('.xed-trio'),
      actions: inside('.xed-actions'),
      done: inside('.xed-done-inline'),
    };
  });
  t('✎ opens the editor BOX (.abs embed variant)', m.abs === true, m.abs);
  t(`FIT: the box honours the 672px cap (h=${Math.round(m.h)}px)`, m.h <= 680, Math.round(m.h));
  t(`FIT: ZERO internal scroll (body overflow ${m.bodyOverflow}px)`, m.bodyOverflow <= 2, m.bodyOverflow);
  t('FIT: the trio row (Category/Style/Include) is present', m.trio === true);
  t('FIT: the phone looks strip is the horizontal law', m.looksStrip === true);
  for (const [k, label] of [['name', 'Name'], ['pat', 'Match pattern'], ['fillRow', 'Background row'], ['textRow', 'Text row'], ['trioIn', 'trio row'], ['actions', 'actions'], ['done', 'inline Done']]) {
    t(`FIT: the ${label} sits inside the visible box`, m[k] === true);
  }
  const bandCenter = (m.bandTop + m.bandBottom) / 2, boxCenter = (m.top + m.bottom) / 2;
  t(`box fully inside the parent's visible band (${Math.round(m.top)}..${Math.round(m.bottom)} in ${Math.round(m.bandTop)}..${Math.round(m.bandBottom)})`,
    m.top >= m.bandTop - 2 && m.bottom <= m.bandBottom + 2, null);

  // ── 4. the GLUE law: the parent page scrolls — the box stays glued to the screen ──
  const bandOf = () => frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const r = box.getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    return { top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight, headerOn: document.querySelector('.xed-head').getBoundingClientRect().bottom > 0 };
  });
  await page.evaluate(() => window.scrollBy(0, 300));
  await page.waitForTimeout(300);
  const g1 = await bandOf();
  t(`GLUE: after +300px parent scroll the box is STILL in the visible band (${Math.round(g1.top)}..${Math.round(g1.bottom)} in ${Math.round(g1.bandTop)}..${Math.round(g1.bandBottom)})`,
    g1.top >= g1.bandTop - 2 && g1.bottom <= g1.bandBottom + 2, null);
  t('GLUE: the Editing header stays on screen', g1.headerOn === true);
  await page.evaluate(() => window.scrollBy(0, -600));
  await page.waitForTimeout(300);
  const g2 = await bandOf();
  t(`GLUE: after −600px parent scroll the box is STILL in the visible band (${Math.round(g2.top)}..${Math.round(g2.bottom)} in ${Math.round(g2.bandTop)}..${Math.round(g2.bandBottom)})`,
    g2.top >= g2.bandTop - 2 && g2.bottom <= g2.bandBottom + 2, null);

  await page.screenshot({ path: '/tmp/t532-prod-mobile-editor.png' });
  console.log('      screenshot → /tmp/t532-prod-mobile-editor.png');

  // ── 5. the matching law as a user: edit the pattern inside the embed ──
  const pat = frame.locator('.xed [aria-label="Match pattern (regex)"]');
  const before = await pat.inputValue();
  await pat.fill(before + '|gluekind');
  await page.waitForTimeout(150);
  const stat = await frame.locator('.xed-stat').textContent();
  t(`MATCHING: the live stat answers the edit ("${(stat || '').trim().slice(0, 46)}…")`, /^Valid\.|^Invalid pattern/.test((stat || '').trim()), stat);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  t('Escape closes the box in the production embed', await frame.locator('.xed').count() === 0, null);

  // ── 6. the new upstream features live in the real embed ──
  await frame.click('.sub.tabs button[data-tab="style"]');
  await frame.waitForTimeout(350);
  t('STYLE: the Tone segment (Color/Mono/B-W) is live in the embed', await frame.locator('#tone button').count() === 3, null);
  t('STYLE: the Color-by segment (Group/Importance) is live in the embed', await frame.locator('#colorby button').count() === 2, null);
  await frame.locator('#colorby button', { hasText: 'Importance' }).click();
  await frame.waitForTimeout(300);
  const tierOk = await frame.evaluate(() => {
    const j = JSON.parse(document.querySelector('#out').value);
    const f = j.filters.find(x => x.id === 'r-4k');
    return f && f.borderColor === '#FFD54A';
  });
  t('STYLE: Color-by Importance wears the hero gold in the export (4K → #FFD54A border)', tierOk === true, null);

  // ── 7. zero errors ──
  const frameErrs = await frame.evaluate(() => window.__errs || []);
  t('zero console/page errors (parent)', errs.length === 0, errs.slice(0, 3));
  t('zero errors inside the chip frame', frameErrs.length === 0, frameErrs.slice(0, 3));
} finally {
  await browser.close().catch(() => {});
  // ── 8. hygiene: delete the throwaway account ──
  try {
    const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }),
    });
    console.log(del.ok ? 'ok    throwaway account deleted' : 'note  account deletion returned ' + del.status);
  } catch (e) { console.log('note  account deletion skipped: ' + e.message); }
}

console.log(`\nTASK-532 PRODUCTION USER PATH: ${pass} ok, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
