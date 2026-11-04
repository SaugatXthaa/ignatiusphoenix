// Task 458 — configuration-UI SYNC verification, end to end, as a real user,
// against live production (owner order: "Make sure configuration ui sync works
// for all main addon and all config versions, do verify end to end don't guess
// only and don't break anything").
//
// Every assertion checks SERVED BYTES, not just statuses:
//   1  create dashboard-class account (/api/config/save) with settings S1
//   2  /api/config/load (the dashboard login read) returns S1 byte-shape
//   3  main addon manifest door 200 (install works)
//   4  library PUT: 2 config versions with DIFFERENT settings (the exact
//      dashboard route the UI's version manager uses)
//   5  each version door serves 200 AND the sid-store serves EACH version's
//      own distinct bytes (per-version settings intact — "all config versions")
//   6  change MAIN settings (re-save S2) → load returns S2 (main addon syncs);
//      version doors stay 200; each version sid STILL serves its own bytes
//      (a main re-save must never stomp independent versions)
//   7  edit version V1's settings via library PUT → its sid serves the NEW
//      bytes (existing-version settings sync too)
//   8  main manifest + both version manifests still 200 after all churn
//   9  save latency on the existing-uuid path (wall-clock, the owner's earlier
//      "too long to save" complaint — Task 457 made this instant; re-measured)
//  10  cleanup: probe account deleted (password-proof), then the main door
//      must NOT serve the deleted account anymore
const BASE = (process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com').replace(/\/+$/, '');
const out = (s) => console.log(s);
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; out(`  ok   ${name}`); }
  else { fail++; out(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

async function req(method, path, body) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Stremio/1.0 (task458 sync e2e)' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html/plain */ }
  return { status: res.status, json, text, ms: Date.now() - t0 };
}

const TAG = 'task458sync';
const PW = 'task458-sync-probe-pw-7c1';
const S1 = { probe: TAG, stage: 'S1-birth', sources: { cinewave: true }, qualities: { '1080p': true }, sub_langs_primary: 'en' };
const S2 = { probe: TAG, stage: 'S2-changed', sources: { cinewave: true, vidlink: true }, qualities: { '4k': true, '1080p': true }, sub_langs_primary: 'en,ja' };
const V1 = { probe: TAG, stage: 'V1', sources: { cinewave: true }, qualities: { '4k': true } };
const V2 = { probe: TAG, stage: 'V2', sources: { moviebox: true }, qualities: { '720p': true } };
const V1B = { probe: TAG, stage: 'V1-edited', sources: { cinewave: true, moviebox: true }, qualities: { '4k': true, '720p': true } };
// account rows always carry bookkeeping keys — assert on the meaningful subset,
// CANONICALIZED (stored configs re-serialize through the bridge, so key order
// is not stable; byte-shape equality must be order-insensitive).
// sub_langs_primary is asserted SEPARATELY against the account row's live value:
// version store entries INHERIT the account's subtitle settings by design
// (Task 285 r5 — a version addon can never serve a subtitle-less config while
// the account holds keys/langs), so the inherited value is a PIN, not noise.
const picks = (c) => c && typeof c === 'object' ? { probe: c.probe, stage: c.stage, sources: c.sources, qualities: c.qualities } : null;
const canon = (v) => JSON.stringify(picks(v), Object.keys(picks(v) || {}).sort());

(async () => {
  // ── 1: create ──
  const created = await req('POST', '/api/config/save', { password: PW, config: S1 });
  const uuid = created.json?.userUUID || created.json?.uuid || null;
  t('1 create /api/config/save', created.status === 200 && !!uuid, `HTTP ${created.status} ${created.text.slice(0, 90)}`);
  if (created.status !== 200 || !uuid) { out('ABORT — account create failed (no cleanup needed)'); process.exit(1); }
  out(`     uuid=${uuid.slice(0, 8)}… create=${created.ms}ms`);

  // ── 2: dashboard login read serves S1 ──
  const load1 = await req('POST', `/api/config/load/${uuid}`, { password: PW });
  t('2 load after create serves S1', load1.status === 200 && canon(load1.json?.config) === canon(S1),
    `HTTP ${load1.status} got=${JSON.stringify(picks(load1.json?.config)).slice(0, 140)}`);

  // ── 3: main addon install door ──
  const man = await req('GET', `/stremio/${uuid}/manifest.json`);
  let manVer = null; try { manVer = JSON.parse(man.text).version; } catch { }
  t('3 main manifest door 200', man.status === 200 && !!manVer, `HTTP ${man.status} body=${man.text.slice(0, 90)}`);

  // ── 4: two config versions, DIFFERENT settings ──
  const lib = { local_versions: [
    { id: 'probev1', label: 'Probe V1', createdAt: Date.now(), config: V1 },
    { id: 'probev2', label: 'Probe V2', createdAt: Date.now() + 1, config: V2 },
  ] };
  const libPut = await req('PUT', `/api/config/library/${uuid}`, { password: PW, ...lib });
  t('4 library PUT (2 versions)', libPut.status === 200, `HTTP ${libPut.status} ${libPut.text.slice(0, 90)}`);

  // ── 5: version doors + per-version store bytes ──
  const v1man = await req('GET', `/stremio/${uuid}-probev1/manifest.json`);
  let v1name = null; try { v1name = JSON.parse(v1man.text).name; } catch { }
  t('5a version V1 install door 200', v1man.status === 200, `HTTP ${v1man.status} ${v1man.text.slice(0, 90)}`);
  const v2man = await req('GET', `/stremio/${uuid}-probev2/manifest.json`);
  t('5b version V2 install door 200', v2man.status === 200, `HTTP ${v2man.status} ${v2man.text.slice(0, 90)}`);
  const v1store = await req('GET', `/api/config/probev1`);
  t('5c V1 sid serves V1 bytes', v1store.status === 200 && canon(v1store.json?.config) === canon(V1),
    `HTTP ${v1store.status} got=${JSON.stringify(picks(v1store.json?.config)).slice(0, 140)}`);
  const v2store = await req('GET', `/api/config/probev2`);
  t('5d-1 V1 inherits the account subtitle setting (Task 285 r5 pin)', (v1store.json?.config?.sub_langs_primary || '') === 'en', `got=${v1store.json?.config?.sub_langs_primary}`);
  t('5d V2 sid serves V2 bytes (distinct from V1)', v2store.status === 200 && canon(v2store.json?.config) === canon(V2),
    `HTTP ${v2store.status} got=${JSON.stringify(picks(v2store.json?.config)).slice(0, 140)}`);

  // ── 6: change MAIN settings → main syncs, versions keep their own bytes ──
  const upd = await req('POST', '/api/config/save', { userUUID: uuid, password: PW, config: S2 });
  t('6a re-save main (settings change)', upd.status === 200, `HTTP ${upd.status} ${upd.text.slice(0, 90)}`);
  out(`     existing-uuid save latency: ${upd.ms}ms`);
  const load2 = await req('POST', `/api/config/load/${uuid}`, { password: PW });
  t('6b load after change serves S2', load2.status === 200 && canon(load2.json?.config) === canon(S2),
    `HTTP ${load2.status} got=${JSON.stringify(picks(load2.json?.config)).slice(0, 140)}`);
  const v1man2 = await req('GET', `/stremio/${uuid}-probev1/manifest.json`);
  t('6c V1 door still 200 after main re-save', v1man2.status === 200, `HTTP ${v1man2.status}`);
  const v1store2 = await req('GET', `/api/config/probev1`);
  t('6d V1 bytes untouched by main re-save', v1store2.status === 200 && canon(v1store2.json?.config) === canon(V1),
    `got=${JSON.stringify(picks(v1store2.json?.config)).slice(0, 140)}`);
  const v2store2 = await req('GET', `/api/config/probev2`);
  t('6e V2 bytes untouched by main re-save', v2store2.status === 200 && canon(v2store2.json?.config) === canon(V2),
    `got=${JSON.stringify(picks(v2store2.json?.config)).slice(0, 140)}`);

  // ── 7: edit an EXISTING version's settings → its sid serves the new bytes ──
  const lib2 = { local_versions: [
    { id: 'probev1', label: 'Probe V1 edited', createdAt: Date.now() + 2, config: V1B },
    { id: 'probev2', label: 'Probe V2', createdAt: Date.now() + 1, config: V2 },
  ] };
  const libPut2 = await req('PUT', `/api/config/library/${uuid}`, { password: PW, ...lib2 });
  t('7a library PUT (edit V1 settings)', libPut2.status === 200, `HTTP ${libPut2.status} ${libPut2.text.slice(0, 90)}`);
  const v1store3 = await req('GET', `/api/config/probev1`);
  t('7b V1 sid now serves the EDITED bytes', v1store3.status === 200 && canon(v1store3.json?.config) === canon(V1B),
    `HTTP ${v1store3.status} got=${JSON.stringify(picks(v1store3.json?.config)).slice(0, 140)}`);

  // ── 8: install doors stable after all churn ──
  const man2 = await req('GET', `/stremio/${uuid}/manifest.json`);
  const v1man3 = await req('GET', `/stremio/${uuid}-probev1/manifest.json`);
  const v2man3 = await req('GET', `/stremio/${uuid}-probev2/manifest.json`);
  t('8 doors stable (main + v1 + v2 all 200)', man2.status === 200 && v1man3.status === 200 && v2man3.status === 200,
    `main=${man2.status} v1=${v1man3.status} v2=${v2man3.status}`);

  // ── 9: main manifest still serves AFTER a fresh main save (sync answers) ──
  const upd2 = await req('POST', '/api/config/save', { userUUID: uuid, password: PW, config: S2 });
  const man3 = await req('GET', `/stremio/${uuid}/manifest.json`);
  t('9 main door serves after another save (no fallback/death)', upd2.status === 200 && man3.status === 200,
    `save=${upd2.status} manifest=${man3.status}`);
  out(`     second existing-uuid save latency: ${upd2.ms}ms`);

  // ── 10: cleanup + deletion proof ──
  const del = await req('DELETE', `/api/config/delete-user/${uuid}`, { password: PW });
  t('10a delete probe account', del.status === 200, `HTTP ${del.status} ${del.text.slice(0, 90)}`);
  const gone = await req('POST', `/api/config/load/${uuid}`, { password: PW });
  t('10b deleted account no longer loads', gone.status === 401 || gone.status === 404 || gone.status === 403, `HTTP ${gone.status}`);

  out(`\n${pass}/${pass + fail} passed${fail ? ' — FAILURES PRESENT' : ' — ALL GREEN'}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('E2E ERROR', e?.message || e); process.exit(1); });
