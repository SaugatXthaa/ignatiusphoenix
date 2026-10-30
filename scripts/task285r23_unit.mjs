// Task 285 r23 unit — the THREE owner-decision items from security-audit
// run-1's NEEDS-VALIDATION.md (user: "Do the 3 owners decision what it need
// to be done, items in NEEDS-VALIDATION.md (email-reset factor, Turso quota
// check, config-less version rows)").
//
//   1. email-sole-reset-factor  — the 404/409 oracle classes are GONE:
//      /api/credential/reset/verify + /api/credential/reset (email path)
//      answer ONE byte-identical 403 (the user's dictated mismatch text)
//      for unknown uuid / no-email / mismatch. The existence pre-check and
//      the no-email constant no longer exist. Store layer still reports the
//      internal reason (log-only). Client shows server text verbatim and
//      carries a STATIC no-email hint (no oracle).
//   2. storage-accumulation     — durable uploads carry DAILY budgets:
//      per-client (memory, xffClientKey) + global (DB SUM(bytes) via the
//      indexed uploadsDayBytes read), env-tunable, over-budget → durable:
//      false + durableNote (never a 5xx). Schema adds uploads_created_at_idx.
//   3. version-entry-configless-skip — the version-install heal + the
//      bridge treat a missing version.config as {} (inherited-empty):
//      an anonymous POST /api/config/:sid under such a sid can no longer
//      stick; /save + /update + /api/user + /library all shape
//      local_versions through ONE shared normalizeLocalVersionsForEmbed
//      so a config-less row can no longer be created.
//
// Behavioral tests run against a REAL booted server (file DB) plus source
// pins, mirroring the r13/r14 battery doctrine.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repoRoot = new URL('..', import.meta.url).pathname;
const indexSrc = fs.readFileSync(repoRoot + 'src/index.js', 'utf8');
const storeSrc = fs.readFileSync(repoRoot + 'src/utils/userStore.cjs', 'utf8');
const clientSrc = fs.readFileSync(repoRoot + 'public/configure.js', 'utf8');
const htmlSrc = fs.readFileSync(repoRoot + 'public/configure.html', 'utf8');

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

