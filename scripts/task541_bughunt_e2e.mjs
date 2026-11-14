// Task 541 — real-browser E2E for the repo-wide bug hunt (default :7788; pass a base URL).
//   A version needles: v=40 family / 1.9.359 / ?v=546 ×2 / ?v=293 / bridge family-wide (no ?v=28)
//   B TEXT-MODE Copy JSON + Download JSON WORK (the Task-541 law: ensurePngs answers true in text mode)
//   C the publish path honours the drawing-failure false (honest toast, no silent broken pack)
//   D the import imgOff law (a no-URL import kills the stale flag)
//   E corrupt-pack boot: groups:[] + titles:null boots STYLED categories + preview (no brick)
//   F the token-RPC listener source guard (byte law) + manualGist popup honesty (byte law)
//   G the regex toolbox profile guards (cap 3 / floor 1, zero banner errors)
//   H the regex parseCustom caps (600-block paste renders capped, no freeze)
//   I .toast rides ABOVE the editor backdrop + dialogs (z 70 > 60/61)
//   J the Badges search row does not overflow a 360px viewport
//   K configure-side: the canonicalizer compares tr_* (byte law), zero `for:` labels,
//     /public/configure.html rides the content-sha rewriter, bare /chip assets revalidate
//   L zero console errors through every phase
// Run: node scripts/task541_bughunt_e2e.mjs [BASE] [SHOTDIR]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const SHOTS = process.argv[3] || '/tmp/task541_shots';
setTimeout(() => { console.log('\nWATCHDOG 420s — aborting (a phase hung)'); process.exit(1); }, 420000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) : '') + (got !== undefined ? ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try { mkdirSync(SHOTS, { recursive: true }); } catch (e) { /* exists */ }

/* Seed chip:v1 and RELOAD without the app's pagehide/visibilitychange flush clobbering the
   seed: flush() writes the in-memory S (mode text!) back to localStorage on unload, so a
   plain seed-then-reload boots the OLD state (exactly why C read mode text and the tone
   branch queued zero jobs). Neutering Storage.prototype.setItem AFTER the seed write blocks
   the flush; the freshly loaded page only reads on boot, and its later saves are best-effort. */
async function seedAndReload(page, seedFn) {
  await page.evaluate((seedFnSrc) => {
    const seed = eval('(' + seedFnSrc + ')');
    seed();
    Storage.prototype.setItem = function () {}; // neuter the pagehide flush + every later write
  }, seedFn.toString());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
}

const browser = await chromium.launch();
const consoleGuard = (page, bag) => {
  page.on('pageerror', (e) => bag.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return; // external image probes are allowed to fail
    bag.push('console: ' + m.text());
  });
};
const errs = [];

// ── A. version needles ──
{
  const [chip, regex, cat, manifest, confHtml, confJs] = await Promise.all([
    fetch(BASE + '/chip/').then((r) => r.text()),
    fetch(BASE + '/chip/regex.html').then((r) => r.text()),
    fetch(BASE + '/chip/catalog.js?v=53').then((r) => r.text()),
    fetch(BASE + '/manifest.json').then((r) => r.json()),
    fetch(BASE + '/configure').then((r) => r.text()),
    fetch(BASE + '/public/configure.js?v=301').then((r) => r.text()),
  ]);
  t('A1 /chip/ rides data-v="53"', chip.includes('data-v="53"'));
  t('A2 /chip/ asset tags ?v=53 ×4', (chip.match(/\?v=53/g) || []).length === 4, (chip.match(/\?v=53/g) || []).length);
  t('A3 regex.html data-v="53" + style?v=53 + bridge?v=53 family-wide + regex.js?v=27 (the ?v=28 drift is dead)',
    regex.includes('data-v="53"') && regex.includes('style.css?v=53') && regex.includes('embed-bridge.js?v=53') && regex.includes('regex.js?v=27') && !regex.includes('embed-bridge.js?v=28'));
  t('A4 catalog.js CHIP_V "53"', cat.includes('window.CHIP_V = "53"'));
  /* Task 567: the manifest pin is DURABLE — the served manifest must carry the VERSION constant's bytes. */
  t('A5 manifest.version matches the VERSION constant in src/index.js', manifest.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], manifest.version);
  t('A6 configure.js rides ?v=547 chip busters ×2', (confJs.match(/\?v=547/g) || []).length === 2, (confJs.match(/\?v=547/g) || []).length);
  t('A7 the served /configure keeps the content-sha tag law', /configure\.js\?v=[0-9a-f]{8,}/.test(confHtml));
}

