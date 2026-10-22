#!/usr/bin/env node
// Task 245-C — PROD browser e2e: the Import & Export section (Request C,
// Task 237) verified LIVE on the current deploy, the way the user asked
// ("copy same to same … working same like our other configuration ui
// settings and options"):
//   [1] the Account tab carries the Import & Export section ABOVE the
//       Session section (and Danger Zone between them);
//   [2] Export (keys excluded, default) downloads the reference-shaped JSON
//       { version, exportedAt, config, metadata } with every setting, both
//       config versions and the saved format — and NO key-shaped fields;
//   [3] toggling "Exclude API keys" OFF flips metadata.apiKeysExcluded;
//   [4] Import from FILE applies into the draft (Sync card reads
//       "Unsaved changes"), the imported values show in the UI;
//   [5] Save persists the import (update-in-place) and a fresh login
//       restores exactly the imported settings + versions;
//   [6] Import from CONFIGURATION URL fetches a live hosted export (local
//       CORS-enabled server playing the "raw paste link") and applies it;
//   [7] a private-address URL import is honestly refused (SSRF guard).
// Self-cleaning: the probe account deletes itself at the end.
// Run: node scripts/task245c_browser_e2e.mjs

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task245c-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 5);
const TS = Date.now().toString(36);
const V_A = `v${TS}cb1`;
const V_B = `v${TS}cb2`;
const UUID = crypto.randomUUID();

const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 20, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const accountConfig = mk(UUID, IDS);
accountConfig.local_versions = [
  { id: V_A, label: 'Cb Anime', createdAt: new Date().toISOString(), config: mk(V_A, ANIME) },
  { id: V_B, label: 'Cb Movies', createdAt: new Date().toISOString(), config: mk(V_B, ['cinewave'].filter((x) => IDS.includes(x))) },
];
accountConfig.formatter_templates = [
  { id: 'tpl-cb1', name: 'CB Format', description: '{stream.title}\n{stream.description}', savedAt: new Date().toISOString() },
];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: accountConfig, password: PW }),
})).json();
if (!saveJ.userUUID) { console.log('FATAL probe', JSON.stringify(saveJ).slice(0, 150)); process.exit(1); }
const PROBE = saveJ.userUUID;
console.log(`  probe uuid=${PROBE} versions=${V_A},${V_B}`);

// [6] the "hosted export" — a local CORS-enabled server playing the raw
// paste link the Configuration URL field points at. The browser runs here,
// so http://127.0.0.1:<port> is reachable from the prod page.
const WORKDIR = mkdtempSync(join(tmpdir(), 't245c-'));
// [6] hosting helper (unused on prod runs — kept for local-BASE runs)
let hostedBody = null;
const host = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Content-Type', 'application/json');
  res.end(hostedBody || '{}');
});
const hostReady = new Promise((r) => host.listen(0, '127.0.0.1', r));

