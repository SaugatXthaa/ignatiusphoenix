// Task 557 — MEASURE FIRST, round 2. The chip app is an IIFE (no internals reachable),
// so this probe times the REAL user gestures and attributes the time via CDP metrics
// (Script/Layout/RecalcStyle deltas) + a longtask observer:
//   §1 collapse/expand a category — click → double-rAF settled (render + style + layout)
//   §1f the debounced flush window (save() fires 250ms after every gesture)
//   §2 tab → EXPORT — click → double-rAF settled
//   §3 export-JSON size + state size (what renderExport/flush re-stringify every time)
// Run: node scripts/task557_export_perf_probe.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 7791;
const BASE = `http://127.0.0.1:${PORT}`;
setTimeout(() => { console.log('WATCHDOG 300s — aborting'); process.exit(1); }, 300000).unref();

mkdirSync('/tmp/task557', { recursive: true });
const srv = spawn('node', ['src/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task557/probe.db', SECRET_KEY: 'task557-probe-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await new Promise((r) => setTimeout(r, 500)); } }
if (!up) { console.log('SERVER BOOT FAILED\n' + srvLog.slice(-2000)); process.exit(1); }
console.log('server up on ' + PORT);

/* a real-size pack: ~205 extra text filters on top of the 112 built-ins (owner: "241 of 267 on") */
const names = (arr) => arr;
const q = names(['Remux', 'Blu-Ray', 'Web-DL', 'WEBRip', 'HDRip', 'HCHDRip', 'DVDRip', 'HDTV', 'SCR', 'TC']);
const enc = names(['HEVC', 'AVC', 'AV1', 'XviD', 'VP9']);
const ch = names(['2.0', '5.1', '7.1', 'Atmos']);
const stg = names(['PROPER', 'REPACK', 'HYBRID', 'SEADEX', 'DIR CUT', 'EXTENDED', 'COMPLETE', 'UPSCALED']);
const sv = names(['Netflix', 'Prime Video', 'Apple TV', 'Disney+', 'Hulu', 'Max', 'Peacock', 'Paramount+']);
const lg = names(['Japanese', 'English', 'German', 'French', 'Spanish', 'Hindi', 'Tamil', 'Korean']);
const mk = (arr, gid, pref) => arr.map((n, i) => ({ id: `${pref}-${i}`, name: n, groupId: gid, isEnabled: true, pattern: '\\b' + n.replace(/[.+]/g, '\\$&') + '\\b' }));
const filters = [
  ...mk(q, 'gq', 'q'), ...mk(enc, 'pge', 'e'), ...mk(ch, 'pgc', 'c'),
  ...mk(stg, 'pgst', 'st'), ...mk(sv, 'pgs', 'sv'), ...mk(lg, 'pgl', 'lg'),
];
for (let i = 0; i < 150; i++) filters.push({ id: `x-${i}`, name: `Custom ${i}`, groupId: 'pgst', isEnabled: i % 10 !== 0, pattern: `\\bCUSTOM${i}\\b` });
const PACK = { groups: [{ id: 'pge', name: 'Encoder' }, { id: 'pgc', name: 'Channels' }, { id: 'pgst', name: 'Special Tags' }, { id: 'pgs', name: 'Streaming' }, { id: 'pgl', name: 'Language' }], filters };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const cdp = await ctx.newCDPSession(ctx.pages()[0] || await ctx.newPage());
await cdp.send('Performance.enable');
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
/* longtask observer inside the page */
await page.addInitScript(() => {
  window.__longtasks = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longtasks.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch { /* no longtask */ }
});

await page.goto(BASE + '/chip/', { waitUntil: 'load' });
await page.waitForTimeout(400);

/* import through the REAL UI */
await page.click('#btn-import-toggle');
await page.setInputFiles('#import-file', { name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)) });
await page.waitForTimeout(1200);
const boot = await page.evaluate(() => ({
  count: document.querySelector('#count').textContent,
  groups: document.querySelectorAll('.grp').length,
  openGroups: document.querySelectorAll('.grp-body').length,
  toast: (document.querySelector('#msg') || {}).textContent || '',
  stateKB: Math.round((localStorage.getItem('chip:v1') || '').length / 1024),
  outKB: Math.round(document.querySelector('#out').value.length / 1024),
}));
console.log('boot state:', JSON.stringify(boot));

