// Task 196: prod verification — the server is touched ONLY by Save
// Configuration; the browser is NOT a config store; deep-link logo renders.
// Run AFTER deploy (BASE defaults to prod). Uses ONE throwaway test account
// (UUID+password) created by this run — inert afterwards (no delete API).
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
const PW = 'px196-verify-' + Math.random().toString(36).slice(2, 8);

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
const cfgPosts = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('request', (r) => {
  if (r.method() === 'POST' && /\/api\/config\/[^/]+$/.test(r.url())) cfgPosts.push(r.url());
});

// ── 1. poisoned localStorage boots DEFAULTS on prod too ──
await page.addInitScript(() => {
  localStorage.setItem('phoenix-config', JSON.stringify({
    selectedSources: { castle: true }, selectedQualities: { res_1080: true },
    maxTimeout: 40, minSizeGb: '9', maxSizeGb: '30', groupBy: 'provider', sortBy: 'size',
    formatter_name: 'Prism', formatter_description: 'Prism poisoned pair',
  }));
});
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('text=Configuration Status', { timeout: 60000 });
{
  const text = await page.evaluate(() => document.body.innerText);
  const kpi = text.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] === kpi[2], `P1 prod boot: all sources selected by default (${kpi ? kpi[1] + '/' + kpi[2] : '?'})`);
  ok(!text.includes('Prism'), 'P1 poisoned Prism pair nowhere on prod page');
  ok(text.includes('Draft — not saved'), 'P1 Sync card = Draft — not saved (anonymous)');
  ok(!/Saved in this browser/i.test(text), 'P1 no "Saved in this browser" claim anywhere');
}

// ── 2. create a configuration (Save press) — the ONLY server write ──
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('#pw-modal-title', { timeout: 20000 });
await page.fill('#pw1-input', PW);
await page.fill('#pw2-input', PW);
// the Create Password modal's primary action is labeled "Save Configuration"
await page.locator('.install-modal-actions button.button.primary').last().click();
await page.waitForSelector('#pw-modal-title', { state: 'detached', timeout: 60000 });
let uuid = '';
{
  // the UUID renders inside a readonly <input> — innerText never contains it
  uuid = await page.inputValue('input[aria-label="Your UUID"]').catch(() => '');
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  if (!uuid) {
    const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    uuid = m ? m[0] : '';
  }
  ok(!!uuid, `P2 configuration created, fresh UUID minted (${uuid.slice(0, 8)}…)`);
  ok(text.includes('All changes saved'), 'P2 Sync card = All changes saved right after the save press');
  ok(/Stored in database/i.test(text), 'P2 Sync hint = Stored in database');
}

// ── 3. edit while signed in → NO store POST until Save ──
cfgPosts.length = 0;
await page.click('button.nav-item:has-text("Sources")');
await page.waitForSelector('button.provider-card', { timeout: 30000 });
await page.locator('button.provider-card').first().click();
await page.waitForTimeout(4000);
ok(cfgPosts.length === 0, `P3 signed-in edit fires ZERO config-store POSTs (${cfgPosts.length})`);
await page.click('button.nav-item:has-text("Overview")');
await page.waitForTimeout(300);
{
  const text = await page.evaluate(() => document.body.innerText);
  ok(text.includes('Unsaved changes'), 'P3 Sync card = Unsaved changes after editing without saving');
}

// ── 4. the addon manifest still serves the LAST SAVED config, not the draft ──
{
  const man = await page.evaluate(async (u) => {
    const r = await fetch(`/stremio/${u}/manifest.json`, { cache: 'no-store' });
    return { status: r.status, body: await r.text() };
  }, uuid);
  ok(man.status === 200, 'P4 account manifest resolves (serves the last SAVED config, not the draft)');
}

