// Task 562 — the gist UPDATE 422 laws verifier (owner: "after i punlished the gist and i tried
// to update the gist now it shows this 422 error again while updating, while it already says
// live and i havent remove the punlished gist, fix it to update if the gist is not removed").
// MEASURED ROOT CAUSE: GitHub's Update-a-gist contract (rest-api-description OpenAPI,
// gists/update files param) — "Each key must match the current filename (including extension)
// of the targeted gist file. To delete a file, set the whole file to null." The Task-559 shape
// keyed 'chip-badges.json': null on EVERY PATCH; the owner's fresh pack gist carries ONLY
// PhoeniX-badges.json (measured live: files=[PhoeniX-badges.json 832129B], history=1), so the
// delete entry keyed an ABSENT file and GitHub 422'd before the update could land.
//   §A served-bytes pins (cache family v=51, VERSION 1.9.359, the new PATCH laws in the bytes)
//   §B the standalone chip, route-intercepted GitHub:
//      B1 the owner's case — a verified live gist with ONLY PhoeniX-badges.json → Update press
//         fires exactly ONE content-only PATCH (NO chip-badges.json key) → 200 → label stays
//         "Update Gist" (the same gist updated, no fork);
//      B2 a gist that still carries the legacy file → the PATCH DOES key chip-badges.json:null
//         (the Task-558 atomic rename survives wherever the verdict saw the file);
//      B3 the belt — a delete-bearing PATCH 422s → exactly ONE content-only retry → 200;
//      B4 a double-422 surfaces GitHub's per-field errors[] flattened (NO "[object Object]");
//      B5 PATCH 404 → the label flips to Publish → the create POST (the Task-559 law intact).
//   §C the Task-563 feedback law (owner: "after the gist is updated show updated message like
//      this publishing, so user can know same way"): DURING an update the button reads
//      "Updating…" + the toast "Updating to GitHub…" (publish-grade in-flight feedback); AFTER
//      it lands the toast NAMES the outcome ("Gist updated — copy the new import URL below."),
//      never the old silent msg('') wipe; the create path toasts "Published to GitHub — copy
//      the import URL below." and the 404 flip keeps the Task-559 button-honesty law.
// Run: node scripts/task562_gist_patch_laws_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const PORT = 7802;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task562-pw-123';
const TOKEN = 'e'.repeat(44); // 44 filler chars: passes the route's >=20 check, is not a real credential
mkdirSync('/tmp/task562', { recursive: true });
setTimeout(() => { console.log('\nWATCHDOG 900s — aborting (a phase hung)'); process.exit(1); }, 900000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gistBody = (id, login, files, ver) => JSON.stringify({ id, owner: { login }, files: files || { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: ver || 'v562' }] });

/* ════ boot the server ════ */
const srv = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task562/laws.db', SECRET_KEY: 'task562-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
let up = false;
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await sleep(500); } }
for (let i = 0; i < 60 && !/userStore ready/.test(bootLog); i++) await sleep(500);
t('A0 the server boots (store ready)', up && /userStore ready/.test(bootLog), bootLog.slice(-200));

