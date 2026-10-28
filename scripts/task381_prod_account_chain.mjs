// Task 381 — PROD account-chain verification (the UUID half of the sync
// chain, against the REAL Turso store on production).
//
//   A1  create account A via POST /api/config/save (full key-surface config)
//   A2  POST /api/config/load/:uuid + password → EVERY key class byte-exact
//   A3  GET /api/manifest-config/:uuid → export shape: settings ride, sync_id
//       stripped, API keys stripped top-level AND inside version snapshots
//   A4  update-in-place: PUT /api/config/update/:uuid → load reflects it
//   A5  library structure: PUT /api/config/library/:uuid (delete + rename) →
//       load reflects the structure change, settings untouched; stale
//       baseVersion → 409 (r19 last-write-wins guard)
//   A6  isolation: account B (created separately) reads ITS OWN bytes; A's
//       markers never leak into B
//   A7  negatives: wrong password → 401; unknown uuid → 401/404
//   A8  CLEANUP: DELETE both test accounts → load fails afterwards
//
// Run: node scripts/task381_prod_account_chain.mjs
// (creates its own accounts; deletes them at the end)

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW_A = 't381A-' + Math.random().toString(36).slice(2, 12);
const PW_B = 't381B-' + Math.random().toString(36).slice(2, 12);
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}

const V1 = 't381pv1' + Date.now().toString(36);
const V2 = 't381pv2' + Date.now().toString(36);

const fullConfigA = {
  sync_id: undefined, // stamped server-side as the account sid
  source_cinewave: 'on', source_4khdhub: 'on', source_vidfast: 'off', source_vavoo: 'off',
  res_2160: 'on', res_1440: 'off', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off',
  subtitles_disabled: 'on',
  subsource_api_key: 't381-prod-subsource-key', jimaku_api_key: 't381-prod-jimaku-key',
  sub_langs_primary: 'en,de', sub_langs_secondary: 'es,pt', sub_dual: 'on',
  febbox_ui_token: 't381-prod-febbox',
  sub_era: 'account2', sub_types: 'translated,retail', sub_hi: 'only', sub_platform: 'webapp',
  disable_direct: 'on', min_size_gb: 1, max_size_gb: 20,
  group_by: 'provider', sort_by: 'size', provider_order: 'cinewave,4khdhub,vidfast',
  max_timeout: '20',
  formatter_name: 'T381PROD-A · {stream.title} · {stream.resolution}',
  formatter_description: 'T381PROD-DESC-A · {stream.source}',
  quality_limit_cinewave: '1080', quality_limit_4khdhub: '2160',
  formatter_templates: [
    { id: 'tpl1', label: 'T381 prod tpl', name: 'TPL1 {stream.title}', description: 'TPL1 desc', savedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'tpl2', label: '', name: 'TPL2 {stream.title}', description: 'TPL2 desc' },
  ],
  local_versions: [
    { id: V1, label: 'T381 prod v1', createdAt: '2026-01-01T00:00:00.000Z', config: {
      sync_id: 'u-probe', source_cinewave: 'on', source_4khdhub: 'on', res_2160: 'on', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off', res_1440: 'off',
      max_timeout: '20', formatter_name: 'T381PROD-V1 · {stream.title}', formatter_description: 'T381PROD-V1-DESC',
      subsource_api_key: 't381-prod-NESTED-key',
    } },
    { id: V2, label: 'T381 prod v2', createdAt: '2026-01-02T00:00:00.000Z', config: {
      sync_id: 'u-probe', source_cinewave: 'on', source_4khdhub: 'off', res_1080: 'on', res_2160: 'off', res_1440: 'off', res_720: 'on', res_480: 'off', res_360: 'off',
      max_timeout: '25', formatter_name: 'T381PROD-V2 · {stream.title}', formatter_description: 'T381PROD-V2-DESC',
    } },
  ],
  activated_version_id: V1,
  look: JSON.stringify({ uiTheme: 'light', lookGlow: true }),
};

