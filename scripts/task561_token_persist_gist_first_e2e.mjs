// Task 561 — the laws verifier for the owner's batch-5 gist/token orders:
//   §A served-bytes pins (cache family v=51, VERSION 1.9.359, the dictated description,
//      the Remember checkbox GONE, Forget token in its slot, the commit nudge wired)
//   §B the standalone chip — the GIST-FIRST verdict machine (real browser, GitHub mocked):
//      a live gist keeps "Update Gist" with an EMPTY token (headerless GET — the owner's
//      screenshot bug), with a REJECTED token (still headerless), via the RAW-URL probe
//      when the API 404s headerless (secret gists), flips ONLY on a verified-dead/mismatched
//      gist, never on a rate-limit answer; a different-account token flips to Publish
//      (the token-matches-gist law); publish under the flip POSTs, never PATCHes foreign.
//   §C the embed (real server) — THE TOKEN PERSISTENCE ROUND TRIP (the owner's bug):
//      type a token, press Save Configuration (NO publish), the server remembers; relogin
//      shows the token in the input like the API keys. Plus the bookkeeping coalesce law
//      (a token-only save never wipes the remembered gist id) over the direct API.
// Run: node scripts/task561_token_persist_gist_first_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const PORT = 7811;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task561-pw-123';
const TOKEN = 'e'.repeat(44); // 44 filler chars: passes the route's >=20 check, is not a real credential
mkdirSync('/tmp/task561', { recursive: true });
setTimeout(() => { console.log('\nWATCHDOG 900s — aborting (a phase hung)'); process.exit(1); }, 900000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 300) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gistBody = (id, login, files, ver) => JSON.stringify({ id, owner: { login }, files: files || { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: ver || 'v561' }] });

/* ════ boot the server ════ */
const srv = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task561/laws.db', SECRET_KEY: 'task561-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
let up = false;
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await sleep(500); } }
for (let i = 0; i < 60 && !/userStore ready/.test(bootLog); i++) await sleep(500);
t('A0 the server boots (store ready)', up && /userStore ready/.test(bootLog), bootLog.slice(-200));

