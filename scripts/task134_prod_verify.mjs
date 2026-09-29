// Task 134 — PROD VERIFY: "Group streams by" + "Load timeout" are connected,
// working, and syncing on the LIVE server (https://ignatiusphoenix-5zrn.onrender.com).
// Uses its own probe sync id — the user's installs are never touched.
//
//   1. POST probe snapshot: group_by=provider + max_timeout=5 → same install
//      URL serves cards named by bare source label (one group per source);
//      /<seg>/debug/stream reports clientBudgetMs=5000.
//   2. POST probe snapshot: group_by=quality + max_timeout=45 → SAME URL now
//      serves cards named by resolution token; debug reports 45000. That flip
//      on an unchanged URL IS the no-reinstall sync proof.
//   3. Wall times recorded for both budgets (cold titles).
// Run: node scripts/task134_prod_verify.mjs
import zlib from 'zlib';

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const SID = 't' + Date.now().toString(36) + 'z134p';
const T1 = 'tt1375666'; // Inception
const T2 = 'tt6751668'; // Parasite

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}
function encodeSegment(obj) {
  return 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('hex');
}
const RES_TOKENS = new Set(['4K', '1440p', '1080p', '720p', '480p', 'SD']);

async function postSnapshot(cfg) {
  const r = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
  return r.status;
}
async function stored() {
  const r = await fetch(`${BASE}/api/config/${SID}`);
  const b = await r.json();
  return b?.config || b;
}

try {
  // ── wait for the Render deploy to go live: the NEW code is the only version
  // where /<seg>/debug/stream reports the CONFIGURED budget (old code: env
  // default 40000 forever). Poll a throwaway sid until 5000 comes back.
  const warm = { sync_id: SID + 'w', max_timeout: 5, source_4khdhub: 'on' };
  const warmSeg = encodeSegment(warm);
  await fetch(`${BASE}/api/config/${SID}w`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(warm) });
  let deployed = false;
  for (let i = 0; i < 30; i++) {
    try {
      const d = await (await fetch(`${BASE}/${warmSeg}/debug/stream?type=movie&id=tt1375666`)).json();
      if (d.clientBudgetMs === 5000) { deployed = true; console.log(`  deploy live (attempt ${i + 1}: clientBudgetMs=5000)`); break; }
      console.log(`  waiting for deploy (attempt ${i + 1}: clientBudgetMs=${d.clientBudgetMs})`);
    } catch (e) { console.log(`  waiting for deploy (attempt ${i + 1}: ${String(e).slice(0, 80)})`); }
    await new Promise((r) => setTimeout(r, 30000));
  }
  t('Task 134 code deployed (debug endpoint honors configured budget)', deployed, '');

  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const allIds = reg.map((s) => s.id).filter(Boolean);
  t('prod reachable + registry', allIds.length > 50, `${allIds.length} sources`);

  const base = { sync_id: SID, formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' };
  for (const id of allIds) base[`source_${id}`] = 'on';
  for (const rank of [2160, 1440, 1080, 720, 480, 360]) base[`res_${rank}`] = 'on';

  // warm the segment once (store miss → bootstrap, also primes upstream caches)
  const vProvider = { ...base, group_by: 'provider', max_timeout: 5 };
  const seg = encodeSegment(vProvider);
  await (await fetch(`${BASE}/${seg}/stream/movie/${T1}.json`)).json();

  // activate the 5s provider-grouped version
  t('POST provider+5s snapshot', (await postSnapshot(vProvider)) === 200, '');
  const st1 = await stored();
  t('store holds group_by=provider + max_timeout=5', st1?.group_by === 'provider' && st1?.max_timeout === 5, JSON.stringify(st1).slice(0, 140));

  const t1_0 = Date.now();
  const r1 = await (await fetch(`${BASE}/${seg}/stream/movie/${T1}.json`)).json();
  const t1ms = Date.now() - t1_0;
  const names1 = (r1.streams || []).map((s) => String(s.name));
  const uniq1 = [...new Set(names1)];
  t('provider grouping LIVE: names are bare source labels', names1.length > 0 && uniq1.every((n) => !n.includes('PhoeniX') && !n.includes(' · ') && !RES_TOKENS.has(n)),
    `cards=${names1.length} unique=[${uniq1.slice(0, 6).join(' | ')}]`);

  const d1 = await (await fetch(`${BASE}/${seg}/debug/stream?type=movie&id=${T1}`)).json();
  t('debug telemetry: clientBudgetMs == 5000 (user timeout honored)', d1.clientBudgetMs === 5000, `clientBudgetMs=${d1.clientBudgetMs}`);
  console.log(`  INFO 5s-budget round: ${(t1ms / 1000).toFixed(1)}s wall, ${names1.length} cards`);

  // activate the 45s quality-grouped version — SAME URL
  const vQuality = { ...base, group_by: 'quality', max_timeout: 45 };
  await postSnapshot(vQuality);
  const t2_0 = Date.now();
  const r2 = await (await fetch(`${BASE}/${seg}/stream/movie/${T2}.json`)).json();
  const t2ms = Date.now() - t2_0;
  const names2 = (r2.streams || []).map((s) => String(s.name));
  const uniq2 = [...new Set(names2)];
  t('quality grouping LIVE on the SAME URL: names are resolution tokens', names2.length > 0 && uniq2.every((n) => RES_TOKENS.has(n)),
    `cards=${names2.length} unique=[${uniq2.join(' | ')}]`);
  const d2 = await (await fetch(`${BASE}/${seg}/debug/stream?type=movie&id=${T2}`)).json();
  t('debug telemetry: clientBudgetMs == 45000 after activation', d2.clientBudgetMs === 45000, `clientBudgetMs=${d2.clientBudgetMs}`);
  console.log(`  INFO 45s-budget round: ${(t2ms / 1000).toFixed(1)}s wall, ${names2.length} cards`);

  // back to the 5s provider version — flip back proves version sync both ways
  await postSnapshot(vProvider);
  const st3 = await stored();
  t('activate back: store follows the version again', st3?.group_by === 'provider' && st3?.max_timeout === 5, JSON.stringify(st3).slice(0, 140));
} catch (e) {
  fail += 1;
  failures.push({ name: 'EXCEPTION', got: e.stack || String(e) });
}

console.log(`\ntask134_prod_verify: ${pass} pass / ${fail} fail`);
for (const f of failures) console.log('  FAIL', f.name, '→', f.got);
process.exit(fail ? 1 : 0);
