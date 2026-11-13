// Task 558 production verify — the owner's flows on the LIVE deploy, read-only
// (the publish is INTERCEPTED — nothing ever reaches GitHub from this probe).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
setTimeout(() => { console.log('\nWATCHDOG 600s'); process.exit(1); }, 600000).unref();
let pass = 0, fail = 0; const failures = [];
const t = (n, ok, got) => { if (ok) { pass++; console.log('ok    ' + n); } else { fail++; failures.push(n); console.log('FAIL  ' + n + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 240) + ')' : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REAL_PACK = JSON.stringify(JSON.parse(readFileSync(new URL('../../upload/PhoenixX_badge_gist_corrected_task528.json', import.meta.url), 'utf8')));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

let gistReq = null;
await page.route('**/api.github.com/gists**', async (route) => {
  gistReq = { url: route.request().url(), body: route.request().postData() || '' };
  await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'prodprobe', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'prod558' }] }) });
});

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await sleep(2000);
t('P1 the live chip boots on v=46 with no banner', await page.evaluate(() => document.documentElement.dataset.v === '46' && !document.querySelector('.chip-banner')), await page.evaluate(() => document.documentElement.dataset.v));

await page.click('#btn-import-toggle');
await page.fill('#import-text', REAL_PACK);
await page.click('#btn-import-paste');
await sleep(1500);
t('P2 the real pack imports clean (no categories created — the Task-555 law live)', /Imported 221 badges into your existing categories .*No new categories were created/.test(await page.evaluate(() => document.querySelector('#toast')?.textContent || '')));

for (let i = 0; i < 7; i++) { await page.evaluate((k) => document.querySelectorAll('#packs .pack')[k].click(), i); await sleep(300); }
t('P3 all 7 starter packs apply on the live deploy with ZERO errors and the marker sticks',
  errors.length === 0 && await page.evaluate(() => { const on = [...document.querySelectorAll('#packs .pack')].filter((b) => b.classList.contains('on')); return on.length === 1 && on[0].querySelector('.pname')?.textContent === 'Everything'; }), JSON.stringify(errors));

const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
  page.evaluate(() => { document.querySelector('.sub.tabs button[data-tab="export"]')?.click(); return document.querySelector('#btn-download')?.click(); }),
]);
if (download) {
  const parsed = JSON.parse(readFileSync(await download.path(), 'utf8'));
  t('P4 the live export carries imageURL on EVERY filter (the Nuvio law, production bytes)',
    parsed.filters.length > 200 && parsed.filters.every((f) => 'imageURL' in f), `filters=${parsed.filters.length}`);
} else t('P4 the live export carries imageURL on EVERY filter', false, 'no download');

let body = null; gistReq = null;
await page.fill('#gist-token', 'f'.repeat(44));
await page.evaluate(() => document.querySelector('#btn-url')?.click());
await sleep(2500);
try { body = JSON.parse(gistReq.body); } catch { /* below */ }
t('P5 the live publish intercept: PhoeniX file + atomic legacy delete + full pack',
  !!body && !!body.files['PhoeniX-badges.json'] && body.files['chip-badges.json'] === null && JSON.parse(body.files['PhoeniX-badges.json'].content).filters.every((f) => 'imageURL' in f));
t('P6 the button reads "Update Gist" after a publish', await page.evaluate(() => document.querySelector('#btn-url')?.textContent) === 'Update Gist');

const eye = await page.evaluate(() => { const e = document.querySelector('#gist-eye'), k = document.querySelector('#gist-token'); e.click(); const s = k.type; e.click(); return { shown: s, back: k.type, exists: !!e }; });
t('P7 the token eye works on the live deploy', eye.exists && eye.shown === 'text' && eye.back === 'password');

await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
await sleep(600);
t('P8 Apply-to-every-category lives in the Badges tab above the categories (live DOM)',
  await page.evaluate(() => { const b = document.getElementById('badges'); const g = b.querySelector('#global'); const c = b.querySelector('#catalog'); return !!g && g.querySelectorAll('input[type="color"]').length >= 2 && (g.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) > 0; }));

await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
await sleep(500);
t('P9 Reset everything owns its own visible box (live)',
  await page.evaluate(() => { const b = document.querySelector('#btn-reset'); return !!b && !!b.closest('.reset-box') && b.offsetParent !== null && b.textContent.trim() === 'Reset everything'; }));

await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
await sleep(2000);
t('P10 the regex preset marker works on the live deploy',
  await page.evaluate(() => { const find = (n) => [...document.querySelectorAll('#rx-presets .pack')].find((c) => c.querySelector('.pname')?.textContent === n); find('No junk only')?.click(); const on = [...document.querySelectorAll('#rx-presets .pack')].filter((c) => c.classList.contains('on')); return on.length === 1 && on[0].querySelector('.pname')?.textContent === 'No junk only'; }));

t('P11 ZERO console/page errors across the whole live flow', errors.length === 0, JSON.stringify(errors));
await browser.close();
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
