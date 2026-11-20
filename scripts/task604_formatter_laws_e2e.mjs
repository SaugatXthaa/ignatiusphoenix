// Task 604 — the FORMATTER activation-laws e2e (the configure-UI half of the owner report).
// Owner: "fix our formatter saved after activate and reload the page and logging in again and
// when i check its doesnot show the activated box and does not properly activated and if i do
// changes for formats again without pressing it again it doesn't shows modify the saved, after
// i tap again and activate then only it shows the modify the saved. Fix it as well, after
// active and reload the page and logging again make it activated without needing to activate
// again and again and use only the activated like its working right now for using the
// activated formatter only."
// Proven here, as a user, against the LIVE dashboard on a local server:
//   A. live round trip: login → create format → activate → Save Configuration → reload →
//      login again → the Saved row is STILL "1. ✓ Mine" without re-tapping, and editing the
//      templates shows the "Modified — Save to keep" pill immediately (provenance restored).
//   B. the exact reported wipe (a returning user with an ACTIVATED VERSION): seeded
//      formatter_templates + formatter_active_id + local_versions + activated_version_id →
//      reload → login → the Task-240 version reactivation fires → PRE-FIX it wiped the
//      applied-format marker (the reported bug); NOW the value-based re-derivation in
//      applyServerConfig restores the ✓ and the modify provenance.
// Run: node scripts/task604_formatter_laws_e2e.mjs [BASE]   (BASE absent = local no-DB boot;
// the account layer needs the durable DB, so the real walk targets PRODUCTION with TWO
// throwaway accounts that are PURGED in the finally block — the task599b pattern. The
// owner's own account is never touched: every request only ever names the throwaway UUIDs.)
import { spawn } from 'child_process';
import { chromium } from 'playwright';

const BASE = process.argv[2] || '';
const IS_PROD = /onrender\.com/.test(BASE);
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (p, body) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
  const raw = await r.text();
  return { status: r.status, json: (() => { try { return JSON.parse(raw); } catch { return null; } })() };
};

let server = null;
if (!BASE) {
  server = spawn('node', ['src/index.js'], { cwd: '/home/z/my-project/phoenix-analysis', env: { ...process.env, PORT: '7791' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});
}
const base = BASE || 'http://127.0.0.1:7791';
for (let i = 0; i < 90; i++) { try { const r = await fetch(base + '/health'); if (r.ok) break; } catch {} await sleep(500); }

const browser = await chromium.launch();
const throwaways = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e)));

