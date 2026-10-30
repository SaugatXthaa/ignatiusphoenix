#!/usr/bin/env node
// Task 384 — LOCAL sync-transport suite: the sync fix (user: "Fix the sync
// properly like before") proved on the REAL booted server that
//   §1  a >4MB GZIP body now PARSES (the exact class that 413'd on prod)
//   §2  a >4MB RAW body parses too (old clients fixed by the limit raise)
//   §3  a gzip body inflating beyond 32mb → 413 JSON with the Task-384
//       actionable message (bounded bombs)
//   §4  a raw >32mb body → same honest 413
//   §5  the segment-store RAM twin accepts a >4MB snapshot (old twin cap
//       rejected it — the durable/twin desync class)
//   §6  the vm-loaded REAL client helpers: buildJsonRequest gzip roundtrip
//       byte-exactness + the 1MB gzip threshold + base64/gzip stash codecs
//   §7  static pins: parser 32mb, twin 32MB, gz1 stash law, 413-deterministic
//       branches, honest middleware message
// Run: node scripts/task384_sync_transport_local.mjs  (boots its own server)
import { spawn } from 'child_process';
import zlib from 'node:zlib';
import vm from 'node:vm';
import fs from 'node:fs';

const PORT = 7159;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};
const kb = (n) => (n / 1024).toFixed(1) + 'KB';

const EMOJI = '🎬🔥📌🚀💎⭐🎥🍿📺🌐💾🗂️🔁⚡🌟📂🧲🔓🎧 ';
const dense = (n) => (EMOJI + '{stream.title} 4K•HDR {addon.name} {stream.quality} {stream.size} ').repeat(Math.ceil(n / 90)).slice(0, n);
const gz = (s) => zlib.gzipSync(Buffer.from(s, 'utf8'));

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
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
  t('server boots (no DB — parser/transport scope)', await waitUp(), bootLog.slice(-300));

  // ── §1 the exact prod-failing class: ~4.9MB dense pair (UTF-8 bytes) over gzip ──
  {
    const name = dense(1_500_000), desc = dense(1_800_000);
    const body = JSON.stringify({ name, description: desc });
    const bodyBytes = Buffer.byteLength(body);
    const wire = gz(body);
    t(`§1 payload measures the Task-384 shape (raw ${kb(bodyBytes)}, wire ${kb(wire.length)})`, bodyBytes > 4 * 1024 * 1024 && wire.length < 150 * 1024, `rawBytes=${bodyBytes}`);
    const res = await fetch(`${BASE}/api/formatter-normalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Origin: BASE }, body: wire,
    });
    const j = await res.json().catch(() => ({}));
    t('§1 >4MB gzip body PARSES and echoes byte-exact', res.status === 200 && j?.name === name && j?.description === desc, `status=${res.status} len=${j?.name?.length}/${name.length}`);
  }

  // ── §2 old-client path: >4MB RAW body parses too ─────────────────────────
  {
    const name = dense(3_200_000);
    const rawBody = JSON.stringify({ name, description: '{stream.quality}' });
    t('§2 raw body measures >4mb bytes', Buffer.byteLength(rawBody) > 4 * 1024 * 1024, `bytes=${Buffer.byteLength(rawBody)}`);
    const res = await fetch(`${BASE}/api/formatter-normalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: rawBody,
    });
    const j = await res.json().catch(() => ({}));
    t('§2 >4MB raw body parses (limit raise alone fixes old clients)', res.status === 200 && j?.name === name, `status=${res.status} len=${j?.name?.length}/${name.length}`);
  }

  // ── §3 gzip bomb bounded: 6KB wire inflating past 32mb → honest 413 ─────
  {
    const huge = 'x'.repeat(33 * 1024 * 1024);
    const wire = gz(JSON.stringify({ name: huge, description: '' }));
    const res = await fetch(`${BASE}/api/formatter-normalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Origin: BASE }, body: wire,
    });
    const j = await res.json().catch(() => ({}));
    t('§3 inflated>32mb → 413', res.status === 413, `status=${res.status}`);
    t('§3 message names the limit + the fix (Task 384 middleware)', typeof j?.error === 'string' && j.error.includes('32MB') && j.error.includes('shorten templates'), j?.error);
  }

  // ── §4 raw >32mb → same honest 413 ────────────────────────────────────────
  {
    const res = await fetch(`${BASE}/api/formatter-normalize`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ name: dense(33 * 1024 * 1024), description: '' }),
    });
    const j = await res.json().catch(() => ({}));
    t('§4 raw>32mb → 413 + honest message', res.status === 413 && typeof j?.error === 'string' && j.error.includes('32MB'), `status=${res.status} err=${j?.error}`);
  }

  // ── §5 segment twin accepts a >4MB snapshot (old cap rejected it) ────────
  {
    const SID = 't384tw' + Date.now().toString(36);
    const MARKER = 'T384MARKER' + Date.now().toString(36);
    const big = { blob: dense(4_500_000) + MARKER, sync_id: SID };
    const res = await fetch(`${BASE}/api/config/${SID}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify(big),
    });
    t('§5 >4MB segment entry ACCEPTED (old twin: rejected → twin desync)', res.ok, `status=${res.status} ${await res.text().then((x) => x.slice(0, 120))}`);
    const rawBack = await fetch(`${BASE}/api/config/${SID}`).then((r) => r.text());
    t('§5 twin readback carries the marker byte-exact', rawBack.includes(MARKER), `len=${rawBack.length} head=${rawBack.slice(0, 120)}`);
  }
} catch (e) {
  t('suite ran to completion', false, e?.stack || e);
}

