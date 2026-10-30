// Task 390 — PROD TIMEOUT DIAGNOSTIC (user: "our addon is timing out ... why
// configured timeout is not working for addon — verify first, don't guess").
// The local engine honors max_timeout (measured 10s→8s, 15s→12s on 7163) but
// prod measured 15s→24s. This probe reads the RESOLVER'S OWN TELEMETRY on prod
// (/debug/stream echo: totalMs, clientBudgetMs, perSourceTimeoutMs, partial,
// earlyShip, per-source queueMs) to pin WHERE the overshoot comes from, then
// deletes the throwaway account.
// Run: node scripts/task390_prod_timeout_probe.mjs
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 500)}`); }
};
const sec = (s) => `${(s / 1000).toFixed(1)}s`;

const PW = `t390-probe-${Date.now().toString(36)}-Px!9`;
let uuid = null;
try {
  // ── P1 ──
  const health = await (await fetch(`${BASE}/health`)).json();
  t('P1 live server 1.9.186', health?.version === '1.9.186', health?.version);

  // ── P2: throwaway account, REAL load shape (no source_ keys → all 75
  //        sources; max_timeout=15 — the Balanced default the UI shows) ──
  const savedConfig = {
    sync_id: 't390-probe',
    max_timeout: 15,
  };
  const saveA = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: savedConfig, password: PW }) })).json();
  uuid = saveA?.userUUID || null;
  t('P2 account created', !!uuid, JSON.stringify(saveA).slice(0, 200));
  if (!uuid) throw new Error('no uuid');
  const sid = String(uuid).replace(/-/g, '');
  const acctSid = sid.startsWith('u') ? sid : 'u' + sid;
  console.log(`  sid=${acctSid}`);

  // ── P3: PLAYER-FACING /stream wall time (cold caches) ──
  const t0 = Date.now();
  const r3 = await fetch(`${BASE}/${acctSid}/stream/movie/tt15239678.json`, { headers: { 'Accept': 'application/json' } });
  const body3 = await r3.json();
  const wall3 = Date.now() - t0;
  console.log(`  P3 /stream wall=${sec(wall3)} http=${r3.status} streams=${body3?.streams?.length}`);
  t('P3 player response within configured 15s budget + 5s reserve', wall3 <= 20000, sec(wall3));

  // ── P4: RESOLVER TELEMETRY via the debug echo (same config, fresh id caches
  //        mostly warm from P3) — reads where the time went ──
  const t1 = Date.now();
  const r4 = await fetch(`${BASE}/${acctSid}/debug/stream?type=movie&id=tt15239678`);
  const d4 = await r4.json();
  const wall4 = Date.now() - t1;
  console.log(`  P4 debug wall=${sec(wall4)} totalMs=${d4?.totalMs} budget=${d4?.clientBudgetMs} perSourceCap=${d4?.perSourceTimeoutMs} partial=${d4?.partial} earlyShip=${JSON.stringify(d4?.earlyShip)}`);
  t('P4 debug echo reports the CONFIGURED budget 15000', d4?.clientBudgetMs === 15000, d4?.clientBudgetMs);
  const top = (d4?.sources || []).slice(0, 12).map(s => `    ${s.id}: ${s.status} count=${s.count} run=${sec(s.durationMs)} queue=${sec(s.queueMs)}`);
  console.log('  slowest sources:\n' + top.join('\n'));
  const worstQueue = (d4?.sources || []).reduce((m, s) => Math.max(m, s.queueMs || 0), 0);
  console.log(`  worstQueue=${sec(worstQueue)} totalMs-vs-budget=${d4?.totalMs - d4?.clientBudgetMs}ms`);

  // ── P5: a second fresh title through the PLAYER route (warm instance,
  //        cold title caches — the real "user opens a movie" shape) ──
  const t2 = Date.now();
  const r5 = await fetch(`${BASE}/${acctSid}/stream/movie/tt0117731.json`, { headers: { 'Accept': 'application/json' } });
  const body5 = await r5.json();
  const wall5 = Date.now() - t2;
  console.log(`  P5 /stream fresh title wall=${sec(wall5)} http=${r5.status} streams=${body5?.streams?.length}`);
  t('P5 fresh-title player response within 15s budget + 5s reserve', wall5 <= 20000, sec(wall5));

  // ── P6: 30s budget contrast (Thorough) — fresh title ──
  const t3 = Date.now();
  const r6 = await fetch(`${BASE}/${acctSid}/stream/movie/tt0120737.json?max_timeout=30`, { headers: { 'Accept': 'application/json' } });
  const body6 = await r6.json();
  const wall6 = Date.now() - t3;
  console.log(`  P6 /stream 30s budget fresh title wall=${sec(wall6)} http=${r6.status} streams=${body6?.streams?.length}`);
  t('P6 30s-budget response within 30s + 5s reserve', wall6 <= 35000, sec(wall6));

  console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.error('PROBE ERROR:', e.message);
  fail++;
} finally {
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
    console.log(`cleanup: delete-user http=${del?.status}`);
    const load = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
    console.log(`cleanup verify: load after delete http=${load?.status} (expect 403/404)`);
  }
}
process.exit(fail ? 1 : 0);
