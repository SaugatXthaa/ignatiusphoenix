// Task 557 — production verification against the LIVE deploy (read-only: a standalone
// /chip/ visit; no login, no writes, nothing pushed). Confirms the user-facing laws on
// the real host at phone-class CPU: the bounded preview, the fast Export open, the fast
// collapse/expand, zero console errors.
// Run: node scripts/task557_prod_verify.mjs
import { chromium } from 'playwright';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
setTimeout(() => { console.log('WATCHDOG 240s'); process.exit(1); }, 240000).unref();
let pass = 0, fail = 0;
const t = (name, ok, got) => { if (ok) { pass++; console.log('ok    ' + name); } else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(BASE + '/chip/?v=45', { waitUntil: 'load' });
await sleep(2500);
const boot = await page.evaluate(() => ({
  dataV: document.documentElement.dataset.v,
  rows: document.querySelectorAll('#catalog .brow').length,
  count: (document.querySelector('#count') || {}).textContent || '',
  outLen: document.querySelector('#out').value.length,
  outHead: document.querySelector('#out').value.slice(0, 40),
}));
t('P1 the production chip rides v=45 and boots', boot.dataV === '45' && boot.rows > 0, JSON.stringify(boot).slice(0, 120));
t('P2 the export textarea is bounded under the cap law (default catalog export ≈ 23KB renders in full)',
  boot.outLen <= 52000, boot.outLen);

const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// open a category first (the default state has the first group open)
await page.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')][2]; if (b && b.getAttribute('aria-expanded') === 'false') b.click(); });
await settle();
let t0 = Date.now();
await page.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')][2]; b?.click(); });
await settle();
const col = Date.now() - t0;
t0 = Date.now();
await page.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')][2]; b?.click(); });
await settle();
const exp = Date.now() - t0;
t('P3 collapse/expand fast on production at 4× CPU (< 120ms per tap)', col < 120 && exp < 120, `collapse=${col} expand=${exp}`);

await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
await settle();
t0 = Date.now();
await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
await settle();
const expOpen = Date.now() - t0;
t('P4 START→EXPORT opens fast on production at 4× CPU (< 300ms; pre-fix ~500ms+)', expOpen < 300, expOpen + 'ms');
const expState = await page.evaluate(() => ({ visible: !document.getElementById('export').hidden, outLen: document.querySelector('#out').value.length, note: /truncated preview/.test(document.querySelector('#out').value) }));
/* the law: the note appears ONLY over the 50K cap — the default catalog's export is
   ~23KB so the FULL text renders byte-identically with no note (correct). */
t('P5 the export section shows the text per the cap law (note only over 50K)', expState.visible && expState.outLen <= 52000 && expState.note === (expState.outLen > 50000), JSON.stringify(expState));
t('P6 zero console/page errors on the production run', errors.length === 0, errors.slice(0, 3));

console.log(`\ntask557 production verify: ${pass} pass, ${fail} fail`);
await browser.close();
process.exit(fail ? 1 : 0);