try {
/* ════ §A served-bytes pins ════ */
const [chipHtml, regexHtml, cat, manifest, appJs, cfgJs, cfgHtml, indexSrc] = await Promise.all([
  fetch(BASE + '/chip/').then((r) => r.text()),
  fetch(BASE + '/chip/regex.html').then((r) => r.text()),
  fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/chip/app.js?v=53').then((r) => r.text()),
  fetch(BASE + '/public/configure.js?v=302').then((r) => r.text()),
  readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8'),
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'),
]);
t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
t('A3 regex.html data-v="53" + style/bridge ?v=53 + regex.js?v=27 stands',
  regexHtml.includes('data-v="53"') && regexHtml.includes('style.css?v=53') && regexHtml.includes('embed-bridge.js?v=53') && regexHtml.includes('regex.js?v=27'));
t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
/* Task 567: the manifest pin is DURABLE (VERSION-constant equality); the busters ride the 547/301 era. */
t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === ((indexSrc.match(/const VERSION = '([^']+)'/) || [])[1]), manifest.version);
t('A6 configure.js iframe busters v=547 ×2', (cfgJs.match(/v=547/g) || []).length === 2, (cfgJs.match(/v=547/g) || []).length);
t('A7 configure.html js pin v=302 (Task 568)', cfgHtml.includes('/public/configure.js?v=302'));
t('A8 app.js: the delete entry is VERDICT-KEYED (Task 562 law — no unconditional legacy null)',
  /const LEGACY_GIST_FILE = 'chip-badges\.json';/.test(appJs) &&
  /const legacySeen = !!\(gistVerify && gistVerify\.legacyFile === true\);/.test(appJs) &&
  /const patchFiles = legacySeen \? \{ \.\.\.files, \[LEGACY_GIST_FILE\]: null \} : \{ \.\.\.files \};/.test(appJs) &&
  !/const patchFiles = \{ \.\.\.files, 'chip-badges\.json': null \};/.test(appJs));
t('A9 app.js: the verify records legacyFile from the verdict GET (raw probe stays unknown/null)',
  /const legacyFile = gistJson \? Object\.prototype\.hasOwnProperty\.call\(gistJson\.files \|\| \{\}, LEGACY_GIST_FILE\) : null;/.test(appJs) &&
  /gist: gistState, gistMsg, gistMs, legacyFile, at: Date\.now\(\)/.test(appJs));
t('A10 app.js: the 422 belt retries ONCE content-only on the SAME gist',
  /if \(r\.status === 422 && legacySeen\) \{/.test(appJs) &&
  /body: JSON\.stringify\(\{ files, description: 'PhoeniX Stream Badge pack for Nuvio' \}\)/.test(appJs));
t('A11 app.js: the toast flattens GitHub errors[] (no [object Object] class of bugs)',
  /const fmt = \(x\) => \{/.test(appJs) && /const parts = \[x\.resource, x\.code, x\.field\]\.filter\(Boolean\)\.join\(' '\);/.test(appJs) &&
  !/x\.message\) \|\| x/.test(appJs));
t('A12 the create path still carries the pack file ALONE (Task-559 POST law intact)',
  /body: JSON\.stringify\(\{ description: 'PhoeniX Stream Badge pack for Nuvio', public: true, files \}\)/.test(appJs));

/* ════ §B the standalone chip — the update laws on a live gist ════ */
{
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
  await sleep(1200);

  // GitHub API mocking — mutable per scenario. patchQueue feeds the status per PATCH in order.
  const gh = { user: { status: 200, login: 'PhoeniXOwner' }, gist: null, posts: [], patches: [], patchQueue: null, patchUi: null };
  const patchLog = () => gh.patches.map((p) => ({ keys: Object.keys(p.body.files || {}), legacy: 'chip-badges.json' in (p.body.files || {}) }));
  await page.route('**/api.github.com/user', async (route) => {
    await route.fulfill({ status: gh.user.status, contentType: 'application/json', body: JSON.stringify({ login: gh.user.login }) });
  });
  await page.route('**/api.github.com/gists/**', async (route) => {
    const m = route.request().method();
    const url = route.request().url();
    if (gh.gist && gh.gist.id && url.endsWith('/' + gh.gist.id)) {
      if (m === 'PATCH') {
        gh.patches.push({ body: JSON.parse(route.request().postData() || '{}') });
        if (!gh.patchUi) gh.patchUi = { btn: await page.evaluate(() => document.querySelector('#btn-url')?.textContent), toast: await page.evaluate(() => document.querySelector('#toast')?.textContent || '') };
        const st = gh.patchQueue && gh.patchQueue.length ? gh.patchQueue.shift() : 200;
        if (st === 200) {
          // the patched gist loses the legacy file when the body deleted it
          const del = 'chip-badges.json' in (gh.patches[gh.patches.length - 1].body.files || {});
          if (del && gh.gist.files) { const f = { ...gh.gist.files }; delete f['chip-badges.json']; gh.gist.files = f; }
          await route.fulfill({ status: 200, contentType: 'application/json', body: gistBody(gh.gist.id, gh.gist.owner, gh.gist.files, 'v562u' + gh.patches.length) });
        } else {
          await route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify({ message: 'Validation Failed', errors: [{ resource: 'Gist', code: 'unprocessable', field: 'data.chip-badges.json' }], status: '422' }) });
        }
        return;
      }
      await route.fulfill({ status: gh.gist.status, contentType: 'application/json', body: gh.gist.status === 200 ? gistBody(gh.gist.id, gh.gist.owner, gh.gist.files, gh.gist.ver) : JSON.stringify({ message: 'Not Found', status: '404' }) });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api.github.com/gists', async (route) => {
    if (route.request().method() === 'POST') {
      gh.posts.push(JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ status: 201, contentType: 'application/json', body: gistBody('task562gist' + gh.posts.length, 'PhoeniXOwner', null, 'ver' + gh.posts.length) });
      return;
    }
    await route.fallback();
  });

  const btn = () => page.evaluate(() => document.querySelector('#btn-url')?.textContent);
  const toast = () => page.evaluate(() => document.querySelector('#toast')?.textContent || '');
  const reverify = async () => {
    await page.evaluate(() => document.querySelector('#gist-token')?.dispatchEvent(new Event('input', { bubbles: true })));
    await sleep(1400);
  };

  /* seed: paste the token (auto Valid) then publish once so gistSession holds a LIVE id */
  await page.fill('#gist-token', TOKEN);
  await sleep(1500);
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B0 seed publish created the gist (Task-559 POST law: pack file alone)',
    gh.posts.length === 1 && !!gh.posts[0].files['PhoeniX-badges.json'] && !('chip-badges.json' in gh.posts[0].files) && (await btn()) === 'Update Gist',
    JSON.stringify({ posts: gh.posts.length, btn: await btn() }));

  /* B1 THE OWNER'S CASE: the verified live gist carries ONLY PhoeniX-badges.json */
  gh.gist = { id: 'task562gist1', status: 200, owner: 'PhoeniXOwner', files: { 'PhoeniX-badges.json': { content: '{}' } }, ver: 'v562' };
  gh.patches.length = 0; gh.patchQueue = null; gh.patchUi = null;
  await reverify();
  t('B1a the verify says the gist is Live with our pack file',
    (await page.evaluate(() => document.querySelector('#gist-verify')?.textContent || '')).includes('Live'),
    await page.evaluate(() => document.querySelector('#gist-verify')?.textContent || ''));
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B1b the update fires exactly ONE content-only PATCH — NO chip-badges.json key (the 422 fix)',
    gh.patches.length === 1 && !('chip-badges.json' in gh.patches[0].body.files) && !!gh.patches[0].body.files['PhoeniX-badges.json'],
    JSON.stringify(patchLog()));
  t('B1c the SAME gist still reads "Update Gist" (no fork, no error toast)',
    (await btn()) === 'Update Gist' && !(await toast()).includes('Could not publish'), JSON.stringify({ btn: await btn(), toast: await toast() }));
  t('B1d Task 563: DURING the update the button reads "Updating…" + the toast "Updating to GitHub…" (publish-grade feedback)',
    !!gh.patchUi && gh.patchUi.btn === 'Updating…' && gh.patchUi.toast === 'Updating to GitHub…', JSON.stringify(gh.patchUi));
  t('B1e Task 563: AFTER the update lands the toast NAMES the outcome (never the old silent wipe)',
    (await toast()).startsWith('Gist updated — copy the new import URL below.'), await toast());

  /* B2 a gist that STILL carries the legacy file → the atomic rename rides the SAME PATCH */
  gh.gist = { id: 'task562gist1', status: 200, owner: 'PhoeniXOwner', files: { 'PhoeniX-badges.json': { content: '{}' }, 'chip-badges.json': { content: '{}' } }, ver: 'v562' };
  gh.patches.length = 0;
  await reverify();
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B2 the legacy-bearing gist update keys chip-badges.json:null in the SAME PATCH (Task-558 rename law)',
    gh.patches.length === 1 && 'chip-badges.json' in gh.patches[0].body.files && gh.patches[0].body.files['chip-badges.json'] === null,
    JSON.stringify(patchLog()));

  /* B3 the belt: a delete-bearing PATCH 422s → ONE content-only retry lands */
  gh.gist = { id: 'task562gist1', status: 200, owner: 'PhoeniXOwner', files: { 'PhoeniX-badges.json': { content: '{}' }, 'chip-badges.json': { content: '{}' } }, ver: 'v562' };
  gh.patches.length = 0; gh.patchQueue = [422, 200];
  await reverify();
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(3000);
  t('B3 the stale-verdict 422 self-heals: delete PATCH then content-only retry, both on the SAME id',
    gh.patches.length === 2 && 'chip-badges.json' in gh.patches[0].body.files && !('chip-badges.json' in gh.patches[1].body.files) &&
    (await btn()) === 'Update Gist' && !(await toast()).includes('Could not publish'),
    JSON.stringify(patchLog()));

  /* B4 a double-422 surfaces GitHub's per-field errors[] flattened — no "[object Object]" */
  gh.gist = { id: 'task562gist1', status: 200, owner: 'PhoeniXOwner', files: { 'PhoeniX-badges.json': { content: '{}' }, 'chip-badges.json': { content: '{}' } }, ver: 'v562' };
  gh.patches.length = 0; gh.patchQueue = [422, 422];
  await reverify();
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(3000);
  const txt = await toast();
  t('B4 the honest 422 toast names the parts (Validation Failed + Gist + the field), never [object Object]',
    gh.patches.length === 2 && txt.includes('422') && txt.includes('Validation Failed') && txt.includes('Gist') && txt.includes('data.chip-badges.json') && !txt.includes('[object Object]'),
    JSON.stringify({ patches: gh.patches.length, toast: txt }));

  /* B5 PATCH 404 → the label flips to Publish → the create POST (Task-559 law intact) */
  gh.gist = { id: 'task562gist1', status: 404, owner: 'PhoeniXOwner' };
  gh.patches.length = 0; gh.posts.length = 0; gh.patchQueue = null;
  await reverify();
  t('B5a a verified-dead gist flips the label BEFORE any press', (await btn()) === 'Publish to Gist', await btn());
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B5b publish-after-dead: exactly one content-only POST, zero legacy PATCH lands',
    gh.posts.length === 1 && !('chip-badges.json' in gh.posts[0].files) && gh.patches.length === 0,
    JSON.stringify({ posts: gh.posts.length, patches: gh.patches.length }));
  t('B5c Task 563: after the create lands the toast says "Published to GitHub — copy the import URL below."',
    (await toast()).startsWith('Published to GitHub — copy the import URL below.'), await toast());

  t('B6 zero console/page errors through every scenario', errors.length === 0, JSON.stringify(errors));
  await browser.close();
}
} finally {
  srv.kill('SIGTERM');
}
console.log(`\ntask562_gist_patch_laws_e2e: ${pass} pass / ${fail} fail${failures.length ? '  -> ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
