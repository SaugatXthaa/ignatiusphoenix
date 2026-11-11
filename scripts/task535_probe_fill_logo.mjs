// Task 535 probe — REPRODUCE the owner's reports before any fix:
//   ① "FILL in a category in badges sections is not working" — category
//      Fill/Border/Text pickers vs per-badge overrides (resolve(): b.fill ?? g.fill).
//   ② the editor's Background/Border/Text rows (must keep working).
//   ③ the "no/off logo" gap — image mode renders artwork PNGs with no per-badge off.
// Boots a scratch server (:7755), drives the REAL /chip/ page. NOT a floor — a probe.
import { chromium } from 'playwright';
import { spawn } from 'child_process';

const PORT = 7755;
const BASE = `http://127.0.0.1:${PORT}`;
setTimeout(() => { console.log('WATCHDOG 120s'); process.exit(1); }, 120000).unref();

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let boot = '';
server.stdout.on('data', (d) => { boot += d; });
server.stderr.on('data', (d) => { boot += d; });
const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/manifest.json'); if (r.ok) return true; } catch (e) { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
if (!(await waitUp())) { console.log('SERVER DID NOT BOOT\n' + boot.slice(-800)); process.exit(1); }
console.log('server up on', PORT);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('.tabs button[data-tab="badges"]', { timeout: 30000 });
await page.click('.tabs button[data-tab="badges"]');
await page.waitForSelector('.grp', { timeout: 30000 });

// the catalog badge preview: .brow[data-id] .pv > span.badge (inline background) or img.badge-img
const badgeBg = (id) => page.evaluate((bid) => {
  const pv = document.querySelector(`.brow[data-id="${bid}"] .pv`);
  if (!pv) return 'NO ROW';
  const span = pv.querySelector('span.badge');
  return span ? span.style.background : (pv.querySelector('img') ? 'IMG' : 'none');
}, id);
const setCatColor = async (gid, label, value) => page.evaluate(({ gid, label, value }) => {
  const sec = document.querySelector(`.grp[data-gid="${gid}"]`);
  const ctl = [...sec.querySelectorAll('.grp-style .col')].find((c) => c.querySelector('span')?.textContent === label);
  const inp = ctl.querySelector('input[type=color]');
  inp.value = value;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
}, { gid, label, value });
const saved = () => page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('chip:v1') || '{}');
  const pick = (id) => { const b = (s.badges || []).find((x) => x.id === id) || {}; const o = {}; for (const k of ['fill', 'border', 'text', 'style', 'img']) if (b[k] !== undefined) o[k] = b[k]; return o; };
  return { gr: (s.groups || []).find((x) => x.id === 'gr') || {}, r4k: pick('r-4k'), r8k: pick('r-8k') };
});

// ── ① A: fresh state — does a category Fill pick repaint the category badges?
const openGr = await page.evaluate(() => document.querySelector('.grp[data-gid="gr"] .grp-toggle')?.getAttribute('aria-expanded'));
if (openGr === 'false') await page.click('.grp[data-gid="gr"] .grp-toggle'); // fresh(): group 0 starts OPEN
await page.waitForSelector('.grp[data-gid="gr"] .grp-style', { timeout: 10000 });
const before8k = await badgeBg('r-8k');
await setCatColor('gr', 'Fill', '#123456');
await page.waitForTimeout(500);
const after8k = await badgeBg('r-8k');
console.log(`A fresh: 8K bg before=${before8k} after=${after8k} → ${before8k !== after8k && after8k !== 'none' ? 'CHANGED (picker works on clean badges)' : 'UNCHANGED'}`);

// ── ① B: give 4K a per-badge fill through the EDITOR, then retry the category pick
await page.click('.brow[data-id="r-4k"] .sq[title="Edit"]');
await page.waitForSelector('.xed', { timeout: 10000 });
await page.evaluate(() => {
  const inp = document.querySelector('.xed [data-xed-color="fill"] input[type=color]');
  inp.value = '#aa00aa';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(500); // let the rAF + save debounce land
const savedMid = await saved();
await page.click('.xed-done');
await page.waitForTimeout(300);
const bg4kAfterEdit = await badgeBg('r-4k');
await setCatColor('gr', 'Fill', '#00aa00');
await page.waitForTimeout(500);
const bg4kAfterCat = await badgeBg('r-4k');
const bg8kAfterCat = await badgeBg('r-8k');
console.log(`B masked: savedMid.r4k=${JSON.stringify(savedMid.r4k)}; 4K bg after editor fill=${bg4kAfterEdit}; after category pick=${bg4kAfterCat} → ${bg4kAfterCat === bg4kAfterEdit ? 'MASKED (owner bug reproduced: per-badge override beats category)' : 'changed'}`);
console.log(`B control: 8K bg after category pick=${bg8kAfterCat} → ${bg8kAfterCat.includes('0, 170, 0') ? 'follows category' : 'did NOT follow'}`);
console.log('B state dump:', JSON.stringify(await saved()));

// ── ② editor color rows write per-badge values (Background/Border/Text)
await page.click('.brow[data-id="r-4k"] .sq[title="Edit"]');
await page.waitForSelector('.xed', { timeout: 10000 });
await page.evaluate(() => {
  for (const [k, v] of [['fill', '#010101'], ['border', '#020202'], ['text', '#030303']]) {
    const inp = document.querySelector(`.xed [data-xed-color="${k}"] input[type=color]`);
    inp.value = v; inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
});
await page.waitForTimeout(500);
await page.click('.xed-done');
await page.waitForTimeout(300);
const dump2 = await saved();
console.log(`② editor rows wrote r4k=${JSON.stringify(dump2.r4k)} → ${dump2.r4k.fill === '#010101' && dump2.r4k.border === '#020202' && dump2.r4k.text === '#030303' ? 'WORK (per-badge editor rows fine)' : 'BROKEN'}`);

// ── ③ image mode: can a base badge's logo be turned off?
await page.click('.tabs button[data-tab="style"]');
await page.waitForSelector('#mode', { state: 'visible', timeout: 10000 });
await page.click('#mode button[data-mode="image"]');
await page.click('.tabs button[data-tab="badges"]');
await page.waitForTimeout(800);
const imgMode = await page.evaluate(() => {
  const pv = document.querySelector('.brow[data-id="r-8k"] .pv');
  return { hasImg: !!pv.querySelector('img.badge-img'), src: (pv.querySelector('img.badge-img')?.getAttribute('src') || '').slice(0, 80) };
});
console.log(`③ image mode: 8K renders ${imgMode.hasImg ? 'ARTWORK IMG (' + imgMode.src + ')' : 'text'}`);
await page.click('.brow[data-id="r-8k"] .sq[title="Edit"]');
await page.waitForSelector('.xed', { timeout: 10000 });
const rowLabels = await page.evaluate(() => [...document.querySelectorAll('.xed-right .xed-lbl, .xed-right .xed-chk')].map((n) => n.textContent.trim()));
const previewHasImg = await page.evaluate(() => !!document.querySelector('.xed-preview img.badge-img'));
console.log(`③ editor rows: ${JSON.stringify(rowLabels)}; preview=${previewHasImg ? 'logo IMG (no per-badge off switch exists)' : 'text'}`);
await page.click('.xed-done');

console.log('console errors:', errs.length ? errs.join(' | ') : 'none');
await browser.close();
server.kill();
process.exit(0);
