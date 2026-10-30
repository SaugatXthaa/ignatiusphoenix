#!/usr/bin/env node
// Task 242 — REAL-BROWSER walk of the user's exact flow on the live deploy:
//   their state: Test = 7 anime sources, "Activated ✓" on the card, but the
//   installed PhoeniX Test addon served all 74 (CineWave) — the sticky poison.
//   Walk: probe account seeded EXACTLY poisoned (unverified all-on store entry
//   + healthy library) → gear deep link → real login → card + Sources badge →
//   the ADDON's debug stream (the leak must be dead WITHOUT any user gesture)
//   → armed save lands verified → second save sticks (Request A) → main
//   untouched → self-cleaning.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task242-walk-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url, opts) => { const r = await fetch(url, opts); return { code: r.status, j: await r.json().catch(() => null) }; };

console.log('══ A. probe account — the user\'s EXACT state (poisoned store, healthy library) ══');
const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME7 = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const V_AIO = `v242wk${Date.now().toString(36)}a`;
const V_TEST = `v242wk${Date.now().toString(36)}t`;
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_AIO, label: 'AIO', createdAt: new Date().toISOString(), config: mk(V_AIO, IDS) },
  { id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME7) },
];
mainCfg.activated_version_id = V_AIO; // their durable marker: AIO activated first
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL: no probe account'); process.exit(1); }
// THE POISON: an anonymous all-on POST on the test version (the old-client copy gesture)
await fetch(`${BASE}/api/config/${V_TEST}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mk(V_TEST, IDS)),
});
const poisoned = await jget(`${BASE}/api/config/${V_TEST}`);
t(onCount(poisoned.j?.config) === IDS.length, `test store entry poisoned all-on (${onCount(poisoned.j?.config)} on) — the user's state`);
console.log(`  uuid=${UUID} test=${V_TEST}`);

console.log('══ B. the ADDON\'S OWN stream — the leak must die WITHOUT any user gesture ══');
const dbg1 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=tt1375666`);
t(Number(dbg1.j?.sourceCount) === 7, `PhoeniX Test debug sourceCount = 7 (was 74 — CineWave leak dead)`, JSON.stringify(dbg1.j?.sourceCount));
const store1 = await jget(`${BASE}/api/config/${V_TEST}`);
t(onCount(store1.j?.config) === 7, `store re-aligned to the 7 anime on the first hit`, `on=${onCount(store1.j?.config)}`);

console.log('══ C. the GEAR flow — real Chromium: gear deep link → login → card + badge ══');
const man = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
const gearUrl = man.j?.configURL || '';
t(gearUrl.includes(`version=${V_TEST}`), 'manifest gear link carries the version identity', gearUrl);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(gearUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.fill('input[type="password"]', PW);
  await page.getByRole('button', { name: /load|sign in/i }).first().click();
  await page.waitForSelector('text=Configuration loaded', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000); // deep-link activation + WYSIWYG read + heal POST
  const snap = async () => await page.evaluate(() => document.body.innerText);
  const btn = page.locator('button, a').filter({ hasText: /^Account/ }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1200); }
  const bodyText = await snap();
  const start = bodyText.indexOf(`\ntest\n`);
  const block = start >= 0 ? bodyText.slice(start, start + 500) : '';
  t(/Activated ✓/.test(block), 'the test card shows "Activated ✓" (the indicator the user just fixed)', block.slice(0, 80).replace(/\n/g, ' '));
  t(new RegExp(`${ANIME7.length} sources`).test(block), `the test card badge reads "${ANIME7.length} sources"`, block.slice(0, 120).replace(/\n/g, ' '));
  // the Sources page shows the version's own 7 (the draft = the applied snapshot)
  await page.locator('button.nav-item:has(span:text("Sources"))').click().catch(() => {});
  await page.waitForTimeout(1200);
  const srcText = await snap();
  const cineOn = await page.locator('.provider-card.is-selected:has(.provider-name:text("CineWave"))').count();
  t(cineOn === 0, 'the Sources draft has CineWave OFF (the version\'s own set, not the main config)');
  const selCount = await page.locator('.provider-card.is-selected').count();
  t(selCount === ANIME7.length, `exactly ${ANIME7.length} anime sources selected (got ${selCount})`);

  console.log('══ D. armed save lands VERIFIED + a second save sticks (Request A) ══');
  // a real edit: toggle the first anime source off
  const firstAnime = ANIME7[0];
  const label = (REG.find((p) => p.id === firstAnime) || {}).label || firstAnime;
  await page.locator(`.provider-card:has(.provider-name:text-is("${label}"))`).click().catch(() => {});
  await page.waitForTimeout(400);
  await page.locator('button.nav-item:has(span:text("Overview"))').click();
  await page.waitForTimeout(400);
  const saveBtn = page.locator('button.primary:has-text("Save")').first();
  await saveBtn.click();
  await page.waitForTimeout(2500);
  const store2 = await jget(`${BASE}/api/config/${V_TEST}`);
  t(onCount(store2.j?.config) === ANIME7.length - 1, `the armed save published the edit into the version (${ANIME7.length - 1} on)`, `on=${onCount(store2.j?.config)}`);
  // second save without edits = honest no-op; WITH the store stable, hit the addon again
  const dbg2 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=tt1375666`);
  t(Number(dbg2.j?.sourceCount) === ANIME7.length - 1, `the addon now serves the edited set (${ANIME7.length - 1})`, JSON.stringify(dbg2.j?.sourceCount));
  const dbg3 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=tt1375666`);
  t(Number(dbg3.j?.sourceCount) === ANIME7.length - 1, `and it STICKS across hits (Request A: no revert)`, JSON.stringify(dbg3.j?.sourceCount));
  // the main AIO config untouched (its own addon URL still serves all sources)
  const dMain = await jget(`${BASE}/stremio/${UUID}/debug/stream?type=movie&id=tt1375666`);
  t(Number(dMain.j?.sourceCount) === IDS.length, `the main config keeps all ${IDS.length} sources (no cross-write)`, JSON.stringify(dMain.j?.sourceCount));
} finally {
  await browser.close().catch(() => {});
}

console.log('══ E. CLEANUP ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
});
t(del.status === 200 || del.status === 404, `probe account deleted (${del.status})`);

console.log(`\n═══ RESULT: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
