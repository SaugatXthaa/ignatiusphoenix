// Task 610 — production sync-restore e2e (the leg the UI harness's save-dialog
// path skipped when its POST didn't return 200): create a SEEDED throwaway
// account via the API with the Task-610 state (keep_unknown_bitrate=off,
// min_bitrate_mbps=5, a saved format + formatter_active_id), then reload the
// dashboard, LOG IN through the REAL dialog, and prove the saved state comes
// back through applyServerConfig — the Unknown-bitrate toggle OFF, the min
// field 5, and the Saved tab still "1. ✓ Task610 fmt". Purges the throwaway
// afterwards (the task599b purge law — production never keeps throwaways).
// Owner law verified: "make those newly added options and settings syncs
// properly as per user configurations for all main uuid addon and all the
// config versions ... only apply settings and options after user saved the
// configuration ... no local browser storage".
// Usage: node scripts/task610_prod_sync_e2e.mjs https://ignatiusphoenix-7u20.onrender.com
const BASE = (process.argv[2] || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASE)) { console.error('usage: node scripts/task610_prod_sync_e2e.mjs <base-url>'); process.exit(2); }
import { chromium } from 'playwright';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (p, body) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) });
  const raw = await r.text();
  return { status: r.status, json: (() => { try { return JSON.parse(raw); } catch { return null; } })() };
};
const del = async (p, body) => {
  const r = await fetch(BASE + p, { method: 'DELETE', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) });
  return { status: r.status };
};

const PW = 'task610-sync-pw';
// A real user's account always has selections — the throwaway mirrors one
// (the Task-604 lesson: a selection-less config makes the restore inert).
const seedConfig = {
  source_moviebox: 'on', source_cinewave: 'on',
  res_2160: 'on', res_1080: 'on', res_720: 'on', res_480: 'on', res_unknown: 'on',
  // Task 610 state:
  keep_unknown_bitrate: 'off',
  min_bitrate_mbps: 5,
  formatter_name: '{stream.title} T610',
  formatter_description: '{stream.title}',
  formatter_templates: [{ id: 't610a', label: 'Task610 fmt', name: '{stream.title} T610', description: '{stream.title}', savedAt: new Date().toISOString() }],
  formatter_active_id: 't610a',
};

const health = await (await fetch(BASE + '/health')).json();
assert(health.version === '1.9.411', `production /health version 1.9.411 (got ${health.version})`);

const acct = await post('/api/config/save', { password: PW, config: seedConfig });
assert(acct.status === 200 && !!acct.json?.userUUID, `throwaway account created via API (${acct.status}, uuid ${acct.json?.userUUID ? acct.json.userUUID.slice(0, 8) + '…' : 'none'})`);
const uuid = acct.json?.userUUID;
if (!uuid) { console.log('FAIL  cannot proceed without a UUID'); process.exit(1); }

// Read-back through the store BEFORE the browser leg: the saved bytes carry
// the Task-610 keys (the save-gated sync contract).
const load = await post(`/api/config/load/${uuid}`, { password: PW });
const stored = load.json?.config || load.json?.config_ || null;
assert(load.status === 200, `store read-back 200 (${load.status})`);
assert(stored && stored.keep_unknown_bitrate === 'off', `store: keep_unknown_bitrate="off" persisted (got ${JSON.stringify(stored?.keep_unknown_bitrate)})`);
assert(stored && Number(stored.min_bitrate_mbps) === 5, 'store: min_bitrate_mbps=5 persisted');
assert(stored && stored.formatter_active_id === 't610a', 'store: formatter_active_id persisted');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('button:has-text("I CONSENT"), [aria-label*="Log in with a saved"]', { timeout: 180000 });
const c = page.locator('button:has-text("I CONSENT")');
if (await c.isVisible().catch(() => false)) { await c.click(); await sleep(1500); }
await page.waitForSelector('[aria-label*="Log in with a saved"]', { timeout: 120000 });
await page.getByLabel("Log in with a saved configuration's UUID + password").click({ timeout: 40000 });
await page.fill('#login-uuid-input', uuid);
await page.fill('#login-pw-input', PW);
await page.keyboard.press('Enter');
await sleep(15000); // applyServerConfig + the marker reactivation settle

// The Filtering tab: the toggle + the min field restored from the SAVED config.
await page.waitForTimeout(1000);
// Login lands on Overview — navigate to the Filtering tab first (JS click,
// the lantern-sidebar gesture law from task604).
const navOk = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('nav.sidebar-nav .nav-item, nav button, button.nav-item')].find((b) => b.textContent.trim().replace(/\d+$/, '') === 'Filtering');
  if (!btn) return false;
  btn.click(); return true;
});
assert(navOk, 'Filtering nav reachable after login');
await page.waitForTimeout(1200);
const restored = await page.evaluate(() => {
  const head = [...document.querySelectorAll('h3.section-title')].find((el) => el.textContent.trim().startsWith('Bitrate'));
  if (!head) return { navOk: false };
  const sec = head.closest('section');
  const row = [...sec.querySelectorAll('.option-row')].find((r) => r.textContent.includes('Keep streams with unknown bitrate'));
  const sw = row?.querySelector('button[role="switch"]');
  return {
    navOk: true,
    ariaChecked: sw?.getAttribute('aria-checked') ?? null,
    minVal: document.querySelector('#min-bitrate-mbps')?.value ?? null,
  };
});
assert(restored.navOk, 'Filtering tab mounted after login');
assert(restored.ariaChecked === 'false', `SYNC: after login the Unknown-bitrate toggle is restored OFF (got ${restored.ariaChecked})`);
assert(restored.minVal === '5', `SYNC: min_bitrate_mbps restored in the field (got ${JSON.stringify(restored.minVal)})`);

// The Formatter Saved tab: the applied marker rides the same login.
const clicked = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('nav.sidebar-nav .nav-item')].find((b) => b.textContent.includes('Formatter'));
  if (!btn) return false;
  btn.click(); return true;
});
assert(clicked, 'Formatter nav reachable after login');
await sleep(800);
await page.locator('.formatter-tabs [data-tab=saved]').click();
await sleep(600);
const marker = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('[aria-label="Saved formats"] [role="option"]')];
  const row = rows.find((r) => r.textContent.includes('Task610 fmt'));
  return row ? { sel: row.getAttribute('aria-selected') === 'true', text: row.textContent.trim().slice(0, 30) } : null;
});
assert(marker && marker.sel && marker.text.includes('✓'), `SYNC: the applied-format marker restored after login ("${marker?.text}")`);

// No localStorage echo of the new state (the save-gated law).
const lsHits = await page.evaluate(() => Object.keys(localStorage).filter((k) => /unknown.?bitrate|keep_unknown/i.test(k)));
assert(lsHits.length === 0, `localStorage: no unknown-bitrate keys after login (got ${JSON.stringify(lsHits)})`);
assert(pageErrors.length === 0, `zero page errors through the login flow (got ${pageErrors.length}: ${pageErrors[0] || ''})`);

await browser.close();

const purge = await del(`/api/config/delete-user/${uuid}`, { password: PW });
assert(purge.status === 200, `throwaway account purged (${uuid.slice(0, 8)}… → HTTP ${purge.status})`);

console.log(fails ? `\n${fails} FAILURES` : '\nALL PASS');
process.exit(fails ? 1 : 0);
