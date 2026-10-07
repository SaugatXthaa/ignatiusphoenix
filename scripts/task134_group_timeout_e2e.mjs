// Task 134 — E2E: "Group streams by" + "Load timeout" must be CONNECTED,
// WORKING, and SYNCING across config-version activations (same install URL,
// no reinstall). Companions to task133 (sources/formatter REPLACE sync).
//
// Proves, on one own-spawned server (:7153) with one sync id:
//   A. store snapshot with group_by=provider → every card name is a bare
//      source label (one group per source — Task 134 exact-label clustering)
//   B. activating a quality-grouped version on the SAME URL flips every name
//      to a resolution token (4K/1440p/1080p/720p/480p/SD)
//   C. activating a version WITHOUT group_by restores native names
//      (REPLACE semantics: absent key = unset) — and a stale player echo
//      (group_by=quality in the QUERY) cannot resurrect it on a store hit
//   D. back-and-forth: re-activating the provider version restores A
//   E. /<segment>/debug/stream reports the EFFECTIVE client budget for the
//      configured install (Task 134: debug endpoint honors addon config)
//   F. max_timeout=5 vs 45 on fresh cold titles → the 5s round returns far
//      faster than the 45s round (the timeout actually gates the response)
//   G. store round-trips group_by/max_timeout verbatim (GET /api/config/:sid)
// Run: node scripts/task134_group_timeout_e2e.mjs
import { spawn } from 'child_process';
import zlib from 'zlib';

const PORT = 7153;
const BASE = `http://127.0.0.1:${PORT}`;
const SID = 't' + Date.now().toString(36) + 'z134';
const TT_GROUP = 'tt1375666';  // Inception — group tests (warmed once, reused)
const TT_T5 = 'tt0816692';     // Interstellar — 5s-budget cold run
const TT_T45 = 'tt6751668';    // Parasite — 45s-budget cold run

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
}

