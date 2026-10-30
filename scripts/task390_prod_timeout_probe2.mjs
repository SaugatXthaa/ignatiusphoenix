// Task 390 probe #2 — CORRECT account install form (/stremio/<uuid>/, the
// canonical dashboard install URL). Probe #1 used /u<32hex>/ which falls
// through to config-less — a probe artifact. Also reads the query-config
// /debug/stream echo (allowed for non-account sids) for resolver telemetry.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 500)}`); }
};
const sec = (s) => `${(s / 1000).toFixed(1)}s`;
const wall = async (url) => {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await r.json(); } catch { /* empty */ }
  return { ms: Date.now() - t0, status: r.status, body };
};

const PW = `t390b-probe-${Date.now().toString(36)}-Px!9`;
let uuid = null;
try {
  const health = await (await fetch(`${BASE}/health`)).json();
  t('P1 live server 1.9.186', health?.version === '1.9.186', health?.version);

  const savedConfig = { sync_id: 't390b-probe', max_timeout: 15 };
  const saveA = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: savedConfig, password: PW }) })).json();
  uuid = saveA?.userUUID || null;
  t('P2 account created (max_timeout=15 snapshot)', !!uuid, JSON.stringify(saveA).slice(0, 120));
  if (!uuid) throw new Error('no uuid');
  console.log(`  uuid=${uuid}`);

  // P3: CANONICAL account install, cold caches
  const r3 = await wall(`${BASE}/stremio/${uuid}/stream/movie/tt15239678.json`);
  console.log(`  P3 stremio-uuid account install: wall=${sec(r3.ms)} http=${r3.status} streams=${r3.body?.streams?.length}`);
  t('P3 account install within 15s+5s', r3.ms <= 20000, sec(r3.ms));
  await sleep(12000);

  // P4: fresh title through the SAME install (the user's real shape)
  const r4 = await wall(`${BASE}/stremio/${uuid}/stream/movie/tt0117731.json`);
  console.log(`  P4 fresh title: wall=${sec(r4.ms)} http=${r4.status} streams=${r4.body?.streams?.length}`);
  t('P4 fresh title within 15s+5s', r4.ms <= 20000, sec(r4.ms));
  await sleep(12000);

  // P5: query-config debug echo — resolver telemetry with max_timeout=15
  const r5 = await wall(`${BASE}/debug/stream?type=movie&id=tt0120737&max_timeout=15`);
  const d = r5.body || {};
  console.log(`  P5 debug: wall=${sec(r5.ms)} totalMs=${d.totalMs} budget=${d.clientBudgetMs} cap=${d.perSourceTimeoutMs} partial=${d.partial} earlyShip=${JSON.stringify(d.earlyShip)}`);
  t('P5 debug echo budget = configured 15000', d.clientBudgetMs === 15000, d.clientBudgetMs);
  const top = (d.sources || []).slice(0, 10).map(s => `    ${s.id}: ${s.status} count=${s.count} run=${sec(s.durationMs)} queue=${sec(s.queueMs)}`);
  console.log('  slowest:\n' + top.join('\n'));
  console.log(`  overshoot = ${d.totalMs - (d.clientBudgetMs || 0)}ms over budget`);
  await sleep(12000);

  // P6: manifest through the SAME account install — does the manifest/config
  // chain carry max_timeout (the config Stremio echoes back as query)?
  const r6 = await wall(`${BASE}/stremio/${uuid}/manifest.json`);
  const cfgUrl = r6.body?.behaviorHints?.configurable ? (r6.body?.configURL || '') : '';
  console.log(`  P6 manifest http=${r6.status} id=${r6.body?.id} configURL=${(cfgUrl || '').slice(0, 90)}`);

  console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.error('PROBE ERROR:', e.message);
  fail++;
} finally {
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
    console.log(`cleanup: delete-user http=${del?.status}`);
  }
}
process.exit(fail ? 1 : 0);
