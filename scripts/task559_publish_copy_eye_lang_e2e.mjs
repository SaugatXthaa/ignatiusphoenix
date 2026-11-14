// Task 559 — the laws verifier for the owner's publish-422 / copy-json / eye-visibility /
// invalid-pattern batch. Every check rides a REAL browser against the REAL server (local build).
//   §A served-bytes pins (cache family v=48, VERSION 1.9.359, code markers)
//   §B the standalone chip: the FIXED language/subtitle pack imports → the health check is
//      CLEAN (zero invalid patterns) → the real preview engine proves language-only vs
//      subtitles-only on every common title order → Copy JSON copies the FULL pack →
//      Download JSON is byte-equal and named stream-badge.json → the publish CREATE body
//      carries NO null file entry (the 422 root cause) → the 422→secret-gist fallback →
//      the eye is visible in BOTH states → zero console errors
//   §C the embed: login → "Update Gist" → PATCH 404 (dead remembered gist) → the label
//      honestly flips to "Publish to Gist" BEFORE the create fires → "Update Gist" after
// Run: node scripts/task559_publish_copy_eye_lang_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const PORT = 7799;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task559-pw-123';
const TOKEN = 'e'.repeat(44); // 44 filler chars: passes the route's >=20 check, is not a real credential
mkdirSync('/tmp/task559', { recursive: true });
setTimeout(() => { console.log('\nWATCHDOG 900s — aborting (a phase hung)'); process.exit(1); }, 900000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the FIXED pack (Task 559 + the owner's later edits: the language/subtitle filters ARE the fixed ones — every pattern JS-valid, language≠subtitle; the count is read from the file) ── */
const FIXED_PACK_PATH = '/home/z/my-project/download/PhoeniX_badge_language_subtitle_fixed_task559.json';
const FIXED_PACK = JSON.parse(readFileSync(FIXED_PACK_PATH, 'utf8'));
const FIXED_PACK_TEXT = JSON.stringify(FIXED_PACK);

/* ════ boot the server ════ */
const srv = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task559/laws.db', SECRET_KEY: 'task559-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
let up = false;
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await sleep(500); } }
for (let i = 0; i < 60 && !/userStore ready/.test(bootLog); i++) await sleep(500);
t('A0 the server boots (store ready)', up && /userStore ready/.test(bootLog), bootLog.slice(-200));

try {
/* ════ §A served-bytes pins ════ */
const [chipHtml, regexHtml, cat, manifest, appJs, styleCss, indexSrc] = await Promise.all([
  fetch(BASE + '/chip/').then((r) => r.text()),
  fetch(BASE + '/chip/regex.html').then((r) => r.text()),
  fetch(BASE + '/chip/catalog.js?v=51').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/chip/app.js?v=51').then((r) => r.text()),
  fetch(BASE + '/chip/style.css?v=51').then((r) => r.text()),
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'),
]);
t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
t('A3 regex.html data-v="53" + style/bridge ?v=53 + regex.js?v=27 stands',
  regexHtml.includes('data-v="53"') && regexHtml.includes('style.css?v=53') && regexHtml.includes('embed-bridge.js?v=53') && regexHtml.includes('regex.js?v=27'));
t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
/* Task 567: the manifest pin is DURABLE (VERSION-constant equality, not a hard-coded number). */
t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === ((indexSrc.match(/const VERSION = '([^']+)'/) || [])[1]), manifest.version);
t('A6 app.js: the CREATE body carries NO null file entry + the PATCH delete entry is VERDICT-KEYED (Task-559 create law + the Task-562 update law)',
  /const patchFiles = legacySeen \? \{ \.\.\.files, \[LEGACY_GIST_FILE\]: null \} : \{ \.\.\.files \};/.test(appJs) && /public: true, files \}\)/.test(appJs));
t('A7 app.js: GitHub validation text is surfaced + the 422 secret-gist fallback exists',
  appJs.includes('const ghErr = async (status)') && /r\.status === 422[\s\S]{0,200}public: false, files \}\)/.test(appJs));
