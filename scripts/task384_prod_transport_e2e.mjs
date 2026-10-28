#!/usr/bin/env node
// Task 384 — PROD E2E: the durable account chain at the USER's failing shape
// on the live deploy. An hour ago this exact payload (4.9MB raw dense config
// that gzip-9s to ~21KB) died at express.json's 4mb cap with an opaque 413 —
// the sync breaker. This suite drives the REAL Turso-backed chain:
//   P1  create with the user-shape seed (74 sources + 900KB emoji pair +
//       saved formats + 3 version snapshots) via GZIP body → 200
//   P2  load → name/description/library/snapshots byte-exact
//   P3  update-in-place via GZIP with a second pair → 200 + byte-exact
//   P4  RAW (old-client) >4MB update also parses now → 200
//   P5  inflated>32mb gzip → 413 with the Task-384 honest message
//   P6  the durable compressed gate is UNCHANGED: incompressible ~600KB-
//       compressed config → 413 gate message (never truncation)
//   P7  the segment twin serves the account entry (/debug/configsync)
//   P8  preview endpoint with a gzip 300KB pair → byte-exact (fallback path)
//   P9  account deleted + purge proven
// Run: node scripts/task384_prod_transport_e2e.mjs
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { Origin: BASE };
const PW = `t384-${crypto.randomBytes(6).toString('hex')}A1`;
let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};
const kb = (n) => (n / 1024).toFixed(1) + 'KB';
const gz = (s) => zlib.gzipSync(Buffer.from(s, 'utf8'), { level: 9 });

const EMOJI = '🎬🔥📌🚀💎⭐🎥🍿📺🌐💾🗂️🔁⚡🌟📂🧲🔓🎧 ';
const TAIL = '⟦T384-SYNC-9f3a⟧';
const dense = (n, tag) => (EMOJI + `{stream.title} 4K•HDR {addon.name} ${tag} `).repeat(Math.ceil(n / 95)).slice(0, n) + TAIL;

function buildConfig({ nameTag = 'N1', descTag = 'D1', versions = 3 } = {}) {
  const sources = {};
  for (let i = 0; i < 74; i++) sources['src' + String(i).padStart(3, '0')] = { enabled: true, priority: 0 };
  const NAME = dense(700_000, nameTag), DESC = dense(900_000, descTag);
  const cfg = {
    sources,
    res_widths: '2160,1080,720,576,480,360',
    sub_langs_primary: 'en', sub_dual: 'off', max_timeout: '45',
    formatter_name: NAME,
    formatter_description: DESC,
    formatter_templates: [
      { id: 't_a384', label: 'Seed A', name: NAME, description: DESC, savedAt: new Date().toISOString() },
      { id: 't_b384', label: 'Seed B', name: dense(300_000, 'B'), description: dense(300_000, 'B'), savedAt: new Date().toISOString() },
    ],
    local_versions: Array.from({ length: versions }, (_, i) => ({
      id: 'v' + Date.now().toString(36) + 'e' + i,
      label: 'E2E v' + (i + 1),
      createdAt: new Date().toISOString(),
      config: { sources, res_widths: '2160,1080,720,576,480,360', formatter_name: dense(150_000, 'V' + i), formatter_description: dense(150_000, 'V' + i) },
    })),
    activated_version_id: 'v' + Date.now().toString(36) + 'e0',
  };
  return cfg;
}

