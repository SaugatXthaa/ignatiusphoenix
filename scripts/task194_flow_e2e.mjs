// Task 194: full-flow E2E — Configuration Status → Create Password → unique UUID
// → Your Configuration → sign-out → second config (different UUID) → manual login.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7334';
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 160)); });

const T = () => page.evaluate(() => document.body.innerText);
const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// ── 1. fresh load ──
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('text=CONFIGURATION STATUS', { timeout: 30000 }).catch(() => {});
let t = await T();
ok('fresh: Configuration Status card shown', /Configuration Status/i.test(t));
ok('fresh: helper = create-password hint', t.includes("You'll create a password, then get a UUID and install URL."));
ok('fresh: NO install box', !t.includes('Install PhoeniX'));
ok('fresh: NO account sync card', !t.includes('Account sync'));
await page.screenshot({ path: '/tmp/task194_1_fresh.png', fullPage: false });

// ── 2. Save Configuration → Create Password modal ──
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { timeout: 10000 });
t = await T();
ok('modal: Create Password title', t.includes('Create Password'));
ok('modal: exact copy', t.includes('Create a password to protect your configuration.'));
ok('modal: helper texts', t.includes('Password must be at least 6 characters long.') && t.includes('Must match the password above and be at least 6 characters.'));
const saveBtnDisabled = await page.locator('.install-modal button:has-text("Save Configuration")').isDisabled();
ok('modal: submit disabled until valid', saveBtnDisabled === true);
await page.screenshot({ path: '/tmp/task194_2_pwmodal.png' });

// ── 3. set + confirm password → save → NEW uuid ──
await page.fill('#pw1-input', 'task194pass1');
await page.fill('#pw2-input', 'task194pass1');
await page.click('.install-modal button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { state: 'detached', timeout: 30000 });
await page.waitForSelector('text=Your Configuration', { timeout: 30000 });
t = await T();
ok('after save: Your Configuration panel', /your configuration/i.test(t));
ok('after save: credentials subtitle', t.includes('Save these credentials to access your configuration later'));
const uuid1 = await page.inputValue('input[aria-label="Your UUID"]');
ok('after save: fresh UUID shown', uuidRe.test(uuid1), uuid1);
ok('after save: Important box', t.includes('Important:') && t.includes("Save your UUID and password"));
ok('after save: helper = updates hint', t.includes('Updates your saved configuration in the database.'));
ok('after save: native install buttons present', t.includes('Install PhoeniX') && t.includes('Copy Addon URL') && /Clear/.test(t));
ok('after save: Load Configuration button', t.includes('Load Configuration'));
const url1 = await page.inputValue('input[aria-label="Install URL"]');
ok('after save: install URL = account URL', url1.endsWith(`/stremio/${uuid1}/manifest.json`), url1 || 'none');
const lsRegistry = await page.evaluate(() => localStorage.getItem('phoenix-saved-accounts') || '[]');
ok('local: registry recorded uuid', lsRegistry.includes(uuid1));
const syncId = await page.evaluate(() => localStorage.getItem('phoenix-sync-id'));
ok('local: device sync id NOT clobbered by account sid', !syncId.startsWith('u'), syncId);
await page.screenshot({ path: '/tmp/task194_3_yourconfig.png' });

// ── 4. server-side persistence + store bridge ──
const man1 = await page.request.get(`${BASE}/stremio/${uuid1}/manifest.json`);
ok('server: uuid manifest resolves', man1.status() === 200, `HTTP ${man1.status()}`);
const storePush = await page.request.post(`${BASE}/api/config/u${uuid1.replace(/-/g, '')}`, { data: {} }).catch(() => null);
ok('server: account store entry exists (bridge)', storePush && storePush.status() === 200, `HTTP ${storePush ? storePush.status() : 'n/a'}`);

// ── 5. signed-in re-save → SAME uuid (update-in-place) ──
await page.click('button:has-text("Save Configuration")');
await page.waitForTimeout(4000);
const uuid1b = await page.inputValue('input[aria-label="Your UUID"]');
ok('re-save: same uuid (update, not new)', uuid1b === uuid1, `${uuid1b} vs ${uuid1}`);

// ── 6. sign out via topbar → back to fresh state ──
await page.click('button[aria-label*="Sign out"]');
await page.waitForTimeout(800);
t = await T();
ok('sign-out: install box gone', !t.includes('Install PhoeniX'));
ok('sign-out: helper back to create hint', t.includes("You'll create a password, then get a UUID and install URL."));

// ── 7. second configuration → DIFFERENT uuid ──
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { timeout: 10000 });
await page.fill('#pw1-input', 'task194pass2');
await page.fill('#pw2-input', 'task194pass2');
await page.click('.install-modal button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { state: 'detached', timeout: 30000 });
await page.waitForSelector('text=Your Configuration', { timeout: 30000 });
const uuid2 = await page.inputValue('input[aria-label="Your UUID"]');
ok('second save: DIFFERENT uuid generated', uuidRe.test(uuid2) && uuid2 !== uuid1, `${uuid2} ≠ ${uuid1}`);

// ── 8. manual login with the FIRST uuid+password ──
// (the second save auto-opened a session as uuid2 — sign out first)
await page.click('button[aria-label*="Sign out"]');
await page.waitForTimeout(600);
await page.click('button[aria-label*="Log in"]');
await page.waitForSelector('#login-modal-title', { timeout: 10000 });
t = await T();
ok('login modal: exact title', t.includes('Load Saved Configuration'));
ok('login modal: exact copy', t.includes('Enter your UUID and password to load your saved configuration.'));
await page.screenshot({ path: '/tmp/task194_4_login.png' });
// wrong password first → error
await page.fill('#login-uuid-input', uuid1);
await page.fill('#login-pw-input', 'wrongpass');
await page.click('.install-modal button:has-text("Load")');
// Task 194: poll for the rejection — prod latency + bcrypt compare made a
// fixed 2.5s wait flaky (the 401 fires, the message just lands later).
let rejected = false;
for (let i = 0; i < 15 && !rejected; i++) {
  await page.waitForTimeout(2000);
  rejected = /Invalid UUID or password|Load failed/i.test(await T());
}
ok('login: wrong password rejected', rejected);
// correct login
await page.fill('#login-pw-input', 'task194pass1');
await page.click('.install-modal button:has-text("Load")');
await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 30000 });
await page.waitForTimeout(1500);
const uuidBack = await page.inputValue('input[aria-label="Your UUID"]');
ok('login: first configuration restored', uuidBack === uuid1, uuidBack || 'none');
const urlBack = await page.inputValue('input[aria-label="Install URL"]');
ok('login: install box back with account URL', urlBack.endsWith(`/stremio/${uuid1}/manifest.json`), urlBack || 'none');

// ── 9. both manifests still resolve ──
const m1 = await page.request.get(`${BASE}/stremio/${uuid1}/manifest.json`);
const m2 = await page.request.get(`${BASE}/stremio/${uuid2}/manifest.json`);
ok('server: both configs live in Neon-backed store', m1.status() === 200 && m2.status() === 200, `${m1.status()}/${m2.status()}`);

console.log(`\n=== TASK 194 FLOW: ${pass} pass / ${fail} fail ===`);
if (errs.length) console.log('JS ERRORS:\n' + [...new Set(errs)].slice(0, 6).join('\n'));
await browser.close();
process.exit(fail === 0 && errs.length === 0 ? 0 : 1);
