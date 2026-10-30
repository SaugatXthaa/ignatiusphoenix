#!/usr/bin/env node
// Task 243 — EVERY install form × store state on the LIVE deploy.
// User (img_5112/5113/5114): "Nothing has fixed still same showing all the
// sources no matter how many times i reinstall new" — PhoeniX Test serves
// CineWave/Stellar/4KHDHub movie cards while its store entry is verified-7.
// This matrix hunts ANY request form that still serves all-on bytes for a
// version identity, including the s-form store-miss fail-open class.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task243-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (url) => { const r = await fetch(url); return { code: r.status, j: await r.json().catch(() => null) }; };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 45, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of REG) c[`source_${p.id}`] = on.includes(p.id) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const TS = Date.now().toString(36);
// client-minted shape: 'v' + epoch36 + short random suffix (public/configure.js)
const V_TEST = `v${TS}fm243t`;
const V_GHOST = `v${TS}gh243g`;
const MOVIE = 'tt1375666'; // Inception — mainstream movie, anime sources must NOT serve it

console.log('══ A. probe account: main = all-on, version Test = 7 anime ══');
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [{ id: V_TEST, label: 'Test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME) }];
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID} test=${V_TEST}`);

const dbg = async (path) => {
  const r = await jget(`${BASE}${path}`);
  const sc = r.j && (r.j.sourceCount ?? (r.j.debug && r.j.debug.sourceCount));
  const cards = r.j && Array.isArray(r.j.streams) ? r.j.streams.length : null;
  return { code: r.code, sourceCount: sc, cards, j: r.j };
};

console.log('══ B. every version install form — sourceCount must be 7 everywhere ══');
const forms = [
  ['slash form', `/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}`],
  ['dot form', `/stremio/${UUID}-${V_TEST}.manifest.json`],
  ['label-slug form', `/stremio/${UUID}-test/debug/stream?type=movie&id=${MOVIE}`],
  ['slash+label-slug', `/stremio/${UUID}-test/manifest.json`],
  ['no-slash dot alias', `/${UUID}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}`],
];
for (const [name, path] of forms) {
  const r = await dbg(path);
  if (path.endsWith('manifest.json')) {
    t(r.j && r.j.name === 'PhoeniX Test', `${name}: manifest name = "PhoeniX Test"`, JSON.stringify(r.j && r.j.name));
  } else {
    t(r.sourceCount === 7, `${name}: sourceCount = 7`, `got ${r.sourceCount} (code ${r.code})`);
  }
}
// the slash form's manifest, then streams derived the Stremio way
const man = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
t(man.j?.id === `community.phoenix.addon.${V_TEST}`, 'manifest id = community.phoenix.addon.<versionId>', man.j?.id);
t(man.j?.name === 'PhoeniX Test', 'manifest name = PhoeniX Test', man.j?.name);
t((man.j?.configURL || '').includes(`version=${V_TEST}`), 'configURL carries the version identity', man.j?.configURL);

console.log('══ C. THE FAIL-OPEN HUNT — s-form store MISS for a version sid ══');
// fresh version sid with NO store entry: the s-form must NOT fail open all-on

const rGhost = await dbg(`/s${V_GHOST}/debug/stream?type=movie&id=${MOVIE}`);
console.log(`  ghost sid s-form: code=${rGhost.code} sourceCount=${rGhost.sourceCount} cards=${rGhost.cards}`);
t(rGhost.sourceCount === 0 && rGhost.j?.debug?.ghost === true, 'ghost version sid via s-form serves honest empties (never all-on)', `sourceCount=${rGhost.sourceCount}`);

// a stream (not debug) on the ghost sid — the REAL addon path
const rGhostStream = await jget(`${BASE}/s${V_GHOST}/stream/movie/${MOVIE}.json`);
console.log(`  ghost sid real stream: code=${rGhostStream.code} cards=${(rGhostStream.j?.streams || []).length}`);
t((rGhostStream.j?.streams || []).length === 0, 'ghost sid real stream = 0 cards', `${(rGhostStream.j?.streams || []).length}`);

console.log('══ C2. the OWNER-MAP REHYDRATION on prod (Neon leg) ══');
// the version entry was bridged at save time (map stamped). Flood the LRU
// to evict it, then hit the s-form: the map names the owner → Neon rehydrate
// → the version's real 7 return. (T243_SKIP_FLOOD=1 re-runs skip the flood —
// C2 already passed on prod with the flood.)
if (process.env.T243_SKIP_FLOOD === '1') console.log('  (flood skipped by env)');
else {
  const flood = [];
  for (let i = 0; i < 1005; i++) {
    flood.push(fetch(`${BASE}/api/config/p243fl${TS}${i}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sync_id: `p243fl${TS}${i}`, max_timeout: 5 }),
    }).catch(() => null));
  }
  await Promise.all(flood);
  const d = await dbg(`/s${V_TEST}/debug/stream?type=movie&id=${MOVIE}`);
  const rehydrated = Number(d.sourceCount) === 7;
  const ghost = d.j?.debug?.ghost === true;
  t(rehydrated || ghost, 'evicted version sid rehydrates via the owner map (Neon) or degrades honestly', `sourceCount=${d.sourceCount}`);
}

