#!/usr/bin/env node
// Task 271 — the MAIN addon's gear identity (user: "i opened the gear icon
// from main addon not the configured id … Make sure main addon has its own
// main manifest url that doesn't share with any config version but uses same
// uuid login").
//
// CONTRACT UNDER TEST (three gear/login entry points, one uuid + password):
//   A. MAIN gear  /stremio/<uuid>/configure (NO ?version= — exactly the
//      configURL the main manifest advertises) → the login lands on the MAIN
//      configuration: the durable Activated marker stays a badge-less dormant
//      value, the Task 241 add-gesture hint stays dormant, NO version shows
//      "Activated ✓", and the draft is the MAIN source set. (Before this fix
//      a version installed LATER hijacked the login via BOTH paths.)
//   B. VERSION gear /stremio/<uuid>/configure?version=<id> → that version
//      activates (Task 232/233 parity — unchanged).
//   C. PLAIN login /configure (typed uuid) → the durable marker reactivates
//      for real (Task 240 — unchanged).
//
// Modes:
//   default        — hermetic: mocked API routes, needs any booted server
//                    (static assets only). Run: BASE=http://localhost:7161 node scripts/task271_main_gear_e2e.mjs
//   LIVE=1         — real endpoints + real probe account (prod E2E):
//                    LIVE=1 BASE=https://ignatiusphoenix-r82q.onrender.com node scripts/task271_main_gear_e2e.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:7161';
const LIVE = process.env.LIVE === '1';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

// ── Section 0: static contract (the guard must exist in the served source) ──
console.log('══ 0. static contract — the main-gear guard lives in configure.js ══');
const src = readFileSync(join(ROOT, 'public', 'configure.js'), 'utf8');
// Task 272 migration: the guard is slug-aware now — a slug-bearing path is a
// VERSION addon's gear (Task 226-era form), never the main gear.
t(/const mainGearDeepLink = Boolean\(urlConfigUuid\) && !urlVersionParam && !urlGearSlug && uuid === urlConfigUuid;/.test(src),
  'loadConfiguration computes mainGearDeepLink (uuid-scoped page, no ?version=, NO path slug, login uuid matches)');
t(/const urlGearSlug = \(\(\) =>/.test(src), 'the Task 226-era path slug is parsed (Task 272)');
t(/activated_version_id: null/.test(src), 'the in-memory restore strips the durable marker on the main gear');
t(/pendingMarkerReactivateRef\.current = \(!urlVersionParam && !urlGearSlug && !mainGearDeepLink && restoredMarker\) \? restoredMarker : null;/.test(src),
  'the Task 240 marker reactivation stays dormant on the main gear');
t(/pendingHintActivateRef\.current = \(!urlVersionParam && !urlGearSlug && !mainGearDeepLink\) \? Date\.now\(\) : null;/.test(src),
  'the Task 241 add-gesture hint stays dormant on the main gear');
t(/MAIN configuration is active/.test(src), 'the main-gear login note names the MAIN configuration');

// ── Shared fixtures ─────────────────────────────────────────────────────────
const UUID = LIVE ? null : '2710a111-2222-4333-8444-5555666677aa';
const V = { test: LIVE ? `v271live${Date.now().toString(36)}t` : 'vtest271u1', aio: LIVE ? `v271live${Date.now().toString(36)}a` : 'vaio271u1' };
const PASSWORD = 'task271-e2e-pw';

const TEST_SNAPSHOT = {
  source_anikage: 'on', source_animo: 'on', source_hianime: 'on', source_itachi: 'on',
  source_cinewave: 'off', source_vegamovies: 'off',
  res_1080: 'on', max_timeout: 6, sync_id: V.test,
  formatter_name: 'AnimeFormat', formatter_description: '{stream.source} anime',
};
const MAIN_CONFIG = {
  sync_id: 'u' + '2710a1112222433384445555666677aa',
  res_1080: 'on', max_timeout: 45,
  source_cinewave: 'on', source_vegamovies: 'on', source_anikage: 'on',
  source_animo: 'off', source_hianime: 'off', source_itachi: 'off',
  local_versions: [
    { id: V.test, label: 'Test', createdAt: '2026-10-10T00:00:00.000Z', config: TEST_SNAPSHOT },
    { id: V.aio, label: 'AIO', createdAt: '2026-10-10T00:00:00.000Z', config: {
      source_cinewave: 'on', source_vegamovies: 'on', res_1080: 'on', max_timeout: 45, sync_id: V.aio } },
  ],
  activated_version_id: V.test, // the durable marker — names Test (installed later in the user's repro)
};

// LIVE mode: real probe account with the same shape (task241 pattern).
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
  if (!liveUuid) { console.log(`task271_main_gear_e2e: ${pass} pass / ${fail} fail`); process.exit(1); }
  // The ADD gesture — the app fetching the version's own manifest (fresh stamp).
  await fetch(`${BASE}/stremio/${liveUuid}-${V.test}/manifest.json`).catch(() => {});
}