t('A8 app.js: a PATCH 404 clears the session gist and flips the label BEFORE the create (Task 560: + the Gone verdict)',
  /if \(r\.status === 404\) \{ g = null; gistSession = null; gistVerify = \{ \.\.\./.test(appJs));
t('A9 app.js: copyText ends on the REAL #out textarea (the visible-element iOS rung)',
  /const out = \$\('#out'\);/.test(appJs) && /out\.value = t; out\.focus\(\); out\.select\(\);/.test(appJs) && /out\.value = prev;/.test(appJs));
t('A10 app.js: compile() reads (?flags) prefixes (i/m/s) instead of hand-stripping (?i)',
  appJs.includes("s.match(/^\\(\\?([a-z]+)\\)/)") && appJs.includes("new Set(m[1])"), 'marker check');
t('A11 style.css: the eye is a visible control in both states (pill surface + white glyph + pressed law)',
  styleCss.includes('.tokwrap .eye{position:absolute;right:6px') && styleCss.includes('background:var(--panel2)') &&
  styleCss.includes('.tokwrap .eye[aria-pressed="true"]') && styleCss.includes('.tokwrap .eye svg{display:block;width:18px;height:18px}'));
t('A12 index.js carries the Task-559 record', (indexSrc.match(/Task 559/g) || []).length >= 1);

/* ════ §B the standalone chip, the owner's exact flow ════ */
{
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  t('B0 the chip boots clean (no banner)', await page.evaluate(() => !document.querySelector('.chip-banner')), (await page.evaluate(() => document.querySelector('.chip-banner')?.textContent || '')) || 'no banner');

  /* B1 the FIXED pack imports (real-user flow: paste box) */
  await page.click('#btn-import-toggle');
  await page.fill('#import-text', FIXED_PACK_TEXT);
  await page.click('#btn-import-paste');
  await sleep(1500);
  const toast1 = await page.evaluate(() => document.querySelector('#toast')?.textContent || '');
  t(`B1 the FIXED pack imports into the existing categories (${FIXED_PACK.filters.length} badges, no new categories)`,
    new RegExp('Imported ' + FIXED_PACK.filters.length + ' badges into your existing categories .*No new categories were created').test(toast1), toast1.slice(0, 120));

  /* B2 the health check is CLEAN — zero invalid patterns (the 123 (?is)/(?-i:) failures are gone) */
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
  await sleep(1200);
  const healthText = await page.evaluate(() => document.querySelector('#health')?.textContent || '');
  t('B2 the health check shows ZERO invalid patterns after the fixed import',
    !/Invalid pattern/.test(healthText) && /badges in .*categor/.test(healthText), healthText.slice(0, 200));

  /* B3 the REAL preview engine: language badges are language-ONLY, subtitles are subtitles-ONLY */
  const matrix = [
    ['Movie.2023.1080p.BluRay.Japanese.x264-GRP', ['Japanese'], ['Japanese Subtitles']],
    ['Movie.2023.1080p.Japanese.Subs-GRP', ['Japanese Subtitles'], ['Japanese']],
    ['Movie.2023.engsub.1080p', ['English (US) Subtitles'], ['English (US)']],
    ['Movie.2023.UK.English.1080p', ['English (UK)'], ['English (US)']],
    ['Anime.S01.VOSTFR.1080p-GRP', ['French Subtitles'], ['French']],
    ['Show.S02.MULTi.1080p.WEB.H264-GRP', ['Multi'], ['Multi Subtitles']],
    ['Movie.2023.Multi.Subs.1080p', [], ['Multi']],
    ['Movie.2023.1080p.ESUB-GRP', ['English (US) Subtitles'], ['Japanese Subtitles']],
  ];
  await page.evaluate((titles) => {
    const ta = document.querySelector('#titles');
    ta.value = titles.join('\n');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }, matrix.map((m) => m[0]));
  await sleep(1200);
  const lit = await page.evaluate(() => [...document.querySelectorAll('#cards .card')].map((c) => ({
    title: c.querySelector('.t')?.textContent,
    badges: [...c.querySelectorAll('.b [data-name], .b img, .b span')].map((n) => n.getAttribute('data-name') || n.alt || n.textContent?.trim()).filter(Boolean),
  })));
  let matrixOk = true, matrixGot = [];
  for (let i = 0; i < matrix.length; i++) {
    const [, wantOn, wantOff] = matrix[i];
    const row = lit[i];
    const names = row ? row.badges : [];
    const has = (n) => names.some((x) => x === n); // EXACT badge names — "Japanese" must not match "Japanese Subtitles"
    const onOk = wantOn.every(has);
    const offOk = wantOff.every((n) => !has(n));
    if (!onOk || !offOk) { matrixOk = false; matrixGot.push({ title: matrix[i][0], wantOn, wantOff, got: names }); }
  }
  t('B3 language badges light for LANGUAGE only, subtitles for SUBTITLES only (real preview engine, 8 title orders)',
    matrixOk, JSON.stringify(matrixGot).slice(0, 400));

  /* B4 Copy JSON copies the FULL pack (not the bounded preview) */
  await page.evaluate(() => document.querySelector('#btn-copy')?.click());
  await sleep(1500);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  const outShown = await page.evaluate(() => document.querySelector('#out')?.value || '');
  t('B4 Copy JSON puts the FULL pack on the clipboard (every filter, byte-complete)',
    clip.length > 100000 && (() => { try { return JSON.parse(clip).filters.length === FIXED_PACK.filters.length; } catch { return false; } })(),
    `clipboard=${clip.length}B filters=?`);
  t('B5 the #out preview is restored after the copy (bounded, honest note intact)',
    outShown.length <= 51000 && outShown.length < clip.length, `out=${outShown.length} clip=${clip.length}`);

  /* B6 Download JSON: byte-equal to the clipboard, named stream-badge.json */
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
    page.evaluate(() => document.querySelector('#btn-download')?.click()),
  ]);
  if (download) {
    const full = readFileSync(await download.path(), 'utf8');
    const same = full === clip;
    const parsed = JSON.parse(full);
    const noKey = parsed.filters.filter((f) => !('imageURL' in f));
    t('B6 Download JSON is BYTE-EQUAL to the copied pack, named stream-badge.json, every filter carries imageURL',
      same && download.suggestedFilename() === 'stream-badge.json' && noKey.length === 0,
      `same=${same} name=${download.suggestedFilename()} missingKey=${noKey.length}`);
  } else t('B6 Download JSON', false, 'no download event');

  /* B7 the publish CREATE: NO null file entry (the 422 root cause) + the label laws */
  let gistReq = null;
  await page.route('**/api.github.com/gists', async (route) => {
    gistReq = { url: route.request().url(), method: route.request().method(), body: route.request().postData() || '' };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task559gist', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'abc559' }] }) });
  });
  await page.fill('#gist-token', TOKEN);
  const btnBefore = await page.evaluate(() => document.querySelector('#btn-url')?.textContent);
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  let body = null;
  try { body = JSON.parse(gistReq.body); } catch { /* below */ }
  t('B7 the fresh publish CREATEs: PhoeniX file present, chip-badges.json ABSENT from the body, public:true',
    !!body && gistReq.method === 'POST' && !!body.files['PhoeniX-badges.json'] && !('chip-badges.json' in body.files) && body.public === true,
    gistReq ? `${gistReq.method} ${Object.keys(body?.files || {}).join(',')}` : 'no request');
  t('B8 the button flips Publish to Gist → Update Gist after the create lands (the after-published law)',
    btnBefore === 'Publish to Gist' && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist', btnBefore);

  /* B9 the 404→create + 422 → secret-gist fallback (fine-grained token limitation) + the honest label */
  let posts = [];
  let patchSeen = 0, labelAtPost = null;
  await page.unroute('**/api.github.com/gists**');
  await page.route('**/api.github.com/gists**', async (route) => {
    const m = route.request().method();
    if (m === 'PATCH') { patchSeen++; await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not Found', status: '404' }) }); return; }
    const b = JSON.parse(route.request().postData() || '{}');
    posts.push({ public: b.public, hasNull: 'chip-badges.json' in b.files });
    if (!labelAtPost) labelAtPost = await page.evaluate(() => document.querySelector('#btn-url')?.textContent);
    if (b.public === true) await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ message: 'Validation Failed', errors: ['Gists can only be created with public: false when using a fine-grained token'] }) });
    else await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task559secret', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'sec559' }] }) });
  });
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(3000);
  t('B9 the PATCH on the stale gist 404s → the label flips to Publish BEFORE the create → the 422 public create retries ONCE as a secret gist, still NO null entry',
    patchSeen === 1 && posts.length === 2 && posts[0].public === true && posts[1].public === false && posts.every((p) => !p.hasNull) && labelAtPost === 'Publish to Gist',
    JSON.stringify({ patchSeen, posts, labelAtPost }));
  t('B10 the fallback publish still lands on "Update Gist" + a working raw URL',
    (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist' &&
    (await page.evaluate(() => document.querySelector('#url-out')?.value || '')).includes('/raw/sec559/PhoeniX-badges.json'));

  /* B11 the eye is a VISIBLE control in BOTH states */
  const eye = await page.evaluate(() => {
    const e = document.querySelector('#gist-eye'), tok = document.querySelector('#gist-token');
    const read = () => { const cs = getComputedStyle(e); return { color: cs.color, bg: cs.backgroundColor, border: cs.borderColor, pressed: e.getAttribute('aria-pressed'), type: tok.type }; };
    const off = read(); // masked state — the state the owner could not see
    e.click();
    const on = read();
    e.click();
    const off2 = read();
    return { off, on, off2 };
  });
  const visible = (st) => st.color === 'rgb(244, 244, 245)' && st.bg !== 'rgba(0, 0, 0, 0)'; // --white on a real surface
  t('B11 the eye is bright on a real surface when OFF (masked) AND pressed-white when ON',
    visible(eye.off) && visible(eye.off2) && eye.on.pressed === 'true' && eye.on.type === 'text' && eye.off.pressed === 'false', JSON.stringify(eye));

  t('B12 ZERO console/page errors across the whole standalone flow', errors.length === 0, JSON.stringify(errors));
  await ctx.close();

  /* ════ §C the embed: the dead remembered gist flips the label honestly ════ */
  const acct = await (async () => {
    const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task559law', max_timeout: 20 }, password: PW }) });
    return r.json();
  })();
  t('C0 the test account exists', !!acct.userUUID, JSON.stringify(acct).slice(0, 120));
  const save1 = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'save', token: TOKEN, gistId: 'task559deadgist', login: 'PhoeniXOwner' }) })).json();
  t('C1 the remember saves with the (soon-dead) gist id', save1 && save1.remembered === true, JSON.stringify(save1));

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
  t('C2 the chip embed is present', !!chip, chip ? chip.url() : 'no frame');
  const restored = chip ? await chip.evaluate(() => ({
    token: document.querySelector('#gist-token')?.value || '',
    btnLabel: document.querySelector('#btn-url')?.textContent || '',
  })) : null;
  t('C3 login restores the token + the remembered gist → the button reads "Update Gist"',
    restored && restored.token === TOKEN && restored.btnLabel === 'Update Gist', JSON.stringify({ ...restored, token: restored ? restored.token.slice(0, 8) + '…' : null }));

  /* C4 the dead-gist law: PATCH 404 → label flips to "Publish to Gist" BEFORE the create fires */
  const seen = { patch: 0, post: 0, labelAtPost: null };
  await page3.route('**/api.github.com/gists/task559deadgist', async (route) => {
    seen.patch++;
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not Found', status: '404' }) });
  });
  await page3.route('**/api.github.com/gists', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    seen.post++;
    seen.labelAtPost = await chip.evaluate(() => document.querySelector('#btn-url')?.textContent);
    const b = JSON.parse(route.request().postData() || '{}');
    seen.postBody = { public: b.public, hasNull: 'chip-badges.json' in (b.files || {}) };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task559new', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'new559' }] }) });
  });
  await chip.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(3000);
  t('C4 the PATCH hit the dead gist (404) and the create fired', seen.patch === 1 && seen.post === 1, JSON.stringify(seen));
  t('C5 the label read "Publish to Gist" WHILE creating (never lies about a create) and reads "Update Gist" after',
    seen.labelAtPost === 'Publish to Gist' && (await chip.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist',
    JSON.stringify({ atPost: seen.labelAtPost }));
  t('C6 the create body still carries NO null file entry', seen.postBody && seen.postBody.public === true && !seen.postBody.hasNull, JSON.stringify(seen.postBody));
  t('C7 ZERO console/page errors on the logged-in embed path', errors3.length === 0, JSON.stringify(errors3));

  await ctx3.close();
  await browser2.close();
  await browser.close();
}
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
