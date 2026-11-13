// Task 557 — round 5: the REAL weight + REAL phone-class CPU. The owner's imported pack
// carries ~3.5KB/filter (data-URI artwork; 783KB for 221 filters) and their device is a
// phone. Playwright + CDP CPU throttling (4×) approximates the mobile main thread.
// Measures: collapse/expand, tab→EXPORT, toggle, and the flush window — with the heavy
// pack booted through the same path the chip really uses (parent committed / bridge).
// Run: node scripts/task557_embed_heavy_probe.mjs [throttle]   (default 4)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import zlib from 'node:zlib';

const THROTTLE = Number(process.argv[2] || 4);
const PORT = 7794;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task557-pw-123';
setTimeout(() => { console.log('WATCHDOG 420s — aborting'); process.exit(1); }, 420000).unref();

mkdirSync('/tmp/task557', { recursive: true });
const srv = spawn('node', ['src/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task557/heavy.db', SECRET_KEY: 'task557-probe-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let up = false, bootLog = '';
srv.stdout.on('data', (d) => { bootLog += d; });
srv.stderr.on('data', (d) => { bootLog += d; });
for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await new Promise((r) => setTimeout(r, 500)); } }
if (!up) { console.log('SERVER BOOT FAILED\n' + bootLog.slice(-2000)); process.exit(1); }
console.log('server up on ' + PORT + ' — CPU throttle ' + THROTTLE + 'x');

/* ~3KB per-badge data-URI PNGs, 221 badges → ~780KB pack (the owner's weight class) */
function pngUri(i) {
  const w = 52, h = 15;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 3;
      const v = (i * 7 + ((x * y) % 97)) % 80;
      raw[o] = 30 + v; raw[o + 1] = 40 + v; raw[o + 2] = 60 + v;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const crcTable = (buf) => { let c = ~0; for (const byte of buf) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } c = ~c; const o = Buffer.alloc(4); o.writeUInt32BE(c >>> 0); return o; };
  const ihdrC = Buffer.concat([Buffer.alloc(4), Buffer.from('IHDR'), ihdr, crcTable(Buffer.concat([Buffer.from('IHDR'), ihdr]))]);
  ihdrC.writeUInt32BE(13, 0);
  const idat = zlib.deflateSync(raw, { level: 9 });
  const idatC = Buffer.concat([Buffer.alloc(4), Buffer.from('IDAT'), idat, crcTable(Buffer.concat([Buffer.from('IDAT'), idat]))]);
  idatC.writeUInt32BE(idat.length, 0);
  const iendC = Buffer.concat([Buffer.alloc(4), Buffer.from('IEND'), crcTable(Buffer.from('IEND'))]);
  iendC.writeUInt32BE(0, 0);
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdrC, idatC, iendC]).toString('base64');
}

