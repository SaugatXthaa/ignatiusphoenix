// Task 457 — ADDON-ACCESS PROTECTION RETIREMENT PROOF (the durable gate for
// the owner's removal order: "check first … if still syncs works for main
// addon and all config versions then add, if doesn't works then remove it
// without affecting any other configuration settings and options").
//
// Measured verdict being enforced (production e2e record in the worklog):
//   • protected main installs 403'd for dashboard-class accounts (the Task 211
//     gate verifies the compact users table only; the dashboard write path
//     never writes it) — compact-class accounts worked, so the feature was
//     HALF-broken for the exact account class the dashboard creates;
//   • config-version installs were dead under protection BY DESIGN (the
//     credential-free version doors are exactly what protection refused, and
//     no authenticated version URL form exists) — the owner's sync gate
//     ("main addon AND all config versions") could never pass.
// This suite pins the RETIREMENT so the feature cannot silently resurrect:
//   [static]   no addon-mode/trust-revoke routes, no addonProtectedMem gate,
//              no setAddonProtected/isAddonProtected/loadAddonProtectedUuids,
//              no UI card/handlers, is-trusted carries no addonProtected, the
//              boot healing (retireAddonProtection) is wired, the save press
//              no longer awaits runLiveKeyTest;
//   [live]     both retired routes answer 404, is-trusted answers without
//              addonProtected, an /api/user account's Task-211 enc-URL still
//              serves its manifest (the keep-side of the removal).
// Usage: node scripts/task457_retire_proof.mjs [base]  (base default: the
// booted local server; pass a URL to probe a deployment).
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const t = (name, cond, extra) => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

// ── Part A: static absence/shape pins ──
{
  const idx = readFileSync(`${ROOT}src/index.js`, 'utf8');
  const store = readFileSync(`${ROOT}src/utils/userStore.cjs`, 'utf8');
  const ui = readFileSync(`${ROOT}public/configure.js`, 'utf8');

  t('A1 addon-mode route removed', !idx.includes("app.post('/api/account/addon-mode/"), 'route');
  t('A2 trust-revoke route removed', !idx.includes("app.post('/api/account/trust/revoke/"), 'route');
  t('A3 no request-path protect gate', idx.split('\n').every((l) => !l.includes('addonProtectedMem') && !l.includes('ADDON_PROTECTED_403') || l.startsWith('const VERSION') || l.trim().startsWith('//')), 'gate (comment narration allowed, zero code uses)');
  t('A4 no store toggle fns', !store.includes('function setAddonProtected') && !store.includes('function isAddonProtected') && !store.includes('function loadAddonProtectedUuids'), 'store');
  t('A5 boot healing wired', store.includes('async function retireAddonProtection') && idx.includes('userStore.retireAddonProtection()'), 'healing');
  t('A6 healing is the honest UPDATE', store.includes('UPDATE users SET addon_protected = 0 WHERE addon_protected = 1'), 'sql');
  t('A7 is-trusted drops addonProtected', !/addonProtected/.test(idx.split("app.get('/api/config/is-trusted/:uuid'")[1]?.split('});')[0] || ''), 'identity GET');
  t('A8 no UI card/handlers', !ui.includes('setAddonMode') && !ui.includes('postAddonAccess') && !ui.includes('protectedInstallUrl') && !ui.includes('addonProtected'), 'ui');
  t('A9 Task-211 enc gate KEPT', idx.includes('stremioUserAuthMiddleware') && idx.includes('authenticateUserAccount'), 'keep-side');
  t('A10 save press no longer awaits the live key test', !ui.includes('await ensureSubtitleSaveReady') && !ui.includes('await runLiveKeyTest()'), 'latency');
  t('A11 wipe guard stays blocking', ui.includes('function ensureSubtitleWipeGuard') && /gate = ensureSubtitleWipeGuard\(\)/.test(ui), 'sync rung');
  t('A12 background key test wired', /void runLiveKeyTest\(\)\.then\(/.test(ui), 'background');
  t('A13 enc gate dual-credential verify (the 403 fix)', store.includes('DUAL-CREDENTIAL verify') && store.includes('verifyPasswordHash(password, v2.password_hash)'), 'userStore');
  t('A14 dual verify re-mints the compact row', store.includes('ON CONFLICT (uuid) DO UPDATE SET password_hash'), 'lazy mirror');
}

// ── Part B: live pins ──
const BASE = (process.argv[2] || 'http://127.0.0.1:7331').replace(/\/+$/, {});
const j = async (r) => { try { return await r.json(); } catch { return null; } };
{
  const dead1 = await fetch(`${BASE}/api/account/addon-mode/00000000-0000-4000-8000-00000000000a`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  t('B1 addon-mode answers dead (404)', dead1.status === 404, String(dead1.status));
  const dead2 = await fetch(`${BASE}/api/account/trust/revoke/00000000-0000-4000-8000-00000000000a`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  t('B2 trust-revoke answers dead (404)', dead2.status === 404, String(dead2.status));
  const it = await j(await fetch(`${BASE}/api/config/is-trusted/00000000-0000-4000-8000-00000000000a`));
  t('B3 is-trusted answers without addonProtected', it !== null && !('addonProtected' in it), JSON.stringify(it));
  t('B4 is-trusted keeps requiresAddonPassword', it !== null && (typeof it.requiresAddonPassword === 'boolean' || (it.error && /unavailable/i.test(it.error))), JSON.stringify(it)); // the 503 shape is the documented no-DB local mode

  // keep-side: /api/user account → Task-211 enc manifest still serves
  const create = await j(await fetch(`${BASE}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'task457-keep-pw', config: { probe: 'task457', sources: { cinewave: true } } }) }));
  if (create && create.uuid) {
    const man = await fetch(`${BASE}/stremio/${create.uuid}/${create.encryptedPassword}/manifest.json`);
    const manJ = await j(man);
    t('B5 enc-URL manifest serves (Task 211 kept)', man.status === 200 && !!manJ?.version, `HTTP ${man.status}`);
    const del = await fetch(`${BASE}/api/config/delete-user/${create.uuid}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'task457-keep-pw' }) });
    t('B6 probe account cleaned up', del.status === 200 || del.status === 404, String(del.status));
  } else {
    console.log('  SKIP B5/B6 — user store unavailable on this base (documented no-DB local mode)');
  }
}

console.log(`\ntask457_retire_proof: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
