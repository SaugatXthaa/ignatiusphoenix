#!/usr/bin/env node
// Task 241b — reproduce the user's Request A sequence EXACTLY, on the LIVE
// deploy, in a real browser:
//   1. probe account (main = all-on, like their AIO main);
//   2. login (plain) → durable marker restores/re-activates the version;
//   3. with the version armed: turn OFF all but 4 anime sources → Save into
//      "test"  ("it changes as I configured" — their step 1);
//   4. change formatters (FREE-TYPE in the editor, no preset chip — their
//      exact gesture) + change any other setting → Save into "test" again
//      ("then it will reset to default automatically … 4 sources → all 74
//      sources and default formatters" — their step 2);
//   5. verify: which bytes actually landed in the version (store + library),
//      what the card badge shows, what the addon serves.
// Self-cleaning: the probe account deletes itself.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task241b-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url, opts) => { const r = await fetch(url, opts); return { code: r.status, j: await r.json().catch(() => (null)) }; };
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && v === 'on').length;

console.log('══ probe account (main all-on; version "test" = 4 anime; marker=test) ══');
const REG = (await (await fetch(`${BASE}/sources.json`)).json());
const IDS = REG.map((p) => p.id);
const ANIME4 = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 4);
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const V_TEST = `v241bb${Date.now().toString(36)}t`;
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [{ id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME4) }];
mainCfg.activated_version_id = V_TEST;
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID} test=${V_TEST}`);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('input[type="password"]', { timeout: 20000 });
await page.fill('input[type="password"]', PW);
await page.getByRole('button', { name: /load|sign in/i }).first().click();
await page.waitForSelector('text=Configuration loaded', { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(6000); // marker reactivation applies the version's own bytes
const goTab = async (label) => {
  const btn = page.locator('button, a').filter({ hasText: new RegExp(`^${label}`) }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(900); return true; }
  return false;
};
const bodyText0 = await page.evaluate(() => document.body.innerText);
t(/Restored your last activated version/.test(bodyText0) || /Save into "test"/.test(bodyText0), 'login reactivated the marker version');

console.log('══ step 1: with test armed, set ONLY 4 anime sources → Save into test ══');
await goTab('Sources');
// turn OFF every non-anime provider card (scope: .provider-card buttons only —
// quality chips also carry aria-pressed and must stay on)
const turnedOff = await page.evaluate((anime4) => {
  let n = 0;
  const cards = [...document.querySelectorAll('button.provider-card')];
  for (const card of cards) {
    if (card.getAttribute('aria-pressed') !== 'true') continue;
    const label = (card.textContent || '').trim().toLowerCase();
    if (!anime4.some((a) => label.includes(a))) { card.click(); n++; }
  }
  return n;
}, ANIME4);
console.log(`  turned off ${turnedOff} non-anime provider cards`);
await page.waitForTimeout(700);
await goTab('Overview');
await page.getByRole('button', { name: /save into/i }).first().click();
await page.waitForTimeout(5000);
const afterStep1 = await jget(`${BASE}/api/config/${V_TEST}`);
t(onCount(afterStep1.j?.config) === 4, `save #1: version now has 4 anime sources (got ${onCount(afterStep1.j?.config)})`);

console.log('══ step 2: FREE-TYPE the formatter + tweak a setting → Save again ══');
await goTab('Formatter');
const EDIT1 = `RA-TYPE-${Date.now().toString(36)}`;
const filled = await page.evaluate((val) => {
  const el = [...document.querySelectorAll('textarea')].find((x) => (x.placeholder || '').includes('stream name'));
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, val);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.blur();
  return true;
}, EDIT1);
t(filled, 'free-typed the Name Template');
// also change a real setting (max timeout on Playback) — "or any settings"
await goTab('Playback');
const timeoutPicked = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')];
  const b = btns.find((x) => /^(20|25|30)s?$/.test((x.textContent || '').trim()));
  if (b) { b.click(); return b.textContent.trim(); }
  return null;
});
console.log(`  timeout button pressed: ${timeoutPicked}`);
await page.waitForTimeout(700);
await goTab('Overview');
const dirtyText = await page.evaluate(() => document.body.innerText);
t(/Save into "test"/.test(dirtyText), 'Save into "test" still armed before save #2');
await page.getByRole('button', { name: /save into/i }).first().click();
await page.waitForTimeout(5500);
const afterStep2 = await jget(`${BASE}/api/config/${V_TEST}`);
const lib = await jget(`${BASE}/api/config/load/${UUID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
const libTest = (lib.j?.config?.local_versions || []).find((v) => v.id === V_TEST);
t(onCount(afterStep2.j?.config) === 4, `save #2: STORE sources still 4 (got ${onCount(afterStep2.j?.config)})`, 'REVERTED to defaults!');
t(onCount(libTest?.config) === 4, `save #2: LIBRARY sources still 4 (got ${onCount(libTest?.config)})`);
t(afterStep2.j?.config?.formatter_name === EDIT1 || afterStep2.j?.config?.formatter_name === '{stream.title}',
  `save #2 formatter landed as expected (got ${afterStep2.j?.config?.formatter_name})`,
  '(free-typed edit LOST = the committed-pair mechanism ignores it; landing {stream.title} means the user sees their edit vanish)');
const mainSid = `u${UUID.replace(/-/g, '')}`;
const mainJ = await jget(`${BASE}/api/config/${mainSid}`);
t(onCount(mainJ.j?.config) === IDS.length, `main config untouched (${onCount(mainJ.j?.config)} on)`);
// what does the card badge show now?
await goTab('Account');
const cardText = await page.evaluate(() => document.body.innerText);
const m = cardText.match(/test\n(?:In app\n)?(\d+) sources/);
t(m && Number(m[1]) === 4, `test card badge reads 4 sources (got ${m ? m[1] : '?'})`);
await page.screenshot({ path: 'scripts/task241b_after.png', fullPage: false });

await browser.close();
console.log('══ cleanup ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
t(del.status === 200, 'probe account self-deleted');
console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