const ACC = () => LIVE ? liveUuid : UUID;
const PW = () => LIVE ? livePw : PASSWORD;

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const libraryPuts = [];
  const updateCalls = [];

  if (!LIVE) {
    // Hermetic mocks — the same shape task236 uses; the hints mock carries a
    // FRESH unambiguous Test stamp (the "version installed later" signal).
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, versions: {}, manifests: { [V.test]: Date.now() - 2000 } }),
    }));
    await context.route(`**/api/config/library/${UUID}`, async (route) => {
      try { libraryPuts.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryPuts.push(null); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1772710000000 + libraryPuts.length }) });
    });
    await context.route(new RegExp(`/api/config/${V.test}$`), (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }),
    }));
    await context.route(`**/api/config/update/*`, (route) => {
      try { updateCalls.push(JSON.parse(route.request().postData() || '{}')); } catch { updateCalls.push(null); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1772710001000 + updateCalls.length }) });
    });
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
    await page.waitForTimeout(3000); // let the marker/hint effects land (the OLD code activates here)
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
  const sourcesSel = async () => {
    await page.locator('button.nav-item:has(span:text("Sources"))').click();
    await page.waitForSelector('.provider-card', { timeout: 15000 });
    const cine = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
    const total = await page.locator('.provider-card.is-selected').count();
    return { cine, total };
  };

  // ══ A. MAIN gear → the MAIN configuration (THE FIX) ══
  console.log('══ A. main gear /stremio/<uuid>/configure → MAIN config, no version activated ══');
  const lockedUuid = await gearLogin(`${BASE}/stremio/${ACC()}/configure`);
  t(lockedUuid === ACC(), 'A: the login dialog opened with the uuid locked (the gear identity rides the URL)', `got "${lockedUuid}"`);
  const bodyA = await page.evaluate(() => document.body.innerText);
  t(/your MAIN configuration is active/.test(bodyA), 'A: the login note names the MAIN configuration (main-gear identity honored)');
  const badgeA = await accountBadge();
  t(badgeA === 0, `A: NO version card shows "Activated ✓" (the later-installed version did NOT hijack the gear) — got ${badgeA}`);
  const selA = await sourcesSel();
  t(selA.cine === 1, `A: the draft is the MAIN config (CineWave selected) — got ${selA.cine}`);
  t(selA.total >= 2, `A: the main AIO-style source set is the draft (got ${selA.total} selected)`);
  t(!/Your app just installed the/.test(bodyA) && !/Restored your last activated version/.test(bodyA),
    'A: neither the hint note nor the marker note fired');
  t(libraryPuts.length === 0 && updateCalls.length === 0, `A: the login wrote nothing (libraryPuts=${libraryPuts.length}, updates=${updateCalls.length})`);

  // ══ B. VERSION gear parity (unchanged contract) ══
  console.log('══ B. version gear ?version=<id> → THAT version activates (parity) ══');
  await gearLogin(`${BASE}/stremio/${ACC()}/configure?version=${V.test}`);
  const badgeB = await accountBadge();
  t(badgeB === 1, `B: exactly the Test card shows "Activated ✓" — got ${badgeB}`);
  const selB = await sourcesSel();
  t(selB.cine === 0 && selB.total === 4, `B: the Test snapshot (4 anime, no CineWave) is the draft — got cine=${selB.cine} total=${selB.total}`);

  // ══ C. PLAIN login preserves Task 240 (marker reactivates) ══
  console.log('══ C. plain /configure login → the durable marker reactivates (Task 240 kept) ══');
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

console.log(`\ntask271_main_gear_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