const metrics = async () => (await cdp.send('Performance.getMetrics')).metrics
  .filter((m) => ['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'TaskDuration'].includes(m.name))
  .reduce((a, m) => (a[m.name] = Math.round(m.value * 1000) / 1000, a), {});

/* open three categories so the collapse/expand test mirrors the owner's screenshots
   (STREAMING expanded etc.) and so a rebuild touches many rows */
for (const i of [0, 1, 2]) { await page.evaluate((idx) => document.querySelectorAll('.grp-toggle')[idx].click(), i); await page.waitForTimeout(300); }
const openState = await page.evaluate(() => ({ openGroups: document.querySelectorAll('.grp-body').length, rows: document.querySelectorAll('.brow').length }));
console.log('open for §1:', JSON.stringify(openState));

async function settle() { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); }
async function timedGesture(label, fn) {
  const m0 = await metrics();
  await page.evaluate(() => { window.__longtasks.length = 0; });
  const t0 = Date.now();
  await fn();
  await settle();
  const wall = Date.now() - t0;
  const m1 = await metrics();
  const lt = await page.evaluate(() => [...window.__longtasks]);
  const d = Object.fromEntries(Object.entries(m1).map(([k, v]) => [k, Math.round((v - (m0[k] || 0)) * 1000) / 1000]));
  console.log(`${label}: wall=${wall}ms delta=${JSON.stringify(d)} longtasks=${JSON.stringify(lt)}`);
  return wall;
}

/* ════ §1 collapse/expand ════ */
await timedGesture('§1a EXPAND cat#4 ', () => page.evaluate(() => document.querySelectorAll('.grp-toggle')[3].click()));
await timedGesture('§1b COLLAPSE cat#4', () => page.evaluate(() => document.querySelectorAll('.grp-toggle')[3].click()));
await timedGesture('§1c EXPAND cat#5 ', () => page.evaluate(() => document.querySelectorAll('.grp-toggle')[4].click()));
await timedGesture('§1d COLLAPSE cat#5', () => page.evaluate(() => document.querySelectorAll('.grp-toggle')[4].click()));
/* the debounced flush window: gesture already settled, the 250ms save() lands here */
const f0 = await metrics();
await page.evaluate(() => { window.__longtasks.length = 0; });
await page.evaluate(() => document.querySelectorAll('.grp-toggle')[3].click());
await page.waitForTimeout(400);
const f1 = await metrics();
const flt = await page.evaluate(() => [...window.__longtasks]);
console.log('§1e flush window (incl gesture): delta=', JSON.stringify(Object.fromEntries(Object.entries(f1).map(([k, v]) => [k, Math.round((v - (f0[k] || 0)) * 1000) / 1000]))), 'longtasks=', JSON.stringify(flt));

/* ════ §2 tab → EXPORT ════ */
await page.click('.sub.tabs button[data-tab="start"]');
await settle();
await timedGesture('§2a START→EXPORT ', () => page.click('.sub.tabs button[data-tab="export"]'));
await page.click('.sub.tabs button[data-tab="badges"]');
await settle();
await timedGesture('§2b BADGES→EXPORT', () => page.click('.sub.tabs button[data-tab="badges"]') || page.click('.sub.tabs button[data-tab="export"]'));

/* ════ §3 sizes ════ */
const sizes = await page.evaluate(() => {
  const raw = localStorage.getItem('chip:v1') || '';
  const t0 = performance.now(); const s = JSON.parse(raw); const body = JSON.stringify(s); const t1 = performance.now();
  return { stateKB: Math.round(body.length / 1024), stateMs: Math.round((t1 - t0) * 10) / 10, badges: (s.badges || []).length, outKB: Math.round(document.querySelector('#out').value.length / 1024) };
});
console.log('§3 sizes:', JSON.stringify(sizes));
console.log('page errors:', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();
srv.kill('SIGKILL');
process.exit(0);