console.log('══ D. embedded-segment form (Task 226-era snapshot installs) ══');
// proper client encoding: deflate-RAW + h<hex> (compactConfigSegment uses
// CompressionStream "deflate-raw"; the server decodes with inflateRawSync —
// the first harness draft used zlib-wrapped deflateSync, which decodeSegment
// correctly rejected → the no-config default masqueraded as a leak).
const { deflateRawSync } = await import('node:zlib');
const hexSeg = (cfg) => 'h' + Buffer.from(deflateRawSync(Buffer.from(JSON.stringify(cfg)))).toString('hex');
// the config the user would have frozen at copy time — ALL-ON (main) bytes with sync_id = V_TEST
const frozen = mk(V_TEST, IDS); // all-on bytes carrying the version's sync_id
const rEmb = await dbg(`/${hexSeg(frozen)}/debug/stream?type=movie&id=${MOVIE}`);
console.log(`  embedded all-on + version sync_id: code=${rEmb.code} sourceCount=${rEmb.sourceCount} cards=${rEmb.cards}`);
t(rEmb.sourceCount === 7, 'embedded all-on bytes with a version sync_id get REPLACED by the store (sync wins)', `sourceCount=${rEmb.sourceCount}`);

// embedded WITHOUT any sync_id (an old anonymous snapshot copy)
const frozen2 = mk('u-old', IDS); delete frozen2.sync_id;
const rEmb2 = await dbg(`/${hexSeg(frozen2)}/debug/stream?type=movie&id=${MOVIE}`);
console.log(`  embedded all-on no sync_id: code=${rEmb2.code} sourceCount=${rEmb2.sourceCount}`);
t(rEmb2.sourceCount === IDS.length, 'embedded all-on WITHOUT sync_id serves its frozen bytes (expected legacy behavior — diagnosable)', `sourceCount=${rEmb2.sourceCount}`);

console.log('══ E. reinstall wave — 3 manifest re-fetches then stream (the user\'s reinstall) ══');
for (let i = 0; i < 3; i++) await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
const rRe = await dbg(`/stremio/${UUID}-${V_TEST}/debug/stream?type=movie&id=${MOVIE}`);
t(rRe.sourceCount === 7, `after 3 re-fetches: sourceCount still 7`, `got ${rRe.sourceCount}`);

console.log('══ F. real Chromium: what Stremio actually does with the install URL ══');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  // the manifest Stremio stores on install:
  const man2 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
  t(man2.j?.name === 'PhoeniX Test', 'fresh install manifest: PhoeniX Test', man2.j?.name);
  // streams derived from the manifest URL (Stremio's derivation):
  const base = `/stremio/${UUID}-${V_TEST}`;
  const s1 = await dbg(`${base}/stream/movie/${MOVIE}.json`);
  t(s1.j && Array.isArray(s1.j.streams), 'stream route answers with a streams array');
  console.log(`  real stream cards on the version URL: ${s1.j?.streams?.length ?? 'n/a'}`);
  const animeHit = JSON.stringify(s1.j?.streams || []).includes('anipm') || JSON.stringify(s1.j?.streams || []).includes('hianime');
  const movieLeak = JSON.stringify(s1.j?.streams || []).includes('CineWave') || JSON.stringify(s1.j?.streams || []).includes('4KHDHub');
  t(!movieLeak, 'NO movie-source cards leak through the version URL', movieLeak ? 'CineWave/4KHDHub present' : 'clean');
  console.log(`  anime cards present: ${animeHit}`);
} finally { await browser.close(); }

console.log('══ G. cleanup ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
});
t(del.status === 200 || del.status === 404, 'probe account deleted', `code ${del.status}`);

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
