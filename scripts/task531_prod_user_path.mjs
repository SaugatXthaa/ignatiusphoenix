// Task 531 — production USER-PATH verification of the Task-529 badge editor box
// (the owner's follow-up: "ours shows down … xperience opens like that — make it
// same to same" — diagnosed as the 7-day-immutable cache pinning the pre-529 chip
// document on every device that had opened Stream Badge before the deploy; fixed
// by the /chip document cache law + ?v=529 iframe busters).
// This drives the REAL production /configure as a real user: throwaway account
// (POST /api/user), iPhone-size viewport (430×932 = the recording's logical size),
// consent → login → Stream Badge tab → chip iframe (?v=529) → ✎ opens the BOX →
// geometry asserts the box sits CENTRED in the parent's visible band (the
// Xperience presentation) → screenshot → Escape closes → account deleted.
// Credentials are generated at runtime, written 0600 to /tmp only, never printed.
// Run: node scripts/task531_prod_user_path.mjs [BASE]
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
const pw = 'T531' + Math.random().toString(36).slice(2, 14) + '!x';
const crRes = await fetch(BASE + '/api/user', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw, config: {} }),
});
const cr = await crRes.json().catch(() => ({}));
t('throwaway account created on production', crRes.ok && !!cr.uuid, crRes.status);
if (!cr.uuid) process.exit(1);
writeFileSync('/tmp/t531-creds.json', JSON.stringify({ BASE, uuid: cr.uuid, pw }), { mode: 0o600 });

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
  // ≤980px the sidebar is an off-canvas drawer opened by the topbar hamburger.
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
  t('chip iframe rides the purge buster ?v=529', /v=529/.test(src || ''), src);
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 30000 });
  t('chip document booted inside the embed', true);
  await frame.evaluate(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => window.__errs.push('frame error: ' + e.message));
    window.addEventListener('unhandledrejection', (e) => window.__errs.push('frame rejection: ' + ((e.reason && e.reason.message) || String(e.reason))));
  });
  const editorGone = await frame.evaluate(() => !document.getElementById('editor'));
  t('old inline editor section is GONE from the served document', editorGone);

  // the embed boots on the chip's START tab — switch to its Badges sub-tab first
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(300);

  // ── 3. ✎ opens the BOX — the Xperience presentation ──
  const editBtn = frame.locator('#catalog .brow .sq[title="Edit"]').first();
  await editBtn.scrollIntoViewIfNeeded();
  await editBtn.click();
  await frame.waitForSelector('.xed', { timeout: 15000 });
  t('✎ opens the editor BOX (no inline expansion)', true);
  const title = await frame.locator('.xed-head h2, .xed-head [class*=title], .xed-head h1').first().textContent().catch(() => '');
  t('box header reads "Editing: …"', /^Editing: /.test((title || '').trim()), title);
  const looks = await frame.locator('.xed').textContent();
  t('box carries the LOOKS section', /Looks/.test(looks || ''), undefined);

  // ── 4. GEOMETRY: centred in the PARENT'S VISIBLE BAND (the video's presentation) ──
  // Everything in IFRAME-DOC coordinates (the proven Task-529 C-section method):
  // the visible band is [-fe.top, -fe.top + parent.innerHeight]; the box's own
  // rect is measured directly in the same coordinate space.
  await page.waitForTimeout(450); // the 80/400ms placement re-runs + pop animation settle
  const m = await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const r = box.getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    const band = (typeof window.chipBand === 'function') ? window.chipBand() : null;
    return {
      top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, w: r.width,
      bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight,
      abs: box.classList.contains('abs'),
    };
  });
  t('embed variant is the .abs band-positioned box', m.abs === true, m.abs);
  const bandCenter = (m.bandTop + m.bandBottom) / 2;
  const boxCenter = (m.top + m.bottom) / 2;
  const off = Math.abs(boxCenter - bandCenter);
  t(`box is vertically CENTRED in the visible band (|Δ| ≤ 40px, Δ=${Math.round(boxCenter - bandCenter)}px)`, off <= 40, off);
  t(`box fully inside the parent's visible band (${Math.round(m.top)}..${Math.round(m.bottom)} in ${Math.round(m.bandTop)}..${Math.round(m.bandBottom)})`,
    m.top >= m.bandTop - 2 && m.bottom <= m.bandBottom + 2, { top: m.top, bottom: m.bottom, bandTop: m.bandTop, bandBottom: m.bandBottom });
  t(`box width is the phone sheet (w=${Math.round(m.w)} ≤ 430)`, m.w <= 430, m.w);

  await page.screenshot({ path: '/tmp/t531-prod-mobile.png' });
  console.log('      screenshot → /tmp/t531-prod-mobile.png');

  // ── 5. Escape closes (the box's own law) ──
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const closed = await frame.locator('.xed').count();
  t('Escape closes the box in the production embed', closed === 0, closed);

  // ── 6. zero errors ──
  const frameErrs = await frame.evaluate(() => window.__errs || []);
  t('zero console/page errors (parent)', errs.length === 0, errs.slice(0, 3));
  t('zero errors inside the chip frame', frameErrs.length === 0, frameErrs.slice(0, 3));
} finally {
  await browser.close().catch(() => {});
  // ── 7. hygiene: delete the throwaway account ──
  try {
    const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }),
    });
    console.log(del.ok ? 'ok    throwaway account deleted' : 'note  account deletion returned ' + del.status);
  } catch (e) { console.log('note  account deletion skipped: ' + e.message); }
}

console.log(`\nTASK-531 PRODUCTION USER PATH: ${pass} ok, ${fail} FAIL`);
if (fail) { console.log('failures: ' + failures.join(' | ')); process.exit(1); }
