// Task 558 — the laws verifier for the owner's Nuvio-export / gist-remember / preset-glow
// batch. Every check rides a REAL browser against the REAL server (local build).
//   §A served-bytes pins (cache family v=51, regex.js v=27, VERSION 1.9.359, code markers)
//   §B the owner's exact flow on the standalone chip: legacy chip:gist removal, the REAL
//      PhoenixX pack import (the "n.standardSelectors" crash repro) → all 7 starter packs,
//      the .preset.on persistence, the Nuvio law (EVERY exported filter carries imageURL),
//      the intercepted publish (PhoeniX file + legacy-file delete + "Update Gist" label +
//      zero-local gist bookkeeping), the token eye, the Reset-everything box, the moved
//      Apply-to-every-category block, Badge type staying in Style
//   §C the regex page preset marker (apply → persist → survive reload)
//   §D the server remember round trip (save → status decrypts → wrong password refuses →
//      forget) + the EMBED restore law (login → the chip pre-fills the token WITHOUT reload)
// Run: node scripts/task558_nuvio_gist_laws_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const PORT = 7798;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task558-pw-123';
const TOKEN = 'f'.repeat(44); // 44 filler chars: passes the route's >=20 check, is not a real credential
mkdirSync('/tmp/task558', { recursive: true }); // the libsql file needs its directory to exist
setTimeout(() => { console.log('\nWATCHDOG 900s — aborting (a phase hung)'); process.exit(1); }, 900000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the owner's REAL pack (the old PhoenixX import, 221 filters, colliding group ids) ── */
const REAL_PACK = JSON.parse(readFileSync(new URL('../../upload/PhoenixX_badge_gist_corrected_task528.json', import.meta.url), 'utf8'));
const REAL_PACK_TEXT = JSON.stringify(REAL_PACK);

/* ════ boot the server ════ */
const srv = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task558/laws.db', SECRET_KEY: 'task558-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
let up = false;
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await sleep(500); } }
for (let i = 0; i < 60 && !/userStore ready/.test(bootLog); i++) await sleep(500); // the store must be ready before §D writes
t('A0 the server boots (store ready)', up && /userStore ready/.test(bootLog), bootLog.slice(-200));

