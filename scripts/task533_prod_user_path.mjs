// Task 533 — production USER-PATH verification (the owner's ask: "Now check the official
// site and make it same to same with same working without any changes and modifications …
// The new you just created is showing glitches while scrolling up and down. Make it stable
// no background scrolling only show scroll for the pop up badge editor only.").
// Real production /configure as a real user: throwaway account (POST /api/user), iPhone
// viewport 430×932, consent → login → Stream Badge tab → chip iframe (?v=532) → ✎ opens
// the box → ① LOCK: while the box is open NOTHING behind it can scroll — the parent
// dashboard page included — and the box is EXACTLY still across samples (no drift, no
// glitch) → ② the POPUP is the only scroller (internal body scroll reachable) → ③ the
// site-exact presentation (title/labels/footer law) → ④ matching law live in the embed →
// screenshot → account deleted. Credentials are generated at runtime, written 0600 to /tmp
// only, never printed.
// Run: node scripts/task533_prod_user_path.mjs [BASE]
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
const pw = 'T533' + Math.random().toString(36).slice(2, 14) + '!x';
const crRes = await fetch(BASE + '/api/user', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw, config: {} }),
});
const cr = await crRes.json().catch(() => ({}));
t('throwaway account created on production', crRes.ok && !!cr.uuid, crRes.status);
if (!cr.uuid) process.exit(1);
writeFileSync('/tmp/t533-creds.json', JSON.stringify({ BASE, uuid: cr.uuid, pw }), { mode: 0o600 });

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
  t('chip iframe rides the purge buster ?v=536', /v=536/.test(src || ''), src);
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForSelector('.sub.tabs', { timeout: 30000 });
  t('chip document booted inside the embed (v=36 family)', true);
  await frame.evaluate(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => window.__errs.push('frame error: ' + e.message));
    window.addEventListener('unhandledrejection', (e) => window.__errs.push('frame rejection: ' + ((e.reason && e.reason.message) || String(e.reason))));
  });
  t('the new family rides: data-v=36 + CHIP_V 36', await frame.evaluate(() =>
    document.documentElement.dataset.v === '36' && window.CHIP_V === '36'), null);

  // ── 3. ✎ opens the BOX — the site-exact frame ──
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(300);
  const editBtn = frame.locator('#catalog .brow .sq[title="Edit"]').first();
  await editBtn.scrollIntoViewIfNeeded();
  await editBtn.click();
  await frame.waitForSelector('.xed', { timeout: 15000 });
  await page.waitForTimeout(500);
  const m = await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const r = box.getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    const head = box.querySelector('.xed-head');
    return {
      abs: box.classList.contains('abs'),
      top: r.top + window.scrollY, bottom: r.bottom + window.scrollY, h: r.height,
      bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight,
      title: document.getElementById('xed-title').textContent,
      headFont: getComputedStyle(head.querySelector('h2')).fontFamily,
      xBtn: Math.round(box.querySelector('.xed-x').getBoundingClientRect().width),
      patLbl: !!box.querySelector('.xed-lbl'),
      patText: [...box.querySelectorAll('.xed-lbl')].map(l => l.textContent).join('|'),
      footDir: getComputedStyle(box.querySelector('.xed-foot')).flexDirection,
      doneH: Math.round(box.querySelector('.xed-done').getBoundingClientRect().height),
      previewVisible: getComputedStyle(box.querySelector('.xed-preview')).display !== 'none',
    };
  });
  t('✎ opens the editor BOX (.abs embed variant)', m.abs === true, m.abs);
  t(`the box honours the site's cap (h=${Math.round(m.h)}px ≤ min(672, 100dvh-2rem)=672)`, m.h <= 672.5, Math.round(m.h));
  t('the title reads "Editing: {name}"', m.title.startsWith('Editing: '), m.title);
  t('the title is the site\'s Space Grotesk face', m.headFont.includes('Space Grotesk'), m.headFont);
  t('the ✕ is the site\'s 44px ghost button', m.xBtn === 44, m.xBtn);
  t(`the labels are the site's exact strings (${m.patText})`,
    m.patText === 'Name|Image URL|Match pattern (regex)|Background|Border|Text|Category|Style', m.patText);
  t('the phone footer is the site\'s col-reverse law', m.footDir === 'column-reverse', m.footDir);
  t('Done is the site\'s outline h-10 button', m.doneH === 40, m.doneH);
  t('the preview panel is always visible (no phone compaction)', m.previewVisible === true);
  t(`box fully inside the parent's visible band (${Math.round(m.top)}..${Math.round(m.bottom)} in ${Math.round(m.bandTop)}..${Math.round(m.bandBottom)})`,
    m.top >= m.bandTop - 2 && m.bottom <= m.bandBottom + 2, null);

  // ── 4. THE LOCK LAW: while the box is open NOTHING behind it can scroll ──
  const lock = await page.evaluate(() => ({
    de: document.documentElement.style.overflow, b: document.body.style.overflow,
    y: window.scrollY,
  }));
  t('the PARENT page is scroll-locked while the box is open (inline overflow hidden)',
    lock.de === 'hidden' && lock.b === 'hidden', lock);
  const chipLock = await frame.evaluate(() => ({
    de: document.documentElement.style.overflow, b: document.body.style.overflow,
  }));
  t('the chip document is scroll-locked too', chipLock.de === 'hidden' && chipLock.b === 'hidden', chipLock);
  const preY = lock.y;
  await page.evaluate(() => window.scrollBy(0, 300)); // a programmatic try — the pin must answer it
  await page.waitForTimeout(250);
  const y1 = await page.evaluate(() => window.scrollY);
  t(`the parent page CANNOT scroll while the box is open (${preY} → ${y1})`, Math.abs(y1 - preY) <= 1, { preY, y1 });
  // the box must be EXACTLY still — 5 samples over ~400ms, zero drift (the glitch law)
  const samples = [];
  for (let i = 0; i < 5; i++) {
    samples.push(await frame.evaluate(() => {
      const r = document.querySelector('.xed').getBoundingClientRect();
      return Math.round(r.top * 10) / 10 + ',' + Math.round(r.left * 10) / 10;
    }));
    await page.waitForTimeout(100);
  }
  t(`the box is EXACTLY still — 5 samples over 400ms identical (${samples.join(' ')})`, new Set(samples).size === 1, samples);
  // ── 5. ONLY THE POPUP SCROLLS ──
  const pop = await frame.evaluate(() => {
    const b = document.querySelector('.xed-body');
    const over = b.scrollHeight - b.clientHeight;
    const s0 = b.scrollTop; b.scrollTop = s0 + 60;
    return { over, moved: b.scrollTop > s0, ovBehavior: getComputedStyle(b).overscrollBehavior };
  });
  t(`the POPUP body is the only scroller (overflow ${pop.over}px, internal scrollTop moves)`, pop.moved === true, pop);
  t('the popup scroller carries overscroll-behavior:contain (never chains to the page)', pop.ovBehavior === 'contain', pop.ovBehavior);
  await page.screenshot({ path: '/tmp/t533-prod-mobile-editor.png' });
  console.log('      screenshot → /tmp/t533-prod-mobile-editor.png');

  // ── 6. the matching law as a user: edit the pattern inside the embed ──
  const pat = frame.locator('.xed [aria-label="Match pattern (regex)"]');
  const before = await pat.inputValue();
  await pat.fill(before + '|lockkind');
  await page.waitForTimeout(150);
  const stat = await frame.locator('.xed-stat').textContent();
  t(`MATCHING: the live stat answers the edit ("${(stat || '').trim().slice(0, 46)}…")`, /^Valid\.|^Invalid pattern/.test((stat || '').trim()), stat);

  // ── 7. close restores the page ──
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  t('Escape closes the box in the production embed', await frame.locator('.xed').count() === 0, null);
  const restored = await page.evaluate(() => ({ de: document.documentElement.style.overflow, b: document.body.style.overflow }));
  t('the parent lock RESTORES on close', restored.de !== 'hidden' && restored.b !== 'hidden', restored);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(250);
  const yPost = await page.evaluate(() => window.scrollY);
  t(`the parent page scrolls again after close (${preY} → ${yPost})`, yPost - preY > 100, { preY, yPost });

  // ── 8. zero errors ──
  const frameErrs = await frame.evaluate(() => window.__errs || []);
  t('zero console/page errors (parent)', errs.length === 0, errs.slice(0, 3));
  t('zero errors inside the chip frame', frameErrs.length === 0, frameErrs.slice(0, 3));
} finally {
  await browser.close().catch(() => {});
  // ── 9. hygiene: delete the throwaway account ──
  try {
    const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }),
    });
    console.log(del.ok ? 'ok    throwaway account deleted' : 'note  account deletion returned ' + del.status);
  } catch (e) { console.log('note  account deletion skipped: ' + e.message); }
}

console.log(`\nTASK-533 PRODUCTION USER PATH: ${pass} ok, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
