// Task 235 browser e2e — the ACTIVATED version follows the saved draft.
// Real Chromium, real server shell, account endpoints mocked at the network
// layer (the durable bridge itself is prod-verified by task235_prod_verify).
//
// The user's exact flow, with the POISONED durable library their account
// carries (prod-reproduced: the Test addon streamed 54 cinewave-class cards
// while the UI showed 4 anime sources):
//   1. gear deep link ?version=<testId> → locked login → the TEST version
//      auto-activates and its POISONED library copy applies (CineWave etc.
//      selected — exactly what the user's account does today);
//   2. the user fixes the selection (anime-only draft);
//   3. they press the ORDINARY "Save Configuration" (the button they know) —
//      THE FIX: the update payload's library copy of Test is HEALED
//      (anime-only), the version's own store POST fires with the same bytes,
//      a library PUT lands, the card flashes "Saved ✓", and the per-card
//      "Save this change" button disappears (dirty cleared);
//   4. edit-and-close publishes too: a further draft edit + hide (no Save)
//      fires the version store POST + library PUT with the newer snapshot
//      (keepalive path), re-arms on visible, and NEVER calls the full
//      /api/config/update route (Task 196 contract);
//   5. hiding with a clean draft publishes nothing.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2351a111-2222-4333-8444-5555666677aa';
const V = { test: 'vtest235u1', aio: 'vaio235u1' };
const PASSWORD = 'task235-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

