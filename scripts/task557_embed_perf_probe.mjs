// Task 557 — MEASURE FIRST, round 3: the REAL user environment. The chip runs EMBEDDED
// in the dashboard (same-origin iframe = same main thread), and Task 555's parent handler
// bumps badgePackTick on EVERY staged write (every chip gesture flushes 250ms later).
// This probe measures the real experience:
//   §1 dashboard login → Stream Badge tab → chip embed
//   §2 collapse/expand a category INSIDE the embed — chip-side wall + parent longtasks
//   §3 chip tab → EXPORT inside the embed — chip-side wall + parent longtasks
//   §4 a plain toggle (checkbox) for comparison
// Parent longtasks in the 250ms flush window = the badgePackTick re-render cost.
// Run: node scripts/task557_embed_perf_probe.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const PORT = 7792;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task557-pw-123';
setTimeout(() => { console.log('WATCHDOG 420s — aborting'); process.exit(1); }, 420000).unref();

mkdirSync('/tmp/task557', { recursive: true });
for (const f of ['embed.db', 'embed.db-wal', 'embed.db-shm']) { try { rmSync('/tmp/task557/' + f, { force: true }); } catch { /* absent */ } }
const srv = spawn('node', ['src/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task557/embed.db', SECRET_KEY: 'task557-probe-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let up = false, bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await new Promise((r) => setTimeout(r, 500)); } }
if (!up) { console.log('SERVER BOOT FAILED\n' + bootLog.slice(-2000)); process.exit(1); }
console.log('server up on ' + PORT);

/* a real-size account pack (owner state: ~267 badges, most on) */
const mk = (arr, gid, pref) => arr.map((n, i) => ({ id: `${pref}-${i}`, name: n, groupId: gid, isEnabled: true, pattern: '\\b' + n.replace(/[.+]/g, '\\$&') + '\\b' }));
const filters = [
  ...mk(['Remux', 'Blu-Ray', 'Web-DL', 'WEBRip', 'HDRip', 'HCHDRip', 'DVDRip', 'HDTV', 'SCR', 'TC'], 'gq', 'q'),
  ...mk(['HEVC', 'AVC', 'AV1', 'XviD', 'VP9'], 'pge', 'e'),
  ...mk(['2.0', '5.1', '7.1', 'Atmos'], 'pgc', 'c'),
  ...mk(['PROPER', 'REPACK', 'HYBRID', 'SEADEX', 'DIR CUT', 'EXTENDED', 'COMPLETE', 'UPSCALED'], 'pgst', 'st'),
  ...mk(['Netflix', 'Prime Video', 'Apple TV', 'Disney+', 'Hulu', 'Max', 'Peacock', 'Paramount+'], 'pgs', 'sv'),
  ...mk(['Japanese', 'English', 'German', 'French', 'Spanish', 'Hindi', 'Tamil', 'Korean'], 'pgl', 'lg'),
];
for (let i = 0; i < 140; i++) filters.push({ id: `x-${i}`, name: `Custom ${i}`, groupId: 'pgst', isEnabled: i % 10 !== 0, pattern: `\\bCUSTOM${i}\\b` });
const pack = JSON.stringify({
  v: 1, mode: 'text', theme: 'ash', preset: 'ash', base: '', sel: null, q: '', tab: 'start', deletedIds: [], embed: true,
  urlMode: 'gist', nround: true, corners: 'round', fillStyle: 'default', colorBy: 'group', tone: 'color', mono: '#8fb4ff', accent: '#8fb4ff',
  titles: 'Atmos 7.1 DTS-HD MA WEB-DL 4K',
  groups: [
    { id: 'pge', name: 'Encoder', open: true }, { id: 'pgc', name: 'Channels', open: true },
    { id: 'pgst', name: 'Special Tags', open: true }, { id: 'pgs', name: 'Streaming', open: true }, { id: 'pgl', name: 'Language', open: true },
  ],
  badges: filters.map((f) => ({ id: f.id, g: f.groupId, n: f.name, p: f.pattern, base: false, on: f.isEnabled !== false })),
});

const api = async (path, method, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json().catch(() => ({}));
};
const acct = await api('/api/config/save', 'POST', { config: { sync_id: 'task557a', source_aether: 'on', max_timeout: 20, badge_pack: pack }, password: PW });
if (!acct.userUUID) { console.log('ACCOUNT CREATE FAILED: ' + JSON.stringify(acct).slice(0, 300)); process.exit(1); }
console.log('account ready ' + acct.userUUID.slice(0, 8) + '…');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); // iPhone-ish
const page = await ctx.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* longtask observer on the PARENT (the dashboard) */
await page.addInitScript(() => {
  window.__longtasks = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longtasks.push({ d: Math.round(e.duration), at: Math.round(e.startTime) }); }).observe({ entryTypes: ['longtask'] }); } catch { /* none */ }
});

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn'); await page.waitForSelector('.top-actions button', { timeout: 30000 }); }
await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
await page.fill('#login-uuid-input', acct.userUUID);
await page.fill('#login-pw-input', PW);
await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
await sleep(4500);
console.log('logged in');