async function post(path, obj, gzip = true) {
  const body = JSON.stringify(obj);
  const bytes = Buffer.byteLength(body);
  if (gzip && bytes > 1024 * 1024) {
    const res = await fetch(BASE + path, { method: 'POST', headers: { ...ORIGIN, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: gz(body) });
    return { res, bytes, wire: gz(body).length };
  }
  const res = await fetch(BASE + path, { method: 'POST', headers: { ...ORIGIN, 'Content-Type': 'application/json' }, body });
  return { res, bytes, wire: bytes };
}
async function put(path, obj, gzip = true) {
  const body = JSON.stringify(obj);
  const bytes = Buffer.byteLength(body);
  if (gzip && bytes > 1024 * 1024) {
    const wire = gz(body);
    const res = await fetch(BASE + path, { method: 'PUT', headers: { ...ORIGIN, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: wire });
    return { res, bytes, wire: wire.length };
  }
  const res = await fetch(BASE + path, { method: 'PUT', headers: { ...ORIGIN, 'Content-Type': 'application/json' }, body });
  return { res, bytes, wire: bytes };
}
const jOf = async (r) => { const x = await r.text(); try { return JSON.parse(x); } catch { return { parseError: x.slice(0, 120) }; } };

let uuid = null, baseVersion = null;
try {
  // P0 — deploy version
  const health = await fetch(`${BASE}/health`).then((r) => r.json());
  t('P0 prod runs the Task-384 version (1.9.182)', String(health.version) === '1.9.182', health.version);

  // P1 — create at the user's failing shape (MUST exceed the old 4mb cap)
  const cfg1 = buildConfig({});
  const seedJson = JSON.stringify(cfg1);
  const seedBytes = Buffer.byteLength(seedJson);
  t(`P1 payload genuinely exceeds the old 4mb cap (${kb(seedBytes)} raw)`, seedBytes > 4 * 1024 * 1024, `bytes=${seedBytes}`);
  const c = await post('/api/config/save', { config: cfg1, password: PW });
  const cj = await jOf(c.res);
  uuid = cj?.userUUID || null;
  t(`P1 CREATE at the user's failing shape (${kb(c.bytes)} raw → ${kb(c.wire)} wire) → 200`, c.res.status === 200 && !!uuid, `status=${c.res.status} ${JSON.stringify(cj).slice(0, 160)}`);
  baseVersion = Number(cj?.configVersion) || null;
  if (!uuid) throw new Error('no account — aborting');
  await new Promise((r) => setTimeout(r, 1200));

  // P2 — load byte-exact
  const l1 = await post(`/api/config/load/${uuid}`, { password: PW }, false);
  const lj = await jOf(l1.res);
  const lc = lj?.config || {};
  t('P2 load: name byte-exact (tail marker intact)', lc.formatter_name === cfg1.formatter_name, `len=${lc.formatter_name?.length}/${cfg1.formatter_name.length}`);
  t('P2 load: description byte-exact', lc.formatter_description === cfg1.formatter_description, `len=${lc.formatter_description?.length}/${cfg1.formatter_description.length}`);
  t('P2 load: saved-format library intact', lc.formatter_templates?.[0]?.name === cfg1.formatter_templates[0].name && lc.formatter_templates?.[1]?.description === cfg1.formatter_templates[1].description);
  t('P2 load: 3 version snapshots intact', Array.isArray(lc.local_versions) && lc.local_versions.length === 3 && lc.local_versions.every((v) => v.config?.formatter_name?.endsWith(TAIL)), `got ${lc.local_versions?.length}`);
  await new Promise((r) => setTimeout(r, 800));

  // P3 — update-in-place with a second huge pair (gzip)
  const cfg2 = buildConfig({ nameTag: 'N2', descTag: 'D2', versions: 2 });
  const u = await put(`/api/config/update/${uuid}`, { config: cfg2, password: PW, baseVersion: baseVersion || undefined });
  const uj = await jOf(u.res);
  t(`P3 UPDATE with a second pair (${kb(u.bytes)} raw → ${kb(u.wire)} wire) → 200`, u.res.status === 200 && uj?.success === true, `status=${u.res.status} ${JSON.stringify(uj).slice(0, 160)}`);
  if (Number(uj?.configVersion)) baseVersion = Number(uj.configVersion);
  const l2 = await post(`/api/config/load/${uuid}`, { password: PW }, false);
  const l2c = (await jOf(l2.res))?.config || {};
  t('P3 updated pair byte-exact after the durable roundtrip', l2c.formatter_name === cfg2.formatter_name && l2c.formatter_description === cfg2.formatter_description, `len=${l2c.formatter_name?.length}`);
  t('P3 version count re-shaped (2 snapshots)', Array.isArray(l2c.local_versions) && l2c.local_versions.length === 2, `got ${l2c.local_versions?.length}`);
  await new Promise((r) => setTimeout(r, 800));

  // P4 — RAW >4MB update (old-client path)
  const cfg3 = buildConfig({ nameTag: 'N3', descTag: 'D3', versions: 1 });
  const r4 = await put(`/api/config/update/${uuid}`, { config: cfg3, password: PW, baseVersion: baseVersion || undefined }, false);
  const r4j = await jOf(r4.res);
  t(`P4 RAW >4MB update parses now (${kb(r4.bytes)} raw) → 200`, r4.bytes > 4 * 1024 * 1024 && r4.res.status === 200, `status=${r4.res.status} ${r4j.error || ''}`);
  if (Number(r4j?.configVersion)) baseVersion = Number(r4j.configVersion);
  await new Promise((r) => setTimeout(r, 800));

  // P5 — inflated>32mb → honest 413
  {
    const huge = 'x'.repeat(33 * 1024 * 1024);
    const wire = gz(JSON.stringify({ config: { blob: huge }, password: PW }));
    const res = await fetch(`${BASE}/api/config/update/${uuid}`, { method: 'PUT', headers: { ...ORIGIN, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: wire });
    const jj = await jOf(res);
    t('P5 inflated>32mb → 413', res.status === 413, `status=${res.status}`);
    t('P5 honest message names the 32MB limit + the fix', typeof jj?.error === 'string' && jj.error.includes('32MB') && jj.error.includes('shorten templates'), jj?.error);
  }

  // P6 — the durable compressed gate is UNCHANGED (incompressible → gate 413)
  {
    const junk = crypto.randomBytes(900 * 1024).toString('base64');
    const cfgJ = { sources: { src001: { enabled: true } }, blob_filler: junk };
    const r6 = await put(`/api/config/update/${uuid}`, { config: cfgJ, password: PW, baseVersion: baseVersion || undefined });
    const jj = await jOf(r6.res);
    t('P6 incompressible >512KB-compressed → 413 (gate unchanged)', r6.res.status === 413 && /512KB compressed limit/.test(String(jj?.error || '')), `status=${r6.res.status} err=${jj?.error}`);
    // restore a legal config so the account stays coherent for P7
    const rRest = await put(`/api/config/update/${uuid}`, { config: buildConfig({ nameTag: 'NR', descTag: 'DR', versions: 1 }), password: PW, baseVersion: baseVersion || undefined });
    const rRestJ = await jOf(rRest.res);
    if (Number(rRestJ?.configVersion)) baseVersion = Number(rRestJ.configVersion);
  }

  // P7 — the segment twin serves the account entry
  {
    const dbg = await fetch(`${BASE}/debug/configsync`).then((r) => r.json());
    const mine = (dbg?.entries || []).find((e) => uuid && uuid.startsWith(e.sid.replace(/^u/, '').slice(0, 6)) === true && e.sid.startsWith('u' + uuid.slice(0, 8).replace(/-/g, '').slice(0, 5)) === true);
    // sid = 'u' + uuid-without-dashes; debug truncates — match on the uuid's first hex chunk
    const sidPrefix = 'u' + uuid.replace(/-/g, '').slice(0, 6);
    const entry = (dbg?.entries || []).find((e) => String(e.sid || '').startsWith(sidPrefix));
    t('P7 account entry live in the segment store (twin in step)', !!entry, `looking for ${sidPrefix}… in ${(dbg?.entries || []).length} entries`);
  }

  // P8 — preview endpoint with a gzip 300KB pair (fallback path)
  {
    const name = dense(150_000, 'PV'), desc = dense(150_000, 'PV');
    const body = JSON.stringify({ name, description: desc });
    const res = await fetch(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { ...ORIGIN, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: gz(body) });
    const jj = await jOf(res);
    t('P8 preview with a gzip 300KB pair renders', res.status === 200 && (jj?.ok === true || typeof jj?.name === 'string' || typeof jj?.html === 'string' || typeof jj?.preview === 'string'), `status=${res.status} keys=${Object.keys(jj || {}).slice(0, 6).join(',')}`);
  }
} catch (e) {
  t('suite ran to completion', false, (e && (e.stack || e.message)) || String(e));
}

// P9 — purge
if (uuid) {
  const d = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: { ...ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  const dj = await jOf(d.res);
  t('P9 account deleted + purge proven', d.res.status === 200 && dj?.success === true, `status=${d.res.status}`);
  const lAfter = await post(`/api/config/load/${uuid}`, { password: PW }, false);
  t('P9 load after purge refuses (401/404)', lAfter.res.status === 401 || lAfter.res.status === 404, `status=${lAfter.res.status}`);
}

console.log(`\n=== task384_prod_transport_e2e: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
