#!/usr/bin/env node
// Task 386 — the SAVED-FORMAT INVALID/UNSELECTED LOOP, killed at the root and
// pinned end-to-end. The user's report (with screenshots IMG_5305-5308 + the
// exported pristine format file): import → save → select → save config →
// refresh + re-login ⇒ "invalid" error in the editor preview, the saved format
// AUTO-UNSELECTED in the Saved tab, re-selecting fixed the preview, and every
// save+refresh repeated the loop; a {stream.server} token the user NEVER wrote
// appeared in the name template ("It auto comes the streams servers in name
// templates even if there is no such codes").
//
// ROOT CAUSE (verified, not guessed): src/utils/configSync.cjs still carried
// the Task-225 migrateFormatterServerTag injector — it rewrote EVERY stored
// formatter_name that had {addon.name} + {service.cached but no {stream.server
// into one carrying the injected {stream.server::exists["🛰️ {stream.server} •
// "||""]} fragment. Under the REAL AIOStreams engine (Task 382) {stream.server
// is NOT a registered field (reference FIELD_REGISTRY — sections config/stream/
// metadata/user/track/service/addon/debug), so every login restored a pair that
// renders the engine's inline unknown-field marker {invalid_expression(stream
// .server)} (the "invalid error"), while the saved-format library stayed
// pristine — the login exact-match (pair vs library entry) then failed and the
// Saved tab showed unselected; re-selecting loaded the pristine entry; the next
// save re-pushed pristine bytes that the store re-corrupted on arrival. A
// perfect infinite loop.
//
// FIX (this suite pins all of it):
//   ① the injector is GONE — healFormatterServerTagInjection strips the EXACT
//     two injected fragments at the store WRITE path, LAZILY on every READ
//     (getConfig/getEntry/listEntries), and in seedFromBootstrap — the active
//     pair, every saved-format library entry and every version snapshot.
//   ② the applied saved format is PERSISTED explicitly (formatter_active_id,
//     a new LIB key riding the same transport rules) and restored by ID on
//     login — the applied format stays applied until the user picks another
//     one, with the old exact-match as the pre-marker fallback.
//   ③ import/create/save/update paths run the REAL engine's validateTemplate
//     and say INVALID with the engine's own diagnostics when a format carries
//     real invalid tokens ("don't show working if it's invalid"); an
//     engine-internal failure is never reported as an invalid template.
//   ④ server LIB_KEYS twin strips the new marker from version snapshots.
//
// §1 heal unit laws (direct module)          §2 real-server E2E over HTTP
// §3 vm-loaded REAL client helpers + pins
// Run: node scripts/task386_saved_loop_local.mjs  (boots its own server)
import { spawn } from 'child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 400)}`); }
};

