// Task 613: create a NEW user account in PRODUCTION with the owner's exact
// uploaded config export (phoenix-config-2026-11-23.json) — the owner's own
// order: "do create a uuid as a user in production use the same my
// configuration and do check whats causing the issue".
// Credentials land in /home/z/my-project/.secrets/task613_account.json (0600)
// — NEVER echoed, NEVER committed. Idempotent: if a saved account already
// exists and authenticates, reuse it (no account spam across re-runs).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const CREDS_PATH = '/home/z/my-project/.secrets/task613_account.json';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const exported = JSON.parse(readFileSync('/home/z/my-project/upload/phoenix-config-2026-11-23.json', 'utf8'));
const config = exported.config;
if (!config || typeof config !== 'object') { console.error('FAIL: upload config missing'); process.exit(1); }
console.log(`upload config: ${Object.keys(config).length} keys, sources-on=${Object.entries(config).filter(([k, v]) => k.startsWith('source_') && v === 'on').length}, max_timeout=${config.max_timeout}, bitrate range keys=${Object.keys(config).filter(k => /bitrate/.test(k)).join(',') || '(none except ' + (config.keep_unknown_bitrate ?? 'absent') + ')'}`);

let creds = null;
if (existsSync(CREDS_PATH)) {
  try {
    creds = JSON.parse(readFileSync(CREDS_PATH, 'utf8'));
    console.log(`existing saved account ${creds.uuid.slice(0, 8)}… — testing auth reuse`);
    const m = await fetch(`${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}/manifest.json`, { signal: AbortSignal.timeout(30000) });
    if (m.ok) {
      const j = await m.json();
      console.log(`REUSE ok: manifest id=${j.id} version=${j.version}`);
      process.exit(0);
    }
    console.log(`REUSE failed (HTTP ${m.status}) — creating a fresh account`);
  } catch (e) { console.log(`REUSE failed (${e.message}) — creating a fresh account`); }
}

const password = randomBytes(24).toString('base64url');
const t0 = Date.now();
const res = await fetch(`${BASE}/api/user`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password, config }),
  signal: AbortSignal.timeout(60000),
});
const body = await res.json().catch(() => ({}));
console.log(`POST /api/user → HTTP ${res.status} in ${Date.now() - t0}ms`);
if (!res.ok || !body.uuid) {
  console.error('CREATE FAILED:', JSON.stringify(body).slice(0, 400));
  process.exit(1);
}
creds = { uuid: body.uuid, encryptedPassword: body.encryptedPassword, password, createdAt: new Date().toISOString() };
writeFileSync(CREDS_PATH, JSON.stringify(creds, null, 2), { mode: 0o600 });
chmodSync(CREDS_PATH, 0o600);
console.log(`CREATED account uuid=${creds.uuid} (credentials saved 0600, not echoed)`);

// Verify BOTH install URL forms resolve the same stored config.
const m1 = await fetch(`${BASE}/stremio/${creds.uuid}/manifest.json`, { signal: AbortSignal.timeout(30000) });
const j1 = await m1.json().catch(() => null);
console.log(`one-segment manifest → HTTP ${m1.status} id=${j1?.id || '?'} version=${j1?.version || '?'} resources=${Array.isArray(j1?.resources) ? j1.resources.map(r => r.name).join('|') : '?'}`);
const m2 = await fetch(`${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}/manifest.json`, { signal: AbortSignal.timeout(30000) });
const j2 = await m2.json().catch(() => null);
console.log(`two-segment manifest → HTTP ${m2.status} id=${j2?.id || '?'} version=${j2?.version || '?'}`);
console.log(j1?.id && j2?.id ? 'REPLICA READY' : 'REPLICA NOT READY');
