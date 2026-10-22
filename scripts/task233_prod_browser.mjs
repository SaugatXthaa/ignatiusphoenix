// Task 233 prod browser e2e — the EXACT user scenario, real deployment, real
// Neon, real login, NO mocks:
//   1. gear deep link ?version=<msId> → locked login;
//   2. login → Movies & Series auto-activates (probe account restores AIO active);
//   3. Delete AIO → immediate server durability note;
//   4. RELOAD → login again → AIO card is GONE (no resurrection — the exact
//      "removed it and it's still showing" regression, now impossible);
//   5. M&S card still Activated ✓ after the reload (marker survived too).
// The probe account is re-seeded by scripts/task233_prod_verify.sh (run it first).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const UUID = '233e0f11-22a2-4b33-8c44-d555e66677aa';
const V = { aio: 'vaio233p1', ms: 'vms233p22' };
const PW = 'Tt233x-probe-pw';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };
const cardOf = (page, label) => page.evaluate((lbl) => {
  const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
  for (const s of strongs) {
    let el = s;
    for (let i = 0; i < 6 && el; i++) {
      el = el.parentElement;
      if (el && [...el.querySelectorAll('button')].some((b) => ['Activate', 'Activated ✓'].includes(b.textContent.trim()))) {
        return { buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()) };
      }
    }
  }
  return null;
}, label);

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));

  // 1) gear deep link → locked login
  await page.goto(`${BASE}/stremio/${UUID}/configure?version=${V.ms}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 45000 });
  t(await page.locator('#login-uuid-input').inputValue() === UUID, 'login UUID locked');

  // 2) login → auto-activation
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal:has(#login-pw-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 45000 });
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  try { await page.waitForSelector('text=Opened from the "Movies & Series" addon', { timeout: 8000 }); t(true, 'gear-open note'); } catch { t(false, 'gear-open note'); }
  const ms = await cardOf(page, 'Movies & Series');
  t(Boolean(ms) && ms.buttons.includes('Activated ✓'), 'M&S auto-activated (was AIO on the server)');
  const aio = await cardOf(page, 'AIO');
  t(Boolean(aio) && aio.buttons.includes('Activate'), 'AIO card shows plain Activate');

  // 3) Delete AIO → durable immediately
  await page.evaluate((lbl) => {
    const strongs = [...document.querySelectorAll('strong')].filter((e) => e.textContent.trim() === lbl);
    for (const s of strongs) {
      let el = s;
      for (let i = 0; i < 6 && el; i++) {
        el = el.parentElement;
        if (el && [...el.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Delete')) {
          [...el.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete').click();
          return;
        }
      }
    }
    throw new Error('AIO card not found');
  }, 'AIO');
  await page.waitForSelector('#version-delete-modal-title', { timeout: 10000 });
  await page.locator('.install-modal:has(#version-delete-modal-title) button.primary', { hasText: 'Delete' }).click();
  try { await page.waitForSelector('text="AIO" deleted — removed from the saved configuration on the server too.', { timeout: 15000 }); t(true, 'server-durability note after delete'); } catch { t(false, 'server-durability note after delete'); }

  // 4) RELOAD → login again → AIO must be GONE (real Neon persistence)
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('[aria-label="Log in with a saved configuration\'s UUID + password"]').click({ timeout: 20000 });
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', UUID);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal:has(#login-pw-input) button.primary', { hasText: 'Load' }).click();
  await page.waitForSelector('#login-uuid-input', { state: 'detached', timeout: 45000 });
  await page.locator('button.nav-item:has(span:text("Account"))').click();
  await page.waitForTimeout(1500);
  const aioAfter = await cardOf(page, 'AIO');
  t(aioAfter === null, 'AIO card is GONE after reload+login (no resurrection)');
  const msAfter = await cardOf(page, 'Movies & Series');
  t(Boolean(msAfter) && msAfter.buttons.includes('Activated ✓'), 'M&S still Activated ✓ after the reload (marker survived)');

  await page.screenshot({ path: '/home/z/my-project/scripts/task233_prod_after_reload.png', fullPage: true });
} finally {
  await browser.close();
}

console.log(`task233_prod_browser: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
