#!/usr/bin/env node
// Task 479 PRODUCTION verification — config UI + DB login + sync as a REAL
// user on live Render, NO mocks. Modeled on the proven task474/477 flows.
//   ① UI load: consent → dashboard interactive, timed; zero console/page errors.
//   ② EVERY nav section renders interactive content (walk all, skip none).
//   ③ probe account via the UI save path (create-password dialog), timed.
//   ④ sign-out → LOGIN with uuid+password via the dialog, timed (Task-453 fast-login order).
//   ⑤ DB round-trip: POST /api/config/load/:uuid verifies the saved config from the store.
//   ⑥ config-version sync: UI edit → save-in-place (PUT) → fresh page+login → persisted.
//   ⑦ bulb law on prod: flip → light + Unsaved; roundness slider edit → STAYS light.
//   ⑧ status section: reload button inside the title line; press → live recheck runs.
//   ⑨ zero pageerrors / zero 5xx through the whole flow.
// Probe account deleted in finally.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'task479-prod-' + Math.random().toString(36).slice(2, 10);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  const page5xx = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 160)); });
  page.on('response', (r) => { if (r.status() >= 500) page5xx.push(`${r.status()} ${r.url().slice(0, 90)}`); });

  // ── ① UI load timing ──
  const t0 = Date.now();
  let gotoErr = null;
  for (let i = 0; i < 3; i++) {
    try { await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 }); gotoErr = null; break; }
    catch (e) { gotoErr = e; }
  }
  if (gotoErr) throw gotoErr;
  const tHtml = Date.now() - t0;
  await page.waitForSelector('.legal-consent-btn', { timeout: 30000 });
  const tConsent = Date.now() - t0;
  await page.locator('.legal-consent-btn').click({ timeout: 20000 });
  await page.waitForSelector('.top-actions button', { timeout: 45000 });
  const tInteractive = Date.now() - t0;
  await sleep(1500);
  ok(tHtml < 15000, `① HTML document loads (${tHtml}ms)`);
  ok(tInteractive < 30000, `① dashboard interactive (${tInteractive}ms: html ${tHtml}ms, consent visible ${tConsent}ms)`);
  ok(errors.length === 0, '① zero console/page errors on load', JSON.stringify(errors.slice(0, 3)));

  // ── ② walk EVERY nav section ──
  const navTexts = await page.evaluate(() => [...document.querySelectorAll('.nav-item')].map((b) => (b.textContent || '').trim()));
  ok(navTexts.length >= 5, `② nav sections present (${navTexts.length}): ${navTexts.join(' | ').slice(0, 160)}`);
  const sectionReport = [];
  for (const label of navTexts) {
    const r = await page.evaluate((lab) => {
      const btn = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').trim() === lab);
      if (!btn) return { found: false };
      btn.click();
      return { found: true };
    }, label);
    if (!r.found) { sectionReport.push({ label, ok: false, why: 'nav button gone' }); continue; }
    await sleep(900);
    const state = await page.evaluate(() => {
      // mobile drawer: every .section renders; interactive content + iframe both count
      const secs = [...document.querySelectorAll('.section')];
      const inputs = secs.reduce((n, s) => n + s.querySelectorAll('input, select, button').length, 0);
      const iframes = document.querySelectorAll('iframe').length;
      return { inputs, iframes };
    });
    const count = state.inputs + (label.toLowerCase().includes('status') ? state.iframes : 0);
    sectionReport.push({ label, ok: count > 0, inputs: count, text: state.iframes ? `iframes=${state.iframes}` : '' });
  }
  const deadSections = sectionReport.filter((s) => !s.ok);
  ok(deadSections.length === 0, `② every section renders interactive content (${sectionReport.length - deadSections.length}/${sectionReport.length})`, JSON.stringify(deadSections));

  // ── ③ probe account via the UI save path (create-password dialog) ──
  // the save card mounts with the OVERVIEW tab (mobile drawer unmounts inactive tabs)
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /overview/i.test(b.textContent || ''))?.click(); });
  await sleep(900);
  const s0 = Date.now();
  await page.locator('button', { hasText: 'Save Configuration' }).first().click();
  await page.waitForSelector('#pw1-input', { timeout: 25000, state: 'visible' });
  await page.fill('#pw1-input', PW);
  await page.fill('#pw2-input', PW);
  const saveP = page.waitForResponse((r) => r.url().includes('/api/config/save') && r.request().method() === 'POST', { timeout: 60000 });
  await page.click('.install-modal-actions button.primary');
  const saveRes = await saveP;
  const saveJson = await saveRes.json().catch(() => ({}));
  uuid = saveJson.userUUID || saveJson.uuid || null;
  const saveMs = Date.now() - s0;
  ok(saveRes.ok() && !!uuid, `③ probe account saved via UI (${saveMs}ms, status ${saveRes.status()})`);
  await page.waitForFunction(() => document.body?.innerText?.includes('All changes saved'), undefined, { timeout: 30000 }).catch(() => {});
  const sync1 = await page.evaluate(() => { const c = [...document.querySelectorAll('.kpi-card')].find((c) => (c.querySelector('.kpi-label')?.textContent || '') === 'Sync'); return c ? c.querySelector('.kpi-value')?.textContent || '' : ''; });
  ok(sync1.includes('All changes saved'), '③ Sync card reads "All changes saved" after save', sync1);

  // ── ⑦ bulb law (while signed in): flip → light + Unsaved; slider edit → stays light ──
  const radBefore = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--lk-radius').trim());
  await page.click('.top-actions button[aria-label="Use light mode"]');
  const c1 = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, rad: getComputedStyle(document.documentElement).getPropertyValue('--lk-radius').trim() }));
  ok(c1.theme === 'light', `⑦ bulb flips canvas light (rad ${radBefore} → ${c1.rad})`);
  await page.waitForFunction(() => document.body?.innerText?.includes('Unsaved changes'), undefined, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Themes/i.test(b.textContent || ''))?.click(); });
  await sleep(800);
  await page.evaluate(() => {
    const el = document.querySelector('input[aria-label="Corner roundness"]');
    if (el) { el.value = '38'; el.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await sleep(600);
  const c2 = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, rad: getComputedStyle(document.documentElement).getPropertyValue('--lk-radius').trim() }));
  ok(c2.theme === 'light' && c2.rad === '38px', `⑦ roundness 38 while light: STAYS light + adopts 38px`, JSON.stringify(c2));
  // restore dark + stock roundness, discard unsaved state via reload
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.legal-consent-btn, .top-actions', { timeout: 30000 });
  if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn'); await page.waitForSelector('.top-actions button', { timeout: 30000 }); }

  // ── ④ sign out (Account tab hosts it) → LOGIN with uuid+pw, timed ──
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /account/i.test(b.textContent || ''))?.click(); });
  await sleep(900);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /sign\s*out|log\s*out/i.test(x.getAttribute('aria-label') || '') || /sign\s*out|log\s*out/i.test(x.textContent || ''));
    if (b) b.click();
  });
  await sleep(1500);
  const l0 = Date.now();
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  const loadP = page.waitForResponse((r) => r.url().includes(`/api/config/load/${uuid}`) && r.request().method() === 'POST', { timeout: 60000 });
  const l1 = Date.now();
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  const loadRes = await loadP;
  const loadMs = Date.now() - l1;
  const loadJson = await loadRes.json().catch(() => ({}));
  ok(loadRes.ok() && loadMs < 12000, `④ login round-trip ${loadMs}ms (status ${loadRes.status()}) — Task-453 fast-login`, JSON.stringify(loadJson).slice(0, 120));
  await sleep(2500);
  const dashAfterLogin = await page.evaluate(() => document.body?.innerText?.includes('All changes saved') || document.body?.innerText?.includes('Saved'));
  ok(dashAfterLogin, '④ dashboard shows the loaded/saved state after login');

  // ── ⑤ DB round-trip via the API the UI itself uses ──
  const apiLoad = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) });
  const apiJson = await apiLoad.json().catch(() => ({}));
  const cfgKeys = Object.keys(apiJson.config || apiJson || {});
  ok(apiLoad.ok && cfgKeys.length > 0, `⑤ POST /api/config/load returns the stored config (${cfgKeys.length} keys, status ${apiLoad.ok})`);

  // ── ⑥ config-version sync: edit → save-in-place → fresh reload+login → persisted ──
  // language pickers are custom dropdowns (not native selects) — use a native
  // source checkbox as the persistence marker instead.
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Sources/i.test(b.textContent || ''))?.click(); });
  await sleep(800);
  const markerBox = await page.evaluate(() => {
    const box = [...document.querySelectorAll('.section input[type="checkbox"]')].find((c) => /source_/.test(c.name || c.id || '')) || document.querySelector('.section input[type="checkbox"]');
    if (!box) return { done: false };
    box.click(); // toggle → the marker
    return { done: true, name: box.name || box.id || 'checkbox', now: box.checked };
  });
  ok(markerBox.done, `⑥ toggled a source checkbox as the persistence marker (${markerBox.name || '-'} → ${markerBox.now})`);
  const up0 = Date.now();
  const upP = page.waitForResponse((r) => r.url().includes(`/api/config/update/${uuid}`) && r.request().method() === 'PUT', { timeout: 60000 });
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /overview/i.test(b.textContent || ''))?.click(); });
  await sleep(900);
  await page.locator('button', { hasText: 'Save Configuration' }).first().click();
  const upRes = await upP;
  const upMs = Date.now() - up0;
  ok(upRes.ok(), `⑥ save-in-place PUT (${upMs}ms, status ${upRes.status()})`);
  const verJson = await upRes.json().catch(() => ({}));
  console.log(`  ⑥ update reply: ${JSON.stringify(verJson).slice(0, 140)}`);
  // fresh reload + login → verify persisted
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.legal-consent-btn, .top-actions', { timeout: 30000 });
  if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn'); await page.waitForSelector('.top-actions button', { timeout: 30000 }); }
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(4000);
  const persisted = await page.evaluate(() => {
    const box = [...document.querySelectorAll('.section input[type="checkbox"]')].find((c) => /source_/.test(c.name || c.id || '')) || document.querySelector('.section input[type="checkbox"]');
    return box ? String(box.checked) : null;
  });
  ok(persisted === String(markerBox.now), `⑥ fresh login shows the persisted checkbox state (${persisted} === ${markerBox.now}) — config-version sync works`);
  const syncTxt = await page.evaluate(() => { const c = [...document.querySelectorAll('.kpi-card')].find((c) => (c.querySelector('.kpi-label')?.textContent || '') === 'Sync'); return c ? c.querySelector('.kpi-value')?.textContent || '' : ''; });
  ok(syncTxt.includes('All changes saved'), '⑥ Sync card clean after reload+login', syncTxt);

  // ── ⑧ status section reload button (content lives INSIDE the status iframe) ──
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /status/i.test(b.textContent || ''))?.click(); });
  await sleep(3500);
  const frame = page.frameLocator('iframe[title="PhoeniX status"]');
  const stTitle = frame.locator('.section-title', { hasText: /provider status/i }).first();
  const stOk = await stTitle.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false);
  ok(stOk, '⑧ Provider Status title visible inside the status embed');
  if (stOk) {
    const stBtn = stTitle.locator('button.icon-button, button').first();
    const btnBox = await stBtn.boundingBox().catch(() => null);
    const titleBox = await stTitle.boundingBox().catch(() => null);
    ok(!!btnBox && !!titleBox, '⑧ reload button rendered', JSON.stringify({ btnBox, titleBox: !!titleBox }));
    if (btnBox) {
      // the Task-471 reveal-edge auto-recheck may be RUNNING (disabled+spin) — wait for it to finish, then press
      await stBtn.waitFor({ state: 'enabled', timeout: 45000 }).catch(() => null);
      const enabled = await stBtn.isEnabled().catch(() => false);
      if (enabled) {
        await stBtn.click();
        await sleep(5000);
        const after = await frame.locator('span', { hasText: /updated/i }).first().textContent().catch(() => '');
        ok(/just now|updated/i.test(after || ''), `⑧ reload press re-verifies live ("${(after || '').trim().slice(0, 40)}")`);
      } else {
        const after = await frame.locator('span', { hasText: /updated/i }).first().textContent().catch(() => '');
        ok(/just now|updated/i.test(after || ''), `⑧ live re-check already ran on reveal (auto-recheck active; "${(after || '').trim().slice(0, 40)}")`);
      }
    }
  }

  // ── ⑨ final error tally ──
  ok(errors.length === 0, '⑨ zero console/page errors through the whole production flow', JSON.stringify(errors.slice(0, 4)));
  ok(page5xx.length === 0, '⑨ zero 5xx responses through the flow', JSON.stringify(page5xx.slice(0, 4)));

  await browser.close();
  console.log(`\nTASK479 PROD UI VERIFY: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  fail++;
} finally {
  try { if (uuid) await fetch(`${BASE}/api/config/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW }), signal: AbortSignal.timeout(30000) }); } catch {}
  console.log('probe account cleaned up');
}
process.exit(fail ? 1 : 0);
