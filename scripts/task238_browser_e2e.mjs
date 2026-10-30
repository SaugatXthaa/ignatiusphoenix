#!/usr/bin/env node
// Task 238 — BROWSER e2e (real Chromium, mock-routed endpoints; the
// task236_repro_clobber pattern): the client-side half of the fix.
//
//   W (WYSIWYG): the gear deep link applies the version's STORE snapshot
//      (what its addon actually serves) — NOT the account library embed —
//      when the two copies diverge. This is the "opened test, got aio" fix.
//   W2 (convergence): after a W-activation the ordinary Save publishes the
//      STORE-derived snapshot into the library PUT (the two copies converge
//      through the natural flow — Task 235/236 machinery, Task 238 baseline).
//   L (label fallback): a DEAD ?version= id with a valid &label= slug still
//      finds the re-created version (delete+re-create class).
//   M (honest miss): a dead id AND a dead label degrade with the honest
//      note and NO activation (the plain login restore stays).
//   A (card Activate rides the same resolver): the store copy wins there too.
//
// Run: BASE=http://localhost:7161 node scripts/task238_browser_e2e.mjs

import { chromium } from 'playwright';

const BASE = process.env.BASE || "http://localhost:7161";
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const UUID = `238b${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`;
const PW = "task238-browser-pw";
const REG = (await (await fetch(`${BASE}/sources.json`)).json()).map((p) => p.id);
const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const id of REG) cfg[`source_${id}`] = onIds.includes(id) ? "on" : "off";
  // the real client buildConfig ALWAYS emits the quality tiers (Task 168)
  for (const q of ["res_480", "res_720", "res_1080", "res_1440", "res_2160"]) cfg[q] = "on";
  return cfg;
};
const V = { test: `v238w${Math.random().toString(36).slice(2, 6)}`, recreated: `v238r${Math.random().toString(36).slice(2, 6)}` };

// Library embed: test version = anikototv+itachi ON (what a login restores).
// Store snapshot: test version = animesdigital+reanime ON (what the addon
// serves). DIVERGED — the whole point of the Task 238 fix.
const libraryTestCfg = mkCfg(V.test, ["anikototv", "itachi"]);
const storeTestCfg = mkCfg(V.test, ["animesdigital", "reanime"]);
const MAIN_CONFIG = mkCfg(`u${UUID.replace(/-/g, "")}`, ["cinewave"]);
MAIN_CONFIG.local_versions = [
  { id: V.test, label: "test", createdAt: new Date().toISOString(), config: libraryTestCfg },
];

