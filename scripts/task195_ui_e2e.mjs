// Task 195: UI e2e — gear/Configure deep-link login (image 5044 parity),
// Details-button removal (image 5046), session-aware sidebar chip (image 5045),
// no black screen on seeded states (Task 193 regression guard).
// Local run has NO DATABASE_URL: account APIs 503 — DB-dependent branches are
// asserted on prod by task195_prod_verify.mjs.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7161';
const UUID = 'd07971da-4831-4b28-b667-0f63702da120';

const seededConfig = {
  selectedSources: { castle: true, nxsha: true },
  selectedQualities: { res_1080: true, res_720: true },
  subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
  groupBy: 'none', sortBy: 'quality', providerOrder: ['castle', 'nxsha'],
  maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
};

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });

async function freshPage(seedActivated = false) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });
  if (seedActivated) {
    await page.addInitScript((cfg) => {
      localStorage.setItem('phoenix-config', JSON.stringify(cfg));
      localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'v1', name: 'Profile 1', config: JSON.parse(localStorage.getItem('phoenix-config')), at: 1700000000000 }]));
      localStorage.setItem('phoenix-active-version', 'v1');
    }, JSON.parse(JSON.stringify(seededConfig)));
  }
  return { ctx, page, errs };
}

// ── T1: fresh /configure — Details REMOVED, sidebar local chip present ──
{
  const { ctx, page, errs } = await freshPage(false);
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const text = await page.evaluate(() => document.body.innerText);
  const detailsButtons = await page.locator('button:has-text("Details")').count();
  ok(detailsButtons === 0, 'T1 Details option completely removed from Configuration Status');
  ok(text.includes('Default configuration') && text.includes('Not saved'), 'T1 sidebar shows Default configuration chip when no session (Task 196: browser is not a config store)');
  ok(!text.includes('Load Saved Configuration'), 'T1 no uuid deep link -> login dialog NOT auto-opened');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T1 no page errors (fresh /configure)');
  await ctx.close();
}

// ── T2: deep link /stremio/<uuid>/configure — dialog AUTO-OPENS, UUID locked ──
{
  const { ctx, page, errs } = await freshPage(true);
  await page.goto(BASE + '/stremio/' + UUID + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-modal-title', { timeout: 30000 });
  const title = await page.textContent('#login-modal-title');
  ok(title === 'Load Saved Configuration', 'T2 Load Saved Configuration dialog auto-opened on gear deep link');
  const uuidVal = await page.inputValue('#login-uuid-input');
  ok(uuidVal.toLowerCase() === UUID, 'T2 UUID prefilled with the install uuid');
  const locked = await page.getAttribute('#login-uuid-input', 'readonly');
  ok(locked !== null, 'T2 UUID input locked (readonly, grayed) like the reference');
  const activeId = await page.evaluate(() => document.activeElement && document.activeElement.id);
  ok(activeId === 'login-pw-input', 'T2 focus on the Password field (reference parity)');
  const copy = await page.evaluate(() => document.body.innerText);
  ok(copy.includes('Enter your UUID and password to load your saved configuration.'), 'T2 reference copy line present');
  // T3: Cancel closes and it never re-opens (prompt exactly once per page load)
  await page.locator('button:has-text("Cancel")').first().click();
  await page.waitForTimeout(2500);
  const stillOpen = await page.locator('#login-modal-title').count();
  ok(stillOpen === 0, 'T3 dialog stays closed after Cancel (no auto-reopen loop)');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T2/T3 no page errors on deep link');
  await ctx.close();
}

// ── T4: deep link renders the FULL dashboard behind the dialog (not a blank page) ──
{
  const { ctx, page } = await freshPage(true);
  await page.goto(BASE + '/stremio/' + UUID + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-modal-title', { timeout: 30000 });
  // the dialog opens on sourcesReady; the dashboard gate needs selectedSources
  // too (same commit or the next) — wait for the real user-facing contract:
  // dashboard visible BEHIND the open dialog.
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const behind = await page.evaluate(() => document.body.innerText);
  // .summary-title renders via CSS text-transform: uppercase — innerText
  // returns the rendered casing, so compare case-insensitively.
  ok(/configuration status/i.test(behind), 'T4 full config UI renders behind the dialog (blank-page fix)');
  ok(behind.includes('Sources'), 'T4 sidebar sections present');
  await ctx.close();
}

// ── T5: Save Configuration (no session) opens Create Password dialog (Task 194 flow intact) ──
{
  const { ctx, page } = await freshPage(true);
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  await page.click('button:has-text("Save Configuration")');
  await page.waitForSelector('#pw-modal-title', { timeout: 15000 });
  const pwTitle = await page.textContent('#pw-modal-title');
  ok(pwTitle === 'Create Password', 'T5 Save Configuration opens the Create Password dialog');
  await ctx.close();
}

// ── T6: bare /<uuid>/configure (no /stremio prefix) also deep-links ──
{
  const { ctx, page } = await freshPage(false);
  await page.goto(BASE + '/' + UUID + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#login-modal-title', { timeout: 30000 });
  const uuidVal = await page.inputValue('#login-uuid-input');
  ok(uuidVal.toLowerCase() === UUID, 'T6 bare-uuid configure deep link prefills the dialog');
  await ctx.close();
}

await browser.close();
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
