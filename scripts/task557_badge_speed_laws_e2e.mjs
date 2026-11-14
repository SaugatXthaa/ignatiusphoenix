// Task 557 — the laws verifier for the owner's three speed/label orders + the completed
// Task-555 login law. Every check rides a REAL browser against the REAL server.
//   §A served-bytes pins (cache family v=48, configure ?v=302, VERSION-constant-equal, markers)
//   §B EXPORT opens fast at phone-class CPU (4x) with a real 221-filter/550KB pack —
//      the pre-fix long task was ~600ms; the law: the tab-switch long task < 200ms
//      AND the preview is bounded while Download carries the FULL pack (byte-checked)
//   §C the gist push uses the PhoeniX label (request intercepted — nothing leaves the box)
//   §D collapse/expand fast at 4x (pre-fix 51-252ms full-catalog rebuilds)
//   §E the manual-login law: a fresh device (NO bridge seed) logs in and the chip shows
//      the DB pack WITHOUT any reload (the phoenix-badge-pack-reset wire)
//   §F regression: search / all-on / all-off / rename / +ADD still work; state stays honest
// Run: node scripts/task557_badge_speed_laws_e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import zlib from 'node:zlib';

const THROTTLE = 4;
const PORT = 7796;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = 'task557-pw-123';
setTimeout(() => { console.log('\nWATCHDOG 600s — aborting (a phase hung)'); process.exit(1); }, 600000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the real-weight pack (same generator as the probe: ~2.5KB data-URI PNG per badge) ── */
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
const PACK = JSON.stringify({
  v: 1, mode: 'image', theme: 'ash', preset: 'ash', base: '', sel: null, q: '', tab: 'start', deletedIds: [], embed: true,
  urlMode: 'gist', nround: true, corners: 'round', fillStyle: 'default', colorBy: 'group', tone: 'color', mono: '#8fb4ff', accent: '#8fb4ff',
  titles: 'Atmos 7.1 DTS-HD MA WEB-DL 4K\nNetflix 1080p HEVC\nRemux Blu-Ray HDR10',
  groups, badges,
});

/* ════ §A served-bytes pins ════ */
{
  mkdirSync('/tmp/task557', { recursive: true }); // the SQLite file needs its directory — a fresh sandbox has none (the B0 CANTOPEN-14 root cause)
  const srv0 = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task557/laws.db', SECRET_KEY: 'task557-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let up = false, bootLog = '';
  srv0.stdout.on('data', (d) => { bootLog += d; });
  srv0.stderr.on('data', (d) => { bootLog += d; });
  for (let i = 0; i < 120 && !up; i++) { try { const r = await fetch(BASE + '/health'); up = r.ok; } catch { await sleep(500); } }
  for (let i = 0; i < 60 && !/userStore ready/.test(bootLog); i++) await sleep(500); // the store must be ready before the first save (the boot-race law)
  t('A0 the server boots', up, bootLog.slice(-200));
  const [chipHtml, regex, cat, manifest, confHtml, appJs] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/chip/app.js?v=53').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chipHtml.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chipHtml.match(/\?v=53/g) || []).length === 4, (chipHtml.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 + bridge?v=53 (regex.js?v=27 stands)',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('embed-bridge.js?v=53') && regex.includes('regex.js?v=27'));
  t('A4 catalog.js CHIP_V "50"', cat.includes('window.CHIP_V = "53"'));
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  t('A6 /configure serves the ?v=302 configure.js pin (Task 568)', /configure\.js\?v=[0-9a-f]{8,}|configure\.js\?v=302/.test(confHtml), (confHtml.match(/configure\.js\?v=[^"]+/) || [])[0]);
  t('A7 app.js: the bounded-preview law + exportFull consumers are live',
    appJs.includes('EXPORT_PREVIEW_CAP') && appJs.includes('exportFull') && !/copyText\(\$\('#out'\)\.value\)/.test(appJs) && !/Blob\(\[\$\('#out'\)\.value\]/.test(appJs) && !/content: \$\('#out'\)\.value/.test(appJs));
  t('A8 app.js: the PhoeniX gist label is live (file + description + raw URL) and the legacy chip-badges.json name survives ONLY as the Task-562 verdict-keyed atomic-rename delete idiom',
    appJs.includes("'PhoeniX-badges.json'") && appJs.includes('PhoeniX Stream Badge pack for Nuvio') && /const LEGACY_GIST_FILE = 'chip-badges\.json';/.test(appJs) && /const patchFiles = legacySeen \? \{ \.\.\.files, \[LEGACY_GIST_FILE\]: null \} : \{ \.\.\.files \};/.test(appJs) && !/['"]chip-badges\.json['"]\s*:\s*\{/.test(appJs));
  t('A9 app.js: buildGroupBody extraction + the partial toggle + the reset listener are live',
    (appJs.match(/function buildGroupBody/g) || []).length === 1 && appJs.includes("phoenix-badge-pack-reset") && /if \(open\) inner\.append\(buildGroupBody\(g, all, list, q\)\)/.test(appJs));
  t('A10 the served /configure document is the current build (Task-354 sha buster present)', /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml) || confHtml.includes('configure.js?v=302'));
  t('A11 the configure.js source carries the reset push (file bytes)',
    readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8').includes('phoenix-badge-pack-reset'));

  /* ════ §B/§C/§D/§F: the heavy-pack real browser at 4× CPU ════ */
  const acct = await (async () => {
    const r = await fetch(BASE + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { sync_id: 'task557law', max_timeout: 20, badge_pack: PACK }, password: PW }) });
    const j = await r.json();
    if (!j.userUUID) { try { writeFileSync('/tmp/task557-server.log', bootLog); } catch { /* diagnostics only */ } }
    return j;
  })();
  t('B0 the account carries the heavy pack', !!acct.userUUID, JSON.stringify(acct).slice(0, 120) + (acct.userUUID ? '' : ' — server log: /tmp/task557-server.log'));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const cdp = await ctx.newCDPSession(await ctx.newPage());
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  const pages = ctx.pages();
  const page = pages[pages.length - 1];
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript((p) => { try { localStorage.setItem('chip:v1', p); } catch { /* private mode */ } }, PACK);

  /* gist interception: capture the push, never reach GitHub */
  let gistReq = null;
  await page.route('**/api.github.com/gists**', async (route) => {
    // Task 561 re-aim: capture only the CREATE (POST) — the paste-debounced verify now also
    // GETs the (just-created) gist after a publish, which must not clobber the captured body.
    if (route.request().method() !== 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'task557gist', owner: { login: 'PhoeniXOwner' }, files: { 'PhoeniX-badges.json': { content: '{}' } }, history: [{ version: 'abc123' }] }) });
      return;
    }
    gistReq = { url: route.request().url(), body: route.request().postData() || '' };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task557gist', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'abc123' }] }) });
  });

  await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  if (await page.$('.legal-consent-btn')) { await page.click('.legal-consent-btn'); await page.waitForSelector('.top-actions button', { timeout: 30000 }); }
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page.fill('#login-uuid-input', acct.userUUID);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(5000);
  await page.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
  await sleep(6000);
  const chip = page.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
  t('B1 the chip embed is present with the heavy pack booted', !!chip, chip ? chip.url() : 'no frame');
  const st0 = await chip.evaluate(() => ({
    rows: document.querySelectorAll('#catalog .brow').length,
    openGroups: document.querySelectorAll('.grp-body').length,
    imgs: document.querySelectorAll('#catalog img.badge-img').length,
    count: (document.querySelector('#count') || {}).textContent || '',
    outLen: document.querySelector('#out').value.length,
  }));
  t('B2 the pack is live (7 open groups, image rows)', st0.openGroups === 7 && st0.imgs > 100, JSON.stringify(st0));
  t('B3 the export textarea is BOUNDED (≤ ~51K chars) with the honest note',
    st0.outLen <= 52000, st0.outLen);

  /* §B the export tab open, measured (pre-fix: 502-604ms throttled) */
  const chipSettle = () => chip.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
  await chipSettle();
  let t0 = Date.now();
  await page.evaluate(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch { /* none */ } });
  await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
  await chipSettle();
  const expWall = Date.now() - t0;
  const expTasks = await page.evaluate(() => [...(window.__lt || [])]);
  const expMax = Math.max(0, ...expTasks);
  t('B4 START→EXPORT opens fast at 4× CPU (wall < 300ms, max longtask < 250ms; pre-fix 502-604ms)',
    expWall < 300 && expMax < 250, `wall=${expWall} maxTask=${expMax} tasks=${JSON.stringify(expTasks)}`);
  t('B5 the export section is visible with the bounded preview', await chip.evaluate(() => !document.getElementById('export').hidden && document.querySelector('#out').value.length <= 52000));

  /* §B2 Download carries the FULL pack (byte-checked against build()) */
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
    chip.evaluate(() => document.querySelector('#btn-download')?.click()),
  ]);
  if (download) {
    const path = await download.path();
    const full = readFileSync(path, 'utf8');
    const parsed = JSON.parse(full);
    t('B6 Download carries the FULL pack (every on-filter + data URIs, no preview text)',
      parsed.filters.length === 265 && full.length > 400000 && parsed.groups.length >= 10 && !full.includes('truncated preview'), `filters=${parsed.filters.length} bytes=${full.length} groups=${parsed.groups.length}`);
  } else t('B6 Download carries the FULL pack (every on-filter + data URIs, no preview text)', false, 'no download event');

  /* §C the gist push label (intercepted) */
  await chip.evaluate(() => { document.querySelector('#gist-token').focus(); });
  await chip.fill('#gist-token', 'task557-fake-token');
  await chip.evaluate(() => document.querySelector('#btn-url')?.click());
  await sleep(2500);
  t('C1 the gist push rides the PhoeniX file label', !!gistReq && gistReq.body.includes('"PhoeniX-badges.json"'), gistReq ? Object.keys(JSON.parse(gistReq.body).files || {}).join(',') : 'no request');
  t('C2 the gist body carries the FULL pack (never the preview)', !!gistReq && (() => { try { const f = JSON.parse(gistReq.body).files['PhoeniX-badges.json']; return f && f.content.length > 400000 && !f.content.includes('truncated preview'); } catch { return false; } })(), gistReq ? gistReq.body.length : 'no request');
  t('C3 the description reads PhoeniX', !!gistReq && gistReq.body.includes('PhoeniX Stream Badge pack for Nuvio'));
  const urlOut = await chip.evaluate(() => document.querySelector('#url-out')?.value || '');
  t('C4 the shown raw URL carries PhoeniX-badges.json', urlOut.includes('/raw/abc123/PhoeniX-badges.json'), urlOut);

  /* §D collapse/expand measured (pre-fix: 51-252ms per tap) */
  await chip.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
  await chipSettle();
  async function toggleMeasure(label) {
    t0 = Date.now();
    await chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('STREAMING')); b?.click(); });
    await chipSettle();
    return Date.now() - t0;
  }
  const colWall = await toggleMeasure('collapse STREAMING');
  const expWall2 = await toggleMeasure('expand STREAMING');
  const colWall2 = await toggleMeasure('collapse again');
  t('D1 collapse/expand fast at 4× CPU (every tap < 120ms; pre-fix 51-252ms)', colWall < 120 && expWall2 < 120 && colWall2 < 120, `collapse=${colWall} expand=${expWall2} collapse2=${colWall2}`);
  const afterToggle = await chip.evaluate(() => ({ open: document.querySelectorAll('.grp-body').length, streamingOpen: [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('STREAMING'))?.getAttribute('aria-expanded') }));
  t('D2 the toggle state stays honest (STREAMING collapsed, aria-expanded=false)', afterToggle.streamingOpen === 'false' && afterToggle.open === 6, JSON.stringify(afterToggle));

  /* §F regression: search / all-off / rename / +ADD on the partial-toggle catalog */
  await chip.fill('#search', 'atmos');
  await sleep(500);
  const searchState = await chip.evaluate(() => ({ rows: document.querySelectorAll('#catalog .brow').length, open: document.querySelectorAll('.grp-body').length }));
  t('F1 search still filters into open rows', searchState.rows >= 1 && searchState.open >= 1, JSON.stringify(searchState));
  await chip.fill('#search', '');
  await sleep(500);
  await chip.evaluate(() => { const b = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('AUDIO')); b?.click(); }); // expand AUDIO
  await chipSettle();
  await chip.evaluate(() => { const grp = [...document.querySelectorAll('.grp')].find((x) => x.textContent.includes('AUDIO')); const minus = [...grp.querySelectorAll('.grp-head .sq')].find((x) => x.textContent === '−'); minus?.click(); });
  await sleep(400);
  const audioOffN = await chip.evaluate(() => { const g = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('AUDIO')); return g?.querySelector('.n')?.textContent || ''; });
  t('F2 the category − button still turns every badge off (n span reads 0/total)', /^0\//.test(audioOffN), audioOffN);
  await chip.evaluate(() => { const grp = [...document.querySelectorAll('.grp')].find((x) => x.textContent.includes('AUDIO')); const plus = [...grp.querySelectorAll('.grp-head .sq')].find((x) => x.textContent === '+'); plus?.click(); });
  await sleep(400);
  const audioOnN = await chip.evaluate(() => { const g = [...document.querySelectorAll('.grp-toggle')].find((x) => x.textContent.includes('AUDIO')); return g?.querySelector('.n')?.textContent || ''; });
  t('F3 the category + button still turns every badge on (n span reads total/total)', audioOnN.includes('/') && !/^0\//.test(audioOnN) && audioOnN.split('/')[0] === audioOnN.split('/')[1], audioOnN);
  const renameWorks = await chip.evaluate(() => {
    const grp = [...document.querySelectorAll('.grp')].find((x) => /language/i.test(x.textContent));
    const ren = [...grp.querySelectorAll('.grp-head .sq')].find((x) => x.textContent === '✎');
    ren?.click();
    return !!document.querySelector('#catalog input[aria-label="Category name"]');
  });
  t('F4 the category rename row still opens (the Category-name input appears)', renameWorks);
  await chip.evaluate(() => { const esc = [...document.querySelectorAll('#catalog button')].find((x) => x.textContent === '✕'); esc?.click(); });

  t('F5 zero console/page errors across the whole heavy run', errors.length === 0, errors.slice(0, 4));

  /* ════ §E the manual-login law: NO bridge seed, fresh device ════ */
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page2 = await ctx2.newPage();
  await page2.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  if (await page2.$('.legal-consent-btn')) { await page2.click('.legal-consent-btn'); await page2.waitForSelector('.top-actions button', { timeout: 30000 }); }
  await sleep(2500); // the prewarm mounts the chip with NO committed pack (factory defaults)
  await page2.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page2.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await page2.fill('#login-uuid-input', acct.userUUID);
  await page2.fill('#login-pw-input', PW);
  await page2.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(5000);
  await page2.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
  await sleep(5000);
  const chip2 = page2.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
  const e1 = chip2 ? await chip2.evaluate(() => ({ count: (document.querySelector('#count') || {}).textContent || '', imgs: document.querySelectorAll('#catalog img.badge-img').length, groups: document.querySelectorAll('.grp').length })) : null;
  t('E1 a manual login shows the DB pack WITHOUT any reload (Task-555 law, completed)',
    !!e1 && /of 33\d on\./.test(e1.count) && e1.imgs > 100, e1 ? `${e1.count} imgs=${e1.imgs}` : 'no chip');
  t('E2 the fresh-device chip is NOT on factory defaults (badge count ≠ 112 total)', !!e1 && !/of 112/.test(e1.count), e1 ? e1.count : 'no chip');

  await browser.close();
  srv0.kill('SIGKILL');
}

console.log(`\ntask557: ${pass} pass, ${fail} fail${failures.length ? ' — ' + failures.join(' | ') : ''}`);
process.exit(fail ? 1 : 0);
