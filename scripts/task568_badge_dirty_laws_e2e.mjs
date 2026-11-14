// Task 568 — the "Unsaved changes" false-positive fix, proven end-to-end.
// Owner (2026-11-15, dashboard screenshot IMG_5637): "when i logged in and open the stream
// badges section and just check any of the tabs without changing any options and settings,
// it automatically shows unsaved changes, fix for the stream badge section also until
// without changes dont show unsaved changes, only show when the settings and options are
// change than the configured, do verify and dont break anything which is already working".
//
// ROOT CAUSE (measured, not guessed): the chip stages its WHOLE state on pure UI-session
// actions — setTab() saves on every tab switch (S.tab rides the pack), the category
// open/close toggle saves (g.open), the badge editor's ✎ saves (S.sel) — and buildConfig()
// emits badge_pack from the STAGED bytes while savedBaseline carries the LAST-SAVED pack
// bytes; badge_pack is a JSON STRING inside the config so canonJson never reached it and
// the byte-compare lit the Overview banner for navigation alone. THE FIX: the dirty compare
// canonicalizes the pack on BOTH sides (canonBadgePackForCompare — sorted keys MINUS the
// session-only fields tab/q/sel/titles + per-group open). Real edits still dirty; a Save
// still lands the pack in the DB (the Task-555 law); the chip bytes are untouched.
//
// Run: node scripts/task568_badge_dirty_laws_e2e.mjs
//      §B boots its own server on :7790 with a file: DB (TASK568_DB env overrides).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
setTimeout(() => { console.log('\nWATCHDOG 600s — aborting (a phase hung)'); process.exit(1); }, 600000).unref();

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) : '') + (got !== undefined ? ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/* ════ §A static pins — the fix lives in configure.js, the chip family stands ════ */
{
  const cfgJs = read('public/configure.js');
  const cfgHtml = read('public/configure.html');
  const idxJs = read('src/index.js');
  const chipHtml = read('chip/index.html');
  const appJs = read('chip/app.js');

  t('A1 the semantic pack compare is in (canonBadgePackForCompare + the session-field law)',
    cfgJs.includes('function canonBadgePackForCompare') &&
    cfgJs.includes('const BADGE_PACK_SESSION_KEYS = ["tab", "q", "sel", "titles"];') &&
    cfgJs.includes('const BADGE_PACK_HEAL_DEFAULTS = { preset: "ash", urlMode: "gist", nround: true, corners: "round", fillStyle: "default", colorBy: "group", tone: "color", mono: "#8fb4ff", accent: "#8fb4ff", pack: null };') &&
    /if \(Array\.isArray\(out\.deletedGroups\) && out\.deletedGroups\.length === 0\) delete out\.deletedGroups;/.test(cfgJs) &&
    /for \(const g of out\.groups\) \{ if \(g && typeof g === "object" && !Array\.isArray\(g\)\) delete g\.open; \}/.test(cfgJs));
  t('A2 configDirty canonicalizes the LIVE pack (the fix call site)',
    /const live = buildConfig\(\);\s*\n\s*if \(typeof live\.badge_pack === "string"\) live\.badge_pack = canonBadgePackForCompare\(live\.badge_pack\);\s*\n\s*return stableConfigJson\(live\) !== savedBaselineCompare;/.test(cfgJs));
  t('A3 the baseline side canonicalizes too (savedBaselineCompare memo + dep join)',
    cfgJs.includes('obj.badge_pack = canonBadgePackForCompare(obj.badge_pack);') &&
    /const savedBaselineCompare = useMemo/.test(cfgJs) &&
    /\[savedBaseline, savedBaselineCompare, selectedSources,/.test(cfgJs));
  t('A4 the unparseable-pack fallback keeps raw bytes (never looser)',
    /catch \{ return packStr; \}/.test(cfgJs) && /if \(!s \|\| typeof s !== "object" \|\| Array\.isArray\(s\)\) return packStr;/.test(cfgJs));
  t('A5 configure.html rides the v=302 js pin (Task 568 cache step)',
    cfgHtml.includes('/public/configure.js?v=302') && !cfgHtml.includes('/public/configure.js?v=301'));
  t('A6 VERSION 1.9.363 is the current constant', /const VERSION = '1\.9\.363';/.test(idxJs));
  t('A7 the chip family stands untouched (data-v 53 + CHIP_V 53 + zero fix bytes chip-side)',
    chipHtml.includes('data-v="53"') && read('chip/catalog.js').includes('window.CHIP_V = "53"') &&
    !appJs.includes('canonBadgePackForCompare'));
  t('A8 configure.js iframe busters v=547 ×2 stand (no chip change → no buster bump)',
    (cfgJs.match(/v=547/g) || []).length === 2, (cfgJs.match(/v=547/g) || []).length);
}

/* ════ §B the REAL dashboard loop — the exact owner repro, then the kept laws ════ */
const DB = process.env.TASK568_DB || '/tmp/task568_dirty.db';
const PORT = 7790;
try { rmSync(DB, { force: true }); } catch {}
const srv = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:///tmp/task568_dirty.db', SECRET_KEY: 'task568-e2e-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
const BASE = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 40; i++) { await sleep(1000); try { const h = await fetch(BASE + '/health'); if ((await h.text()).includes('"status":"ok"')) { up = true; break; } } catch {} }
t('B0 the file-DB server boots', up, srvLog.slice(-300));

const browser = await chromium.launch();

async function api(path, method, body) {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

if (up) {
  // A REAL chip-written pack: boot the standalone chip (factory state), switch a tab (the
  // debounced save() writes localStorage) and take the bytes — exactly the pack shape the
  // owner's DB carries (complete fields, written by the chip itself, not a hand fixture).
  let seedPack = null;
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' }).catch(() => {});
    await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]')?.click());
    await sleep(500); // flush debounce 250ms + write
    seedPack = await page.evaluate(() => localStorage.getItem('chip:v1'));
    await ctx.close();
  }
  t('B1 the seed pack is a REAL chip-written state (v1 + groups + badges arrays)',
    typeof seedPack === 'string' && seedPack.length > 100 && (() => { try { const s = JSON.parse(seedPack); return s.v === 1 && Array.isArray(s.groups) && Array.isArray(s.badges); } catch { return false; } })(),
    typeof seedPack === 'string' ? seedPack.slice(0, 80) : seedPack);

  const PW = 'task568-pw-123';
  const c1 = await api('/api/config/save', 'POST', { config: { sync_id: 'task568a', source_aether: 'on', max_timeout: 20, badge_pack: seedPack }, password: PW });
  const uuid = c1.json.userUUID;
  t('B2 the account is created with the pack riding the config', c1.status === 200 && !!uuid, JSON.stringify(c1.json).slice(0, 120));

  // the durable manifest law stands at the new version
  const man = await fetch(BASE + '/manifest.json').then((r) => r.json());
  t('B3 manifest.version matches the VERSION constant (Task-567 durable law)', man.version === '1.9.363', man.version);

  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageA = await ctxA.newPage();
  const errsA = [];
  pageA.on('pageerror', (e) => errsA.push('pageerror: ' + e.message));
  pageA.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errsA.push('console: ' + m.text()); });

  const navTo = async (re) => {
    // flags MUST ride along (a bare new RegExp(source) is case-sensitive and silently
    // missed the "Stream Badge" label — the Task-568 debug proved the whole view never
    // opened and the embed stayed display:none).
    await pageA.evaluate(({ rx, fl }) => { const r = new RegExp(rx, fl); [...document.querySelectorAll('.nav-item')].find((b) => r.test(b.textContent || ''))?.click(); }, { rx: re.source, fl: re.flags });
  };
  const syncText = async () => await pageA.evaluate(() => document.body.innerText);

  await pageA.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  if (await pageA.$('.legal-consent-btn')) { await pageA.click('.legal-consent-btn'); await pageA.waitForSelector('.top-actions button', { timeout: 30000 }); }
  await pageA.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await pageA.waitForSelector('#login-uuid-input', { timeout: 20000 });
  await pageA.fill('#login-uuid-input', uuid);
  await pageA.fill('#login-pw-input', PW);
  await pageA.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(4000);
  await navTo(/overview/i);
  await sleep(900);
  let body = await syncText();
  t('B4 the login baseline is CLEAN (All changes saved, no Unsaved banner)',
    body.includes('All changes saved') && !body.includes('Unsaved changes'), body.includes('Unsaved changes') ? 'banner lit' : 'clean');

  // THE OWNER REPRO: open the Stream Badges section, click EVERY tab, expand + collapse a
  // category — navigation only, zero settings touched.
  await navTo(/stream badge/i);
  await sleep(4000); // the chip embed boots (prewarmed)
  const chipFrame = pageA.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
  t('B5 the Stream Badge chip embed is present', !!chipFrame, chipFrame ? chipFrame.url() : 'no frame');
  if (chipFrame) {
    await chipFrame.evaluate(() => {
      for (const tb of ['start', 'style', 'badges', 'export', 'badges']) {
        document.querySelector(`.sub.tabs button[data-tab="${tb}"]`)?.click();
      }
    });
    await sleep(600); // per-click flush debounce overlaps; wait one debounce window
    await chipFrame.evaluate(() => {
      const gt = document.querySelector('.grp-toggle');
      if (gt) { gt.click(); setTimeout(() => gt.click(), 200); } // expand + collapse back
    });
    await sleep(1400); // flush debounce + postMessage + parent tick + React recompute
    const staged = await pageA.evaluate(() => { const pb = window.__phoenixBadges; return !!(pb && typeof pb.staged === 'string' && pb.staged.length > 10); });
    t('B6 the browsing DID stage pack bytes (the mechanism is alive, not silenced)', staged);
    await navTo(/overview/i);
    await sleep(900);
    body = await syncText();
    t('B7 THE FIX: tab/category navigation alone NEVER lights Unsaved changes',
      body.includes('All changes saved') && !body.includes('Unsaved changes'), body.includes('Unsaved changes') ? 'banner lit (the old bug)' : 'clean');

    // THE KEPT LAW: a REAL edit (a badge Include toggle) still lights the banner.
    await navTo(/stream badge/i);
    await sleep(2500);
    const fr2 = pageA.frames().find((f) => /\/chip\//.test(f.url()) && !/regex/.test(f.url()));
    let clicked = false;
    if (fr2) {
      await fr2.evaluate(() => {
        document.querySelector('.sub.tabs button[data-tab="badges"]')?.click();
        if (!document.querySelector('#catalog .brow')) document.querySelector('.grp-toggle')?.click(); // rows render only for OPEN groups
      });
      const box = fr2.locator('#catalog input[type="checkbox"]').first();
      try { await box.waitFor({ state: 'visible', timeout: 15000 }); await box.click(); clicked = true; }
      catch { /* reported below via the clicked gate */ }
    }
    t('B8a the chip Badges tab exposes its rows and the Include checkbox clicks', clicked);
    if (clicked) {
      await sleep(1400);
      await navTo(/overview/i);
      await sleep(900);
      body = await syncText();
      t('B8 a REAL badge edit STILL lights Unsaved changes (the Task-555/556 law kept)',
        body.includes('Unsaved changes'));
      // Save → the pack lands in the DB and the banner reads saved again.
      const saveP = pageA.waitForResponse((r) => (r.url().includes(`/api/config/update/${uuid}`) || r.url().includes('/api/config/save')) && ['PUT', 'POST'].includes(r.request().method()), { timeout: 60000 });
      await pageA.locator('button', { hasText: 'Save Configuration' }).first().click();
      const saveRes = await saveP;
      t('B9 Save Configuration succeeds after the real edit', saveRes.ok(), String(saveRes.status()));
      await sleep(1200);
      body = await syncText();
      t('B10 after the Save the banner reads All changes saved', body.includes('All changes saved') && !body.includes('Unsaved changes'));
      const l1 = await api(`/api/config/load/${uuid}`, 'POST', { password: PW });
      const dbPack = l1.json.config?.badge_pack || '';
      let dbOk = false, dbFlip = false;
      try {
        const seed = JSON.parse(seedPack);
        const db = JSON.parse(dbPack);
        dbOk = db.v === 1 && Array.isArray(db.badges) && dbPack !== seedPack;
        // the toggled badge state landed: at least one badge's on differs from the seed
        const seedOn = new Map(seed.badges.map((b) => [b.id, !!b.on]));
        dbFlip = (db.badges || []).some((b) => seedOn.has(b.id) && !!b.on !== seedOn.get(b.id));
      } catch { /* dbOk stays false */ }
      t('B11 the DB carries the saved pack (Task-555 sync law intact)', dbOk, `bytes ${dbPack.length}`);
      t('B12 the REAL edit reached the DB pack (a badge on-state flipped vs the seed)', dbFlip);
    } else {
      t('B8 a REAL badge edit STILL lights Unsaved changes (the Task-555/556 law kept)', false, 'edit not applied');
      t('B9 Save Configuration succeeds after the real edit', false, 'skipped — edit not applied');
      t('B10 after the Save the banner reads All changes saved', false, 'skipped — edit not applied');
      t('B11 the DB carries the saved pack (Task-555 sync law intact)', false, 'skipped — edit not applied');
      t('B12 the REAL edit reached the DB pack (a badge on-state flipped vs the seed)', false, 'skipped — edit not applied');
    }
    // FRESH LOGIN round trip: a restored session boots CLEAN too (no phantom banner).
    {
      const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const pageB = await ctxB.newPage();
      await pageB.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
      if (await pageB.$('.legal-consent-btn')) { await pageB.click('.legal-consent-btn'); await pageB.waitForSelector('.top-actions button', { timeout: 30000 }); }
      await pageB.locator('button[aria-label*="Log in with a saved configuration"]').click();
      await pageB.waitForSelector('#login-uuid-input', { timeout: 20000 });
      await pageB.fill('#login-uuid-input', uuid);
      await pageB.fill('#login-pw-input', PW);
      await pageB.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
      await sleep(4000);
      await pageB.evaluate(({ rx, fl }) => { const r = new RegExp(rx, fl); [...document.querySelectorAll('.nav-item')].find((b) => r.test(b.textContent || ''))?.click(); }, { rx: /overview/i.source, fl: /overview/i.flags });
      await sleep(900);
      const bodyB = await pageB.evaluate(() => document.body.innerText);
      t('B13 a fresh login boots CLEAN (restored session, no phantom banner)',
        bodyB.includes('All changes saved') && !bodyB.includes('Unsaved changes'), bodyB.includes('Unsaved changes') ? 'banner lit' : 'clean');
      await ctxB.close();
    }
  } else {
    t('B6 the chip frame never attached — repro phase skipped', false, 'no frame');
  }
  t('B14 zero console/page errors through every phase', errsA.length === 0, errsA.slice(0, 3));
  await ctxA.close();
}

await browser.close();
try { srv.kill(); } catch {}
console.log(`\ntask568: ${pass} pass, ${fail} fail`);
if (failures.length) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
process.exit(0);
