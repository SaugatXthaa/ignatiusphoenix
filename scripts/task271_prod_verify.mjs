#!/usr/bin/env node
// Task 271 prod verify — the MAIN addon's OWN manifest URL identity (user:
// "main addon has its own main manifest url that doesn't share with any
// config version … but make sure it uses same uuid and password").
//
// Contract on the LIVE deploy:
//   1. /stremio/<uuid>/manifest.json        → id community.phoenix.addon,
//      configURL /stremio/<uuid>/configure (NO version param — the main gear).
//   2. /stremio/<uuid>-<versionId>/manifest.json → id
//      community.phoenix.addon.<versionId>, name "PhoeniX <label>", configURL
//      with ?version=<versionId> (the version's own gear).
//   3. The two install URLs NEVER collide (different paths, different ids).
//   4. The generic /manifest.json stays its own identity (id
//      community.phoenix.addon, configURL /configure) — unchanged.
// Self-cleaning probe account. Run: BASE=https://ignatiusphoenix-r82q.onrender.com node scripts/task271_prod_verify.mjs
const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };
const jget = async (u) => { const r = await fetch(u); return { code: r.status, j: await r.json().catch(() => null) }; };

const PW = 'task271-prod-' + Math.random().toString(36).slice(2, 8);
const VID = `v271pv${Date.now().toString(36)}`;

// 1) probe account with one version
const save = await (await fetch(`${BASE}/api/config/save`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    config: {
      max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}',
      local_versions: [{ id: VID, label: 'Probe Version', createdAt: new Date().toISOString(),
        config: { max_timeout: 6, formatter_name: 'P', formatter_description: 'D', sync_id: VID } }],
    },
    password: PW,
  }),
})).json();
const U = save.userUUID;
t(Boolean(U), 'probe account created', JSON.stringify(save).slice(0, 100));

if (U) {
  try {
    // 2) the two manifests
    const main = await jget(`${BASE}/stremio/${U}/manifest.json`);
    const ver = await jget(`${BASE}/stremio/${U}-${VID}/manifest.json`);
    const gen = await jget(`${BASE}/manifest.json`);

    t(main.code === 200 && ver.code === 200, 'both account manifests answer 200', `main=${main.code} ver=${ver.code}`);

    // MAIN identity
    t(main.j?.id === 'community.phoenix.addon', 'MAIN manifest id = community.phoenix.addon (its own addon)', main.j?.id);
    t(main.j?.configURL === `${BASE}/stremio/${U}/configure`, 'MAIN configURL = /stremio/<uuid>/configure with NO version param (the main gear)', main.j?.configURL);
    t(!String(main.j?.configURL || '').includes('version='), 'MAIN gear URL never carries ?version=');

    // VERSION identity
    t(ver.j?.id === `community.phoenix.addon.${VID}`, 'VERSION manifest id = community.phoenix.addon.<versionId> (never shares the main id)', ver.j?.id);
    t(ver.j?.name === 'PhoeniX Probe Version', 'VERSION manifest name = "PhoeniX <label>"', ver.j?.name);
    t(String(ver.j?.configURL || '').includes(`version=${VID}`), 'VERSION gear URL carries ?version=<id> (its own gear)', ver.j?.configURL);
    t(String(ver.j?.configURL || '').includes(`/stremio/${U}/configure`), 'VERSION gear logs in under the SAME uuid (same uuid + password contract)', ver.j?.configURL);

    // no collision
    t(main.j?.id !== ver.j?.id && `${BASE}/stremio/${U}/manifest.json` !== `${BASE}/stremio/${U}-${VID}/manifest.json`,
      'main and version installs are distinct addons (own URL + own id each)');

    // generic manifest untouched
    t(gen.j?.id === 'community.phoenix.addon' && String(gen.j?.configURL || '').endsWith('/configure'),
      'generic /manifest.json unchanged (own identity, /configure gear)');

    // the version resolver answers on the version URL (wired install path)
    const s = await jget(`${BASE}/stremio/${U}-${VID}/stream/movie/tt0111161.json`);
    t(s.code === 200 && Array.isArray(s.j?.streams), 'the version install URL serves its own /stream (wired)', `code=${s.code}`);
  } finally {
    const del = await fetch(`${BASE}/api/config/delete-user/${U}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PW }),
    });
    t(del.status === 200 || del.status === 404, 'probe account deleted', `code=${del.status}`);
  }
}

console.log(`\ntask271_prod_verify: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
