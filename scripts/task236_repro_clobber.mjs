// Task 236/240 REPRODUCTION — config versions reset to "default" on saves
// (user: "if i change formatters, or any settings and do save changes again,
// then it will rest to default automatically and automatically changes
// sources from 4 sources to all 74 sources and default formatters" → later:
// "all the config version are just using main configured setting").
//
// THE MECHANISM UNDER TEST (Task 240 contract):
//   A login-restored Activated marker now REACTIVATES for real (the
//   version's own snapshot is applied to the draft — WYSIWYG) and an armed
//   Save targets THE VERSION ONLY (store POST + durable library PUT). The
//   main config is never touched by a version save, so no gesture can ever
//   push the main draft into a version (the Task 236 clobber class is
//   structurally dead), and no version can ever silently inherit the main
//   config again.
//
// Scenario A (was the clobber): plain login → marker reactivates Test →
//   edit → Save → NO update PUT; the version POST + library PUT carry the
//   version's own settings.
// Scenario B (deep link, two saves): gear deep link → Test auto-activates →
//   save → edit → save again → the version keeps its own settings across
//   BOTH saves (never the main config).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
const UUID = '2361a111-2222-4333-8444-5555666677aa';
const V = { test: 'vtest236u1', aio: 'vaio236u1' };
const PASSWORD = 'task236-e2e-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };

