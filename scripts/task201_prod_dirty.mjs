// Task 201 prod — UI dirty contract with a REAL account on PROD
import { chromium } from 'playwright';
import fs from 'node:fs';
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const cred = JSON.parse(fs.readFileSync('/tmp/task202_cred.json', 'utf8'));
let pass = 0, fail = 0; const errs = [];
const ok = (n, c, g = '') => { if (c) { pass++; console.log(`  PASS ${n}${g ? ' — ' + g : ''}`); } else { fail++; console.log(`  FAIL ${n}${g ? ' — ' + g : ''}`); } };
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
const loadRespP = page.waitForResponse((r) => r.url().includes('/api/config/load/'), { timeout: 30000 });
await page.locator('header button[aria-label^="Log in"]').click();
await page.waitForSelector('#login-modal-title', { timeout: 20000 });
await page.fill('#login-uuid-input', cred.uuid);
await page.fill('#login-pw-input', cred.password);
const t0 = Date.now();
await page.locator('.install-modal-actions button.button.primary').last().click();
const resp = await (await loadRespP).json().catch(() => null);
await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 30000 }).catch(() => {});
ok('prod UI login completes', !!resp, `${Date.now() - t0}ms`);
ok('prod UI login < 3s (v2 fast path)', Date.now() - t0 < 3000, `${Date.now() - t0}ms`);
await page.click('button.nav-item:has-text("Overview")').catch(() => {});
try { await page.waitForSelector('text=All changes saved', { timeout: 5000 }); ok('prod: right after login → All changes saved (img 5060 FIXED)', true); }
catch { const b = await page.textContent('body'); ok('prod: right after login → All changes saved', false, b.includes('Unsaved changes') ? 'shows Unsaved changes' : 'no sync card'); }
await page.waitForTimeout(500);
const body = await page.textContent('body');
ok('no residual "Unsaved changes" on Overview', !body.includes('Unsaved changes'));
ok('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
console.log(`\nPROD UI DIRTY: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail ? 1 : 0);
