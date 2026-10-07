// Task 198: prod verification — SERVER-SIDE-ONLY libraries (user imgs 5051
// + 5052). Run AFTER deploy. Proves on the REAL Neon-backed deployment:
//   P1 fresh page boots defaults with EMPTY libraries; legacy poisoned
//      library keys are purged; the corner chip is the save shortcut button;
//   P2 a saved configuration CARRIES the libraries (2 templates + 1 version)
//      through /api/config/save and the raw server copy holds them;
//   P3 a brand-new page poisoned with ANOTHER uuid's templates/versions and
//      then logged in shows ONLY the logged uuid's server data and lands
//      CLEAN on its baseline (JSONB key-order canonicalization proof);
//   P4 a template rename is page-local until Save, then persists server-side;
//   P5 sign-out empties the libraries and returns every setting to default;
//   P6 the gear deep-link flow restores the libraries through login.
// One throwaway e2e account is created (inert afterwards — no delete API).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const PW = 'px198-verify-' + Math.random().toString(36).slice(2, 8);

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });

async function newPage(ctx, errs) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
  return page;
}

// ── P1: convergence + fresh-page defaults with EMPTY libraries ──
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const errs = [];
let page = await newPage(ctx, errs);
{
  const man = await (await fetch(BASE + '/manifest.json')).json().catch(() => null);
  // Task 200: version-current assertion (was hard-coded 1.7.3) — the battery
  // must track the deployed line, not a frozen string.
  const expectedV = '1.7.5';
  ok(man && man.version === expectedV, `P1 prod converged on v${expectedV} (${man && man.version})`);
  const html = await (await fetch(BASE + '/configure')).text();
  ok(html.includes('configure.js?v=157'), 'P1 html serves configure.js?v=157');
  ok(html.includes('configure.css?v=150'), 'P1 html serves configure.css?v=150');
}
await page.addInitScript(() => {
  // A previous uuid's legacy libraries — must be purged on boot.
  localStorage.setItem('phoenix-config', JSON.stringify({ source_castle: 'on', max_timeout: 40 }));
  localStorage.setItem('phoenix-formatter-templates', JSON.stringify([
    { id: 'tplX', label: 'Leaked format', name: 'GhostFormat', description: 'from another uuid' },
  ]));
  localStorage.setItem('phoenix-versions', JSON.stringify([
    { id: 'vX', label: 'Leaked profile', config: { sync_id: 'x' }, at: 1 },
  ]));
  localStorage.setItem('phoenix-active-version', 'vX');
});
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
{
  const text = await page.evaluate(() => document.body.innerText);
  const kpi = text.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] === kpi[2], `P1 defaults on boot (${kpi ? kpi[1] + '/' + kpi[2] : '?'})`);
  const ls = await page.evaluate(() => ({
    t: localStorage.getItem('phoenix-formatter-templates'),
    v: localStorage.getItem('phoenix-versions'),
    c: localStorage.getItem('phoenix-config'),
    a: localStorage.getItem('phoenix-active-version'),
  }));
  ok(ls.t === null && ls.v === null && ls.c === null && ls.a === null, 'P1 poisoned library + config keys purged on prod');
  const chipTag = await page.evaluate(() => document.querySelector('.sidebar-foot .account-chip')?.tagName);
  ok(chipTag === 'BUTTON', 'P1 corner chip renders as the save-shortcut button');
}

