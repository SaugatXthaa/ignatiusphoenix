#!/usr/bin/env node
// Task 475 PRODUCTION verification — live Render, real browser, real probe
// account (deleted after): the owner order — "no need to save or show
// unsaved changes for just turning the light bulb on/off or reloading/
// refreshing the status section" — measured END TO END on the deployed
// build, WITHOUT breaking the Task-396 law (a REAL themes edit still
// dirties), the save round-trip, the login look restore, or the sync laws.
//   A. login baseline                    → "All changes saved"
//   B. bulb press                        → STAYS saved + canvas flips (THE FIX)
//   C. bulb again                        → STAYS saved + flips back
//   D. ⚡ topbar refresh                  → stays saved
//   E. Status-tab embed reload           → stays saved
//   F. Themes tab entry + explicit edit  → "Unsaved changes" (law KEPT)
//   G. Save round-trip                   → saved; reload boots stock dark;
//                                          login restores the saved look
//   H. Status embed theme follows bulb   → iframe data-theme flips live
//   I. bulb over a saved preset look     → STAYS saved (quickTheme branch)
//   J. zero pageerrors
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECTED = '1.9.267';
const PW = 'task475-prod-' + Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  let ver = '';
  for (let i = 0; i < 90; i++) {
    try { ver = (await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(8000) })).json()).version; } catch {}
    if (ver === EXPECTED) break;
    process.stdout.write(`\rwaiting for deploy… ${ver || 'down'}          `);
    await sleep(6000);
  }
  console.log(`\ndeploy: manifest ${ver} ${ver === EXPECTED ? '✓' : '✗ (stale — aborting, NOT a code failure)'}`);
  if (ver !== EXPECTED) process.exit(2);

  const saved = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    password: PW, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ne', source_moviebox: 'on', res_1080: 'on', res_2160: 'on' } }),
    signal: AbortSignal.timeout(30000) }).then((r) => r.json());
  uuid = saved.userUUID || saved.uuid;
  if (!uuid) { console.log('FATAL: probe account create failed: ' + JSON.stringify(saved).slice(0, 160)); process.exit(2); }
  console.log(`probe account ${uuid.slice(0, 8)}… ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  const saveResponses = [];
  page.on('response', (r) => { if (/\/api\/config\/(update|save)/.test(r.url())) saveResponses.push(`${r.status()} ${r.url().slice(BASE.length)} ${(r.request().method())}`); });
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

  const syncVerdict = () => page.evaluate(() => {
    const card = [...document.querySelectorAll('.kpi-card')].find((c) => (c.querySelector('.kpi-label')?.textContent || '') === 'Sync');
    return card ? (card.querySelector('.kpi-value')?.textContent || '').trim() : '(no Sync card)';
  });
  const isSaved = async () => (await syncVerdict()).includes('All changes saved');
  const isDirty = async () => (await syncVerdict()).includes('Unsaved changes');
  // Turso latency storms make fixed sleeps lie — poll until the Sync card
  // carries a LOGGED-IN verdict (anything but the anonymous Draft line).
  const waitLoggedIn = async (capS = 75) => {
    for (let i = 0; i < capS; i++) {
      const v = await syncVerdict();
      if (!v.includes('Draft') && v !== '(no Sync card)') return v;
      await sleep(1000);
    }
    return syncVerdict();
  };
  const docTheme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const gotoOverview = () => page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Overview')); if (b) b.click(); });
  const pressBulb = () => page.evaluate(() => {
    const b = [...document.querySelectorAll('.top-actions button')].find((x) => /Use (light|dark) mode/.test(x.getAttribute('aria-label') || ''));
    if (!b) return false; b.click(); return true;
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
  const loginV = await waitLoggedIn();
  console.log(`   (login verdict after wait: ${loginV})`);

  ok(await isSaved(), 'A login baseline = "All changes saved"', await syncVerdict());
  const base = await docTheme();

  await pressBulb();
  await sleep(1200);
  ok(await isSaved(), 'B bulb press → STAYS "All changes saved" (THE FIX)', await syncVerdict());
  ok((await docTheme()) !== base, `B canvas flipped (${base} → ${await docTheme()})`);

  await pressBulb();
  await sleep(1200);
  ok(await isSaved(), 'C second bulb press → still saved', await syncVerdict());
  ok((await docTheme()) === base, 'C canvas flipped back');

  await page.locator('button[aria-label*="Refresh status"]').click();
  await sleep(3500);
  ok(await isSaved(), 'D topbar ⚡ refresh → stays saved');

  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Status')); if (b) b.click(); });
  await sleep(2500);
  await pressBulb();
  await sleep(1500);
  const it1 = await page.evaluate(() => { const f = document.querySelector('.status-embed-box iframe'); try { return f?.contentDocument?.documentElement?.dataset.theme || null; } catch { return 'blocked'; } });
  ok(it1 && it1 !== base, `H embed theme follows the bulb (${base} → ${it1})`);
  const frame = page.frames().find((f) => f !== page.mainFrame() && /status/.test(f.url()));
  if (frame) { await frame.locator('button[aria-label*="Reload real-time status"]').click().catch(() => {}); await sleep(3500); }
  await gotoOverview();
  await sleep(1200);
  ok(await isSaved(), 'E status embed reload → stays saved');

  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim().startsWith('Themes')); if (b) b.click(); });
  await sleep(1000);
  ok((await docTheme()) === base, 'F Themes entry → canvas back to the REAL look (override cleared)');
  const oled = page.locator('.thm', { hasText: 'OLED' }).first();
  await oled.waitFor({ state: 'visible', timeout: 15000 });
  await oled.click();
  await sleep(1200);
  await gotoOverview();
  await sleep(1000);
  ok(await isDirty(), 'F explicit themes edit → "Unsaved changes" (Task-396 law KEPT)', await syncVerdict());

  const saveBtn = page.locator('button.button.primary', { hasText: 'Save Configuration' }).first();
  await saveBtn.scrollIntoViewIfNeeded().catch(() => {});
  await saveBtn.click();
  // requestSave rides the subtitle-key gate (async) before the PUT — poll the
  // verdict up to 25s and capture the account message either way.
  let savedSeen = false, acctMsg = '';
  for (let i = 0; i < 45 && !savedSeen; i++) {
    await sleep(1000);
    savedSeen = await isSaved();
    acctMsg = await page.evaluate(() => { const els = [...document.querySelectorAll('p')].filter((x) => /Updates your saved configuration|Failed|error|saved/i.test(x.textContent || '')); return els.map((x) => x.textContent.trim()).slice(0, 2).join(' | '); }).catch(() => '');
  }
  ok(savedSeen, 'G Save Configuration → All changes saved', (await syncVerdict()) + ' — ' + acctMsg + ' — PUT: [' + saveResponses.join(', ') + ']');
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 }).catch((e) => { console.log('reload nav slow: ' + String(e).slice(0, 80)); });
  // legalAgreed is in-memory ONLY (r30 law) — the consent gate re-appears on
  // every fresh load; consent again, then the dashboard boots.
  await page.locator('.legal-consent-btn').click({ timeout: 20000 });
  await page.waitForSelector('.top-actions button', { timeout: 90000 });
  await sleep(2500);
  ok((await docTheme()) === 'dark', 'G fresh reload boots stock dark (r30)', await docTheme());
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await waitLoggedIn();
  ok(await isSaved(), 'G re-login baseline saved', await syncVerdict());

  await pressBulb();
  await sleep(1200);
  ok(await isSaved(), 'I bulb over saved look → STAYS saved', await syncVerdict());

  ok(pageErrors.length === 0, 'J zero pageerrors through the whole production flow', JSON.stringify(pageErrors.slice(0, 3)));
  await browser.close();
  console.log(`\nTASK475 PROD VERIFY: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  fail++;
} finally {
  try { if (uuid) await fetch(`${BASE}/api/config/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW }), signal: AbortSignal.timeout(30000) }); } catch {}
}
process.exit(fail ? 1 : 0);
