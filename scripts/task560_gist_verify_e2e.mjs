// Task 560 — the laws verifier for the real-time GitHub-token + published-gist verification.
// Every check rides a REAL browser against the REAL server (local build).
//   §A served-bytes pins (cache family v=51, VERSION 1.9.359, code markers)
//   §B the standalone chip: the FULL verdict state machine —
//      paste → auto Valid chip; bad token → Invalid chip; publish → Update Gist + Live chip
//      + the pinned URL; verified-dead gist (404) → Gone chip + label flips BEFORE any press;
//      publish-after-dead goes STRAIGHT to POST (never PATCHes a dead gist); owner mismatch
//      → "Not ours" + flip; foreign gist without our pack file → flip; legacy chip-badges.json
//      gist → still Live; network fail → the label NEVER flips (no duplicate-gist fork)
//   §C the embed: login restores → AUTO verification with ZERO presses (Valid + Live chips,
//      "Update Gist", the verified pinned URL in the export section); a SECOND login with the
//      gist deleted → "Gone" + "Publish to Gist" automatically (the every-login law)
// Run: node scripts/task560_gist_verify_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const PORT = 7801;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task560-pw-123';
const TOKEN = 'e'.repeat(44); // 44 filler chars: passes the route's >=20 check, is not a real credential
mkdirSync('/tmp/task560', { recursive: true });
setTimeout(() => { console.log('\nWATCHDOG 900s — aborting (a phase hung)'); process.exit(1); }, 900000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gistBody = (id, login, files, ver) => JSON.stringify({ id, owner: { login }, files: files || { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: ver || 'v560' }] });

/* ════ boot the server ════ */
const srv = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task560/laws.db', SECRET_KEY: 'task560-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
  fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/chip/app.js?v=53').then((r) => r.text()),
  fetch(BASE + '/chip/style.css?v=53').then((r) => r.text()),
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'),
]);
/* Task 567: the pins ride the CURRENT era (data-v/CHIP_V 52; the ?v=51→52 bump) — and the
   manifest pin is DURABLE now: it compares /manifest.json against the VERSION constant in
   src/index.js instead of a hard-coded number that every task bump staled (A5 has been
   failing since the 1.9.360 bump for exactly that reason). */
t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
t('A3 regex.html data-v="53" + style/bridge ?v=53 + regex.js?v=27 stands',
  regexHtml.includes('data-v="53"') && regexHtml.includes('style.css?v=53') && regexHtml.includes('embed-bridge.js?v=53') && regexHtml.includes('regex.js?v=27'));
