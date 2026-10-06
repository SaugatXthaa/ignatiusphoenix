// Task 193: UI e2e on the crashed path — seeded activated-version state,
// create an account through the real card, verify auth + install URL switch.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://127.0.0.1:7333';

const oldConfig = {
  selectedSources: { solo: true, castle: true },
  selectedQualities: { res_1080: true, res_720: true },
  subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
  groupBy: 'none', sortBy: 'quality', providerOrder: ['solo', 'castle'],
  maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
};

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });

await page.addInitScript(() => {
  localStorage.setItem('phoenix-config', JSON.stringify({
    selectedSources: { solo: true, castle: true },
    selectedQualities: { res_1080: true, res_720: true },
    subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
    groupBy: 'none', sortBy: 'quality', providerOrder: ['solo', 'castle'],
    maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
  }));
  localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'v1', name: 'Profile 1', config: JSON.parse(localStorage.getItem('phoenix-config')), at: 1700000000000 }]));
  localStorage.setItem('phoenix-active-version', 'v1');
});

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('text=INSTALL PHOENIX', { timeout: 30000 });
console.log('STEP1 page rendered past gate with activated version seeded');

// the activated version must show its dirty-state UI (Save this change etc.)
const versionUI = await page.evaluate(() => (document.body.innerText.match(/Activated|Save this change|Profile 1/g) || []).join(','));
console.log('STEP2 version UI markers:', versionUI || '(none)');

// the account card lives on the Overview tab (default) — fill it directly
await page.waitForSelector('input[aria-label="Account password"]', { timeout: 15000 });
await page.fill('input[aria-label="Account password"]', 'task193pass' + Math.random().toString(36).slice(2, 6));
await page.click('button:has-text("Create account")');
// Task 193: poll for the authed state instead of a fixed wait — prod latency
// (free tier + bcrypt cost) made a fixed 5s sleep flaky.
let authed = false;
for (let i = 0; i < 15 && !authed; i++) {
  await page.waitForTimeout(2000);
  authed = await page.evaluate(() => document.body.innerText.includes('Signed in'));
}
await page.waitForTimeout(1000);

const after = await page.evaluate(() => ({
  text: document.body.innerText,
  syncId: localStorage.getItem('phoenix-sync-id'),
}));
const authConfirmed = after.text.includes('Signed in');
const uuidInUrl = (after.text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) || [])[0];
console.log('STEP3 authed:', authConfirmed, '| uuid:', uuidInUrl || '(none)');
console.log('STEP4 syncId in LS:', after.syncId);

// install URL should now be the account URL
const installUrl = after.text.match(/https?:\/\/\S*\/stremio\/[0-9a-f-]{36}\/manifest\.json/i)?.[0];
console.log('STEP5 account install URL shown:', installUrl || '(none)');

// reload with the account sid seeded (simulates another visit while signed-in sid persists)
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
const reloaded = await page.evaluate(() => (document.getElementById('root')?.innerHTML || '').length);
console.log('STEP6 reload after account create renders, rootLen:', reloaded);

console.log('ERRORS(', errs.length, '):', errs.slice(0, 5).join(' || ') || 'none');
const pass = errs.length === 0 && authConfirmed && !!installUrl && reloaded > 5000;
console.log(pass ? 'UI-E2E PASS' : 'UI-E2E FAIL');
await browser.close();
process.exit(pass ? 0 : 1);
