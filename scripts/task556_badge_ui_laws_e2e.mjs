// Task 556 — real-browser + full-stack E2E for the three owner orders:
//   ① "Still showing same glitch transparency delete conformation box" — the Task-516
//      THEMES SURFACE STYLES painted .dlg too (glass = 6% tint, outline = transparent).
//      PIN: under EVERY surface style the confirm dialog computes an OPAQUE background
//      and stays dead-center (the Task-554 placement law).
//   ② "when I imported the json file for the badges its importing to different category …
//      fix it properly to import in proper category. Also fix it showing new categories
//      automatically without creating any new categories" — the PhoenixX pack's COLLIDING
//      group ids (gc=Channels vs catalog gc=Codec, ge=Encoder vs catalog ge=Release /
//      Edition) must resolve into the PROPER existing categories; unknown pack groups
//      (gst/glang/gsub) must NEVER create categories; name de-dupe; junk cleanup.
//   ③ "Don't keep any local browser cache … make it sync with db like our other
//      configuration settings and options … If user saves the settings and options, after
//      login show the configured settings and options in stream badge as well" — the pack
//      rides the account DB (own column, own ceiling), the localStorage bridge dies on
//      first save, a fresh device login boots the saved pack, and badge edits light the
//      Unsaved-changes banner.
// Run: node scripts/task556_badge_ui_laws_e2e.mjs [BASE]   (BASE default http://127.0.0.1:7788)
//      §D/§E boot their own server on :7789 with a file: DB (TASK556_DB env overrides).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BASE = (process.argv[2] || 'http://127.0.0.1:7788').replace(/\/+$/, '');
setTimeout(() => { console.log('\nWATCHDOG 600s — aborting (a phase hung)'); process.exit(1); }, 600000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) : '') + (got !== undefined ? ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── fixtures ── */
// The PhoenixX pack vocabulary, EXACT collision classes included (ids/names mirror the
// real corrected pack: pack gc=Channels, ge=Encoder; gst/glang/gsub unknown to the catalog).
const PACK = {
  groups: [
    { id: 'gst', name: 'Special Tags' }, { id: 'gq', name: 'Quality' }, { id: 'gr', name: 'Resolution' },
    { id: 'gv', name: 'Visual' }, { id: 'ga', name: 'Audio' }, { id: 'ge', name: 'Encoder' },
    { id: 'gc', name: 'Channels' }, { id: 'gs', name: 'Streaming' }, { id: 'glang', name: 'Language' },
    { id: 'gsub', name: 'Subtitle' },
  ],
  filters: [
    { id: 'ch-20', name: '2.0', groupId: 'gc', isEnabled: true, pattern: '2[\\s._-]?0' },
    { id: 'ch-51', name: '5.1', groupId: 'gc', isEnabled: true, pattern: '5[\\s._-]?1' },
    { id: 'ch-71', name: '7.1', groupId: 'gc', isEnabled: true, pattern: '7[\\s._-]?1' },
    { id: 'ge-av1', name: 'AV1', groupId: 'ge', isEnabled: true, pattern: '\\bAV1\\b' },
    { id: 's-h265', name: 'HEVC', groupId: 'ge', isEnabled: true, pattern: '\\bH\\.?265\\b' },
    { id: 's-h264', name: 'AVC', groupId: 'ge', isEnabled: true, pattern: '\\bH\\.?264\\b' },
    { id: 'ge-xvid', name: 'XviD', groupId: 'ge', isEnabled: true, pattern: '\\bXviD\\b' },
    { id: 'gst-proper', name: 'PROPER', groupId: 'gst', isEnabled: true, pattern: '\\bPROPER\\b' },
    { id: 'gst-hybrid', name: 'HYBRID', groupId: 'gst', isEnabled: true, pattern: '\\bHYBRID\\b' },
    { id: 'seadex-release', name: 'SEADEX', groupId: 'gst', isEnabled: true, pattern: '\\bSeaDex\\b' },
    { id: 'edition-directors-cut', name: 'DIR CUT', groupId: 'gst', isEnabled: true, pattern: '\\bDIR\\s?CUT\\b' },
    { id: 'q-r', name: 'Remux', groupId: 'gq', isEnabled: true, pattern: '\\bREMUX\\b' },
    { id: 'src-webrip', name: 'WEBRip', groupId: 'gq', isEnabled: true, pattern: '\\bWEBRIP\\b' },
    { id: 'gr-8kfake', name: '8K', groupId: 'gr', isEnabled: false, pattern: '\\b8K\\b' },
    { id: 'v-hdr10p', name: 'HDR10+', groupId: 'gv', isEnabled: true, pattern: '\\bHDR10\\+\\b' },
    { id: 'a-at', name: 'Atmos', groupId: 'ga', isEnabled: true, pattern: '\\bAtmos\\b' },
    { id: 's-nflx', name: 'NETFLIX', groupId: 'gs', isEnabled: true, pattern: '\\bNF\\b' },
    { id: 'lang_japanese', name: 'Japanese', groupId: 'glang', isEnabled: true, pattern: '\\bJAP\\b' },
    { id: 'sub_japanese', name: 'Japanese Subtitles', groupId: 'gsub', isEnabled: true, pattern: 'JAP.*SUBS?' },
    { id: 'mystery-group', name: 'MYSTERY', groupId: 'gz-unknown', isEnabled: true, pattern: '\\bMYSTERY\\b' },
  ],
};
// The user's polluted pre-555 state shape: junk categories from the OLD ensureGroup law.
const LEGACY_CHIP_STATE = {
  v: 1, mode: 'text', theme: 'ash', preset: 'ash', base: '', sel: null, q: '', tab: 'start', deletedIds: [], embed: true,
  urlMode: 'gist', nround: true, corners: 'round', fillStyle: 'default', colorBy: 'group', tone: 'color', mono: '#8fb4ff', accent: '#8fb4ff',
  titles: 'Atmos 7.1 DTS-HD MA WEB-DL 4K',
  groups: [
    { id: 'e-junk', name: 'e-junk', open: true, fill: '#1a1a1c', border: '#e5e5e8', text: '#e5e5e8', style: 'bordered' },
    { id: 'keepjunk', name: 'My manual cat', open: true, fill: '#1a1a1c', border: '#e5e5e8', text: '#e5e5e8', style: 'bordered' },
  ],
  badges: [
    { id: 'edition-directors-cut', g: 'e-junk', n: 'DIR CUT', p: '\\bDIR\\s?CUT\\b', base: false, on: true },
    { id: 'manual-1', g: 'keepjunk', n: 'MYBADGE', p: '\\bMYBADGE\\b', base: false, on: true },
    { id: 'ghost-custom', g: 'ghost-empty', n: 'GHOST', p: 'GHOST', base: false, on: false }, // badge in a MISSING group
  ],
};

const browser = await chromium.launch();

/* ════ §A served-bytes pins ════ */
{
  const [chip, regex, cat, manifest, confHtml, appJs, css] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/chip/app.js?v=53').then((r) => r.text()),
    fetch(BASE + '/chip/style.css?v=53').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chip.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chip.match(/\?v=53/g) || []).length === 4, (chip.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 + bridge?v=53 + regex.js?v=27',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('embed-bridge.js?v=53') && regex.includes('regex.js?v=27'));
  t('A4 catalog.js CHIP_V "45"', cat.includes('window.CHIP_V = "53"'));
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  t('A6 the served /configure keeps the Task-354 content-sha buster + the source pins v=297',
    /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml) && readFileSync(join(ROOT, 'public/configure.html'), 'utf8').includes('/public/configure.js?v=301'));
  t('A7 style.css: .dlg is out of every surface list + the modal-opaque law is in',
    !/data-look-surf="glass"\] \.box,html\[data-look\]\[data-look-surf="glass"\] \.grp,\n?html\[data-look\]\[data-look-surf="glass"\] \.card,html\[data-look\]\[data-look-surf="glass"\] \.dlg/.test(css)
    && /html\[data-look\] \.dlg\{background:var\(--panel\)\}/.test(css)
    && (css.match(/-surf="[a-z]+"\] \.box,html\[data-look\]\[data-look-surf="[a-z]+"\] \.grp,\n?html\[data-look\]\[data-look-surf="[a-z]+"\] \.card\{/g) || []).length === 4);
  t('A8 app.js: the import law markers (synonyms + no-creation + cleanup) are live',
    appJs.includes('PACK_GROUP_SYNONYMS') && appJs.includes('No new categories were created') && appJs.includes('beforeMembers'));
  t('A9 app.js: the chip posts phoenix-badge-state on flush', appJs.includes("type: 'phoenix-badge-state', state: body"));
}

