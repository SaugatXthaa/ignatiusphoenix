#!/usr/bin/env node
// Task 386 — PROD E2E: the USER'S EXACT reported flow against the LIVE
// Turso-backed store (the half a local sandbox cannot run — the account
// chain). The user's flow: import their exact format → save → select →
// save config → refresh → re-login. On the wire that is:
//   P1  the live server runs 1.9.184 and serves the NEW client bundle
//       (formatter_active_id + formatterTemplateDiagnostics present in the
//       served configure.js)
//   P2  account create with the USER'S EXACT pair + saved-format library +
//       applied-format marker
//   P3  account load (the refresh+re-login step) → the pair is PRISTINE
//       byte-for-byte (pre-fix the store injected {stream.server} here),
//       the marker roundtrips, the library entry is byte-exact
//   P4  a STALE CLIENT re-push of the OLD corrupted shape (what a browser
//       tab opened before the fix would save) heals ON ARRIVAL — the next
//       load is pristine and the marker survives (the loop is dead on prod)
//   P5  a second save→load cycle stays byte-stable
//   P6  honest validation at the prod door: /api/formatter-normalize flags
//       {stream.server}/{source.name} with unknown-field diagnostics and
//       validates the user's exact pair CLEAN (0 diagnostics)
//   P7  /api/formatter-preview renders the user pair with the REAL source
//       name (4KHDHub via {addon.name}) and zero invalid_expression markers
//   P8  cleanup: the account deletes; the load then refuses
// Run: node scripts/task386_prod_saved_loop.mjs
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };
import fs from 'node:fs';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 400)}`); }
};

const UPLOADED = JSON.parse(fs.readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261028-134718.json', 'utf8'));
const USER_NAME = UPLOADED.name;
const USER_DESC = UPLOADED.description;
const INJ_NAME = '{stream.server::exists["🛰️ {stream.server} • "||""]}';

const PW = `t386-prod-${Date.now().toString(36)}-Px!9`;
let uuid = null;
try {
  // ── P1 ──
  const health = await (await fetch(`${BASE}/health`)).json();
  t('P1 live server runs 1.9.186 (Task 388)', health?.version === '1.9.186', health?.version);
  const html = await (await fetch(`${BASE}/configure`)).text();
  const jsMatch = html.match(/\/public\/configure\.js\?v=([a-f0-9]+)/);
  t('P1b configure page busts configure.js', !!jsMatch, html.slice(0, 120));
  const js = await (await fetch(`${BASE}/public/configure.js?v=${jsMatch[1]}`)).text();
  t('P1c served client carries the applied-format marker + honest validation', js.includes('formatter_active_id') && js.includes('formatterTemplateDiagnostics'));
  // Task 387: the served export is SYNCHRONOUS (the 5-6-presses bug is dead
  // on prod too — no await, no normalize fetch on the click path)
  const dlStart = js.indexOf('function downloadCrossAddonFormat');
  const dlBody = dlStart >= 0 ? js.slice(dlStart, dlStart + 1400) : '';
  t('P1d served export is gesture-safe synchronous (no await, no normalize fetch, click inside)', !dlBody.includes('await') && !dlBody.includes('formatter-normalize') && dlBody.includes('a.click()'), `len=${dlBody.length} await=${dlBody.includes('await')}`);

  // ── P2 ──
  const savedConfig = {
    sync_id: 't386-prod',
    source_4khdhub: 'on', source_hdhub4uv2: 'on',
    formatter_name: USER_NAME,
    formatter_description: USER_DESC,
    formatter_templates: [{ id: 't386mine', label: 'Mine', name: USER_NAME, description: USER_DESC, savedAt: '2026-10-28T13:47:18.000Z' }],
    formatter_active_id: 't386mine',
  };
  const saveA = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: savedConfig, password: PW }) })).json();
  uuid = saveA?.userUUID || null;
  t('P2 account created with the user EXACT format + marker', !!uuid, JSON.stringify(saveA).slice(0, 200));

  // ── P3: the refresh+re-login step ──
  const loadA = await (await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) })).json();
  const cfg = loadA?.config || {};
  t('P3 THE LOOP-KILLER ON PROD: loaded formatter_name is the user PRISTINE pair', cfg.formatter_name === USER_NAME, JSON.stringify((cfg.formatter_name || '').slice(0, 160)));
  t('P3b description byte-exact', cfg.formatter_description === USER_DESC);
  t('P3c applied-format marker roundtrips the live store', cfg.formatter_active_id === 't386mine', JSON.stringify(cfg.formatter_active_id));
  t('P3d saved-format library entry byte-exact', cfg.formatter_templates?.[0]?.name === USER_NAME && cfg.formatter_templates?.[0]?.id === 't386mine');
  t('P3e zero {stream.server anywhere in the loaded config', !JSON.stringify(cfg).includes('{stream.server'));

  // ── P4: a stale corrupted re-push heals ON ARRIVAL ──
  const stale = JSON.parse(JSON.stringify(savedConfig));
  stale.formatter_name = USER_NAME.replace('{service.cached', `${INJ_NAME}{service.cached`);
  stale.formatter_templates[0].name = stale.formatter_name;
  const upd = await fetch(`${BASE}/api/config/update/${uuid}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify({ config: stale, password: PW }) });
  const loadB = await (await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) })).json();
  t('P4 stale corrupted re-push accepted then HEALED — load is pristine', upd.status === 200 && loadB?.config?.formatter_name === USER_NAME, `upd=${upd.status} name=${JSON.stringify((loadB?.config?.formatter_name || '').slice(0, 160))}`);
  t('P4b marker survived the stale cycle', loadB?.config?.formatter_active_id === 't386mine');
  t('P4c the whole loaded config is {stream.server-free', !JSON.stringify(loadB?.config || {}).includes('{stream.server'));

  // ── P5: the loop stays dead across another full cycle ──
  const upd2 = await fetch(`${BASE}/api/config/update/${uuid}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify({ config: savedConfig, password: PW }) });
  const loadC = await (await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) })).json();
  t('P5 save→load cycle ×2 byte-stable on prod', upd2.status === 200 && loadC?.config?.formatter_name === USER_NAME && loadC?.config?.formatter_active_id === 't386mine');

  // ── P6: honest validation at the prod door ──
  const normOk = await (await fetch(`${BASE}/api/formatter-normalize`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ name: USER_NAME, description: USER_DESC }) })).json();
  t('P6 user EXACT pair validates CLEAN on prod (0 diagnostics)', normOk?.ok === true && Array.isArray(normOk?.diagnostics) && normOk.diagnostics.length === 0, JSON.stringify(normOk?.diagnostics || []).slice(0, 200));
  const normBad = await (await fetch(`${BASE}/api/formatter-normalize`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ name: '{stream.server} • {addon.name}', description: '{source.name}' }) })).json();
  t('P6b real invalid tokens ARE flagged (never "working")', normBad?.ok === true && (normBad?.diagnostics || []).length >= 2 && (normBad.diagnostics.some((d) => String(d.message).includes('stream.server'))) && (normBad.diagnostics.some((d) => String(d.message).includes('source.name'))), JSON.stringify(normBad?.diagnostics || []).slice(0, 300));

  // ── P7: the preview renders the REAL source name, zero error markers ──
  const prev = await (await fetch(`${BASE}/api/formatter-preview`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ name: USER_NAME, description: USER_DESC }) })).json();
  const names = (prev?.samples || []).map((s) => String(s.name || '')).join(' | ');
  t('P7 preview renders 4K UHD + 4KHDHub with zero invalid_expression', prev?.ok === true && names.includes('4K UHD') && names.includes('4KHDHub') && !names.includes('invalid_expression') && !(prev?.samples || []).some((s) => String(s.description || '').includes('invalid_expression')), names.slice(0, 220));

  // ── P8: cleanup ──
  const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) });
  const gone = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) });
  t('P8 account deleted; load refuses afterwards', del.status === 200 && gone.status !== 200, `del=${del.status} gone=${gone.status}`);
} catch (e) {
  t('prod suite ran to completion', false, String(e?.stack || e).slice(0, 400));
} finally {
  if (uuid) { // best-effort cleanup if a later step threw
    await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
  }
}

console.log(`\nTASK386 PROD RESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
