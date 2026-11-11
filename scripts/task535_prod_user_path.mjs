// Task 535 — production USER-PATH verification (the owner's asks: no/off logo with working
// settings before the logo-loading row, LOOKS removed completely, Background/Border/Text all
// working, category FILL adopting onto every badge in the category).
// Real production /configure as a real user: throwaway account (POST /api/user), iPhone
// viewport 430×932, consent → login → Stream Badge tab → chip iframe (?v=536) → ✎ opens the
// box → ① the editor's new law set (no LOOKS, the Logo switch before Image URL, colour rows
// live) → ② the category FILL adoption law measured on a badge that carries its OWN colour →
// ③ GLUE: the parent page scrolls and the box stays inside the visible band → screenshot →
// account deleted. Credentials are generated at runtime, written 0600 to /tmp, never printed.
// Run: node scripts/task535_prod_user_path.mjs [BASE]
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
const pw = 'T535' + Math.random().toString(36).slice(2, 14) + '!x';
const crRes = await fetch(BASE + '/api/user', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw, config: {} }),
});
const cr = await crRes.json().catch(() => ({}));
t('throwaway account created', crRes.ok && !!cr.uuid, crRes.status);
if (!cr.uuid) process.exit(1);
writeFileSync('/tmp/t535-creds.json', JSON.stringify({ BASE, uuid: cr.uuid, pw }), { mode: 0o600 });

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

  // ── 2. Stream Badge tab → the chip embed (the v=36 family) ──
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
  t('the family rides: data-v=36 + CHIP_V 36', await frame.evaluate(() =>
    document.documentElement.dataset.v === '36' && window.CHIP_V === '36'), null);

  // ── 3. ✎ opens the BOX — the Task 535 editor laws, as a user ──
  await frame.click('.sub.tabs button[data-tab="badges"]');
  await frame.waitForTimeout(300);
  await frame.evaluate(() => {
    const r = [...document.querySelectorAll('#catalog .brow')].find((x) => (x.querySelector('.badge')?.textContent || '').trim() === '4K');
    r.scrollIntoView({ block: 'center' });
    r.querySelector('.sq[title="Edit"]').click();
  });
  await frame.waitForSelector('.xed', { timeout: 15000 });
  await page.waitForTimeout(500);
  const m = await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    const rows = [...box.querySelectorAll('.xed-right')].flatMap((r) => [...r.children]);
    const li = rows.findIndex((n) => n.matches('label.xed-chk') && n.textContent.includes('Show logo image'));
    const ii = rows.findIndex((n) => n.querySelector('label')?.textContent === 'Image URL');
    const r = box.getBoundingClientRect();
    const fe = window.frameElement.getBoundingClientRect();
    return {
      looks: !!box.querySelector('.xed-looks') || box.textContent.includes('Matched looks'),
      logoRow: li >= 0, logoBeforeImg: li >= 0 && ii >= 0 && li < ii,
      logoChecked: box.querySelector('.xed-chk input[aria-label="Show logo image"]')?.checked ?? null,
      colorRows: box.querySelectorAll('[data-xed-color]').length,
      bandTop: -fe.top, bandBottom: -fe.top + window.parent.innerHeight,
      top: r.top + window.scrollY, bottom: r.bottom + window.scrollY,
    };
  });
  t('LOOKS is GONE from the editor (no section, no "Matched looks")', m.looks === false, m.looks);
  t('the no/off Logo switch is present and BEFORE the Image URL row', m.logoRow && m.logoBeforeImg, m);
  t('the Logo switch defaults ON', m.logoChecked === true, m.logoChecked);
  t('the three colour rows (Background/Border/Text) ride', m.colorRows === 3, m.colorRows);

  // ── 4. the colour rows WORK as a user: set Background on 4K, the chip + export follow ──
  const probeJson = async (frame2) => frame2.evaluate(() => {
    const out = document.querySelector('#out');
    return out ? JSON.parse(out.value) : null;
  });
  await frame.evaluate(() => {
    const inp = document.querySelector('[data-xed-color="fill"] input[type=color]');
    inp.value = '#112233';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(400);
  t('Background row edits LIVE: the export JSON carries the colour', await probeJson(frame).then((ex) =>
    !!ex && ex.filters.some((f) => (f.tagColor || '').toUpperCase() === '#112233')), null);

  // ── 5. the CATEGORY FILL adoption law, as a user ──
  // 4K now carries its OWN fill (#112233). Commit a category Fill on the first category
  // (Resolution) — the commit must ADOPT onto 4K (its override clears) and the export shows it.
  await frame.evaluate(() => {
    const box = document.querySelector('.xed');
    if (box) box.querySelector('.xed-done, .xed-done-inline').click();
  });
  await page.waitForTimeout(400);
  await frame.evaluate(() => {
    const g = document.querySelector('#catalog .grp');
    const col = [...g.querySelectorAll('.grp-style .col')].find((c) => c.querySelector('span')?.textContent === 'Fill');
    const inp = col.querySelector('input[type=color]');
    inp.value = '#ff0000';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true })); // the commit — adoption rides here
  });
  await page.waitForTimeout(500);
  const adopted = await probeJson(frame).then((ex) => {
    const f = ex && ex.filters.find((x) => x.name === '4K');
    return f ? (f.tagColor || '').toUpperCase() : 'no badge';
  });
  t('category FILL commit ADOPTS onto the overridden badge (4K → #FF0000)', adopted === '#FF0000', adopted);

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
  t('zero console/page errors parent+frame', errs.length === 0 && frameErrs.length === 0, errs.concat(frameErrs));
  await page.screenshot({ path: '/tmp/task535_prod_user_path.png' });
  t('screenshot captured', true, '/tmp/task535_prod_user_path.png');
} catch (e) {
  fail += 1; failures.push('HARNESS: ' + e.message);
  console.log('HARNESS ERROR', e.message);
  try { await page.screenshot({ path: '/tmp/task535_prod_user_path_fail.png' }); } catch (e2) { /* keep */ }
}

await browser.close();

// ── 8. the throwaway account dies with the proof ──
const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: pw }),
}).then((r) => r.status).catch(() => 0);
t('throwaway account deleted', del === 200, del);

console.log(`\nTASK535 PROD USER PATH: ${pass} ok / ${fail} FAIL${fail ? '  → ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