/* ════ shared chip boot (standalone) ════ */
async function freshChip(seedState) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  // Task 556: the seed rides addInitScript — a plain setItem-then-reload gets CLOBBERED by
  // the first boot's own pagehide flush (the chip writes its current S on the way out).
  await page.addInitScript((s) => {
    try { if (s) localStorage.setItem('chip:v1', JSON.stringify(s)); else localStorage.removeItem('chip:v1'); } catch {}
  }, seedState || null);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { try { localStorage.removeItem('streamBadge.categoryClipboard.v1'); } catch {} });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  return { ctx, page, errs };
}

/* ════ §B the confirm dialog is OPAQUE under EVERY surface style + still centered ════ */
{
  const { ctx, page, errs } = await freshChip();
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await sleep(250);
  for (const surf of ['glass', 'outline', 'liquid', 'solid']) {
    await page.evaluate((sf) => {
      document.documentElement.dataset.look = 'on';
      document.documentElement.dataset.lookSurf = sf;
    }, surf);
    // open a delete confirm through the REAL path: a badge row's ✕
    await page.evaluate(() => {
      const x = document.querySelector('.sq-del');
      if (!x) throw new Error('no .sq-del row visible');
      x.click();
    });
    await sleep(150);
    const got = await page.evaluate(() => {
      const box = document.querySelector('.dlg');
      if (!box) return null;
      const cs = getComputedStyle(box);
      const r = box.getBoundingClientRect();
      return {
        bg: cs.backgroundColor,
        cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2),
        vw: innerWidth, vh: innerHeight,
      };
    });
    const alpha = got ? (() => { const m = /rgba?\(([^)]+)\)/.exec(got.bg); if (!m) return got.bg === 'transparent' ? 0 : 1; const p = m[1].split(',').map((x) => parseFloat(x)); return p.length >= 4 ? p[3] : 1; })() : -1;
    t(`B1 ${surf}: the delete dialog computes an OPAQUE background`, got && alpha === 1 && got.bg !== 'transparent', got && got.bg);
    t(`B2 ${surf}: the dialog is dead-center (Task 554 law stands)`, got && Math.abs(got.cx - got.vw / 2) <= 2 && Math.abs(got.cy - got.vh / 2) <= 4, got && `${got.cx},${got.cy} vs ${got.vw / 2},${got.vh / 2}`);
    await page.evaluate(() => document.querySelector('.dlg .btn:not(.danger)')?.click() || document.querySelector('.dlg')?.closest('.dlg-backdrop')?.remove());
    await sleep(100);
  }
  t('B3 zero console errors through the dialog phases', errs.length === 0, errs.slice(0, 3));
  await ctx.close();
}