// The DURABLE library copy of Test is the poisoned all-sources one (the
// documented pre-234 state of the user's account) — the store does NOT
// exist in this mock (a fresh server boot would re-seed from this copy).
const POISONED_TEST = {
  source_anikage: 'on', source_animo: 'on', source_hianime: 'on',
  source_cinewave: 'on', source_vegamovies: 'on', source_watchseries: 'on',
  source_hdhub4uv2: 'off', source_dexter: 'off',
  res_1080: 'on', max_timeout: 6, sync_id: V.test,
};
const ACCOUNT_CONFIG = {
  sync_id: 'u' + UUID.replace(/-/g, ''),
  res_1080: 'on', max_timeout: 45,
  source_cinewave: 'on', source_anikage: 'on', source_animo: 'on', source_hianime: 'on',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-10T00:00:00.000Z', config: POISONED_TEST },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-10T00:00:00.000Z', config: {
      source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_cinewave: 'on',
      source_vegamovies: 'off', source_watchseries: 'off', source_hdhub4uv2: 'off',
      res_1080: 'on', max_timeout: 6, sync_id: V.aio } },
  ],
  activated_version_id: V.test,
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const libraryCalls = [];
  const storePosts = [];
  const updateCalls = [];
  let configVersion = 1770001000000;
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: ACCOUNT_CONFIG }),
  }));
  await context.route(`**/api/config/library/${UUID}`, async (route) => {
    try { libraryCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryCalls.push(null); }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: ++configVersion }) });
  });
  await context.route(new RegExp(`/api/config/${V.test}$`), async (route) => {
    if (route.request().method() === 'POST') {
      try { storePosts.push(JSON.parse(route.request().postData() || '{}')); } catch { storePosts.push(null); }
    }
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }) });
  });
  await context.route(`**/api/config/update/*`, (route) => {
    try { updateCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { updateCalls.push(null); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: ++configVersion }) });
  });
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }),
  }));

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
  const hide = () => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const show = () => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const cardOf = (label) => page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => ['Activate', 'Activated ✓', 'Saved ✓', 'Save this change'].includes(b.textContent.trim()))) {
          return {
            buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()),
            chips: [...el.querySelectorAll('span')].map((x) => x.textContent.trim()).filter((x) => /^\d+ sources?$/.test(x)),
          };
        }
      }
    }
    return null;
  }, label);
  const toggleSource = async (name) => {
    await page.locator(`.provider-card:has(.provider-name:text-is("${name}"))`).click();
    await page.waitForTimeout(250);
  };

  // ── 1) gear deep link → locked login → the POISONED Test copy applies ──
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.test}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-pw-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(600);

  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const selCount = await page.locator('.provider-card.is-selected').count();
  t(selCount === 6, `poisoned library copy applied on auto-activation (6 selected, got ${selCount})`);
  const cineSelected = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineSelected === 1, 'CineWave IS selected after auto-activation (the user\'s poisoned state reproduced)');

  // ── 2) the user fixes the selection (their "i selected these 4 anime sources") ──
  await toggleSource('CineWave');
  await toggleSource('VegaMovies');
  await toggleSource('WatchSeries');
  const fixedCount = await page.locator('.provider-card.is-selected').count();
  t(fixedCount === 3, `draft fixed to the anime-only whitelist (3 selected, got ${fixedCount})`);

  // ── 3) the ORDINARY Save Configuration heals the durable library ──
  await page.locator('button.nav-item:has(span:text("Overview"))').click();
  await page.locator('button.primary:has-text("Save Configuration")').click();
  await page.waitForTimeout(1500);

  t(updateCalls.length === 1, `the update PUT fired exactly once (got ${updateCalls.length})`);
  const upd = updateCalls[0];
  const updTest = upd && upd.config && Array.isArray(upd.config.local_versions) ? upd.config.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(updTest) && updTest.config && updTest.config.source_cinewave === 'off' && updTest.config.source_anikage === 'on' && updTest.config.source_animo === 'on' && updTest.config.source_hianime === 'on',
    'THE FIX: the SAVE payload\'s library copy of Test is HEALED (anime-only, cinewave off)');
  t(Boolean(updTest) && updTest.config && updTest.config.source_vegamovies === 'off' && updTest.config.source_watchseries === 'off',
    'healed Test snapshot carries explicit off keys for the removed sources');
  t(Boolean(upd) && upd.config && upd.config.source_cinewave === 'off', 'the save payload\'s MAIN settings carry the draft too (normal save semantics)');

  t(storePosts.length >= 1, 'the version\'s own store POST fired (live streams follow immediately)');
  const sp = storePosts[storePosts.length - 1];
  t(Boolean(sp) && sp.source_cinewave === 'off' && sp.source_anikage === 'on' && sp.sync_id === V.test,
    'version store POST carries the healed bytes under the version sync id');

  t(libraryCalls.length >= 1, 'the durable library PUT fired');
  const lib = libraryCalls[libraryCalls.length - 1];
  const libTest = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(libTest) && libTest.config && libTest.config.source_cinewave === 'off' && libTest.config.source_anikage === 'on',
    'library PUT carries the healed Test snapshot (gear activation + post-deploy seeds read this)');
  t(Boolean(lib) && lib.activated_version_id === V.test, 'library PUT keeps the activated marker on Test');
  t(Boolean(lib) && lib.password === PASSWORD, 'library PUT authenticates with the session password');
  const libAio = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.aio) : null;
  t(Boolean(libAio) && libAio.config && libAio.config.source_cinewave === 'on',
    'library PUT carries the AIO snapshot UNCHANGED (no cross-version bleed)');

  // ── 4) visible feedback + dirty gates settle ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  const testCard = await cardOf('Test');
  t(Boolean(testCard) && testCard.buttons.includes('Saved ✓'), 'Test card flashes "Saved ✓" after the follow');
  t(Boolean(testCard) && !testCard.buttons.includes('Save this change'), '"Save this change" is gone (draft == snapshot — dirty cleared)');
  t(Boolean(testCard) && testCard.chips.includes('3 sources'), 'Test card chip now reads "3 sources" (healed library copy)');

  // ── 5) hiding with a CLEAN draft publishes nothing ──
  const libBeforeCleanHide = libraryCalls.length;
  const storeBeforeCleanHide = storePosts.length;
  await hide();
  await page.waitForTimeout(700);
  t(libraryCalls.length === libBeforeCleanHide && storePosts.length === storeBeforeCleanHide,
    'clean-draft hide publishes nothing (no ghost writes)');

  // ── 6) edit-and-close: a further edit + hide (NO Save) still publishes ──
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  await toggleSource('AniKage'); // draft = 2 anime sources now
  const updBeforeHide = updateCalls.length;
  await hide();
  await page.waitForTimeout(900);
  t(updateCalls.length === updBeforeHide, 'hide-publish NEVER calls the full update route (Task 196 kept)');
  t(storePosts.length === storeBeforeCleanHide + 1, 'hide-publish fired the version store POST');
  const sp2 = storePosts[storePosts.length - 1];
  t(Boolean(sp2) && sp2.source_anikage === 'off' && sp2.source_animo === 'on' && sp2.sync_id === V.test,
    'hide-published store POST carries the newer draft (anikage off)');
  t(libraryCalls.length === libBeforeCleanHide + 1, 'hide-publish fired the durable library PUT');
  const lib2 = libraryCalls[libraryCalls.length - 1];
  const lib2Test = lib2 && Array.isArray(lib2.local_versions) ? lib2.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(lib2Test) && lib2Test.config && lib2Test.config.source_anikage === 'off',
    'hide-published library PUT carries the newer Test snapshot');
  t(Boolean(lib2) && lib2.activated_version_id === V.test && lib2.password === PASSWORD,
    'hide-published library PUT is authed and keeps the marker');

  // ── 7) re-arm on visible: another edit publishes again ──
  await show();
  await page.waitForTimeout(300);
  await toggleSource('AniKage'); // back on — draft = 3 anime sources
  const libBeforeRehide = libraryCalls.length;
  const storeBeforeRehide = storePosts.length;
  await hide();
  await page.waitForTimeout(900);
  t(storePosts.length === storeBeforeRehide + 1 && libraryCalls.length === libBeforeRehide + 1,
    'publisher re-arms after visible (second edit-and-close publishes again)');
  const sp3 = storePosts[storePosts.length - 1];
  t(Boolean(sp3) && sp3.source_anikage === 'on', 'second publish carries the re-enabled source');

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
  try { await browser.close(); } catch {}
}
console.log(`task235_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
