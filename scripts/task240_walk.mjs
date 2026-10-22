#!/usr/bin/env node
// Task 240 — FINAL USER-STATE BROWSER PROOF on the live deploy (real
// Chromium, real server, real Neon): the user's exact flow end to end.
//   1. probe account: main AIO + test(4 anime) + ms(2), marker=test;
//      the test store POISONED all-on + a later main update (their live state)
//   2. PLAIN login (no version param — the daily dashboard) → the restored
//      marker REACTIVATES: the version's own 4-anime draft (NOT the poisoned
//      74), the honest note, and the button reads Save into "test";
//   3. edit + Save into "test" → store + library healed, MAIN UNTOUCHED;
//   4. Deactivate → the main AIO draft is back, the marker cleared durably;
//   5. API re-verify: store/library/main all in the right state; the ms
//      version untouched; the test addon serves the edit.
// Self-cleaning: the probe account deletes itself.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task240-walk-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const REG = (await (await fetch(`${BASE}/sources.json`)).json());
const IDS = REG.map((p) => p.id);
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && v === 'on').length;

const V_TEST = `v240wk${Date.now().toString(36)}t`;
const V_MS = `v240wk${Date.now().toString(36)}m`;
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ['anikototv', 'animesdigital', 'itachi', 'reanime']) },
  { id: V_MS, label: 'movies series', createdAt: new Date().toISOString(), config: mk(V_MS, ['cinewave', 'hdhub4uv2']) },
];
mainCfg.activated_version_id = V_TEST;
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL: no probe account', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID} test=${V_TEST} ms=${V_MS}`);

// The user's live state: a poisoned all-on test store entry, then a later
// main save (bumps configVersion — the poison is provably stale).
await fetch(`${BASE}/api/config/${V_TEST}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(mk(V_TEST, IDS)),
});
const loadJ = await (await fetch(`${BASE}/api/config/load/${UUID}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
})).json();
await fetch(`${BASE}/api/config/update/${UUID}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: loadJ.config, password: PW }),
});

const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));

  // ── the user's daily gesture: open the dashboard and log in (plain URL) ──
  await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 45000 });
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal:has(#login-uuid-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 30000 });
  await page.waitForTimeout(2500);

  // the reactivation note names the restored version (it renders in the Account tab)
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(600);
  const note = await page.locator('text=Restored your last activated version').count();
  t(note > 0, 'walk: the reactivation note is shown after a plain login');

  // Sources = the version's OWN 4 anime (NOT the poisoned 74)
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 20000 });
  const selected = await page.locator('.provider-card.is-selected').count();
  t(selected === 4, `walk: the marker reactivated — the version's OWN 4-anime draft (got ${selected})`);
  const cine = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cine === 0, 'walk: the poisoned all-on bytes did NOT leak into the draft');

  // the Overview save button names the target
  await page.locator('button.nav-item:has(span:text("Overview"))').click();
  await page.waitForTimeout(400);
  const btnText = await page.locator('button.primary:has-text("Save")').first().innerText();
  t(/Save into "test"/.test(btnText), `walk: the button targets the version ("${btnText.trim().slice(0, 40)}")`);

  // edit a source and Save into "test"
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  await page.locator('.provider-card:has(.provider-name:text-is("Itachi"))').click(); // on→off
  await page.waitForTimeout(300);
  await page.locator('button.nav-item:has(span:text("Overview"))').click();
  await page.locator('button.primary:has-text("Save")').first().click();
  await page.waitForTimeout(2500);
  const msg = await page.locator('text=Your main configuration was not changed').count();
  t(msg > 0, 'walk: the armed save reports version-only targeting');

  // ── API re-verify: the store + library healed, MAIN untouched ──
  const store = (await (await fetch(`${BASE}/api/config/${V_TEST}`)).json()).config;
  t(store && onCount(store) === 3 && store.source_itachi === 'off', 'walk: the version store carries the edit (3 anime, itachi off)');
  const lib = (await (await fetch(`${BASE}/api/config/load/${UUID}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
  })).json()).config;
  const libTest = (lib.local_versions || []).find((v) => v.id === V_TEST);
  t(libTest && onCount(libTest.config) === 3 && libTest.config.source_itachi === 'off', 'walk: the durable library embed healed too');
  t(onCount(lib) === IDS.length, `walk: the MAIN config untouched by the version save (AIO ${onCount(lib)}/${IDS.length})`);
  t(lib.activated_version_id === V_TEST, 'walk: the marker still on test after the version save');

  // ── Deactivate: back to main ──
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(500);
  await page.locator('button.clear-button:has-text("Deactivate")').first().click();
  await page.waitForTimeout(1500);
  await page.locator('button.nav-item:has(span:text("Sources"))').click();
  await page.waitForSelector('.provider-card', { timeout: 15000 });
  const mainSelected = await page.locator('.provider-card.is-selected').count();
  t(mainSelected === IDS.length, `walk: Deactivate restored the MAIN AIO draft (got ${mainSelected})`);
  const btnAfter = await page.locator('nav button:has(span:text("Overview"))').click().then(() => page.waitForTimeout(300)).then(() => page.locator('button.primary:has-text("Save")').first().innerText());
  t(/Save Configuration/.test(btnAfter), `walk: the button is back to main targeting ("${btnAfter.trim().slice(0, 40)}")`);
  const libAfter = (await (await fetch(`${BASE}/api/config/load/${UUID}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
  })).json()).config;
  t(!libAfter.activated_version_id, 'walk: the durable marker cleared by Deactivate');

  // the ms version never moved
  const libMs = (libAfter.local_versions || []).find((v) => v.id === V_MS);
  t(libMs && onCount(libMs.config) === 2, 'walk: the ms version untouched through the whole walk');

  await browser.close();
} catch (e) {
  console.log('  FATAL:', String(e).slice(0, 400));
  fail++;
  try { await browser.close(); } catch {}
}
// cleanup
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
});
console.log(`  (probe account deleted: ${del.status})`);
console.log(`task240_walk: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