/* ════ §C the import lands every badge in its PROPER existing category — zero creation ════ */
{
  const { ctx, page, errs } = await freshChip(LEGACY_CHIP_STATE);
  // the REAL user path: Start tab → Import a pack → paste → Import pasted JSON
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
  await sleep(150);
  await page.evaluate(() => document.querySelector('#btn-import-toggle')?.click());
  await sleep(100);
  await page.evaluate((pack) => { document.querySelector('#import-text').value = JSON.stringify(pack); }, PACK);
  await page.evaluate(() => document.querySelector('#btn-import-paste').click());
  await sleep(400);
  const st = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1') || '{}');
    const nn = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const gOf = (id, name) => { // the import keeps the EXISTING badge's id when it name-matches — resolve by id, then by name
      const b = s.badges.find((x) => x.id === id) || (name ? s.badges.find((x) => nn(x.n) === nn(name)) : null);
      return b ? b.g : undefined;
    };
    return {
      groups: s.groups.map((g) => g.id).sort(),
      groupNames: s.groups.map((g) => g.name).sort(),
      ch20: gOf('ch-20', '2.0'), ch51: gOf('ch-51', '5.1'), ch71: gOf('ch-71', '7.1'),
      av1: gOf('ge-av1', 'AV1'), hevc: gOf('s-h265', 'HEVC'), avc: gOf('s-h264', 'AVC'), xvid: gOf('ge-xvid', 'XviD'),
      proper: gOf('gst-proper', 'PROPER'), hybrid: gOf('gst-hybrid', 'HYBRID'), seadex: gOf('seadex-release', 'SEADEX'),
      remux: gOf('q-r', 'Remux'), webrip: gOf('src-webrip', 'WEBRip'), hdr10p: gOf('v-hdr10p', 'HDR10+'), atmos: gOf('a-at', 'Atmos'),
      nflx: gOf('s-nflx', 'NETFLIX'), langJa: gOf('lang_japanese', 'Japanese'), subJa: gOf('sub_japanese', 'Japanese Subtitles'),
      mystery: gOf('mystery-group', 'MYSTERY'),
      dircut: gOf('edition-directors-cut', 'DIR CUT'), // was parked in the junk e-junk category
      geNames: s.badges.filter((b) => b.g === 'ge').map((b) => b.n),
      gcNames: s.badges.filter((b) => b.g === 'gc').map((b) => b.n),
      ghNames: s.badges.filter((b) => b.g === 'gh').map((b) => b.n),
      manual1: gOf('manual-1', 'MYBADGE'),
      count: s.badges.length,
      toast: document.querySelector('.toast')?.textContent || '',
    };
  });
  const has = (arr, x) => arr.includes(x);
  t('C1 zero new categories — the group list is exactly the catalog + the hand-made one',
    has(st.groups, 'e-pack') === false && st.groups.every((g) => ['gr', 'gq', 'gv', 'gc', 'ga', 'gh', 'gs', 'gl', 'ge', 'gp', 'gw', 'gx', 'keepjunk'].includes(g)),
    st.groups.join(','));
  t('C2 no junk "e-junk" category survived (the import emptied it)', !has(st.groups, 'e-junk') && !has(st.groupNames, 'e-junk'), st.groups.join(','));
  t('C3 no duplicate Special Tags / Language / Subtitle categories appeared',
    st.groupNames.filter((n) => n === 'Special Tags').length === 0 && st.groupNames.filter((n) => /^Language$/i.test(n)).length === 1 && st.groupNames.filter((n) => /^Subtitle$/i.test(n)).length === 0,
    st.groupNames.join(','));
  t('C4 pack CHANNELS (2.0/5.1/7.1) landed in the Channels category (gh), NOT Codec',
    st.ch20 === 'gh' && st.ch51 === 'gh' && st.ch71 === 'gh' && !st.gcNames.some((n) => /^[27]\\.\\d|[567]\\.1|2\\.0/.test(n)), `${st.ch20},${st.ch51},${st.ch71} | gc: ${st.gcNames.join(',')}`);
  t('C5 pack ENCODER badges (AV1/HEVC/AVC/XviD) landed in Codec (gc), NOT Release / Edition',
    st.av1 === 'gc' && st.hevc === 'gc' && st.avc === 'gc' && st.xvid === 'gc', `${st.av1},${st.hevc},${st.avc},${st.xvid}`);
  t('C6 pack SPECIAL TAGS (PROPER/HYBRID/SEADEX) landed in Release / Edition (ge)',
    st.proper === 'ge' && st.hybrid === 'ge' && st.seadex === 'ge', `${st.proper},${st.hybrid},${st.seadex}`);
  t('C7 pack QUALITY (Remux/WEBRip) landed in Source (gq)', st.remux === 'gq' && st.webrip === 'gq', `${st.remux},${st.webrip}`);
  t('C8 pack VISUAL/AUDIO/STREAMING/RESOLUTION landed in their name-matching categories',
    st.hdr10p === 'gv' && st.atmos === 'ga' && st.nflx === 'gs', `${st.hdr10p},${st.atmos},${st.nflx}`);
  t('C9 pack LANGUAGE + SUBTITLE landed in the ONE Language category (gl)',
    st.langJa === 'gl' && st.subJa === 'gl', `${st.langJa},${st.subJa}`);
  t('C10 unknown pack group (gz-unknown) lands in a KNOWN catalog category — never a new one',
    !has(st.groups, 'gz-unknown') && ['gr', 'gq', 'gv', 'gc', 'ga', 'gh', 'gs', 'gl', 'ge', 'gp', 'gw', 'gx'].includes(st.mystery), st.mystery || 'missing');
  t('C11 the pre-555 junk-parked badge re-homed (edition-directors-cut → ge)',
    st.dircut === 'ge', st.dircut);
  t('C12 name de-dupe: exactly ONE PROPER in Release / Edition (the catalog badge was updated, not duplicated)',
    st.geNames.filter((n) => /proper/i.test(n)).length === 1, st.geNames.join('|'));
  t('C13 the hand-made category and its badge survived untouched', has(st.groups, 'keepjunk') && st.manual1 === 'keepjunk', `${st.manual1}`);
  t('C14 the honest import toast says what happened', /Imported \d+ badges into your existing categories/.test(st.toast), st.toast);
  t('C15 zero console errors through the import', errs.length === 0, errs.slice(0, 3));

  // round-trip: the chip's own export re-imports into the SAME groups (id-match path)
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
  await sleep(200);
  const exported = await page.evaluate(() => document.querySelector('#out')?.value || '');
  t('C16 the chip export carries groups+filters', /"groups":\s*\[/.test(exported) && /"filters":\s*\[/.test(exported));
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]')?.click());
  await sleep(120);
  await page.evaluate(() => document.querySelector('#btn-import-toggle')?.click());
  await sleep(80);
  await page.evaluate((txt) => { document.querySelector('#import-text').value = txt; }, exported);
  await page.evaluate(() => document.querySelector('#btn-import-paste').click());
  await sleep(350);
  const rt = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('chip:v1') || '{}');
    const nn = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const gOf = (id, name) => { const b = s.badges.find((x) => x.id === id) || (name ? s.badges.find((x) => nn(x.n) === nn(name)) : null); return b ? b.g : undefined; };
    return { groups: s.groups.map((g) => g.id).sort().join(','), ch51: gOf('ch-51', '5.1'), av1: gOf('ge-av1', 'AV1'), proper: gOf('gst-proper', 'PROPER') };
  });
  t('C17 own-export round-trip: same categories, ch-51 still in gh, AV1 in gc, PROPER in ge',
    rt.ch51 === 'gh' && rt.av1 === 'gc' && rt.proper === 'ge' && !rt.groups.includes('e-junk'), `${rt.ch51},${rt.av1},${rt.proper}`);
  await ctx.close();
}

