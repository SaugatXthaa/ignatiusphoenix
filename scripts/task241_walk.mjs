#!/usr/bin/env node
// Task 241 — the user's LATEST exact flow, on the LIVE deploy (real Chromium):
//   "activated is not showing for test when i added test manifest url and login
//    and checked still aio is selected and showing all sources streams for
//    movies, but the test has only 7 anime supporting sources selected."
// Their state: durable marker = the AIO VERSION (not test); test = 7 anime
// sources; they add the test manifest URL, open its gear, log in, and check.
// Expected by the user: the TEST card activates + the test addon serves ONLY
// the 7 anime sources. Reported: AIO stays selected + all-sources streams.
//
// Phases:
//   A. probe account (user's shape): main all-on; versions AIO(all-on),
//      test(7 anime), movies series(2); durable marker = AIO's id;
//      test store entry POISONED all-on + a later main update (their history).
//   B. the ADD gesture: GET the test version manifest (what Stremio fetches).
//   C. the GEAR flow in a real browser: open the manifest's configURL →
//      login → which card shows Activated? → sources badge count.
//   D. stream isolation on the test addon URL (debug sourceCount + leak cards).
//   E. Request A: second-save revert check inside the same armed session.
// Self-cleaning: the probe account deletes itself.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task241-walk-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url, opts) => { const r = await fetch(url, opts); return { code: r.status, j: await r.json().catch(() => (null)) }; };

console.log('══ A. probe account (user shape: marker=AIO version, test poisoned) ══');
const REG = (await (await fetch(`${BASE}/sources.json`)).json());
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
t(ANIME.length === 7, `7 anime sources picked (${ANIME.join(',')})`);
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && v === 'on').length;
const V_AIO = `v241wk${Date.now().toString(36)}a`;
const V_TEST = `v241wk${Date.now().toString(36)}t`;
const V_MS = `v241wk${Date.now().toString(36)}m`;
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_AIO, label: 'AIO', createdAt: new Date().toISOString(), config: mk(V_AIO, IDS) },
  { id: V_TEST, label: 'test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME) },
  { id: V_MS, label: 'movies series', createdAt: new Date().toISOString(), config: mk(V_MS, ['cinewave', 'hdhub4uv2']) },
];
mainCfg.activated_version_id = V_AIO; // the user's durable marker: AIO activated
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL: no probe account', JSON.stringify(saveJ).slice(0, 300)); process.exit(1); }
console.log(`  uuid=${UUID} AIO=${V_AIO} test=${V_TEST} ms=${V_MS}`);
// their history: a poisoned all-on test store entry, then a later main save
await fetch(`${BASE}/api/config/${V_TEST}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(mk(V_TEST, IDS)),
});
const loadJ = await (await fetch(`${BASE}/api/config/load/${UUID}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
})).json();
const upd = await fetch(`${BASE}/api/config/update/${UUID}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: loadJ.config, password: PW }),
});
t(upd.ok, 'main update bumps configVersion (poison now provably stale)');

console.log('══ B. the ADD gesture — fetch the test manifest like the app does ══');
const man = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
t(man.code === 200 && man.j?.id === `community.phoenix.addon.${V_TEST}`, 'manifest resolves with its OWN addon id', JSON.stringify(man.j?.id));
t(man.j?.name === 'PhoeniX test', `manifest name "PhoeniX test" (got ${man.j?.name})`);
const gearUrl = man.j?.configURL || '';
t(gearUrl.includes(`version=${V_TEST}`) && gearUrl.includes('label=test'), 'gear URL carries ?version=<testId>&label=test', gearUrl);

console.log('══ C. the GEAR flow — real browser ══');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => logs.push(m.text().slice(0, 200)));
await page.goto(gearUrl, { waitUntil: 'domcontentloaded' });
// the login dialog opens with the uuid locked — fill the password only
await page.waitForSelector('input[type="password"]', { timeout: 20000 });
const locked = await page.evaluate(() => {
  const els = [...document.querySelectorAll('input')];
  const uuidInput = els.find((i) => /uuid/i.test(i.placeholder || '') || /uuid/i.test(i.getAttribute('aria-label') || ''));
  return uuidInput ? { value: uuidInput.value, disabled: uuidInput.disabled || uuidInput.readOnly } : null;
});
t(!!locked && String(locked.value).toLowerCase() === UUID.toLowerCase(), 'login dialog prefilled + locked to the probe uuid', JSON.stringify(locked));
await page.fill('input[type="password"]', PW);
await page.getByRole('button', { name: /load|sign in/i }).first().click();
// wait for the dashboard (login dialog closes) and the activation to settle
await page.waitForSelector('text=Configuration loaded', { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(6000); // deep-link activation + store read (4s bound) + re-render
// open the ACCOUNT tab (version cards render only there)
const snap = async () => await page.evaluate(() => document.body.innerText);
let bodyText = await snap();
const snapAccount = async () => {
  const btn = page.locator('button, a').filter({ hasText: /^Account/ }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(1200); }
  return await snap();
};
bodyText = await snapAccount();
const cardState = () => {
  // card blocks: "<label> [In app] ... <N> sources <date> ... Copy link Install Activate/Activated ✓"
  // Blocks are BOUNDED by the next card label (the previous 400-char window
  // bled into the following card and mis-read its Activated marker).
  const grab = (label, nextLabels) => {
    const start = bodyText.indexOf(`\n${label}\n`);
    if (start < 0) return null;
    let end = bodyText.length;
    for (const nl of nextLabels) {
      const i = bodyText.indexOf(`\n${nl}\n`, start + label.length + 1);
      if (i > 0 && i < end) end = i;
    }
    return bodyText.slice(start, end - start > 800 ? start + 800 : end);
  };
  return {
    aio: grab('AIO', ['test', 'movies series']),
    test: grab('test', ['movies series', 'AIO']),
    ms: grab('movies series', ['test', 'AIO']),
    note: (bodyText.match(/Opened from the "test" addon[^\n]*/) || [null])[0],
  };
};
let cs = cardState();
const isAct = (block) => !!block && /Activated ✓/.test(block);
t(isAct(cs.test) && !isAct(cs.aio), 'TEST card shows Activated (AIO does NOT)', `test=${isAct(cs.test)} aio=${isAct(cs.aio)} | test block: ${JSON.stringify(cs.test || '').slice(0, 200)}`);
t(!!cs.note, 'the honest deep-link note names the version', cs.note || 'note not found');
const testCount = (cs.test && cs.test.match(/(\d+) sources?/)) ? Number(cs.test.match(/(\d+) sources?/)[1]) : null;
t(testCount === 7, `test card badge reads 7 sources (got ${testCount})`);
await page.screenshot({ path: 'scripts/task241_gear_after_login.png', fullPage: false });
// Sources tab badge = the selected provider count next to the sidebar label
const srcBadge = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button, a')];
  const b = btns.find((x) => /Sources/.test(x.textContent || ''));
  const m = b ? (b.textContent || '').match(/Sources\s*(\d+)/) : null;
  return m ? Number(m[1]) : null;
});
t(srcBadge === 7, `Sources sidebar badge = 7 (got ${srcBadge})`);

console.log('══ D. stream isolation on the test addon URL ══');
const dbg = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
t(dbg.j?.sourceCount === 7, `test addon debug sourceCount = 7 (got ${dbg.j?.sourceCount})`);
const stream = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/stream/movie/tt0117731.json`);
const cards = stream.j?.streams || [];
const leak = cards.filter((s) => /cinewave|4khdhub|hdhub4u/i.test(s.title || '') || /cinewave|4khdhub|hdhub4u/i.test(s.description || '') || /cinewave|4khdhub|hdhub4u/i.test(s?.behaviorHints?.filename || ''));
t(cards.length === 0 || leak.length === 0, `mainstream title: ${cards.length} cards, ${leak.length} off-list leaks`);
// store entry state after the gear visit (the heal should have fixed the poison)
const store = await jget(`${BASE}/api/config/${V_TEST}`);
t(onCount(store.j?.config) === 7, `test STORE entry healed to 7 anime (got ${onCount(store.j?.config)})`);