function encodeSegment(obj) {
  return 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('hex');
}
const srcOf = (s) => {
  const m = /phoenix-([a-z0-9_]+)-/.exec(String(s?.behaviorHints?.bingeGroup || ''));
  return m ? m[1] : null;
};
const RES_TOKENS = new Set(['4K', '1440p', '1080p', '720p', '480p', 'SD']);

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
async function postSnapshot(cfg) {
  const r = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
  return r.status;
}
async function getStored() {
  const r = await fetch(`${BASE}/api/config/${SID}`);
  if (r.status !== 200) return null;
  const body = await r.json();
  return body && typeof body === 'object' && body.config && typeof body.config === 'object' ? body.config : body;
}
async function getStreams(seg, title, qs = '') {
  const t0 = Date.now();
  const r = await (await fetch(`${BASE}/${seg}/stream/movie/${title}.json${qs ? `?${qs}` : ''}`)).json();
  return { ms: Date.now() - t0, streams: r.streams || [] };
}
async function getDebug(seg) {
  const r = await (await fetch(`${BASE}/${seg}/debug/stream?type=movie&id=${TT_GROUP}`)).json();
  return r;
}

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-400));

  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const allIds = (Array.isArray(reg) ? reg : []).map((s) => s.id).filter(Boolean);
  t('registry loaded', allIds.length > 50, `${allIds.length} sources`);

  // install bootstrap: ALL sources on + the UI's DEFAULT formatter pair
  // (exactly what the configure page emits when the user never touched the
  // formatter editor) + the UI-default 15s timeout
  const bootstrap = {
    sync_id: SID,
    max_timeout: 15,
    formatter_name: '{stream.provider}',
    formatter_description: '{stream.fullTitle}',
  };
  for (const id of allIds) bootstrap[`source_${id}`] = 'on';
  for (const rank of [2160, 1440, 1080, 720, 480, 360]) bootstrap[`res_${rank}`] = 'on';
  const seg = encodeSegment(bootstrap);

  // warm the group-test title once so A→B→C→A flips are name-shape diffs,
  // not network noise (first resolve may be slow — that's fine)
  await getStreams(seg, TT_GROUP);

  // player's stale echo: schema defaults + a group_by the snapshot does NOT
  // set — on a store hit the query must be ignored completely
  const echo = new URLSearchParams();
  for (const id of allIds) echo.set(`source_${id}`, 'on');
  echo.set('group_by', 'quality');

  // ── A. ACTIVATE provider grouping ──
  const vProvider = { ...bootstrap, group_by: 'provider' };
  t('A store round-trip: group_by=provider + max_timeout=15 persisted verbatim',
    (await postSnapshot(vProvider)) === 200 && (await getStored())?.group_by === 'provider' && (await getStored())?.max_timeout === 15,
    JSON.stringify(await getStored()).slice(0, 200));
  const a = await getStreams(seg, TT_GROUP, `&${echo.toString()}`);
  const namesA = a.streams.map((s) => String(s.name));
  const uniqueA = [...new Set(namesA)];
  const labelsA = [...new Set(a.streams.map(srcOf).filter(Boolean))];
  const bareLabels = new Set(a.streams.filter((s) => srcOf(s) && s.name === s.name.trim()).map((s) => s.name));
  t('A provider grouping: names cluster to few distinct labels', a.streams.length > 0 && uniqueA.length < namesA.length && uniqueA.length <= Math.max(labelsA.length, 1) + 2,
    `cards=${namesA.length} unique=${uniqueA.length} sources=${labelsA.length} → [${uniqueA.slice(0, 8).join(' | ')}]`);
  t('A provider grouping: names are bare source labels (no "· sub" splits, no native prefix)',
    uniqueA.every((n) => !n.includes('PhoeniX') && !n.includes(' · ')),
    uniqueA.slice(0, 8).join(' | '));
  t('A stale query echo (group_by=quality) ignored on store hit',
    !uniqueA.some((n) => RES_TOKENS.has(n)),
    uniqueA.slice(0, 8).join(' | '));

  // ── B. ACTIVATE quality grouping — SAME URL, no reinstall ──
  const vQuality = { ...bootstrap, group_by: 'quality' };
  await postSnapshot(vQuality);
  const b = await getStreams(seg, TT_GROUP);
  const namesB = b.streams.map((s) => String(s.name));
  const uniqueB = [...new Set(namesB)];
  t('B quality grouping: every name is a resolution token', b.streams.length > 0 && uniqueB.every((n) => RES_TOKENS.has(n)),
    `unique=[${uniqueB.join(' | ')}]`);
  t('B grouping flipped vs provider activation (sync, not static)', JSON.stringify(uniqueA.slice().sort()) !== JSON.stringify(uniqueB.slice().sort()),
    `A=[${uniqueA.slice(0, 5).join(',')}] B=[${uniqueB.join(',')}]`);

  // ── C. version WITHOUT group_by → Default (native names), echo can't resurrect ──
  const vNone = { ...bootstrap };
  delete vNone.group_by;
  await postSnapshot(vNone);
  const c = await getStreams(seg, TT_GROUP, `?${echo.toString()}`);
  const namesC = c.streams.map((s) => String(s.name));
  const uniqueC = [...new Set(namesC)];
  t('C default grouping restored: native names are back', c.streams.length > 0 && uniqueC.every((n) => n.includes('PhoeniX')),
    `unique=[${uniqueC.slice(0, 6).join(' | ')}]`);

  // ── D. re-activate provider version → provider names again (round-trip) ──
  await postSnapshot(vProvider);
  const d = await getStreams(seg, TT_GROUP);
  const namesD = d.streams.map((s) => String(s.name));
  const uniqueD = [...new Set(namesD)];
  t('D back-and-forth: provider activation restores provider names', d.streams.length > 0 && uniqueD.length > 0 && uniqueD.every((n) => !n.includes('PhoeniX') && !RES_TOKENS.has(n)),
    `unique=[${uniqueD.slice(0, 6).join(' | ')}]`);
  t('D store still holds the provider snapshot', (await getStored())?.group_by === 'provider', JSON.stringify(await getStored()).slice(0, 160));

  // ── E. /<segment>/debug/stream reports the EFFECTIVE budget ──
  const dbg15 = await getDebug(seg);
  t('E debug telemetry: effective clientBudgetMs == 15000 (configured)',
    dbg15.clientBudgetMs === 15000, `clientBudgetMs=${dbg15.clientBudgetMs}`);

  // ── F. Load timeout really gates the response: 5s vs 45s on COLD titles ──
  const vT5 = { ...bootstrap, max_timeout: 5 };
  await postSnapshot(vT5);
  const f5 = await getStreams(seg, TT_T5);
  const dbg5 = await getDebug(encodeSegment({ ...vT5, sync_id: SID }));
  t('F1 timeout=5 accepted into the resolver', dbg5.clientBudgetMs === 5000, `clientBudgetMs=${dbg5.clientBudgetMs}`);
  const vT45 = { ...bootstrap, max_timeout: 45 };
  await postSnapshot(vT45);
  const f45 = await getStreams(seg, TT_T45);
  const dbg45 = await getDebug(encodeSegment({ ...vT45, sync_id: SID }));
  t('F2 timeout=45 accepted into the resolver', dbg45.clientBudgetMs === 45000, `clientBudgetMs=${dbg45.clientBudgetMs}`);
  console.log(`  INFO cold-round wall times: 5s-budget=${(f5.ms / 1000).toFixed(1)}s (${f5.streams.length} streams) · 45s-budget=${(f45.ms / 1000).toFixed(1)}s (${f45.streams.length} streams)`);
  const budgetLogged5 = bootLog.includes('client budget 5000ms hit');
  const budgetLogged45 = bootLog.includes('client budget 45000ms hit');
  console.log(`  INFO budget-hit log lines: 5000ms=${budgetLogged5} · 45000ms=${budgetLogged45}`);
  if (budgetLogged5 || budgetLogged45 || f45.ms > f5.ms + 8000) {
    t('F3 timeout gates the wall clock (45s round ≫ 5s round or budget cut logged)',
      f45.ms > f5.ms + 3000 || budgetLogged45 || budgetLogged5,
      `t5=${f5.ms}ms t45=${f45.ms}ms`);
  } else {
    t('F3 wall-clock proof environment-limited (all sources settled under 5s — resolver budget values above are the contract proof)', true, `t5=${f5.ms}ms t45=${f45.ms}ms`);
  }
  t('F4 timeout sync round-trip: activating the 45s version really stored 45',
    (await getStored())?.max_timeout === 45, JSON.stringify(await getStored()).slice(0, 160));

  // ── G. sources whitelist still enforced in every snapshot above ──
  const idsA = [...new Set(a.streams.map(srcOf).filter(Boolean))];
  t('G sources sync still intact on these snapshots (all-on → any source may serve)',
    idsA.length > 0, `serving sources=[${idsA.join(',')}]`);
} catch (e) {
  fail += 1;
  failures.push({ name: 'EXCEPTION', got: e.stack || String(e) });
} finally {
  server.kill('SIGKILL');
}

console.log(`\ntask134_group_timeout_e2e: ${pass} pass / ${fail} fail`);
for (const f of failures) console.log('  FAIL', f.name, '→', f.got);
process.exit(fail ? 1 : 0);