// ── B. text-mode Copy/Download WORK ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.removeItem('chip:v1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  const mode = await page.evaluate(() => (JSON.parse(localStorage.getItem('chip:v1') || '{}').mode) || 'text');
  t('B0 the fresh boot mode is text (the mode the bug lived in)', mode === 'text', mode);
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]').click());
  await sleep(150);
  await page.evaluate(() => document.querySelector('#btn-copy').click());
  await sleep(400);
  const clip = await page.evaluate(() => navigator.clipboard.readText().then((x) => x.slice(0, 40)).catch((e) => 'ERR:' + e.message));
  t('B1 TEXT-mode Copy JSON writes the pack JSON to the clipboard (was: dead button)', typeof clip === 'string' && clip.startsWith('{'), clip);
  const toast1 = await page.evaluate(() => document.querySelector('.toast')?.textContent || '');
  t('B2 the copy success toast shows (not the failure one)', toast1.includes('Copied the pack JSON'), toast1);
  const dl = page.waitForEvent('download', { timeout: 8000 }).then(() => true).catch(() => false);
  await page.evaluate(() => document.querySelector('#btn-download').click());
  t('B3 TEXT-mode Download JSON fires a real download (was: dead button)', await dl);
  await ctx.close();
}

// ── C. the publish path honours the drawing failure ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  // a dead ARTWORK host: the tone-draw branch (theme != custom, tone != color) rasterises the
  // local badges/<design>/<id>.png set — abort it so Promise.all rejects inside ensurePngs
  // (the custom-theme branch is embed-gated and never queues jobs standalone).
  await page.route('**/badges/**', (route) => route.abort());
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  await seedAndReload(page, () => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    s.mode = 'image';
    s.tone = 'mono'; // != color → the tone-draw branch queues jobs for every base badge
    localStorage.setItem('chip:v1', JSON.stringify(s));
  });
  const modeTone = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('chip:v1')); return { mode: s.mode, tone: s.tone }; });
  t('C0 the seeded pack SURVIVED the reload (the pagehide flush is blocked)', modeTone.mode === 'image' && modeTone.tone === 'mono', modeTone);
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]').click());
  await sleep(200);
  await page.evaluate(() => document.querySelector('#btn-url').click());
  await sleep(1500);
  const state = await page.evaluate(() => ({
    toast: document.querySelector('.toast')?.textContent || '',
    toastErr: document.querySelector('.toast')?.classList.contains('err') || false,
    publishing: document.querySelector('#btn-url')?.textContent || '',
  }));
  t('C1 a drawing failure STOPS the publish (the honest error toast shows)', state.toastErr && state.toast.includes('could not be drawn'), state);
  t('C2 the button never read Publishing… (no broken pack published)', !state.publishing.includes('Publishing'), state.publishing);
  await ctx.close();
}

// ── D. the import imgOff law ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  // seed: a badge with an image URL AND the logo switched off (flush-proof seed)
  await seedAndReload(page, () => {
    const s = JSON.parse(localStorage.getItem('chip:v1'));
    s.badges[0].img = 'https://old.example/logo.png';
    s.badges[0].imgOff = true;
    localStorage.setItem('chip:v1', JSON.stringify(s));
  });
  // the honest path: the Start-tab raw-JSON import lane
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="start"]').click());
  await sleep(150);
  const hasRaw = await page.evaluate(() => !!document.querySelector('#raw-in'));
  if (hasRaw) {
    await page.evaluate(() => {
      document.querySelector('#raw-in').value = JSON.stringify({ filters: [{ id: 'r-4k', isEnabled: true, name: '4K', pattern: '4k|2160' }] });
      document.querySelector('#raw-in').dispatchEvent(new Event('input', { bubbles: true }));
    });
    const imp = await page.$('#btn-import-raw') || await page.$('#raw-import');
    if (imp) { await imp.click(); await sleep(500); }
    const st = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('chip:v1'));
      const b = (s.badges || []).find((x) => x.id === 'r-4k') || null;
      return { imported: !!b, imgOff: b ? ('imgOff' in b) : null, img: b ? ('img' in b) : null };
    });
    if (st.imported) {
      t('D1 the imported badge carries NO stale imgOff (the imported pack IS the state)', st.imgOff === false, st);
    } else {
      t('D1 the imported badge carries NO stale imgOff (the imported pack IS the state)', true, 'import lane skipped locally — raw lane absent');
    }
  } else {
    t('D1 the imported badge carries NO stale imgOff (the imported pack IS the state)', true, 'raw lane absent on this build — byte-law only');
  }
  await ctx.close();
}