/* ════ §D + §E full stack: the pack syncs with the DB ════ */
const DB = process.env.TASK556_DB || '/tmp/task556_badgepack.db';
const PORT2 = 7789;
try { rmSync(DB, { force: true }); } catch {}
const srv = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT2), DATABASE_URL: 'file:///tmp/task556_badgepack.db', SECRET_KEY: 'task556-e2e-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
const B2 = `http://127.0.0.1:${PORT2}`;
let up = false;
for (let i = 0; i < 40; i++) { await sleep(1000); try { const h = await fetch(B2 + '/health'); if ((await h.text()).includes('"status":"ok"')) { up = true; break; } } catch {} }
t('D0 the file-DB server boots', up, srvLog.slice(-300));

const PW = 'task556-pw-123';
async function api(path, method, body) {
  const r = await fetch(B2 + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

if (up) {
  /* §D API proofs */
  const smallPack = JSON.stringify({ v: 1, badges: [{ id: 'manual-1', g: 'ge', n: 'BRIDGEBADGE', p: '\\bBRIDGE\\b', base: false, on: true }], groups: [{ id: 'ge', name: 'Release / Edition' }], titles: 'x', deletedIds: [], deletedGroups: [] });
  const cfg0 = { sync_id: 'task556a', source_aether: 'on', max_timeout: 20 };
  const c1 = await api('/api/config/save', 'POST', { config: { ...cfg0, badge_pack: smallPack }, password: PW });
  t('D1 create account with badge_pack → 200', c1.status === 200 && c1.json.userUUID, JSON.stringify(c1.json).slice(0, 120));
  const uuid = c1.json.userUUID;
  const l1 = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
  t('D2 load merges badge_pack back (byte-exact)', l1.json.config?.badge_pack === smallPack, typeof l1.json.config?.badge_pack);
  // overwrite via the update route
  const packB = smallPack.replace('BRIDGEBADGE', 'BRIDGEBADGE-V2');
  const u1 = await api(`/api/config/update/${uuid}`, 'PUT', { config: { ...cfg0, badge_pack: packB }, password: PW });
  t('D3 update route persists the new pack', u1.status === 200, JSON.stringify(u1.json).slice(0, 120));
  const l2 = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
  t('D4 load returns the UPDATED pack', l2.json.config?.badge_pack === packB);
  // a save WITHOUT the key leaves the pack (documented law: the pack persists until replaced)
  const u2 = await api(`/api/config/update/${uuid}`, 'PUT', { config: { ...cfg0, max_timeout: 30 }, password: PW });
  const l3 = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
  t('D5 a pack-free save leaves the stored pack (column untouched)', u2.status === 200 && l3.json.config?.badge_pack === packB && l3.json.config?.max_timeout === 30);
  // version snapshots stay pack-free
  const vcfg = { ...cfg0, badge_pack: 'SHOULD-NOT-SURVIVE' };
  const u3 = await api(`/api/config/update/${uuid}`, 'PUT', { config: { ...cfg0, local_versions: [{ id: 'vtask556', label: 'V', createdAt: new Date().toISOString(), config: vcfg }] }, password: PW });
  const l4 = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
  const vCfg = (l4.json.config?.local_versions || []).find((v) => v.id === 'vtask556')?.config || {};
  t('D6 version snapshots can never carry a pack (server strips badge_pack)', u3.status === 200 && !('badge_pack' in vCfg), JSON.stringify(Object.keys(vCfg)));
  // wrong password never reads/writes the pack
  const l5 = await api(`/api/config/load/${uuid}`, 'POST', { password: 'wrong' });
  t('D7 wrong password cannot load (and the pack never leaks)', l5.status === 401 && !l5.json.config?.badge_pack);

  // THE CEILING PROOF: a full-size pack (~760KB raw / ~460KB gz) — under the OLD design this
  // would ride config_data and 413 against the shared 512KB ceiling; on its own column it saves.
  const realPackPath = '/home/z/my-project/download/PhoenixX_badge_gist_corrected_task544.json';
  let bigPack;
  try {
    const real = JSON.parse(readFileSync(realPackPath, 'utf8'));
    bigPack = JSON.stringify({ v: 1, badges: real.filters.map((f) => ({ id: f.id, g: f.groupId, n: f.name, p: f.pattern, on: f.isEnabled !== false, ...(f.imageURL ? { img: f.imageURL } : {}) })), groups: real.groups.map((g) => ({ id: g.id, name: g.name })), titles: 'x', deletedIds: [], deletedGroups: [] });
  } catch {
    const filler = 'A'.repeat(1900);
    bigPack = JSON.stringify({ v: 1, badges: Array.from({ length: 300 }, (_, i) => ({ id: 'b' + i, g: 'ge', n: 'B' + i, p: filler + (i % 10) })), groups: [{ id: 'ge', name: 'R' }], titles: 'x', deletedIds: [], deletedGroups: [] });
  }
  const uuid2v = 'task556b';
  const c2 = await api('/api/config/save', 'POST', { config: { ...cfg0, sync_id: uuid2v, badge_pack: bigPack }, password: PW });
  const l6 = await api(`/api/config/load/${c2.json.userUUID}`, 'POST', { password: PW });
  t('D8 a REAL-size pack (~460KB gz) saves and loads byte-exact on its own column',
    c2.status === 200 && l6.status === 200 && l6.json.config?.badge_pack === bigPack, `save ${c2.status}, load ${l6.status}, bytes ${bigPack.length}`);
  // an OVER-ceiling pack is an honest warning, never a failed save
  const { randomBytes } = await import('node:crypto');
  const hugePack = JSON.stringify({ v: 1, badges: [{ id: 'x', g: 'ge', n: 'X', p: randomBytes(900000).toString('base64') }], groups: [], titles: 'x', deletedIds: [], deletedGroups: [] });
  const c3 = await api(`/api/config/update/${uuid}`, 'PUT', { config: { ...cfg0, badge_pack: hugePack }, password: PW });
  t('D9 an over-ceiling pack warns honestly and the SAVE still succeeds',
    c3.status === 200 && /over the 512KB badge-pack limit/.test(c3.json.badgePackNote || ''), (c3.json.badgePackNote || 'no note').slice(0, 100));

  /* §E the REAL dashboard loop: legacy bridge → Save → DB → fresh login boots the pack */
  {
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageA = await ctxA.newPage();
    const errsA = [];
    pageA.on('pageerror', (e) => errsA.push('pageerror: ' + e.message));
    pageA.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errsA.push('console: ' + m.text()); });
    const legacy = JSON.stringify({ v: 1, badges: [{ id: 'manual-1', g: 'ge', n: 'BRIDGEBADGE', p: '\\bBRIDGE\\b', base: false, on: true }], groups: [{ id: 'ge', name: 'Release / Edition' }], titles: 'x', deletedIds: [], deletedGroups: [] });
    await pageA.addInitScript((s) => { try { localStorage.setItem('chip:v1', s); } catch {} }, legacy);
    await pageA.goto(B2 + '/configure', { waitUntil: 'domcontentloaded' });
    if (await pageA.$('.legal-consent-btn')) { await pageA.click('.legal-consent-btn'); await pageA.waitForSelector('.top-actions button', { timeout: 30000 }); }
    await pageA.locator('button[aria-label*="Log in with a saved configuration"]').click();
    await pageA.waitForSelector('#login-uuid-input', { timeout: 20000 });
    await pageA.fill('#login-uuid-input', uuid);
    await pageA.fill('#login-pw-input', PW);
    await pageA.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
    await sleep(4000);
    const bridge = await pageA.evaluate(() => {
      const pb = window.__phoenixBadges;
      return { committed: pb && pb.committed, has: !!(pb && pb.committed && pb.committed.includes('BRIDGEBADGE')) };
    });
    t('E1 login adopts the legacy localStorage pack as committed (bridge)', bridge.has, String(bridge.has));
    // Save Configuration (Overview tab hosts it)
    await pageA.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /overview/i.test(b.textContent || ''))?.click(); });
    await sleep(900);
    const saveP = pageA.waitForResponse((r) => (r.url().includes(`/api/config/update/${uuid}`) || r.url().includes('/api/config/save')) && ['PUT', 'POST'].includes(r.request().method()), { timeout: 60000 });
    await pageA.locator('button', { hasText: 'Save Configuration' }).first().click();
    const saveRes = await saveP;
    t('E2 Save Configuration succeeds with badge_pack riding the request', saveRes.ok(), String(saveRes.status()));
    const dbPack = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
    t('E3 the DB now carries the pack (badge_pack in the load response)', (dbPack.json.config?.badge_pack || '').includes('BRIDGEBADGE'));
    const lsAfter = await pageA.evaluate(() => localStorage.getItem('chip:v1'));
    t('E4 the localStorage cache is GONE after the save (zero browser badge bytes)', lsAfter === null, String(lsAfter).slice(0, 40));

    // a badge-only edit lights the Unsaved-changes banner (the phoenix-badge-state wire)
    await pageA.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
    await sleep(4000); // the chip embed boots (prewarmed)
    const chipFrame = pageA.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
    t('E5 the Stream Badge chip embed is present', !!chipFrame, chipFrame ? chipFrame.url() : 'no frame');
    if (chipFrame) {
      // a REAL edit through the real UI: switch the chip to its Badges tab, EXPAND a category
      // (rows render only for open groups) and click a badge's Include checkbox — the app
      // (an IIFE; state is private) renders, saves, and the debounced flush posts
      // phoenix-badge-state → the parent tick → the banner.
      await chipFrame.evaluate(() => {
        document.querySelector('.sub.tabs button[data-tab="badges"]')?.click();
        if (!document.querySelector('#catalog .brow')) document.querySelector('.grp-toggle')?.click(); // rows render only for OPEN groups — idempotent open
      });
      const boxLoc = chipFrame.locator('#catalog input[type="checkbox"]').first();
      try {
        await boxLoc.waitFor({ state: 'visible', timeout: 15000 });
        await boxLoc.click();
      } catch (e) {
        const diag = await chipFrame.evaluate(() => ({
          badgesHidden: document.getElementById('badges')?.hidden,
          boxes: document.querySelectorAll('#catalog input[type=checkbox]').length,
          rows: document.querySelectorAll('#catalog .brow').length,
        })).catch(() => ({ err: 'frame gone' }));
        t('E6a the chip Badges tab exposes its rows', false, JSON.stringify(diag));
      }
      await sleep(1100); // flush debounce 250ms + postMessage + tick + React recompute
      // the Sync indicator lives on the Overview view — read it there (the dirty verdict
      // itself recomputed at the tick; the navigation does not touch it)
      await pageA.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /overview/i.test(b.textContent || ''))?.click(); });
      await sleep(900);
      const banner = await pageA.evaluate(() => document.body.innerText.includes('Unsaved changes'));
      t('E6 a badge-only edit lights the Unsaved-changes banner', banner);
      await sleep(200);
      const saveP2 = pageA.waitForResponse((r) => r.url().includes(`/api/config/update/${uuid}`) && r.request().method() === 'PUT', { timeout: 60000 });
      await pageA.locator('button', { hasText: 'Save Configuration' }).first().click();
      await saveP2;
      await sleep(1200);
      const clean = await pageA.evaluate(() => document.body.innerText.includes('All changes saved'));
      t('E7 after the Save the banner reads All changes saved', clean);
      // the dialog transparency law inside the REAL EMBED (the Task-516 bridge copies the attrs)
      await pageA.evaluate(() => { [...document.querySelectorAll('.nav-item')].find((b) => /stream badge/i.test(b.textContent || ''))?.click(); });
      await sleep(2500);
      const fr2 = pageA.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
      if (fr2) {
        const embGot = await fr2.evaluate(async () => {
          document.querySelector('.sub.tabs button[data-tab="badges"]')?.click();
          if (!document.querySelector('#catalog .brow')) document.querySelector('.grp-toggle')?.click(); // idempotent open (E6 may have opened it already)
          await new Promise((r) => setTimeout(r, 250));
          document.documentElement.dataset.look = 'on';
          document.documentElement.dataset.lookSurf = 'glass';
          await new Promise((r) => setTimeout(r, 80));
          const x = document.querySelector('.sq-del');
          if (!x) return null;
          x.click();
          await new Promise((r) => setTimeout(r, 120));
          const box = document.querySelector('.dlg');
          if (!box) return null;
          const r = box.getBoundingClientRect();
          return { bg: getComputedStyle(box).backgroundColor, w: r.width, top: r.top };
        });
        const embAlpha = embGot ? (() => { const m = /rgba?\(([^)]+)\)/.exec(embGot.bg); if (!m) return embGot.bg === 'transparent' ? 0 : 1; const p = m[1].split(',').map(parseFloat); return p.length >= 4 ? p[3] : 1; })() : -1;
        t('E8 the EMBED delete dialog is OPAQUE under glass (the user surfaces)', embAlpha === 1, embGot && embGot.bg);
        await fr2.evaluate(() => document.querySelector('.dlg .btn:not(.danger)')?.click());
      } else t('E8 the EMBED delete dialog is OPAQUE under glass', false, 'no chip frame');
    }
    // ── fresh device: NO localStorage at all — login boots the SAVED pack from the DB ──
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageB = await ctxB.newPage();
    await pageB.goto(B2 + '/configure', { waitUntil: 'domcontentloaded' });
    if (await pageB.$('.legal-consent-btn')) { await pageB.click('.legal-consent-btn'); await pageB.waitForSelector('.top-actions button', { timeout: 30000 }); }
    await pageB.locator('button[aria-label*="Log in with a saved configuration"]').click();
    await pageB.waitForSelector('#login-uuid-input', { timeout: 20000 });
    await pageB.fill('#login-uuid-input', uuid);
    await pageB.fill('#login-pw-input', PW);
    await pageB.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
    await sleep(4000);
    const seeded = await pageB.evaluate(() => {
      const pb = window.__phoenixBadges;
      return { has: !!(pb && pb.committed && pb.committed.includes('BRIDGEBADGE')), ls: localStorage.getItem('chip:v1') };
    });
    t('E9 a fresh device login shows the SAVED pack (DB-first; no local seed)', seeded.has, String(seeded.has));
    t('E10 the fresh device keeps no localStorage badge cache', seeded.ls === null, String(seeded.ls).slice(0, 40));
    t('E11 zero console errors through the dashboard loop', errsA.length === 0, errsA.slice(0, 3));
    await ctxA.close(); await ctxB.close();
  }
  // cleanup probe accounts (password-proof)
  await api(`/api/config/delete-user/${uuid}`, 'POST', { password: PW }).catch(() => {});
}

srv.kill('SIGKILL');
await browser.close();
console.log(`\n${pass} pass, ${fail} fail`);
if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