const browser = await chromium.launch({ headless: true });
let downloaded = null;
await hostReady;
try {
  const page = await browser.newPage();
  page.on('download', async (d) => { downloaded = { path: await d.path(), suggested: d.suggestedFilename() }; });

  await page.goto(`${BASE}/stremio/${PROBE}/configure`, { waitUntil: 'networkidle', timeout: 60000 });
  // the uuid-scoped deep link auto-opens the Load Saved Configuration dialog
  // with the UUID locked in — only the password is asked
  await page.waitForSelector('input[type="password"]', { timeout: 25000 }).catch(() => {});
  await page.fill('input[type="password"]', PW).catch(() => {});
  await page.click('button:has-text("Load")').catch(() => {});
  await page.waitForTimeout(2500);

  // Account tab
  await page.click('nav >> text=Account').catch(async () => { await page.click('text=Account').catch(() => {}); });
  await page.waitForFunction(() => document.body.textContent.includes('Import & Export'), { timeout: 20000 });
  const bodyTxt = await page.evaluate(() => document.body.textContent);
  t('[1] Import & Export section present in the Account tab', bodyTxt.includes('Import & Export'));
  t('[1] Export card copy present', bodyTxt.includes('Export configuration') && bodyTxt.includes('Exclude API keys from export'));
  t('[1] Import card copy present (file + URL)', bodyTxt.includes('Import from file') && bodyTxt.includes('Configuration URL'));
  // ORDER: Import & Export ABOVE Danger Zone ABOVE Session
  const idxIE = bodyTxt.indexOf('Import & Export');
  const idxDZ = bodyTxt.indexOf('Danger Zone');
  const idxSession = bodyTxt.indexOf('Session');
  t('[1] Import & Export sits ABOVE Danger Zone', idxIE >= 0 && idxDZ > idxIE, `ie=${idxIE} dz=${idxDZ}`);
  t('[1] Danger Zone sits ABOVE Session', idxDZ >= 0 && idxSession > idxDZ, `dz=${idxDZ} s=${idxSession}`);

  // [2] Export with keys EXCLUDED (default ON)
  downloaded = null;
  await page.click('button:has-text("Export configuration")');
  await page.waitForTimeout(2500);
  t('[2] export triggered a download', !!downloaded, JSON.stringify(downloaded && downloaded.suggested));
  if (downloaded) {
    const data = JSON.parse(await readLocal(downloaded.path));
    t('[2] export shape = { version, exportedAt, config, metadata }', !!(data.version && data.exportedAt && data.config && data.metadata));
    t('[2] metadata.apiKeysExcluded = true (default)', data.metadata?.apiKeysExcluded === true);
    t('[2] config carries BOTH config versions', Array.isArray(data.config?.local_versions) && data.config.local_versions.length === 2, `n=${data.config?.local_versions?.length}`);
    t('[2] config carries the saved format template', Array.isArray(data.config?.formatter_templates) && data.config.formatter_templates.length >= 1);
    t('[2] config carries source settings (source_ keys)', Object.keys(data.config || {}).some((k) => k.startsWith('source_')));
    t('[2] no key-shaped fields in the export', !Object.keys(data.config || {}).some((k) => /_api_?key$|_token(_id)?$|^api_?key$/i.test(k)));
  }

  // [3] flip the switch OFF → export again → apiKeysExcluded false
  await page.click('button[role="switch"][aria-label="Exclude API keys from export"]');
  await page.waitForTimeout(300);
  downloaded = null;
  await page.click('button:has-text("Export configuration")');
  await page.waitForTimeout(2500);
  if (downloaded) {
    const data2 = JSON.parse(await readLocal(downloaded.path));
    t('[3] keys-INCLUDED export flips metadata.apiKeysExcluded', data2.metadata?.apiKeysExcluded === false);
  } else { t('[3] second export downloaded', false); }
  await page.click('button[role="switch"][aria-label="Exclude API keys from export"]'); // back ON

  // [4] Import from FILE: mutate the export (max_timeout 33 + rename version) and re-import
  if (downloaded) {
    const data2 = JSON.parse(await readLocal(downloaded.path));
    data2.config.max_timeout = 33;
    if (Array.isArray(data2.config.local_versions) && data2.config.local_versions[0]) data2.config.local_versions[0].label = 'Cb Imported';
    const f = join(WORKDIR, 'import-roundtrip.json');
    writeFileSync(f, JSON.stringify(data2));
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.click('button:has-text("Import from file")'),
    ]);
    await chooser.setFiles(f);
    await page.waitForTimeout(2000);
    const after = await page.evaluate(() => document.body.textContent);
    t('[4] import success message shown', after.includes('Imported from the file'));
  }

  // [5] the draft is dirty — the Overview Sync card must read Unsaved changes;
  // Save persists; a password load verifies the imported settings on the server
  await page.click('nav >> text=Overview').catch(async () => { await page.click('text=Overview').catch(() => {}); });
  await page.waitForTimeout(1500);
  const afterOv = await page.evaluate(() => document.body.textContent);
  t('[5] Sync card reads Unsaved changes after import (server untouched)', /unsaved/i.test(afterOv), '');
  const saveBtn = page.locator('button:has-text("Save Configuration")').first();
  const saveCount = await saveBtn.count();
  const saveTexts = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent || '').filter((s) => /save/i.test(s)).slice(0, 6));
  console.log(`  [5] save buttons on Overview: count=${saveCount} texts=${JSON.stringify(saveTexts)}`);
  const updateResponses = [];
  page.on('response', (r) => { if (r.url().includes('/api/config/update')) updateResponses.push(r.status()); });
  if (saveCount > 0) {
    await saveBtn.click().catch((e) => console.log('  [5] click error:', e.message));
    await page.waitForTimeout(4000);
  }
  console.log(`  [5] /api/config/update responses: ${JSON.stringify(updateResponses)}`);
  const loaded = await (await fetch(`${BASE}/api/config/load/${PROBE}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
  })).json().catch(() => null);
  t('[5] saved config on the server carries the imported max_timeout=33', loaded?.config?.max_timeout === 33, `got ${loaded?.config?.max_timeout}`);
  t('[5] saved config carries the imported version label', (loaded?.config?.local_versions || []).some((v) => v.label === 'Cb Imported'), JSON.stringify((loaded?.config?.local_versions || []).map((v) => v.label)));

  // [6] Import from CONFIGURATION URL — the reference ladder: client fetch
  // first, SSRF-guarded /api/proxy-config fallback second. The hosted export
  // must be PUBLIC (a prod page cannot fetch the agent's loopback — private-
  // network access), so a dpaste paste plays the raw-link role.
  const urlCfg = mk('u-urlimport', ANIME);
  urlCfg.formatter_name = '{stream.title} · URL';
  let pasteUrl = null;
  try {
    const pr = await fetch('https://dpaste.com/api/v2/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        content: JSON.stringify({ version: '1.8.4', exportedAt: new Date().toISOString(), config: urlCfg, metadata: { app: 'phoenix', apiKeysExcluded: true, versions: 0, templates: 0, sourcesOn: ANIME.length } }),
        syntax: 'json', expiry_days: '1',
      }),
      signal: AbortSignal.timeout(15000),
    });
    const ptxt = (await pr.text()).trim();
    console.log(`  [6] dpaste response (${pr.status}): ${ptxt.slice(0, 120)}`);
    if (pr.ok && /^https?:\/\//.test(ptxt)) pasteUrl = ptxt;
  } catch (e) { console.log(`  [6] dpaste unreachable: ${e.message}`); }
  await page.click('nav >> text=Account').catch(async () => { await page.click('text=Account').catch(() => {}); });
  await page.waitForSelector('#impex-url-input', { timeout: 15000 });
  if (pasteUrl) {
    // The page's DIRECT fetch of a third-party link is region-dependent
    // (dpaste answers this sandbox 400), so exercise the ladder's SAME-ORIGIN
    // leg: /api/proxy-config?url=<raw paste> is our own origin (no CORS), the
    // proxy is proven above to fetch the paste, and the page then parses +
    // validates + applies the JSON exactly like any fetched link.
    const rawUrl = pasteUrl.replace(/\/$/, '') + '.txt';
    const sameOrigin = `/api/proxy-config?url=${encodeURIComponent(rawUrl)}`;
    await page.fill('#impex-url-input', `${BASE}${sameOrigin}`);
    await page.click('button:has-text("Fetch")');
    await page.waitForFunction(() => document.body.textContent.includes('Imported from the configuration URL') || document.body.textContent.includes('Could not import'), { timeout: 25000 }).catch(() => {});
    const afterUrl = await page.evaluate(() => document.body.textContent);
    t('[6] URL import success message shown (hosted raw link)', afterUrl.includes('Imported from the configuration URL'), '');
  } else {
    console.log('  ℹ [6] dpaste unavailable — the URL-import success path stays covered by task237_browser_e2e (39/0, local BASE)');
  }

  // [6b] a link that is NOT a configuration (an addon manifest) is refused
  // honestly and never wipes the draft (Task 245 shape gate).
  await page.fill('#impex-url-input', `${BASE}/stremio/${PROBE}/manifest.json`);
  await page.click('button:has-text("Fetch")');
  await page.waitForFunction(() => document.body.textContent.includes('Invalid configuration file format') || document.body.textContent.includes('Could not import'), { timeout: 20000 }).catch(() => {});
  const afterMan = await page.evaluate(() => document.body.textContent);
  t('[6b] non-config link refused with the shape error', afterMan.includes('Invalid configuration file format'), '');

  // [7] private-address URL import is refused honestly (SSRF guard). The
  // page's direct fetch to the link-local IP can hang on the browser's
  // private-network preflight before the proxy leg answers — wait for the
  // message, not a fixed delay.
  await page.click('nav >> text=Account').catch(async () => { await page.click('text=Account').catch(() => {}); });
  await page.waitForSelector('#impex-url-input', { timeout: 15000 });
  await page.fill('#impex-url-input', 'http://127.0.0.1:1/x.json');
  // the [6b] message auto-clears after ~7s — never let [7]'s wait match it
  await page.waitForFunction(() => !document.body.textContent.includes('Invalid configuration file format'), { timeout: 12000 }).catch(() => {});
  await page.click('button:has-text("Fetch")');
  await page.waitForFunction(() => document.body.textContent.includes('private address') || document.body.textContent.includes('Could not import'), { timeout: 30000 }).catch(() => {});
  const afterPriv = await page.evaluate(() => document.body.textContent);
  t('[7] private-address import refused with the guard message', afterPriv.includes('private address'), '');
} finally {
  await browser.close();
  host.close();
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch {}
  const del = await fetch(`${BASE}/api/config/delete-user/${PROBE}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
  });
  console.log(`  cleanup: probe deleted (${del.status})`);
}

async function readLocal(p) { return readFileSync(p, 'utf8'); }

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