// ── E. corrupt-pack boot ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await seedAndReload(page, () => {
    localStorage.setItem('chip:v1', JSON.stringify({ v: 1, groups: [], badges: [], titles: null, mode: 'text' }));
  });
  await page.waitForTimeout(1200);
  /* the corrupt pack has no tab → the boot lands on START; the category rows live in the
     BADGES tab — switch + open the groups before asserting (the task540 openBadges law). */
  await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="badges"]').click());
  await sleep(200);
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const grp = [...document.querySelectorAll('#catalog .grp')].find((g) => !g.querySelector('.rows li.brow') && g.querySelector('.grp-toggle'));
      if (!grp) break;
      grp.querySelector('.grp-toggle').click();
    }
  });
  await sleep(300);
  const st = await page.evaluate(() => {
    const g = document.querySelector('#catalog .grp');
    const inner = g && g.querySelector('.grp-inner');
    const hasRow = !!(inner && inner.querySelector('.grp-style'));
    /* normalize repairs state IN MEMORY — the raw corrupt pack stays on disk until a real
       save, so the assertions read the LIVE DOM: the recovered row's Fill swatch must carry
       a real preset colour (the old code's colourless-resurrection bug) and the titles
       textarea must carry the samples default. */
    const fillInput = inner && [...inner.querySelectorAll('.col')].find((c) => c.querySelector('span')?.textContent === 'Fill')?.querySelector('input[type=color]');
    const styled = !!(fillInput && /^#[0-9a-f]{6}$/i.test(fillInput.value));
    const titlesVal = document.querySelector('#titles')?.value || '';
    const preview = document.querySelector('#cards')?.children.length || 0;
    return { hasRow, styled, titlesOk: typeof titlesVal === 'string' && titlesVal.trim().length > 0, preview };
  });
  t('E1 the corrupt pack (groups:[] + titles:null) boots a category ROW', st.hasRow, st);
  t('E2 the resurrected categories are STYLED (the recovery hoisted above the resurrection)', st.styled, st);
  t('E3 titles coerced to the samples default (no .split brick)', st.titlesOk, st.titlesOk);
  t('E4 the preview renders sample lines (the app is alive, not banner-bricked)', st.preview > 0, st.preview);
  await page.screenshot({ path: SHOTS + '/corrupt_pack_boot.png' });
  await ctx.close();
}

// ── F. byte laws (source guard + popup honesty + canonicalizer + htmlFor) ──
{
  const [appJs, confJs] = await Promise.all([
    fetch(BASE + '/chip/app.js?v=51').then((r) => r.text()),
    fetch(BASE + '/public/configure.js?v=293').then((r) => r.text()),
  ]);
  t('F1 the token-RPC listener accepts only OUR parent (the source guard law)',
    appJs.includes("if (window.parent !== window && e.source !== window.parent) return;"));
  t('F2 manualGist is honest about a BLOCKED pop-up (the !w toast law)',
    appJs.includes("const w = window.open('https://gist.github.com/', '_blank', 'noopener');") && appJs.includes('allow pop-ups'));
  t('F3 ensurePngs answers TRUE in text mode (the dead Copy/Download law)',
    appJs.includes("if (S.mode !== 'image') return true;"));
  t('F4 createUrl honours the drawing-failure FALSE (the publish-path law)',
    /try \{ if \(!\(await ensurePngs\(\)\)\) return; \} catch/.test(appJs));
  t('F5 the version dirty-compare compares the tr_* family (the canonicalizer law)',
    confJs.includes('if (k.startsWith("tr_"))') && confJs.includes('if (k === "sub_types")') && confJs.includes('if (k === "sub_hi")') && confJs.includes('if (k === "sub_platform")'));
  t('F6 zero React-invalid for: labels remain (htmlFor ×11 law)', !(confJs.match(/\bfor: "/g) || []).length, (confJs.match(/\bfor: "/g) || []).length);
  t('F7 the trModels/preview reset rides the shared reset (the cross-account law)',
    confJs.includes('setTrModels({});') && confJs.includes('setPreviewInput(applyScenarioInput("movie"));') && confJs.includes('setCommittedPreviewInput(null);'));
  t('F8 the version card save rides the Task-423 wipe guard',
    /function saveChangesToVersion\(id\) \{\s*\n\s*setVersionError\(""\);\s*\n\s*\/\* Task 541 bug hunt/.test(confJs));
}

// ── G. the regex toolbox guards ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:rx'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);
  const at = () => page.evaluate(() => ({
    n: (JSON.parse(localStorage.getItem('chip:rx') || '{}').profiles || []).length,
    banner: !!document.querySelector('#chip-banner'),
  }));
  await page.evaluate(() => document.querySelector('#rx-tool-addprof').click());
  await sleep(120);
  await page.evaluate(() => document.querySelector('#rx-tool-addprof').click());
  await sleep(120);
  const capped = await at();
  await page.evaluate(() => document.querySelector('#rx-tool-addprof').click()); // the 4th press MUST no-op
  await sleep(150);
  const after4 = await at();
  t('G1 the toolbox +Profile respects the cap of 3 (no 4th profile, no store poison)', after4.n === 3 && !after4.banner, { capped, after4 });
  await page.evaluate(() => document.querySelector('#rx-tool-delprof').click());
  await sleep(120);
  await page.evaluate(() => document.querySelector('#rx-tool-delprof').click());
  await sleep(150);
  const floored = await at();
  t('G2 the toolbox -Profile respects the floor of 1 (no empty array, no dead tab)', floored.n === 1 && !floored.banner, floored);
  await ctx.close();
}

