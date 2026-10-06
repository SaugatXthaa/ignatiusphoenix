// Task 196: UI e2e — the browser is NO LONGER a configuration store.
// Covers the user's three asks:
//   ① fresh/new configuration page boots to DEFAULTS everywhere (sources,
//      qualities, formatter — "even formatter also"), even when the browser
//      holds a poisoned legacy localStorage config from another UUID session
//      (the Prism cross-contamination report);
//   ② edits NEVER sync (no POST /api/config/*) until an explicit Save
//      Configuration press — the old debounced auto-sync is gone;
//   ③ the gear deep-link (/stremio/<uuid>/configure — the exact page the
//      installed addon's Configure button opens, user img 5050) now renders
//      the sidebar logo (absolute ICON path) instead of the "?" placeholder.
// Local run has NO DATABASE_URL: account APIs 503 — save/login flows are
// asserted on prod by task196_prod_verify.mjs.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7161';
const UUID = 'd07971da-4831-4b28-b667-0f63702da120';

// A poisoned legacy local config: only two sources on, a Prism-style
// formatter pair, non-default timeout + size bounds — exactly the shape the
// user's old browser held after configuring their UUID.
const poisonedConfig = {
  selectedSources: { castle: true, nxsha: true },
  selectedQualities: { res_1080: true, res_720: true, res_480: false, res_360: false, res_2160: false, res_1440: false },
  subtitlesDisabled: true, disableDirect: true, qualityLimits: { castle: 12 },
  groupBy: 'provider', sortBy: 'size', providerOrder: ['castle', 'nxsha'],
  maxTimeout: 40, minSizeGb: '5', maxSizeGb: '20',
  formatter_name: 'Prism', formatter_description: 'Prism • {stream.quality} • {stream.provider}',
};

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label); } };

const browser = await chromium.launch({ args: ['--no-sandbox'] });

async function freshPage({ poisoned = false, versions = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  const posts = [];
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/config\//.test(r.url())) posts.push(r.url());
  });
  if (poisoned) {
    const cfgJson = JSON.stringify(poisonedConfig);
    await page.addInitScript((cfg) => {
      localStorage.setItem('phoenix-config', cfg);
      localStorage.setItem('phoenix-formatter-draft', JSON.stringify({ name: 'PrismDraft', description: 'unsaved draft' }));
      localStorage.setItem('phoenix-editing-template', 't9');
      localStorage.setItem('phoenix-active-version', 'v1');
    }, cfgJson);
  }
  if (versions) {
    await page.addInitScript((cfg) => {
      localStorage.setItem('phoenix-versions', JSON.stringify([
        { id: 'v1', label: 'Old UUID profile', config: JSON.parse(cfg), at: 1700000000000 },
      ]));
    }, JSON.stringify(poisonedConfig));
  }
  return { ctx, page, errs, posts };
}

async function sidebarLogo(page) {
  return page.evaluate(async () => {
    const img = document.querySelector('.sidebar-brand img');
    if (!img) return { found: false };
    if (!img.complete) await new Promise((res) => { img.onload = img.onerror = res; });
    return { found: true, src: img.getAttribute('src'), ok: img.complete && img.naturalWidth > 0 };
  });
}