// ── source pins ────────────────────────────────────────────────────────────
// 1. email-reset factor collapse
check(!indexSrc.includes('CREDENTIAL_RESET_NOEMAIL_ERROR'), '1: no-email constant removed');
check(!indexSrc.includes('No security email is set on this account'), '1: no-email wire text removed');
check(!/res\.status\(409\)\.json\(\{ error: CREDENTIAL_RESET_/.test(indexSrc), '1: zero 409 classes in the reset/verify routes');
check(!/res\.status\(404\)\.json\(\{ error: 'No account found for that UUID' \}\)[\s\S]{0,400}verifySecurityEmail/.test(indexSrc), '1: verify has NO existence pre-check before the email verdict');
check((indexSrc.match(/return res\.status\(403\)\.json\(\{ error: CREDENTIAL_RESET_VERIFY_ERROR \}\);/g) || []).length >= 2, '1: BOTH verify + reset email paths share the one 403 shape');
check(/verify rejected \(\$\{verdict\.reason\}\)/.test(indexSrc), '1: internal reason logged server-side only (diagnostics without a wire oracle)');
check(indexSrc.includes("const CREDENTIAL_RESET_VERIFY_ERROR = 'Email address not verified with your added security email address.';"), '1: the user-dictated exact text is THE failure shape');
check(!clientSrc.includes('No security email is set'), '1: client carries no stale no-email wire text');
check(clientSrc.includes('Accounts without a security email cannot reset by email.'), '1: client keeps the STATIC honest hint (no oracle)');
check(clientSrc.includes('r23: the server answers the SAME unified 403 text'), '1: client comment documents the collapse');

// 2. durable byte budgets
check(indexSrc.includes('const durableDayBytes = new Map();'), '2: per-client daily durable counter declared');
check(indexSrc.includes('UPLOAD_DURABLE_PER_CLIENT_DAY_BYTES') && indexSrc.includes('UPLOAD_DURABLE_GLOBAL_DAY_BYTES'), '2: both budget env tiers present');
check(indexSrc.includes("userStore.uploadsDayBytes(dayStart).catch(() => null)"), '2: global budget reads the DB day-sum (fail-soft on DB error)');
check(indexSrc.includes('daily durable storage budget reached'), '2: over-budget = honest durable:false note (never a 5xx)');
check(storeSrc.includes('CREATE INDEX IF NOT EXISTS uploads_created_at_idx ON uploads(created_at)'), '2: schema adds the created_at index for the day-sum read');
check(storeSrc.includes('async function uploadsDayBytes(dayStartStr)'), '2: store exposes uploadsDayBytes');
check(/SELECT COALESCE\(SUM\(bytes\), 0\) AS total FROM uploads WHERE created_at >= \$1/.test(storeSrc), '2: day-sum query is aggregate-only (no row payloads)');
check(storeSrc.includes('saveUpload, getUpload, cleanupOldUploads, uploadsDayBytes,'), '2: uploadsDayBytes exported');
// r23 follow-up: the measured durable-row limit (16MB OK / 20MB rejected) → chunked persistence
check(storeSrc.includes('CREATE TABLE IF NOT EXISTS upload_chunks') && storeSrc.includes('PRIMARY KEY (name, part)'), '2b: upload_chunks table (part-ordered slices)');
check(storeSrc.includes('ALTER TABLE uploads ADD COLUMN parts INTEGER DEFAULT 1'), '2b: uploads.parts idempotent migration');
check(storeSrc.includes('UPLOAD_BLOB_CHUNK_BYTES'), '2b: chunk threshold env-tunable (default 8MB — 2× under the measured failure point)');
check(/metadata LAST[\s\S]{0,200}INSERT INTO uploads \(name, mime, bytes, data, parts\)/.test(storeSrc), '2b: metadata row written LAST (a partial chunk write is never readable)');
check(/rows\.length !== parts\) return null/.test(storeSrc), '2b: reassembly fails HONESTLY on a missing chunk (never truncated bytes)');
check(storeSrc.includes("DELETE FROM upload_chunks WHERE created_at < ?"), '2b: chunk rows sweep with the same retention cutoff');

// 3. config-less version rows
check(indexSrc.includes('const versionCfg = (version.config && typeof version.config === \'object\') ? version.config : {};'), '3: version-install heal treats a missing config as {}');
check(!/if \(version\.config && typeof version\.config === 'object'\) \{\n    const existing = configSync\.getEntry\(versionSid\);/.test(indexSrc), '3: the heal no longer SKIPS config-less versions');
check(!indexSrc.includes("if (!v || typeof v.config !== 'object' || !v.config) continue;"), '3: the bridge no longer skips config-less embeds');
check((indexSrc.match(/const vCfg = \(v\.config && typeof v\.config === 'object'\) \? v\.config : \{\};/) || []).length === 1, '3: bridge converges config-less embeds to inherited-empty');
check((indexSrc.match(/if \(config\.local_versions !== undefined\) configWithTimestamp\.local_versions = normalizeLocalVersionsForEmbed\(config\.local_versions\);/g) || []).length === 2, '3: /save + /update shape local_versions server-side');
check(indexSrc.includes('const configForCreate = (config.local_versions !== undefined)'), '3: /api/user shapes local_versions server-side (no const reassign)');
check((indexSrc.match(/normalizeLocalVersionsForEmbed\(local_versions\)/g) || []).length === 1, '3: library PUT uses the shared helper');
check(/const LIB_VERSION_CAP = 20;/.test(indexSrc) && !/const LIB_VERSION_CAP = 20;[\s\S]*?const LIB_VERSION_CAP = 20;/.test(indexSrc), '3: cap declared ONCE (helper owns it)');

// store-layer behavior of the shared helper (real execution, not just pins)
{
  const m = new Function('config', `
    const LIB_VERSION_CAP = 20;
    const LIB_KEYS = ['formatter_templates', 'local_versions', 'activated_version_id'];
    ${indexSrc.slice(indexSrc.indexOf('function normalizeLocalVersionsForEmbed'), indexSrc.indexOf('function bridgeVersionsIntoStore'))}
    return normalizeLocalVersionsForEmbed;
  `);
  const norm = m();
  const out = norm([
    { id: 'vabc1', label: 'L', createdAt: '2026-01-01T00:00:00.000Z', config: { res_1080: 'on', local_versions: ['nested'] } },
    { id: 'vabc2', label: 'no-config' },                       // config-less → {}
    { id: '', label: 'dropped' },                              // id-less → filtered
    null,                                                       // null row → survives map, filtered (id '')
    { id: 'vabc3', label: 'x', config: null },                  // null config → {}
  ]);
  check(out.length === 3, '3/helper: id-less + null rows filtered, 3 entries kept');
  check(out[0].config.res_1080 === 'on' && !('local_versions' in out[0].config), '3/helper: nested library keys stripped');
  check(out[1].config && Object.keys(out[1].config).length === 0, '3/helper: config-less entry lands with config:{}');
  check(out[2].config && Object.keys(out[2].config).length === 0, '3/helper: null-config entry lands with config:{}');
  check(typeof out[1].createdAt === 'string' && out[1].createdAt.length > 0, '3/helper: missing createdAt → epoch ISO');
  const big = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, label: `v${i}` }));
  check(norm(big).length === 20 && norm(big)[0].id === 'v10', '3/helper: cap-20 keeps the LAST 20 (dashboard ordering)');
}

