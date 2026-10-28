#!/usr/bin/env node
// Task 388 — Account-tab reorder (user, img_5310: "move danger zone to below of
// security email. Keep security email on above of danger zone") + the deeper
// P2/P3 hunt BEYOND the formatter area (delegated read-only hunt, findings
// verified at the code sites, fixed + pinned here).
//
// Fixes pinned:
//   ① Account tab ORDER — the Security Email section now renders BEFORE the
//     Danger Zone section in the overview-grid (DOM order = visual order in
//     the 1-col mobile grid, reading order in the 2-col desktop grid). Both
//     sections' contents are byte-identical to the pre-reorder UI — a pure
//     reorder. Signed-out users still see the Danger Zone alone (Security
//     Email is signed-in-only).
//   ② P3 — the boot /sources.json fetch was the ONE data load still
//     single-shot: one transient failure (Render cold-start 502, mobile
//     network blip) flipped sourcesReady without initializing selectedSources
//     → the page gate rendered "Loading sources…" FOREVER (no error, no
//     retry). Now rides fetchResilient (4 attempts) and a TERMINAL failure
//     renders an honest error card with a Try-again button. Fail-open to an
//     editable empty registry is deliberately NOT done — buildConfig emits
//     source keys FROM the registry, so a save under an empty registry would
//     drop every explicit source_<id> off-key and the server's fail-open
//     default would silently re-enable sources the user had turned OFF.
//   ③ P3 — publishVersionFollow's library PUT skipped the r19 baseVersion
//     stale-write guard (its persistLibraryToServer sibling sends it): the
//     armed "Save into version" path was last-write-wins — a tab that last
//     saved BEFORE another device's rename/delete could silently revert the
//     library AND rebase its own base (no later 409 either). Now carries
//     baseVersion, surfaces the 409 as { stale: true }, and the armed-save
//     caller shows the honest reload-and-re-apply message.
//   ④ P3 — POST /api/config/save answered a FALSE 403 message when the
//     supplied UUID had no account: verifyPasswordGetHash returns null for
//     BOTH a missing row and a wrong password, and the old text claimed the
//     UUID "already belongs to an account" even after a Danger-Zone delete.
//     Status stays 403 for both shapes (collapsed enumeration doctrine — a
//     404-vs-403 split would hand UUID-probers an existence oracle); the text
//     is now true for both cases.
//
// §1 static source pins (client + server)
// §2 real-server E2E: the /save honest message (both shapes) + the library
//    PUT baseVersion 409 the client now rides
// Run: node scripts/task388_reorder_and_hunt.mjs  (boots its own server)
import { spawn } from 'child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 400)}`); }
};

const ROOT = '/home/z/my-project/phoenix-analysis';
const js = fs.readFileSync(path.join(ROOT, 'public/configure.js'), 'utf8');
const srv = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');

// ══ §1 static source pins ═══════════════════════════════════════════════════
console.log('§1 static source pins');