// ── T1: poisoned localStorage — page STILL boots to defaults everywhere ──
{
  const { ctx, page, errs } = await freshPage({ poisoned: true, versions: true });
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const text = await page.evaluate(() => document.body.innerText);
  // Sources KPI = selected count; hint = "<n> available" — defaults mean equal.
  const kpiMatch = text.match(/SOURCES\s+(\d+)\s+(\d+) available/i);
  ok(kpiMatch && kpiMatch[1] === kpiMatch[2], `T1 all sources selected by default (${kpiMatch ? kpiMatch[1] + '/' + kpiMatch[2] : 'no match'})`);
  ok(/QUALITIES\s+6/i.test(text), 'T1 all six qualities selected by default');
  ok(/Ready: (\d+) sources · 6 qualities/i.test(text) && !/Ready: 2 sources/i.test(text), 'T1 Configuration Status shows the default ready line, not the poisoned selection');
  ok(!text.includes('Prism'), 'T1 poisoned Prism formatter pair nowhere on the page');
  ok(!text.includes('PrismDraft'), 'T1 unsaved legacy draft not restored either');
  // Formatter editor carries the default pass-through pair (textarea values
  // are NOT part of innerText — read them directly).
  await page.click('button.nav-item:has-text("Formatter")');
  await page.waitForSelector('textarea', { timeout: 15000 });
  const [nameVal, descVal] = await page.evaluate(() => Array.from(document.querySelectorAll('textarea')).map((t) => t.value));
  ok(nameVal === '{stream.provider}' && descVal === '{stream.fullTitle}', `T1 formatter editor shows the DEFAULT template pair ("${nameVal}" / "${descVal}")`);
  ok(!/Prism/i.test(nameVal + descVal), 'T1 formatter editor free of the poisoned Prism pair');
  // Sidebar chip: honest "not saved" state.
  ok(text.includes('Default configuration') && text.includes('Not saved'), 'T1 sidebar chip = Default configuration / Not saved');
  // Legacy mirrors purged from localStorage.
  const ls = await page.evaluate(() => ({
    cfg: localStorage.getItem('phoenix-config'),
    draft: localStorage.getItem('phoenix-formatter-draft'),
    editing: localStorage.getItem('phoenix-editing-template'),
    active: localStorage.getItem('phoenix-active-version'),
  }));
  ok(ls.cfg === null && ls.draft === null && ls.editing === null && ls.active === null, 'T1 legacy config/draft/editing/active-version keys purged on load');
  // The version LIBRARY survives (explicit user data, never auto-applied).
  await page.click('button.nav-item:has-text("Account")');
  await page.waitForTimeout(400);
  const acctText = await page.evaluate(() => document.body.innerText);
  ok(acctText.includes('Old UUID profile'), 'T1 local versions library still listed on the Account tab');
  ok(!/Activated ✓/.test(acctText), 'T1 no version carries the Activated marker after a fresh boot');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T1 no page errors with poisoned storage');
  await ctx.close();
}

// ── T2: edits do NOT sync — no POST /api/config/* until an explicit save ──
{
  const { ctx, page, errs, posts } = await freshPage();
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  // The Sync card reflects the anonymous draft state (assert on Overview
  // BEFORE navigating away — the card lives on the Overview tab).
  const text0 = await page.evaluate(() => document.body.innerText);
  ok(/Draft — not saved/i.test(text0), 'T2 Sync card shows Draft — not saved for an anonymous session');
  await page.click('button.nav-item:has-text("Sources")');
  await page.waitForSelector('button.provider-card', { timeout: 15000 });
  const before = await page.evaluate(() => document.body.innerText.match(/SOURCES\s+(\d+)/i));
  await page.locator('button.provider-card').first().click();
  await page.waitForTimeout(3500); // old auto-sync debounce was 1.2s — out-wait it
  ok(posts.length === 0, `T2 zero config-store POSTs after an unsaved edit (${posts.length})`);
  const after = await page.evaluate(() => document.body.innerText.match(/SOURCES\s+(\d+)/i));
  ok(before && after && before[1] !== after[1], `T2 the edit actually took effect locally (${before?.[1]} → ${after?.[1]})`);
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T2 no page errors');
  await ctx.close();
}

// ── T3: gear deep link — sidebar logo loads (img 5050 fix) ──
{
  const { ctx, page, errs } = await freshPage();
  await page.goto(BASE + '/stremio/' + UUID + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const logo = await sidebarLogo(page);
  ok(logo.found, 'T3 sidebar brand <img> present on the deep-link page');
  ok(logo.src === '/public/logo.png', `T3 logo src is ABSOLUTE (${logo.src})`);
  ok(logo.ok === true, 'T3 logo actually decodes (naturalWidth > 0 — no more "?" placeholder)');
  ok(!String(logo.src).includes('/stremio/'), 'T3 logo src not relative to the uuid segment');
  ok(errs.filter((e) => e.startsWith('[pageerror]')).length === 0, 'T3 no page errors on deep link');
  await ctx.close();
}

// ── T4: fresh /configure logo still fine (regression guard) ──
{
  const { ctx, page } = await freshPage();
  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('text=Configuration Status', { timeout: 30000 });
  const logo = await sidebarLogo(page);
  ok(logo.found && logo.ok && logo.src === '/public/logo.png', 'T4 fresh /configure logo unchanged and loading');
  await ctx.close();
}

await browser.close();
console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