// ── §6 the vm-loaded REAL client helpers ─────────────────────────────────────
{
  const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
  const hStart = src.indexOf('function bytesToBase64(buf) {');
  const hEnd = src.indexOf('// Task 384: stash entries over ~1MB store gzip+base64');
  let d = 0, bjrEnd = -1;
  const bjrStart = src.indexOf('async function buildJsonRequest(jsonString) {');
  for (let i = bjrStart; i < src.length; i++) {
    if (src[i] === '{') d++;
    else if (src[i] === '}') { d--; if (d === 0) { bjrEnd = i + 1; break; } }
  }
  const code = `(async function(){ ${src.slice(hStart, hEnd)}\n${src.slice(bjrStart, bjrEnd)}\n
    const out = {};
    const big = ${JSON.stringify(dense(500_000))};
    const plain = JSON.stringify({ name: big, description: big });
    const req = await buildJsonRequest(plain);
    out.gzipped = req.headers['Content-Encoding'] === 'gzip' && req.body && req.body.byteLength > 0 && req.body.byteLength < 200 * 1024;
    out.roundtrip = new TextDecoder().decode(await (new Response(new Blob([req.body]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())) === plain;
    const small = await buildJsonRequest(JSON.stringify({ a: 'x'.repeat(10) }));
    out.smallRaw = typeof small.body === 'string' && !small.headers['Content-Encoding'];
    out.bytes = req.bytes === ${Buffer.byteLength(JSON.stringify({ name: dense(500_000), description: dense(500_000) }))};
    out.stashCodecs = (() => { const s = 'gz-test-🎬-payload'; return new TextDecoder().decode(base64ToBytes(bytesToBase64(new TextEncoder().encode(s)))) === s; })();
    return out; })()`;
  const sandbox = { Blob, Response, TextDecoder, TextEncoder, CompressionStream, DecompressionStream, btoa, atob, console };
  vm.createContext(sandbox);
  let out = null;
  try { out = await vm.runInContext(code, sandbox); }
  catch (e) { t('§6 REAL client helpers vm-execute', false, (e && (e.stack || e.message)) || String(e)); }
  if (out) {
    t('§6 REAL buildJsonRequest gzips a >1MB body (wire « raw)', out.gzipped === true, JSON.stringify(out).slice(0, 200));
    t('§6 REAL gzip roundtrip is byte-exact', out.roundtrip === true);
    t('§6 small bodies stay RAW (fast path unchanged)', out.smallRaw === true);
    t('§6 bytes reports true UTF-8 size', out.bytes === true);
    t('§6 base64 stash codecs roundtrip', out.stashCodecs === true);
  }
}

// ── §7 static pins ───────────────────────────────────────────────────────────
{
  const idx = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/index.js', 'utf8');
  const sync = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/configSync.cjs', 'utf8');
  const cfg = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
  t('§7 parser at 32mb', idx.includes('express.json({ limit: "32mb" })'));
  t('§7 middleware message names the limit', idx.includes("'MB request limit'"));
  t('§7 twin at 32MB (matches the parser)', sync.includes('const MAX_CONFIG_BYTES = 32 * 1024 * 1024;'));
  t('§7 durable compressed gate UNCHANGED (512KB)', fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/userStore.cjs', 'utf8').includes('const MAX_DURABLE_CONFIG_BYTES = 512 * 1024;'));
  t('§7 client ceiling matches the parser', cfg.includes('const MAX_REQUEST_CONFIG_BYTES = 32 * 1024 * 1024;'));
  t('§7 gz1 stash law present', cfg.includes('"gz1:"') && cfg.includes('startsWith("gz1:")'));
  t('§7 413-deterministic branch drops the stash', /res\.status === 413\) \{\s*\n\s*\/\/ Task 384: a size refusal is DETERMINISTIC/.test(cfg));
  // Task 386: formatterTemplateDiagnostics' /api/formatter-normalize fallback
  // rides the SAME gzip transport (a multi-MB dense pair would otherwise hang
  // mobile validation, the exact Task-384 class).
  // Task 387: the EXPORT no longer rides the network at all (the old
  // normalize-before-download await broke the iOS gesture — the 5-6-presses
  // bug), so the count returned to 9 sites.
  t('§7 every durable writer rides buildJsonRequest (9 call sites — Task 387 removed the export network path)', (cfg.match(/await buildJsonRequest\(/g) || []).length === 9, `got ${(cfg.match(/await buildJsonRequest\(/g) || []).length}`);
  t('§7 honest stash reporting (both call sites)', (cfg.match(/const stashed = await stashPendingAccountSave\(/g) || []).length === 2);
  t('§7 gzip callers: save/update/flush/storePOST/library×2/preview×2/normalize', (cfg.match(/buildJsonRequest\(/g) || []).length >= 9);
}

server.kill('SIGKILL');
console.log(`\n=== task384_sync_transport_local: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
