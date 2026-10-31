// Task 404 — account protection (addon auth mode + trust revocation) battery.
// §1 static shape pins · §2 real-server E2E on a file DB (boot → protect →
// every credential-free door 403 → protected URL serves → dashboard + sync
// unaffected → RESTART persistence → unlock → trust revoke re-arms the
// second factor). Offline except §2's own loopback server.
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
import os from 'os';
import fs from 'fs';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`  ok ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ': ' + String(extra).slice(0, 200) : ''}`); } };
const j = async (r) => { try { return await r.json(); } catch { return {}; } };

// ══ §1 static shape pins ═════════════════════════════════════════════════════
console.log('§1 static shape pins');
{
  const us = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'userStore.cjs'), 'utf8');
  t('store: addon_protected idempotent column migration', us.includes('ALTER TABLE users ADD COLUMN addon_protected INTEGER DEFAULT 0'));
  t('store: setAddonProtected / isAddonProtected / loadAddonProtectedUuids exist', /async function setAddonProtected\(/.test(us) && /async function isAddonProtected\(/.test(us) && /async function loadAddonProtectedUuids\(/.test(us));
  t('store: the three are exported', us.includes('setAddonProtected, isAddonProtected, loadAddonProtectedUuids'));

  const ix = fs.readFileSync(path.join(ROOT, 'src', 'index.js'), 'utf8');
  t('gate: eager-loaded Set + shared 403 body + uuidFromAccountSid inverse', ix.includes('const addonProtectedMem = new Set()') && ix.includes("const ADDON_PROTECTED_403 = 'This account protects its addon") && /function uuidFromAccountSid\(sid\)/.test(ix));
  t('gate: segmentConfigMiddleware refuses every resolved account identity (4 arms, incl. the s-form alias arm whose syncId stays null)', /const protectedIdentityUuid = uuidSegment\s*\n\s*\|\| \(accountAliased \? uuidFromAccountSid\(m\[1\]\.slice\(1\)\) : null\)\s*\n\s*\|\| \(syncId && isAccountSegmentSid\(syncId\) \? uuidFromAccountSid\(syncId\) : null\)\s*\n\s*\|\| \(typeof req\.query\?\.sync_id === 'string' && isAccountSegmentSid\(req\.query\.sync_id\.trim\(\)\) \? uuidFromAccountSid\(req\.query\.sync_id\.trim\(\)\) : null\);/.test(ix));
  t('gate: the refusal fires BEFORE the install-hint stamp (no side effects on refused hits)', ix.indexOf('if (protectedIdentityUuid && addonProtectedMem.has(protectedIdentityUuid))') < ix.indexOf('noteInstallHit(uuidSegment, userStore.HINT_MAIN)'));
  t('gate: version aliases refuse under a protected account (uuid bearer family)', /Task 404: a version alias under a PROTECTED account refuses too[\s\S]{0,700}addonProtectedMem\.has\(uuid\.toLowerCase\(\)\)/.test(ix));
  t('routes: /api/account/addon-mode + /api/account/trust/revoke mounted', ix.includes("app.post('/api/account/addon-mode/:userUUID'") && ix.includes("app.post('/api/account/trust/revoke/:userUUID'"));
  t('routes: the /update auth shape (login-lock + verify + second factor + lock-map update)', /const modeLock = loginLockState\(userUUID\);/.test(ix) && /await userStore\.setAddonProtected\(userUUID, mode === 'protected'\);/.test(ix) && /addonProtectedMem\.add\(userUUID\.toLowerCase\(\)\);/.test(ix) && /addonProtectedMem\.delete\(userUUID\.toLowerCase\(\)\);/.test(ix));
  t('routes: protected response mints the Task-211 URL via encryptText', ix.includes('userStore.encryptText(creds.password)'));
  t('is-trusted: addonProtected rides the identity GET', /const addonProtected = await userStore\.isAddonProtected\(uuid\);/.test(ix) && /res\.json\(\{ trusted, requiresAddonPassword: ACCOUNT_ADDON_PASSWORD_SET, addonProtected \}\);/.test(ix));
  t('Task-211 two-segment form is NOT gated (it IS the auth)', (() => {
    // the stremioUserAuthMiddleware body must not read the Set
    const mid = ix.slice(ix.indexOf('async function stremioUserAuthMiddleware'), ix.indexOf('// ──────────── Task 231'));
    return !mid.includes('addonProtectedMem');
  })());

  const cfg = fs.readFileSync(path.join(ROOT, 'public', 'configure.js'), 'utf8');
  t('UI: Addon access card (title + status row + arm pattern)', cfg.includes('"Addon access"') && cfg.includes('addonAccessArm === "protect" ? "Really protect? Press again"') && cfg.includes('addonAccessArm === "trust" ? "Really revoke? Press again"'));
  t('UI: card sits signed-in-only between Security Email and Danger Zone', cfg.indexOf('"Addon access"') > 0 && cfg.indexOf('"Addon access"') < cfg.indexOf('"Danger Zone"') && cfg.indexOf('"Security Email"') < cfg.indexOf('"Addon access"'));
  t('UI: protected-URL copy field + trust row gated on requiresAddonPassword', cfg.includes('copyProtectedUrl') && cfg.includes('Your protected install URL') && /requiresAddonPassword \? h\("div", \{ style: \{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", paddingTop: "4px" \} \},/.test(cfg));
  const html = fs.readFileSync(path.join(ROOT, 'public', 'configure.html'), 'utf8');
  t('buster: configure.js hand pin bumped to v282 (Task 417b polish)', html.includes('/public/configure.js?v=282'), (html.match(/configure\.js\?v=\d+/) || [])[0]);

  // uuidFromAccountSid ↔ sidForUuid round trip (pure logic, mirrored shape)
  const u = 'a1b2c3d4-e5f6-4789-a012-3456789abcde';
  const sid = 'u' + u.replace(/-/g, '');
  const back = `${sid.slice(1, 9)}-${sid.slice(9, 13)}-${sid.slice(13, 17)}-${sid.slice(17, 21)}-${sid.slice(21, 33)}`.toLowerCase();
  t('uuidFromAccountSid: deterministic inverse of sidForUuid shape', back === u, back);
}

// ══ §2 real-server E2E ═══════════════════════════════════════════════════════
console.log('§2 real-server E2E (file DB, ADDON_PASSWORD set, restart persistence)');
const PORT = 7170;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_DIR = path.join(os.tmpdir(), `task404-db-${Date.now()}`);
fs.mkdirSync(DB_DIR, { recursive: true });
const SYNC_FILE = path.join(DB_DIR, 'sync.json');
const DB_URL = `file://${path.join(DB_DIR, 'main.db')}`;
const BOOT_ENV = { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, DATABASE_URL: DB_URL, SECRET_KEY: 'task404-local-e2e', ADDON_PASSWORD: 'task404-addon-pw' };
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
function boot() {
  const s = spawn('node', ['src/index.js'], { cwd: ROOT, env: BOOT_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  s.stdout.on('data', (d) => { log += d; });
  s.stderr.on('data', (d) => { log += d; });
  s.log = () => log;
  return s;
}
const POST = (p, body, extra = {}) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...extra, body: JSON.stringify(body) });

let server = boot();
try {
  t('server boots', await waitUp(), server.log().slice(-300));

  const PW = 'Task404!probe';
  const created = await j(await POST('/api/user', { password: PW, config: { source_4khdhub: 'on', note: 'task404' } }));
  const UUID = created.userUUID || created.uuid;
  t('account created even with ADDON_PASSWORD set (Task-335 creation-public ruling preserved)', typeof UUID === 'string' && UUID.length > 10, JSON.stringify(created).slice(0, 120));

  // ── open mode: everything serves ──
  const trust0 = await j(await fetch(`${BASE}/api/config/is-trusted/${UUID}`));
  t('open mode: is-trusted carries addonProtected:false', trust0.addonProtected === false && trust0.requiresAddonPassword === true, JSON.stringify(trust0));
  const man0 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('open mode: legacy credential-free manifest 200', man0.status === 200, man0.status);
  const str0 = await fetch(`${BASE}/stremio/${UUID}/stream/movie/tt1375666.json`);
  const str0b = await j(str0);
  t('open mode: legacy stream door serves the Stremio contract (200 {streams[]})', str0.status === 200 && Array.isArray(str0b.streams), `${str0.status} ${JSON.stringify(str0b).slice(0, 80)}`);

  // ── protect ──
  const badMode = await POST(`/api/account/addon-mode/${UUID}`, { password: PW, mode: 'weird' });
  t('mode toggle validates the mode value (400)', badMode.status === 400, badMode.status);
  const wrongPw = await POST(`/api/account/addon-mode/${UUID}`, { password: 'nope', mode: 'protected' });
  t('mode toggle refuses a wrong password (401)', wrongPw.status === 401, wrongPw.status);
  const prot = await j(await POST(`/api/account/addon-mode/${UUID}`, { password: PW, addonPassword: 'task404-addon-pw', mode: 'protected' }));
  t('protect succeeds (trusted + addonPassword) and mints the protected URL', prot.success === true && typeof prot.protectedInstallUrl === 'string' && prot.protectedInstallUrl.includes(`/stremio/${UUID}/`), JSON.stringify(prot).slice(0, 160));

  // ── protected: every credential-free door refuses ──
  const man1 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  const man1b = await j(man1);
  t('protected: manifest 403 with the honest body', man1.status === 403 && typeof man1b.error === 'string' && man1b.error.startsWith('This account protects its addon'), `${man1.status} ${JSON.stringify(man1b).slice(0, 80)}`);
  const str1 = await fetch(`${BASE}/stremio/${UUID}/stream/movie/tt1375666.json`);
  t('protected: stream 403', str1.status === 403, str1.status);
  const sub1 = await fetch(`${BASE}/stremio/${UUID}/subtitles/movie/tt1375666.json`);
  t('protected: subtitles 403', sub1.status === 403, sub1.status);
  const dbg1 = await fetch(`${BASE}/stremio/${UUID}/debug/stream`);
  t('protected: debug/stream 403', dbg1.status === 403, dbg1.status);
  const sAlias = await fetch(`${BASE}/su${UUID.replace(/-/g, '')}/stream/movie/tt1375666.json`);
  t('protected: account-shaped s-form alias 403', sAlias.status === 403, sAlias.status);
  const verAlias = await fetch(`${BASE}/stremio/${UUID}-vtest123/manifest.json`);
  t('protected: version alias 403 (same bearer family)', verAlias.status === 403, verAlias.status);
  const cfg1 = await fetch(`${BASE}/stremio/${UUID}/configure`);
  t('protected: /configure stays reachable (the unlock path)', cfg1.status === 200, cfg1.status);
  t('protected: the refusal answers the query-arm shape too', (await fetch(`${BASE}/stremio/x/stream/movie/tt1.json?sync_id=u${UUID.replace(/-/g, '')}`)).status === 403);

  // ── the authenticated form serves ──
  const encPart = prot.protectedInstallUrl.split(`/stremio/${UUID}/`)[1].split('/')[0];
  const pman = await fetch(`${BASE}/stremio/${UUID}/${encPart}/manifest.json`);
  t('protected URL serves the manifest (Task-211 form = the auth)', pman.status === 200, pman.status);
  const pstr = await fetch(`${BASE}/stremio/${UUID}/${encPart}/stream/movie/tt1375666.json`);
  const pstrb = await j(pstr);
  t('protected URL serves /stream (Stremio contract holds under protection)', pstr.status === 200 && Array.isArray(pstrb.streams), `${pstr.status} ${JSON.stringify(pstrb).slice(0, 80)}`);
  const badEnc = await fetch(`${BASE}/stremio/${UUID}/definitely-not-a-credential/manifest.json`);
  t('wrong credential on the auth form → 403 (Task-211 unchanged)', badEnc.status === 403, badEnc.status);

  // ── dashboard + sync unaffected ──
  // NOTE (measured): with ADDON_PASSWORD set, /api/config/save requires the
  // addon password UNCONDITIONALLY (line-shape gate, not trust-conditional)
  // and the load route is POST /api/config/load/:userUUID (uuid in the path).
  // A successful save is what TRUSTS the account — creation leaves it
  // untrusted.
  const save1 = await POST('/api/config/save', { uuid: UUID, password: PW, addonPassword: 'task404-addon-pw', config: { source_4khdhub: 'on', note: 'task404-b' } });
  t('protected: dashboard save still works (with the deployment addon password)', save1.ok, save1.status);
  const load1 = await j(await POST(`/api/config/load/${UUID}`, { password: PW, addonPassword: 'task404-addon-pw' }));
  t('protected: dashboard load still works (password door never gated)', load1 && (load1.success !== false) && (load1.config || load1.settings || load1.userUUID), JSON.stringify(load1).slice(0, 100));
  const SID = 'stest404abc';
  const anonSet = await POST(`/api/config/${SID}`, { source_4khdhub: 'on', note: 'anon' });
  t('anonymous sync segment settable while a protected account exists', anonSet.ok || anonSet.status === 200, anonSet.status);
  const anonGet = await fetch(`${BASE}/s${SID}/manifest.json`);
  t('anonymous s-form segment serves unaffected (sync intact)', anonGet.status === 200, anonGet.status);
  const anonCfg = await fetch(`${BASE}/api/config/${SID}`);
  const anonCfgB = await j(anonCfg);
  t('the addon_protected flag never enters any config payload', !JSON.stringify(anonCfgB).includes('addon_protected'), JSON.stringify(anonCfgB).slice(0, 100));

  // ── RESTART persistence (boot eager-load) ──
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 800));
  server = boot();
  t('server re-boots on the same DB', await waitUp(), server.log().slice(-300));
  const man2 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('protection SURVIVES a restart (boot eager-load is authoritative)', man2.status === 403, man2.status);
  const pman2 = await fetch(`${BASE}/stremio/${UUID}/${encPart}/manifest.json`);
  t('protected URL still serves after the restart', pman2.status === 200, pman2.status);

  // ── unlock restores ──
  const open1 = await j(await POST(`/api/account/addon-mode/${UUID}`, { password: PW, addonPassword: 'task404-addon-pw', mode: 'open' }));
  t('unlock succeeds', open1.success === true && open1.mode === 'open', JSON.stringify(open1).slice(0, 120));
  const man3 = await fetch(`${BASE}/stremio/${UUID}/manifest.json`);
  t('unlock: legacy credential-free manifest serves again (no reinstall needed)', man3.status === 200, man3.status);
  t('unlock: no protectedInstallUrl on the open response', open1.protectedInstallUrl === undefined);

  // ── trust revoke re-arms the second factor ──
  const trust1 = await j(await fetch(`${BASE}/api/config/is-trusted/${UUID}`));
  t('trusted before revoke (the successful save re-trusted the account)', trust1.trusted === true, JSON.stringify(trust1));
  const rev1 = await POST(`/api/account/trust/revoke/${UUID}`, { password: PW, addonPassword: 'task404-addon-pw' });
  t('trust revoke succeeds', rev1.ok, rev1.status);
  const trust2 = await j(await fetch(`${BASE}/api/config/is-trusted/${UUID}`));
  t('is-trusted now answers trusted:false', trust2.trusted === false, JSON.stringify(trust2));
  const loadNoFactor = await POST(`/api/config/load/${UUID}`, { password: PW });
  t('revoke re-arms the second factor: load WITHOUT addonPassword → 401', loadNoFactor.status === 401, loadNoFactor.status);
  const revNoFactor = await POST(`/api/account/trust/revoke/${UUID}`, { password: PW });
  t('revoke itself requires the second factor once untrusted → 401', revNoFactor.status === 401, revNoFactor.status);
  // LAST (it re-trusts): the load route grants trust on a correct second
  // factor (Task-200 doctrine) — every no-factor assertion must run above.
  const loadWithFactor = await POST(`/api/config/load/${UUID}`, { password: PW, addonPassword: 'task404-addon-pw' });
  t('load WITH the addon password → 200 (the honest second factor)', loadWithFactor.ok, loadWithFactor.status);
  const trust3 = await j(await fetch(`${BASE}/api/config/is-trusted/${UUID}`));
  t('the factor-proving load RE-GRANTED trust (Task-200 recovery path)', trust3.trusted === true, JSON.stringify(trust3));
} catch (e) {
  t('§2 ran to completion', false, e?.stack || e?.message || e);
} finally {
  try { server.kill('SIGTERM'); } catch {}
  try { fs.rmSync(DB_DIR, { recursive: true, force: true }); } catch {}
}

console.log(`\ntask404_account_protection: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
