// Task 601 — warm login/save latency measurement on production with a
// throwaway account (created + purged in the same run; the Task-599b pattern).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task601-latency-pw';
const { randomUUID } = await import('crypto');
const uuid = randomUUID();

const j = async (label, url, opts = {}, timeoutMs = 120000) => {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    console.log(`${label}: HTTP ${res.status} in ${Date.now() - t0}ms${body && body.error ? ' err=' + body.error : ''}`);
    return { status: res.status, body, ms: Date.now() - t0 };
  } finally { clearTimeout(t); }
};
const post = (url, body, to) => j(url, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, to);

try {
  // create (this IS a save-config write — times the create path)
  const created = await j('create', '/api/config/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD, config: { sub_langs_primary: 'en,ne', sub_dual: 'on', tr_enabled: 'on', tr_provider: 'gemini', tr_target_langs: 'en,ne' } }) });
  if (created.status !== 200) throw new Error('create failed');
  const u = created.body.userUUID || uuid;
  // warm save (update)
  await j('save#2 (update)', '/api/config/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uuid: u, password: PASSWORD, config: { sub_langs_primary: 'en,ne,ko', sub_dual: 'on' } }) });
  // warm load ×2 (the login box path)
  const l1 = await j('load#1 (login)', `/api/config/load/${u}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  await j('load#2 (login again)', `/api/config/load/${u}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  console.log(`SUMMARY warm-save=${''} create=${created.ms}ms load1=${l1.ms}ms (uuid ${u})`);
  // purge ×3
  for (let i = 1; i <= 3; i++) {
    const del = await j(`purge try${i}`, `/api/config/delete-user/${u}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    if (del.status === 200) { console.log('PURGED'); break; }
    await new Promise((r) => setTimeout(r, 8000));
  }
} catch (e) {
  console.log('FATAL:', e.message);
  try { await j('purge (fatal path)', `/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) }); } catch { /* best effort */ }
}
