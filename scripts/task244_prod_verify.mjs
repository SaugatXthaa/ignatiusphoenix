#!/usr/bin/env node
// Task 244 — PROD verify: MULTIPLE config versions with DIFFERENT settings,
// installed and exercised the way the user demanded ("try yourself with
// creating multiple version config and try yourself with different setting
// and everything to verify it works"). Plus the Task 244 contracts on live:
// clean install URLs, the manifest url endpoint advertisement, the bare-vid
// form, and the request trace.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task244-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url) => { const r = await fetch(url); return { code: r.status, j: await r.json().catch(() => null) }; };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const MAINSTREAM_MOVIES = REG.filter((p) => !p.animeOnly && !p.tags?.includes('Anime')).map((p) => p.id).slice(0, 9);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 45, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const TS = Date.now().toString(36);
const V_ANIME = `v${TS}p244a`;
const V_MOVIES = `v${TS}p244m`;
const V_ALLON = `v${TS}p244x`;
const MOVIE = 'tt1375666'; // Inception

console.log('══ A. probe account: main=all-on + THREE versions with DIFFERENT settings ══');
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_ANIME, label: 'Anime Only', createdAt: new Date().toISOString(), config: mk(V_ANIME, ANIME) },
  { id: V_MOVIES, label: 'Movies Only', createdAt: new Date().toISOString(), config: mk(V_MOVIES, MAINSTREAM_MOVIES) },
  { id: V_ALLON, label: 'All On Copy', createdAt: new Date().toISOString(), config: mk(V_ALLON, IDS) },
];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID}`);
console.log(`  anime=${V_ANIME} (${ANIME.length} sources) | movies=${V_MOVIES} (${MAINSTREAM_MOVIES.length}) | allon=${V_ALLON} (${IDS.length})`);

const dbg = async (path) => {
  const r = await jget(`${BASE}${path}`);
  return { code: r.code, sourceCount: r.j && (r.j.sourceCount ?? (r.j.debug && r.j.debug.sourceCount)), cards: r.j && Array.isArray(r.j.streams) ? r.j.streams.length : null, j: r.j };
};

console.log('══ B. each version manifest: identity + THE url ENDPOINT ADVERTISEMENT ══');
for (const [label, vid] of [['Anime Only', V_ANIME], ['Movies Only', V_MOVIES], ['All On Copy', V_ALLON]]) {
  const m = await jget(`${BASE}/stremio/${UUID}-${vid}/manifest.json`);
  t(`${label}: id carries the version`, m.j?.id === `community.phoenix.addon.${vid}`, m.j?.id);
  t(`${label}: name = "PhoeniX ${label}"`, m.j?.name === `PhoeniX ${label}`, m.j?.name);
  t(`${label}: url = ITS OWN base (Task 244 endpoint advertisement)`, m.j?.url === `${BASE}/stremio/${UUID}-${vid}`, m.j?.url);
}
const manMain = await jget(`${BASE}/stremio/${UUID}/manifest.json`);
t('main account: url = the account base', manMain.j?.url === `${BASE}/stremio/${UUID}`, manMain.j?.url);
t('main account: id = the main identity', manMain.j?.id === 'community.phoenix.addon', manMain.j?.id);

console.log('══ C. each version stream: ISOLATION (each serves ONLY its own set) ══');
{
  const a = await dbg(`/stremio/${UUID}-${V_ANIME}/debug/stream?type=movie&id=${MOVIE}`);
  t('Anime Only: sourceCount = 7', a.sourceCount === ANIME.length, `got ${a.sourceCount}`);
  const m = await dbg(`/stremio/${UUID}-${V_MOVIES}/debug/stream?type=movie&id=${MOVIE}`);
  t('Movies Only: sourceCount = 9', m.sourceCount === MAINSTREAM_MOVIES.length, `got ${m.sourceCount}`);
  const x = await dbg(`/stremio/${UUID}-${V_ALLON}/debug/stream?type=movie&id=${MOVIE}`);
  t('All On Copy: sourceCount = all', x.sourceCount === IDS.length, `got ${x.sourceCount}`);
  const main = await dbg(`/stremio/${UUID}/debug/stream?type=movie&id=${MOVIE}`);
  t('main: sourceCount = all (untouched by versions)', main.sourceCount === IDS.length, `got ${main.sourceCount}`);
  // real stream routes: the anime version must not leak movie sources on Inception
  const s = await jget(`${BASE}/stremio/${UUID}-${V_ANIME}/stream/movie/${MOVIE}.json`);
  const blob = JSON.stringify(s.j?.streams || []);
  t('Anime Only real stream: NO mainstream cards', !(blob.includes('CineWave') || blob.includes('4KHDHub') || blob.includes('Stellar')), `cards=${(s.j?.streams || []).length}`);
}

console.log('══ D. the BARE version-sid form (Task 244 hole) ══');
{
  const a = await dbg(`/${V_ANIME}/debug/stream?type=movie&id=${MOVIE}`);
  t('bare anime version sid: sourceCount = 7 (own set)', a.sourceCount === ANIME.length, `got ${a.sourceCount}`);
  const m = await dbg(`/${V_MOVIES}/debug/stream?type=movie&id=${MOVIE}`);
  t('bare movies version sid: sourceCount = 9', m.sourceCount === MAINSTREAM_MOVIES.length, `got ${m.sourceCount}`);
  const ghost = `v${(Date.now() - 60000).toString(36)}gh${Math.random().toString(36).slice(2, 4)}`;
  const g = await jget(`${BASE}/${ghost}/stream/movie/${MOVIE}.json`);
  t('bare unknown-owner version sid: honest empties', (g.j?.streams || []).length === 0, `cards=${(g.j?.streams || []).length}`);
}

console.log('══ E. real Chromium: dashboard renders + the trace-aware card ══');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${BASE}/stremio/${UUID}/configure`, { waitUntil: 'networkidle', timeout: 60000 });
  // React mounts after domcontentloaded — wait for a real widget, not the raw shell
  await page.waitForSelector('input[type="password"], nav, button', { timeout: 25000 }).catch(() => {});
  t('dashboard shell loads', (((await page.textContent('body')) || '').length) > 200);
  // the uuid-scoped deep link auto-opens the Load Saved Configuration dialog —
  // wait for it explicitly, then complete the password login
  await page.waitForSelector('input[type="password"]', { timeout: 20000 }).catch(() => {});
  await page.fill('input[type="password"]', PW).catch(() => {});
  await page.click('button:has-text("Load")').catch(() => {});
  // wait until the Snapshots section (the logged-in version cards) renders
  // after login the dashboard lands on Overview — the version cards live in
  // the Account tab: navigate there, THEN wait for the Snapshots section
  await page.click('nav >> text=Account').catch(async () => {
    await page.click('text=Account').catch(() => {});
  });
  await page.waitForFunction(() => document.body && document.body.textContent.includes('Snapshots'), { timeout: 25000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const body2 = await page.textContent('body');
  t('Anime Only card present', (body2 || '').includes('Anime Only'));
  t('Movies Only card present', (body2 || '').includes('Movies Only'));
  t('the connection line renders (any honest state)', (body2 || '').includes('Only this dashboard used this version') || (body2 || '').includes('App re-fetched this version') || (body2 || '').includes('App requested streams') || (body2 || '').includes('No connection from your app yet') || (body2 || '').includes('App last connected'), 'trace-aware line');
  t('Diagnose link present', (body2 || '').includes('Diagnose'));
} finally { await browser.close(); }

console.log('══ F. the request trace on live (app vs browser) ══');
{
  // a curl-class hit (python-requests UA is app-ish? no — curl matches the app regex; use a REAL app UA)
  await fetch(`${BASE}/stremio/${UUID}-${V_ANIME}/debug/stream?type=movie&id=${MOVIE}`, { headers: { 'User-Agent': 'Nuvio/2.1 (iOS)' } });
  const hints = await jget(`${BASE}/api/install-hints/${UUID}`);
  const ev = hints.j?.trace?.[V_ANIME] || [];
  const appEv = ev.filter((e) => e.app);
  t('trace records the Nuvio-UA request as app', appEv.length >= 1, JSON.stringify(ev.slice(-2)));
  const browserEv = ev.filter((e) => !e.app);
  t('trace records browser (Chromium) requests as non-app', browserEv.length >= 1, `n=${ev.length}`);
}

console.log('══ G. cleanup ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
});
t('probe account deleted', del.status === 200 || del.status === 404, `code ${del.status}`);

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
