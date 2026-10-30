// Task 234 browser e2e — the client half of the version-config consistency
// fix, real Chromium, real server shell, account endpoints mocked at the
// network layer (the authed bridge itself is prod-verified):
//   1. gear deep link ?version=<testId> → locked login → the TEST version
//      auto-activates and its CONTENT is the anime-only snapshot (exactly 3
//      sources selected, CineWave NOT selected — the user's "still aio" class);
//   2. version cards show the Task 234 "N sources" chip (Test = 3, AIO = 4) —
//      version content is visible at a glance;
//   3. THE ROOT-CAUSE FIX: activate AIO, toggle a source, press "Save this
//      change" → the library PUT /api/config/library fires carrying the
//      UPDATED AIO snapshot (source_cinewave=off) — pre-fix this path updated
//      only the client list + the store sid and the durable library stayed
//      stale (the exact divergence that made the gear serve aio content);
//   4. the version's own store POST /api/config/<vid> fires with the same
//      updated bytes (live streams follow);
//   5. Task 196 contract kept: NO full PUT /api/config/update is fired.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2341a111-2222-4333-8444-5555666677aa';
const V = { test: 'vtest234u1', aio: 'vaio234u1' };
const PASSWORD = 'task234-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

const ACCOUNT_CONFIG = {
  sync_id: 'u' + UUID.replace(/-/g, ''),
  res_1080: 'on', max_timeout: 45,
  source_cinewave: 'on', source_anikage: 'on', source_animo: 'on', source_hianime: 'on',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-09T00:00:00.000Z', config: {
      source_anikage: 'on', source_animo: 'on', source_hianime: 'on',
      source_cinewave: 'off', source_hdhub4uv2: 'off', source_watchseries: 'off',
      res_1080: 'on', max_timeout: 5, sync_id: V.test } },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-09T00:00:00.000Z', config: {
      source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_cinewave: 'on',
      source_hdhub4uv2: 'off', source_watchseries: 'off',
      res_1080: 'on', max_timeout: 6, sync_id: V.aio } },
  ],
  activated_version_id: V.aio, // login restores AIO — the gear must flip to Test
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const libraryCalls = [];
  const storePosts = [];
  let updateCalls = 0;
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: ACCOUNT_CONFIG }),
  }));
  await context.route(`**/api/config/library/${UUID}`, async (route) => {
    try { libraryCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryCalls.push(null); }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770000000001 + libraryCalls.length }) });
  });
  await context.route(`**/api/config/${V.aio}`, async (route) => {
    if (route.request().method() === 'POST') {
      try { storePosts.push(JSON.parse(route.request().postData() || '{}')); } catch { storePosts.push(null); }
    }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.aio }) });
  });
  await context.route(`**/api/config/update/*`, (route) => { updateCalls++; return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }),
  }));

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));

  // ── 1) gear deep link → locked login → TEST auto-activates ──
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.test}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  t(await page.locator('#login-uuid-input').inputValue() === UUID, 'login UUID locked to the deep-link uuid');
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-pw-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });

  await page.locator('button.nav-item:has(span:text("Account"))').click();
  let sawNote = false;
  try { await page.waitForSelector('text=Opened from the "Test" addon', { timeout: 8000 }); sawNote = true; } catch {}
  t(sawNote, 'gear-open note names the activated Test version');

  const cardOf = (label) => page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => ['Activate', 'Activated ✓'].includes(b.textContent.trim()))) {
          return {
            buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()),
            chips: [...el.querySelectorAll('span')].map((x) => x.textContent.trim()).filter((x) => /^\d+ sources?$/.test(x)),
          };
        }
      }
    }
    return null;
  }, label);

  const test = await cardOf('Test');
  t(Boolean(test) && test.buttons.includes('Activated ✓'), 'Test card shows Activated ✓ (auto-activation flipped from AIO)');
  t(Boolean(test) && test.chips.includes('3 sources'), 'Test card shows the "3 sources" chip (anime-only snapshot)');
  const aioCard = await cardOf('AIO');
  t(Boolean(aioCard) && aioCard.chips.includes('4 sources'), 'AIO card shows the "4 sources" chip');

  // ── 2) the activated CONTENT is the version snapshot (the user's core ask) ──
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const selCount = await page.locator('.provider-card.is-selected').count();
  t(selCount === 3, `exactly 3 sources selected after auto-activation (got ${selCount})`);
  const cineSelected = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineSelected === 0, 'CineWave NOT selected on the Test version (anime-only content applied)');

  // ── 3) activate AIO → its snapshot applies → toggle CineWave OFF ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Activate')) {
          [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Activate').click();
          return;
        }
      }
    }
    throw new Error('AIO card not found');
  }, 'AIO');
  await page.waitForTimeout(400);
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const cineAfterAio = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineAfterAio === 1, 'AIO activation applied its own snapshot (CineWave selected again)');
  await page.locator('.provider-card:has(.provider-name:text("CineWave"))').click();
  await page.waitForTimeout(300);
  const cineAfterToggle = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineAfterToggle === 0, 'CineWave toggled OFF (draft edit)');

  // ── 4) THE ROOT-CAUSE FIX: Save this change persists the library ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  const saveBtn = page.locator('button.clear-button', { hasText: 'Save this change' }).first();
  await saveBtn.waitFor({ timeout: 8000 });
  await saveBtn.click();
  await page.waitForTimeout(1200);

  t(libraryCalls.length >= 1, 'Save-this-change fired the library PUT');
  const lib = libraryCalls[libraryCalls.length - 1];
  const aioEntry = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.aio) : null;
  t(Boolean(aioEntry) && aioEntry.config && aioEntry.config.source_cinewave === 'off',
    'library PUT carries the UPDATED AIO snapshot (source_cinewave=off)');
  t(Boolean(lib) && lib.activated_version_id === V.aio, 'library PUT keeps the activated marker on AIO');
  t(Boolean(lib) && lib.password === PASSWORD, 'library PUT authenticates with the session password');
  const testEntry = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(testEntry) && testEntry.config && testEntry.config.source_anikage === 'on' && testEntry.config.source_cinewave === 'off',
    'library PUT carries the TEST snapshot UNCHANGED (no cross-version bleed)');

  t(storePosts.length >= 1 && storePosts[storePosts.length - 1] && storePosts[storePosts.length - 1].source_cinewave === 'off',
    'the version store POST /api/config/<vid> carries the same updated bytes (live streams follow)');
  t(updateCalls === 0, 'NO full PUT /api/config/update fired (Task 196 contract kept)');

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
  try { await browser.close(); } catch {}
}
console.log(`task234_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
