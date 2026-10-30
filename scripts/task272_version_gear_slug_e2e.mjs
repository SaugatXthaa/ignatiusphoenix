#!/usr/bin/env node
// Task 272 — the SLUG-form version gear identity (user: "Now its not showing
// activated for i logged in using movies/series gear icon and its not showing
// activated in version config. Fix it i use any if the config versions gear
// icon and logged in then show activated after actually activating in config
// version.").
//
// ROOT CAUSE (probe first): addons installed BEFORE the Task 232 ?version=
// stamp carry the Task 226-era gear configURL /stremio/<uuid>-<slug>/configure.
// The server rewrites that path INTERNALLY (it appends ?version=<slug> to
// req.url only — src/index.js versionInstallMiddleware), so the BROWSER URL
// keeps the slug form with NO query. configure.js therefore sees
// urlVersionParam = null while its urlConfigUuid regex STRIPS the slug — and
// the Task 271 main-gear guard (uuid === urlConfigUuid, no version param)
// misreads EVERY old-form version gear as the MAIN addon's gear: the durable
// Activated marker is stripped from the restore, the marker/hint paths stay
// dormant, and the login lands on the MAIN configuration with no "Activated ✓"
// anywhere. Exactly the user's report.
//
// CONTRACT UNDER TEST:
//   D. SLUG gear   /stremio/<uuid>-<label-slug>/configure → THAT version
//      activates (Activated ✓ badge on its card, its snapshot is the draft,
//      honest "Opened from" note). Same identity semantics as the ?version=
//      deep link — the gear names its own addon.
//   D2. Same with the version ID as the path slug (dashboard-emitted ids also
//      ride the slug slot on Task 226/231-era links).
//   E. UNKNOWN slug → honest degrade note, no activation, the durable marker
//      badge still shows (the plain-restore truth), the draft stays MAIN.
//   Parity (must stay green from Task 271/232/240):
//   A. MAIN gear /stremio/<uuid>/configure → MAIN config, NO badge.
//   B. ?version=<id> gear → that version activates.
//   C. Plain /configure login → the durable marker reactivates for real.
//
// Modes:
//   default        — hermetic: mocked API routes, needs any booted server
//                    (static assets only). Run: BASE=http://localhost:7162 node scripts/task272_version_gear_slug_e2e.mjs
//   LIVE=1         — real endpoints + real probe account (prod E2E):
//                    LIVE=1 BASE=https://ignatiusphoenix-r82q.onrender.com node scripts/task272_version_gear_slug_e2e.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:7162';
const LIVE = process.env.LIVE === '1';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

// ── Section 0: static contract (the slug-aware guard lives in configure.js) ──
console.log('══ 0. static contract — the slug-aware gear guard lives in configure.js ══');
const src = readFileSync(join(ROOT, 'public', 'configure.js'), 'utf8');
t(/const urlGearSlug = \(\(\) =>/.test(src), 'the path slug (Task 226-era gear form) is parsed from window.location.pathname');
t(/const mainGearDeepLink = Boolean\(urlConfigUuid\) && !urlVersionParam && !urlGearSlug && uuid === urlConfigUuid;/.test(src),
  'mainGearDeepLink EXCLUDES slug-form paths (a slug gear is a version addon, never the main gear)');
t(/useRef\(urlVersionParam \|\| urlGearSlug \|\| null\)/.test(src),
  'the version-activation deep link is seeded from the ?version= param OR the path slug');
t(/pendingMarkerReactivateRef\.current = \(!urlVersionParam && !urlGearSlug && !mainGearDeepLink && restoredMarker\) \? restoredMarker : null;/.test(src),
  'the Task 240 marker reactivation stays dormant while a slug deep link is pending');
t(/pendingHintActivateRef\.current = \(!urlVersionParam && !urlGearSlug && !mainGearDeepLink\) \? Date\.now\(\) : null;/.test(src),
  'the Task 241 add-gesture hint stays dormant while a slug deep link is pending');

// ── Shared fixtures ─────────────────────────────────────────────────────────
const UUID = LIVE ? null : '2720b111-2222-4333-8444-5555666677bb';
const V = { test: LIVE ? `v272live${Date.now().toString(36)}t` : 'vtest272u1', aio: LIVE ? `v272live${Date.now().toString(36)}a` : 'vaio272u1' };
const PASSWORD = 'task272-e2e-pw';

const TEST_SNAPSHOT = {
  source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_itachi: 'on',
  source_cinewave: 'off', source_vegamovies: 'off',
  res_1080: 'on', max_timeout: 6, sync_id: V.test,
  formatter_name: 'AnimeFormat', formatter_description: '{stream.source} anime',
};
const MAIN_CONFIG = {
  sync_id: 'u' + '2720b1112222433384445555666677bb',
  res_1080: 'on', max_timeout: 45,
  source_cinewave: 'on', source_vegamovies: 'on', source_anikage: 'on',
  source_animo: 'off', source_hianime: 'off', source_itachi: 'off',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-10T00:00:00.000Z', config: TEST_SNAPSHOT },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-10T00:00:00.000Z', config: {
      source_cinewave: 'on', source_vegamovies: 'on', res_1080: 'on', max_timeout: 45, sync_id: V.aio } },
  ],
  activated_version_id: V.test, // the durable marker — names Test
};

