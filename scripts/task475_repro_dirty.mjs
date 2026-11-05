#!/usr/bin/env node
// Task 475 REPRODUCTION (verify FIRST — no code touched yet): on PRODUCTION
// 1.9.266, measure which of the owner's three "normal tasks" actually lights
// the Overview Sync card "Unsaved changes":
//   A. fresh login baseline            → expect "All changes saved"
//   B. topbar ⚡ Refresh status press  → code says it cannot dirty (statusData
//                                        is not a configDirty dep) — MEASURE.
//   C. Status-tab embed reload press   → iframe-local — MEASURE.
//   D. topbar bulb press               → code says look/theme rides
//                                        buildConfig → dirty — MEASURE (bug).
//   E. Themes-tab explicit preset edit → Task-396 law: MUST dirty (control).
// Probe account deleted afterwards. Zero code changes in this script.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECTED = '1.9.266';
const PW = 'task475-prod-' + Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let uuid = null;
try {
  let ver = '';
  for (let i = 0; i < 60; i++) {
    try { ver = (await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(8000) })).json()).version; } catch {}
    if (ver === EXPECTED) break;
    process.stdout.write(`\rwaiting for deploy… ${ver || 'down'}          `);
    await sleep(6000);
  }
  console.log(`deploy: manifest ${ver} ${ver === EXPECTED ? '✓' : '✗ (stale — aborting)'}`);
  if (ver !== EXPECTED) process.exit(2);

  const saved = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    password: PW, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ne' } }),
    signal: AbortSignal.timeout(30000) }).then((r) => r.json());
  uuid = saved.userUUID || saved.uuid;
  if (!uuid) { console.log('FATAL: probe account create failed: ' + JSON.stringify(saved).slice(0, 160)); process.exit(2); }
  console.log(`probe account ${uuid.slice(0, 8)}… ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

  const syncVerdict = async () => page.evaluate(() => {
    const card = [...document.querySelectorAll('.kpi-card')].find((c) => (c.querySelector('.kpi-label')?.textContent || '') === 'Sync');
    if (!card) return '(no Sync card)';
    const hint = card.querySelector('.kpi-hint');
    const val = card.querySelector('.kpi-value');
    return (val?.textContent || '').trim() + ' | ' + (hint?.textContent || '').trim();
  });

  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('.legal-consent-btn').click({ timeout: 20000 });
  await page.waitForSelector('.top-actions button', { timeout: 45000 });
  await sleep(1200);
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(9000); // login + restore (no keys → no key-test wait needed, but allow settle)

  const A = await syncVerdict();
  console.log(`A. login baseline            → ${A}`);

  // B. topbar ⚡ Refresh status
  await page.locator('button[aria-label*="Refresh status"]').click();
  await sleep(3500);
  const B = await syncVerdict();
  console.log(`B. topbar refresh status     → ${B}`);

  // C. Status tab embed reload
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Status')); if (b) b.click(); });
  await sleep(2500);
  const frame = page.frames().find((f) => f !== page.mainFrame() && /status/.test(f.url()));
  if (frame) {
    await frame.locator('button[aria-label*="Reload real-time status"]').click().catch(() => {});
    await sleep(3500);
  } else { console.log('   (status iframe not found — C skipped)'); }
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Overview')); if (b) b.click(); });
  await sleep(1200);
  const C = await syncVerdict();
  console.log(`C. status embed reload       → ${C}`);

  // D. topbar bulb
  const bulbLabel = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.top-actions button')].find((x) => /Use (light|dark) mode/.test(x.getAttribute('aria-label') || ''));
    if (!b) return null; b.click(); return b.getAttribute('aria-label');
  });
  await sleep(1500);
  const D = await syncVerdict();
  console.log(`D. bulb press (${bulbLabel})  → ${D}`);

  // E. Themes explicit edit (control — Task 396 law)
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Themes')); if (b) b.click(); });
  await sleep(1200);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.section .thm, .section button')].find((x) => (x.textContent || '').trim() === 'OLED'); if (b) b.click(); });
  await sleep(1200);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Overview')); if (b) b.click(); });
  await sleep(1200);
  const E = await syncVerdict();
  console.log(`E. themes explicit edit      → ${E}`);

  console.log(`\npageErrors: ${pageErrors.length}${pageErrors.length ? ' — ' + JSON.stringify(pageErrors.slice(0, 3)) : ''}`);
  console.log('\nREPRO VERDICT (expected on 1.9.266): A saved · B saved · C saved · D UNSAVED (bug) · E UNSAVED (Task-396 law)');
  await browser.close();
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  process.exitCode = 1;
} finally {
  try { if (uuid) await fetch(`${BASE}/api/config/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW }), signal: AbortSignal.timeout(30000) }); } catch {}
}