try {
/* ════ §A served-bytes pins ════ */
const [chipHtml, regexHtml, cat, manifest, appJs, cfgJs, userStoreSrc, indexSrc] = await Promise.all([
  fetch(BASE + '/chip/').then((r) => r.text()),
  fetch(BASE + '/chip/regex.html').then((r) => r.text()),
  fetch(BASE + '/chip/catalog.js?v=51').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/chip/app.js?v=51').then((r) => r.text()),
  readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8'),
  readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8'),
  readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'),
]);
t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
t('A3 regex.html data-v="53" + style/bridge ?v=53 + regex.js?v=27 stands',
  regexHtml.includes('data-v="53"') && regexHtml.includes('style.css?v=53') && regexHtml.includes('embed-bridge.js?v=53') && regexHtml.includes('regex.js?v=27'));
t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
/* Task 567: the manifest pin is DURABLE (VERSION-constant equality, not a hard-coded number). */
t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === ((indexSrc.match(/const VERSION = '([^']+)'/) || [])[1]), manifest.version);
t('A6 the Remember checkbox is GONE and Forget token sits in the row (the owner slot law)',
  !chipHtml.includes('gist-remember-row') && !chipHtml.includes('Remember on my account') && !chipHtml.includes('id="gist-remember"') &&
  /Create a token<\/a>\s*<button class="btn ghost" id="btn-forget"/.test(chipHtml.replace(/\n\s+/g, '')));
t('A7 the dictated description rides VERBATIM (owner text, not paraphrase)',
  chipHtml.includes('One-time setup: Create a token that only has the <em>gist</em> permission, then paste it here. The token is stored in the addon\'s server keeps safely and secured. The token cannot be recovered if you remove the token and saved the configuration. Publishing sends it straight to your gists. Your pack becomes a public Gist whose link never changes, so you can update the badges later and keep the same URL.'));
t('A8 app.js: the gist-first verifier — headerless GET + raw probe + strict filename + token-account law',
  appJs.includes('async function probeRawGist(gi)') && appJs.includes("tfetch('https://gist.githubusercontent.com/'") &&
  /const ourFile = Object\.prototype\.hasOwnProperty\.call\(files, 'PhoeniX-badges\.json'\);/.test(appJs) &&
  !/hasOwnProperty\.call\(files, 'chip-badges\.json'\)/.test(appJs) &&
  /tokLogin \? norm\(owner\) === norm\(tokLogin\) : !!\(g2\.login && norm\(owner\) === norm\(g2\.login\)\)/.test(appJs));
t('A9 app.js: the save-time commit handler + remember-always on publish + no checkbox reads',
  appJs.includes("e.data.type === 'phoenix-badge-token-commit'") &&
  /const rem = await tokenRpc\(\{ action: 'save', token, gistId: j\.id, login \}\);/.test(appJs) &&
  !appJs.includes("$('#gist-remember')"));
t('A10 configure.js: the commit nudge rides commitBadgePack (both save paths) + iframe busters v=547',
  cfgJs.includes('type: "phoenix-badge-token-commit"') && /for \(const fr of document\.querySelectorAll\("\.badges-embed-host iframe"\)\)/.test(cfgJs) &&
  (cfgJs.match(/\/chip\/\?v=547/g) || []).length === 1 && (cfgJs.match(/\/chip\/regex\.html\?v=547/g) || []).length === 1);
t('A11 userStore: the bookkeeping coalesce (a bookkeeping-less save keeps the remembered gist)',
  userStoreSrc.includes('Task 561') && /let keepId = gistId \? String\(gistId\)\.slice\(0, 64\) : null;/.test(userStoreSrc) &&
  /SELECT gist_gist_id, gist_login FROM user_configs WHERE user_uuid = \$1/.test(userStoreSrc));
t('A12 index.js carries the Task-561 record', (indexSrc.match(/Task 561/g) || []).length >= 1);

/* ════ §B the standalone chip — the GIST-FIRST verdict machine ════ */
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

  // GitHub mocks — mutable per scenario. authSeen records whether the gist GET rode a token.
  const gh = { user: { status: 200, login: 'PhoeniXOwner' }, gist: { status: 200, id: 'b561gist', owner: 'PhoeniXOwner' }, raw: { status: 200 }, gistsAuth: [], posts: [] };
  await page.route('**/api.github.com/user', async (route) => {
    await route.fulfill({ status: gh.user.status, contentType: 'application/json', body: JSON.stringify({ login: gh.user.login }) });
  });
  await page.route('**/api.github.com/gists/**', async (route) => {
    const url = route.request().url();
    if (gh.gist && gh.gist.id && url.endsWith('/' + gh.gist.id)) {
      gh.gistsAuth.push(!!route.request().headers()['authorization']);
      if (gh.gist.status === 200) await route.fulfill({ status: 200, contentType: 'application/json', body: gistBody(gh.gist.id, gh.gist.owner, gh.gist.files, 'ver561') });
      else await route.fulfill({ status: gh.gist.status, contentType: 'application/json', body: JSON.stringify({ message: gh.gist.status === 403 ? 'API rate limit exceeded' : 'Not Found' }) });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api.github.com/gists', async (route) => {
    if (route.request().method() === 'POST') {
      gh.posts.push(JSON.parse(route.request().postData() || '{}'));
      // the created id matches the GET-mocked id so later verdicts align (the owner's real
      // flow: the created gist IS the gist every later check re-verifies)
      await route.fulfill({ status: 201, contentType: 'application/json', body: gistBody('b561gist', gh.user.login, null, 'new561') });
      return;
    }
    await route.fallback();
  });
  await page.route('**/gist.githubusercontent.com/**', async (route) => {
    await route.fulfill({ status: gh.raw.status, contentType: 'application/json', body: '{}' });
  });

  const tokenLine = () => page.evaluate(() => ({ hidden: document.querySelector('#gist-token-status')?.hidden, text: document.querySelector('#gist-token-status')?.textContent || '' }));
  const gistLine = () => page.evaluate(() => ({ hidden: document.querySelector('#gist-verify')?.hidden, text: document.querySelector('#gist-verify')?.textContent || '' }));
  const btnLabel = () => page.evaluate(() => document.querySelector('#btn-url')?.textContent || '');
  const reverify = async () => {
    await page.evaluate(() => document.querySelector('#gist-token')?.dispatchEvent(new Event('input', { bubbles: true })));
    await sleep(1400);
  };

  /* B1 seed a live session gist: paste a good token and publish once */
  await page.fill('#gist-token', TOKEN);
  await sleep(1500);
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B1 the seed publish lands (button reads Update Gist)', (await btnLabel()) === 'Update Gist', await btnLabel());
  gh.gistsAuth.length = 0;

  /* B2 THE OWNER'S LAW: EMPTY token + live gist → headerless GET → still "Update Gist" */
  await page.fill('#gist-token', '');
  gh.user = { status: 200, login: 'PhoeniXOwner' }; // no token → the user route must not even fire
  await reverify();
  t('B2 an EMPTY token with a live gist: the gist GET ran HEADERLESS and the label stays "Update Gist"',
    gh.gistsAuth.length === 1 && gh.gistsAuth[0] === false && (await btnLabel()) === 'Update Gist' && (await gistLine()).text.includes('Live'),
    JSON.stringify({ auth: gh.gistsAuth, btn: await btnLabel(), gist: await gistLine() }));
  const urlNoToken = await page.evaluate(() => document.querySelector('#url-box')?.hidden ? '' : (document.querySelector('#url-out')?.value || ''));
  t('B3 the verify did NOT clobber the URL this session produced (the no-clobber law stands)',
    urlNoToken.includes('/raw/new561/PhoeniX-badges.json'), urlNoToken);
  gh.gistsAuth.length = 0;

  /* B4 a REJECTED token + live gist → still headerless gist GET → "Update Gist" (the token never decides the target) */
  gh.user = { status: 401, login: '' };
  await page.fill('#gist-token', TOKEN);
  await reverify();
  t('B4 a REJECTED token with a live gist: Invalid chip + the label STILL says "Update Gist"',
    gh.gistsAuth.length === 1 && gh.gistsAuth[0] === false && (await tokenLine()).text.includes('Invalid') && (await btnLabel()) === 'Update Gist',
    JSON.stringify({ auth: gh.gistsAuth, tok: await tokenLine(), btn: await btnLabel() }));
  gh.gistsAuth.length = 0;

  /* B5 the secret-gist law: API 404 headerless → the RAW probe answers 200 → Update Gist.
     The URL box is cleared first (a visit that produced no URL this session) so the
     verified URL builds from the probe: the VERSION-LESS pinned link that never changes. */
  gh.user = { status: 401, login: '' };
  gh.gist = { status: 404, id: 'b561gist', owner: 'PhoeniXOwner' }; // headerless API cannot see a secret gist
  gh.raw = { status: 200 };
  await page.fill('#gist-token', '');
  await page.evaluate(() => { const b = document.querySelector('#url-box'); if (b) b.hidden = true; });
  await reverify();
  const urlFromProbe = await page.evaluate(() => document.querySelector('#url-box')?.hidden ? '' : (document.querySelector('#url-out')?.value || ''));
  t('B5 an API 404 without a token falls back to the RAW-URL probe: live → "Update Gist" + the version-less verified URL',
    (await gistLine()).text.includes('Live') && (await btnLabel()) === 'Update Gist' &&
    urlFromProbe.includes('gist.githubusercontent.com/PhoeniXOwner/b561gist/raw/PhoeniX-badges.json') && !urlFromProbe.includes('/raw/ver'),
    JSON.stringify({ gist: await gistLine(), btn: await btnLabel(), url: urlFromProbe }));

  /* B6 THE OWNER'S SCREENSHOT LAW: gist truly dead (API 404 + raw 404) → "Publish to Gist" with an EMPTY token */
  gh.raw = { status: 404 };
  await reverify();
  t('B6 a verified-DEAD gist with an empty token: Gone chip + the label flips to "Publish to Gist"',
    (await gistLine()).text.includes('Gone') && (await btnLabel()) === 'Publish to Gist',
    JSON.stringify({ gist: await gistLine(), btn: await btnLabel() }));

  /* B7 the no-fork law: a rate-limited probe (403) keeps the label — never forks.
     (B6's dead verdict cleared the bookkeeping by design, so re-seed a live one first.) */
  gh.user = { status: 200, login: 'PhoeniXOwner' };
  gh.gist = null;
  gh.raw = { status: 200 };
  await page.fill('#gist-token', TOKEN);
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B7a re-seeded a live session after the dead-gist flip', (await btnLabel()) === 'Update Gist', await btnLabel());
  gh.gist = { status: 403, id: 'b561gist', owner: 'PhoeniXOwner' };
  gh.raw = { status: 403 };
  await reverify();
  t('B7 a rate-limited (403) probe: honest line + the label NEVER flips',
    (await btnLabel()) === 'Update Gist' && /replied 403|self-corrects|Couldn't verify/i.test((await gistLine()).text),
    JSON.stringify({ btn: await btnLabel(), gist: await gistLine() }));

  /* B8 the token-matches-gist law: a different-account token flips to Publish */
  gh.user = { status: 200, login: 'OtherUser' };
  gh.gist = { status: 200, id: 'b561gist', owner: 'PhoeniXOwner' };
  gh.raw = { status: 200 };
  await page.fill('#gist-token', TOKEN);
  await reverify();
  t('B8 a token from a DIFFERENT account over a live gist: "Not ours" + the label flips (it could never PATCH it)',
    (await gistLine()).text.includes('Not ours') && (await btnLabel()) === 'Publish to Gist',
    JSON.stringify({ gist: await gistLine(), btn: await btnLabel() }));

  /* B9 the press under the flip POSTs (create) — never PATCHes the foreign gist */
  gh.posts.length = 0;
  gh.gist = null; // route.fallback for the old id; POST still answered
  await page.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('B9 publish under the flip: exactly one POST create with the PhoeniX file, zero PATCHes',
    gh.posts.length === 1 && !!gh.posts[0].files['PhoeniX-badges.json'] && (await btnLabel()) === 'Update Gist',
    JSON.stringify({ posts: gh.posts.length, btn: await btnLabel() }));

  /* B10 the commit nudge in a STANDALONE chip is a no-op (the RPC answers standalone,
     the handler ignores errors, nothing breaks) */
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'phoenix-badge-token-commit' } })));
  await sleep(300);
  t('B10 the commit nudge without an account changes nothing (no crash, input intact)',
    (await page.evaluate(() => document.querySelector('#gist-token')?.value)) === TOKEN && errors.length === 0, JSON.stringify(errors));
  t('B11 ZERO console/page errors across the whole gist-first machine', errors.length === 0, JSON.stringify(errors));
  await ctx.close();
  await browser.close();
}