// LIVE mode: real probe account with the same shape (task271 pattern).
let liveUuid = null, livePw = null;
if (LIVE) {
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const all = reg.map((p) => p.id);
  const mainCfg = {
    max_timeout: 45, formatter_name: '{stream.title}', formatter_description: '{stream.description}',
    activated_version_id: V.test,
    local_versions: [
      { id: V.test, label: 'Test', createdAt: new Date().toISOString(), config: TEST_SNAPSHOT },
      { id: V.aio, label: 'AIO', createdAt: new Date().toISOString(), config: {
        source_cinewave: 'on', source_vegamovies: 'on', res_1080: 'on', max_timeout: 45, sync_id: V.aio } },
    ],
  };
  for (const p of all) mainCfg[`source_${p}`] = 'on';
  mainCfg[`source_animo`] = 'off'; mainCfg[`source_hianime`] = 'off'; mainCfg[`source_itachi`] = 'off';
  const saveJ = await (await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: mainCfg, password: PASSWORD }),
  })).json();
  liveUuid = saveJ.userUUID; livePw = PASSWORD;
  t(Boolean(liveUuid), 'LIVE: probe account created', JSON.stringify(saveJ).slice(0, 120));
  if (!liveUuid) { console.log(`task272_version_gear_slug_e2e: ${pass} pass / ${fail} fail`); process.exit(1); }
}

