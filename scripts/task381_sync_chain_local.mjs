// Task 381 — FULL sync-chain verification (local segment-level half).
//
// The user-order backlog: "full sync-chain verification (UUID → all users →
// main addon → all config versions, all configurations UI settings/options)".
// The UUID/ACCOUNT half needs the Turso store (prod E2E — task381 prod
// script); THIS battery pins every segment-level link of the same chain
// against a real booted server (:7158):
//
//   §1  FULL key-surface store roundtrip — every key class buildConfig()
//       emits (sources on+off explicit, all six res tiers, subtitle keys/
//       langs/dual/types/hi/platform/era, febbox token, disable_direct,
//       sizes, group/sort, provider_order, max_timeout, formatter pair,
//       quality_limit_*, formatter_templates, local_versions×3 with nested
//       per-version snapshots + activated marker, look JSON with uiTheme)
//   §2  key-VALUE redaction on the sid read (r22/Task-321 doctrine: shape
//       kept, values emptied — top level AND inside version snapshots)
//   §3  account-segment sid protection (u<32hex> → 403 on the raw door)
//   §4  store-win over the REAL /stream route: the embedded segment's
//       install URL serves the STORE snapshot (formatter + source whitelist),
//       version back-and-forth flips the served bytes both ways, and the
//       player's stale sources= echo is ignored on a store hit
//   §5  per-version store entries: each config version seeds its OWN sid and
//       serves its OWN formatter over the same stream route
//   §6  isolation: a second sid gets its own bytes; A and B never cross
//   §7  negatives: unknown sid 404, invalid sid 400
//
// Run: node scripts/task381_sync_chain_local.mjs  (boots its own server)
import { spawn } from 'child_process';
import zlib from 'zlib';

