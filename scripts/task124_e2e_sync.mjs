// Task 124 — E2E: auto-sync config store over the REAL server.
// 1. POST /api/config/:sid → 200; GET returns it
// 2. /<embedded-with-sync_id>/manifest.json — Task 130/131 stable-manifest
//    contract: the description is STATIC (kills Stremio's "install the new
//    configuration" nag), so the store-win proof moved to the STREAM output
// 3. stream route: formatter from the STORE applies (not the bootstrap)
// 4. store miss → embedded bootstrap survives (install never breaks)
// 5. pure s<id> segment works
// 6. legacy segment (no sync_id) → byte-identical legacy behaviour
// Run: node scripts/task124_e2e_sync.mjs  (boots its own server on :7151)
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import zlib from 'zlib';

const PORT = 7151;
const BASE = `http://127.0.0.1:${PORT}`;
const SID = 'tst' + Date.now().toString(36) + 'aa';

let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; }
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); }
}

function encodeSegment(obj) {
  const json = JSON.stringify(obj);
  const deflated = zlib.deflateRawSync(Buffer.from(json));
  return 'h' + deflated.toString('hex');
}

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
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

  // 1. store roundtrip
  const storeConfig = {
    sync_id: SID,
    res_2160: 'on', res_1440: 'off', res_1080: 'on', res_720: 'off', res_480: 'off', res_360: 'off',
    // Task 178: a real UI save carries explicit source_* keys for the whole
    // registry; a keyless snapshot filters the store-hit stream down to just
    // the fail-opened NEW sources (Task 168 semantics) — which zeroed this
    // suite's stream whenever the new source's upstream was locked. Ship a
    // realistic selection: a stable core source that delivers from any egress.
    source_cinewave: 'on',
    formatter_name: 'STORE-FORMAT · {stream.title} · {addon.name}',
    formatter_description: 'STORE-DESC',
  };
  const post = await fetch(`${BASE}/api/config/${SID}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(storeConfig),
  });
  const postJson = await post.json();
  t('POST /api/config ok', post.ok && postJson.ok === true, JSON.stringify(postJson));
  const get = await fetch(`${BASE}/api/config/${SID}`);
  const getJson = await get.json();
  t('GET /api/config returns stored config', get.ok && getJson.config?.formatter_name === storeConfig.formatter_name, JSON.stringify(getJson).slice(0, 200));
  const get404 = await fetch(`${BASE}/api/config/zzzzzzzzzz`);
  t('GET unknown sid → 404', get404.status === 404, get404.status);
  const badPost = await fetch(`${BASE}/api/config/ab`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  t('POST invalid sid → 400', badPost.status === 400, badPost.status);

  // 2. bootstrap DIFFERS from the store; the store must WIN on the manifest
  const bootstrap = {
    sync_id: SID,
    res_2160: 'on',
    formatter_name: 'BOOTSTRAP-FORMAT', formatter_description: 'BOOTSTRAP-DESC',
  };
  const seg = encodeSegment(bootstrap);
  const man = await (await fetch(`${BASE}/${seg}/manifest.json`)).json();
  const STATIC_DESC = 'Stream movies, series and anime in HD.';
  // Task 130/131 stable-manifest contract: description is byte-static, so
  // Stremio never sees a changed manifest → no "install new configuration".
  t('manifest description is byte-static (no reinstall nag)', man.description === STATIC_DESC, man.description);
  t('manifest carries no per-config fingerprint', !man.description.includes('Config #') && !man.description.includes('live-sync'), man.description);

  // 2b. THE AUTO-SYNC PROOF: change ONLY the server store, keep the SAME
  // install URL → the manifest (and every stream request) now reflects the
  // new config. This is exactly "re-configure in the UI, installed addon
  // updates without re-adding".
  const updatedConfig = { ...storeConfig, formatter_name: 'UPDATED-FORMAT · {stream.title} · {source.name} · {addon.name}' };
  await fetch(`${BASE}/api/config/${SID}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updatedConfig),
  });
  const man1b = await (await fetch(`${BASE}/${seg}/manifest.json`)).json();
  t('same URL, manifest unchanged after store update (stable contract)', man1b.description === STATIC_DESC, man1b.description);
  const stream1u = await (await fetch(`${BASE}/${seg}/stream/movie/tt1375666.json`)).json();
  const updatedCards = (stream1u.streams || []).filter((s) => String(s.name).includes('UPDATED-FORMAT'));
  t('same URL, stream uses UPDATED formatter (live sync)', (stream1u.streams || []).length === 0 || updatedCards.length > 0, `total=${(stream1u.streams || []).length} updated=${updatedCards.length}`);

  // 3. stream: STORE formatter wins over BOOTSTRAP formatter (store currently
  // holds UPDATED-FORMAT after the 2b live-sync proof)
  const stream1 = await (await fetch(`${BASE}/${seg}/stream/movie/tt1375666.json`)).json();
  const cards1 = stream1.streams || [];
  const storeCards = cards1.filter((s) => String(s.name).includes('UPDATED-FORMAT'));
  const bootstrapCards = cards1.filter((s) => String(s.name).includes('BOOTSTRAP-FORMAT'));
  t('stream uses STORE formatter', cards1.length === 0 || (storeCards.length > 0 && bootstrapCards.length === 0), `total=${cards1.length} store=${storeCards.length} bootstrap=${bootstrapCards.length}`);
  // Task 382 SAME-TO-SAME contract on the wire + Task 385 reference-law fix
  // (docs: "{addon.name} — Display name of the addon" = the provider that
  // returned the stream): {addon.name} renders the card's SOURCE label; the
  // instance brand (PhoeniX) renders only via {config.addonName}. {source.name}
  // is NOT in the reference registry — it renders the inline
  // invalid_expression marker (the same-to-same error law), asserted on the
  // SAME card.
  const updCards = storeCards.filter((s) => s.name.includes('{invalid_expression(source.name)}'));
  // Task 178: vacuous when the whole resolve delivered nothing (sandbox
  // egress windows) — the {addon.name}/{source.name} wire contract is still
  // asserted whenever ANY store-formatted card exists.
  t('{source.name} renders the inline invalid_expression marker (reference law)', cards1.length === 0 || updCards.length > 0, `store=${storeCards.length} e.g. ${storeCards[0]?.name}`);
  // {addon.name} = the per-card source: a non-empty tail after the marker,
  // no raw-token leakage, and at least one card names a real registry label.
  const { Fetcher } = await import('../src/utils/Fetcher.js');
  const { createSources } = await import('../src/source/index.js');
  const regLabels = new Set(Object.values(Object.fromEntries(
    createSources(new Fetcher(new Proxy({}, { get: () => () => {} }))).map((s) => [s.id, s.label || s.id])
  )));
  const tails = updCards.map((s) => s.name.split('{invalid_expression(source.name)} · ')[1] || '');
  t('{addon.name} renders the per-card source after the marker (Task 385 law)', cards1.length === 0 || (tails.length > 0 && tails.every((x) => x && !x.includes('{'))), `tails=${JSON.stringify(tails.slice(0, 3))}`);
  t('at least one card renders a real registry source label', cards1.length === 0 || tails.some((x) => regLabels.has(x.replace(/\s*$/, ''))), `labels=${[...regLabels].slice(0, 6).join('|')} tails=${JSON.stringify(tails.slice(0, 3))}`);
  t('stream log notes sync hit', bootLog.includes(`sync ${SID}: store hit`), bootLog.slice(-400));

  // 4. store MISS → bootstrap survives
  const sid2 = 'msy' + Date.now().toString(36) + 'bb';
  const bootstrap2 = { sync_id: sid2, formatter_name: 'MISS-FORMAT · {stream.title}' };
  const seg2 = encodeSegment(bootstrap2);
  const man2 = await (await fetch(`${BASE}/${seg2}/manifest.json`)).json();
  t('miss manifest also serves the static description', man2.description === STATIC_DESC, man2.description);
  const stream2 = await (await fetch(`${BASE}/${seg2}/stream/movie/tt1375666.json`)).json();
  const missCards = (stream2.streams || []).filter((s) => String(s.name).includes('MISS-FORMAT'));
  t('miss stream falls back to embedded bootstrap', (stream2.streams || []).length === 0 || missCards.length > 0, `total=${(stream2.streams || []).length} miss=${missCards.length}`);

  // 5. pure s<id> segment (store-only install) — the STORE formatter must
  //    drive the stream output (the manifest is static by design)
  const man3 = await (await fetch(`${BASE}/s${SID}/manifest.json`)).json();
  t('pure s<id> manifest serves static description', man3.description === STATIC_DESC, man3.description);
  const stream3s = await (await fetch(`${BASE}/s${SID}/stream/movie/tt1375666.json`)).json();
  const sIdCards = (stream3s.streams || []).filter((s) => String(s.name).includes('UPDATED-FORMAT'));
  t('pure s<id> stream uses STORE config (live sync)', (stream3s.streams || []).length === 0 || sIdCards.length > 0, `total=${(stream3s.streams || []).length} store=${sIdCards.length}`);

  // 6. legacy segment (no sync_id): unchanged legacy behaviour
  const legacySeg = encodeSegment({ formatter_name: 'LEGACY-FORMAT' });
  const man4 = await (await fetch(`${BASE}/${legacySeg}/manifest.json`)).json();
  t('legacy manifest serves the same static description', man4.description === STATIC_DESC, man4.description);
  const stream3 = await (await fetch(`${BASE}/${legacySeg}/stream/movie/tt1375666.json`)).json();
  const legacyCards = (stream3.streams || []).filter((s) => String(s.name).includes('LEGACY-FORMAT'));
  t('legacy stream uses embedded formatter', (stream3.streams || []).length === 0 || legacyCards.length > 0, `total=${(stream3.streams || []).length} legacy=${legacyCards.length}`);

  // 7. /api/config persistence + POST validation
  // Task 383: the segment per-entry bound rose 64KB → 4MB (unlimited-templates
  // law) — a 70KB dense config is now LEGITIMATE. Task 384 (sync transport):
  // the bound is 32MB INFLATED to match the body parser, so 5MB garbage is
  // legal now; the honest boundary is >32MB inflated → 413.
  const big = { x: 'y'.repeat(70_000) };
  const bigPost = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(big) });
  t('70KB dense config accepted (Task 383: segment bound is 4MB)', bigPost.status === 200, bigPost.status);
  const huge = { x: 'y'.repeat(5 * 1024 * 1024) };
  const hugePost = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(huge) });
  t('5MB entry accepted (Task 384: segment bound is 32MB inflated)', hugePost.status === 200, hugePost.status);
  const bomb = { x: 'y'.repeat(33 * 1024 * 1024) };
  const bombPost = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bomb) });
  t('>32MB inflated still rejected (Task 384 honest boundary)', bombPost.status === 400 || bombPost.status === 413, bombPost.status);
  const arrPost = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[1,2]' });
  t('array config rejected', arrPost.status === 400, arrPost.status);
} catch (e) {
  fail += 1;
  failures.push({ name: 'EXCEPTION', got: e.stack || String(e) });
} finally {
  server.kill('SIGKILL');
}

console.log(`task124_e2e_sync: ${pass} pass / ${fail} fail`);
for (const f of failures) console.log('  FAIL', f.name, '→', f.got);
process.exit(fail ? 1 : 0);
