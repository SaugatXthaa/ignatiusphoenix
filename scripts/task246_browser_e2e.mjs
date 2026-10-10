#!/usr/bin/env node
// Task 246 — BROWSER e2e (real Chromium, mock-routed endpoints; the
// task238_browser_e2e pattern): THE USER'S ASK — "make it show same
// activated for each config version when open using gear icon to uuid login
// in account section".
//
// For EACH of three config versions (distinct source sets, so no assertion
// can pass blind):
//   1. the gear deep link (the EXACT URL the manifest's configURL advertises:
//      /stremio/<uuid>/configure?version=<id>&label=<slug>) opens the MAIN
//      uuid login (the locked-uuid dialog — the user's standing contract);
//   2. after login the version's OWN snapshot is applied to the draft
//      (Sources tab shows exactly that version's set selected);
//   3. the Account tab shows THAT version's card as "Activated ✓" while the
//      OTHER cards show plain "Activate" — the same behavior for every
//      version;
//   4. a STALE durable marker (pointing at a DIFFERENT version from an older
//      session) does NOT win — the deep link names its own version.
//
// Run: node scripts/task246_browser_e2e.mjs   (boots its own server)

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7460 + Math.floor(Math.random() * 60);
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), 't246br-'));
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const UUID = `246b${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`;
const PW = 'task246-browser-pw';
const slugOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// boot a bare server just to serve the dashboard assets (the API is mocked)
const child = spawn(process.execPath, ['src/index.js'], {
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: join(WORKDIR, 'sync.json'), ADMIN_PANEL_DISABLE: '1' },
  stdio: 'ignore',
});
let up = false;
for (let i = 0; i < 80; i++) { try { const r = await fetch(`${BASE}/sources.json`); if (r.ok) { up = true; break; } } catch { /* booting */ } await new Promise((r) => setTimeout(r, 300)); }
if (!up) { child.kill('SIGKILL'); console.error('FATAL: server did not boot'); process.exit(2); }

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const labelOf = (id) => (REG.find((p) => p.id === id) || {}).name || id;
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id);
const MAIN = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave');

// three versions with DISJOINT source sets (per-version asserts cannot pass blind)
const VERSIONS = [
  { id: `v246a${Math.random().toString(36).slice(2, 6)}`, label: 'Alpha', set: ANIME.slice(0, 2) },
  { id: `v246b${Math.random().toString(36).slice(2, 6)}`, label: 'Beta', set: MAIN.slice(0, 2) },
  { id: `v246g${Math.random().toString(36).slice(2, 6)}`, label: 'Gamma', set: MAIN.slice(2, 4) },
];
const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) cfg[`source_${p.id}`] = onIds.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) cfg[q] = 'on';
  return cfg;
};
const libVersionOf = (v) => ({ id: v.id, label: v.label, createdAt: new Date().toISOString(), config: mkCfg(v.id, v.set) });

