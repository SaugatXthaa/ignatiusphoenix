// Task 193: CASE C deep capture — hook every error channel
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';

const oldConfig = {
  selectedSources: { solo: true, castle: true },
  selectedQualities: { res_1080: true, res_720: true },
  subtitlesDisabled: false,
  disableDirect: false,
  qualityLimits: {},
  groupBy: 'none',
  sortBy: 'quality',
  providerOrder: ['solo', 'castle'],
  maxTimeout: 15,
  minSizeGb: '',
  maxSizeGb: '',
};

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext();
const page = await ctx.newPage();

const logs = [];
page.on('console', (m) => logs.push(`[console.${m.type()}] ${m.text().slice(0, 400)}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.addInitScript(() => {
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[UNHANDLED-REJECTION]', e.reason && (e.reason.stack || e.reason.message || String(e.reason)));
  });
  window.addEventListener('error', (e) => {
    console.error('[WINDOW-ONERROR]', e.message, '@', e.filename, e.lineno, e.colno);
  });
  const oldConfig = {
    selectedSources: { solo: true, castle: true },
    selectedQualities: { res_1080: true, res_720: true },
    subtitlesDisabled: false, disableDirect: false, qualityLimits: {},
    groupBy: 'none', sortBy: 'quality', providerOrder: ['solo', 'castle'],
    maxTimeout: 15, minSizeGb: '', maxSizeGb: '',
  };
  localStorage.setItem('phoenix-config', JSON.stringify(oldConfig));
  localStorage.setItem('phoenix-versions', JSON.stringify([{ id: 'v1', name: 'Profile 1', config: oldConfig, at: 1700000000000 }]));
  localStorage.setItem('phoenix-active-version', 'v1');
});

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(8000);
const st = await page.evaluate(() => ({ rootLen: (document.getElementById('root')?.innerHTML || '').length }));
console.log('rootLen:', st.rootLen);
console.log('=== LOGS ===');
for (const l of logs) console.log(l);
await browser.close();