// ── P2: create configuration, build libraries, Save — server copy carries them ──
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { timeout: 20000 });
await page.fill('#pw1-input', PW);
await page.fill('#pw2-input', PW);
await page.locator('.install-modal-actions button.button.primary').last().click();
await page.waitForSelector('#pw-modal-title', { state: 'detached', timeout: 60000 });
let uuid = '';
{
  uuid = await page.inputValue('input[aria-label="Your UUID"]').catch(() => '');
  if (!uuid) {
    const text = (await page.evaluate(() => document.body.innerText));
    const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    uuid = m ? m[0] : '';
  }
  ok(!!uuid, `P2 configuration created (${uuid.slice(0, 8)}…)`);
}
// Build the libraries: two saved formats. Before EACH create, tap the
// Default preset chip — it applies the built-in pair AND clears the
// editing provenance (Task 169), so the Save press creates a NEW format
// instead of offering update-in-place on the previous one.
async function createTemplate(page_, label) {
  await page_.click('button.nav-item:has-text("Formatter")');
  // The previous save-new landed the view on the Saved sub-tab — switch back.
  await page_.click('button.segmented-btn:has-text("Editor")');
  await page_.waitForSelector('textarea', { timeout: 30000 });
  await page_.click('button.preset-chip:has-text("Default")');
  await page_.waitForTimeout(200);
  await page_.evaluate((lbl) => {
    const s = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    const t0 = document.querySelectorAll('textarea')[0];
    const t1 = document.querySelectorAll('textarea')[1];
    s.call(t0, lbl + ' name');
    t0.dispatchEvent(new Event('input', { bubbles: true }));
    s.call(t1, 'Px198 {stream.quality} ' + lbl.replace(/^Px198 /, ''));
    t1.dispatchEvent(new Event('input', { bubbles: true }));
  }, label);
  await page_.click('button.tool-button.is-primary');
  await page_.waitForSelector('input[aria-label="Format name"]', { timeout: 10000 });
  await page_.fill('input[aria-label="Format name"]', label);
  await page_.click('button:text-is("Save format")');
  await page_.waitForTimeout(400);
}
await createTemplate(page, 'Px198 Alpha');
await createTemplate(page, 'Px198 Beta');
{
  const savedText = await page.evaluate(() => document.body.innerText);
  ok(savedText.includes('Px198 Alpha') && savedText.includes('Px198 Beta'), 'P2 both session templates listed in the Saved tab');
  const lsT = await page.evaluate(() => localStorage.getItem('phoenix-formatter-templates'));
  ok(lsT === null, 'P2 template creation still writes NO localStorage (server-side only)');
}
// One config version.
await page.click('button.nav-item:has-text("Account")');
await page.waitForTimeout(400);
await page.click('button:text-is("Save current as new")');
await page.waitForSelector('input[aria-label="Version name"]', { timeout: 10000 });
await page.fill('input[aria-label="Version name"]', 'Px198 V1');
await page.click('button:text-is("Save version")');
await page.waitForTimeout(600);
{
  const acct = await page.evaluate(() => document.body.innerText);
  ok(acct.includes('Px198 V1'), 'P2 session version listed on the Account tab');
}
// Save → the libraries ride the update payload.
await page.click('button.nav-item:has-text("Overview")');
await page.waitForTimeout(300);
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('text=All changes saved', { timeout: 60000 });
ok(true, 'P2 save with libraries completed (All changes saved)');
{
  const raw = await page.evaluate(async ({ u, pw }) => {
    const r = await fetch(`/api/config/load/${u}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, { u: uuid, pw: PW });
  const cfg = raw.body && raw.body.config;
  ok(raw.status === 200 && cfg, 'P2 server copy loads (uuid+password)');
  const tplNames = Array.isArray(cfg.formatter_templates) ? cfg.formatter_templates.map((t) => t.name) : null;
  console.log('   [diag] formatter_templates on server:', JSON.stringify(tplNames));
  ok(Array.isArray(cfg.formatter_templates) && cfg.formatter_templates.length === 2, `P2 server config carries formatter_templates (${cfg.formatter_templates && cfg.formatter_templates.length})`);
  ok(Array.isArray(cfg.formatter_templates) && tplNames.includes('Px198 Alpha name') && tplNames.includes('Px198 Beta name'), 'P2 template payloads intact');
  ok(Array.isArray(cfg.local_versions) && cfg.local_versions.length === 1, `P2 server config carries local_versions (${cfg.local_versions && cfg.local_versions.length})`);
  ok(!('formatter_templates' in (cfg.local_versions[0].config || {})), 'P2 nested version snapshot carries NO library fields');
}

// ── P3: brand-new page, poisoned with ANOTHER uuid's libraries, login wins ──
{
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const errs3 = [];
  const page3 = await newPage(ctx3, errs3);
  await page3.addInitScript(() => {
    localStorage.setItem('phoenix-formatter-templates', JSON.stringify([
      { id: 'tplY', label: 'Other uuid format', name: 'OtherFormat', description: 'must NOT appear' },
    ]));
    localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'vY', label: 'Other uuid profile', config: {}, at: 1 }]));
  });
  await page3.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page3.waitForSelector('text=Configuration Status', { timeout: 60000 });
  await page3.locator('header button[aria-label^="Log in"]').click();
  await page3.waitForSelector('#login-modal-title', { timeout: 20000 });
  await page3.fill('#login-uuid-input', uuid);
  await page3.fill('#login-pw-input', PW);
  await page3.locator('.install-modal-actions button.button.primary').last().click();
  await page3.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  await page3.click('button.nav-item:has-text("Formatter")');
  await page3.waitForSelector('button.segmented-btn:has-text("Saved")', { timeout: 30000 });
  await page3.click('button.segmented-btn:has-text("Saved")');
  await page3.waitForTimeout(500);
  const t3 = await page3.evaluate(() => document.body.innerText);
  ok(t3.includes('Px198 Alpha') && t3.includes('Px198 Beta'), 'P3 login restored THIS uuid\'s saved formats (img 5051: server data only)');
  ok(!t3.includes('OtherFormat') && !t3.includes('Other uuid format'), 'P3 the poisoned other-uuid format is NOWHERE (purged + never auto-applied)');
  await page3.click('button.nav-item:has-text("Account")');
  await page3.waitForTimeout(400);
  const a3 = await page3.evaluate(() => document.body.innerText);
  ok(a3.includes('Px198 V1') && !a3.includes('Other uuid profile'), 'P3 login restored the version library from the server');
  await page3.click('button.nav-item:has-text("Overview")');
  await page3.waitForTimeout(300);
  const o3 = await page3.evaluate(() => document.body.innerText);
  ok(o3.includes('All changes saved'), 'P3 baseline CLEAN after login (JSONB key-order canonicalization holds)');
  ok(errs3.filter((e) => e.startsWith('[pageerror]')).length === 0, 'P3 no page errors on the fresh login page');
  await ctx3.close();
}

// ── P4: rename is page-local until Save, then persists server-side ──
{
  // page is still signed in from P2.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
  // Fresh reload = anonymous defaults (memory-only libraries until login).
  let t = await page.evaluate(() => document.body.innerText);
  ok(!t.includes('Px198 Alpha'), 'P4 after reload the libraries are memory-only (gone until login)');
  await page.locator('header button[aria-label^="Log in"]').click();
  await page.waitForSelector('#login-modal-title', { timeout: 20000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.button.primary').last().click();
  await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  await page.click('button.nav-item:has-text("Formatter")');
  await page.waitForSelector('button.segmented-btn:has-text("Saved")', { timeout: 30000 });
  await page.click('button.segmented-btn:has-text("Saved")');
  await page.waitForTimeout(400);
  await page.click('button[aria-label="Rename Px198 Alpha"]');
  await page.waitForSelector('input[aria-label="Format name"]', { timeout: 10000 });
  await page.fill('input[aria-label="Format name"]', 'Px198 Alpha Renamed');
  await page.click('button:text-is("Rename")');
  await page.waitForTimeout(500);
  t = await page.evaluate(() => document.body.innerText);
  ok(t.includes('Px198 Alpha Renamed'), 'P4 rename applied in session');
  await page.click('button.nav-item:has-text("Overview")');
  await page.waitForTimeout(300);
  const o4 = await page.evaluate(() => document.body.innerText);
  ok(o4.includes('Unsaved changes'), 'P4 Sync card honestly flags the unsaved library edit');
  await page.click('button:has-text("Save Configuration")');
  await page.waitForSelector('text=All changes saved', { timeout: 60000 });
  // Reload + login: the rename must come back from the server.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
  await page.locator('header button[aria-label^="Log in"]').click();
  await page.waitForSelector('#login-modal-title', { timeout: 20000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.button.primary').last().click();
  await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  await page.click('button.nav-item:has-text("Formatter")');
  await page.waitForSelector('button.segmented-btn:has-text("Saved")', { timeout: 30000 });
  await page.click('button.segmented-btn:has-text("Saved")');
  await page.waitForTimeout(500);
  t = await page.evaluate(() => document.body.innerText);
  ok(/Px198 Alpha Renamed/.test(t) && !/\bPx198 Alpha\b(?! Renamed)/.test(t.replace(/Px198 Alpha Renamed/g, '')), 'P4 rename persisted server-side and restored by login');
}

// ── P5: sign-out → libraries emptied, defaults everywhere ──
await page.locator('header button[aria-label^="Sign out"]').click();
await page.waitForTimeout(700);
// The sign-out message + KPI cards render on Overview — go read them there.
await page.click('button.nav-item:has-text("Overview")');
await page.waitForTimeout(500);
{
  const t5 = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  ok(t5.includes('back to the default configuration'), 'P5 sign-out resets the page');
  ok(!t5.includes('Px198 Alpha Renamed'), 'P5 saved formats gone after sign-out (server-side data)');
  const kpi = t5.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] === kpi[2], `P5 settings back to defaults (${kpi ? kpi[1] + '/' + kpi[2] : '?'})`);
  await page.click('button.nav-item:has-text("Account")');
  await page.waitForTimeout(400);
  const a5 = await page.evaluate(() => document.body.innerText);
  ok(!a5.includes('Px198 V1'), 'P5 version library empty after sign-out');
}

// ── P6: gear deep-link flow restores the libraries through login ──
{
  const page6 = await newPage(ctx, errs);
  await page6.goto(`${BASE}/stremio/${uuid}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page6.waitForSelector('#login-modal-title', { timeout: 60000 });
  const uuidVal = await page6.inputValue('#login-uuid-input');
  ok(uuidVal.toLowerCase() === uuid, 'P6 deep link prefills the locked install UUID');
  await page6.fill('#login-pw-input', PW);
  await page6.locator('.install-modal-actions button.button.primary').last().click();
  await page6.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  await page6.click('button.nav-item:has-text("Formatter")');
  await page6.waitForSelector('button.segmented-btn:has-text("Saved")', { timeout: 30000 });
  await page6.click('button.segmented-btn:has-text("Saved")');
  await page6.waitForTimeout(500);
  const t6 = await page6.evaluate(() => document.body.innerText);
  ok(t6.includes('Px198 Alpha Renamed'), 'P6 gear flow: libraries restored through the auto-opened login');
  // The authed chip: tap = save in place. Prod save latency (Neon write +
  // store bridge) can exceed 2.5s — poll for a terminal chip state.
  await page6.locator('.sidebar-foot .account-chip').click();
  const chipT = await (async () => {
    for (let i = 0; i < 40; i++) {
      await page6.waitForTimeout(1000);
      const t = await page6.evaluate(() => document.querySelector('.sidebar-foot .account-chip .account-sub')?.textContent || '');
      if (!/Saving…/i.test(t)) return t;
    }
    return 'stuck on Saving…';
  })();
  ok(/Saved ✓/.test(chipT), `P6 authed chip tap saves to the uuid (chip says "${chipT.trim()}")`);
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'PX no page errors across the whole flow');
  await page6.close();
}

await browser.close();
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
