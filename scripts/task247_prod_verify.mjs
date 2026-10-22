#!/usr/bin/env node
// Task 247 — PROD verify (https://ignatiusphoenix-r82q.onrender.com, DB-backed):
//   A. probe account: main(cinewave-only) + 2 versions with DISTINCT sets
//   B. prod assets: manifest (repo VERSION), configure.html's CURRENT buster,
import fs from 'node:fs';

const REPO_VERSION = (() => { try { const src = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'); return (src.match(/const VERSION = '([^']+)'/) || [])[1]; } catch { return null; } })();
//      the served BUNDLE
//   C. THE FIXED SSRF GUARD live — all 16 private-shape refusals return 400
//      (the Task 247 hex-normalized IPv6 fix on the real deployment)
//   D. formatter fail-open live (empty/custom/broken/oversized templates)
//   E. version contracts live: manifests per contract, own-set debugs, main
//      non-stomp, dead-version honest empties
//   F. REAL-CHROMIUM walk on prod: uuid login → Account tab → the expander
//      is COLLAPSED by default (paragraphs hidden) → expands verbatim →
//      re-collapses → the functional card UI intact while collapsed → the
//      GEAR deep link still activates its own version (Task 246 parity kept)
//   G. cleanup: the probe account is deleted
//
// Run: node scripts/task247_prod_verify.mjs

import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task247-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url, opts) => { const r = await fetch(url, { signal: AbortSignal.timeout(170000), ...opts }); return { code: r.status, j: await r.json().catch(() => null) }; };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id);
const MAINSTREAM = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave');
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 20, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? 'on' : 'off';
  return c;
};
const TS = Date.now().toString(36);
const V_A = `v${TS}a247`;   // anime version (the gear-parity walk target)
const V_M = `v${TS}m247`;   // mainstream version (isolation witness)
const V_DEAD = `v${TS}dead247`;
const A_SET = ANIME.slice(0, 3);
const M_SET = MAINSTREAM.slice(0, 3);
const MOVIE = 'tt1375666';

const idsOf = (j) => (Array.isArray(j?.sources) ? j.sources : []).map((x) => x.id).filter(Boolean);
const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));
const dbgUrl = (base, q = '') => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${MOVIE}${q}`;

console.log('══ A. probe account ══');
const mainCfg = mk('u-main', ['cinewave']);
mainCfg.local_versions = [
  { id: V_A, label: 'Anime Walk', createdAt: new Date().toISOString(), config: mk(V_A, A_SET) },
  { id: V_M, label: 'Movies Walk', createdAt: new Date().toISOString(), config: mk(V_M, M_SET) },
];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID}`);

