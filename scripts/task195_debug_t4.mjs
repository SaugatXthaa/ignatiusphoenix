// Task 195 debug: what renders behind the dialog on a seeded deep-link load?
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

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.addInitScript((cfg) => {
  localStorage.setItem('phoenix-config', JSON.stringify(cfg));
  localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'v1', name: 'Profile 1', config: JSON.parse(localStorage.getItem('phoenix-config')), at: 1700000000000 }]));
  localStorage.setItem('phoenix-active-version', 'v1');
}, JSON.parse(JSON.stringify(seededConfig)));
await page.goto(BASE + '/stremio/' + UUID + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#login-modal-title', { timeout: 30000 });
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(2000);
  const text = await page.evaluate(() => document.body.innerText.slice(0, 1200));
  console.log(`--- t+${(i + 1) * 2}s ---\n${text}\n`);
}
await browser.close();