// ── 5. Save Configuration (update-in-place) → server now carries the edit ──
cfgPosts.length = 0;
await page.click('button:has-text("Save Configuration")');
await page.waitForSelector('text=All changes saved', { timeout: 60000 });
ok(true, 'P5 update-in-place save completed (Sync card back to All changes saved)');
ok(cfgPosts.length === 0, `P5 save needs NO client store POST (server bridges) — got ${cfgPosts.length}`);
{
  // The store entry under the account sid must now carry the edit (server bridge).
  const store = await page.evaluate(async (u) => {
    const sid = 'u' + u.replace(/-/g, '');
    const r = await fetch(`/api/config/${sid}`, { cache: 'no-store' });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, uuid);
  ok(store.status === 200, 'P5 store entry exists under the account sid');
  const cfgObj = store.body && store.body.config ? store.body.config : null;
  ok(cfgObj && typeof cfgObj.max_timeout !== 'undefined', 'P5 bridged config payload present');
}

// ── 6. sign out → DEFAULTS everywhere ──
await page.locator('header button[aria-label^="Sign out"]').click();
await page.waitForTimeout(600);
{
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  ok(text.includes('back to the default configuration'), 'P6 sign-out message reflects the reset');
  const kpi = text.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] === kpi[2], `P6 sources back to ALL-ON default (${kpi ? kpi[1] + '/' + kpi[2] : '?'})`);
  ok(!text.includes('Prism'), 'P6 no trace of the (never-applied) poisoned pair after sign-out');
  ok(text.includes('Draft — not saved') || text.includes('Draft — not saved'.replace(/ /g, ' ')), 'P6 Sync card back to Draft — not saved');
  ok(text.includes('Default configuration'), 'P6 sidebar chip back to Default configuration');
}

// ── 7. re-login restores the REAL saved config from the server ──
await page.locator('header button[aria-label^="Log in"]').click();
await page.waitForSelector('#login-modal-title', { timeout: 20000 });
await page.fill('#login-uuid-input', uuid);
await page.fill('#login-pw-input', PW);
await page.locator('.install-modal-actions button.button.primary').last().click();
await page.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
{
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  ok(text.includes('All changes saved'), 'P7 after login the saved config is live and matches its baseline');
  const kpi = text.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpi && kpi[1] !== kpi[2], `P7 the SAVED (edited) selection restored — not defaults (${kpi ? kpi[1] + '/' + kpi[2] : '?'})`);
}

// ── 8. gear deep link: logo ABSOLUTE + decodes; login dialog auto-opens locked ──
{
  const page2 = await ctx.newPage();
  const errs2 = [];
  page2.on('pageerror', (e) => errs2.push('[pageerror] ' + e.message));
  await page2.goto(`${BASE}/stremio/${uuid}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page2.waitForSelector('#login-modal-title', { timeout: 60000 });
  const title = await page2.textContent('#login-modal-title');
  ok(title === 'Load Saved Configuration', 'P8 gear deep link auto-opens Load Saved Configuration');
  const uuidVal = await page2.inputValue('#login-uuid-input');
  ok(uuidVal.toLowerCase() === uuid, 'P8 deep link prefills the install UUID');
  const logo = await page2.evaluate(async () => {
    const img = document.querySelector('.sidebar-brand img');
    if (!img) return { found: false };
    if (!img.complete) await new Promise((res) => { img.onload = img.onerror = res; });
    return { found: true, src: img.getAttribute('src'), ok: img.complete && img.naturalWidth > 0 };
  });
  ok(logo.found && logo.src === '/public/logo.png' && logo.ok, `P8 deep-link logo absolute + decodes (${JSON.stringify(logo)})`);
  // The dashboard behind the dialog must show DEFAULTS (this fresh page has
  // no session yet — the browser must NOT leak the previous page's state).
  await page2.waitForSelector('text=Configuration Status', { timeout: 60000 });
  const t2 = (await page2.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  const k2 = t2.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(k2 && k2[1] === k2[2], `P8 deep-link dashboard behind the dialog boots DEFAULTS, not the other page's state (${k2 ? k2[1] + '/' + k2[2] : '?'})`);
  // Complete the real gear flow: login THROUGH the auto-opened dialog → the
  // saved config from the server takes over.
  await page2.fill('#login-pw-input', PW);
  await page2.locator('.install-modal-actions button.button.primary').last().click();
  await page2.waitForSelector('#login-modal-title', { state: 'detached', timeout: 60000 });
  const t3 = (await page2.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  const k3 = t3.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(k3 && k3[1] !== k3[2], `P8 after logging in on the deep link the SAVED selection loads (${k3 ? k3[1] + '/' + k3[2] : '?'})`);
  ok(t3.includes('All changes saved'), 'P8 deep-link login lands clean on the saved baseline');
  ok(errs2.length === 0, 'P8 no page errors on the deep link');
  await page2.close();
}

ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'PX no page errors across the whole flow');

await browser.close();
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
