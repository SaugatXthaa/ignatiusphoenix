#!/usr/bin/env node
// Task 241 — browser e2e for the add-gesture login activation + the
// formatter commit-on-save + the copy-gesture no-repoison contract.
// Run: BASE=http://localhost:7161 node scripts/task241_browser_e2e.mjs
// (needs a booted server; self-cleaning probe accounts)
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:7161';
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const j = async (url, opts) => { const r = await fetch(url, opts); return { code: r.status, body: await r.json().catch(() => null) }; };
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && v === 'on').length;

const REG = (await (await fetch(`${BASE}/sources.json`)).json());
const IDS = REG.map((p) => p.id);
const ANIME7 = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const mk = (id, on) => {
  // Task 271: subtitles_disabled='on' — the suite predates the Task 267/268
  // subtitle save-gate; its probe saves must not be gate-blocked.
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}', subtitles_disabled: 'on' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};

async function makeAccount({ markerId, versions }) {
  const PW = 'task241-e2e-' + Math.random().toString(36).slice(2, 8);
  const mainCfg = mk('u-main', IDS);
  mainCfg.local_versions = versions;
  if (markerId) mainCfg.activated_version_id = markerId;
  const saveJ = await (await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: mainCfg, password: PW }),
  })).json();
  return { uuid: saveJ.userUUID, pw: PW };
}
async function deleteAccount(uuid, pw) {
  await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
}

async function login(page, uuid, pw) {
  // Task 271: /stremio/<uuid>/configure with NO ?version= is the MAIN
  // addon's gear identity — its login lands on the MAIN config by contract.
  // The Task 241 add-gesture activation lives on the PLAIN dashboard login.
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded' });
  await page.locator('button[aria-label*="Log in"]').first().click();
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', pw);
  await page.getByRole('button', { name: /load|sign in/i }).first().click();
  await page.waitForTimeout(6000);
}
async function accountTabCards(page) {
  const btn = page.locator('button, a').filter({ hasText: /^Account/ }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(900); }
  const txt = await page.evaluate(() => document.body.innerText);
  const grab = (label) => {
    const idx = txt.indexOf(`\n${label}\n`);
    if (idx < 0) return '';
    const rest = txt.slice(idx, idx + 500);
    const stop = ['\nmovies series\n', '\nAIO\n', '\ntest\n'].map((s) => rest.indexOf(s, 1)).filter((i) => i > 0);
    return stop.length ? rest.slice(0, Math.min(...stop)) : rest;
  };
  return { aio: grab('AIO'), test: grab('test'), txt };
}
const isAct = (block) => /Activated ✓/.test(block || '');

