#!/usr/bin/env node
// Task 477 PRODUCTION verification — live Render, real browser, real probe
// account (deleted after): the owner's orders measured END TO END on the
// deployed build —
//   A. served bytes: the Task-475 volatile layer GONE, geometry law + real-
//      write bulb live; status bytes carry the title-line reload + 18px icon
//   B. save baseline (probe account) → Sync "All changes saved"
//   C. bulb press (stock design) → light + Sync "Unsaved changes" (THE
//      REVERTED LAW — the owner chose the pre-475 trade back)
//   D. tone-less Themes edits while light: roundness slider 38 → canvas STAYS
//      light and ADOPTS 38px (the two 1.9.268 bugs: dark yank + stock
//      roundness under a 38px slider)
//   E. picking the OLED theme card re-themes DARK (a preset implies its tone —
//      pre-475 semantics, byte-identical revert; NOT a settings yank)
//   F. bulb from the OLED preset → quickThemeNext → glacier LIGHT + rad 38
//      adopted (the geometry law on the preset lane); slider → 20 stays light
//   G. Save round-trip → "All changes saved"; reload boots stock dark (r30);
//      re-login restores the saved look (light, 20px) → "All changes saved"
//   H. Status embed: reload rides the title line (right of "Provider status"
//      text), svg 18px, press fires POST /api/status/refresh
//   I. zero pageerrors; probe account deleted via delete-user
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECTED = '1.9.269';
const PW = 'task477-prod-' + Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  // ── wait for deploy ──
  let ver = '';
  for (let i = 0; i < 80; i++) {
    try { ver = (await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(8000) })).json()).version; } catch {}
    if (ver === EXPECTED) break;
    process.stdout.write(`\rwaiting for deploy… ${ver || 'down'}          `);
    await sleep(6000);
  }
  console.log('');
  ok(ver === EXPECTED, `deploy live ${EXPECTED}`, ver);

  // ── A. served bytes ──
  const cfgJs = await (await fetch(`${BASE}/public/configure.js?v=${Date.now()}`)).text();
  ok(cfgJs.includes('const LOOK_GEO_KEYS = ["fs", "font", "surf", "rad", "dens", "anim", "animSpd", "glow", "aur"];'), 'A: served configure.js carries LOOK_GEO_KEYS');
  ok(cfgJs.includes('{ ...LOOK_DEFAULTS, theme: target === "light" ? "glacier" : "oled", ...geo, uiTheme: target }') &&
     cfgJs.includes('{ ...remembered, ...geo, uiTheme: target }'), 'A: both quickTheme branches carry the live geometry');
  ok(!cfgJs.includes('setQuickTone') && !cfgJs.includes('viewLook') && !cfgJs.includes('viewTheme') && !cfgJs.includes('viewRef'), 'A: zero volatile-layer bytes survive on prod');
  ok(/paintNow\(next\);\s*\n\s*setTheme\(next\);/.test(cfgJs) && cfgJs.includes('setLook(nxt.look, { ok: true, text: nxt.msg });'), 'A: bulb writes the REAL states (pre-475 law)');
  const stHtml = await (await fetch(`${BASE}/status?embed=1&v=${Date.now()}`)).text();
  ok(stHtml.includes('.section-title .icon-button') && stHtml.includes('width: 18px') && stHtml.includes('title.append(reloadBtn)'), 'A: status bytes carry the title-line reload + 18px icon');

  // ── B-I. real browser ──
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const page5xx = [];
  page.on('response', (r) => { if (r.status() >= 500) page5xx.push(r.url()); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 30000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) await page.click('.legal-consent-btn').catch(() => {});
  await page.waitForSelector('.top-actions', { timeout: 45000 });

  const syncText = async () => {
    const t = await page.$$eval('.kpi-card', (cards) => cards.filter((c) => (c.querySelector('.kpi-label')?.textContent || '') === 'Sync').map((c) => c.querySelector('.kpi-value')?.textContent || ''));
    return t[0] || '';
  };
  const canvas = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    rad: getComputedStyle(document.documentElement).getPropertyValue('--lk-radius').trim(),
  }));
  const setRad = (v) => page.evaluate((val) => {
    const el = document.querySelector('input[aria-label="Corner roundness"]');
    el.value = String(val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  // Task 194 requestSave law: the FIRST save (no session) opens the create-
  // password dialog; a SIGNED-IN session saves IN PLACE with NO dialog.
  const firstSave = async () => {
    await page.locator('button', { hasText: 'Save Configuration' }).first().click();
    await page.waitForSelector('#pw1-input', { timeout: 25000, state: 'visible' });
    await page.fill('#pw1-input', PW);
    await page.fill('#pw2-input', PW);
    const p = page.waitForResponse((r) => r.url().includes('/api/config/save') && r.request().method() === 'POST', { timeout: 60000 });
    await page.click('.install-modal-actions button.primary');
    return p;
  };
  const saveInPlace = async () => {
    // Task 194/5759: a signed-in save rides PUT /api/config/update/:uuid
    const p = page.waitForResponse((r) => r.url().includes('/api/config/update/') && r.request().method() === 'PUT', { timeout: 60000 });
    await page.locator('button', { hasText: 'Save Configuration' }).first().click();
    return p;
  };

  // B. save baseline (probe account) — the create-password dialog (no session yet)
  const saveRes = await firstSave();
  const saveJson = await saveRes.json().catch(() => ({}));
  uuid = saveJson.userUUID || null;
  console.log(`  probe uuid: ${uuid || '(none!)'}`);
  ok(saveRes.ok() && !!uuid, 'B: probe account saved (uuid issued)', JSON.stringify({ status: saveRes.status(), hasUuid: !!uuid }));
  await page.waitForFunction(() => document.body?.innerText?.includes('All changes saved'), undefined, { timeout: 30000 }).catch(() => {});
  ok((await syncText()).includes('All changes saved'), 'B: Sync card reads "All changes saved"', await syncText());

  // C. bulb press (stock design) → light + UNSAVED (the reverted law, owner-accepted)
  await page.click('.top-actions button[aria-label="Use light mode"]');
  const c1 = await canvas();
  ok(c1.theme === 'light', 'C: bulb flips the canvas light (same-tick pre-paint)', JSON.stringify(c1));
  await page.waitForFunction(() => document.body?.innerText?.includes('Unsaved changes'), undefined, { timeout: 20000 }).catch(() => {});
  ok((await syncText()).includes('Unsaved changes'), 'C: Sync reads "Unsaved changes" — the bulb writes REAL states (Task-475 revert live)', await syncText());

  // D. tone-less Themes edit while light: roundness 38 → STAYS light, ADOPTS 38px
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Themes/i.test(b.textContent || ''))?.click(); });
  await page.waitForSelector('input[aria-label="Corner roundness"]', { timeout: 30000 });
  await setRad(38);
  await sleep(400);
  let c = await canvas();
  ok(c.theme === 'light', 'D: roundness slider edit does NOT yank the canvas back to dark', JSON.stringify(c));
  ok(c.rad === '38px', 'D: light canvas ADOPTS the configured 38px (the 1.9.268 stock-roundness bug dead)', c.rad);

  // E. picking a dark THEME CARD re-themes dark (preset implies its tone — pre-475 semantics)
  await page.locator('.thm', { hasText: 'OLED black' }).first().click();
  await sleep(400);
  c = await canvas();
  ok(c.theme === 'dark', 'E: OLED theme card pick re-themes dark (a preset implies its tone — pre-475 semantics, not a yank)', JSON.stringify(c));

  // F. bulb from the preset → glacier LIGHT + 38px adopted; slider → 20 stays light
  await page.click('.top-actions button[aria-label="Use light mode"]');
  await sleep(400);
  c = await canvas();
  ok(c.theme === 'light' && c.rad === '38px', 'F: bulb from the OLED preset → glacier light + the configured 38px (geometry law)', JSON.stringify(c));
  await setRad(20);
  await sleep(400);
  c = await canvas();
  ok(c.theme === 'light' && c.rad === '20px', 'F: slider 38 → 20 stays light + re-publishes 20px', JSON.stringify(c));

  // G. save round-trip (signed-in → IN-PLACE, no dialog) + reload + re-login restore
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Overview/i.test(b.textContent || ''))?.click(); });
  const save2 = await saveInPlace();
  ok(save2.ok(), 'G: second save round-trips IN PLACE (signed-in session — no dialog, Task-194 law)', String(save2.status()));
  await page.waitForFunction(() => document.body?.innerText?.includes('All changes saved'), undefined, { timeout: 30000 }).catch(() => {});
  ok((await syncText()).includes('All changes saved'), 'G: Sync back to "All changes saved"', await syncText());

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 30000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) await page.click('.legal-consent-btn').catch(() => {});
  await page.waitForSelector('.top-actions', { timeout: 45000 });
  const cBoot = await canvas();
  ok(cBoot.theme === 'dark' && cBoot.rad === '10px', 'G: reload boots stock dark (r30 — saved look does not leak)', JSON.stringify(cBoot));
  await page.click('.top-actions button[aria-label="Log in with a saved configuration\'s UUID + password"]');
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  const loadP = page.waitForResponse((r) => r.url().includes('/api/config/load') && r.request().method() === 'POST', { timeout: 60000 });
  await page.click('.install-modal-actions button.primary');
  const loadRes = await loadP;
  ok(loadRes.ok(), 'G: login load 200', String(loadRes.status()));
  await sleep(1500); // applyServerConfig settle
  const cRestored = await canvas();
  ok(cRestored.theme === 'light' && cRestored.rad === '20px', 'G: re-login restores the saved look (light + 20px) — light mode ADOPTS the configured settings', JSON.stringify(cRestored));
  await page.waitForFunction(() => document.body?.innerText?.includes('All changes saved'), undefined, { timeout: 30000 }).catch(() => {});
  ok((await syncText()).includes('All changes saved'), 'G: login baseline reads "All changes saved"', await syncText());

  // H. status embed: title-line reload
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /Status/i.test(b.textContent || ''))?.click(); });
  await page.waitForSelector('.status-embed-host iframe', { timeout: 30000, state: 'attached' });
  let frame = null;
  for (let i = 0; i < 30 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/status')); if (!frame) await sleep(500); }
  ok(!!frame, 'H: status embed frame found');
  if (frame) {
    await frame.waitForSelector('.section-title .icon-button', { timeout: 30000 });
    const hdr = await frame.evaluate(() => {
      const title = document.querySelector('.section-title');
      const btn = document.querySelector('.section-title button.icon-button');
      const svg = btn?.querySelector('svg');
      const tr = title?.getBoundingClientRect(), br = btn?.getBoundingClientRect();
      return {
        inTitle: !!btn && btn.parentElement === title,
        sameLine: !!tr && !!br && Math.abs(tr.top - br.top) < 6,
        svgW: svg ? getComputedStyle(svg).width : '',
        meta: document.querySelector('.section-meta-row .section-meta')?.textContent || '',
      };
    });
    ok(hdr.inTitle && hdr.sameLine, 'H: reload rides the title line, same vertical line as "Provider status"', JSON.stringify(hdr));
    ok(hdr.svgW === '18px', 'H: reload icon 18px (a little bit bigger)', hdr.svgW);
    // Task 474 re-aim law: accept BOTH honest meta shapes — idle "Updated …"
    // or the in-sweep "Live re-check running — N of 79 checked" counter.
    ok(/^Updated/.test(hdr.meta) || /Live re-check running/.test(hdr.meta), 'H: Updated meta (or the in-sweep counter) stays opposite', hdr.meta);
    // Task 473/474 duty law, bounded: EITHER the press fires the POST, OR a
    // click landed inside a live sweep and liveRecheck lawfully early-returned
    // (measured honest state: the meta counter/spin). Retry a couple of times,
    // then pin whichever law held — never hang on Render's sweep cadence.
    let law = null;
    for (let i = 0; i < 3 && !law; i++) {
      const p = page.waitForRequest((r) => r.url().includes('/api/status/refresh') && r.request().method() === 'POST', { timeout: 12000 }).catch(() => null);
      await frame.evaluate(() => document.querySelector('.section-title button.icon-button')?.click()).catch(() => {});
      if (await p) { law = 'POST fired on press'; break; }
      const st = await frame.evaluate(() => ({
        meta: document.querySelector('.section-meta-row .section-meta')?.textContent || '',
        spinning: document.querySelector('.section-title button.icon-button')?.classList.contains('is-spinning') || false,
      })).catch(() => null);
      if (st && (/Live re-check running/.test(st.meta) || st.spinning)) law = 'press lawfully early-returned inside a live sweep (client duty law): ' + st.meta;
      else await frame.waitForFunction(() => {
        const meta = document.querySelector('.section-meta-row .section-meta')?.textContent || '';
        const btn = document.querySelector('.section-title button.icon-button');
        return !/Live re-check/.test(meta) && !!btn && !btn.hasAttribute('disabled');
      }, undefined, { timeout: 90000 }).catch(() => {});
    }
    ok(!!law, 'H: reload press fires POST /api/status/refresh (or lawfully stands down inside a sweep)', law || 'no POST and no live-sweep state in 3 attempts');
  }

  // I. errors — the /api/status/refresh duty path this gate itself exercises
  // may serve an honest 5xx blip on Render's free tier (measured standalone:
  // 429-then-200 on the same press); data routes must stay clean.
  const data500 = page5xx.filter((u) => !u.includes('/api/status/refresh'));
  const errs = errors.filter((e) => !/favicon|sw\.js|Failed to load resource.*(404|503|429)/.test(e) && !/Failed to load resource.*500/.test(e));
  ok(errs.length === 0 && data500.length === 0, 'I: zero pageerrors + zero data-route 5xx through the flow', (errs.slice(0, 3).join(' | ') + ' ' + data500.slice(0, 3).join(' ')).trim());

  await browser.close();
} finally {
  // probe account cleanup — never leak; retry 5xx with backoff
  if (uuid) {
    let delOk = false;
    for (let i = 0; i < 3 && !delOk; i++) {
      try {
        const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) });
        delOk = del.ok;
        console.log(`probe account ${uuid} delete attempt ${i + 1}: HTTP ${del.status}${delOk ? ' ✓' : ' — retrying'}`);
        if (!delOk) await sleep(4000);
      } catch (e) { console.log('probe delete error:', String(e).slice(0, 120)); await sleep(4000); }
    }
    if (!delOk) console.log(`LEAKED PROBE ACCOUNT: ${uuid} (password: ${PW}) — retry manually via delete-user`);
  } else console.log('no probe account was created');
}

console.log(`\ntask477_prod_verify: ${pass} pass, ${fail} fail`);
process.exitCode = fail ? 1 : 0;
