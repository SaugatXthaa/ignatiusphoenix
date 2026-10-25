// Task 237 browser e2e — Import/Export Configuration + Danger Zone.
// Real Chromium, account endpoints mocked at the network layer. Covers the
// user's exact orders:
//   • Import & Export lives in the Account tab ABOVE the Session section
//   • Export downloads ALL settings + ALL config versions (+ everything),
//     with the include/exclude API-keys switch honored in the file
//   • Import from a FILE and from a CONFIGURATION URL (both apply every
//     setting/version into the draft; the server is touched only by Save)
//   • Reset-to-defaults for EVERY user (confirm-gated)
//   • Permanently delete account ONLY for signed-in users (password + final
//     warning), removing the account server-side and signing the page out
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2371a111-2222-4333-8444-5555666677aa';
const PASSWORD = 'task237-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

const EXPORTED_CONFIG = {
  version: '1.8.3',
  exportedAt: '2026-10-10T00:00:00.000Z',
  config: {
    res_1080: 'on', max_timeout: 30,
    source_cinewave: 'off', source_anikage: 'on', source_animo: 'on', source_hianime: 'on',
    source_vegamovies: 'off', source_watchseries: 'off',
    formatter_name: 'ImportedFmt', formatter_description: '{stream.source} imported',
    local_versions: [
      { id: 'vimp237x1', label: 'ImportedV', createdAt: '2026-10-10T00:00:00.000Z', config: { source_anikage: 'on', source_animo: 'on', res_1080: 'on', max_timeout: 6, sync_id: 'vimp237x1' } },
    ],
    activated_version_id: 'vimp237x1',
    tmdb_api_key: 'sk-test-abc123',
  },
  metadata: { app: 'phoenix', apiKeysExcluded: false, versions: 1, templates: 0, sourcesOn: 3 },
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ acceptDownloads: true });
  const deleteCalls = [];
  const libraryCalls = [];
  let signedIn = false;
  await context.route(`**/api/config/load/${UUID}`, (route) => {
    signedIn = true;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: { sync_id: 'u2371a1112222433384445555666677aa', res_1080: 'on', max_timeout: 45, source_cinewave: 'on', source_anikage: 'on', local_versions: [], activated_version_id: null } }) });
  });
  await context.route(`**/api/config/delete-user/${UUID}`, (route) => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch {}
    deleteCalls.push(body);
    if (body.password !== PASSWORD) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Invalid UUID or password' }) });
    }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, message: 'User account and all associated data have been permanently deleted' }) });
  });
  await context.route(`**/api/config/library/${UUID}`, (route) => {
    try { libraryCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryCalls.push(null); }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770003000001 }) });
  });
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }),
  }));
  // The Configuration-URL import: a "hosted export" at a fake public origin.
  await context.route('**/hosted-export/phoenix-config.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EXPORTED_CONFIG) }));
  // The CORS-fallback ladder: the SAME link failing directly, served by the proxy.
  await context.route('**/blocked-export/phoenix-config.json', (route) => route.abort());
  await context.route('**/api/proxy-config?url=*', (route) => {
    const url = decodeURIComponent(route.request().url().split('url=')[1] || '');
    if (url.includes('blocked-export')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EXPORTED_CONFIG) });
    }
    return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Could not fetch that link' }) });
  });

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 200)));
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.nav-item', { timeout: 30000 }); // app shell rendered (default tab = Overview)
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 30000 });

  const sectionTitles = () => page.evaluate(() => [...document.querySelectorAll('.section-title')].map((e) => e.textContent.trim()));
  const sectionBox = (label) => page.evaluate((lbl) => {
    const titles = [...document.querySelectorAll('.section-title')];
    const el = titles.find((x) => x.textContent.trim() === lbl);
    if (!el) return null;
    const sec = el.closest('section');
    return sec ? { top: sec.getBoundingClientRect().top } : null;
  }, label);

  // ── 1) Account tab layout: Import & Export ABOVE Session; Danger Zone; delete hidden when anonymous ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(400);
  let titles = await sectionTitles();
  t(titles.includes('Import & Export'), 'Import & Export section exists in the Account tab');
  t(titles.includes('Danger Zone'), 'Danger Zone section exists');
  const ieTop = await sectionBox('Import & Export');
  const dzTop = await sectionBox('Danger Zone');
  const sesTop = await sectionBox('Session');
  t(ieTop && sesTop && ieTop.top < sesTop.top, 'Import & Export renders ABOVE the Session section');
  t(dzTop && ieTop && dzTop.top >= ieTop.top, 'Danger Zone renders AFTER Import & Export (reference order)');
  const delBtnCount = await page.locator('button:has-text("Delete account")').count();
  t(delBtnCount === 0, 'anonymous user sees NO permanently-delete row');
  const resetBtn = page.locator('button:has-text("Reset")').first();
  t(await resetBtn.count() === 1, 'anonymous user sees the Reset row (Reset is for EVERY user)');

  // ── 2) Export with the DEFAULT switch (Task 270: keys INCLUDED unless excluded) ──
  // Re-pinned to the Task-270 contract (the pre-270 pin asserted default ON;
  // the user's Task-270 order flipped it: "export includes ALL kinds of API
  // keys, and only when the Exclude-API-keys toggle is ON must no key ship").
  const toggleOn = await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').getAttribute('aria-checked');
  t(toggleOn === 'false', 'the exclude-API-keys switch defaults OFF (Task 270: keys export unless excluded)');
  const [dl1] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('button:has-text("Export configuration")').first().click(),
  ]);
  const exportPath1 = await dl1.path();
  const fs = await import('node:fs');
  const ex1 = JSON.parse(fs.readFileSync(exportPath1, 'utf8'));
  t(ex1.version && ex1.exportedAt && ex1.config && ex1.metadata, 'export shape: { version, exportedAt, config, metadata }');
  t(ex1.metadata.apiKeysExcluded === false, 'default export → metadata.apiKeysExcluded = false (keys included)');
  t(ex1.config.sync_id === undefined, 'export strips sync_id');
  t(Array.isArray(ex1.config.local_versions), 'export carries the local_versions library');

  // ── 3) Export with the switch ON (exclude — the Task-270 strip contract) ──
  await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').click();
  await page.waitForTimeout(150);
  const [dl2] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('button:has-text("Export configuration")').first().click(),
  ]);
  const ex2 = JSON.parse(fs.readFileSync(await dl2.path(), 'utf8'));
  t(ex2.metadata.apiKeysExcluded === true, 'exclude ON → metadata.apiKeysExcluded = true');
  // (the include-path key assertion runs after the file import below — the
  // draft holds no API keys until an import stashes some)

  // ── 4) Import from FILE (Task 346: ref-mounted input, one pick applies) ──
  // Re-pinned to the Task-346 shape: the opener is a styled button, the real
  // <input type=file> is ref-mounted in the DOM (the old detached-input build
  // dropped the first iOS pick). Drive the input directly — the filechooser
  // event is a chooser-opening detail, not the contract; ONE pick applying is.
  const impexFile = page.locator('section:has(.section-title:text-is("Import & Export")) input[type="file"]');
  t(await impexFile.count() === 1, 'Task 346: the import file input is ref-mounted in the DOM (impex card)');
  await impexFile.setInputFiles({
    name: 'phoenix-config-test.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(EXPORTED_CONFIG)),
  });
  await page.waitForTimeout(900);
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForTimeout(300);
  const anikageSel = await page.locator('.provider-card.is-selected:has(.provider-name:text("AniKage"))').count();
  const cineSel = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(anikageSel === 1 && cineSel === 0, 'file import applied the imported source selection (AniKage on, CineWave off)');
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(300);
  const impChip = await page.locator('strong:text-is("ImportedV")').count();
  t(impChip >= 1, 'file import restored the config version (ImportedV card)');
  const impStatus = await page.locator('p[role="status"]').first().textContent().catch(() => '');
  t(/Imported from the file/.test(impStatus || ''), `import status line explains what happened (got: ${(impStatus || '').slice(0, 60)})`);

  // hide with the imported activated marker — the Task 236 gate must keep the follow silent
  const libBeforeHide = libraryCalls.length;
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  t(libraryCalls.length === libBeforeHide, 'import never arms the version-follow (no library PUT on hide)');

  // ── 4b) API-key round-trip: the imported keys ride re-exports by switch ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(250);
  // ensure the switch is ON (step 3 left it OFF)
  const curState = await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').getAttribute('aria-checked');
  if (curState !== 'true') { await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').click(); await page.waitForTimeout(150); }
  const [dl3] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('button:has-text("Export configuration")').first().click(),
  ]);
  const ex3 = JSON.parse(fs.readFileSync(await dl3.path(), 'utf8'));
  t(ex3.config.tmdb_api_key === undefined, 'imported API keys are EXCLUDED from the export while the switch is ON');
  await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').click();
  await page.waitForTimeout(150);
  const [dl4] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('button:has-text("Export configuration")').first().click(),
  ]);
  const ex4 = JSON.parse(fs.readFileSync(await dl4.path(), 'utf8'));
  t(ex4.config.tmdb_api_key === 'sk-test-abc123', 'imported API keys are INCLUDED with the switch OFF (round-trip works)');
  await page.locator('button[role="switch"][aria-label="Exclude API keys from export"]').click();
  await page.waitForTimeout(150);

  // ── 5) Import from CONFIGURATION URL (direct fetch) ──
  await page.locator('#impex-url-input').fill(`${BASE}/hosted-export/phoenix-config.json`);
  await page.locator('button:has-text("Fetch")').first().click();
  await page.waitForTimeout(900);
  const urlStatus = await page.locator('p[role="status"]').first().textContent().catch(() => '');
  t(/Imported from the configuration URL/.test(urlStatus || ''), `URL import applied (status: ${(urlStatus || '').slice(0, 60)})`);
  t((await page.locator('#impex-url-input').inputValue()) === '', 'the URL box clears after a successful fetch');

  // ── 6) Import from URL through the CORS-fallback proxy ──
  await page.locator('#impex-url-input').fill(`${BASE}/blocked-export/phoenix-config.json`);
  await page.locator('button:has-text("Fetch")').first().click();
  await page.waitForTimeout(1200);
  const proxyStatus = await page.locator('p[role="status"]').first().textContent().catch(() => '');
  t(/Imported from the configuration URL/.test(proxyStatus || ''), 'CORS-blocked link falls back to /api/proxy-config and imports');

  // ── 7) Reset to defaults (confirm-gated, every user) ──
  await page.locator('button:has-text("Reset")').first().click();
  await page.waitForTimeout(300);
  const resetModal = await page.locator('#reset-modal-title').count();
  t(resetModal === 1, 'Reset opens the confirmation modal');
  const resetModalText = await page.locator('.install-modal:has(#reset-modal-title)').textContent();
  t(/cannot be undone/.test(resetModalText || ''), 'reset modal carries the cannot-be-undone warning');
  // Cancel keeps everything
  await page.locator('.install-modal:has(#reset-modal-title) .install-modal-actions button:has-text("Cancel")').click();
  await page.waitForTimeout(200);
  t((await page.locator('strong:text-is("ImportedV")').count()) >= 1, 'cancel keeps the imported versions');
  // Proceed resets
  await page.locator('button:has-text("Reset")').first().click();
  await page.waitForTimeout(250);
  await page.locator('.install-modal:has(#reset-modal-title) button:has-text("Reset to defaults")').click();
  await page.waitForTimeout(500);
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForTimeout(300);
  const cineAfterReset = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineAfterReset === 1, 'reset returns every source to the default (all-on — CineWave selected)');
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(250);
  t((await page.locator('strong:text-is("ImportedV")').count()) === 0, 'reset clears the config versions');

  // ── 8) Permanently delete account (signed-in only, double confirm) ──
  t((await page.locator('button:has-text("Delete account")').count()) === 0, 'signed-out user still sees NO delete row');
  // Sign in through the gear deep link (uuid locked, same modal as the app flow).
  await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(600);
  t(signedIn, 'signed in for the delete flow');
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(300);
  t((await page.locator('button:has-text("Delete account")').count()) === 1, 'signed-in user sees the permanently-delete row');
  await page.locator('button:has-text("Delete account")').click();
  await page.waitForTimeout(300);
  t((await page.locator('#delete-pw-modal-title').count()) === 1, 'delete asks for the password first');
  // wrong password → 401 surfaced, back to the password step (honest recovery)
  await page.fill('#delete-pw-input', 'wrong-password');
  await page.locator('.install-modal:has(#delete-pw-modal-title) button:has-text("Confirm password")').click();
  await page.waitForTimeout(300);
  await page.locator('.install-modal:has(#delete-final-modal-title) button:has-text("Delete all data")').click();
  await page.waitForTimeout(900);
  t(deleteCalls.length === 1 && deleteCalls[0].password === 'wrong-password', 'the DELETE call fired with the entered password');
  t((await page.locator('#delete-pw-modal-title').count()) === 1, 'a rejected delete returns to the password step (no dead end)');
  t((await page.locator('p[role="status"]').first().textContent().catch(() => '') || '').includes('Invalid UUID or password'), 'wrong password surfaces the server error honestly');
  // correct password → final warning → proceed
  await page.fill('#delete-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#delete-pw-modal-title) button:has-text("Confirm password")').click();
  await page.waitForTimeout(250);
  t((await page.locator('#delete-final-modal-title').count()) === 1, 'correct password opens the final WARNING modal');
  const finalText = await page.locator('.install-modal:has(#delete-final-modal-title)').textContent();
  t(/CANNOT be undone/.test(finalText || '') && /config version/.test(finalText || ''), 'final warning lists what dies (account, configuration, versions)');
  await page.locator('.install-modal:has(#delete-final-modal-title) button:has-text("Delete all data")').click();
  await page.waitForTimeout(900);
  t(deleteCalls.length === 2 && deleteCalls[1].password === PASSWORD, 'the DELETE call fired again with the correct password');
  const statusTxt = await page.evaluate(() => {
    const title = [...document.querySelectorAll('.section-title')].find((e) => e.textContent.trim() === 'Session');
    return title ? title.closest('section').textContent : '';
  });
  t(/Draft \(not saved\)/.test(statusTxt), 'after deletion the page is signed out (Status: Draft)');
  const savedAccounts = await page.evaluate(() => JSON.parse(localStorage.getItem('phoenix-saved-accounts') || '[]'));
  t(!savedAccounts.some((e) => e.uuid === UUID), 'the deleted uuid left the browser saved-accounts registry');

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 500));
  fail++;
  try { await browser.close(); } catch {}
}
console.log(`task237_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
