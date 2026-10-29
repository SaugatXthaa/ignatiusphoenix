#!/usr/bin/env node
// Task 402 — PROD absence probe: real traffic through a real prod account
// leaves ZERO install-activity trace data in /api/install-hints, and the
// served configure.js bytes carry none of the removed feature.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const t = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 200) : '')); }
};
const jfetch = async (url, opts = {}, timeoutMs = 120000) => {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } catch (e) { return { status: 0, body: {}, err: String(e?.message || e).slice(0, 80) }; }
  finally { clearTimeout(to); }
};

// ① served bytes are clean
const jsRes = await fetch(`${BASE}/public/configure.js?v=278`);
const js = await jsRes.text();
t('configure.js?v=278 serves 200', jsRes.status === 200, jsRes.status);
t('served js carries NO "Install activity"', !js.includes('Install activity'));
t('served js carries NO trace-aware connection text', !js.includes('App requested streams') && !js.includes('Only this dashboard used'));
t('served js keeps the fallback connection text', js.includes('App last connected') || js.includes('No connection from your app yet'));
const health = await jfetch(`${BASE}/health`, {}, 30000);
t('prod health 1.9.197', health.body?.version === '1.9.197', health.body?.version);

// ② real account, real traffic, no trace recorded
const PW = 'Task402!prod-' + Date.now();
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: { max_timeout: 20 } }),
}, 60000);
const uuid = cr.body?.uuid;
t('probe account created on prod', Boolean(uuid), cr.status);
if (uuid) {
  const man = await fetch(`${BASE}/stremio/${uuid}/manifest.json`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' } });
  t('manifest serves 200 through the prod account URL', man.status === 200, man.status);
  const hints = await jfetch(`${BASE}/api/install-hints/${uuid}`, {}, 30000);
  t('install-hints answers 200', hints.status === 200, hints.status);
  t('payload has versions + manifests', hints.body?.versions && hints.body?.manifests, Object.keys(hints.body || {}));
  t('payload carries NO trace field — nothing recorded', !('trace' in (hints.body || {})), Object.keys(hints.body || {}));
  const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PW }),
  }, 60000);
  t('probe account deleted', del.status === 200 || del.body?.success === true, del.status);
}
console.log(`\ntask402_prod_absence_probe: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