let uuidA = null, uuidB = null;
try {
  // ── A1: create account A (full surface) + account B (isolation partner) ──
  const saveA = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: fullConfigA, password: PW_A }) })).json();
  t('A1 account A created (full key-surface save)', Boolean(saveA?.userUUID), JSON.stringify(saveA).slice(0, 150));
  uuidA = saveA.userUUID;
  const saveB = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: { sync_id: 't381-probe-b', source_cinewave: 'on', res_1080: 'on', max_timeout: '40', formatter_name: 'T381PROD-B · {stream.title}', formatter_description: 'B-DESC' }, password: PW_B }) })).json();
  t('A1 account B created (isolation partner)', Boolean(saveB?.userUUID), JSON.stringify(saveB).slice(0, 120));
  uuidB = saveB.userUUID;

  // ── A2: load roundtrip — EVERY key class byte-exact ────────────────────
  const loadA = await (await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) })).json();
  const cfgA = loadA?.config || {};
  t('A2 load A ok', loadA?.success === true && Boolean(cfgA.formatter_name), JSON.stringify(loadA).slice(0, 120));
  t('A2 sources (on + explicit off)', cfgA.source_cinewave === 'on' && cfgA.source_4khdhub === 'on' && cfgA.source_vidfast === 'off' && cfgA.source_vavoo === 'off', JSON.stringify([cfgA.source_cinewave, cfgA.source_4khdhub, cfgA.source_vidfast, cfgA.source_vavoo]));
  t('A2 all six res tiers', cfgA.res_2160 === 'on' && cfgA.res_1440 === 'off' && cfgA.res_1080 === 'on' && cfgA.res_720 === 'off' && cfgA.res_480 === 'off' && cfgA.res_360 === 'off', JSON.stringify([cfgA.res_2160, cfgA.res_1440, cfgA.res_1080, cfgA.res_720, cfgA.res_480, cfgA.res_360]));
  t('A2 subtitles block (disabled/langs/dual/era/types/hi/platform)', cfgA.subtitles_disabled === 'on' && cfgA.sub_langs_primary === 'en,de' && cfgA.sub_langs_secondary === 'es,pt' && cfgA.sub_dual === 'on' && cfgA.sub_era === 'account2' && cfgA.sub_types === 'translated,retail' && cfgA.sub_hi === 'only' && cfgA.sub_platform === 'webapp', JSON.stringify([cfgA.subtitles_disabled, cfgA.sub_langs_primary, cfgA.sub_dual, cfgA.sub_era]).slice(0, 160));
  t('A2 playback (disable_direct/sizes/group/sort/order/timeout)', cfgA.disable_direct === 'on' && cfgA.min_size_gb === 1 && cfgA.max_size_gb === 20 && cfgA.group_by === 'provider' && cfgA.sort_by === 'size' && cfgA.provider_order === 'cinewave,4khdhub,vidfast' && String(cfgA.max_timeout) === '20', JSON.stringify([cfgA.disable_direct, cfgA.min_size_gb, cfgA.group_by, cfgA.max_timeout]).slice(0, 140));
  t('A2 formatter pair', cfgA.formatter_name === fullConfigA.formatter_name && cfgA.formatter_description === fullConfigA.formatter_description, JSON.stringify([cfgA.formatter_name, cfgA.formatter_description]));
  t('A2 quality_limit_*', cfgA.quality_limit_cinewave === '1080' && cfgA.quality_limit_4khdhub === '2160', JSON.stringify([cfgA.quality_limit_cinewave, cfgA.quality_limit_4khdhub]));
  t('A2 formatter_templates (2, savedAt)', Array.isArray(cfgA.formatter_templates) && cfgA.formatter_templates.length === 2 && cfgA.formatter_templates[0].savedAt === '2026-01-01T00:00:00.000Z', JSON.stringify(cfgA.formatter_templates || null).slice(0, 160));
  t('A2 local_versions ×2 (nested snapshots intact)', Array.isArray(cfgA.local_versions) && cfgA.local_versions.length === 2 && cfgA.local_versions[0]?.config?.formatter_name === 'T381PROD-V1 · {stream.title}' && cfgA.local_versions[1]?.config?.max_timeout === '25', JSON.stringify((cfgA.local_versions || []).map(v => v.id)));
  t('A2 activated_version_id', cfgA.activated_version_id === V1, cfgA.activated_version_id);
  t('A2 look JSON (uiTheme)', typeof cfgA.look === 'string' && (() => { try { return JSON.parse(cfgA.look).uiTheme === 'light'; } catch { return false; } })(), cfgA.look);
  t('A2 configVersion (durable counter, rides config.configVersion)', Number(loadA?.config?.configVersion) > 0, JSON.stringify(loadA?.config?.configVersion));

  // ── A3: manifest-config export shape ────────────────────────────────────
  const mc = await (await fetch(`${BASE}/api/manifest-config/${uuidA}`)).json();
  const mcCfg = mc?.config || mc || {};
  t('A3 manifest-config 200 + settings ride', mcCfg.max_timeout === '20' && mcCfg.formatter_name === fullConfigA.formatter_name && mcCfg.res_2160 === 'on', JSON.stringify(mc).slice(0, 150));
  t('A3 sync_id stripped (identity rides the session)', mcCfg.sync_id == null && mcCfg.syncId == null, JSON.stringify(mcCfg.sync_id));
  t('A3 API keys stripped top-level', !mcCfg.subsource_api_key && !mcCfg.jimaku_api_key && !mcCfg.febbox_ui_token, JSON.stringify([mcCfg.subsource_api_key, mcCfg.febbox_ui_token]));
  t('A3 API keys stripped INSIDE version snapshots (array walk)', Array.isArray(mcCfg.local_versions) && mcCfg.local_versions.every(v => !v?.config?.subsource_api_key), JSON.stringify((mcCfg.local_versions || []).map(v => v?.config?.subsource_api_key)));
  t('A3 non-key bytes intact in versions', mcCfg.local_versions?.[0]?.config?.formatter_name === 'T381PROD-V1 · {stream.title}', JSON.stringify(mcCfg.local_versions?.[0]?.config?.formatter_name));

  // ── A4: update-in-place (the verified path) ─────────────────────────────
  const upd = await fetch(`${BASE}/api/config/update/${uuidA}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify({ config: { ...fullConfigA, max_timeout: '25', formatter_name: 'T381PROD-A2 · {stream.title}' }, password: PW_A }) });
  t('A4 update-in-place accepted', upd.ok, `status=${upd.status} ${JSON.stringify(await upd.json().catch(() => ({}))).slice(0, 100)}`);
  const loadA2 = await (await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) })).json();
  t('A4 load reflects the update', loadA2?.config?.max_timeout === '25' && loadA2?.config?.formatter_name === 'T381PROD-A2 · {stream.title}', JSON.stringify([loadA2?.config?.max_timeout, loadA2?.config?.formatter_name]));
  t('A4 untouched keys survive the update', loadA2?.config?.sub_langs_primary === 'en,de' && loadA2?.config?.group_by === 'provider' && loadA2?.config?.activated_version_id === V1, JSON.stringify([loadA2?.config?.sub_langs_primary, loadA2?.config?.group_by]).slice(0, 100));

  // ── A5: library structure PUT (delete + rename, baseVersion guard) ──────
  const baseVersion = Number(loadA2.config?.configVersion);
  const libPayload = {
    local_versions: [{ id: V2, label: 'T381 prod v2 RENAMED', createdAt: '2026-01-02T00:00:00.000Z', config: fullConfigA.local_versions[1].config }],
    activated_version_id: V2,
    baseVersion,
    password: PW_A,
  };
  const libPut = await fetch(`${BASE}/api/config/library/${uuidA}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify(libPayload) });
  t('A5 library structure PUT accepted', libPut.ok, `status=${libPut.status}`);
  const loadA3 = await (await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) })).json();
  t('A5 version deleted + renamed + activated (settings untouched)', loadA3?.config?.local_versions?.length === 1 && loadA3?.config?.local_versions?.[0]?.label === 'T381 prod v2 RENAMED' && loadA3?.config?.activated_version_id === V2 && loadA3?.config?.sub_langs_primary === 'en,de', JSON.stringify((loadA3?.config?.local_versions || []).map(v => v.label)));
  const stalePut = await fetch(`${BASE}/api/config/library/${uuidA}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify({ ...libPayload, baseVersion: baseVersion - 1 }) });
  t('A5 stale baseVersion → 409 (r19 last-write-wins guard)', stalePut.status === 409, `status=${stalePut.status}`);

  // ── A6: isolation ────────────────────────────────────────────────────────
  const loadB = await (await fetch(`${BASE}/api/config/load/${uuidB}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_B }) })).json();
  t('A6 B reads its own bytes', loadB?.config?.formatter_name === 'T381PROD-B · {stream.title}' && String(loadB?.config?.max_timeout) === '40', JSON.stringify([loadB?.config?.formatter_name, loadB?.config?.max_timeout]));
  t('A6 A\'s settings never leak into B', loadB?.config?.sub_langs_primary == null && loadB?.config?.local_versions == null && loadB?.config?.quality_limit_cinewave == null, JSON.stringify([loadB?.config?.sub_langs_primary]).slice(0, 80));
  const loadA4 = await (await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) })).json();
  t('A6 A untouched by B\'s reads', loadA4?.config?.formatter_name === 'T381PROD-A2 · {stream.title}' && loadA4?.config?.activated_version_id === V2, loadA4?.config?.formatter_name);

  // ── A7: negatives ────────────────────────────────────────────────────────
  const badPw = await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: 'wrong-password-123' }) });
  t('A7 wrong password → 401', badPw.status === 401, badPw.status);
  const badUuid = await fetch(`${BASE}/api/config/load/00000000-0000-4000-8000-000000000000`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: 'whatever' }) });
  t('A7 unknown uuid → 401/404', badUuid.status === 401 || badUuid.status === 404, badUuid.status);

  // ── A8: cleanup — delete both test accounts ─────────────────────────────
  const delA = await fetch(`${BASE}/api/config/delete-user/${uuidA}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) });
  t('A8 account A deleted', delA.ok, `status=${delA.status}`);
  const delB = await fetch(`${BASE}/api/config/delete-user/${uuidB}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW_B }) });
  t('A8 account B deleted', delB.ok, `status=${delB.status}`);
  const goneA = await fetch(`${BASE}/api/config/load/${uuidA}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) });
  t('A8 A load fails after delete (purge proven)', goneA.status === 401 || goneA.status === 404, goneA.status);
  const goneManifest = await fetch(`${BASE}/api/manifest-config/${uuidA}`);
  t('A8 manifest-config gone after delete', goneManifest.status === 404 || goneManifest.status === 400, goneManifest.status);
} catch (e) {
  t('unexpected exception', false, e.message);
  if (uuidA) { try { await fetch(`${BASE}/api/config/delete-user/${uuidA}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW_A }) }); } catch {} }
  if (uuidB) { try { await fetch(`${BASE}/api/config/delete-user/${uuidB}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW_B }) }); } catch {} }
}

console.log(`\n═══ task381 prod account-chain: ${pass} pass / ${fail} fail ═══`);
if (failures.length) { console.log('Failures:'); for (const f of failures) console.log(`  - ${f.name}: ${f.got}`); }
process.exit(fail ? 1 : 0);