console.log('══ A. the manifest fetch stamps the ADD-gesture hint ══');
const V_AIO = `v241be${Date.now().toString(36)}a`;
const V_TEST = `v241be${Date.now().toString(36)}t`;
const acc1 = await makeAccount({
  markerId: V_AIO,
  versions: [
    { id: V_AIO, label: 'AIO', createdAt: new Date().toISOString(), config: mk(V_AIO, IDS) },
    { id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME7) },
  ],
});
t(!!acc1.uuid, 'probe account created', JSON.stringify(acc1).slice(0, 100));
if (acc1.uuid) {
  await j(`${BASE}/stremio/${acc1.uuid}-${V_TEST}/manifest.json`); // the ADD gesture
  const hints = await j(`${BASE}/api/install-hints/${acc1.uuid}`);
  const mTest = Number(hints.body?.manifests?.[V_TEST] || 0);
  t(mTest > Date.now() - 60000, 'manifest hint stamped for the version just fetched', `ts=${mTest}`);
  t(!hints.body?.manifests?.['__main__'], 'main manifest not fetched — no main stamp');

  console.log('══ B. add → PLAIN login activates the added version over the marker ══');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await login(page, acc1.uuid, acc1.pw);
  const cards = await accountTabCards(page);
  t(isAct(cards.test) && !isAct(cards.aio), 'TEST card Activated (AIO marker overridden)', `test=${isAct(cards.test)} aio=${isAct(cards.aio)}`);
  t(/Your app just installed the "test" addon/.test(cards.txt), 'the add-gesture note names the version');
  await browser.close();

  console.log('══ C. ambiguity guard: a manifest wave keeps the marker ══');
  const V_MS = `v241be${Date.now().toString(36)}m`;
  const acc2 = await makeAccount({
    markerId: V_AIO,
    versions: [
      { id: V_AIO, label: 'AIO', createdAt: new Date().toISOString(), config: mk(V_AIO, IDS) },
      { id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME7) },
      { id: V_MS, label: 'movies series', createdAt: new Date().toISOString(), config: mk(V_MS, ['cinewave', 'hdhub4uv2']) },
    ],
  });
  // the app-revalidation wave: three manifests within seconds of each other
  await j(`${BASE}/stremio/${acc2.uuid}-${V_TEST}/manifest.json`);
  await j(`${BASE}/stremio/${acc2.uuid}-${V_MS}/manifest.json`);
  await j(`${BASE}/stremio/${acc2.uuid}/manifest.json`);
  const browser2 = await chromium.launch({ headless: true });
  const page2 = await browser2.newPage();
  await login(page2, acc2.uuid, acc2.pw);
  const cards2 = await accountTabCards(page2);
  t(isAct(cards2.aio) && !isAct(cards2.test), 'ambiguous wave → the durable marker (AIO) stays activated', `aio=${isAct(cards2.aio)} test=${isAct(cards2.test)}`);
  await browser2.close();

  console.log('══ D. free-typed formatter + armed save lands in the version ══');
  const browser3 = await chromium.launch({ headless: true });
  const page3 = await browser3.newPage();
  await login(page3, acc2.uuid, acc2.pw);
  const goTab = async (label) => {
    const b = page3.locator('button, a').filter({ hasText: new RegExp(`^${label}`) }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); await page3.waitForTimeout(800); return true; }
    return false;
  };
  // arm TEST via its card's Activate button
  await goTab('Account');
  await page3.locator('button', { hasText: /^Activate$/ }).first().click();
  await page3.waitForTimeout(2500);
  const EDIT = `T241FMT-${Date.now().toString(36)}`;
  await goTab('Formatter');
  const typed = await page3.evaluate((val) => {
    const el = [...document.querySelectorAll('textarea')].find((x) => (x.placeholder || '').includes('stream name'));
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, EDIT);
  t(typed, 'free-typed the Name Template (no preset chip, no commit press)');
  await goTab('Overview');
  const saveVisible = await page3.getByRole('button', { name: /save into/i }).first().isVisible().catch(() => false);
  t(saveVisible, 'armed Save into "test" visible');
  if (saveVisible) {
    await page3.getByRole('button', { name: /save into/i }).first().click();
    await page3.waitForTimeout(5000);
    const store = await j(`${BASE}/api/config/${V_TEST}`);
    t(store.body?.config?.formatter_name === EDIT, 'the typed pair landed in the version store (was silently dropped before)', `formatter=${store.body?.config?.formatter_name}`);
    t(onCount(store.body?.config) === 7, 'sources untouched by the formatter commit (7 anime)');
  }

  console.log('══ E. Task 234/242 doctrine on prod: the library CONVERGES the store; a VERIFIED write heals and sticks ══');
  // Task 234/242 (rules 56/58) made every durable account write BRIDGE the
  // version snapshots into their store sids — the pre-241 "healthy store (7)
  // + poisoned library (74)" divergence this section used to construct is
  // exactly the leak class those tasks ELIMINATED. The modern contract:
  //   (1) poisoning the library embed CONVERGES the store sid to it;
  //   (2) the Copy gesture re-poisons NOTHING (store stays byte-equal to the
  //       library embed — no NEW divergence);
  //   (3) the user's own authed (VERIFIED) write heals the store and STICKS
  //       against the poisoned library (verified-wins while at least as
  //       fresh as the account entry — Request A).
  const load2 = await j(`${BASE}/api/config/load/${acc2.uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: acc2.pw }) });
  const libCfg = load2.body?.config || {};
  libCfg.local_versions = (libCfg.local_versions || []).map((v) => (v.id === V_TEST ? { ...v, config: mk(V_TEST, IDS) } : v));
  await j(`${BASE}/api/config/update/${acc2.uuid}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: libCfg, password: acc2.pw }) });
  const before = await j(`${BASE}/api/config/${V_TEST}`);
  t(onCount(before.body?.config) === IDS.length, 'durable library write CONVERGED the store sid (the enforced-truth doctrine — no divergence)', `store=${onCount(before.body?.config)}`);
  // press Copy link on the test card (signed in) — the old code POSTed the embed over the store
  await goTab('Account');
  const testCardIdx = await page3.evaluate(() => document.body.innerText.indexOf('\ntest\n'));
  t(testCardIdx >= 0, 'test card visible on the Account tab');
  const copyBtn = page3.locator('button', { hasText: /^Copy link$/ }).nth(1); // second card = test (order: AIO, test, movies series)
  await copyBtn.click().catch(async () => { await page3.getByRole('button', { name: 'Copy link' }).nth(1).click(); });
  await page3.waitForTimeout(2500);
  const after = await j(`${BASE}/api/config/${V_TEST}`);
  t(onCount(after.body?.config) === IDS.length, 'store STILL converged after the copy gesture (the copy re-poisons nothing new)', `store=${onCount(after.body?.config)}`);
  // THE MODERN ANTI-POISON PROOF: the user's own authed write (the dashboard's
  // Save-this-change gesture) heals the store to the healthy 7 and STICKS.
  const heal = await fetch(`${BASE}/api/config/${V_TEST}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mk(V_TEST, ANIME7), auth_uuid: acc2.uuid, auth_password: acc2.pw }),
  });
  t('authed VERIFIED heal accepted', heal.ok, `code=${heal.status}`);
  const healed = await j(`${BASE}/api/config/${V_TEST}`);
  t(onCount(healed.body?.config) === 7, 'store healed to the healthy 7', `store=${onCount(healed.body?.config)}`);
  // a version-URL hit runs the verified-wins freshness compare — the store
  // write is fresher than the account entry (the poison PUT predates it), so
  // the heal must SURVIVE the middleware hit against the poisoned library
  await j(`${BASE}/stremio/${acc2.uuid}-${V_TEST}/manifest.json`);
  const stuck = await j(`${BASE}/api/config/${V_TEST}`);
  t(onCount(stuck.body?.config) === 7, 'the heal STICKS against the poisoned library after a middleware hit (verified-wins)', `store=${onCount(stuck.body?.config)}`);
  await browser3.close();
  await deleteAccount(acc2.uuid, acc2.pw);
}
if (acc1.uuid) await deleteAccount(acc1.uuid, acc1.pw);
console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