/* Stream Badge tab + chip embed boot */
await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
await sleep(4500);
const chip = page.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
if (!chip) { console.log('CHIP EMBED NOT FOUND'); process.exit(1); }
console.log('chip embed present: ' + chip.url());

/* chip: open its Badges tab + open the big categories (the owner's screenshot state) */
await chip.evaluate(() => {
  document.querySelector('.sub.tabs button[data-tab="badges"]')?.click();
  [...document.querySelectorAll('.grp-toggle')].forEach((b, i) => { if (i < 4) { if (b.getAttribute('aria-expanded') === 'false') b.click(); } });
});
await sleep(800);
const st = await chip.evaluate(() => ({ rows: document.querySelectorAll('#catalog .brow').length, openGroups: document.querySelectorAll('.grp-body').length }));
console.log('chip state:', JSON.stringify(st));

/* ── measurement helpers ── */
const parentTasksIn = async (ms) => {
  await page.evaluate(() => { window.__longtasks.length = 0; });
  const t0 = Date.now();
  await sleep(ms);
  const tasks = await page.evaluate(() => window.__longtasks.map((t) => t.d));
  return { wall: Date.now() - t0, tasks };
};
const chipSettle = () => chip.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function gesture(label, doIt, ms) {
  const t0 = Date.now();
  await page.evaluate(() => { window.__longtasks.length = 0; });
  await doIt();
  await chipSettle();          // chip render + paint settled
  const chipWall = Date.now() - t0;
  const rest = await parentTasksIn(ms);   // the flush window (250ms debounce) rides here
  const total = Date.now() - t0;
  console.log(`${label}: chipVisible=${chipWall}ms total=${total}ms parentLongtasks=${JSON.stringify(rest.tasks)}`);
  return { chipWall, total, tasks: rest.tasks };
}

/* ════ §2 collapse/expand inside the embed ════ */
await gesture('§2a EXPAND cat#6   ', () => chip.evaluate(() => document.querySelectorAll('.grp-toggle')[5]?.click()), 600);
await gesture('§2b COLLAPSE cat#6', () => chip.evaluate(() => document.querySelectorAll('.grp-toggle')[5]?.click()), 600);
await gesture('§2c EXPAND cat#7   ', () => chip.evaluate(() => document.querySelectorAll('.grp-toggle')[6]?.click()), 600);
await gesture('§2d COLLAPSE cat#7', () => chip.evaluate(() => document.querySelectorAll('.grp-toggle')[6]?.click()), 600);

/* ════ §3 chip tab → EXPORT inside the embed ════ */
await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
await chipSettle();
await gesture('§3a START→EXPORT  ', () => chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()), 600);
await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
await chipSettle();
await gesture('§3b BADGES→EXPORT', () => chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()), 600);

/* ════ §4 plain checkbox toggle (comparison) ════ */
await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
await chipSettle();
await sleep(200);
await gesture('§4a toggle badge   ', () => chip.locator('#catalog input[type="checkbox"]').first().click(), 600);

/* ════ §5 rapid gestures (the real usage: collapse → expand → export) ════ */
const t0 = Date.now();
await page.evaluate(() => { window.__longtasks.length = 0; });
await chip.evaluate(() => document.querySelectorAll('.grp-toggle')[5]?.click());
await sleep(300);
await chip.evaluate(() => document.querySelectorAll('.grp-toggle')[5]?.click());
await sleep(300);
await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
await chipSettle();
const rapidChip = Date.now() - t0;
const rapidTasks = await parentTasksIn(600);
console.log(`§5 rapid (collapse→expand→EXPORT): chipWork=${rapidChip}ms parentLongtasks=${JSON.stringify(rapidTasks.tasks)}`);

await browser.close();
srv.kill('SIGKILL');
process.exit(0);