const ACC = () => LIVE ? liveUuid : UUID;
const PW = () => LIVE ? livePw : PASSWORD;

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const libraryPuts = [];

  if (!LIVE) {
    // Hermetic mocks — the same shape task271 uses.
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, versions: {}, manifests: {} }),
    }));
    await context.route(`**/api/config/library/${UUID}`, async (route) => {
      try { libraryPuts.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryPuts.push(null); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1772720000000 + libraryPuts.length }) });
    });
    await context.route(new RegExp(`/api/config/${V.test}$`), (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }),
    }));
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1772720001000 }),
    }));
  }

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));

  const gearLogin = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
    const locked = await page.locator('#login-uuid-input').inputValue();
    await page.fill('#login-pw-input', PW());
    await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
    await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
    await page.waitForTimeout(3000); // let the deep-link/marker/hint effects land
    return locked;
  };
  const plainLogin = async () => {
    await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('button[aria-label*="Log in"]').first().click();
    await page.waitForSelector('#login-uuid-input', { timeout: 30000 });
    await page.fill('#login-uuid-input', ACC());
    await page.fill('#login-pw-input', PW());
    await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
    await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 20000 });
    await page.waitForTimeout(3000);
  };
  const accountBadge = async () => {
    await page.locator('button.nav-item:has(span:text("Account"))').click();
    await page.waitForTimeout(900);
    return await page.locator('button:has-text("Activated ✓")').count();
  };
  // Task 272: the deep-link note (versionNote) renders on the ACCOUNT tab's
  // Snapshots card — read text + badge in one visit (inside the note's 8s
  // auto-clear window).
  const accountState = async () => {
    await page.locator('button.nav-item:has(span:text("Account"))').click();
    await page.waitForTimeout(900);
    const text = await page.evaluate(() => document.body.innerText);
    const badge = await page.locator('button:has-text("Activated ✓")').count();
    return { text, badge };
  };
  const sourcesSel = async () => {
    await page.locator('button.nav-item:has(span:text("Sources"))').click();
    await page.waitForSelector('.provider-card', { timeout: 15000 });
    const cine = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
    const total = await page.locator('.provider-card.is-selected').count();
    return { cine, total };
  };

  // ══ D. SLUG-form version gear → THAT version activates (THE FIX) ══
  console.log('══ D. slug gear /stremio/<uuid>-test/configure → Test activates ══');
  const lockedD = await gearLogin(`${BASE}/stremio/${ACC()}-test/configure`);
  t(lockedD === ACC(), 'D: the login dialog opened with the slug-stripped uuid locked', `got "${lockedD}"`);
  const accD = await accountState();
  t(/Opened from the "Test" addon/.test(accD.text), 'D: the honest deep-link note fired for the slug-resolved version');
  t(!/your MAIN configuration is active/.test(accD.text), 'D: the login did NOT land on the main-gear identity (no main-gear note)');
  t(accD.badge === 1, `D: exactly one card shows "Activated ✓" (Test, via its slug) — got ${accD.badge}`);
  const selD = await sourcesSel();
  t(selD.cine === 0 && selD.total === 4, `D: the Test snapshot (4 anime, no CineWave) is the draft — got cine=${selD.cine} total=${selD.total}`);
  t(libraryPuts.length === 0, `D: the activation wrote no library PUT (marker persistence stays a save-time gesture) — got ${libraryPuts.length}`);

  // ══ D2. SLUG form carrying the version ID ══
  console.log('══ D2. slug gear /stremio/<uuid>-<versionId>/configure → Test activates ══');
  await gearLogin(`${BASE}/stremio/${ACC()}-${V.test}/configure`);
  const accD2 = await accountState();
  t(/Opened from the "Test" addon/.test(accD2.text), 'D2: the version id in the slug slot resolves too');
  t(accD2.badge === 1, `D2: the Test card shows "Activated ✓" — got ${accD2.badge}`);
  const selD2 = await sourcesSel();
  t(selD2.cine === 0 && selD2.total === 4, `D2: the Test snapshot is the draft — got cine=${selD2.cine} total=${selD2.total}`);

  // ══ E. UNKNOWN slug → honest degrade, no activation ══
  console.log('══ E. slug gear with an unknown slug → honest degrade ══');
  await gearLogin(`${BASE}/stremio/${ACC()}-ghost/configure`);
  const accE = await accountState();
  t(/doesn't match a saved version/.test(accE.text), 'E: the honest unknown-slug note fired');
  t(accE.badge === 1, `E: the durable marker badge still shows (plain-restore truth) — got ${accE.badge}`);
  const selE = await sourcesSel();
  t(selE.cine === 1, `E: the draft stays the MAIN config (no fake activation) — got cine=${selE.cine}`);

  // ══ A. MAIN gear parity (Task 271 must survive) ══
  console.log('══ A. main gear /stremio/<uuid>/configure → MAIN config (Task 271 parity) ══');
  await gearLogin(`${BASE}/stremio/${ACC()}/configure`);
  const bodyA = await page.evaluate(() => document.body.innerText);
  t(/your MAIN configuration is active/.test(bodyA), 'A: the main-gear note names the MAIN configuration');
  const badgeA = await accountBadge();
  t(badgeA === 0, `A: NO version card shows "Activated ✓" (marker stripped on the main gear) — got ${badgeA}`);
  const selA = await sourcesSel();
  t(selA.cine === 1, `A: the draft is the MAIN config — got cine=${selA.cine}`);

  // ══ B. ?version= gear parity (Task 232 must survive) ══
  console.log('══ B. version gear ?version=<id> → THAT version activates (parity) ══');
  await gearLogin(`${BASE}/stremio/${ACC()}/configure?version=${V.test}`);
  const badgeB = await accountBadge();
  t(badgeB === 1, `B: exactly the Test card shows "Activated ✓" — got ${badgeB}`);
  const selB = await sourcesSel();
  t(selB.cine === 0 && selB.total === 4, `B: the Test snapshot is the draft — got cine=${selB.cine} total=${selB.total}`);

  // ══ C. PLAIN login parity (Task 240 must survive) ══
  console.log('══ C. plain /configure login → the durable marker reactivates (parity) ══');
  await plainLogin();
  const badgeC = await accountBadge();
  t(badgeC === 1, `C: the marker reactivated on the plain login (Test "Activated ✓") — got ${badgeC}`);
  const selC = await sourcesSel();
  t(selC.cine === 0 && selC.total === 4, `C: the Test snapshot is the draft after the plain login — got cine=${selC.cine} total=${selC.total}`);

  await context.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
} finally {
  await browser.close().catch(() => {});
}

if (LIVE && liveUuid) {
  const del = await fetch(`${BASE}/api/config/delete-user/${liveUuid}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: livePw }),
  }).catch(() => null);
  t(del && (del.status === 200 || del.status === 404), 'LIVE: probe account deleted', del ? `code=${del.status}` : 'fetch failed');
}

console.log(`\ntask272_version_gear_slug_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
