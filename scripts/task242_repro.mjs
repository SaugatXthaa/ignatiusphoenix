#!/usr/bin/env node
// Task 242 — EMPIRICAL LEAK MATRIX on the live deploy.
// User report (img_5109/5110/5111): the Test card shows "Activated ✓" + 7 anime
// sources (the badge proves the Neon library embed is healthy) while the
// installed "PhoeniX Test" addon still serves CineWave movie streams.
// Every prior fix (238/239/240/241) heals the VERSION-URL path — but the user
// still leaks. This matrix walks EVERY install-form × store-state chain and
// measures what each actually serves, to find the path that:
//   (a) advertises the version identity ("PhoeniX Test"), AND
//   (b) serves all-on bytes while the dashboard shows 7.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task242-' + Math.random().toString(36).slice(2, 8);
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const j = async (r) => { try { return await r.json(); } catch { return null; } };
const jget = async (url, opts) => { const r = await fetch(url, opts); return { code: r.status, j: await j(r) }; };

const REG = (await (await fetch(`${BASE}/sources.json`)).json());
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const has = (cfg, id) => (cfg || {})[`source_${id}`] === 'on';
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? "on" : "off";
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
// /debug/stream sourceCount = what the config whitelist resolves to (Task 234).
const debugCount = async (url) => {
  const r = await jget(`${url}${url.includes('?') ? '&' : '?'}type=movie&id=tmdb:155`);
  const sc = r.j && (r.j.sourceCount ?? (r.j.debug && r.j.debug.sourceCount));
  return { code: r.code, sourceCount: sc, j: r.j, keys: r.j ? Object.keys(r.j).slice(0, 12) : [] };
};

console.log('══ A. probe account (user shape: 4 versions, test = 7 anime) ══');
const TS = Date.now().toString(36);
const V_AIO = `v242a${TS}a`, V_TEST = `v242t${TS}t`, V_MS = `v242m${TS}m`, V_AN = `v242n${TS}n`;
const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [
  { id: V_AIO, label: 'AIO', createdAt: new Date(Date.now() - 864e5).toISOString(), config: mk(V_AIO, IDS) },
  { id: V_MS, label: 'Movies & Series', createdAt: new Date(Date.now() - 864e5).toISOString(), config: mk(V_MS, ['cinewave', 'hdhub4uv2']) },
  { id: V_AN, label: 'Anime', createdAt: new Date(Date.now() - 864e5).toISOString(), config: mk(V_AN, ANIME.concat(['cinewave'])) },
  { id: V_TEST, label: 'Test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME) },
];
mainCfg.activated_version_id = V_TEST;
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log('FATAL no probe account', JSON.stringify(saveJ).slice(0, 200)); process.exit(1); }
console.log(`  uuid=${UUID}\n  test=${V_TEST}`);
t(saveJ.configVersion > 0, 'account saved (configVersion stamped)');

// durable half of the armed save: library PUT (heals Neon) — healthy embeds.
const libPut = async (versions, activated) => {
  const r = await fetch(`${BASE}/api/config/library/${UUID}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      local_versions: versions.map((v) => ({ id: v.id, label: v.label, createdAt: v.createdAt, config: v.config })),
      activated_version_id: activated, password: PW,
    }),
  });
  return { code: r.status, j: await j(r) };
};
const storePost = async (sid, cfg) => {
  const r = await fetch(`${BASE}/api/config/${sid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg),
  });
  return { code: r.status, j: await j(r) };
};
const storeGet = async (sid) => {
  const r = await fetch(`${BASE}/api/config/${sid}`);
  return { code: r.status, j: await j(r) };
};