console.log('══ E. Request A — second save must NOT revert (armed session) ══');
// While test is activated: change the Name Template (Formatter tab), Save
// into "test" (Overview tab), verify version bytes changed; change again,
// save again, verify it STICKS (no default revert).
const goTab = async (label) => {
  const btn = page.locator('button, a').filter({ hasText: new RegExp(`^${label}`) }).first();
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(900); return true; }
  return false;
};
const fillNameTemplate = async (v) => await page.evaluate((val) => {
  const tas = [...document.querySelectorAll('textarea')];
  const el = tas.find((t) => (t.placeholder || '').includes('stream name'));
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, val);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}, v);
await goTab('Formatter');
const EDIT1 = `TEST241-A-${Date.now().toString(36)}`;
const filled = await fillNameTemplate(EDIT1);
t(filled, 'formatter Name Template located + filled');
await page.waitForTimeout(600);
await goTab('Overview');
const saveBtn = page.getByRole('button', { name: /save into/i }).first();
const btnVisible = await saveBtn.isVisible().catch(() => false);
t(btnVisible, 'armed save button reads Save into "test"');
if (btnVisible && filled) {
  await saveBtn.click();
  await page.waitForTimeout(5000);
  const after1 = await jget(`${BASE}/api/config/${V_TEST}`);
  t(after1.j?.config?.formatter_name === EDIT1, `save #1 landed in the version (formatter=${after1.j?.config?.formatter_name})`);
  const mainSid = `u${UUID.replace(/-/g, '')}`;
  const mainJ = await jget(`${BASE}/api/config/${mainSid}`);
  t(mainJ.j?.config?.formatter_name !== EDIT1, 'main config NOT touched by the version save', `main formatter=${mainJ.j?.config?.formatter_name}`);
  // second edit + save (Request A: the second save must not revert)
  await goTab('Formatter');
  const EDIT2 = `TEST241-B-${Date.now().toString(36)}`;
  const filled2 = await fillNameTemplate(EDIT2);
  t(filled2, 'second edit filled');
  await page.waitForTimeout(600);
  await goTab('Overview');
  await page.getByRole('button', { name: /save into/i }).first().click();
  await page.waitForTimeout(5000);
  const after2 = await jget(`${BASE}/api/config/${V_TEST}`);
  t(after2.j?.config?.formatter_name === EDIT2, `save #2 STICKS (no default revert) (formatter=${after2.j?.config?.formatter_name})`);
  t(onCount(after2.j?.config) === 7, `sources still 7 after save #2 (got ${onCount(after2.j?.config)})`);
  // the addon still serves the version's own set after save #2 (debug/stream
  // is telemetry — formatter cards are observable on /stream only; the
  // second identical probe may be cache-served so per-source timings can be
  // empty, but sourceCount derives from the version's own whitelist).
  const dbg2 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(dbg2.j?.sourceCount === 7, 'test addon still runs its own 7 sources after save #2 (WYSIWYG)', `sourceCount=${dbg2.j?.sourceCount}`);
}

await browser.close();
console.log('══ cleanup ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
});
t(del.status === 200, 'probe account self-deleted');
console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
console.log('browser console tail:', logs.slice(-5).join(' | ').slice(0, 500));
process.exit(fail ? 1 : 0);