const browser = await chromium.launch();
try {
  // ══ Scenario W — WYSIWYG deep-link activation ═══════════════════════════
  console.log("\n══ W: gear deep link applies the STORE snapshot ══");
  {
    let libraryPuts = [];
    const context = await browser.newContext();
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/config/${V.test}`, (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test, config: storeTestCfg }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test }) });
    });
    await context.route(`**/api/config/library/${UUID}`, async (route) => {
      try { libraryPuts.push(JSON.parse(route.request().postData() || '{}')); } catch { libraryPuts.push(null); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770003000000 + libraryPuts.length }) });
    });
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770003000099 }) }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }) }));

    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.test}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(2500);

    // Task 238's REAL assert: WHICH sources are selected — the STORE copy's
    // (AnimesDigital + ReAnime), NOT the library embed's (AnikotoTV + Itachi).
    // Both copies carry exactly 2 sources, so a count assert would be blind.
    await page.locator('nav button:has-text("Sources")').first().click();
    await page.waitForTimeout(700);
    const selectedNames = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.provider-card.is-selected .provider-name')).map((el) => el.textContent.trim()));
    t(selectedNames.includes('AnimesDigital') && selectedNames.includes('ReAnime') && selectedNames.length === 2,
      `W: STORE snapshot applied (selected: ${selectedNames.join(', ') || 'none'})`);
    t(!selectedNames.includes('AnikotoTV') && !selectedNames.includes('Itachi'),
      'W: library embed NOT applied (no AnikotoTV/Itachi)');

    // account tab: the note + the test card show Activated ✓
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(600);
    const note = await page.locator('text=Opened from the "test" addon').count();
    t(note > 0, 'W: deep-link note names the activated version (Account tab)');
    const cardText = await page.evaluate(() => document.body.innerText).then((txt) => {
      const i = txt.indexOf('CONFIG VERSIONS');
      // Task 239: the section gained a second help paragraph (the one-time
      // addon-update note) — widen the window so the card text stays in it.
      return txt.slice(i, i + 2400);
    });
    t(/test[\s\S]{0,200}Activated ✓/.test(cardText), 'W: test card shows Activated ✓');

    // ══ W2: the ordinary Save publishes the STORE-derived snapshot ══
    await page.locator('nav button:has-text("Overview")').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Save")').first().click(); // Task 240: armed label is Save into "<label>"
    await page.waitForTimeout(400);
    // create-password dialog → fill pw + confirm
    const pwInputs = page.locator('.dialog input[type="password"]');
    const n = await pwInputs.count();
    if (n >= 2) {
      await pwInputs.nth(0).fill(PW);
      await pwInputs.nth(1).fill(PW);
      await page.locator('.dialog button:has-text("Save")').first().click();
      await page.waitForTimeout(2000);
    }
    const updatePut = libraryPuts[libraryPuts.length - 1];
    // the Save's follow library PUT (if the draft diverges from the library
    // embed — it does: store ≠ library) must carry the STORE sources
    const putVersions = updatePut?.local_versions || [];
    const putTest = putVersions.find((v) => v.id === V.test);
    const onInPut = Object.entries(putTest?.config || {}).filter(([k, v2]) => k.startsWith('source_') && v2 === 'on').map(([k]) => k).sort().join(',');
    t(onInPut === 'source_animesdigital,source_reanime', 'W2: Save published the STORE-derived snapshot into the library PUT', onInPut);
    await context.close();
  }

  // ══ Scenario L — dead id + valid label still resolves ═══════════════════
  console.log("\n══ L: dead ?version= id + &label= finds the re-created version ══");
  {
    const recreatedLibrary = mkCfg(V.recreated, ["itachi"]);
    const recreatedStore = mkCfg(V.recreated, ["reanime"]);
    const libCfg = JSON.parse(JSON.stringify(MAIN_CONFIG));
    libCfg.local_versions = [{ id: V.recreated, label: "test", createdAt: new Date().toISOString(), config: recreatedLibrary }];
    const context = await browser.newContext();
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: libCfg }),
    }));
    await context.route(`**/api/config/${V.recreated}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.recreated, config: recreatedStore }),
    }));
    await context.route(`**/api/config/library/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770003000500 }) }));
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770003000501 }) }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }) }));

    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    // DEAD id (an old install's link), LIVE label
    await page.goto(`${BASE}/stremio/${UUID}/configure?version=vdeaddeaddead&label=test`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(2500);
    await page.locator('nav button:has-text("Sources")').first().click();
    await page.waitForTimeout(700);
    const selL = await page.evaluate(() => Array.from(document.querySelectorAll('.provider-card.is-selected .provider-name')).map((el) => el.textContent.trim()));
    t(selL.length === 1 && selL[0] === 'ReAnime', `L: re-created version found by label, STORE copy applied (selected: ${selL.join(', ') || 'none'})`);
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(600);
    const noteL = await page.locator('text=Opened from the "test" addon').count();
    t(noteL > 0, 'L: deep-link note names the re-created version');
    await context.close();
  }

  // ══ Scenario M — dead id + dead label degrades honestly ═════════════════
  console.log("\n══ M: unresolvable deep link degrades with the honest note ══");
  {
    const context = await browser.newContext();
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/config/library/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770003000600 }) }));
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770003000601 }) }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }) }));

    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    await page.goto(`${BASE}/stremio/${UUID}/configure?version=vdeaddeaddead&label=nonexistent`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(2500);
    await page.locator('nav button:has-text("Sources")').first().click();
    await page.waitForTimeout(700);
    const selM = await page.evaluate(() => Array.from(document.querySelectorAll('.provider-card.is-selected .provider-name')).map((el) => el.textContent.trim()));
    t(selM.length === 1 && selM[0] === 'CineWave', `M: NO activation — the plain login restore stays (main config, selected: ${selM.join(', ') || 'none'})`);
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(600);
    const noteM = await page.locator("text=doesn't match a saved version").count();
    t(noteM > 0, 'M: the honest note is shown');
    await context.close();
  }

  // ══ Scenario A — the card's Activate rides the same resolver ════════════
  console.log("\n══ A: card Activate applies the STORE snapshot too ══");
  {
    const context = await browser.newContext();
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/config/${V.test}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: V.test, config: storeTestCfg }),
    }));
    await context.route(`**/api/config/library/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770003000700 }) }));
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770003000701 }) }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }) }));

    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('button[aria-label*="Log in"]').first().click();
    await page.waitForTimeout(500);
    // the plain page's dialog opens with EMPTY fields (no gear UUID lock)
    await page.locator('input[type="text"]').first().fill(UUID);
    await page.locator('input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(2000);
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(600);
    await page.locator('button:has-text("Activate")').first().click();
    await page.waitForTimeout(1800);
    await page.locator('nav button:has-text("Sources")').first().click();
    await page.waitForTimeout(700);
    const selA = await page.evaluate(() => Array.from(document.querySelectorAll('.provider-card.is-selected .provider-name')).map((el) => el.textContent.trim()));
    t(selA.length === 2 && selA.includes('AnimesDigital') && selA.includes('ReAnime'), `A: Activate applied the STORE copy (selected: ${selA.join(', ') || 'none'})`);
    await context.close();
  }
} finally {
  await browser.close();
}

console.log(`\ntask238_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