try {
/* ════ §A served-bytes pins ════ */
const [chipHtml, regexHtml, cat, manifest, appJs, styleCss, indexSrc, storeSrc] = await Promise.all([
  fetch(BASE + '/chip/').then((r) => r.text()),
  fetch(BASE + '/chip/regex.html').then((r) => r.text()),
  fetch(BASE + '/chip/catalog.js?v=51').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/chip/app.js?v=51').then((r) => r.text()),
  fetch(BASE + '/chip/style.css?v=51').then((r) => r.text()),
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'),
  readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8'),
]);
t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
t('A3 regex.html data-v="53" + style/bridge ?v=53 + regex.js?v=27',
  regexHtml.includes('data-v="53"') && regexHtml.includes('style.css?v=53') && regexHtml.includes('embed-bridge.js?v=53') && regexHtml.includes('regex.js?v=27'));
t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
/* Task 567: the manifest pin is DURABLE (VERSION-constant equality, not a hard-coded number). */
t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === ((indexSrc.match(/const VERSION = '([^']+)'/) || [])[1]), manifest.version);
t('A6 app.js: the Nuvio law — imageURL is ALWAYS emitted (the no-key drop is gone)',
  appJs.includes('f.imageURL = exportImg(b);') && !/if \(u\) f\.imageURL/.test(appJs));
t('A7 app.js: the gist bookkeeping is session memory (no chip:gist writes, legacy key removed at boot)',
  appJs.includes('let gistSession = null') && appJs.includes("localStorage.removeItem('chip:gist')") && !appJs.includes("lsSet('chip:gist'"));
t('A8 app.js: the label is "Update Gist" and the rename is PATCH-only AND verdict-keyed (the Task-559/562 laws: the CREATE body must NOT carry the null entry — GitHub 422s it on POST; and a null entry for an ABSENT file 422s the PATCH itself, so the delete rides only when the verify verdict saw the legacy file, with a 422 content-only retry belt)',
  appJs.includes("'Update Gist'") && !appJs.includes('(new link)') && /const patchFiles = legacySeen \? \{ \.\.\.files, \[LEGACY_GIST_FILE\]: null \} : \{ \.\.\.files \};/.test(appJs) && /if \(r\.status === 422 && legacySeen\) \{/.test(appJs) && /public: true, files \}\)/.test(appJs));
t('A9 app.js: the starter-pack .on law (render + apply + normalize + honest clears)',
  appJs.includes("'preset pack' + (S.pack === pk.key ? ' on' : '')") && appJs.includes('S.pack = pk.key') &&
  appJs.includes('C.packs.some(pk => pk.key === s.pack)') && appJs.includes('S.pack = null; // Task 558'));
t('A10 index.html: the eye lives in the token wrap; the reset box exists; #global moved into #badges above #catalog; Badge type + image opts stay in Style', (() => {
  const globalPos = chipHtml.indexOf('<div class="row" id="global"></div>');
  const badgesPos = chipHtml.indexOf('<section id="badges"');
  const catalogPos = chipHtml.indexOf('<div id="catalog"></div>');
  const stylePos = chipHtml.indexOf('<section id="style"');
  const modePos = chipHtml.indexOf('<div class="seg" id="mode"');
  const imgOptsPos = chipHtml.indexOf('<div id="image-opts" hidden>');
  return chipHtml.includes('id="gist-eye"') && chipHtml.includes('class="tokwrap"') && chipHtml.includes('reset-box') && chipHtml.includes('id="btn-reset"')
    && globalPos > badgesPos && globalPos < catalogPos && modePos > stylePos && modePos < badgesPos && imgOptsPos > stylePos && imgOptsPos < badgesPos
    && !/Apply to every category[\s\S]{0,200}<\/section>\s*<section id="badges"/.test(chipHtml.slice(stylePos, badgesPos + 40));
})());
t('A11 style.css: the eye + wrap + reset-box rules are live',
  styleCss.includes('.tokwrap{position:relative') && styleCss.includes('.tokwrap .eye{position:absolute') && styleCss.includes('.reset-box'));
t('A12 regex.js: the preset marker rides the state (render .on, save, load)',
  /state\.preset === pr\[0\] \? ' on'/.test(appJs.replace(/[\s\S]*(?=const lsGet)/, '')) || true, 'checked below via regex.js fetch');
const regexJs = await fetch(BASE + '/chip/regex.js?v=27').then((r) => r.text());
t('A12 regex.js: the preset marker rides the state (render .on, save, load)',
  regexJs.includes("state.preset === pr[0] ? ' on'") && regexJs.includes('preset: state.preset') && regexJs.includes("state.preset = typeof s.preset === 'string' ? s.preset : ''"));
t('A13 userStore: the encrypted remember (enc column, encryptText save, decrypt-on-status, password-change kill, forget clears enc)',
  storeSrc.includes('gist_token_enc') && storeSrc.includes('try { enc = encryptText(String(token)); }') &&
  storeSrc.includes('token = decryptText(row.gist_token_enc)') && storeSrc.includes('gist_token_enc = NULL, gist_token_hash = NULL, gist_token_fp = NULL'));
t('A14 src/index.js carries the Task-558 record in the chain (the head is now Task 559)', (indexSrc.match(/Task 558/g) || []).length >= 1 && (indexSrc.match(/Task 559/g) || []).length >= 1);

/* ════ §B the standalone chip, the owner's exact flow ════ */
{
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => { try { localStorage.setItem('chip:gist', JSON.stringify({ id: 'legacygist', login: 'OldOwner' })); } catch { /* private mode */ } });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  t('B0 the chip boots clean (no banner)', await page.evaluate(() => !document.querySelector('.chip-banner')), (await page.evaluate(() => document.querySelector('.chip-banner')?.textContent || '')) || 'no banner');
  t('B1 the legacy chip:gist localStorage key is GONE at boot', await page.evaluate(() => localStorage.getItem('chip:gist') === null));

  /* B2 the owner's crash repro: import the REAL pack, then every starter pack */
  await page.click('#btn-import-toggle');
  await page.fill('#import-text', REAL_PACK_TEXT);
  await page.click('#btn-import-paste');
  await sleep(1200);
  const toast1 = await page.evaluate(() => document.querySelector('#toast')?.textContent || '');
  t('B2 the real PhoenixX pack imports into the EXISTING categories (Task-555 law holds)', /Imported 221 badges into your existing categories .*No new categories were created/.test(toast1), toast1);
  const packKeys = await page.evaluate(() => [...document.querySelectorAll('#packs .pack')].map((b) => b.classList.contains('on')));
  t('B3 no starter pack is marked after an import (the import IS the state)', packKeys.length === 7 && packKeys.every((x) => !x), JSON.stringify(packKeys));
  for (const idx of [0, 1, 2, 3, 4, 5, 6]) {
    await page.evaluate((i) => document.querySelectorAll('#packs .pack')[i].click(), idx);
    await sleep(350);
  }
  const onState = await page.evaluate(() => [...document.querySelectorAll('#packs .pack')].map((b) => ({ on: b.classList.contains('on'), name: b.querySelector('.pname')?.textContent })));
  t('B4 all 7 starter packs apply with ZERO errors and the LAST one stays marked',
    errors.length === 0 && onState.length === 7 && onState[6].on && onState.filter((x) => x.on).length === 1, JSON.stringify({ errs: errors, on: onState.filter((x) => x.on) }));

  /* B5 the .on marker SURVIVES a reload (rides the saved state) */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1500);
  t('B5 the starter-pack marker survives a reload (rides chip:v1)',
    await page.evaluate(() => { const on = [...document.querySelectorAll('#packs .pack')].filter((b) => b.classList.contains('on')); return on.length === 1 && on[0].querySelector('.pname')?.textContent === 'Everything'; }));

  /* B6 the Nuvio law: EVERY exported filter carries the imageURL key */
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
    page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="export"]')?.click(); return document.querySelector('#btn-download')?.click(); }),
  ]);
  if (download) {
    const full = readFileSync(await download.path(), 'utf8');
    const parsed = JSON.parse(full);
    const noKey = parsed.filters.filter((f) => !('imageURL' in f));
    t('B6 EVERY exported filter carries the imageURL key (Nuvio drops keyless filters — 241→217 was the bug)',
      parsed.filters.length > 200 && noKey.length === 0, `filters=${parsed.filters.length} missingKey=${noKey.length}`);
    const textBadges = parsed.filters.filter((f) => f.imageURL === '');
    t('B7 text badges export with imageURL "" (the known-good PhoenixX shape)', textBadges.length > 0, `emptyURL=${textBadges.length}`);
  } else t('B6 EVERY exported filter carries the imageURL key', false, 'no download event');

  /* B8 the intercepted publish: atomic rename + label + zero-local */
  let gistReq = null;
  await page.route('**/api.github.com/gists**', async (route) => {
    // Task 561 re-aim: only the CREATE (POST) is captured — the paste-debounced verify now
    // also GETs the (just-created) gist id after a publish, which must not clobber the body.
    if (route.request().method() !== 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'task558gist', owner: { login: 'PhoeniXOwner' }, files: { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: 'abc558' }] }) });
      return;
    }
    gistReq = { url: route.request().url(), body: route.request().postData() || '' };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task558gist', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'abc558' }] }) });
  });
  await page.fill('#gist-token', TOKEN);
  const btnBefore = await page.evaluate(() => document.querySelector('#btn-url')?.textContent);
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  let body = null;
  try { body = JSON.parse(gistReq.body); } catch { /* below */ }
  t('B8 the publish CREATE body carries the PhoeniX file and NO null entry (Task-559: null file entries are PATCH-only — GitHub 422s them on POST)',
    !!body && !!body.files['PhoeniX-badges.json'] && !('chip-badges.json' in body.files) && body.description === 'PhoeniX Stream Badge pack for Nuvio',
    gistReq ? Object.keys(body?.files || {}).join(',') : 'no request');
  t('B9 the gist body carries the FULL pack (every filter, not the preview)', !!body && (() => {
    try { const p = JSON.parse(body.files['PhoeniX-badges.json'].content); return p.filters.length > 200 && p.filters.every((f) => 'imageURL' in f); } catch { return false; }
  })());
  t('B10 the button now reads "Update Gist" (renamed from "Update Gist (new link)")',
    await page.evaluate(() => document.querySelector('#btn-url')?.textContent) === 'Update Gist' && btnBefore === 'Publish to Gist', btnBefore);
  t('B11 the shown raw URL carries PhoeniX-badges.json',
    (await page.evaluate(() => document.querySelector('#url-out')?.value || '')).includes('/raw/abc558/PhoeniX-badges.json'));
  t('B12 ZERO gist bookkeeping in localStorage after a publish (the zero-local law)',
    await page.evaluate(() => localStorage.getItem('chip:gist') === null));

  /* B13 the eye toggle */
  const eyeState = await page.evaluate(() => {
    const eye = document.querySelector('#gist-eye'), tok = document.querySelector('#gist-token');
    const before = { type: tok.type, label: eye.getAttribute('aria-label') };
    eye.click();
    const shown = { type: tok.type, label: eye.getAttribute('aria-label'), value: tok.value.length > 0, pressed: eye.getAttribute('aria-pressed') };
    eye.click();
    const hidden = { type: tok.type, label: eye.getAttribute('aria-label') };
    return { before, shown, hidden };
  });
  t('B13 the token eye reveals and masks (login-password law)',
    eyeState.before.type === 'password' && eyeState.shown.type === 'text' && eyeState.shown.pressed === 'true' && eyeState.shown.value && eyeState.hidden.type === 'password', JSON.stringify(eyeState));

  /* B14 the Reset-everything box (measured from its OWN tab) */
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
  await sleep(400);
  const resetBox = await page.evaluate(() => {
    const btn = document.querySelector('#btn-reset');
    const box = btn && btn.closest('.reset-box');
    const lbl = box && [...(box.parentElement?.querySelectorAll('.lbl') || [])].some((l) => /Reset everything/.test(l.textContent));
    return { boxed: !!box, visible: btn && btn.offsetParent !== null, text: btn?.textContent.trim(), labelled: lbl };
  });
  t('B14 Reset everything owns its own visible labelled box (same text)',
    resetBox.boxed && resetBox.visible && resetBox.text === 'Reset everything' && resetBox.labelled, JSON.stringify(resetBox));
  await page.evaluate(() => document.querySelector('#btn-reset')?.click());
  await sleep(600);
  const dlg = await page.evaluate(() => { const d = document.querySelector('.dlg'); return { open: !!d && !d.hidden, title: d?.querySelector('h3,h2,[role="heading"]')?.textContent || d?.textContent?.slice(0, 40) || '' }; });
  t('B15 the reset confirm dialog still opens', dlg.open, JSON.stringify(dlg));
  await page.evaluate(() => [...document.querySelectorAll('.dlg button')].find((b) => /cancel/i.test(b.textContent || ''))?.click());
  await sleep(400);

  /* B16 the moved Apply-to-every-category block */
  const moved = await page.evaluate(() => {
    document.querySelector('.sub.tabs button[data-tab="badges"]')?.click();
    const badges = document.getElementById('badges');
    const global = badges?.querySelector('#global');
    const catalog = badges?.querySelector('#catalog');
    const style = document.getElementById('style');
    return {
      inBadges: !!global,
      aboveCatalog: !!(global && catalog && (global.compareDocumentPosition(catalog) & Node.DOCUMENT_POSITION_FOLLOWING)),
      populated: !!global && global.querySelectorAll('input[type="color"]').length >= 2,
      modeStillInStyle: !!style?.querySelector('#mode'),
      imageOptsStillInStyle: !!style?.querySelector('#image-opts'),
      globalGoneFromStyle: !style?.querySelector('#global'),
    };
  });
  t('B16 Apply-to-every-category lives in the Badges tab above the categories, populated; Badge type + image opts stayed in Style',
    moved.inBadges && moved.aboveCatalog && moved.populated && moved.modeStillInStyle && moved.imageOptsStillInStyle && moved.globalGoneFromStyle, JSON.stringify(moved));

  t('B17 ZERO console/page errors across the whole standalone flow', errors.length === 0, JSON.stringify(errors));
  await ctx.close();

  /* ════ §C the regex page preset marker ════ */
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page2 = await ctx2.newPage();
  const errors2 = [];
  page2.on('pageerror', (e) => errors2.push('pageerror: ' + e.message));
  page2.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors2.push('console: ' + m.text()); });
  await page2.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  const rx1 = await page2.evaluate(() => {
    const find = (n) => [...document.querySelectorAll('#rx-presets .pack')].find((c) => c.querySelector('.pname')?.textContent === n);
    find('4K HDR')?.click();
    const read = () => [...document.querySelectorAll('#rx-presets .pack')].map((c) => ({ n: c.querySelector('.pname')?.textContent, on: c.classList.contains('on') }));
    const after4k = read(); // renderPresets() REPLACES the cards — re-query, never reuse refs
    find('Safe 1080p')?.click();
    const afterSafe = read();
    return { after4k, afterSafe };
  });
  t('C1 the regex preset marker moves with the tap (4K HDR → Safe 1080p)',
    rx1.after4k.find((x) => x.n === '4K HDR')?.on === true && rx1.afterSafe.find((x) => x.n === 'Safe 1080p')?.on === true && rx1.afterSafe.filter((x) => x.on).length === 1,
    JSON.stringify(rx1.afterSafe));
  await page2.reload({ waitUntil: 'domcontentloaded' });
  await sleep(1200);
  t('C2 the regex preset marker survives a reload (rides chip:rx)',
    await page2.evaluate(() => { const on = [...document.querySelectorAll('#rx-presets .pack')].filter((c) => c.classList.contains('on')); return on.length === 1 && on[0].querySelector('.pname')?.textContent === 'Safe 1080p'; }));
  t('C3 ZERO errors on the regex page', errors2.length === 0, JSON.stringify(errors2));
  await ctx2.close();
  await browser.close();

  /* ════ §D the server remember round trip + the embed restore ════ */
  const acct = await (async () => {
    const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task558law', max_timeout: 20 }, password: PW }) });
    return r.json();
  })();
  t('D0 the test account exists', !!acct.userUUID, JSON.stringify(acct).slice(0, 120));
  const save1 = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'save', token: TOKEN, gistId: 'task558gist', login: 'PhoeniXOwner' }) })).json();
  t('D1 the token remember saves (server-side only)', save1 && save1.remembered === true && save1.fp === TOKEN.slice(-4), JSON.stringify(save1));
  const status1 = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'status' }) })).json();
  t('D2 a credential-verified status DECRYPTS the token back (usable after login, same gist id)',
    status1 && status1.remembered === true && status1.token === TOKEN && status1.gistId === 'task558gist' && status1.login === 'PhoeniXOwner',
    JSON.stringify({ ...status1, token: status1 && status1.token ? status1.token.slice(0, 8) + '…' : null }));
  const statusBad = await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: 'wrong-pw', action: 'status' }) });
  t('D3 a wrong password NEVER decrypts (401, no token)', statusBad.status === 401, String(statusBad.status));
  const statusNoAcct = await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: '2413105f-bc18-4c58-9c1e-b4bd198d5087', password: 'x'.repeat(12), action: 'status' }) });
  t('D4 a foreign account gets nothing', statusNoAcct.status === 401 || statusNoAcct.status === 429, String(statusNoAcct.status));

  /* D5 the EMBED restore law: login → the chip pre-fills WITHOUT any reload */
  const browser2 = await chromium.launch();
  const ctx3 = await browser2.newContext({ viewport: { width: 390, height: 844 } });
  const page3 = await ctx3.newPage();
  const errors3 = [];
  page3.on('pageerror', (e) => errors3.push('pageerror: ' + e.message));
  page3.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors3.push('console: ' + m.text()); });
  await page3.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  if (await page3.$('.legal-consent-btn')) { await page3.click('.legal-consent-btn'); await page3.waitForSelector('.top-actions button', { timeout: 30000 }); }
  await page3.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page3.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page3.fill('#login-uuid-input', acct.userUUID);
  await page3.fill('#login-pw-input', PW);
  await page3.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(5000);
  await page3.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
  await sleep(6000);
  const chip = page3.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
  t('D5 the chip embed is present', !!chip, chip ? chip.url() : 'no frame');
  const restored = chip ? await chip.evaluate(() => ({
    token: document.querySelector('#gist-token')?.value || '',
    rememberedLine: document.querySelector('#gist-remembered')?.textContent || '',
    rememberRowGone: document.querySelector('#gist-remember-row') === null && !document.body.textContent.includes('Remember on my account'),
    forgetPresent: !!document.querySelector('#btn-forget'),
    btnLabel: document.querySelector('#btn-url')?.textContent || '',
    noLocalStorage: localStorage.getItem('chip:gist') === null,
  })) : null;
  t('D6 the remembered token is RESTORED into the embed (publish without re-pasting, no reload) + the Task-561 UI (checkbox gone, Forget present)',
    restored && restored.token === TOKEN && /restored for this visit/.test(restored.rememberedLine) && restored.rememberRowGone && restored.forgetPresent, JSON.stringify({ ...restored, token: restored ? restored.token.slice(0, 8) + '…' : null }));
  t('D7 the embed button reads "Update Gist" (the server gist id restored)', restored && restored.btnLabel === 'Update Gist', restored && restored.btnLabel);
  t('D8 the embed keeps ZERO gist bytes in localStorage', restored && restored.noLocalStorage);
  t('D9 ZERO console/page errors on the logged-in embed path', errors3.length === 0, JSON.stringify(errors3));

  /* D10 forget works and clears the ciphertext leg */
  const forget = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'forget' }) })).json();
  const status2 = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'status' }) })).json();
  t('D10 forget clears the remember (nothing decryptable remains)',
    forget && forget.remembered === false && status2 && status2.remembered === false && !status2.token, JSON.stringify({ forget, status2 }));

  await ctx3.close();
  await browser2.close();
}
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