try {
  console.log('══ B. prod assets + bundle markers ══');
  const man = await jget(`${BASE}/manifest.json`);
  // Task 250: version-agnostic per the Task 136 doctrine — assert the served
  // manifest equals the REPO's VERSION constant (a stale deploy or an
  // un-rebased pin both fail; a legitimate bump never breaks the suite).
  t(`prod manifest = repo VERSION (${REPO_VERSION})`, man.j?.version === REPO_VERSION, man.j?.version);
  const html = await (await fetch(`${BASE}/configure`)).text();
  const buster = (html.match(/configure\.js\?v=(\d+)/) || [])[1];
  t(`configure.html serves a buster (v=${buster})`, !!buster, 'none');
  const bundle = await (await fetch(`${BASE}/public/configure.js?v=${buster}`)).text();
  t('the referenced bundle actually serves (200 + non-empty)', bundle.length > 10000, `${bundle.length}B`);
  t('the served BUNDLE carries the "How config versions work" expander', bundle.includes('How config versions work'));
  t('the served BUNDLE keeps all three verbatim paragraph leads', bundle.includes('Each version is a full named snapshot') && bundle.includes('Important when reinstalling') && bundle.includes('Addon installed earlier and its gear lands'));
  t('the served BUNDLE keeps the formatter\'s Task 230 expander', bundle.includes('Template syntax help'));
  t(`registry = ${IDS.length} sources, none of the removed three`, IDS.length >= 60 && !['vidking', 'animezey', 'raflix'].some((x) => IDS.includes(x)), `got ${IDS.length}`);

  console.log('══ C. the FIXED SSRF guard on prod — every private shape refused ══');
  const refusals = [
    ['loopback 127.0.0.1', 'http://127.0.0.1:9/x'],
    ['localhost', 'http://localhost:9/x'],
    ['RFC1918 10.x', 'http://10.0.0.1/x'],
    ['RFC1918 192.168.x', 'http://192.168.1.1/x'],
    ['RFC1918 172.16.x', 'http://172.16.0.1/x'],
    ['AWS metadata 169.254', 'http://169.254.169.254/latest/meta-data/'],
    ['IPv6 ::1', 'http://[::1]:9/x'],
    ['mapped dotted', 'http://[::ffff:127.0.0.1]/x'],
    ['mapped HEX (the Task 247 fix)', 'http://[::ffff:7f00:1]/x'],
    ['mapped hex 10.0.0.1', 'http://[::ffff:a00:1]/x'],
    ['mapped long form', 'http://[0:0:0:0:0:ffff:192.168.1.1]/x'],
    ['NAT64 127.0.0.1', 'http://[64:ff9b::7f00:1]/x'],
    ['NAT64 10.0.0.1', 'http://[64:ff9b::a00:1]/x'],
    ['IPv4-compatible', 'http://[::7f00:1]/x'],
    ['ftp: protocol', 'ftp://example.com/x'],
    ['garbage url', 'not a url'],
  ];
  for (const [name, url] of refusals) {
    const r = await jget(`${BASE}/api/proxy-config?url=${encodeURIComponent(url)}`);
    // 400 = the app's own guard; 403 = Render's edge WAF blocking the literal
    // before the app — both are REFUSALS (the URL is never fetched). The
    // guard's own 400s are proven 16/16 locally (task247_bughunt).
    t(`refuses ${name} (400/403)`, r.code === 400 || r.code === 403, `code=${r.code} ${JSON.stringify(r.j).slice(0, 80)}`);
  }

  console.log('══ D. formatter fail-open on prod ══');
  const pvEmpty = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '', description: '' }) });
  t('empty templates → ok:true native cards', pvEmpty.code === 200 && pvEmpty.j?.ok === true && pvEmpty.j.samples?.length > 0, `code=${pvEmpty.code}`);
  const pvBroken = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '{@@@broken:::[[_{{', description: '{stream.nope{{' }) });
  t('broken templates → 200 fail-open (never 500)', pvBroken.code === 200 && pvBroken.j?.ok === true, `code=${pvBroken.code}`);
  const pvBig = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(25000), description: 'y'.repeat(25000) }) });
  t('oversized templates capped and answered', pvBig.code === 200, `code=${pvBig.code}`);

  console.log('══ E. version contracts + own-set serving on prod ══');
  const dA = await jget(dbgUrl(`${UUID}-${V_A}`));
  const dM = await jget(dbgUrl(`${UUID}-${V_M}`));
  t(`Anime Walk debug = its own set (${A_SET.length})`, dA.j?.sourceCount === A_SET.length && foreign(dA.j, A_SET).length === 0, `got ${dA.j?.sourceCount}, foreign=${foreign(dA.j, A_SET).slice(0, 5).join(',')}`);
  t(`Movies Walk debug = its own set (${M_SET.length})`, dM.j?.sourceCount === M_SET.length && foreign(dM.j, M_SET).length === 0, `got ${dM.j?.sourceCount}, foreign=${foreign(dM.j, M_SET).slice(0, 5).join(',')}`);
  const dMain = await jget(dbgUrl(UUID));
  t('main debug = cinewave-only (non-stomp)', dMain.j?.sourceCount === 1 && foreign(dMain.j, ['cinewave']).length === 0, `got ${dMain.j?.sourceCount}`);
  for (const [vid, label] of [[V_A, 'Anime Walk'], [V_M, 'Movies Walk']]) {
    const m = await jget(`${BASE}/stremio/${UUID}-${vid}/manifest.json`);
    t(`${label} manifest id+name+configURL per contract`, m.j?.id === `community.phoenix.addon.${vid}` && m.j?.name === `PhoeniX ${label}` && typeof m.j?.configURL === 'string' && m.j.configURL.includes(`version=${vid}`),
      JSON.stringify({ id: m.j?.id, name: m.j?.name }));
  }
  const sDead = await jget(`${BASE}/stremio/${UUID}-${V_DEAD}/stream/movie/${MOVIE}.json`);
  const dDead = await jget(dbgUrl(`${UUID}-${V_DEAD}`));
  t('dead version stream = honest empty', sDead.code === 200 && (sDead.j?.streams || []).length === 0, `code=${sDead.code}`);
  t('dead version debug = ghost telemetry', dDead.code === 200 && Number(dDead.j?.sourceCount) === 0 && dDead.j?.debug?.ghost === true, JSON.stringify(dDead.j).slice(0, 100));

  console.log('══ F. REAL-CHROMIUM walk on prod — the collapsed help + gear parity ══');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('  pageerror:', String(e).slice(0, 160)));
    await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    const dlgUser = await page.locator('.dialog input[type="text"], input[type="text"]').first().inputValue().catch(() => '');
    t('login dialog opens with the uuid locked', dlgUser === UUID, `got "${dlgUser}"`);
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(6000);

    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(1200);
    const details = page.locator('details:has(summary:text("How config versions work"))');
    t('Account tab renders the expander', (await details.count()) === 1, `count=${await details.count()}`);
    t('expander COLLAPSED by default on prod', (await details.count()) === 1 && !(await details.first().evaluate((el) => el.open)));
    const bodyCollapsed = await page.evaluate(() => document.body.innerText);
    t('the three paragraph walls are HIDDEN while collapsed', !bodyCollapsed.includes('Each version is a full named snapshot') && !bodyCollapsed.includes('Important when reinstalling') && !bodyCollapsed.includes('Addon installed earlier and its gear lands'));
    let cardUiIntact = true; const missingBtn = [];
    for (const b of ['Copy link', 'Install', 'Rename', 'Delete']) {
      if ((await page.locator(`button:has-text("${b}")`).count()) === 0) { cardUiIntact = false; missingBtn.push(b); }
    }
    t('functional card UI intact while collapsed (Copy link / Install / Rename / Delete)', cardUiIntact, `missing=${missingBtn.join(',')}`);
    await details.first().locator('summary').click();
    await page.waitForTimeout(400);
    const bodyOpen = await page.evaluate(() => document.body.innerText);
    t('expand → all three paragraphs visible verbatim', bodyOpen.includes('Each version is a full named snapshot') && bodyOpen.includes('Important when reinstalling') && bodyOpen.includes('Addon installed earlier and its gear lands'));
    await details.first().locator('summary').click();
    await page.waitForTimeout(300);
    t('re-collapse works on prod', !(await details.first().evaluate((el) => el.open)));

    // Task 246 parity kept: the gear deep link still activates its own version
    const gearUrl = `${BASE}/stremio/${UUID}/configure?version=${V_A}&label=anime-walk`;
    await page.goto(gearUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.locator('.dialog input[type="password"], input[type="password"]').first().fill(PW);
    await page.locator('button:has-text("Load")').first().click();
    await page.waitForTimeout(6000);
    // the gear lands on the dashboard's default tab — the version card, note
    // and expander live on the ACCOUNT tab (same walk as task246_browser_e2e)
    await page.locator('nav button:has-text("Account")').first().click();
    await page.waitForTimeout(1200);
    const bodyText = await page.evaluate(() => document.body.innerText);
    const i0 = bodyText.toUpperCase().indexOf('CONFIG VERSIONS');
    const block = i0 >= 0 ? bodyText.slice(i0, i0 + 4000) : '';
    const cardStart = block.search(new RegExp(`\\nAnime Walk\\n`));
    const cardBlock = cardStart >= 0 ? block.slice(cardStart, cardStart + 900) : '';
    t('gear deep link → "Anime Walk" card shows Activated ✓ (Task 246 parity kept)', /Activated ✓/.test(cardBlock), cardBlock.slice(0, 140).replace(/\n/g, ' '));
    t('the deep-link note names THIS version', (await page.locator('text=Opened from the "Anime Walk" addon').count()) > 0);
    const expanderAfter = page.locator('details:has(summary:text("How config versions work"))');
    t('the expander is STILL collapsed after the gear walk (state never persists open)', (await expanderAfter.count()) === 1 && !(await expanderAfter.first().evaluate((el) => el.open)));
    await context.close();
  } finally {
    await browser.close().catch(() => {});
  }
} finally {
  console.log('══ G. CLEANUP ══');
  const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  });
  t(`probe account deleted (${del.status})`, del.status === 200 || del.status === 404);
}

console.log(`\n═══ task247_prod_verify: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
