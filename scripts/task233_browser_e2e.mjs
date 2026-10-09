// Task 233 browser e2e — the exact user flow, real browser, real server shell,
// account endpoints mocked at the network layer (no DB needed locally):
//   1. gear deep link /stremio/<uuid>/configure?version=<msId> auto-opens the
//      login dialog with the UUID locked;
//   2. after login the Movies & Series version auto-activates (AIO was the
//      restored active version — the flip IS the fix);
//   3. In-app badge: only the version whose hint is fresh shows the pill;
//   4. Delete persists immediately — the PUT /api/config/library payload
//      carries the remaining versions + the right activated marker, and a
//      reload+login must not resurrect the card (server-side proof in prod
//      verify; here we prove the client asks the server);
//   5. Rename + Save-as-new persist immediately too;
//   6. Task 196 contract kept: NO full PUT /api/config/update is fired by any
//      of these (settings stay server-touched-only-by-Save).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2331a111-2222-4333-8444-5555666677aa';
const V = { aio: 'vaio233u1', ms: 'vms233u22', ani: 'vani233u3' };
const PASSWORD = 'task233-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

const ACCOUNT_CONFIG = {
  sync_id: 'u' + UUID.replace(/-/g, ''),
  res_1080: 'on', max_timeout: 45,
  local_versions: [
    { id: V.aio, label: 'AIO', createdAt: '2026-10-09T00:00:00.000Z', config: { res_1080: 'on', max_timeout: 5, sync_id: V.aio } },
    { id: V.ms, label: 'Movies & Series', createdAt: '2026-10-09T00:00:00.000Z', config: { res_720p: 'on', max_timeout: 6, sync_id: V.ms } },
    { id: V.ani, label: 'Anime', createdAt: '2026-10-09T00:00:00.000Z', config: { res_480p: 'on', max_timeout: 7, sync_id: V.ani } },
  ],
  activated_version_id: V.aio, // login restores AIO as active — the gear must flip it to M&S
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const libraryCalls = [];
  let updateCalls = 0;
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: ACCOUNT_CONFIG }),
  }));
  await context.route(`**/api/config/library/${UUID}`, async (route) => {
    try { libraryCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryCalls.push(null); }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770000000001 + libraryCalls.length }) });
  });
  await context.route(`**/api/config/update/*`, (route) => { updateCalls++; return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, versions: { [V.ms]: Date.now() - 3600e3 } }),
  }));

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));

  // ── 1) gear deep link → locked login dialog ──
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.ms}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  t(await page.locator('#login-uuid-input').inputValue() === UUID, 'login UUID locked to the deep-link uuid');
  t(await page.locator('#login-uuid-input').getAttribute('readonly') !== null, 'UUID input is readonly (locked)');

  // ── 2) login → auto-activation ──
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-pw-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });

  // Account tab (hint refresh + cards) — fast, the version note lives ~8s.
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  let sawNote = false;
  try {
    await page.waitForSelector('text=Opened from the "Movies & Series" addon', { timeout: 8000 });
    sawNote = true;
  } catch {}
  t(sawNote, 'gear-open note names the activated version');

  const cardOf = (label) => page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => ['Activate', 'Activated ✓'].includes(b.textContent.trim()))) {
          return {
            buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()),
            inApp: [...el.querySelectorAll('span')].some((x) => x.textContent.trim() === 'In app'),
          };
        }
      }
    }
    return null;
  }, label);

  const ms = await cardOf('Movies & Series');
  t(Boolean(ms) && ms.buttons.includes('Activated ✓'), 'M&S card shows Activated ✓ (auto-activation flipped from AIO)');
  const aio = await cardOf('AIO');
  t(Boolean(aio) && aio.buttons.includes('Activate') && !aio.buttons.includes('Activated ✓'), 'AIO card is no longer the activated one');
  t(Boolean(ms) && ms.inApp, 'M&S card shows the In app pill (fresh hint)');
  t(Boolean(aio) && !aio.inApp, 'AIO card has no In app pill (no fresh hint)');
  const ani0 = await cardOf('Anime');
  t(Boolean(ani0) && !ani0.inApp, 'Anime card has no In app pill');

  // ── 4) Delete persists immediately ──
  const aniCardDelete = page.locator('button', { hasText: 'Delete' }).nth(2); // Anime is the 3rd card
  // Safer: click Delete inside the card whose strong label is "Anime".
  await page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Delete')) {
          [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete').click();
          return;
        }
      }
    }
    throw new Error('Anime card not found');
  }, 'Anime');
  await page.waitForSelector('#version-delete-modal-title', { timeout: 8000 });
  await page.locator('.install-modal:has(#version-delete-modal-title) button.primary', { hasText: 'Delete' }).click();
  await page.waitForSelector('text="Anime" deleted — removed from the saved configuration on the server too.', { timeout: 8000 }).catch(() => {});
  t(libraryCalls.length >= 1, 'delete fired the library PUT');
  const delCall = libraryCalls[libraryCalls.length - 1];
  t(Boolean(delCall) && Array.isArray(delCall.local_versions) && delCall.local_versions.length === 2
    && delCall.local_versions.map((v) => v.id).sort().join() === [V.aio, V.ms].sort().join(),
  'library PUT carries exactly [AIO, M&S] after the delete');
  t(Boolean(delCall) && delCall.activated_version_id === V.ms, 'library PUT keeps the activated marker on M&S');
  t(Boolean(delCall) && delCall.password === PASSWORD, 'library PUT authenticates with the session password');
  t(Boolean(delCall) && delCall.local_versions.every((v) => v.config && !('local_versions' in v.config) && !('formatter_templates' in v.config)), 'snapshots in the PUT carry no nested libraries');

  // ── 5) Rename persists immediately ──
  await page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Rename')) {
          [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Rename').click();
          return;
        }
      }
    }
    throw new Error('AIO card not found');
  }, 'AIO');
  await page.waitForSelector('#version-modal-title', { timeout: 8000 });
  await page.fill('#version-modal-title ~ * input, .install-modal:has(#version-modal-title) input', 'AIO Ultra');
  await page.locator('.install-modal:has(#version-modal-title) button.primary').click();
  await page.waitForTimeout(700);
  const renCall = libraryCalls[libraryCalls.length - 1];
  t(libraryCalls.length >= 2 && renCall.local_versions.find((v) => v.id === V.aio)?.label === 'AIO Ultra', 'rename PUT carries the new label');

  // ── 6) Save-as-new persists immediately ──
  await page.locator('button.clear-button', { hasText: 'Save current as new' }).click();
  await page.waitForSelector('#version-modal-title', { timeout: 8000 });
  await page.fill('.install-modal:has(#version-modal-title) input', 'Fresh');
  await page.locator('.install-modal:has(#version-modal-title) button.primary', { hasText: 'Save version' }).click();
  await page.waitForTimeout(700);
  const newCall = libraryCalls[libraryCalls.length - 1];
  t(libraryCalls.length >= 3 && newCall.local_versions.length === 3
    && newCall.local_versions.some((v) => v.label === 'Fresh'),
  'save-as-new PUT carries the new version');
  const fresh = newCall.local_versions.find((v) => v.label === 'Fresh');
  t(Boolean(fresh) && fresh.config && fresh.config.max_timeout === 6, 'the new snapshot holds the ACTIVATED draft settings (max_timeout 6 from M&S)');

  // ── 6) Task 196 contract: no full-config update fired ──
  t(updateCalls === 0, 'no PUT /api/config/update fired by library ops (settings only via Save)');

  await page.screenshot({ path: '/home/z/my-project/scripts/task233_browser_account.png', fullPage: true });
} finally {
  await browser.close();
}

console.log(`task233_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
