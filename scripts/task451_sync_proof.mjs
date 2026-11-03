// Task 451 sync-safety proof — exercises the LIVE config sync layer (configSync
// sid store, the layer the dashboard's version saves actually ride) and captures
// the /api/config/save degraded shape for the pre/post A/B.
// Usage: node task451_sync_proof.mjs <base> <mode: full|shape>
const BASE = process.argv[2] || 'http://localhost:7331';
const MODE = process.argv[3] || 'full';
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const post = async (p, body) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify(body) });
  const raw = await r.text();
  return { status: r.status, json: (() => { try { return JSON.parse(raw); } catch { return null; } })(), raw };
};

if (MODE === 'shape') {
  // A/B capture only: the degraded /api/config/save shape must be byte-equal pre/post.
  const r = await post('/api/config/save', { config: { smoke: true }, password: 'x' });
  console.log(JSON.stringify({ status: r.status, body: r.json || r.raw }));
  process.exit(0);
}

console.log('── LIVE sid-store round-trip (dashboard version-save path, no-DB production-equivalent) ──');
const SID = 'stask451roundtrip';
const cfg = { smoke: 'task451', sources: { enabled: ['nova'] }, configVersion: 1 };
const w1 = await post(`/api/config/${SID}`, cfg);
t('sid-store write #1 accepted', w1.status === 200 && (w1.json?.ok !== false), `status=${w1.status} ${JSON.stringify(w1.json || w1.raw).slice(0, 140)}`);
const g1 = await fetch(`${BASE}/api/config/${SID}`).then((r) => r.text()).then((s) => { try { return JSON.parse(s); } catch { return null; } }).catch(() => null);
t('sid-store read #1 echoes the written config', g1 && JSON.stringify(g1).includes('task451') && JSON.stringify(g1).includes('nova'), JSON.stringify(g1).slice(0, 160));
const cfg2 = { smoke: 'task451-r2', sources: { enabled: ['nova', 'gotaku'] }, configVersion: 2 };
const w2 = await post(`/api/config/${SID}`, cfg2);
t('sid-store write #2 accepted (version churn)', w2.status === 200, `status=${w2.status}`);
const g2 = await fetch(`${BASE}/api/config/${SID}`).then((r) => r.text()).then((s) => { try { return JSON.parse(s); } catch { return null; } }).catch(() => null);
t('sid-store read #2 serves the LATEST version', g2 && JSON.stringify(g2).includes('task451-r2') && !JSON.stringify(g2).includes('"smoke":"task451"'), JSON.stringify(g2).slice(0, 160));
// Account-verified write shape in a no-DB boot: the route itself documents that
// this lands verified:true so the dashboard behaves exactly like production.
const anyUuid = '11111111-1111-4111-8111-111111111111';
const w3 = await post(`/api/config/${SID}`, { ...cfg2, auth_uuid: anyUuid, auth_password: 'smoke' });
t('verified-shape write accepted on no-DB boot (production-equivalent path)', w3.status === 200, `status=${w3.status} ${JSON.stringify(w3.json || w3.raw).slice(0, 140)}`);
// Account-segment sid stays protected (unchanged security posture).
const w4 = await post(`/api/config/u${'a'.repeat(32)}`, cfg);
t('account-segment sid still refused (403 posture unchanged)', w4.status === 403, `status=${w4.status}`);

console.log(`\n${pass}/${pass + fail} passed${fail ? ' — FAILURES' : ' — ALL GREEN'}`);
process.exit(fail ? 1 : 0);
