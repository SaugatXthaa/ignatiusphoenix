#!/usr/bin/env node
// Task 242 — focused diagnostic: where do the version embeds' source keys die?
// Path: save (Neon) → sync-store account entry → resolveAccountVersion → seed.
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const PW = 'task242d-' + Math.random().toString(36).slice(2, 8);
const j = async (r) => { try { return await r.json(); } catch { return null; } };

const REG = await (await fetch(`${BASE}/sources.json`)).json();
const IDS = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mk = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of IDS) c[`source_${p}`] = on.includes(p) ? "on" : "off";
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};
const TS = Date.now().toString(36);
const V_TEST = `v242d${TS}t`;

const mainCfg = mk('u-main', IDS);
mainCfg.local_versions = [{ id: V_TEST, label: 'Test', createdAt: new Date().toISOString(), config: mk(V_TEST, ANIME) }];
mainCfg.activated_version_id = V_TEST;

console.log('── 1. save ──');
const saveR = await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ config: mainCfg, password: PW }),
});
const saveJ = await j(saveR);
console.log('save:', saveR.status, 'uuid=', saveJ && saveJ.userUUID, 'configVersion=', saveJ && saveJ.configVersion);
const UUID = saveJ.userUUID;

console.log('── 2. store POST (the armed-save store half) ──');
const sp = await fetch(`${BASE}/api/config/${V_TEST}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mk(V_TEST, ANIME)),
});
console.log('store POST:', sp.status, JSON.stringify(await j(sp)).slice(0, 120));

console.log('── 3. version-URL manifest hit (the app install) ──');
const man = await fetch(`${BASE}/stremio/${UUID}-${V_TEST}/manifest.json`);
const manJ = await j(man);
console.log('manifest:', man.status, 'name=', manJ && manJ.name, 'id=', manJ && manJ.id);

console.log('── 4. what does the STORE hold now? ──');
const sg = await fetch(`${BASE}/api/config/${V_TEST}`);
const sgJ = await j(sg);
console.log('store GET:', sg.status, 'onCount=', sgJ && sgJ.config ? onCount(sgJ.config) : 'n/a', 'sync_id=', sgJ && sgJ.config && sgJ.config.sync_id, 'keys sample=', sgJ && sgJ.config ? Object.keys(sgJ.config).slice(0, 8) : []);

console.log('── 5. load the account back (what Neon really holds) ──');
const load = await fetch(`${BASE}/api/config/load/${UUID}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
});
const loadJ = await j(load);
const vers = (loadJ && loadJ.config && loadJ.config.local_versions) || [];
console.log('load:', load.status, 'versions:', vers.map((v) => `${v.id}:${v.label}:${onCount(v.config)}on`).join(' | '));
console.log('activated_version_id =', loadJ && loadJ.config && loadJ.config.activated_version_id);

console.log('── 6. library PUT (no changes — the armed-save durable half) ──');
const lp = await fetch(`${BASE}/api/config/library/${UUID}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    local_versions: vers.map((v) => ({ id: v.id, label: v.label, createdAt: v.createdAt, config: v.config })),
    activated_version_id: V_TEST, password: PW,
  }),
});
const lpJ = await j(lp);
console.log('library PUT:', lp.status, JSON.stringify(lpJ).slice(0, 160));

console.log('── 7. fresh version added ONLY via library PUT, then manifest hit ──');
const V_FRESH = `v242d${TS}f`;
const vers2 = vers.concat([{ id: V_FRESH, label: 'Fresh', createdAt: new Date().toISOString(), config: mk(V_FRESH, ANIME) }]);
const lp2 = await fetch(`${BASE}/api/config/library/${UUID}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    local_versions: vers2.map((v) => ({ id: v.id, label: v.label, createdAt: v.createdAt, config: v.config })),
    activated_version_id: V_TEST, password: PW,
  }),
});
console.log('library PUT2:', lp2.status, JSON.stringify(await j(lp2)).slice(0, 120));
const man2 = await fetch(`${BASE}/stremio/${UUID}-${V_FRESH}/manifest.json`);
const man2J = await j(man2);
console.log('fresh manifest:', man2.status, 'name=', man2J && man2J.name);
const sg2 = await fetch(`${BASE}/api/config/${V_FRESH}`);
const sg2J = await j(sg2);
console.log('fresh store GET:', sg2.status, 'onCount=', sg2J && sg2J.config ? onCount(sg2J.config) : 'n/a', 'keys=', sg2J && sg2J.config ? Object.keys(sg2J.config).length : 0);

console.log('── 8. cleanup ──');
const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }),
});
console.log('delete:', del.status);
