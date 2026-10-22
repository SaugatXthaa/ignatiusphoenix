// Task 193: state-matrix repro — seed each plausible persisted-state shape from
// the user's (long-lived) browser, load /configure, capture crash vs render.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';

// A realistic old-shape config as v1.4.31 would have saved it (pre-account era)
const oldConfig = {
  selectedSources: { solo: true, castle: true, cineby: false, torrentio: false },
  selectedQualities: { res_2160: true, res_1080: true, res_720: true, res_576: true, res_480: true, res_360: false },
  subtitlesDisabled: false,
  disableDirect: false,
  qualityLimits: { solo: { min: 0, max: 20 }, castle: { min: 0, max: 15 } },
  groupBy: 'none',
  sortBy: 'quality',
  providerOrder: ['solo', 'castle', 'cineby', 'torrentio', 'removedsourceid'],
  maxTimeout: 15,
  minSizeGb: '',
  maxSizeGb: '',
  formatter_name: 'My Format',
  formatter_description: 'Custom desc',
};

const states = {
  A_old_config: { 'phoenix-config': JSON.stringify(oldConfig) },
  B_old_templates: {
    'phoenix-config': JSON.stringify(oldConfig),
    'phoenix-formatter-templates': JSON.stringify([{ id: 'tpl1', name: 'T1', description: 'D1' }]),
    'phoenix-editing-template': 'tpl1',
  },
  C_old_versions: {
    'phoenix-config': JSON.stringify(oldConfig),
    'phoenix-versions': JSON.stringify([{ id: 'v1', name: 'Profile 1', config: oldConfig, at: 1700000000000 }]),
    'phoenix-active-version': 'v1',
  },
  D_account_syncid: {
    'phoenix-config': JSON.stringify(oldConfig),
    'phoenix-sync-id': 'u' + 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6',
  },
  E_corrupt_shapes: {
    'phoenix-config': JSON.stringify({ ...oldConfig, selectedSources: [], providerOrder: 'notanarray', qualityLimits: 42 }),
  },
  F_null_selectedSources: {
    'phoenix-config': JSON.stringify({ ...oldConfig, selectedSources: null }),
  },
  G_json_garbage: { 'phoenix-config': '{not json' },
  H_all_old_plus_draft: {
    'phoenix-config': JSON.stringify(oldConfig),
    'phoenix-formatter-draft': JSON.stringify({ name: 'draft', description: 'draft desc' }),
    'phoenix-theme': 'light',
    'phoenix-sidebar': 'collapsed',
    'phoenix-formatter-preview': JSON.stringify({ some: 'old' }),
  },
};

const browser = await chromium.launch({ args: ['--no-sandbox'] });

for (const [name, seed] of Object.entries(states)) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message + ' | ' + (e.stack || '').split('\n')[1]));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text().slice(0, 200)); });
  // seed BEFORE any page script runs
  await page.addInitScript((seedObj) => {
    for (const [k, v] of Object.entries(seedObj)) localStorage.setItem(k, v);
  }, seed);
  try {
    await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6000);
  } catch (e) {
    errs.push('[goto] ' + e.message);
  }
  const st = await page.evaluate(() => ({
    rootLen: (document.getElementById('root')?.innerHTML || '').length,
    text: (document.body.innerText || '').replace(/\n+/g, ' | ').slice(0, 160),
  })).catch((e) => ({ evalErr: e.message }));
  const verdict = st.rootLen > 5000 ? 'OK-RENDER' : (st.rootLen > 0 ? 'PARTIAL' : 'BLACK');
  console.log(`\n=== ${name}: ${verdict} (rootLen=${st.rootLen}) ===`);
  console.log('text:', st.text || st.evalErr);
  if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 6).join('\n'));
  await ctx.close();
}

await browser.close();
