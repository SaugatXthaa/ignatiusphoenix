#!/usr/bin/env node
// Task 247 — BROWSER e2e (real Chromium, mock-routed endpoints; the
// task246_browser_e2e pattern): THE USER'S ASK (imgs 5120/5121) — "Also hide
// this as template syntax help in formatter section for account section also."
//
// The formatter editor's long syntax paragraph was collapsed into a one-line
// "Template syntax help" <details> in Task 230 (user img 5095). The Account
// tab's Snapshots card had THREE long help paragraphs rendering as walls of
// text on mobile (img 5120). Task 247 gives them the SAME treatment: one
// collapsed "How config versions work" expander, text kept verbatim.
//
// Proof:
//   1. the Account tab renders the collapsed expander (closed by default);
//   2. the three long paragraph leads are NOT in the visible text (collapsed);
//   3. tapping the summary reveals all three paragraphs (verbatim);
//   4. tapping again re-collapses;
//   5. the FUNCTIONAL account UI is unharmed while collapsed (Save current as
//      new, the version card, Copy link/Install/Activate/Rename/Delete);
//   6. the formatter's OWN "Template syntax help" expander (Task 230) is
//      still present, still collapsed by default, still expands;
//   7. the served dashboard html carries the v=182 buster.
//
// Run: node scripts/task247_browser_e2e.mjs   (boots its own server)

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7460 + Math.floor(Math.random() * 60);
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), 't247br-'));
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const UUID = `247b${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`;
const PW = 'task247-browser-pw';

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

const VID = `v247a${Math.random().toString(36).slice(2, 6)}`;
const VLABEL = 'Anime';
const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) cfg[`source_${p.id}`] = onIds.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) cfg[q] = 'on';
  return cfg;
};
const MAIN_CONFIG = mkCfg(`u${UUID.replace(/-/g, '')}`, ['cinewave']);
MAIN_CONFIG.local_versions = [{ id: VID, label: VLABEL, createdAt: new Date().toISOString(), config: mkCfg(VID, ANIME.slice(0, 2)) }];

const browser = await chromium.launch();
try {
  // 7. the served html carries the SAME buster as public/configure.html
  //    (Task 253: literal v=182 went stale on every bump — Task 250's
  //    version-agnostic freshness rule applied here too)
  const html = await (await fetch(`${BASE}/configure`)).text();
  const htmlBuster = html.match(/configure\.js\?v=[^"]+/)?.[0] || 'no buster';
  const disk = await import('fs');
  const srcHtml = disk.readFileSync('./public/configure.html', 'utf8');
  const diskBuster = srcHtml.match(/configure\.js\?v=[^"]+/)?.[0] || 'no buster';
  t('dashboard html serves the current configure.js buster', htmlBuster === diskBuster && htmlBuster !== 'no buster', `${htmlBuster} vs disk ${diskBuster}`);

  const context = await browser.newContext();
  await context.route(`**/api/config/load/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ success: true, userUUID: UUID, installUrl: `${BASE}/stremio/${UUID}/manifest.json`, config: MAIN_CONFIG }),
  }));
  await context.route(`**/api/config/${VID}`, (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: VID, config: mkCfg(VID, ANIME.slice(0, 2)) }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sid: VID }) });
  });
  await context.route(`**/api/config/library/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, userUUID: UUID, configVersion: 1770004000000 }),
  }));
  await context.route(`**/api/config/update/*`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ configVersion: 1770004000001 }),
  }));
  await context.route(`**/api/install-hints/${UUID}`, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, versions: {}, manifests: {}, trace: {} }),
  }));

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
  await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const dlgUser = await page.locator('.dialog input[type="text"], input[type="text"]').first().inputValue().catch(() => '');
  t('login dialog opens with the uuid locked', dlgUser === UUID, `got "${dlgUser}"`);
  await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
  await page.locator('button:has-text("Load")').first().click();
  await page.waitForTimeout(3000);

  // ── Account tab: the collapsed help expander ──
  await page.locator('nav button:has-text("Account")').first().click();
  await page.waitForTimeout(800);

  const details = page.locator('details:has(summary:text("How config versions work"))');
  t('Account tab renders the "How config versions work" expander', (await details.count()) === 1, `count=${await details.count()}`);
  t('expander is COLLAPSED by default', (await details.count()) === 1 && !(await details.first().evaluate((el) => el.open)));

  const bodyCollapsed = await page.evaluate(() => document.body.innerText);
  t('para 1 (Each version is a full named snapshot…) hidden while collapsed', !bodyCollapsed.includes('Each version is a full named snapshot'));
  t('para 2 (Important when reinstalling…) hidden while collapsed', !bodyCollapsed.includes('Important when reinstalling'));
  t('para 3 (Addon installed earlier…) hidden while collapsed', !bodyCollapsed.includes('Addon installed earlier and its gear lands'));

  // functional UI unharmed while the help is collapsed
  t('"Save current as new" still rendered', (await page.locator('button:has-text("Save current as new")').count()) > 0);
  t('the version card still renders its label', (await page.locator(`strong:text-is("${VLABEL}")`).count()) > 0);
  for (const btn of ['Copy link', 'Install', 'Rename', 'Delete']) {
    t(`card button "${btn}" still rendered`, (await page.locator(`button:has-text("${btn}")`).count()) > 0);
  }
  t('card shows Activate or Activated ✓', (await page.locator('button:has-text("Activate")').count()) > 0);

  // expand → all three paragraphs visible, verbatim
  await details.first().locator('summary').click();
  await page.waitForTimeout(300);
  t('tapping the summary EXPANDS it', await details.first().evaluate((el) => el.open));
  const bodyOpen = await page.evaluate(() => document.body.innerText);
  t('para 1 visible after expanding (verbatim)', bodyOpen.includes('Each version is a full named snapshot'));
  t('para 2 visible after expanding (verbatim)', bodyOpen.includes('Important when reinstalling'));
  t('para 3 visible after expanding (verbatim)', bodyOpen.includes('Addon installed earlier and its gear lands'));

  // collapse again
  await details.first().locator('summary').click();
  await page.waitForTimeout(300);
  t('tapping again RE-COLLAPSES it', !(await details.first().evaluate((el) => el.open)));
  const bodyReCollapsed = await page.evaluate(() => document.body.innerText);
  t('paragraphs hidden again after re-collapse', !bodyReCollapsed.includes('Each version is a full named snapshot'));

  // ── Formatter tab: Task 230's own expander is untouched ──
  await page.locator('nav button:has-text("Formatter")').first().click();
  await page.waitForTimeout(800);
  const fmtDetails = page.locator('details:has(summary:text("Template syntax help"))');
  t('Formatter editor still has its "Template syntax help" expander (Task 230 kept)', (await fmtDetails.count()) === 1, `count=${await fmtDetails.count()}`);
  t('formatter expander is collapsed by default', (await fmtDetails.count()) === 1 && !(await fmtDetails.first().evaluate((el) => el.open)));
  const fmtCollapsed = await page.evaluate(() => document.body.innerText);
  t('formatter syntax wall hidden while collapsed', !fmtCollapsed.includes('Type {debug.jsonf}'));
  await fmtDetails.first().locator('summary').click();
  await page.waitForTimeout(300);
  t('formatter expander expands on tap', await fmtDetails.first().evaluate((el) => el.open));
  const fmtOpen = await page.evaluate(() => document.body.innerText);
  t('formatter syntax wall visible after expanding', fmtOpen.includes('Type {debug.jsonf}'));

  await context.close();
} finally {
  await browser.close().catch(() => {});
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* temp */ }
}

console.log(`\ntask247_browser_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