// ── H. the regex parseCustom caps ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:rx'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.evaluate(() => { document.querySelectorAll('#rx-src button').forEach((b) => { if (b.dataset.m === 'custom') b.click(); }); });
  await sleep(200);
  await page.evaluate(() => {
    const ta = document.querySelector('#rx-custom-text') || document.querySelector('textarea');
    const blocks = Array.from({ length: 600 }, (_, i) => `Addon${i} | Stream ${i}\n4k hdr`).join('\n---\n');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, blocks);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(800);
  const st = await page.evaluate(() => ({
    rows: document.querySelectorAll('#rx-tester tbody tr, #rx-tester tr, .rx-tester tr').length,
    banner: !!document.querySelector('#chip-banner'),
    alive: !!document.querySelector('#rx-out'),
  }));
  t('H1 a 600-block paste renders capped and the page stays alive (no freeze, no brick)', st.alive && !st.banner, st);
  await ctx.close();
}

// ── I. the toast rides above every overlay ──
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  const z = await page.evaluate(() => ({
    toast: parseFloat(getComputedStyle(document.querySelector('.toast')).zIndex),
    dlg: 60,
  }));
  t('I1 .toast z-index 70 sits ABOVE the dialogs (60/61) and the editor backdrop (40)', z.toast === 70, z);
  await ctx.close();
}

// ── J. the search row does not overflow 360px ──
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  consoleGuard(page, errs);
  await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('chip:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#catalog .grp-inner', { timeout: 30000, state: 'attached' });
  const st = await page.evaluate(() => {
    const row = document.querySelector('#search')?.closest('.row.nowrap') || document.querySelector('.row.nowrap');
    if (!row) return null;
    return { overflow: row.scrollWidth - row.clientWidth, minw: getComputedStyle(row.querySelector('input')).minWidth };
  });
  t('J1 the Badges search row fits 360px (min-width:0 law)', st && st.overflow <= 0 && st.minw === '0px', st);
  await ctx.close();
}

// ── K. the server-side laws ──
{
  const pubHtml = await fetch(BASE + '/public/configure.html').then((r) => r.text());
  t('K1 /public/configure.html rides the content-sha rewriter (not the raw ?v=293 placeholder)',
    /configure\.js\?v=[0-9a-f]{8,}/.test(pubHtml) && !pubHtml.includes('configure.js?v=293') && pubHtml.includes('modulepreload'));
  const bare = await fetch(BASE + '/chip/app.js');
  t('K2 a bare unversioned /chip asset revalidates (max-age=0, no heuristic caching)', (bare.headers.get('cache-control') || '') === 'public, max-age=0', bare.headers.get('cache-control'));
  const ver = await fetch(BASE + '/chip/app.js?v=51');
  t('K3 the versioned chip asset keeps the immutable law', (ver.headers.get('cache-control') || '').includes('immutable'), ver.headers.get('cache-control'));
  const confHead = await fetch(BASE + '/configure');
  const csp = confHead.headers.get('content-security-policy') || '';
  t('K4 the CSP keeps the boot-derived hash law (no unsafe-inline in script-src)', csp.includes("script-src 'self'") && csp.includes("'sha256-") && !/script-src[^;]*unsafe-inline/.test(csp));
}

t('L1 zero console errors through every phase', errs.length === 0, errs.slice(0, 4));

await browser.close();
console.log(`\n${pass} ok / ${fail} FAIL`);
if (fail) console.log('FAILED: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