// ── behavioral: REAL booted server (file DB) ───────────────────────────────
const PORT = 7361 + (process.pid % 40) * 3; // unique per run — no stale-port coupling
const PORT2 = PORT + 1;
const BASE = `http://127.0.0.1:${PORT}`;
const DBFILE = `${repoRoot}db/task285r23_unit.db`;
try { fs.rmSync(DBFILE, { force: true }); } catch {}
const LOCAL_DB_URL = `file://${DBFILE}`; // file:// (empty authority) — the pool's no-token local-SQLite form

function boot() {
  return spawn('node', ['src/index.js'], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: LOCAL_DB_URL, SECRET_KEY: 'task285r23-unit-secret', CREDENTIAL_RESET_KEY: 'r23-unit-key', SELF_PING: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
const j = (r) => r.json().catch(() => ({}));

const server = boot();
const children = () => [server, ...(globalThis.__server2 ? [globalThis.__server2] : [])];
const killAll = () => { for (const s of children()) { try { s.kill('SIGKILL'); } catch {} } };
process.on('exit', killAll);
const UNIFIED = 'Email address not verified with your added security email address.';
(async () => {
  check(await waitUp(), 'behavioral: server boots (file DB, no external deps)');

  // 1. the unified 403 shape — three DIFFERENT degenerate states, IDENTICAL wire bytes
  const unknown = await fetch(`${BASE}/api/credential/reset/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: '00000000-0000-4000-8000-000000000000', email: 'probe@example.com' }) });
  const unknownBody = JSON.stringify(await j(unknown.clone()));
  check(unknown.status === 403, `behavioral 1: unknown uuid → 403 (got ${unknown.status})`);
  check(unknownBody === JSON.stringify({ error: UNIFIED }), 'behavioral 1: unknown uuid body = the exact unified text');

  const created = await fetch(`${BASE}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'R23unit!pass', config: { note: 'r23' } }) }).then(j);
  const uuid = created.uuid || '';
  check(/^[0-9a-f-]{36}$/.test(uuid), 'behavioral: scratch account created (no email)');

  const noEmail = await fetch(`${BASE}/api/credential/reset/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid, email: 'probe@example.com' }) });
  const noEmailBody = JSON.stringify(await j(noEmail.clone()));
  check(noEmail.status === 403, `behavioral 1: no-email account → 403 (got ${noEmail.status})`);
  check(noEmailBody === unknownBody, 'behavioral 1: no-email body byte-identical to unknown-uuid body (zero oracle)');

  const withEmail = await fetch(`${BASE}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'R23unit!pass2', config: { note: 'r23b' }, securityEmail: 'R23User@Example.COM' }) }).then(j);
  const uuid2 = withEmail.uuid || '';
  const wrong = await fetch(`${BASE}/api/credential/reset/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: uuid2, email: 'other@example.com' }) });
  const wrongBody = JSON.stringify(await j(wrong.clone()));
  check(wrong.status === 403 && wrongBody === unknownBody, 'behavioral 1: mismatch body ALSO byte-identical (three states, one shape)');

  const right = await fetch(`${BASE}/api/credential/reset/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: uuid2, email: '  r23user@example.com  ' }) });
  check(right.status === 200 && (await j(right.clone())).ok === true, 'behavioral 1: correct email (case/space variant) → 200 ok');

  // reset email path shares the shape
  const resetNoEmail = await fetch(`${BASE}/api/credential/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid, newPassword: 'Whatever9x', email: 'x@y.test' }) });
  check(resetNoEmail.status === 403 && JSON.stringify(await j(resetNoEmail.clone())) === unknownBody, 'behavioral 1: reset email path → the same unified 403');
  const resetWrongKey = await fetch(`${BASE}/api/credential/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: uuid2, newPassword: 'Whatever9x', resetKey: 'wrong' }) });
  check(resetWrongKey.status === 403, 'behavioral 1: owner key path intact (wrong key → 403)');
  const resetKey = await fetch(`${BASE}/api/credential/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid, newPassword: 'KeyPathR23x', resetKey: 'r23-unit-key' }) });
  check(resetKey.status === 200 && (await j(resetKey.clone())).success === true, 'behavioral 1: correct owner key still resets (fallback path)');

  // 3. the config-less heal — END-TO-END: poisoned store entry under a
  // config-less version sid cannot survive a version-URL hit.
  // Create the account config WITH a config-less version row through the
  // normalized write path is impossible now (that's the point) — so shape
  // the degenerate row the way a LEGACY client would have and save it via
  // /update (the normalizer keeps unknown-shape rows' ids but forces
  // config:{}), then poison the version sid anonymously and hit the
  // version URL: the heal must re-align to inherited-empty.
  const vid = `v${Date.now().toString(36)}r23ab`;
  const upd = await fetch(`${BASE}/api/config/update/${uuid2}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'R23unit!pass2', config: { note: 'r23c', local_versions: [{ id: vid, label: 'CfgLess' }] } }) }).then(j);
  check(upd.success === true, 'behavioral 3: /update accepts the payload');
  const loaded = await fetch(`${BASE}/api/config/load/${uuid2}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'R23unit!pass2' }) }).then(j);
  const row = (loaded.config?.local_versions || []).find((v) => v.id === vid);
  check(!!row && row.config && typeof row.config === 'object' && Object.keys(row.config).length === 0, 'behavioral 3: the would-be config-less row persisted with config:{} (normalizer)');

  // poison the version sid anonymously, then hit the version stream URL
  const poison = { sources_cineby: 'on', res_2160: 'on', poisoned_marker: 'r23-anon-post' };
  const p = await fetch(`${BASE}/api/config/${vid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(poison) });
  check(p.status === 200, 'behavioral 3: anonymous sid POST lands (the audit attack primitive)');
  const before = await fetch(`${BASE}/api/config/${vid}`).then(j);
  check(before && before.config && before.config.poisoned_marker === 'r23-anon-post', 'behavioral 3: poison reads back before the heal hit');

  const vHit = await fetch(`${BASE}/stremio/${uuid2}-${vid}/stream/movie/tt0111161.json`);
  check(vHit.status === 200, `behavioral 3: version stream URL resolves (HTTP ${vHit.status})`);
  const after = await fetch(`${BASE}/api/config/${vid}`).then(j);
  check(after && after.config && after.config.poisoned_marker === undefined && after.config.sync_id === vid, 'behavioral 3: poison GONE after the version hit (heal re-aligned to inherited-empty)');

  // 2. upload budgets — over-budget path without touching the real DB: boot
  // a SECOND server with a 1-byte global budget; its durable store is the
  // file DB (enabled) → the budget read works and the save is skipped.
  const server2 = spawn('node', ['src/index.js'], {
    cwd: repoRoot,
    env: { ...process.env, PORT: String(PORT2), DATABASE_URL: LOCAL_DB_URL, SECRET_KEY: 'task285r23-unit-secret', UPLOAD_DURABLE_GLOBAL_DAY_BYTES: '1', SELF_PING: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server2.stderr.on('data', (d) => { if (String(d).includes('Error')) console.log('[server2]', String(d).slice(0, 200)); });
  globalThis.__server2 = server2;
  let up2ok = false;
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT2}/health`); if (r.ok) { up2ok = true; break; } } catch {} await new Promise((r) => setTimeout(r, 500)); }
  check(up2ok, 'behavioral 2: budget server boots (1-byte global cap)');
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080600000,1f15c4890000000a49444154789c6300010000050001,0d0a2db4'.replaceAll(',', ''), 'hex');
  const up = await fetch(`http://127.0.0.1:${PORT2}/api/upload?name=r23budget.png`, { method: 'POST', body: png, headers: { 'Content-Type': 'application/octet-stream' } });
  const upBody = await j(up.clone());
  check(up.status === 200 && upBody.ok === true, `behavioral 2: over-budget upload still 200s (disk-only, never a 5xx) ${up.status} ${JSON.stringify(upBody).slice(0, 120)}`);
  check(upBody.durable === false && typeof upBody.durableNote === 'string' && upBody.durableNote.includes('budget'), 'behavioral 2: honest durable:false + budget note (global cap 1 byte)');
  if (upBody.url) {
    // hostUrlFromReq builds an https origin (prod is TLS-terminated; local is
    // plain http — pre-existing cosmetics, not the r23 change) — fetch http.
    const back = await fetch(upBody.url.replace(/^https:\/\//, 'http://'));
    check(back.status === 200 && back.headers.get('content-type') === 'image/png', 'behavioral 2: the file still SERVES from the instance disk');
  } else check(false, 'behavioral 2: the file still SERVES from the instance disk (no url in response)');
  const up2 = await fetch(`http://127.0.0.1:${PORT2}/api/upload?name=r23budget2.png`, { method: 'POST', body: png, headers: { 'Content-Type': 'application/octet-stream' } });
  const up2Body = await j(up2.clone());
  check(up2.status === 200 && up2Body.durable === false, 'behavioral 2: budget holds across requests (per-client counter too)');
  server2.kill('SIGKILL');

  // 2b. chunked persistence — REAL store round-trip (file DB, same libsql
  // dialect): a 20MB buffer must persist through upload_chunks and read back
  // BYTE-IDENTICAL; the legacy small path stays single-row.
  {
    process.env.DATABASE_URL = LOCAL_DB_URL; // the store reads env directly (no configure seam)
    process.env.SECRET_KEY = 'task285r23-unit-secret';
    delete process.env.TURSO_AUTH_TOKEN;
    const store = require(repoRoot + 'src/utils/userStore.cjs');
    const big = Buffer.alloc(20 * 1024 * 1024, 0x61);
    big.write('\x89PNG\r\n\x1a\n', 0);
    const name = `r23chunk-${Date.now()}.png`;
    await store.saveUpload(name, 'image/png', big);
    const back = await store.getUpload(name);
    check(back && back.data && back.data.length === big.length && back.data.equals(big), 'behavioral 2b: 20MB upload persists CHUNKED and reads back byte-identical');
    check(back && back.bytes === big.length, 'behavioral 2b: metadata bytes echo the full size (budget accounting stays logical)');
    const small = Buffer.from('89504e470d0a1a0a', 'hex');
    const nameS = `r23small-${Date.now()}.png`;
    await store.saveUpload(nameS, 'image/png', small);
    const backS = await store.getUpload(nameS);
    check(backS && backS.data.equals(small), 'behavioral 2b: small upload stays single-row (legacy path intact)');
    const missing = await store.getUpload('r23-nonexistent-name');
    check(missing === null, 'behavioral 2b: unknown name → null');
  }

  // cleanup scratch accounts
  await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'KeyPathR23x' }) });
  await fetch(`${BASE}/api/config/delete-user/${uuid2}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'R23unit!pass2' }) });

  console.log(`\nr23 unit: ${failures === 0 ? 'ALL GREEN' : failures + ' FAILURES'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('SUITE ERROR:', e); killAll(); process.exit(1); }).finally(() => {
  setTimeout(() => { killAll(); try { fs.rmSync(DBFILE, { force: true }); } catch {} }, 300);
});
