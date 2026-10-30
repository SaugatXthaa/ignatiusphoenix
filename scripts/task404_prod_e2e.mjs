#!/usr/bin/env node
// Task 404 prod E2E — account protection on the LIVE deployment.
// Throwaway account: open manifest 200 → protect → every credential-free
// door 403 → protected URL serves → delete account (purged).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const t = (n, ok, x = '') => { if (ok) { pass++; console.log(`  ok ${n}`); } else { fail++; console.log(`  FAIL ${n}${x ? ': ' + String(x).slice(0, 160) : ''}`); } };
const j = async (r) => { try { return await r.json(); } catch { return {}; } };

const created = await j(await fetch(`${BASE}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Prod404!purge', config: { source_4khdhub: 'on' } }) }));
const UUID = created.userUUID || created.uuid;
t('throwaway account created', !!UUID, JSON.stringify(created).slice(0, 100));

try {
  const trust0 = await j(await fetch(`${BASE}/api/config/is-trusted/${UUID}`));
  t('is-trusted carries addonProtected:false (open default)', trust0.addonProtected === false, JSON.stringify(trust0));
  const man0 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('open: legacy manifest 200 on prod', man0.status === 200, man0.status);

  const prot = await j(await fetch(`${BASE}/api/account/addon-mode/${UUID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Prod404!purge', mode: 'protected' }) }));
  t('protect via the UI route (no ADDON_PASSWORD on prod → no second factor needed)', prot.success === true && typeof prot.protectedInstallUrl === 'string', JSON.stringify(prot).slice(0, 120));

  const man1 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('protected: legacy manifest 403 on prod', man1.status === 403, man1.status);
  const str1 = await fetch(`${BASE}/stremio/${UUID}/stream/movie/tt1375666.json`);
  t('protected: stream 403 on prod', str1.status === 403, str1.status);
  const ver1 = await fetch(`${BASE}/stremio/${UUID}-vtest/manifest.json`);
  t('protected: version alias 403 on prod', ver1.status === 403, ver1.status);
  const cfg1 = await fetch(`${BASE}/stremio/${UUID}/configure`);
  t('protected: /configure reachable on prod', cfg1.status === 200, cfg1.status);

  const enc = (prot.protectedInstallUrl || '').split(`/stremio/${UUID}/`)[1]?.split('/')[0] || '';
  const pman = await fetch(`${BASE}/stremio/${UUID}/${enc}/manifest.json`);
  t('protected URL serves the manifest on prod (Stremio contract)', pman.status === 200, pman.status);

  const open1 = await j(await fetch(`${BASE}/api/account/addon-mode/${UUID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Prod404!purge', mode: 'open' }) }));
  const man2 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('unlock restores the open URL on prod', open1.success === true && man2.status === 200, `${open1.success}/${man2.status}`);
} catch (e) {
  t('E2E ran to completion', false, e?.message || e);
} finally {
  const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Prod404!purge' }) });
  t('throwaway account deleted (purged)', del.ok, del.status);
}
console.log(`\ntask404 prod E2E: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
