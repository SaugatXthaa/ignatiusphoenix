// Task 281 — post-rotation production E2E: prove the NEW Turso token that
// Render holds can CONNECT, WRITE, READ-BACK, UPDATE and DELETE through the
// addon's REAL dashboard auth flow (not just /debug/userstore's connect ping):
//   POST /api/config/save            → INSERT INTO user_configs (create)
//   POST /api/config/load/<uuid>     → bcrypt verify + SELECT (login)
//   PUT  /api/config/update/<uuid>   → verified UPSERT (save)
//   POST /api/config/load/<uuid>     → read-back (persistence)
//   DELETE /api/config/delete-user   → purge (cleanup)
// (Run-1 lesson: POST /api/user + /stremio/:uuid/:enc is the SEPARATE Task-211
// compact-account subsystem on the `users` table — self-consistent, but NOT
// the dashboard login path. The dashboard pair save/load lives on user_configs.)
//
// Self-verify-then-reset protocol: every step uses a SCRATCH account created
// here and deleted in the `finally` block — the user's own data is never
// touched and the store ends exactly as it started.
//
// Usage: node scripts/task281_rotation_prod_e2e.mjs   (no env needed)

const BASE = process.env.T280_BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const j = (r) => r.json();

let pass = 0, fail = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { pass++; console.log(`PASS ${label}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${label}${detail ? ' — ' + detail : ''}`); }
};

const PASSWORD = 'T281!' + Math.random().toString(36).slice(2, 14) + 'Aa1';
const MARKER = `task281_${Date.now().toString(36)}`;

async function req(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000), // free-tier bcrypt can take seconds
  });
  let data = null;
  try { data = await j(r); } catch { /* non-JSON */ }
  return { status: r.status, data };
}

function scratchConfig(persisted) {
  return {
    configVersion: persisted ? 2 : 1,
    task281: { marker: MARKER, note: 'scratch account for Turso token rotation verification (deleted at the end)', persisted },
    sub_langs_primary: ['en'],
    sub_dual: true,
  };
}

let uuid = null;
let usersBefore = null, accountsBefore = null;
try {
  // 0. pre-state: store connected before we touch anything
  const pre = await req('GET', '/debug/userstore');
  ok(pre.status === 200 && pre.data?.connected === true, 'pre: /debug/userstore connected',
     `users=${pre.data?.users} accounts=${pre.data?.accounts} schema=${pre.data?.schema} lastError=${JSON.stringify(pre.data?.lastError)}`);
  usersBefore = pre.data?.users;
  accountsBefore = pre.data?.accounts;

  // 1. CREATE — the dashboard's own create flow: INSERT INTO user_configs
  const created = await req('POST', '/api/config/save', { config: scratchConfig(false), password: PASSWORD });
  ok(created.status === 200 && typeof created.data?.userUUID === 'string', 'create account (save → INSERT user_configs)',
     created.status === 200 ? `uuid=${created.data.userUUID.slice(0, 8)}…` : `HTTP ${created.status}: ${JSON.stringify(created.data).slice(0, 140)}`);
  uuid = created.data?.userUUID || null;
  if (!uuid) { console.log('TOKEN_VERIFY_E2E ' + pass + '/' + (pass + fail)); process.exit(1); }

  // 2. LOGIN — bcrypt-verified SELECT
  const login1 = await req('POST', `/api/config/load/${uuid}`, { password: PASSWORD });
  ok(login1.status === 200 && login1.data?.success === true, 'login (bcrypt verify + SELECT)',
     login1.status === 200 ? 'config echoed' : `HTTP ${login1.status}: ${JSON.stringify(login1.data).slice(0, 140)}`);

  // 3. UPDATE — verified upsert (second WRITE path)
  const upd = await req('PUT', `/api/config/update/${uuid}`, { password: PASSWORD, config: scratchConfig(true) });
  ok(upd.status === 200 && (upd.data?.success === true || upd.data?.ok === true), 'update config (verified UPSERT)',
     upd.status === 200 ? '' : `HTTP ${upd.status}: ${JSON.stringify(upd.data).slice(0, 140)}`);

  // 4. READ-BACK — the persisted flag must survive the round trip
  const login2 = await req('POST', `/api/config/load/${uuid}`, { password: PASSWORD });
  const echoed = login2.data?.config?.task281?.marker === MARKER && login2.data?.config?.task281?.persisted === true;
  ok(login2.status === 200 && echoed, 'read-back after update (persistence proven)',
     echoed ? 'marker + persisted flag survived' : `HTTP ${login2.status}: ${JSON.stringify(login2.data?.config || login2.data).slice(0, 140)}`);

  // 5. store mid-state
  const mid = await req('GET', '/debug/userstore');
  ok(mid.data?.connected === true && typeof mid.data?.users === 'number' && mid.data.users === (usersBefore || 1) + 1,
     'mid: store healthy with scratch row present', `users=${mid.data?.users} (before=${usersBefore}) lastError=${JSON.stringify(mid.data?.lastError)}`);
} catch (e) {
  ok(false, 'unexpected exception', e.message);
} finally {
  // 6. CLEANUP — scratch row deleted, store back to its pre-rotation state
  if (uuid) {
    const del = await req('DELETE', `/api/config/delete-user/${uuid}`, { password: PASSWORD });
    ok(del.status === 200 && del.data?.success === true, 'cleanup: scratch account deleted',
       del.status === 200 ? '' : `HTTP ${del.status}: ${JSON.stringify(del.data).slice(0, 140)}`);
    const post = await req('GET', '/debug/userstore');
    ok(post.data?.connected === true && post.data?.lastError == null && post.data?.users === usersBefore && post.data?.accounts === accountsBefore,
       'post: store back to pre-run shape, no lastError',
       `users=${post.data?.users}/${usersBefore} accounts=${post.data?.accounts}/${accountsBefore} tablesReady=${post.data?.tablesReady}`);
  } else {
    console.log('SKIP cleanup — no scratch account was created');
  }
}

console.log(`TOKEN_VERIFY_E2E ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