const browser = await chromium.launch();
try {
  for (const ver of VERSIONS) {
    console.log(`\n══ gear deep link → "${ver.label}" (${ver.set.map(labelOf).join(' + ')}) ══`);
    const others = VERSIONS.filter((v) => v.id !== ver.id);
    // the durable marker points at the FIRST other version (an older
    // session's activation) — the deep link must still win
    const staleMarker = others[0].id;
    const MAIN_CONFIG = mkCfg(`u${UUID.replace(/-/g, '')}`, ['cinewave']);
    MAIN_CONFIG.local_versions = VERSIONS.map(libVersionOf);
    MAIN_CONFIG.activated_version_id = staleMarker;

    const context = await browser.newContext();
    await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
    }));
    await context.route(`**/api/config/${ver.id}`, (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: ver.id, config: mkCfg(ver.id, ver.set) }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: ver.id }) });
    });
    for (const o of others) {
      await context.route(`**/api/config/${o.id}`, (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: o.id, config: mkCfg(o.id, o.set) }),
      }));
    }
    await context.route(`**/api/config/library/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770004000000 }),
    }));
    await context.route(`**/api/config/update/*`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770004000001 }),
    }));
    await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {} }),
    }));

    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    // the EXACT configURL the version manifest advertises (the gear target)
    const gearUrl = `${BASE}/stremio/${UUID}/configure?version=${ver.id}&label=${slugOf(ver.label)}`;
    await page.goto(gearUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // the MAIN uuid login dialog — uuid locked, only the password asked
    const dlgUser = await page.locator('.dialog input[type="text"], input[type="text"]').first().inputValue().catch(() => '');
    t(`${ver.label}: login dialog opens with the uuid locked`, dlgUser === UUID, `got "${dlgUser}"`);
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(3000); // login restore + deep-link activation + WYSIWYG read

    // Sources tab: EXACTLY this version's set is selected (case-insensitive —
    // the UI capitalizes registry names: "animeflix" renders "AnimeFlix")
    await page.locator('nav button:has-text("Sources")').first().click();
    await page.waitForTimeout(800);
    const selected = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.provider-card.is-selected .provider-name')).map((el) => el.textContent.trim()));
    const eq = (a, b) => a.trim().toLowerCase() === String(b).trim().toLowerCase();
    const wantNames = ver.set.map(labelOf);
    t(`${ver.label}: its OWN sources applied (${wantNames.join(' + ')})`,
      selected.length === ver.set.length && ver.set.every((id) => selected.some((n) => eq(n, labelOf(id)))),
      `selected: ${selected.join(', ') || 'none'}`);
    const foreignNames = others.flatMap((o) => o.set.map(labelOf));
    t(`${ver.label}: no other version's sources leaked into the draft`,
      !selected.some((n) => foreignNames.some((f) => eq(n, f))), `leaked: ${selected.filter((n) => foreignNames.some((f) => eq(n, f))).join(', ') || 'none'}`);
    t(`${ver.label}: CineWave (main config) NOT applied`, !selected.some((n) => eq(n, 'CineWave')), `selected: ${selected.join(', ') || 'none'}`);

    // Account tab: THIS card "Activated ✓", the OTHERS plain "Activate"
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(800);
    const bodyText = await page.evaluate(() => document.body.innerText);
    const i0 = bodyText.indexOf('CONFIG VERSIONS');
    const block = i0 >= 0 ? bodyText.slice(i0, i0 + 4000) : '';
    // each card runs from its label line to the NEXT version's label line —
    // a fixed window truncates before the card's button row
    const cardBlockOf = (label) => {
      const start = block.search(new RegExp(`\\n${label}\\n`));
      if (start < 0) return '';
      const rest = block.slice(start + 1);
      const next = VERSIONS.map((v) => v.label).find((l) => l !== label && new RegExp(`\\n${l}\\n`).test(rest.slice(1)));
      const end = next ? rest.indexOf(`\n${next}\n`) : 1200;
      return rest.slice(0, end > 0 ? end : 1200);
    };
    t(`${ver.label}: its card shows "Activated ✓"`, /Activated ✓/.test(cardBlockOf(ver.label)), cardBlockOf(ver.label).slice(0, 120).replace(/\n/g, ' '));
    for (const o of others) {
      const ob = cardBlockOf(o.label);
      t(`${ver.label} walk: "${o.label}" card shows plain "Activate" (not Activated)`, /(^|\n)\s*Activate\s*(\n|$)/.test(ob) && !/Activated ✓/.test(ob), ob.slice(0, 120).replace(/\n/g, ' '));
    }
    const note = await page.locator(`text=Opened from the "${ver.label}" addon`).count();
    t(`${ver.label}: the deep-link note names THIS version`, note > 0, 'note missing');
    await context.close();
  }
} finally {
  await browser.close().catch(() => {});
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* temp */ }
}

console.log(`\ntask246_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
