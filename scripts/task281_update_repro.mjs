// Task 281 — isolated repro: does PUT /api/config/update 502 deterministically?
// create → wait → update → read-back → delete, with per-step timing.

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const PASSWORD = 'T281r!' + Math.random().toString(36).slice(2, 12) + 'Aa1';
const MARKER = `task281r_${Date.now().toString(36)}`;

async function req(method, path, body) {
  const t0 = Date.now();
  const r = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000),
  });
  const ms = Date.now() - t0;
  let data = null;
  try { data = await r.json(); } catch { /* non-JSON */ }
  return { status: r.status, data, ms };
}

const cfg = (v) => ({ configVersion: v, task281r: { marker: MARKER, v }, sub_langs_primary: ['en'] });

let uuid = null;
try {
  const boot0 = (await (await fetch(BASE + '/health')).json());
  console.log(`boot0 uptime=${boot0.uptime.toFixed(0)}s bootAt=${boot0.bootAt}`);

  const created = await req('POST', '/api/config/save', { config: cfg(Date.now()), password: PASSWORD });
  uuid = created.data?.userUUID || null;
  console.log(`create  ${created.status} ${created.ms}ms uuid=${uuid ? uuid.slice(0, 8) + '…' : 'NONE'}`);

  const login = await req('POST', `/api/config/load/${uuid}`, { password: PASSWORD });
  console.log(`login   ${login.status} ${login.ms}ms`);

  for (let i = 1; i <= 3; i++) {
    const upd = await req('PUT', `/api/config/update/${uuid}`, { password: PASSWORD, config: cfg(Date.now() + i) });
    console.log(`update#${i} ${upd.status} ${upd.ms}ms body=${JSON.stringify(upd.data).slice(0, 160)}`);
    if (upd.status !== 200) {
      const h = await (await fetch(BASE + '/health')).json();
      console.log(`  post-fail health: sameBoot=${h.bootAt === boot0.bootAt} uptime=${h.uptime.toFixed(0)}s`);
    }
  }

  const rb = await req('POST', `/api/config/load/${uuid}`, { password: PASSWORD });
  console.log(`readback ${rb.status} ${rb.ms}ms v=${rb.data?.config?.configVersion} markerV=${rb.data?.config?.task281r?.v}`);
} finally {
  if (uuid) {
    const del = await req('DELETE', `/api/config/delete-user/${uuid}`, { password: PASSWORD });
    console.log(`delete  ${del.status} ${del.ms}ms`);
  }
  const h = await (await fetch(BASE + '/health')).json();
  console.log(`end uptime=${h.uptime.toFixed(0)}s bootAt=${h.bootAt}`);
}