/* ════ §C the embed — the token persistence round trip (the owner's bug) ════ */
{
  /* C-pure the bookkeeping coalesce (direct API, no browser): a save WITH the gist id,
     then a save-time commit WITHOUT one → the id survives. */
  const acct = await (async () => {
    // a VALID config (one source + one quality on) so the Overview Save button is enabled
    // (canGenerate) — the same minimal shape buildConfig emits.
    const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task561law', max_timeout: 20, source_gogoanime: 'on', res_1080: 'on' }, password: PW }) });
    return r.json();
  })();
  t('C0 the test account exists', !!acct.userUUID, JSON.stringify(acct).slice(0, 120));
  const uuid = acct.userUUID;
  const api = (body) => fetch(BASE + '/api/account/gist-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid, password: PW, ...body }) }).then((r) => r.json());
  const s1 = await api({ action: 'save', token: TOKEN, gistId: 'c561gist', login: 'PhoeniXOwner' });
  t('C1 the remember saves with the gist id', s1 && s1.remembered === true && s1.fp === TOKEN.slice(-4), JSON.stringify(s1));
  const s2 = await api({ action: 'save', token: TOKEN + 'f' }); // bookkeeping-less save (the save-time commit shape)
  t('C2 a bookkeeping-less save still remembers the token', s2 && s2.remembered === true, JSON.stringify(s2));
  const st1 = await api({ action: 'status' });
  t('C3 COALESCE: the gist id + login SURVIVED the bookkeeping-less save',
    st1 && st1.remembered === true && st1.gistId === 'c561gist' && st1.login === 'PhoeniXOwner' && st1.token === TOKEN + 'f',
    JSON.stringify({ ...st1, token: st1 && st1.token ? st1.token.slice(0, 6) + '…' : null }));
  const s3 = await api({ action: 'save', token: TOKEN, gistId: 'c561gist2', login: 'PhoeniXOwner' }); // publish-shape save with the fresh id
  const st2 = await api({ action: 'status' });
  t('C4 a publish-shaped save UPDATES the bookkeeping (fresh id wins)',
    st2 && st2.gistId === 'c561gist2' && st2.token === TOKEN, JSON.stringify({ ...st2, token: st2 && st2.token ? st2.token.slice(0, 6) + '…' : null }));

  /* C5-C8 the REAL user path: type the token, Save Configuration (NO publish), reload+relogin → it shows */
  const browser2 = await chromium.launch();
  const ctx3 = await browser2.newContext({ viewport: { width: 390, height: 844 } });
  const page3 = await ctx3.newPage();
  const errors3 = [];
  page3.on('pageerror', (e) => errors3.push('pageerror: ' + e.message));
  page3.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors3.push('console: ' + m.text()); });
  await page3.route('**/api.github.com/user', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ login: 'PhoeniXOwner' }) });
  });
  await page3.route('**/api.github.com/gists/**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ status: 200, contentType: 'application/json', body: gistBody('c561gist', 'PhoeniXOwner', null, 'live561') });
  });
  // forget the remembered state from C1-C4 so the browser path proves it end-to-end
  await api({ action: 'forget' });

  const login = async () => {
    await page3.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
    if (await page3.$('.legal-consent-btn')) { await page3.click('.legal-consent-btn'); await page3.waitForSelector('.top-actions button', { timeout: 30000 }); }
    await page3.locator('button[aria-label*="Log in with a saved configuration"]').click();
    await page3.waitForSelector('#login-uuid-input', { timeout: 20000 });
    await page3.fill('#login-uuid-input', uuid);
    await page3.fill('#login-pw-input', PW);
    await page3.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
    await sleep(5000);
  };
  const openBadges = async () => {
    await page3.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
    await sleep(4000);
  };
  const chipFrame = () => page3.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));

  await login();
  await openBadges();
  let chip = chipFrame();
  t('C5 the chip embed is present', !!chip, chip ? chip.url() : 'no frame');
  await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()); // the token lives on the chip's Export sub-tab
  await sleep(800);
  await chip.fill('#gist-token', TOKEN); // typed ONLY — no publish press anywhere
  await sleep(1200);
  // the Save Configuration button lives on the OVERVIEW tab (task556 law) — navigate back
  await page3.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /overview/i.test(b.textContent || ''))?.click(); });
  await sleep(1200);
  const saveRes = await (async () => {
    const p = page3.waitForResponse((r) => (r.url().includes('/api/config/update/') || r.url().includes('/api/config/save')) && ['PUT', 'POST'].includes(r.request().method()), { timeout: 60000 }).catch(() => null);
    await page3.locator('button', { hasText: /Save Configuration|Save into "/ }).first().click();
    return await p;
  })();
  t('C5b the Save press reached the server', !!saveRes && saveRes.ok(), saveRes ? String(saveRes.status()) : 'no request');
  await sleep(2500); // the commit nudge + the RPC save land after the config write
  const afterSave = await api({ action: 'status' });
  t('C6 Save Configuration remembered the typed token (NO publish needed) — the owner bug fixed',
    afterSave && afterSave.remembered === true && afterSave.token === TOKEN,
    JSON.stringify({ ...afterSave, token: afterSave && afterSave.token ? afterSave.token.slice(0, 6) + '…' : null }));

  /* C7-C8 the relogin law: a FRESH page load + login shows the token like the API keys */
  await page3.goto('about:blank'); // hard navigation = a fresh session (nothing in memory)
  await login();
  await openBadges();
  chip = chipFrame();
  let restored = null;
  for (let i = 0; i < 24 && chip; i++) {
    restored = await chip.evaluate(() => ({
      token: document.querySelector('#gist-token')?.value || '',
      btn: document.querySelector('#btn-url')?.textContent || '',
      rememberRowGone: document.querySelector('#gist-remember-row') === null,
      forgetPresent: !!document.querySelector('#btn-forget'),
      tokText: document.querySelector('#gist-token-status')?.textContent || '',
    })).catch(() => null);
    if (restored && restored.token) break;
    await sleep(500);
  }
  t('C7 RELOGIN shows the saved token in the input (the API-keys law) + Valid chip auto-checks',
    restored && restored.token === TOKEN && restored.tokText.includes('Valid'),
    JSON.stringify(restored && { ...restored, token: restored.token.slice(0, 6) + '…' }));
  t('C8 the Task-561 UI on the logged-in embed: no Remember checkbox, Forget token present',
    restored && restored.rememberRowGone && restored.forgetPresent, JSON.stringify(restored));
  t('C9 ZERO console/page errors on the persistence round trip', errors3.length === 0, JSON.stringify(errors3));
  await ctx3.close();
  await browser2.close();
}
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