// The version's own snapshot: 4 anime sources ONLY (the user's exact setup).
const TEST_SNAPSHOT = {
  source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_itachi: 'on',
  source_cinewave: 'off', source_vegamovies: 'off', source_watchseries: 'off',
  res_1080: 'on', max_timeout: 6, sync_id: V.test,
  subtitles_disabled: 'on', // Task 271: the suite predates the Task 267/268 subtitle save-gate — keep its saves ungated
  formatter_name: 'AnimeFormat', formatter_description: '{stream.source} anime',
};
// The MAIN config: the AIO-style draft (cinewave on, default formatter —
// "all 74 sources and default formatters" from the report).
const MAIN_CONFIG = {
  sync_id: 'u' + UUID.replace(/-/g, ''),
  res_1080: 'on', max_timeout: 45,
  subtitles_disabled: 'on', // Task 271: see above — pre-gate suite, saves must not be gate-blocked
  source_cinewave: 'on', source_vegamovies: 'on', source_anikage: 'on',
  source_animo: 'off', source_hianime: 'off', source_itachi: 'off',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-10T00:00:00.000Z', config: TEST_SNAPSHOT },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-10T00:00:00.000Z', config: {
      source_cinewave: 'on', source_vegamovies: 'on', res_1080: 'on', max_timeout: 45, sync_id: V.aio, subtitles_disabled: 'on' } },
  ],
  activated_version_id: V.test,
};

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const updateCalls = [];
  const storePosts = [];
  const libraryPuts = [];
  let configVersion = 1770002000000;
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
  }));
  await context.route(`**/api/config/library/${UUID}`, async (route) => {
    try { libraryPuts.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryPuts.push(null); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: ++configVersion }) });
  });
  await context.route(new RegExp(`/api/config/${V.test}$`), async (route) => {
    if (route.request().method() === 'POST') {
      try { storePosts.push(JSON.parse(route.request().postData() || '{}')); } catch { storePosts.push(null); }
    }
    // GET returns no config — the WYSIWYG read falls back to the library
    // embed (the same bytes a fresh boot would seed the store with).
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }) });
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
  const toggleSource = async (name) => {
    await page.locator(`.provider-card:has(.provider-name:text-is("${name}"))`).click();
    await page.waitForTimeout(250);
  };
  const saveFromOverview = async () => {
    await page.locator('button.nav-item:has(span:text("Overview"))').click();
    await page.locator('button.primary:has-text("Save")').first().click();
    await page.waitForTimeout(1200);
  };

  // ══ SCENARIO A — plain login: the marker REACTIVATES (Task 240) ══
  // Task 271: /stremio/<uuid>/configure with NO ?version= is now the MAIN
  // addon's gear identity — its login lands on the MAIN config by contract.
  // The Task 240 marker reactivation lives on the PLAIN dashboard login.
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('button[aria-label*="Log in"]').first().click();
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-uuid-input', UUID);
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(1200);

  // the reactivation applied the VERSION's own snapshot — NOT the main draft
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const cineSel = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineSel === 0, 'A: plain login does NOT restore the main draft (CineWave NOT selected)');
  const animeSel = await page.locator('.provider-card.is-selected').count();
  t(animeSel === 4, `A: the marker reactivated — the version's own 4 anime sources are the draft (got ${animeSel})`);

  // the user edits a setting (formatter preset = their "change formatters")
  await page.locator('button.nav-item:has(span:text("Formatter"))').click();
  await page.waitForTimeout(400);
  const presetChip = page.locator('.preset-chip, [class*="preset"]').filter({ hasText: 'Compact' }).first();
  if (await presetChip.count()) { await presetChip.click(); await page.waitForTimeout(300); }
  else { console.log('  (no Compact preset chip found — toggling a source instead)'); await page.locator('button.nav-item:has(span:text("Sources"))').click(); await toggleSource('AniKage'); }

  await saveFromOverview();

  // Task 240: the armed save targets THE VERSION ONLY — the main update
  // route is never called, so the main config can never be stomped by a
  // version edit (and the version can never inherit the main draft).
  t(updateCalls.length === 0, `A: the save NEVER calls the main update route (got ${updateCalls.length})`);
  // Task 242: the activation's WYSIWYG read found NO usable store bytes (the
  // mock returns none — a wiped entry) → the ACTIVATION HEAL publishes the
  // applied (library) bytes once, then the save publishes the edited draft.
  t(storePosts.length === 2, `A: the activation heal + the save each fired one store POST (got ${storePosts.length})`);
  const healPost = storePosts[0];
  t(Boolean(healPost) && healPost.sync_id === V.test && healPost.source_cinewave === 'off' && healPost.source_itachi === 'on' && healPost.formatter_name === 'AnimeFormat',
    'A: the ACTIVATION HEAL published the version\'s own snapshot (the bytes the addon will serve)');
  t(Boolean(healPost) && healPost.auth_uuid === UUID && typeof healPost.auth_password === 'string' && healPost.auth_password.length > 0,
    'A: the heal POST carries the account verification (lands VERIFIED)');
  const sp = storePosts[storePosts.length - 1];
  const anikageOff = sp && sp.source_anikage === 'off';
  t(Boolean(sp) && sp.sync_id === V.test && sp.source_cinewave === 'off' && anikageOff,
    'A: the version POST carries the EDITED version snapshot (cinewave off / anikage toggled off)');
  const spSources = sp ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => sp[k] === 'on').length : -1;
  t(spSources === (anikageOff ? 3 : 4), `A: the version holds exactly its anime set + the edit (got ${spSources})`);
  t(libraryPuts.length === 1, `A: the durable library PUT fired once (got ${libraryPuts.length})`);
  const lib = libraryPuts[0];
  const libTest = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.test) : null;
  t(Boolean(libTest) && libTest.config && libTest.config.source_cinewave === 'off' && libTest.config.source_anikage === 'off',
    'A: the library PUT carries the edited Test snapshot (post-deploy seeds read this)');
  t(Boolean(lib) && lib.activated_version_id === V.test && lib.password === PASSWORD,
    'A: the library PUT keeps the marker and authenticates');
  const libAio = lib && Array.isArray(lib.local_versions) ? lib.local_versions.find((v) => v.id === V.aio) : null;
  t(Boolean(libAio) && libAio.config && libAio.config.source_cinewave === 'on',
    'A: the AIO snapshot rides UNCHANGED (no cross-version bleed)');

  // ══ SCENARIO B — deep link, two in-session saves ══
  storePosts.length = 0; libraryPuts.length = 0;
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.test}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
  await page.fill('#login-pw-input', PASSWORD);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(1200);

  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const testSel = await page.locator('.provider-card.is-selected').count();
  t(testSel === 4, `B: deep-link auto-activation applied the 4-anime Test snapshot (got ${testSel} selected)`);

  // first save — publishes into the version (a REAL edit: Itachi off)
  await toggleSource('Itachi'); // on→off — the draft now differs from the snapshot
  await saveFromOverview();
  t(storePosts.length === 2, `B: the activation heal + the first save published into the version (got ${storePosts.length} store POSTs)`);
  let n2 = storePosts[1] ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => storePosts[1][k] === 'on').length : -1;
  t(n2 === 3, `B: after the first save the version holds the edited anime set (Itachi off — got ${n2})`);

  // second save — the user's exact report: change formatters, save again
  await page.locator('button.nav-item:has(span:text("Playback"))').click();
  await page.waitForTimeout(300);
  const timeoutBtn = page.locator('button:has-text("30s")').first();
  if (await timeoutBtn.count()) { await timeoutBtn.click(); await page.waitForTimeout(300); }
  await saveFromOverview();
  t(updateCalls.length === 0, `B: NEITHER save touched the main config (got ${updateCalls.length} update PUTs)`);
  t(storePosts.length === 3, `B: second save published into the version too (got ${storePosts.length} store POSTs)`);
  n2 = storePosts[2] ? ['source_anikage', 'source_animo', 'source_hianime', 'source_itachi'].filter((k) => storePosts[2][k] === 'on').length : -1;
  t(n2 === 3, `B: after the SECOND save the version STILL holds its own edited set (got ${n2})`);
  const fmt2 = storePosts[2] ? storePosts[2].formatter_name : null;
  t(fmt2 === 'AnimeFormat', `B: the version keeps its own formatter after the second save (got ${JSON.stringify(fmt2)})`);

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
  try { await browser.close(); } catch {}
}
console.log(`task236_repro_clobber: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