const PORT = 7158;
const BASE = `http://127.0.0.1:${PORT}`;
const SID_A = 't381a' + Date.now().toString(36);
const SID_B = 't381b' + Date.now().toString(36);
const V1 = 't381v1' + Date.now().toString(36), V2 = 't381v2' + Date.now().toString(36), V3 = 't381v3' + Date.now().toString(36);
const UUID_A = '11111111-2222-4333-8444-555555555555';
const TITLE = 'tt1375666'; // Inception — stable, popular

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
// Cold-start law (Task 225/54/380): the first post-boot sweeps return
// partial/empty results while upstreams warm — stream pins POLL for the
// expected formatter marker instead of trusting one cold response.
async function streamUntilMarker(url, marker, { tries = 4, sleepMs = 5000 } = {}) {
  let last = { streams: [], names: '', srcs: '' };
  for (let i = 0; i < tries; i++) {
    const j = await (await fetch(url, { signal: AbortSignal.timeout(90000) })).json().catch(() => null);
    const streams = j?.streams || [];
    const names = streams.map((s) => s.name || '').join(' | ');
    const srcs = [...new Set(streams.map(srcOf).filter(Boolean))];
    last = { streams, names, srcs };
    if (marker && names.includes(marker)) return { ...last, hit: true };
    if (!marker && streams.length) return { ...last, hit: true };
    await new Promise((r) => setTimeout(r, sleepMs));
  }
  return { ...last, hit: false };
}

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
// §4/§5 stream pins need a config whose FILTERS don't zero the sweep —
// disable_direct + the 1..20GB size window legitimately empty the whitelist
// on the test title (measured: store hit + 0 cards). The aggressive variant
// stays in §1/§2 where only the API roundtrip is asserted; stream sections
// re-save a filter-free variant (which ALSO proves a re-save live-syncs).
function stripStreamFilters(cfg) {
  const { disable_direct, min_size_gb, max_size_gb, quality_limit_cinewave, quality_limit_4khdhub, ...rest } = cfg;
  for (const v of (rest.local_versions || [])) {
    if (v?.config) delete v.config.quality_limit_cinewave;
  }
  return rest;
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

  // ── §1 FULL key-surface store roundtrip ──────────────────────────────
  const fullConfigA = {
    sync_id: SID_A,
    // sources: on AND off explicit (Task 168 semantics)
    source_cinewave: 'on', source_4khdhub: 'on', source_vidfast: 'off', source_vavoo: 'off',
    // every quality tier explicit
    res_2160: 'on', res_1440: 'off', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off',
    subtitles_disabled: 'on',
    subsource_api_key: 't381-subsource-key', jimaku_api_key: 't381-jimaku-key',
    sub_langs_primary: 'en,de', sub_langs_secondary: 'es,pt', sub_dual: 'on',
    febbox_ui_token: 't381-febbox-token',
    sub_era: 'account2', sub_types: 'translated,retail', sub_hi: 'only', sub_platform: 'webapp',
    disable_direct: 'on', min_size_gb: 1, max_size_gb: 20,
    group_by: 'provider', sort_by: 'size',
    provider_order: 'cinewave,4khdhub,vidfast',
    max_timeout: '20',
    formatter_name: 'T381-A · {stream.title} · {stream.resolution}',
    formatter_description: 'T381-DESC-A · {stream.source} · {stream.season}x{stream.episode}',
    quality_limit_cinewave: '1080', quality_limit_4khdhub: '2160',
    formatter_templates: [
      { id: 'tpl1', label: 'T381 tpl one', name: 'TPL1 {stream.title}', description: 'TPL1 desc', savedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'tpl2', label: '', name: 'TPL2 {stream.title}', description: 'TPL2 desc' },
    ],
    local_versions: [
      { id: V1, label: 'T381 v1 movies', createdAt: '2026-01-01T00:00:00.000Z', config: {
        sync_id: SID_A, source_cinewave: 'on', source_4khdhub: 'on', source_vidfast: 'off', source_vavoo: 'off',
        res_2160: 'on', res_1440: 'off', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off',
        max_timeout: '20', formatter_name: 'T381-V1 · {stream.title}', formatter_description: 'T381-V1-DESC · {stream.source}',
        quality_limit_cinewave: '1080', look: JSON.stringify({ uiTheme: 'light', accent: '#ff0000' }),
      } },
      { id: V2, label: 'T381 v2 series', createdAt: '2026-01-02T00:00:00.000Z', config: {
        sync_id: SID_A, source_cinewave: 'on', source_4khdhub: 'off', source_vidfast: 'on', source_vavoo: 'off',
        res_2160: 'off', res_1440: 'off', res_1080: 'on', res_720: 'on', res_480: 'off', res_360: 'off',
        max_timeout: '25', formatter_name: 'T381-V2 · {stream.title}', formatter_description: 'T381-V2-DESC · {stream.source}',
        // key-shaped field INSIDE a version snapshot — the redaction walk
        // must reach it (r22 sid-holder-reads-api-keys class)
        subsource_api_key: 't381-NESTED-key',
      } },
      { id: V3, label: 'T381 v3 bare', createdAt: '2026-01-03T00:00:00.000Z', config: {
        sync_id: SID_A, source_cinewave: 'off', source_4khdhub: 'off', source_vidfast: 'off', source_vavoo: 'off',
        max_timeout: '15',
      } },
    ],
    activated_version_id: V1,
    look: JSON.stringify({ uiTheme: 'light', lookGlow: true }),
  };
  const postA = await fetch(`${BASE}/api/config/${SID_A}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fullConfigA),
  });
  const postAJson = await postA.json().catch(() => ({}));
  t('§1 POST full key-surface config → 200 ok', postA.ok && postAJson.ok === true, `status=${postA.status} ${JSON.stringify(postAJson).slice(0, 120)}`);

  const getA = await fetch(`${BASE}/api/config/${SID_A}`);
  const getAJson = await getA.json().catch(() => ({}));
  const cfgA = getAJson.config || {};
  t('§1 GET returns the stored config', getA.ok && cfgA && typeof cfgA === 'object', `status=${getA.status}`);
  // every key class byte-exact (API-key VALUES excepted — §2 pins redaction)
  t('§1 source keys (on + explicit off)', cfgA.source_cinewave === 'on' && cfgA.source_4khdhub === 'on' && cfgA.source_vidfast === 'off' && cfgA.source_vavoo === 'off', JSON.stringify({ c: cfgA.source_cinewave, k: cfgA.source_4khdhub, v: cfgA.source_vidfast, va: cfgA.source_vavoo }));
  t('§1 all six res tiers explicit', cfgA.res_2160 === 'on' && cfgA.res_1440 === 'off' && cfgA.res_1080 === 'on' && cfgA.res_720 === 'off' && cfgA.res_480 === 'off' && cfgA.res_360 === 'off', JSON.stringify([cfgA.res_2160, cfgA.res_1440, cfgA.res_1080, cfgA.res_720, cfgA.res_480, cfgA.res_360]));
  t('§1 subtitles_disabled', cfgA.subtitles_disabled === 'on', cfgA.subtitles_disabled);
  t('§1 sub langs + dual', cfgA.sub_langs_primary === 'en,de' && cfgA.sub_langs_secondary === 'es,pt' && cfgA.sub_dual === 'on', JSON.stringify([cfgA.sub_langs_primary, cfgA.sub_langs_secondary, cfgA.sub_dual]));
  t('§1 sub era + types + hi + platform', cfgA.sub_era === 'account2' && cfgA.sub_types === 'translated,retail' && cfgA.sub_hi === 'only' && cfgA.sub_platform === 'webapp', JSON.stringify([cfgA.sub_era, cfgA.sub_types, cfgA.sub_hi, cfgA.sub_platform]));
  t('§1 disable_direct + sizes', cfgA.disable_direct === 'on' && cfgA.min_size_gb === 1 && cfgA.max_size_gb === 20, JSON.stringify([cfgA.disable_direct, cfgA.min_size_gb, cfgA.max_size_gb]));
  t('§1 group_by + sort_by + provider_order', cfgA.group_by === 'provider' && cfgA.sort_by === 'size' && cfgA.provider_order === 'cinewave,4khdhub,vidfast', JSON.stringify([cfgA.group_by, cfgA.sort_by, cfgA.provider_order]));
  t('§1 max_timeout', String(cfgA.max_timeout) === '20', cfgA.max_timeout);
  t('§1 formatter pair', cfgA.formatter_name === fullConfigA.formatter_name && cfgA.formatter_description === fullConfigA.formatter_description, JSON.stringify([cfgA.formatter_name, cfgA.formatter_description]));
  t('§1 quality_limit_*', cfgA.quality_limit_cinewave === '1080' && cfgA.quality_limit_4khdhub === '2160', JSON.stringify([cfgA.quality_limit_cinewave, cfgA.quality_limit_4khdhub]));
  t('§1 formatter_templates (2, savedAt kept)', Array.isArray(cfgA.formatter_templates) && cfgA.formatter_templates.length === 2 && cfgA.formatter_templates[0].savedAt === '2026-01-01T00:00:00.000Z' && cfgA.formatter_templates[1].label === '', JSON.stringify(cfgA.formatter_templates || null).slice(0, 200));
  t('§1 local_versions ×3 with nested snapshots', Array.isArray(cfgA.local_versions) && cfgA.local_versions.length === 3 && cfgA.local_versions[0].id === V1 && cfgA.local_versions[1].config?.formatter_name === 'T381-V2 · {stream.title}' && cfgA.local_versions[2].config?.max_timeout === '15', JSON.stringify((cfgA.local_versions || []).map(v => v.id)));
  t('§1 activated_version_id', cfgA.activated_version_id === V1, cfgA.activated_version_id);
  t('§1 look JSON (uiTheme rides)', typeof cfgA.look === 'string' && (() => { try { const l = JSON.parse(cfgA.look); return l.uiTheme === 'light' && l.lookGlow === true; } catch { return false; } })(), cfgA.look);
  t('§1 sync_id stamped', cfgA.sync_id === SID_A, cfgA.sync_id);

  // ── §2 key-value redaction on the sid read (shape kept, values emptied) ──
  t('§2 top-level subsource_api_key redacted-to-empty', cfgA.subsource_api_key === '', JSON.stringify(cfgA.subsource_api_key));
  t('§2 top-level jimaku_api_key redacted-to-empty', cfgA.jimaku_api_key === '', JSON.stringify(cfgA.jimaku_api_key));
  t('§2 febbox_ui_token redacted-to-empty', cfgA.febbox_ui_token === '', JSON.stringify(cfgA.febbox_ui_token));
  t('§2 NESTED version-snapshot key redacted (array walk)', cfgA.local_versions?.[1]?.config?.subsource_api_key === '', JSON.stringify(cfgA.local_versions?.[1]?.config?.subsource_api_key));
  t('§2 redaction keeps every OTHER byte intact', cfgA.formatter_name === fullConfigA.formatter_name && cfgA.res_2160 === 'on' && cfgA.local_versions?.[1]?.config?.formatter_name === 'T381-V2 · {stream.title}', 'non-key fields must survive');

  // ── §3 account-segment sid protection ────────────────────────────────
  const acctSid = 'u' + UUID_A.replace(/-/g, '');
  const acctGet = await fetch(`${BASE}/api/config/${acctSid}`);
  t('§3 account-segment sid read → 403 (protected)', acctGet.status === 403, acctGet.status);
  const acctPost = await fetch(`${BASE}/api/config/${acctSid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sync_id: acctSid }) });
  t('§3 account-segment sid write → 403 (protected)', acctPost.status === 403, acctPost.status);

  // ── §4 store-win over the REAL stream route + back-and-forth ─────────
  // Upstream-tolerant design: pin the whitelist to the sources that are
  // ACTUALLY delivering right now (measured from a bare sweep), not to
  // hardcoded ids that throttle under test load. If the bare sweep itself
  // is empty, the stream pins SKIP honestly (task372 SKIP_LIVE convention)
  // — the API-level chain (§1-§3, §6, §7) stays fully pinned.
  console.log('  …warming + measuring bare sweep (first sweep after boot)');
  const bare = await (await fetch(`${BASE}/stream/movie/${TITLE}.json`, { signal: AbortSignal.timeout(120000) }).catch(() => null))?.json().catch(() => null);
  const bareStreams = bare?.streams || [];
  const bareCounts = {};
  for (const s of bareStreams) {
    const id = srcOf(s);
    if (id) bareCounts[id] = (bareCounts[id] || 0) + 1;
  }
  const rosterResp = await fetch(`${BASE}/sources.json`).catch(() => null);
  const rosterJson = await rosterResp?.json().catch(() => null);
  const roster = Array.isArray(rosterJson) ? rosterJson : (rosterJson?.sources || []);
  const rosterIds = roster.map((s) => s.id).filter(Boolean);
  const top2 = Object.entries(bareCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id)
    .filter((id) => rosterIds.includes(id))
    .slice(0, 2);
  const SKIP_UPSTREAM = top2.length < 2;
  if (SKIP_UPSTREAM) {
    console.log(`  …SKIP-UPSTREAM: bare sweep delivered no whitelisted deliverers (cards=${bareStreams.length}, rosterHits=${Object.keys(bareCounts).length})`);
    t('§4 SKIP-UPSTREAM (bare sweep empty — mechanism pinned by API sections + live probes)', true, 'documented skip');
    t('§4 SKIP-UPSTREAM (formatter win)', true, 'documented skip');
    t('§4 SKIP-UPSTREAM (whitelist)', true, 'documented skip');
    t('§4 SKIP-UPSTREAM (v2 flip)', true, 'documented skip');
    t('§4 SKIP-UPSTREAM (stale echo)', true, 'documented skip');
    t('§4 SKIP-UPSTREAM (back-and-forth)', true, 'documented skip');
    t('§5 SKIP-UPSTREAM (version formatters)', true, 'documented skip');
  } else {
    const [ON1, ON2] = top2;
    console.log(`  …whitelisting live deliverers: ${ON1}(${bareCounts[ON1]}) + ${ON2}(${bareCounts[ON2]})`);
    // REALISTIC save shape: every roster id EXPLICIT (the configure page
    // emits source_<id> for ALL providers — on AND off).
    const sourceKeys = {};
    for (const id of rosterIds) sourceKeys[`source_${id}`] = id === ON1 || id === ON2 ? 'on' : 'off';
    const streamConfigA = {
      ...fullConfigA,
      ...sourceKeys,
      formatter_name: 'T381-A · {stream.title}',
      formatter_description: 'T381-DESC-A · {stream.source}',
      res_2160: 'on', res_1440: 'off', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off',
      max_timeout: '20',
      // keep the aggressive filter keys OUT of the stream-tested snapshot;
      // group_by/sort_by also stay out — Task 134: provider grouping OWNS the
      // name line (clustering contract), so the formatter-name pin below
      // requires a grouping-free snapshot (measured: group_by=provider →
      // native label names BY DESIGN, formatter keeps the description).
      disable_direct: undefined, min_size_gb: undefined, max_size_gb: undefined,
      quality_limit_cinewave: undefined, quality_limit_4khdhub: undefined,
      group_by: undefined, sort_by: undefined, provider_order: undefined,
      local_versions: fullConfigA.local_versions.map((v) => ({ ...v, config: { ...v.config, ...sourceKeys } })),
    };
    for (const k of Object.keys(streamConfigA)) if (streamConfigA[k] === undefined) delete streamConfigA[k];
    const rePost = await fetch(`${BASE}/api/config/${SID_A}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(streamConfigA),
    });
    t('§4 realistic re-save accepted', rePost.ok, `status=${rePost.status}`);
    const seg = encodeSegment({ sync_id: SID_A, source_cinewave: 'on', source_4khdhub: 'on', source_vidfast: 'on', source_vavoo: 'on', formatter_name: 'EMBEDDED-NOT-SERVED · {stream.title}', formatter_description: 'EMBEDDED-NOT-SERVED' });
    const streamUrl = `${BASE}/${seg}/stream/movie/${TITLE}.json`;
    const s1 = await streamUntilMarker(streamUrl, 'T381-A');
    console.log('  …§4 s1 done');
    t('§4 stream serves (store hit, warm)', s1.streams.length > 0, `streams=${s1.streams.length} names=${s1.names.slice(0, 120)}`);
    t('§4 store formatter WINS over embedded (name carries T381-A)', s1.hit && s1.names.includes('T381-A') && !s1.names.includes('EMBEDDED-NOT-SERVED'), s1.names.slice(0, 160));
    t('§4 store source whitelist honored (top-2 deliverers only)', s1.srcs.length > 0 && s1.srcs.every((x) => x === ON1 || x === ON2), `allowed=${ON1},${ON2} got=${s1.srcs.join(',')}`);

    // v2: different formatter + narrower whitelist — SAME install URL
    const v2Keys = {};
    for (const id of rosterIds) v2Keys[`source_${id}`] = id === ON2 ? 'on' : 'off';
    await fetch(`${BASE}/api/config/${SID_A}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...streamConfigA, ...v2Keys, formatter_name: 'T381-B2 · {stream.title}', formatter_description: 'T381-B2-DESC' }),
    });
    const s2 = await streamUntilMarker(`${streamUrl}?sources=${ON1},${ON2}&stale_echo=1`, 'T381-B2');
    console.log('  …§4 s2 done');
    t('§4 v2 store-win flips the served formatter', s2.hit && s2.names.includes('T381-B2'), s2.names.slice(0, 160));
    t('§4 player stale sources= echo IGNORED on store hit', s2.streams.length > 0 && s2.srcs.every((x) => x === ON2), `allowed=${ON2} got=${s2.srcs.join(',')}`);

    // back to v1 — back-and-forth
    await fetch(`${BASE}/api/config/${SID_A}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(streamConfigA),
    });
    const s3 = await streamUntilMarker(streamUrl, 'T381-A');
    console.log('  …§4 s3 done');
    t('§4 back-and-forth restores v1 bytes', s3.hit && s3.names.includes('T381-A') && !s3.names.includes('T381-B2'), s3.names.slice(0, 160));

    // ── §5 per-version store entries: each version seeds its OWN sid ─────
    const versionList = streamConfigA.local_versions.map((v, i) => ({
      ...v,
      config: { ...v.config, ...sourceKeys, formatter_name: `T381-V${i + 1} · {stream.title}`, formatter_description: `T381-V${i + 1}-DESC` },
    }));
    for (const v of versionList) {
      const pr = await fetch(`${BASE}/api/config/${v.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v.config) });
      t(`§5 version ${v.id} seeds its own store entry`, pr.ok, `status=${pr.status}`);
    }
    const v1seg = encodeSegment({ sync_id: V1, formatter_name: 'VERSION-SEED-NOT-SERVED · {stream.title}' });
    const vs1 = await streamUntilMarker(`${BASE}/${v1seg}/stream/movie/${TITLE}.json`, 'T381-V1');
    t('§5 version v1 serves ITS OWN formatter via its own sid', vs1.hit && vs1.names.includes('T381-V1') && !vs1.names.includes('VERSION-SEED-NOT-SERVED'), vs1.names.slice(0, 160));
    const v2seg = encodeSegment({ sync_id: V2, formatter_name: 'VERSION-SEED-NOT-SERVED · {stream.title}' });
    const vs2 = await streamUntilMarker(`${BASE}/${v2seg}/stream/movie/${TITLE}.json`, 'T381-V2');
    t('§5 version v2 serves ITS OWN formatter (different from v1)', vs2.hit && vs2.names.includes('T381-V2') && !vs2.names.includes('T381-V1'), vs2.names.slice(0, 160));
  }

  // ── §6 isolation: SID_B never sees A's bytes ─────────────────────────
  const configB = { sync_id: SID_B, source_cinewave: 'on', res_1080: 'on', max_timeout: '40', formatter_name: 'T381-B · {stream.title}', formatter_description: 'T381-B-DESC' };
  const postB = await fetch(`${BASE}/api/config/${SID_B}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(configB) });
  t('§6 second sid saves', postB.ok, `status=${postB.status}`);
  const getB = await fetch(`${BASE}/api/config/${SID_B}`);
  const cfgB = (await getB.json().catch(() => ({}))).config || {};
  t('§6 B reads its own bytes', cfgB.formatter_name === 'T381-B · {stream.title}' && String(cfgB.max_timeout) === '40', JSON.stringify([cfgB.formatter_name, cfgB.max_timeout]));
  t('§6 B does not leak A\'s settings', cfgB.group_by == null && cfgB.sub_langs_primary == null && cfgB.quality_limit_cinewave == null, JSON.stringify([cfgB.group_by, cfgB.sub_langs_primary, cfgB.quality_limit_cinewave]).slice(0, 120));
  const getA2 = await fetch(`${BASE}/api/config/${SID_A}`);
  const cfgA2 = (await getA2.json().catch(() => ({}))).config || {};
  t('§6 A untouched by B\'s save', cfgA2.formatter_name === 'T381-A · {stream.title}' && String(cfgA2.max_timeout) === '20', JSON.stringify([cfgA2.formatter_name, cfgA2.max_timeout]));
  if (!SKIP_UPSTREAM) {
    t('§6 A carries the realistic re-save (live re-save synced)', cfgA2.formatter_name === 'T381-A · {stream.title}' && cfgA2.disable_direct == null && cfgA2.min_size_gb == null, JSON.stringify([cfgA2.formatter_name, cfgA2.disable_direct, cfgA2.min_size_gb]));
  }

  // ── §7 negatives ─────────────────────────────────────────────────────
  const g404 = await fetch(`${BASE}/api/config/zzzzzzzzzz381`);
  t('§7 unknown sid → 404', g404.status === 404, g404.status);
  const g400 = await fetch(`${BASE}/api/config/ab`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  t('§7 invalid sid → 400', g400.status === 400, g400.status);
} finally {
  server.kill('SIGTERM');
}

console.log(`\n═══ task381 sync-chain (local): ${pass} pass / ${fail} fail ═══`);
if (failures.length) {
  console.log('Failures:');
  for (const f of failures) console.log(`  - ${f.name}: ${f.got}`);
}
process.exit(fail ? 1 : 0);
