#!/usr/bin/env node
// Task 201 — UI dirty-state battery (img 5060 complaint, REAL browser flow).
//
// User contract being proven:
//   ① login with uuid+password → Overview shows "All changes saved"
//      (NOT "Unsaved changes") without touching anything;
//   ② change a setting → "Unsaved changes" appears (honest dirty);
//   ③ do NOT save, reload, login again → "All changes saved" again AND the
//      stored config is byte-identical (configHash equal) — nothing persists
//      until the user presses Save with confirmation.
//
// Runs against a LOCAL server (BASE) with the hermetic pg preload so the
// account flow is fully exercised without touching the production database.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7322';
const PW = 'Task201!dirty';
let pass = 0, fail = 0;
const errs = [];
const ok = (n, c, g = '') => { if (c) { pass++; console.log(`  PASS ${n}${g ? ' — ' + g : ''}`); } else { fail++; console.log(`  FAIL ${n}${g ? ' — ' + g : ''}`); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errs.push('[pageerror] ' + String(e)));

async function login(uuid, pw) {
  const loadRespP = page.waitForResponse((r) => r.url().includes('/api/config/load/') && r.request().method() === 'POST', { timeout: 30000 });
  await page.locator('header button[aria-label^="Log in"]').click();
  await page.waitForSelector('#login-modal-title', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', pw);
  const t0 = Date.now();
  await page.locator('.install-modal-actions button.button.primary').last().click();
  let resp = null;
  try { resp = await (await loadRespP).json(); } catch { /* handled by caller */ }
  await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 20000 }).catch(() => {});
  return { resp, ms: Date.now() - t0 };
}
async function syncCardText() {
  // The Overview SYNC card state line
  await page.click('button.nav-item:has-text("Overview")').catch(() => {});
  try {
    await page.waitForSelector('text=All changes saved', { timeout: 4000 });
    return 'All changes saved';
  } catch {
    const body = await page.textContent('body');
    return body.includes('Unsaved changes') ? 'Unsaved changes' : 'unknown';
  }
}

// ── ① fresh save through the UI (Create Password dialog) ────────────────────
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
const saveRespP = page.waitForResponse((r) => r.url().includes('/api/config/save'), { timeout: 30000 });
await page.locator('button:has-text("Save Configuration")').first().click();
await page.waitForSelector('#pw-modal-title', { timeout: 15000 });
await page.fill('#pw1-input', PW);
await page.fill('#pw2-input', PW);
await page.locator('.install-modal-actions button.button.primary').last().click();
const saveResp = await (await saveRespP).json();
const uuid = saveResp.userUUID;
ok('fresh UI save mints a uuid', !!uuid, uuid ? uuid.slice(0, 8) + '…' : 'none');

// ── ② right after save: All changes saved ───────────────────────────────────
let st = await syncCardText();
ok('after save: All changes saved', st === 'All changes saved', st);

// ── ③ reload + login → All changes saved (the img 5060 bug) ────────────────
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
const login1 = await login(uuid, PW);
ok('login completes', !!login1.resp, `${login1.ms}ms`);
ok('login < 5s (v2 fast path)', login1.ms < 5000, `${login1.ms}ms`);
const loadHash1 = login1.resp?.config?.configHash || null;
await page.click('button.nav-item:has-text("Overview")').catch(() => {});
st = await syncCardText();
ok('right after login: All changes saved (NOT Unsaved changes)', st === 'All changes saved', st);

// ── ④ change a setting → honest Unsaved changes ─────────────────────────────
await page.click('button.nav-item:has-text("Sources")');
await page.waitForSelector('.provider-card', { timeout: 15000 });
await page.locator('.provider-card.is-selected').first().click();
st = await syncCardText();
ok('after a real settings change: Unsaved changes', st === 'Unsaved changes', st);

// ── ⑤ do NOT save; reload; login again → clean again, config unchanged ─────
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
const login2 = await login(uuid, PW);
ok('second login completes', !!login2.resp, `${login2.ms}ms`);
const loadHash2 = login2.resp?.config?.configHash || null;
st = await syncCardText();
ok('reload+login after unsaved edits: All changes saved', st === 'All changes saved', st);
ok('stored config UNCHANGED (configHash identical)', !!loadHash1 && loadHash1 === loadHash2, `${loadHash1} vs ${loadHash2}`);

// ── ⑥ sign out → defaults, no other config's data ──────────────────────────
await page.click('header button[aria-label^="Sign out"]').catch(() => { /* fallthrough */ });
await page.waitForTimeout(800);
const body = await page.textContent('body');
ok('sign-out returns to defaults (Draft state)', body.includes('Draft — not saved') || body.includes('default configuration'), '');

ok('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

console.log(`\nUI DIRTY-STATE: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail ? 1 : 0);