// the user's EXACT uploaded format (the exported pristine pair, 2026-10-28)
const UPLOADED = JSON.parse(fs.readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261028-134718.json', 'utf8'));
const USER_NAME = UPLOADED.name;
const USER_DESC = UPLOADED.description;
// the EXACT fragments the Task-225 injector wrote (byte-identical to the old
// code's template strings — including the emoji)
const INJ_NAME = '{stream.server::exists["🛰️ {stream.server} • "||""]}';
const INJ_DESC = '{stream.server::exists["· {stream.server}"||""]}';

// ══ §1 heal unit laws ═══════════════════════════════════════════════════════
console.log('§1 healFormatterServerTagInjection unit laws');
{
  const { healFormatterServerTagInjection } = require('/home/z/my-project/phoenix-analysis/src/utils/configSync.cjs');
  const corrupted = {
    formatter_name: USER_NAME.replace('{service.cached', `${INJ_NAME}{service.cached`),
    formatter_description: `${USER_DESC}${INJ_DESC}`,
    formatter_templates: [{ id: 't386mine', label: 'Mine', name: USER_NAME.replace('{service.cached', `${INJ_NAME}{service.cached`), description: USER_DESC }],
    local_versions: [{ id: 'v386a', label: 'V', createdAt: '2026-01-01T00:00:00.000Z', config: { formatter_name: `${INJ_NAME}{addon.name}`, formatter_description: `${INJ_DESC}x` } }],
  };
  const snapshot = JSON.stringify(corrupted);
  t('1.1 corrupted config reports changed=true', healFormatterServerTagInjection(corrupted) === true);
  t('1.1b active pair healed byte-exact to the user pristine name', corrupted.formatter_name === USER_NAME, JSON.stringify(corrupted.formatter_name.slice(0, 120)));
  t('1.1c description healed (no injected tail)', corrupted.formatter_description === USER_DESC);
  t('1.1d library entry healed in place', corrupted.formatter_templates[0].name === USER_NAME);
  t('1.1e version snapshot healed', corrupted.local_versions[0].config.formatter_name === '{addon.name}' && corrupted.local_versions[0].config.formatter_description === 'x');
  t('1.2 idempotent — second pass changes nothing', healFormatterServerTagInjection(corrupted) === false);
  t('1.3 stored bytes were only ever the injected ones (never user bytes)', !JSON.stringify(corrupted).includes('{stream.server'));

  const pristine = { formatter_name: USER_NAME, formatter_description: USER_DESC, formatter_templates: [{ id: 'x', label: '', name: USER_NAME, description: USER_DESC }] };
  const pristineSnap = JSON.stringify(pristine);
  t('1.4 pristine user format untouched (changed=false, byte-equal)', healFormatterServerTagInjection(pristine) === false && JSON.stringify(pristine) === pristineSnap);

  // 1.5 LAZY READ-HEAL through a crafted persisted store file (an entry written
  // by the OLD binary must heal on first read, and the healed bytes re-persist)
  const tmpFile = path.join(os.tmpdir(), `task386-sync-${Date.now()}.json`);
  const sid = 'task386lazyheal01';
  const corruptedConfig = {
    formatter_name: USER_NAME.replace('{service.cached', `${INJ_NAME}{service.cached`),
    formatter_description: USER_DESC,
    formatter_templates: [{ id: 't386mine', label: 'Mine', name: USER_NAME, description: USER_DESC }],
  };
  fs.writeFileSync(tmpFile, JSON.stringify({ savedAt: new Date().toISOString(), entries: [{ sid, config: corruptedConfig, updatedAt: Date.now(), verified: true }] }));
  process.env.CONFIG_SYNC_FILE = tmpFile;
  delete require.cache[require.resolve('/home/z/my-project/phoenix-analysis/src/utils/configSync.cjs')];
  const fresh = require('/home/z/my-project/phoenix-analysis/src/utils/configSync.cjs');
  const loaded = fresh.getConfig(sid);
  t('1.5 lazy read-heal: getConfig returns the PRISTINE pair', loaded && loaded.formatter_name === USER_NAME, JSON.stringify((loaded?.formatter_name || '').slice(0, 120)));
  // persist is DEBOUNCED (PERSIST_DEBOUNCE_MS = 2000) — wait out the debounce
  // before asserting the healed bytes reached the store file
  await new Promise((r) => setTimeout(r, 2600));
  const onDisk = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
  t('1.5b healed bytes re-persisted to the store file (post-debounce)', !JSON.stringify(onDisk).includes('{stream.server'), JSON.stringify(onDisk).slice(0, 200));
  t('1.5c getEntry heals too', fresh.getEntry(sid)?.config?.formatter_name === USER_NAME);
  delete process.env.CONFIG_SYNC_FILE;
  try { fs.unlinkSync(tmpFile); } catch {}
}

// ══ §2 real-server E2E ══════════════════════════════════════════════════════
console.log('§2 real-server E2E (the full save→store→load loop)');
const PORT = 7164;
const BASE = `http://127.0.0.1:${PORT}`;
const SYNC_FILE = path.join(os.tmpdir(), `task386-server-sync-${Date.now()}.json`);
async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });

try {
  t('server boots', await waitUp(), bootLog.slice(-300));

  const SID = 'task386loopmain01';
  const savedConfig = {
    sync_id: SID,
    source_4khdhub: 'on',
    formatter_name: USER_NAME,
    formatter_description: USER_DESC,
    formatter_templates: [{ id: 't386mine', label: 'Mine', name: USER_NAME, description: USER_DESC, savedAt: '2026-10-28T13:47:18.000Z' }],
    formatter_active_id: 't386mine',
  };
  const post1 = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savedConfig) });
  t('2.1 config save accepted', post1.status === 200, `status=${post1.status} ${await post1.text().catch(() => '')}`);
  const get1 = await (await fetch(`${BASE}/api/config/${SID}`)).json();
  t('2.2 THE LOOP-KILLER: loaded formatter_name is the user PRISTINE pair (no injected {stream.server})', get1?.config?.formatter_name === USER_NAME, JSON.stringify((get1?.config?.formatter_name || '').slice(0, 160)));
  t('2.3 description loads byte-exact', get1?.config?.formatter_description === USER_DESC);
  t('2.4 applied-format marker roundtrips', get1?.config?.formatter_active_id === 't386mine', JSON.stringify(get1?.config?.formatter_active_id));
  t('2.5 saved-format library entry loads byte-exact', get1?.config?.formatter_templates?.[0]?.name === USER_NAME && get1?.config?.formatter_templates?.[0]?.id === 't386mine');

  // the full user loop: save → load → save → load ×2 — the pair must stay
  // byte-stable across every cycle (pre-fix each cycle re-injected the token)
  let stable = true;
  for (let cycle = 2; cycle <= 3; cycle++) {
    const post = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savedConfig) });
    const got = await (await fetch(`${BASE}/api/config/${SID}`)).json();
    if (post.status !== 200 || got?.config?.formatter_name !== USER_NAME || got?.config?.formatter_active_id !== 't386mine') { stable = false; break; }
  }
  t('2.6 save→load cycle ×2 byte-stable (the repeating loop is dead)', stable);

  // a STALE client (or a durable row written under the old binary) re-pushing
  // the corrupted shape heals ON ARRIVAL
  const stalePush = JSON.parse(JSON.stringify(savedConfig));
  stalePush.formatter_name = USER_NAME.replace('{service.cached', `${INJ_NAME}{service.cached`);
  stalePush.formatter_templates[0].name = stalePush.formatter_name;
  const postStale = await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(stalePush) });
  const gotStale = await (await fetch(`${BASE}/api/config/${SID}`)).json();
  t('2.7 stale corrupted re-push heals on arrival', postStale.status === 200 && gotStale?.config?.formatter_name === USER_NAME, JSON.stringify((gotStale?.config?.formatter_name || '').slice(0, 160)));

  // restore the pristine shape for the record
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savedConfig) });

  // honest validation at the server door (the /api/formatter-normalize the
  // client's import/create fallback uses)
  const normOk = await (await fetch(`${BASE}/api/formatter-normalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: USER_NAME, description: USER_DESC }) })).json();
  t('2.8 the user EXACT format validates CLEAN (0 diagnostics)', normOk?.ok === true && Array.isArray(normOk?.diagnostics) && normOk.diagnostics.length === 0, JSON.stringify(normOk?.diagnostics || []).slice(0, 200));
  const normBad = await (await fetch(`${BASE}/api/formatter-normalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '{stream.server} • {addon.name}', description: '{source.name}' }) })).json();
  t('2.9 real invalid tokens ARE flagged (unknown-field diagnostics, never "working")', normBad?.ok === true && Array.isArray(normBad?.diagnostics) && normBad.diagnostics.length >= 2 && normBad.diagnostics.some((d) => String(d.message).includes('stream.server')) && normBad.diagnostics.some((d) => String(d.message).includes('source.name')), JSON.stringify(normBad?.diagnostics || []).slice(0, 300));

  // the preview endpoint (server adapter path) renders the user pair with NO
  // error markers and the real source name
  const prev = await (await fetch(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: USER_NAME, description: USER_DESC }) })).json();
  const sampleNames = (prev?.samples || []).map((s) => String(s.name || '')).join(' | ');
  t('2.10 preview renders the user format with zero invalid_expression markers', prev?.ok === true && !sampleNames.includes('invalid_expression') && !(prev?.samples || []).some((s) => String(s.description || '').includes('invalid_expression')), sampleNames.slice(0, 200));
  t('2.11 preview shows the REAL source name via {addon.name} (4KHDHub) + the resolution line', sampleNames.includes('4K UHD') && sampleNames.includes('4KHDHub'), sampleNames.slice(0, 200));

  const normPing = await (await fetch(`${BASE}/health`)).json();
  t('2.12 server stayed healthy through the loop', normPing?.status === 'ok');
} catch (e) {
  t('§2 suite ran to completion', false, String(e?.stack || e).slice(0, 400));
} finally {
  server.kill('SIGTERM');
  try { fs.unlinkSync(SYNC_FILE); } catch {}
}