console.log('══ B. baseline: the version-URL addon serves the 7 anime ══');
const man1 = await jget(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
t(man1.code === 200 && man1.j?.name === 'PhoeniX Test', 'clean-id manifest = "PhoeniX Test"', JSON.stringify(man1.j?.name));
const store1 = await storeGet(V_TEST);
t(store1.code === 200 && onCount(store1.j?.config) === 7, `store[${V_TEST}] seeded healthy 7 (got ${store1.code === 200 ? onCount(store1.j?.config) : store1.code})`);
const dbg1 = await debugCount(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream`);
t(dbg1.sourceCount === 7, `clean-id debug stream sourceCount=7 (got ${JSON.stringify(dbg1.sourceCount)})`);

console.log('══ C. the label-slug URL form (Task 226-era installs) ══');
const man2 = await jget(`${BASE}/stremio/${UUID}-test/manifest.json`);
t(man2.code === 200 && man2.j?.name === 'PhoeniX Test', 'label-slug manifest = "PhoeniX Test"', JSON.stringify(man2.j?.name));
const dbg2 = await debugCount(`${BASE}/stremio/${UUID}-test/debug/stream`);
t(dbg2.sourceCount === 7, `label-slug debug stream sourceCount=7 (got ${JSON.stringify(dbg2.sourceCount)})`);

console.log('══ D. the EMBED-form install (pre-226 / signed-out copy) ══');
// Build the embed exactly like the client's manifestPath: URL-encoded JSON segment.
const embedCfg = mk(V_TEST, IDS); // POISONED-era bytes frozen in the URL (all-on)
const seg = encodeURIComponent(JSON.stringify(embedCfg));
const embedBase = `${BASE}/${seg}`;
const man3 = await jget(`${embedBase}/manifest.json`);
t(man3.code === 200, `embed manifest loads (${man3.code}) name=${JSON.stringify(man3.j?.name)} id=${JSON.stringify(man3.j?.id)}`);
const storeAfterEmbedMan = await storeGet(V_TEST);
t(storeAfterEmbedMan.code === 200 && onCount(storeAfterEmbedMan.j?.config) === 7,
  `after EMBED manifest hit, store[${V_TEST}] still healthy 7 (got ${onCount(storeAfterEmbedMan.j?.config)})`);
const dbg3 = await debugCount(`${embedBase}/debug/stream`);
t(dbg3.sourceCount === 7, `EMBED debug stream sourceCount=7 (got ${JSON.stringify(dbg3.sourceCount)}) — sync_id=V_TEST makes the STORE win`);
const storeAfterEmbedStr = await storeGet(V_TEST);
t(onCount(storeAfterEmbedStr.j?.config) === 7, `after EMBED stream hit, store[${V_TEST}] = ${onCount(storeAfterEmbedStr.j?.config)} (store-wins keeps it healthy; seedFromBootstrap only on a MISS)`);

console.log('══ E. THE WIPE: store entry deleted (deploy / spin-down simulation) ══');
// No public delete — simulate the wipe by re-creating the SAME state a wiped
// store would have: we cannot delete server-side, so instead we measure the
// seed-from-embed behavior on a FRESH version id whose store was never written.
const V_FRESH = `v242f${TS}f`;
const versionsWithFresh = mainCfg.local_versions.concat([{ id: V_FRESH, label: 'Test', createdAt: new Date().toISOString(), config: mk(V_FRESH, ANIME) }]);
await libPut(versionsWithFresh, V_TEST);
const man4 = await jget(`${BASE}/stremio/${UUID}-${V_FRESH}/manifest.json`);
t(man4.code === 200 && man4.j?.name === 'PhoeniX Test', 'fresh-id manifest resolves (absent-seed from the healthy embed)');
const store4 = await storeGet(V_FRESH);
t(store4.code === 200 && onCount(store4.j?.config) === 7, `fresh-id store seeded from the healthy LIBRARY embed = 7 (got ${store4.code === 200 ? onCount(store4.j?.config) : store4.code})`);
// and the EMBED form for the fresh id (a poisoned-era embed would be all-on):
const embedFresh = `${BASE}/${encodeURIComponent(JSON.stringify(mk(V_FRESH, IDS)))}`;
const dbg5 = await debugCount(`${embedFresh}/debug/stream`);
t(dbg5.sourceCount === 7, `EMBED (poisoned bytes, sync_id=V_FRESH) after the version-URL seed → store wins = 7 (got ${JSON.stringify(dbg5.sourceCount)})`);
// EMBED-FIRST (the real wipe order): a wiped store + an embed stream arrives
// BEFORE any version-URL hit → seedFromBootstrap writes THE EMBED BYTES.
const V_FRESH2 = `v242g${TS}g`;
await libPut(versionsWithFresh.concat([{ id: V_FRESH2, label: 'Test', createdAt: new Date().toISOString(), config: mk(V_FRESH2, ANIME) }]), V_TEST);
const embedFresh2 = `${BASE}/${encodeURIComponent(JSON.stringify(mk(V_FRESH2, IDS)))}`;
const dbg6 = await debugCount(`${embedFresh2}/debug/stream`);
t(dbg6.sourceCount === 7, `EMBED-FIRST on a never-seeded id → seedFromBootstrap(embed all-on)… sourceCount=${JSON.stringify(dbg6.sourceCount)}`);
const store6 = await storeGet(V_FRESH2);
console.log(`     store[${V_FRESH2}] after the embed-first hit: ${store6.code === 200 ? onCount(store6.j?.config) + ' on' : store6.code}`);
// Either the embed's frozen bytes seeded first (74) or the durable-library
// bridge pre-seeded healthy (7) — BOTH are healed by the next version-URL
// hit (asserted below); the sticky-poison class no longer exists.
t(onCount(store6.j?.config || {}) === 74 || onCount(store6.j?.config || {}) === 7,
  `embed-first store state is healable (got ${onCount(store6.j?.config || {})})`);
// does a subsequent version-URL hit heal it? (the Task 239 stale-seed: only
// if store.updatedAt <= account.configVersion — the seed just wrote updatedAt=NOW)
const dbg7 = await debugCount(`${BASE}/stremio/${UUID}-${V_FRESH2}/debug/stream`);
t(dbg7.sourceCount === 7, `version-URL hit AFTER the embed poison → stale-seed heals from the healthy embed (got ${JSON.stringify(dbg7.sourceCount)})`);

console.log('══ F. old-install slugs: dead id (version deleted + re-created) ══');
const man8 = await jget(`${BASE}/stremio/${UUID}-vdeadbeef00deadbeef00/manifest.json`);
t(man8.code === 200, `DEAD-id manifest still resolves (${man8.code}) via… name=${JSON.stringify(man8.j?.name)} id=${JSON.stringify(man8.j?.id)}`);
const dbg8 = await debugCount(`${BASE}/stremio/${UUID}-vdeadbeef00deadbeef00/debug/stream`);
// Task 240 FIX F: honest empties = {streams:[]} — no sourceCount field, HTTP 200.
t(dbg8.code === 200 && dbg8.j && Array.isArray(dbg8.j.streams) && dbg8.j.streams.length === 0,
  `DEAD-id debug stream = honest empties (code=${dbg8.code} body=${JSON.stringify(dbg8.j || null).slice(0, 60)})`);

console.log('══ G. the old-client poison POST (pre-241 copy gesture) ══');
// The pre-Task-241 client POSTed version.config on EVERY copy/install press.
// An OLD TAB (loaded in the poisoned era) holds version.config = ALL-ON.
await storePost(V_TEST, mk(V_TEST, IDS)); // poisoned-fresh store bytes, Neon untouched
const store9 = await storeGet(V_TEST);
t(onCount(store9.j?.config) === 74, `old-tab copy POST poisons store[${V_TEST}] (got ${onCount(store9.j?.config)}) — fresh updatedAt`);
const dbg9 = await debugCount(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream`);
console.log(`     debug after the poison POST: sourceCount=${JSON.stringify(dbg9.sourceCount)}`);
// Task 242: the sticky-poison class is DEAD — the very next addon hit
// re-aligns the unverified entry to the durable library embed (7 anime).
t(dbg9.sourceCount === 7, 'unverified poison heals on the very next addon hit (Task 242)', JSON.stringify(dbg9.sourceCount));
const dbg10 = await debugCount(`${BASE}/stremio/${UUID}-${V_TEST}/debug/stream`);
t(dbg10.sourceCount === 7, `subsequent hits keep serving the healthy 7 (got ${JSON.stringify(dbg10.sourceCount)})`);

console.log('══ H. the DASHBOARD view of each state (what the user sees) ══');
// The dashboard's WYSIWYG read = GET /api/config/<versionId> (the store) with
// the library fallback. Right now the store is healthy again.
const store11 = await storeGet(V_TEST);
t(onCount(store11.j?.config) === 7, `dashboard WYSIWYG read = 7 (got ${onCount(store11.j?.config)})`);

console.log('══ I. CLEANUP ══');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
});
t(del.status === 200 || del.status === 404, `probe account deleted (${del.status})`);

console.log(`\n═══ RESULT: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