const groups = [
  { id: 'gr', name: 'RESOLUTION', open: true }, { id: 'gs', name: 'SOURCE', open: true }, { id: 'gv', name: 'VIDEO/HDR', open: true },
  { id: 'gc', name: 'CODEC', open: true }, { id: 'ga', name: 'AUDIO', open: true }, { id: 'gch', name: 'CHANNELS', open: true },
  { id: 'gst', name: 'STREAMING', open: true }, { id: 'gq', name: 'Quality', open: false }, { id: 'ge', name: 'Release / Edition', open: false },
  { id: 'gl', name: 'Language', open: false },
];
const namesBy = {
  gr: ['8K', '4K', '1440p', '1080p', '720p', '576p', '480p', '360p', '2160p', 'SD'],
  gs: ['Remux', 'Blu-Ray', 'Web-DL', 'WEBRip', 'HDRip', 'HCHDRip', 'DVDRip', 'HDTV', 'SCR', 'TC', 'CAM', 'BluRay Remux', 'WebRip', 'HDTV2', 'DVD', 'BD5', 'BDRip'],
  gv: ['HDR', 'HDR10', 'HDR10+', 'Dolby Vision', 'DV', 'SDR', 'HLG', '3D', 'IMAX', 'SDV', 'HQ', 'MQ'],
  gc: ['HEVC', 'AVC', 'AV1', 'XviD', 'VP9', 'H.264', 'H.265', 'MPEG2', 'DivX'],
  ga: ['ATMOS', 'TrueHD', 'DTS-HD MA', 'DTS-X', 'EAC3', 'AC3', 'AAC', 'AAC2.0', 'FLAC', 'MP3', 'Opus', 'DDP5.1', 'DD5.1', 'DTS', 'LPCM', 'PCM', 'TrueHD 7.1', 'Dolby Digital Plus', 'MP2', 'Vorbis', 'WMA', 'AMR', 'DRA', 'OGG', 'APE'],
  gch: ['2.0', '5.1', '7.1', '1.0'],
  gst: ['Netflix', 'Prime Video', 'Apple TV', 'Disney+', 'Hulu', 'Max', 'Peacock', 'Paramount+', 'Crunchyroll', 'Funimation', 'HBO', 'Showtime', 'Starz', 'AMC+'],
  gq: ['PROPER', 'REPACK', 'HYBRID', 'SEADEX', 'DIR CUT', 'EXTENDED', 'COMPLETE', 'UPSCALED'],
  ge: ['Remux Edition', 'Hybrid Edition', 'Extended Edition', 'Theatrical'],
  gl: ['Japanese', 'English', 'German', 'French', 'Spanish', 'Hindi', 'Tamil', 'Korean', 'Chinese', 'Russian'],
};
const badges = [];
for (const [gid, list] of Object.entries(namesBy)) {
  list.forEach((n, i) => badges.push({ id: `${gid}-${i}`, g: gid, n, p: '\\b' + n.replace(/[.+]/g, '\\$&') + '\\b', base: false, on: (gid.charCodeAt(0) + i) % 9 !== 0, img: pngUri(gid.charCodeAt(0) * 31 + i) }));
}
while (badges.length < 221) { const i = badges.length; badges.push({ id: 'x-' + i, g: 'gq', n: 'Custom ' + i, p: '\\bCUSTOM' + i + '\\b', base: false, on: i % 9 !== 0, img: pngUri(900 + i) }); }
const pack = JSON.stringify({
  v: 1, mode: 'image', theme: 'ash', preset: 'ash', base: '', sel: null, q: '', tab: 'start', deletedIds: [], embed: true,
  urlMode: 'gist', nround: true, corners: 'round', fillStyle: 'default', colorBy: 'group', tone: 'color', mono: '#8fb4ff', accent: '#8fb4ff',
  titles: 'Atmos 7.1 DTS-HD MA WEB-DL 4K\nNetflix 1080p HEVC\nRemux Blu-Ray HDR10',
  groups, badges,
});
console.log('pack:', Math.round(pack.length / 1024) + 'KB /', badges.length, 'badges');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const cdp = await ctx.newCDPSession(await ctx.newPage());
await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
const page = await (async () => { const pages = ctx.pages(); return pages[pages.length - 1]; })();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.addInitScript(() => {
  window.__longtasks = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longtasks.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch { /* none */ }
});
/* seed the pack through the exact boot path (parent committed ← the bridge key) */
await page.addInitScript((p) => { try { localStorage.setItem('chip:v1', p); } catch { /* private mode */ } }, pack);

await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn'); await page.waitForSelector('.top-actions button', { timeout: 30000 }); }
/* login (the bridge pack is already committed at boot — the real owner state) */
await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
const acct = await (async () => {
  const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task557h', max_timeout: 20, badge_pack: pack }, password: PW }) });
  return r.json();
})();
if (!acct.userUUID) { console.log('ACCOUNT FAILED ' + JSON.stringify(acct).slice(0, 200)); process.exit(1); }
await page.fill('#login-uuid-input', acct.userUUID);
await page.fill('#login-pw-input', PW);
await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
await sleep(5000);
await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
await sleep(6000);
const chip = page.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
if (!chip) { console.log('CHIP EMBED NOT FOUND'); process.exit(1); }
const st0 = await chip.evaluate(() => ({
  rows: document.querySelectorAll('#catalog .brow').length,
  openGroups: document.querySelectorAll('.grp-body').length,
  imgs: document.querySelectorAll('#catalog img.badge-img').length,
  count: (document.querySelector('#count') || {}).textContent || '',
  outKB: Math.round(document.querySelector('#out').value.length / 1024),
}));
console.log('chip state:', JSON.stringify(st0));

const chipSettle = () => chip.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
async function gesture(label, doIt, ms) {
  const t0 = Date.now();
  await page.evaluate(() => { window.__longtasks.length = 0; });
  await doIt();
  await chipSettle();
  const chipWall = Date.now() - t0;
  await sleep(ms);
  const tasks = await page.evaluate(() => [...window.__longtasks]);
  console.log(`${label}: visibleAfter=${chipWall}ms windowLongtasks=${JSON.stringify(tasks)}`);
  return chipWall;
}

/* the owner's exact gestures */
await gesture('§A COLLAPSE STREAMING (open, 14 rows)', () => chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('STREAMING')); b?.click(); }), 800);
await gesture('§B EXPAND STREAMING again      ', () => chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('STREAMING')); b?.click(); }), 800);
await gesture('§C COLLAPSE AUDIO (open, 25 rows) ', () => chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('AUDIO')); b?.click(); }), 800);
await gesture('§D EXPAND AUDIO again           ', () => chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('AUDIO')); b?.click(); }), 800);

await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
await chipSettle();
await gesture('§E START→EXPORT tab             ', () => chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()), 800);
await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
await chipSettle();
await gesture('§F BADGES→EXPORT tab            ', () => chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click()), 800);
await gesture('§G EXPORT→BADGES back           ', () => chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click()), 800);

await browser.close();
srv.kill('SIGKILL');
process.exit(0);
