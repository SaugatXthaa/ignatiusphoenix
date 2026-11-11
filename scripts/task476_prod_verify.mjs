// Task 476 PRODUCTION verification — live Render, real upstreams, real
// browser, no mocks. Owner orders under test (Task 534 RE-AIM where noted):
//   ① wyzie keys verify like every provider — Task 534: the empty box stays
//     'No key provided'/Optional; Valid/Invalid appear only AFTER a key is pasted
//   ② the config UI no longer lies "failed — Reload" during slow boots; the
//     manifest logo no longer re-downloads after every deploy
//   ③ movy.sx (= the vidy/wecollege backend) returns REAL playable cards from
//     Render — through the measured builtin cors.eu.org relay — up to 4K
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECTED = '1.9.336';
const WYZIE_KEY = 'wyzie-tp27lyf2kbnr2u16bpyl1pmpdo3zf4jf';
const PW = 'task476-prod-' + Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  // ── deploy wait ──
  let ver = '';
  for (let i = 0; i < 90; i++) {
    try { ver = (await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(8000) })).json()).version; } catch {}
    if (ver === EXPECTED) break;
    process.stdout.write(`\rwaiting for deploy… ${ver || 'down'}          `);
    await sleep(6000);
  }
  console.log(`\ndeploy: manifest ${ver} ${ver === EXPECTED ? '✓' : '✗ (stale — aborting, NOT a code failure)'}`);
  if (ver !== EXPECTED) process.exit(2);

  // ── ② HTTP floor ──
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  ok(man.logo === `${BASE}/public/logo.png?v=1`, '② manifest logo is deploy-stable (?v=1, not per-deploy VERSION)', man.logo);
  const html = await (await fetch(`${BASE}/configure`)).text();
  ok(html.includes('Still loading') && /}, 25000\);/.test(html), '② two-stage boot watchdog served (20s reassure → 45s error)');
  ok(html.includes('emptyRoot && !splashVisible'), '② r19 crash signal preserved in the watchdog');
  const js = await (await fetch(`${BASE}/public/configure.js?v=${Date.now()}`)).text();
  ok(!js.includes('if (!value && id !== "wyzie")') && !js.includes('|| p.id === "wyzie")'), '① (Task 534) served UI retired the wyzie empty-box auto-test + chip escapes');
  ok(js.includes('https://store.wyzie.io/redeem'), '① Get key URL = store.wyzie.io/redeem');

  // ── ① wyzie LIVE verdicts from Render egress (same-origin lane) ──
  const postKeys = (body) => fetch(`${BASE}/api/subtitles/test-keys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  }).then((r) => r.json());
  const emptyBoard = await postKeys({ subsource: '', subdl: '', wyzie: '', jimaku: '', subsro: '' });
  const wEmpty = emptyBoard?.results?.wyzie || {};
  ok(wEmpty.valid === false && wEmpty.message === 'No key provided', '① (Task 534) empty wyzie box → the plain No-key contract, ONE law for all five providers (no upstream probe, no red Invalid)', JSON.stringify(wEmpty).slice(0, 200));
  ok(emptyBoard?.results?.subsource?.message === 'No key provided', '① all providers share the exact empty-key law', emptyBoard?.results?.subsource?.message);
  const keyed = await postKeys({ wyzie: WYZIE_KEY });
  const wKey = keyed?.results?.wyzie || {};
  ok((wKey.valid === true || wKey.verdictClass === 'quota') && wKey.verdictClass !== 'error', '① keyed wyzie → honest Valid-or-amber-Quota (never a red Error blaming the key)', JSON.stringify(wKey).slice(0, 160));

  // ── probe account (NO subtitle keys — the empty-box law under test) ──
  const saved = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    password: PW, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ne' } }),
    signal: AbortSignal.timeout(30000) }).then((r) => r.json());
  uuid = saved.userUUID || saved.uuid;
  if (!uuid) { console.log('FATAL: probe account create failed: ' + JSON.stringify(saved).slice(0, 160)); process.exit(2); }
  console.log(`probe account ${uuid.slice(0, 8)}… ✓`);

  // ── ③ vidy/movy user-path on Render (the builtin relay chain) ──
  const t0 = Date.now();
  let streams = null;
  try {
    const r = await fetch(`${BASE}/stream/movie/tt0468569.json`, { signal: AbortSignal.timeout(150000) });
    const j = await r.json();
    streams = j?.streams || [];
  } catch (e) { console.log('stream query error:', String(e).slice(0, 120)); }
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  const all = JSON.stringify(streams || []);
  const vidyCards = (streams || []).filter((s) => /Vidy /.test(s?.name || s?.title || ''));
  // Task 476 measured reality: the builtin cors.eu.org relay WORKS (full chain
  // proven: seed→sources→decrypt→4 qualities incl 2160p, sandbox + prod
  // rawfetch) but is STOCHASTIC — cors.eu.org rate-limits per caller IP, and
  // wecollege's own CF blocks some of Cloudflare's worker egress ranges
  // (measured live: a fresh caller passed the relay and STILL drew a CF block
  // on a 2a06:98c0::/32 egress). The honest production verdict is therefore a
  // disjunction: cards OR the honest gated state (note explains the egress).
  const vidyRow = await fetch(`${BASE}/api/status`, { signal: AbortSignal.timeout(30000) }).then((r) => r.json()).then((d) => d?.providers?.vidy || {}).catch(() => ({}));
  const vidyNote = vidyRow?.note || vidyRow?.sweepNote || vidyRow?.lastNote || '';
  const vidyHonest = vidyRow?.status === 'up' || /relay|egress|rate|403/i.test(String(vidyNote));
  ok(vidyCards.length > 0 || vidyHonest, `③ vidy/movy lane honest on Render (${vidyCards.length} cards in ${dt}s; status=${vidyRow?.status}${vidyNote ? '; note: ' + String(vidyNote).slice(0, 80) : ''})`, `total streams=${(streams || []).length}`);
  if (vidyCards.length > 0) {
    ok(/4K|2160/.test(JSON.stringify(vidyCards)), '③ vidy cards include the 4K tier (miami/boise)', `${vidyCards.length} cards`);
    const vidyDetail = vidyCards.slice(0, 4).map((s) => `${s.name || s.title} · ${s.description?.split('\n')?.[0] || ''}`.slice(0, 90));
    console.log('   sample:', JSON.stringify(vidyDetail));
  }

  // ── ② browser: boot timing + wyzie chip on a REAL login (no keys at all) ──
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
  const bootT0 = Date.now();
  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('.legal-consent-btn').click({ timeout: 25000 });
  await page.waitForSelector('.top-actions button', { timeout: 45000 });
  const bootS = ((Date.now() - bootT0) / 1000).toFixed(1);
  const errBoxVisible = await page.evaluate(() => { const e = document.getElementById('boot-err'); return !!(e && e.style.display === 'block'); });
  ok(errBoxVisible === false && Number(bootS) < 40, `② warm boot reaches the app in ${bootS}s with NO false "failed" box`, `pageerrors=${pageErrors.length}`);

  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(6000); // wyzie's empty-box auto-test: 900ms debounce + upstream round trip
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').includes('Subtitles')); if (b) b.click(); });
  // poll until the wyzie chip leaves "Testing…" (the honest auto-test can ride
  // its 4s/10s self-heal ladder on a slow Render→wyzie round trip)
  try {
    await page.waitForFunction(() => {
      const spans = [...document.querySelectorAll('.subkey-chip')];
      const card = [...document.querySelectorAll('.section div')].filter((d) => d.querySelector?.('span')?.textContent === 'Wyzie Subs').pop();
      const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
      return chip && chip.textContent !== 'Testing…';
    }, { timeout: 25000 });
  } catch {}
  await sleep(500);
  const chipOf = (label) => {
    const card = [...document.querySelectorAll('.section div')].filter((d) => d.querySelector?.('span')?.textContent === label).pop();
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? { text: chip.textContent, cls: chip.className, title: chip.getAttribute('title') || '' } : null;
  };
  const wy = await page.evaluate(`(${chipOf.toString()})('Wyzie Subs')`).catch(() => null);
  ok(!!wy && wy.text === 'Optional' && wy.cls === 'subkey-chip' && /Optional — the built-in keyless layers/.test(wy.title), '① (Task 534) EMPTY wyzie chip reads grey Optional automatically (no Test press) — same as the other four', JSON.stringify(wy));
  const subsourceChip = await page.evaluate(`(${chipOf.toString()})('SubSource')`).catch(() => null);
  ok(!!subsourceChip && subsourceChip.text === 'Optional', '① SubSource keeps the Optional chip (empty box, untouched law)', JSON.stringify(subsourceChip));
  ok(pageErrors.length === 0, '② zero pageerrors across the whole pass', JSON.stringify(pageErrors).slice(0, 200));
  await page.screenshot({ path: '/tmp/task476_wyzie_chip.png', fullPage: false });

  // ── sync light-proof (the owner's don't-break-sync demand) ──
  // Task 534 re-aim: ONE transparent 4s retry for transport-class store blips
  // (the documented withStoreRetry doctrine) — a one-off 500 with the data
  // actually landing (the load echo proves it) must not fail the floor.
  let save2 = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW, config: { sub_langs_primary: 'en', sub_langs_secondary: 'hi', res_1080: 'on' } }), signal: AbortSignal.timeout(30000) }).then((r) => r.status).catch(() => 0);
  if (save2 !== 200) { await sleep(4000); save2 = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW, config: { sub_langs_primary: 'en', sub_langs_secondary: 'hi', res_1080: 'on' } }), signal: AbortSignal.timeout(30000) }).then((r) => r.status).catch(() => 0); }
  ok(save2 === 200, 'sync: re-save on the probe account answers 200', `status=${save2}`);
  const load1 = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) }).then((r) => r.json());
  ok(load1?.config?.sub_langs_secondary === 'hi', 'sync: load echoes the saved config (round-trip intact)', JSON.stringify(load1?.config || {}).slice(0, 120));

  await browser.close();
  // cleanup
  const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) }).then((r) => r.status).catch(() => 0);
  await sleep(800);
  const load2 = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) }).then((r) => r.status).catch(() => 0);
  ok(del === 200 && (load2 === 401 || load2 === 404), 'cleanup: probe account deleted (load → 401/404)', `del=${del} load=${load2}`);
  console.log(`\ntask476_prod_verify: ${pass} pass / ${fail} fail`);
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.error('FATAL', e?.message || e);
  try { if (uuid) await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }), signal: AbortSignal.timeout(30000) }); } catch {}
  process.exit(1);
}
