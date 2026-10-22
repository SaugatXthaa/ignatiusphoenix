// Task 200 — REAL UI login flow on prod: open /configure, log in through the
// Load Saved Configuration dialog (same flow as img 5056), time the full
// "Loading…" → signed-in transition, and assert the loaded state.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const cred = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task200_test_account.json.fresh', 'utf8'));
const errs = [];
let pass = 0, fail = 0;
const ok = (n, c, g = '') => { if (c) { pass++; console.log(`  PASS ${n}${g ? ' — ' + g : ''}`); } else { fail++; console.log(`  FAIL ${n}${g ? ' — ' + g : ''}`); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errs.push('[pageerror] ' + String(e)));

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });

// open the Load Saved Configuration dialog via the header login button
await page.locator('header button[aria-label^="Log in"]').click();
await page.waitForSelector('#login-modal-title', { timeout: 20000 });
await page.fill('#login-uuid-input', cred.uuid);
await page.fill('#login-pw-input', cred.password);

// TIME the login: submit → dialog detached (this is the img 5056 "Loading…" state)
const t0 = Date.now();
await page.locator('.install-modal-actions button.button.primary').last().click();
let loginMs = null;
try {
  await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  loginMs = Date.now() - t0;
} catch { /* dialog never closed */ }
ok('UI login completes (dialog closes)', loginMs !== null, loginMs ? `${loginMs}ms` : 'never closed in 60s');
ok('UI login < 5s (was ~5-10s+ on cost-12 + sequential RTs)', loginMs !== null && loginMs < 5000, loginMs ? `${loginMs}ms` : '');

// signed-in evidence: sidebar chip flips to "Saved configuration <uuid-prefix> · Stored in …"
await page.waitForSelector('.sidebar button:has-text("Saved configuration")', { timeout: 30000 });
const chip = await page.textContent('.sidebar button:has-text("Saved configuration")');
ok('sidebar chip = Saved configuration + uuid', chip.includes(cred.uuid.slice(0, 8)), chip.replace(/\s+/g, ' ').slice(0, 60));

// Account tab shows the session uuid (rendered TRUNCATED — "Signed in as 0c956987…")
await page.click('button.nav-item:has-text("Account")');
await page.waitForTimeout(800);
const acct = await page.textContent('body');
ok('Account tab: Signed in as <uuid-prefix>', acct.includes(`Signed in as ${cred.uuid.slice(0, 8)}…`), `prefix ${cred.uuid.slice(0, 8)}…`);

// Overview: login confirmation banner present. NOTE: the baseline-clean Sync
// card contract ("All changes saved" right after login) is proven by
// task198_prod_verify P3 for UI-SHAPED configs — this battery's account was
// written with synthetic API shapes (unknown keys), which the page ignores by
// design and therefore reports honestly as Unsaved changes until re-saved.
await page.click('button.nav-item:has-text("Overview")');
await page.waitForTimeout(1200);
const ov = await page.textContent('body');
ok('Overview: login confirmation banner', ov.includes('Configuration loaded — this device now syncs with that UUID.'));
ok('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

console.log(`\nUI LOGIN: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail ? 1 : 0);
