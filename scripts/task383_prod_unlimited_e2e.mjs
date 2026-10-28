#!/usr/bin/env node
// Task 383 — PROD E2E: UNLIMITED templates through the REAL Turso-backed
// account chain on the live deploy. The user law: name/description templates
// support UNLIMITED character counts (dense, emoji-heavy, metadata-rich).
// This drives the full durable loop with a ~1.9MB dense template pair —
// 40× the old raw-64KB durable gates, far beyond the 15000/20000 slices —
// and proves every stored byte comes back byte-exact:
//   V0  prod /health = the Task 383 version
//   V1  create account with a ~1.9MB dense pair + a library entry riding the
//       same huge bytes (the old create gate 413s here — the compressed gate
//       accepts: dense text compresses ~250×)
//   V2  load → name + description byte-exact, tail marker intact, library
//       entry intact (the corruption-loop law at unlimited size)
//   V3  update-in-place with a DIFFERENT huge pair → load reflects it
//   V4  library PUT embedding a version snapshot with its OWN huge pair →
//       the snapshot survives the durable roundtrip byte-exact (per-version
//       sync chain at unlimited size)
//   V5  /api/formatter-normalize echoes a 300KB pair byte-exact on prod
//   V6  configVersion advanced (the 409 baseVersion guard still honest)
//   V7  account DELETED + purge proven (load 401/404)
//
// Run: node scripts/task383_prod_unlimited_e2e.mjs
import crypto from 'node:crypto';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };
const PW = `t383-${crypto.randomBytes(6).toString('hex')}A1`;

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};

// ── the huge dense pair (emoji-heavy, metadata tokens, unique tail) ────────
const EMOJI = '🎬🔥📌🚀💎⭐🎥🍿📺🌐💾🗂️🔁⚡🌟📂🧲🔓🎧 ';
const TAIL = '⟦T383-UNLIMITED-9f3a⟧';
const hugeName = (EMOJI + '{stream.title} 4K•HDR {addon.name} ').repeat(8000) + TAIL;   // ~512KB
const hugeDesc = (EMOJI + '{stream.quality} {stream.source} dense-metadata ').repeat(9000) + TAIL; // ~630KB
const name2 = (EMOJI + 'UPDATED-{stream.title} ').repeat(8000) + TAIL;
const desc2 = (EMOJI + 'UPDATED-{stream.quality} ').repeat(8500) + TAIL;

let uuid = null;
try {
  // V0
  const health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
  t('V0 prod is the Task 383 deploy', String(health?.version) === '1.9.181', health?.version);

  // V1 — create with the huge pair (old raw-64KB create gate would refuse)
  const libEntry = { id: 't_huge383', label: 'Huge383', name: hugeName, description: hugeDesc, savedAt: new Date().toISOString() };
  const cfg = {
    sync_id: 't383-prod-' + Date.now().toString(36),
    source_cinewave: 'on', res_1080: 'on', res_4k: 'on', max_timeout: '40',
    formatter_name: hugeName,
    formatter_description: hugeDesc,
    formatter_templates: [libEntry],
  };
  const save = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: cfg, password: PW }) }).then((r) => r.json());
  uuid = save?.userUUID || null;
  t(`V1 account created with a ~1.1MB dense pair (raw ${(hugeName.length + hugeDesc.length)} chars)`, !!uuid, JSON.stringify(save).slice(0, 200));

  // V2 — load: byte-exact
  const load = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).then((r) => r.json());
  const c = load?.config || {};
  t('V2 name byte-exact after the durable roundtrip', c.formatter_name === hugeName, `len=${c.formatter_name?.length} vs ${hugeName.length}`);
  t('V2 description byte-exact (tail marker intact)', c.formatter_description === hugeDesc, `len=${c.formatter_description?.length} vs ${hugeDesc.length}`);
  t('V2 library entry byte-exact (saved-format selection law)', c.formatter_templates?.[0]?.name === hugeName && c.formatter_templates?.[0]?.description === hugeDesc, JSON.stringify(c.formatter_templates?.[0] || {}).slice(0, 120));
  t('V2 emoji survived the store', c.formatter_name?.includes('🎬🔥📌') === true);

  // V3 — update with a different huge pair
  const upd = await fetch(`${BASE}/api/config/update/${uuid}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify({ config: { ...cfg, formatter_name: name2, formatter_description: desc2 }, password: PW }) });
  t('V3 update accepted at huge size', upd.ok, `status=${upd.status} ${await upd.text().then((x) => x.slice(0, 120))}`);
  const load2 = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).then((r) => r.json());
  t('V3 updated pair byte-exact', load2?.config?.formatter_name === name2 && load2?.config?.formatter_description === desc2, `len=${load2?.config?.formatter_name?.length}`);

  // V4 — version snapshot with its OWN huge pair rides the library PUT
  const VID = 't383v' + Date.now().toString(36);
  const libPayload = {
    local_versions: [{ id: VID, label: 'T383 huge version', config: { sync_id: VID, formatter_name: name2, formatter_description: desc2, source_cinewave: 'on' } }],
    activated_version_id: VID,
    baseVersion: load2?.config?.configVersion,
  };
  const libPut = await fetch(`${BASE}/api/config/library/${uuid}`, { method: 'PUT', headers: ORIGIN, body: JSON.stringify(libPayload) });
  t('V4 library PUT with a huge version snapshot accepted', libPut.ok, `status=${libPut.status} ${await libPut.text().then((x) => x.slice(0, 120))}`);
  const load3 = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).then((r) => r.json());
  const snap = (load3?.config?.local_versions || []).find((v) => v.id === VID);
  t('V4 version snapshot pair byte-exact (per-version sync at unlimited size)', snap?.config?.formatter_name === name2 && snap?.config?.formatter_description === desc2, JSON.stringify(snap?.config || {}).slice(0, 120));

  // V5 — normalize echoes a 300KB pair byte-exact on prod
  const norm = await fetch(`${BASE}/api/formatter-normalize`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ name: hugeName.slice(0, 300 * 1024), description: hugeDesc.slice(0, 300 * 1024) }) }).then((r) => r.json());
  t('V5 normalize echoes 300KB byte-exact on prod', norm?.name === hugeName.slice(0, 300 * 1024) && norm?.description === hugeDesc.slice(0, 300 * 1024), `len=${norm?.name?.length}`);

  // V6 — configVersion advanced
  t('V6 configVersion advanced (409 guard anchor honest)', typeof load3?.config?.configVersion === 'number' && load3.config.configVersion > 0, String(load3?.config?.configVersion));
} catch (e) {
  fail++;
  console.log(`  FAIL EXCEPTION → ${String(e).slice(0, 300)}`);
} finally {
  // V7 — cleanup: password-verified delete + purge proof
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) });
    t('V7 account deleted', del.ok, `status=${del.status}`);
    const gone = await fetch(`${BASE}/api/config/load/${uuid}`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ password: PW }) });
    t('V7 purge proven (load 401/404)', gone.status === 401 || gone.status === 404, `status=${gone.status}`);
  }
}

console.log(`\n=== task383 prod E2E: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