// React-controlled textareas need the native setter + an input event.
const setTa = (el, v) => {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

async function bootToApp() {
  // Render wakes + the bundle mount can take a while; the consent gate renders AT mount.
  await page.waitForSelector('button:has-text("I CONSENT"), [aria-label*="Log in with a saved"]', { timeout: 180000 });
  const c = page.locator('button:has-text("I CONSENT")');
  if (await c.isVisible().catch(() => false)) { await c.click(); }
  await page.waitForSelector('[aria-label*="Log in with a saved"]', { timeout: 120000 });
  await sleep(1500);
}
async function login(uuid, pw) {
  await page.goto(base + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await bootToApp();
  await page.getByLabel("Log in with a saved configuration's UUID + password").click({ timeout: 40000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', pw);
  await page.keyboard.press('Enter');
  await sleep(IS_PROD ? 8000 : 5000); // applyServerConfig + the Task-240 marker reactivation settle
}
async function openFormatterSaved() {
  // the sidebar rides the Task-576 lantern animation (FROZEN code) — playwright's
  // stability wait can never settle there; the JS click bypasses it (same gesture).
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('nav.sidebar-nav .nav-item')].find((b) => b.textContent.includes('Formatter'));
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!clicked) throw new Error('Formatter nav item not found');
  await sleep(600);
  await page.locator('.formatter-tabs [data-tab=saved]').click();
  await sleep(400);
}
const savedRowText = () => page.evaluate(() => {
  const row = document.querySelector('[aria-label="Saved formats"] [role="option"] .mp-main, [aria-label="Saved formats"] [role="option"] button');
  const rows = [...document.querySelectorAll('[aria-label="Saved formats"] [role="option"]')];
  return rows.map((r) => {
    const b = r.querySelector('button');
    return b ? b.textContent.trim() : r.textContent.trim();
  });
});

try {
  /* ── Phase A: the LIVE round trip — create, activate, save, reload, login ── */
  // The seed carries two sources + quality tiers 'on' — an API-created config without
  // res_*/source_* keys restores with canGenerate=false (every checkbox absent = off) and
  // the Save Configuration press is a silent no-op (requestSave's guard) — the exact
  // "why did the save never persist" the first run hit. A real user's account always has
  // selections; the throwaway mirrors one.
  const acct = await post('/api/config/save', {
    password: 'task604-pw',
    config: {
      formatter_name: '', formatter_description: '',
      source_moviebox: 'on', source_cinewave: 'on',
      res_2160: 'on', res_1080: 'on', res_720: 'on', res_480: 'on',
    },
  });
  t('A0 account created via API', acct.status === 200 && !!acct.json?.userUUID, JSON.stringify(acct.json || acct.status));
  const uuidA = acct.json.userUUID;
  throwaways.push([uuidA, 'task604-pw']);

  await login(uuidA, 'task604-pw');
  const authed = await page.evaluate(() => document.body.textContent.includes('Stored on server'));
  t('A1 login lands authed', authed);

  await openFormatterSaved();
  const emptyRows = await savedRowText();
  t('A2 fresh account: the Saved tab is empty', emptyRows.length === 0, emptyRows);

  // create the format in the Editor tab
  await page.locator('.formatter-tabs [data-tab=editor]').click();
  await sleep(300);
  await page.evaluate(() => {
    const tas = [...document.querySelectorAll('textarea')].filter((ta2) => ta2.placeholder.includes('stream name') || ta2.placeholder.includes('stream description'));
    const setTa2 = (el, v) => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    for (const ta2 of tas) setTa2(ta2, ta2.placeholder.includes('stream name') ? '{stream.provider}·TASK604' : 'TASK604 {stream.year}');
  });
  await sleep(400);
  await page.locator('button.tool-button.is-primary').first().click(); // Save → naming dialog
  await sleep(400);
  await page.fill('[aria-label="Format name"]', 'Mine');
  await page.getByRole('button', { name: 'Save format' }).click();
  await sleep(600);
  t('A3 Save format creates the row "1. ✓ Mine" (born applied — the Task-169 save law)',
    (await savedRowText()).join('|') === '1. ✓ Mine', await savedRowText());

  // ACTIVATE it (the reported flow: the user activates the format)
  await page.evaluate(() => { document.querySelector('[aria-label="Saved formats"] [role="option"] button').click(); });
  await sleep(400);
  const activatedNow = await savedRowText();
  t('A4 activate marks "1. ✓ Mine"', activatedNow.join('|') === '1. ✓ Mine', activatedNow);

  // Save Configuration (authed → the account chip press persists to the server). The press
  // can land while the login key tests hold the gate — retry until the chip reads Saved ✓.
  let savedNote = '';
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => {
      const chip = [...document.querySelectorAll('.account-chip')].find((c) => c.textContent.includes('Stored on server'))
        || [...document.querySelectorAll('.account-chip')][0];
      if (chip) chip.click();
    });
    await sleep(3000);
    savedNote = await page.evaluate(() => [...document.querySelectorAll('.account-sub')].map((s) => s.textContent).join(' | '));
    if (savedNote.includes('Saved ✓')) break;
  }
  t('A5 Save Configuration lands ("Saved ✓")', savedNote.includes('Saved ✓'), savedNote);
  const persisted = await post(`/api/config/load/${uuidA}`, { password: 'task604-pw' });
  const pc = persisted.json?.config || persisted.json || {};
  t('A5b the server copy carries the format + the applied marker',
    Array.isArray(pc.formatter_templates) && pc.formatter_templates.length === 1 && pc.formatter_active_id === pc.formatter_templates[0].id,
    { templates: (pc.formatter_templates || []).length, marker: pc.formatter_active_id || null });

  // RELOAD + login again — the exact reported flow
  await login(uuidA, 'task604-pw');
  await openFormatterSaved();
  const restoredRows = await savedRowText();
  t('A6 THE FIX: after reload+login the format is STILL activated ("1. ✓ Mine" without re-tapping)',
    restoredRows.join('|') === '1. ✓ Mine', restoredRows);

  // THE FIX #2: editing the activated format offers "Save modified" WITHOUT re-tapping the row
  await page.locator('.formatter-tabs [data-tab=editor]').click();
  await sleep(300);
  await page.evaluate(() => {
    const ta2 = [...document.querySelectorAll('textarea')].find((x) => x.placeholder.includes('stream name'));
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(ta2, ta2.value + 'X');
    ta2.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(400);
  const pill = await page.evaluate(() => ({
    pill: (document.querySelector('.dirty-pill') || {}).textContent || '',
    saveBtn: (document.querySelector('button.tool-button.is-primary') || {}).textContent || '',
  }));
  t('A7 THE FIX: the edit shows "Modified — Save to keep" + "Save modified" WITHOUT re-tapping the row',
    pill.pill.includes('Modified') && pill.saveBtn.includes('Save modified'), pill);

  /* ── Phase B: the EXACT reported wipe — a returning user with an ACTIVATED VERSION ── */
  const iso = new Date().toISOString();
  const seed = {
    formatter_name: 'FN-B', formatter_description: 'FD-B',
    formatter_templates: [{ id: 'tfmt1', label: 'Mine', name: 'FN-B', description: 'FD-B', savedAt: iso }],
    formatter_active_id: 'tfmt1',
    activated_version_id: 'vfmt1',
    local_versions: [{ id: 'vfmt1', label: 'V1', createdAt: iso, config: { formatter_name: 'FN-B', formatter_description: 'FD-B' } }],
  };
  const acctB = await post('/api/config/save', { password: 'task604-pw-b', config: seed });
  t('B0 seeded account created (templates + active marker + activated version)', acctB.status === 200 && !!acctB.json?.userUUID, JSON.stringify(acctB.json || acctB.status));
  throwaways.push([acctB.json.userUUID, 'task604-pw-b']);
  const seedBack = await post(`/api/config/load/${acctB.json.userUUID}`, { password: 'task604-pw-b' });
  const sbc = seedBack.json?.config || seedBack.json || {};
  t('B0b the stored seed KEEPS the marker + the version (server normalization did not eat it)',
    sbc.formatter_active_id === 'tfmt1' && Array.isArray(sbc.local_versions) && sbc.local_versions.length === 1 && sbc.activated_version_id === 'vfmt1',
    { marker: sbc.formatter_active_id || null, versions: (sbc.local_versions || []).length });

  await login(acctB.json.userUUID, 'task604-pw-b');
  const reactivated = await page.evaluate(() => document.body.textContent.includes('Restored your last activated version'));
  const armed = await page.evaluate(() => [...document.querySelectorAll('.account-sub')].some((s) => s.textContent.includes('Tap to save this version')));
  t('B1 the Task-240 version reactivation fired (the exact wipe precondition)', reactivated || armed, { note: reactivated, armedChip: armed });
  await openFormatterSaved();
  const rowsB = await savedRowText();
  t('B2 THE FIX (the reported bug): after reload+login with an ACTIVATED VERSION the format is STILL "1. ✓ Mine"',
    rowsB.join('|') === '1. ✓ Mine', rowsB);
  await page.locator('.formatter-tabs [data-tab=editor]').click();
  await sleep(300);
  await page.evaluate(() => {
    const ta2 = [...document.querySelectorAll('textarea')].find((x) => x.placeholder.includes('stream name'));
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(ta2, ta2.value + 'Y');
    ta2.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(400);
  const pillB = await page.evaluate(() => ({
    pill: (document.querySelector('.dirty-pill') || {}).textContent || '',
    saveBtn: (document.querySelector('button.tool-button.is-primary') || {}).textContent || '',
  }));
  t('B3 THE FIX: the modify pill returns after login WITHOUT re-tapping (provenance rides the marker)',
    pillB.pill.includes('Modified') && pillB.saveBtn.includes('Save modified'), pillB);

  t('zero page errors through every phase', consoleErrors.length === 0, consoleErrors.slice(0, 2));
} catch (e) {
  t('suite completed', false, e.message);
} finally {
  await browser.close();
  // purge the throwaways (the task599b law — production never keeps them)
  for (const [u, p] of throwaways) {
    for (let i = 1; i <= 3; i++) {
      try {
        const del = await fetch(`${base}/api/config/delete-user/${u}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: p }) });
        if (del.status === 200) { console.log(`purged throwaway ${u.slice(0, 8)}…`); break; }
      } catch {}
      await sleep(6000);
    }
  }
  if (server) server.kill();
}

console.log(`\n${pass} ok / ${fail} FAIL`);
if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