// ══ §3 vm-loaded REAL client helpers + code-shape pins ══════════════════════
console.log('§3 client helpers (vm-loaded real configure.js functions) + pins');
try {
  const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
  const capStart = src.indexOf('const LIB_KEYS = ');
  const capBlock = src.slice(capStart, src.indexOf('\n', src.indexOf('const LIB_TEMPLATE_CAP = ')) + 1);
  const extract = (start, name) => {
    let depth = 0, i = src.indexOf(start);
    if (i < 0) throw new Error(`marker not found: ${start}`);
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(src.indexOf(start), i + 1); }
    }
    throw new Error(`unbalanced: ${name}`);
  };
  const stripFn = extract('function stripLibraries(config) {', 'stripLibraries');
  const sanitizeFn = extract('function sanitizeLibraries(config) {', 'sanitizeLibraries');
  const canonStart = src.indexOf('function canonJson(value) {');
  const stableEnd = src.indexOf('function stableConfigJson(cfg) {');
  let depth2 = 0, i2 = stableEnd;
  for (; i2 < src.length; i2++) {
    if (src[i2] === '{') depth2++;
    else if (src[i2] === '}') { depth2--; if (depth2 === 0) break; }
  }
  const canonBlock = src.slice(canonStart, i2 + 1);
  const code = `(function(){ ${capBlock}\n${stripFn}\n${sanitizeFn}\n${canonBlock}\nreturn { sanitizeLibraries, stripLibraries, stableConfigJson, LIB_KEYS }; })()`;
  const sandbox = { Date, console };
  vm.createContext(sandbox);
  const { sanitizeLibraries, stripLibraries, stableConfigJson, LIB_KEYS } = vm.runInContext(code, sandbox);

  const libConfig = {
    formatter_name: USER_NAME,
    formatter_description: USER_DESC,
    formatter_templates: [{ id: 't386mine', label: 'Mine', name: USER_NAME, description: USER_DESC, savedAt: '2026-10-28T13:47:18.000Z' }, { id: 't386other', label: 'Other', name: '{addon.name}', description: '' }],
    formatter_active_id: 't386mine',
  };
  const libs = sanitizeLibraries(libConfig);
  t('3.1 sanitizeLibraries restores the applied-format MARKER by id', libs.activeTemplateId === 't386mine', JSON.stringify(libs.activeTemplateId));
  t('3.2 marker with an unknown/deleted id degrades to null (exact-match fallback era)', sanitizeLibraries({ ...libConfig, formatter_active_id: 'deleted-id' }).activeTemplateId === null);
  t('3.3 absent marker → null (pre-marker configs keep the exact-match fallback)', sanitizeLibraries({ formatter_templates: libConfig.formatter_templates }).activeTemplateId === null);
  t('3.4 templates restore byte-exact (unlimited law intact)', libs.templates[0].name === USER_NAME && libs.templates[0].description === USER_DESC && libs.templates.length === 2);

  // stripLibraries runs on VERSION-SNAPSHOT configs (buildConfig: config:
  // stripLibraries(v.config)) — it strips ALL library keys (local_versions
  // itself included, the anti-nesting law); the pin is that the marker does
  // not survive inside a snapshot config.
  const snapInner = stripLibraries({ formatter_active_id: 't386mine', formatter_name: USER_NAME, local_versions: [] });
  t('3.5 stripLibraries keeps the marker OUT of version-snapshot configs (LIB_KEYS member)', snapInner.formatter_active_id === undefined && snapInner.local_versions === undefined && LIB_KEYS.includes('formatter_active_id'));

  const withEmpty = stableConfigJson({ source_4khdhub: 'on', formatter_active_id: '' });
  const withAbsent = stableConfigJson({ source_4khdhub: 'on' });
  t('3.6 empty marker ≡ absent (no phantom Unsaved-changes after login)', withEmpty === withAbsent);
  const withId = stableConfigJson({ source_4khdhub: 'on', formatter_active_id: 't386mine' });
  t('3.7 a REAL marker rides the canonical form (it persists through saves)', withId !== withAbsent && withId.includes('t386mine'));

  // code-shape pins at the exact sites
  t('3.8 buildConfig emits the marker', src.includes('if (activeTemplateId) config.formatter_active_id = activeTemplateId;'));
  t('3.9 applyServerConfig: marker WINS over exact-match', src.includes('if (libs.activeTemplateId) setActiveTemplateId(libs.activeTemplateId);'));
  t('3.10 applyServerConfig keeps the exact-match fallback for pre-marker configs', /else \{\s*\n\s*const hit = libs\.templates\.find\(\(t\) => t\.name === fmtName && t\.description === fmtDesc\);/.test(src));
  t('3.11 honest validation wired into import + saved-import + save-new + update-in-place', (src.match(/formatterTemplateDiagnostics\(/g) || []).length >= 5, String((src.match(/formatterTemplateDiagnostics\(/g) || []).length));
  t('3.12 validation never claims invalid when the engine fails (validated gate first)', src.includes('if (!verdict.validated) return; // validation unavailable — no claim'));
  t('3.13 the Task-225 injector is GONE from configSync', !fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/configSync.cjs', 'utf8').includes('migrateFormatterServerTag'));
  const serverSrc = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/index.js', 'utf8');
  t('3.14 server LIB_KEYS twin carries the marker (snapshots never nest it)', serverSrc.includes("const LIB_KEYS = ['formatter_templates', 'local_versions', 'activated_version_id', 'formatter_active_id'];"));
  // Task 387: the pin now excludes the VERSION history comment line (the
  // Task-386 record itself documents the injected fragment byte-for-byte —
  // documentation, not an injection site).
  const idxNoComment = serverSrc.replace(/^const VERSION = .*$/m, '');
  t('3.15 no remaining {stream.server} INJECTION anywhere in the server tree', !idxNoComment.includes('{stream.server::exists'));
} catch (e) {
  t('§3 suite ran to completion', false, String(e?.stack || e).slice(0, 400));
}

console.log(`\nTASK386 RESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