// ① Account tab reorder — DOM order is render order (overview-grid: default
// row flow, no dense/auto-flow reordering; mobile 1-col, desktop 2-col).
{
  const secEmail = js.indexOf('h(ShieldIcon, { size: 14 }), "Security Email")');
  const secDanger = js.indexOf('h(AlertTriangleIcon, { size: 14 }), "Danger Zone")');
  t('Security Email section anchor found', secEmail > 0, secEmail);
  t('Danger Zone section anchor found', secDanger > 0, secDanger);
  t('Security Email renders BEFORE Danger Zone (user order)', secEmail > 0 && secDanger > 0 && secEmail < secDanger, `email@${secEmail} danger@${secDanger}`);
  // Both sections' contents byte-intact (pure reorder — nothing else moved).
  t('Security Email content intact (input + save handler)', js.includes('id: "security-email-input"') && js.includes('async function saveSecurityEmail()'));
  t('Danger Zone content intact (Reset + Delete handlers)', js.includes('onClick: requestResetConfiguration') && js.includes('onClick: requestDeleteAccount'));
  t('Danger Zone still renders for signed-out users (unconditional section)', /h\("section", \{ className: "section", style: \{ borderColor: "color-mix\(in srgb, var\(--danger\) 45%, var\(--line\)\)" \} \},\s*\n\s*h\("div", \{ className: "section-header" \}, h\("h3", \{ className: "section-title", style: \{ color: "var\(--danger\)" \} \}, h\(AlertTriangleIcon, \{ size: 14 \}\), "Danger Zone"\)\)/.test(js));
  t('Security Email stays signed-in-only', /accountRef\.current\?\.uuid \? h\("section", \{ className: "section" \},\s*\n\s*h\("div", \{ className: "section-header" \}, h\("h3", \{ className: "section-title" \}, h\(ShieldIcon, \{ size: 14 \}\), "Security Email"\)\)/.test(js));
}

// ② sources.json boot fetch — resilient + honest terminal failure.
{
  t('boot registry fetch rides fetchResilient', js.includes('fetchResilient("/sources.json"'));
  t('the old bare single-shot fetch is gone', !js.includes('fetch("/sources.json"'));
  t('terminal failure flips sourcesError (honest error card, not an eternal spinner)', /\.catch\(\(\) => \{ if \(!cancelled\) \{ setSourcesError\(true\); setSourcesReady\(true\); \} \}\);/.test(js));
  t('gate renders the Try-again card on sourcesError', /if \(!sourcesReady \|\| !selectedSources\) \{\s*\n\s*if \(sourcesError\) \{[\s\S]*?setSourcesRetryTick\(\(t\) => t \+ 1\);/.test(js) && js.includes('"Try again"'));
  t('retry re-runs the load effect (deps = sourcesRetryTick)', /return \(\) => \{ cancelled = true; \};\s*\n\s*\}, \[sourcesRetryTick\]\);/.test(js));
  t('NO editable-empty-registry fail-open (buildConfig emits source keys FROM the registry)', !/setSelectedSources\(\(prev\) => \(prev \? prev : \{\}\)\)/.test(js));
  t('success path still initializes the all-on default over saved keys', js.includes('const defaults = Object.fromEntries(REGISTRY.map((p) => [p.key, true]));'));
}

// ③ publishVersionFollow rides the r19 stale-write guard.
{
  const fn = js.slice(js.indexOf('async function publishVersionFollow'), js.indexOf('async function applyVersionFollow'));
  t('library PUT body carries baseVersion (the r19 guard the sibling already had)', fn.includes('baseVersion: accountBaseRef.current || undefined'));
  t('409 surfaces as { stale: true }', fn.includes('stale: res.status === 409'));
  t('success still rebases configVersion (no later-save 409s)', fn.includes('if (Number(j.configVersion)) accountBaseRef.current = Number(j.configVersion);'));
  const apply = js.slice(js.indexOf('async function applyVersionFollow'), js.indexOf('function withFollowedLibrary'));
  t('applyVersionFollow destructures + returns the structured result', apply.includes('const { storeOk, libOk, stale } = await publishVersionFollow(follow);') && apply.includes('return { storeOk, libOk, stale };'));
  t('armed-save caller shows the honest reload-and-re-apply message on stale', js.includes('Library changed elsewhere') && /followRes\?\.stale/.test(js));
}

// ④ /save honest collapsed message (server).
{
  t('old false "already belongs to an account" text is GONE', !srv.includes('This UUID already belongs to an account'));
  t('the collapsed 403 text is true for BOTH shapes (wrong password AND deleted account)', srv.includes('it either belongs to an account or the account no longer exists'));
  t('status stays 403 for both shapes (no enumeration oracle introduced)', /return res\.status\(403\)\.json\(\{ error: 'This UUID cannot be saved over without the current account password/.test(srv));
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (the /save honest message + the library 409)');
const PORT = 7166;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task388-db-${Date.now()}`);
fs.mkdirSync(DB_DIR, { recursive: true });
const SYNC_FILE = path.join(DB_DIR, 'sync.json');
const DB_URL = `file://${path.join(DB_DIR, 'main.db')}`;
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task388-local-e2e' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

const j = async (r) => { try { return await r.json(); } catch { return {}; } };

try {
  t('server boots', await waitUp(), bootLog.slice(-300));
  const health = await j(await fetch(`${BASE}/health`));
  // Task 392: version-agnostic — the suite pins behavior, not the release;
  // the literal 1.9.186 pin drifted on every later task (391/392 bumps).
  t('server health reports a 1.9.x version', /^1\.9\.\d+$/.test(health.version || ''), health.version);

  const PW = 'Task388!probe';
  const CFG = { source_4khdhub: 'on', note: 'task388' };
  // A real account to exercise the honest /save message shapes.
  const created = await j(await fetch(`${BASE}/api/user`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW, config: CFG }),
  }));
  const UUID = created.userUUID || created.uuid;
  t('account created (uuid returned)', typeof UUID === 'string' && UUID.length > 10, JSON.stringify(created).slice(0, 120));

  // ④a wrong password on an EXISTING account → 403 with the TRUE collapsed text.
  const wrongPw = await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: CFG, password: 'definitely-wrong', userUUID: UUID }),
  });
  const wrongPwBody = await j(wrongPw);
  t('save over existing account + wrong password → 403', wrongPw.status === 403, wrongPw.status);
  t('wrong-password text is the true collapsed message', typeof wrongPwBody.error === 'string' && wrongPwBody.error.includes('no longer exists'), wrongPwBody.error);

  // ④b DELETE the account (Danger-Zone path) → the SAME 403 + same text.
  const del = await fetch(`${BASE}/api/config/delete-user/${UUID}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  });
  t('account deleted', del.ok, del.status);
  const deadSave = await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: CFG, password: PW, userUUID: UUID }),
  });
  const deadBody = await j(deadSave);
  t('save with a DELETED account UUID → still 403 (collapsed shape, no oracle)', deadSave.status === 403, deadSave.status);
  t('deleted-account text is the SAME true collapsed message (previously a FALSE "already belongs" claim)', typeof deadBody.error === 'string' && deadBody.error === wrongPwBody.error, deadBody.error);

  // ③ the library PUT baseVersion guard the client now rides end-to-end.
  const created2 = await j(await fetch(`${BASE}/api/user`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW, config: CFG }),
  }));
  const U2 = created2.userUUID || created2.uuid;
  const libBody = {
    local_versions: [{ id: 't388v1', label: 'V1', createdAt: '2026-10-28T00:00:00.000Z', config: CFG }],
    activated_version_id: null, password: PW,
  };
  const put1 = await fetch(`${BASE}/api/config/library/${U2}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(libBody),
  });
  const put1Body = await j(put1);
  t('library PUT without baseVersion (legacy shape) still lands', put1.ok, `${put1.status} ${JSON.stringify(put1Body).slice(0, 120)}`);
  const newVersion = Number(put1Body.configVersion);
  t('library PUT bumps configVersion', Number.isFinite(newVersion) && newVersion > 0, newVersion);
  // The exact stale shape publishVersionFollow can now send: baseVersion below
  // the stored one (another session wrote first) → 409, other write survives.
  const put2 = await fetch(`${BASE}/api/config/library/${U2}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...libBody, local_versions: [{ id: 't388v2', label: 'V2', createdAt: '2026-10-28T00:00:00.000Z', config: CFG }], baseVersion: 1 }),
  });
  t('stale baseVersion → 409 (the guard publishVersionFollow now honors)', put2.status === 409, put2.status);
  const readback = await j(await fetch(`${BASE}/api/config/load/${U2}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  }));
  const labels = (readback.config?.local_versions || []).map((v) => v.label);
  t('the refused stale write did NOT clobber the newer library (V1 survives, V2 absent)', put2.status === 409 && labels.includes('V1') && !labels.includes('V2'), JSON.stringify(labels));
  const put3 = await fetch(`${BASE}/api/config/library/${U2}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...libBody, baseVersion: newVersion }),
  });
  t('current baseVersion → the PUT lands (no false 409)', put3.ok, put3.status);

  // cleanup: delete the probe account
  const del2 = await fetch(`${BASE}/api/config/delete-user/${U2}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  });
  t('probe account cleaned up', del2.ok, del2.status);
} catch (e) {
  t('E2E suite ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
  try { fs.rmSync(DB_DIR, { recursive: true, force: true }); } catch {}
}

console.log(`\ntask388: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