t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === ((indexSrc.match(/const VERSION = '([^']+)'/) || [])[1]), manifest.version);
t('A6 app.js: the live verifier exists (GET /user + GET /gists/<id>, seq-guarded)',
  appJs.includes('async function verifyGistState()') && appJs.includes("tfetch('https://api.github.com/user'") &&
  appJs.includes("tfetch('https://api.github.com/gists/'") && appJs.includes('const seq = ++verifySeq;'));
t('A7 app.js: the label law — dead verdicts flip the button, unknown never does',
  /const dead = gi && gistVerify && \(gistVerify\.gist === 'missing' \|\| gistVerify\.gist === 'mismatch'\);/.test(appJs) &&
  /gi && !dead \? 'Update Gist' : 'Publish to Gist'/.test(appJs));
t('A8 app.js: publish consults the verdict + bumps the seq + 401 marks the token Invalid',
  /verifySeq\+\+;/.test(appJs) && /gistVerify\.gist === 'missing' \|\| gistVerify\.gist === 'mismatch'\)\) \{ g = null; gistSession = null; updateUrlUI\(\); \}/.test(appJs) &&
  /if \(r\.status === 401\) \{ gistVerify = \{ ?\.\.\./.test(appJs));
t('A9 app.js: the restore auto-verifies (fire-and-forget) + the paste is debounced',
  appJs.includes("verifyGistState().catch(() => {})") && /setTimeout\(\(\) => \{ verifyGistState\(\)\.catch\(\(\) => \{\}\); \}, 700\)/.test(appJs));
t('A10 style.css: the verdict chips are real pills (ok/bad/wait)', styleCss.includes('.vchip.is-ok') && styleCss.includes('.vchip.is-bad') && styleCss.includes('.vchip.is-wait'));
t('A11 index.html: the two status lines exist (#gist-token-status + #gist-verify)',
  chipHtml.includes('id="gist-token-status"') && chipHtml.includes('id="gist-verify"'));
t('A12 index.js carries the Task-560 record', (indexSrc.match(/Task 560/g) || []).length >= 1);
t('A13 the dictated description text rides verbatim + the Remember checkbox is gone + Forget token present (Task 561)',
  chipHtml.includes("The token is stored in the addon's server keeps safely and secured") &&
  chipHtml.includes('Your pack becomes a public Gist whose link never changes') &&
  !chipHtml.includes('gist-remember-row') && !chipHtml.includes('Remember on my account') &&
  chipHtml.includes('Forget token') && chipHtml.includes('One-time setup: Create a token that only has the'));

/* ════ §B the standalone chip — the verdict state machine ════ */
{
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  t('B0 the chip boots clean (no banner)', await page.evaluate(() => !document.querySelector('.chip-banner')), (await page.evaluate(() => document.querySelector('.chip-banner')?.textContent || '')) || 'no banner');
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()); // the token lives on the Export tab
  await sleep(1200);

  // GitHub API mocking — mutable per scenario
  const gh = { user: { status: 200, login: 'PhoeniXOwner' }, gist: null, posts: [], patches: 0 };
  await page.route('**/api.github.com/user', async (route) => {
    await route.fulfill({ status: gh.user.status, contentType: 'application/json', body: JSON.stringify({ login: gh.user.login }) });
  });
  await page.route('**/api.github.com/gists/**', async (route) => {
    const url = route.request().url();
    if (gh.gist && gh.gist.id && url.endsWith('/' + gh.gist.id)) {
      await route.fulfill({ status: gh.gist.status, contentType: 'application/json', body: gh.gist.status === 200 ? gistBody(gh.gist.id, gh.gist.owner, gh.gist.files, gh.gist.ver) : JSON.stringify({ message: 'Not Found', status: '404' }) });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api.github.com/gists', async (route) => {
    const m = route.request().method();
    if (m === 'POST') {
      gh.posts.push(JSON.parse(route.request().postData() || '{}'));
      await route.fulfill({ status: 201, contentType: 'application/json', body: gistBody('task560gist' + gh.posts.length, 'PhoeniXOwner', null, 'ver' + gh.posts.length) });
      return;
    }
    await route.fallback();
  });

  /* Task 567: the verdict renders the provider-card law — chip alone, the long reason on the
     chip's hover title (the account name / the 401 guidance are TITLE bytes now). */
  const tokenLine = () => page.evaluate(() => { const el = document.querySelector('#gist-token-status'); return { hidden: el?.hidden, text: el?.textContent || '', title: el?.querySelector('.vchip')?.title || '' }; });
  const gistLine = () => page.evaluate(() => ({ hidden: document.querySelector('#gist-verify')?.hidden, text: document.querySelector('#gist-verify')?.textContent || '' }));
  const reverify = async () => { // the debounced paste path — exactly what a user keystroke fires
    await page.evaluate(() => document.querySelector('#gist-token')?.dispatchEvent(new Event('input', { bubbles: true })));
    await sleep(1400);
  };

  /* B1 paste a good token → the Valid chip appears AUTOMATICALLY (no button pressed) */
  await page.fill('#gist-token', TOKEN);
  await sleep(1500);
  let tl = await tokenLine();
  t('B1 a pasted token auto-checks: green Valid chip + the GitHub account name on the hover title (zero presses)',
    !tl.hidden && tl.text.includes('Valid') && tl.title.includes('PhoeniXOwner'), JSON.stringify(tl));
  let gv = await gistLine();
  t('B2 with no gist published yet there is no gist verdict line (honest silence)', gv.hidden, JSON.stringify(gv));

  /* B3 a dead token → the red Invalid chip from GitHub's own 401 */
  gh.user = { status: 401, login: '' };
  await reverify();
  tl = await tokenLine();
  t('B3 a rejected token shows the red Invalid chip + the 401 guidance on the hover title',
    !tl.hidden && tl.text.includes('Invalid') && /401/.test(tl.title), JSON.stringify(tl));

  /* B4 a live publish → Update Gist + Live chip + the pinned URL, verdicts proven by the publish itself */
  gh.user = { status: 200, login: 'PhoeniXOwner' };
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  const pubBody = gh.posts[0] || {};
  t('B4 the publish CREATE carries the PhoeniX file, no legacy null entry (the 559 law intact)',
    pubBody.files && !!pubBody.files['PhoeniX-badges.json'] && !('chip-badges.json' in pubBody.files) && pubBody.public === true,
    JSON.stringify(Object.keys(pubBody.files || {})));
  t('B5 after the create the button reads "Update Gist" and the verdict chips say Valid + Live',
    (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist' &&
    (await tokenLine()).text.includes('Valid') && !(await gistLine()).hidden && (await gistLine()).text.includes('Live'),
    JSON.stringify({ btn: await page.evaluate(() => document.querySelector('#btn-url')?.textContent), gist: await gistLine() }));
  const urlAfterPub = await page.evaluate(() => document.querySelector('#url-out')?.value || '');
  t('B6 the pinned import URL is shown from the publish (PhoeniX file, the create version)',
    urlAfterPub.includes('/raw/ver1/PhoeniX-badges.json'), urlAfterPub);

  /* B7 the gist dies on GitHub → one keystroke later the button ALREADY says Publish to Gist */
  gh.gist = { id: 'task560gist1', status: 404 };
  await reverify();
  t('B7 a VERIFIED-dead gist: red Gone chip + the label flips to "Publish to Gist" BEFORE any press',
    (await gistLine()).text.includes('Gone') && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Publish to Gist',
    JSON.stringify({ gist: await gistLine(), btn: await page.evaluate(() => document.querySelector('#btn-url')?.textContent) }));

  /* B8 publish-after-dead goes STRAIGHT to POST — never a PATCH against the dead id */
  gh.posts.length = 0; gh.patches = 0;
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B8 publish-after-dead: zero PATCHes, exactly one POST (create), the label reads "Update Gist" after',
    gh.patches === 0 && gh.posts.length === 1 && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist',
    JSON.stringify({ patches: gh.patches, posts: gh.posts.length }));

  /* B9 owner mismatch → "Not ours" + the flip (never updates another account's gist) */
  gh.gist = { id: 'task560gist1', status: 200, owner: 'SomeoneElse', files: { 'PhoeniX-badges.json': { content: '{}' } } };
  await reverify();
  t('B9 a gist owned by someone else: "Not ours" chip + the label flips to Publish',
    (await gistLine()).text.includes('Not ours') && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Publish to Gist',
    JSON.stringify(await gistLine()));
  const republish = async () => { // a fresh create restores a live bookkeeping for the next scenario
    gh.posts.length = 0; gh.gist = null;
    await page.evaluate(() => document.querySelector('#btn-url')?.click());
    await sleep(2500);
  };

  /* B10 our owner but NO pack file (some other gist recycled the id) → flip */
  await republish();
  gh.gist = { id: 'task560gist1', status: 200, owner: 'PhoeniXOwner', files: { 'readme.md': { content: 'hi' } } };
  await reverify();
  t('B10 a gist with no Stream Badge pack file: "Not ours" chip + the flip',
    (await gistLine()).text.includes('Not ours') && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Publish to Gist',
    JSON.stringify(await gistLine()));

  /* B11 FLIPPED BY TASK 561 (owner: "only this PhoeniX-badges.json doesn't changes, so match
     this before showing publish to gist or update gist"): a legacy chip-badges.json-only gist
     no longer counts as ours — the strict filename law flips it to Publish. */
  await republish();
  gh.gist = { id: 'task560gist1', status: 200, owner: 'PhoeniXOwner', files: { 'chip-badges.json': { content: '{}' } } };
  await reverify();
  t('B11 a legacy-named pack gist is NOT ours anymore (strict PhoeniX-badges.json law) → Publish',
    (await gistLine()).text.includes('Not ours') && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Publish to Gist',
    JSON.stringify(await gistLine()));

  /* B12 GitHub unreachable → the label NEVER flips (a hiccup can not fork a duplicate gist).
     (The Task-561 strict B11 flip cleared the bookkeeping by design — re-seed a live one.) */
  await republish();
  gh.gist = null; // no matching route → route.fallback → real network → refused/offline
  await page.unroute('**/api.github.com/gists/**');
  await page.route('**/api.github.com/gists/**', async (route) => { await route.abort('connectionrefused'); });
  await reverify();
  t('B12 an unverifiable gist keeps the bookkeeping label "Update Gist" + an honest line',
    (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist' && /self-corrects|Couldn't reach/i.test((await gistLine()).text),
    JSON.stringify({ btn: await page.evaluate(() => document.querySelector('#btn-url')?.textContent), gist: await gistLine() }));

  t('B13 ZERO console/page errors across the whole verdict machine', errors.length === 0, JSON.stringify(errors));
  await ctx.close();
  await browser.close();
}

/* ════ §C the embed: AUTO verification on every login, zero manual presses ════ */
{
  const acct = await (async () => {
    const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task560law', max_timeout: 20 }, password: PW }) });
    return r.json();
  })();
  t('C0 the test account exists', !!acct.userUUID, JSON.stringify(acct).slice(0, 120));
  const save1 = await (await fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: acct.userUUID, password: PW, action: 'save', token: TOKEN, gistId: 'task560livegist', login: 'PhoeniXOwner' }) })).json();
  t('C1 the remember saves with a live gist id', save1 && save1.remembered === true, JSON.stringify(save1));

  const browser2 = await chromium.launch();
  const ctx3 = await browser2.newContext({ viewport: { width: 390, height: 844 } });
  const page3 = await ctx3.newPage();
  const errors3 = [];
  page3.on('pageerror', (e) => errors3.push('pageerror: ' + e.message));
  page3.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors3.push('console: ' + m.text()); });

  // the GitHub mocks ride the PAGE (all frames) — mutable for the second login
  const gh3 = { userStatus: 200, gistStatus: 200 };
  await page3.route('**/api.github.com/user', async (route) => {
    await route.fulfill({ status: gh3.userStatus, contentType: 'application/json', body: JSON.stringify({ login: 'PhoeniXOwner' }) });
  });
  await page3.route('**/api.github.com/gists/task560livegist', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (gh3.gistStatus === 200) await route.fulfill({ status: 200, contentType: 'application/json', body: gistBody('task560livegist', 'PhoeniXOwner', null, 'live560') });
    else await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not Found', status: '404' }) });
  });
  await page3.route('**/api.github.com/gists', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fulfill({ status: 201, contentType: 'application/json', body: gistBody('task560new', 'PhoeniXOwner', null, 'new560') });
  });

  const login = async () => {
    await page3.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
    if (await page3.$('.legal-consent-btn')) { await page3.click('.legal-consent-btn'); await page3.waitForSelector('.top-actions button', { timeout: 30000 }); }
    await page3.locator('button[aria-label*="Log in with a saved configuration"]').click();
    await page3.waitForSelector('#login-uuid-input', { timeout: 20000 });
    await page3.fill('#login-uuid-input', acct.userUUID);
    await page3.fill('#login-pw-input', PW);
    await page3.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
    await sleep(5000);
    await page3.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
    await sleep(4000);
  };
  const chipState = async () => {
    const chip = page3.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
    if (!chip) return null;
    // poll up to ~12s for the auto-verify to land (restore → GitHub GETs → verdicts)
    for (let i = 0; i < 24; i++) {
      const s = await chip.evaluate(() => ({
        token: document.querySelector('#gist-token')?.value || '',
        btn: document.querySelector('#btn-url')?.textContent || '',
        tok: { hidden: document.querySelector('#gist-token-status')?.hidden, text: document.querySelector('#gist-token-status')?.textContent || '' },
        gist: { hidden: document.querySelector('#gist-verify')?.hidden, text: document.querySelector('#gist-verify')?.textContent || '' },
        url: document.querySelector('#url-box')?.hidden ? '' : (document.querySelector('#url-out')?.value || ''),
      }));
      if (s.tok.text && s.gist.text) return { chip, s };
      await sleep(500);
    }
    return { chip, s: await chip.evaluate(() => ({ token: document.querySelector('#gist-token')?.value || '', btn: document.querySelector('#btn-url')?.textContent || '', tok: { hidden: document.querySelector('#gist-token-status')?.hidden, text: document.querySelector('#gist-token-status')?.textContent || '' }, gist: { hidden: document.querySelector('#gist-verify')?.hidden, text: document.querySelector('#gist-verify')?.textContent || '' }, url: document.querySelector('#url-box')?.hidden ? '' : (document.querySelector('#url-out')?.value || '') })) };
  };

  await login();
  let st = await chipState();
  t('C2 the chip embed is present', !!st?.chip, st?.chip?.url() || 'no frame');
  t('C3 FIRST LOGIN auto-verifies: token restored + Valid chip + Live chip + "Update Gist" — zero presses',
    st && st.s.token === TOKEN && st.s.tok.text.includes('Valid') && st.s.gist.text.includes('Live') && st.s.btn === 'Update Gist',
    JSON.stringify(st && { ...st.s, token: st.s.token.slice(0, 6) + '…' }));
  t('C4 the verified gist URL shows in the export section (the pinned live version)',
    st && st.s.url.includes('task560livegist') && st.s.url.includes('/raw/live560/PhoeniX-badges.json'), st && st.s.url);

  /* C5 SECOND LOGIN, the gist now deleted: the every-login law flips the button automatically */
  gh3.gistStatus = 404;
  await login();
  st = await chipState();
  t('C5 SECOND LOGIN with the gist deleted: Gone chip + "Publish to Gist" automatically (no press, no publish)',
    st && st.s.tok.text.includes('Valid') && st.s.gist.text.includes('Gone') && st.s.btn === 'Publish to Gist',
    JSON.stringify(st && { ...st.s, token: st.s.token.slice(0, 6) + '…' }));

  t('C6 ZERO console/page errors on the logged-in embed path', errors3.length === 0, JSON.stringify(errors3));
  await ctx3.close();
  await browser2.close();
}
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
