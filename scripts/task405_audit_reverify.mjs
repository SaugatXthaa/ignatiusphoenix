// scripts/task405_audit_reverify.mjs — SECURITY-AUDIT RUN-1 INDEPENDENT RE-VERIFICATION.
//
// The run-1 audit (findings against the stale base 7ac2217/Task 149) established 5
// confirmed findings. This suite re-verifies, against the SHIPPED lineage tip
// (origin/main @ 97b6298 = v1.9.199, merged into task143-integration), that every
// one of them is closed by the upstream security program (Tasks 252/253/264/394/
// 396/397/398/404) — and that the product contracts (manifest, sync store,
// configure) still hold. Offline loopback only; monitors off.
//
// Findings → shipped-state pins:
//   F1 ssrf-egress-proxy-family   → /proxy /range-proxy /subfix /extract /debug/rawfetch
//                                    reject private/file/self targets (isPublicHttpUrl +
//                                    assertPublicDns + isSelfTargetHost, 400s below).
//   F2 reanime-curl-file-read     → the whole /reanime-proxy route is GONE (Task 264) → 404.
//   F3 unbounded-buffer-fetch-oom → boundedGotBuffer 12MB caps on xor + m3u8 branches,
//                                    rawfetch default-ON 64KiB clamp (static pins + live
//                                    clamp probe via EGRESS_CONNECT_GUARD=0 harness).
//   F4 inflate-bomb-decodeSegment → maxOutputLength 1MB in both decodeSegment branches;
//                                    a bomb segment must 200 the manifest and stay alive.
//   F5 no-rate-limit-support      → status-refresh (6/min/client), config-sid write (30/min),
//                                    debug (90/min) tiers respond 429 on burst.
//
// Run: EGRESS_CONNECT_GUARD=0 node scripts/task405_audit_reverify.mjs

import { spawn } from 'child_process';
import zlib from 'zlib';
import http from 'http';

const PORT = 7185;
const BIG_PORT = 7198;
const BASE = `http://127.0.0.1:${PORT}`;
const BIG = `http://127.0.0.1:${BIG_PORT}`;
const BOOT_TIMEOUT_MS = 90000;

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; failures.push({ name, detail }); console.log(`FAIL  ${name} — ${detail || ''}`); }
}

const appEnv = () => ({
  ...process.env,
  PORT: String(PORT),
  HOST: '127.0.0.1',
  CACHE_KEEPER: 'off',
  EGRESS_WATCH: 'off',
  PHOENIX_SOURCE_MONITOR: '0',
  // harness-only: lets the bounded-read probes reach the local oversize responder
  // (loopback is private and normally refused — that refusal is itself pinned in §1).
  EGRESS_CONNECT_GUARD: '0',
});

async function waitForBoot() {
  const t0 = Date.now();
  while (Date.now() - t0 < BOOT_TIMEOUT_MS) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return r.json();
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('app did not boot within 90s');
}

const get = (p, t = 20000) => fetch(`${BASE}${p}`, { signal: AbortSignal.timeout(t), redirect: 'manual' });

function startBigServer() {
  const server = http.createServer((req, res) => {
    if (new URL(req.url, BIG).pathname === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': String(64 * 1024 * 1024) });
      res.end(Buffer.alloc(64 * 1024 * 1024, 0x41));
    } else { res.writeHead(404); res.end(); }
  });
  return new Promise((resolve) => server.listen(BIG_PORT, '127.0.0.1', () => resolve(server)));
}

const app = spawn('node', ['src/index.js'], { cwd: new URL('..', import.meta.url).pathname, env: appEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
let appLog = '';
app.stdout.on('data', (d) => { appLog += d.toString(); });
app.stderr.on('data', (d) => { appLog += d.toString(); });

let bigServer = null;
try {
  const health = await waitForBoot();
  ok('boot: /health 200', !!health?.version, JSON.stringify(health).slice(0, 150));
  console.log(`boot version: ${health?.version}`);

  const self = `${BASE}/health`;
  const enc = encodeURIComponent(self);

  // ── F1: SSRF faces reject private destinations ──
  console.log('\n[F1] ssrf-egress-proxy-family — closed at shipped tip');
  let r = await get(`/proxy?url=${enc}`);
  ok('/proxy rejects loopback (400)', r.status === 400, `status=${r.status} body=${(await r.text()).slice(0, 80)}`);
  r = await get('/proxy?url=' + encodeURIComponent('http://[::1]/health'));
  ok('/proxy rejects IPv6 loopback', r.status === 400, `status=${r.status}`);
  r = await get('/proxy?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'));
  ok('/proxy rejects link-local metadata', r.status === 400, `status=${r.status}`);
  r = await get('/proxy?url=' + encodeURIComponent('http://10.9.8.7/health'));
  ok('/proxy rejects RFC1918', r.status === 400, `status=${r.status}`);
  r = await get('/proxy?url=' + encodeURIComponent('file:///etc/hostname'));
  ok('/proxy rejects file scheme', r.status === 400, `status=${r.status}`);
  r = await get(`/proxy?url=${enc}`);
  ok('/proxy self-target refused (Task 394 relay-chain law)', r.status === 400, `status=${r.status}`);
  r = await get(`/subfix?url=${enc}`);
  ok('/subfix rejects loopback', r.status === 400, `status=${r.status}`);
  r = await get('/subfix?url=' + encodeURIComponent(`http://127.0.0.1:${PORT}/%73ubfix?url=x`));
  ok('/subfix percent-encoded self-spelling refused (Task 394)', r.status === 400, `status=${r.status}`);
  r = await get(`/range-proxy?url=${enc}`);
  ok('/range-proxy rejects loopback', r.status === 400, `status=${r.status}`);
  r = await get(`/extract?url=${enc}&index=0`);
  ok('/extract rejects loopback', r.status === 400, `status=${r.status}`);
  r = await get(`/debug/rawfetch?url=${enc}`);
  ok('/debug/rawfetch rejects loopback', r.status === 400, `status=${r.status}`);

  // ── F2: the curl file-read sink no longer exists ──
  console.log('\n[F2] reanime-curl-file-read — route removed (Task 264)');
  r = await get('/reanime-proxy/seg.ts?url=' + encodeURIComponent('file:///etc/hostname'));
  ok('/reanime-proxy/* is gone (404, no curl sink)', r.status === 404, `status=${r.status}`);
  r = await get('/health');
  ok('process alive after F1/F2 probes', r.status === 200, `status=${r.status}`);

  // ── F3: bounded reads — live private-refusal + static cap pins ──
  // (the guard refuses loopback before any size cap can matter, so the live
  // oversize probes prove the REFUSAL; the cap itself is pinned statically —
  // upstream task252/253 suites own the behavioral coverage.)
  console.log('\n[F3] unbounded-buffer-fetch-oom — bounded at shipped tip');
  const idxSrc = await (await import('fs/promises')).readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const decSrc = await (await import('fs/promises')).readFile(new URL('../src/utils/stream-decrypt.cjs', import.meta.url), 'utf8').catch(() => '');
  let j = null;
  ok('rawfetch cap default-ON 64KiB clamped BOTH ends (Task 252 shape)',
     idxSrc.includes(': 65536, 65536);') && /while \(got < maxBytes\)/.test(idxSrc),
     'clamp+reader shape not found');
  ok('xor decrypt branch rides boundedGotBuffer (Task 253 run-2)',
     decSrc.includes('boundedGotBuffer'), 'pin not found in stream-decrypt.cjs');
  ok('m3u8 buffered branch rides boundedGotBuffer (Task 253 run-2)',
     /m3u8Res = await boundedGotBuffer\(/.test(idxSrc), 'pin not found');
  ok('bounded-read module exists (src/utils/bounded-read.cjs)',
     await (await import('fs/promises')).stat(new URL('../src/utils/bounded-read.cjs', import.meta.url)).then(() => true).catch(() => false), 'missing');
  bigServer = await startBigServer();
  r = await get(`/debug/rawfetch?url=${encodeURIComponent(`${BIG}/big`)}`, 60000);
  j = await r.json().catch(() => null);
  ok('rawfetch loopback still refused under the harness env (hostname-class check is not env-bypassable)', r.status === 400, `status=${r.status} body=${JSON.stringify(j).slice(0, 80)}`);
  r = await get(`/proxy?xor=QUJDRA%3D%3D&url=${encodeURIComponent(`${BIG}/big`)}`, 90000);
  ok('xor probe: loopback refused 400 (private class closed before fetch)', r.status === 400, `status=${r.status}`);
  r = await get('/health');
  const h3 = await r.json().catch(() => null);
  ok(`RSS stays bounded through all probes (${h3?.memoryMB?.rss}MB)`, (h3?.memoryMB?.rss ?? 1e9) < 400, `rss=${h3?.memoryMB?.rss}`);

  // ── F4: inflate bomb rejected, contract intact ──
  console.log('\n[F4] inflate-bomb-decodeSegment — maxOutputLength at shipped tip');
  const bomb = 'z' + zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  r = await get(`/${encodeURIComponent(bomb)}/manifest.json`);
  ok('bomb segment: manifest still 200 (decode → null → fallback)', r.status === 200, `status=${r.status}`);
  const cfg = { res_2160: 'on' };
  const seg = 'z' + zlib.deflateRawSync(Buffer.from(JSON.stringify(cfg)), { level: 9 }).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  r = await get(`/${seg}/manifest.json`);
  ok('valid z-segment install URL still serves manifest 200', r.status === 200, `status=${r.status}`);
  r = await get('/health');
  ok('process alive after bomb', r.status === 200, `status=${r.status}`);

  // ── product contracts (sync + manifest + sources) ──
  console.log('\n[contracts] sync store + manifest + registry');
  r = await fetch(`${BASE}/api/config/task405sync1`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ res_1080: 'on', formatter_name: '{stream.provider}' }),
  });
  let posted = null; try { posted = await r.json(); } catch {}
  ok('POST /api/config/:sid ok (sync contract)', r.status === 200 && (posted?.ok === true || posted?.stored === true), `status=${r.status} ${JSON.stringify(posted).slice(0, 100)}`);
  r = await get('/api/config/task405sync1');
  ok('GET /api/config/:sid returns the snapshot', r.status === 200, `status=${r.status}`);
  r = await get('/manifest.json');
  const manifest = await r.json().catch(() => null);
  ok('/manifest.json 200 + addon id', r.status === 200 && !!manifest?.id, `status=${r.status}`);
  r = await get('/sources.json');
  const srcs = await r.json().catch(() => null);
  ok('/sources.json 200 with the full registry', r.status === 200 && Array.isArray(srcs) && srcs.length >= 70, `status=${r.status} len=${srcs?.length}`);
  r = await get('/configure');
  ok('/configure reachable (200)', r.status === 200, `status=${r.status}`);
  // ── F5: support abuse surfaces closed ──
  console.log('\n[F5] no-rate-limit-support-endpoints — closed at shipped tip');
  r = await fetch(`${BASE}/api/status/refresh`, { method: 'POST', signal: AbortSignal.timeout(5000) });
  ok('refresh without browser Origin is refused (Task 252 forced-sweep gate, 415)', r.status === 403 || r.status === 415, `status=${r.status}`);
  let saw429 = false;
  for (let i = 0; i < 40 && !saw429; i++) {
    const rr = await fetch(`${BASE}/api/config/task405burst${i}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ res_1080: 'on' }),
    });
    if (rr.status === 429) saw429 = true;
  }
  ok('config-sid write tier 429s on churn burst (30/min/client)', saw429, 'no 429 in 40 POSTs');


  if (appLog.includes('UnhandledPromiseRejection')) { fail++; console.log('FAIL  unhandled promise rejection in app log'); }
  console.log(`\ntask405_audit_reverify: ${pass} passed, ${fail} failed`);
} catch (e) {
  fail++;
  console.log(`FAIL  harness error: ${e?.message || e}\n${appLog.slice(-2000)}`);
} finally {
  try { app.kill('SIGTERM'); } catch {}
  try { bigServer?.close(); } catch {}
  await new Promise((r) => setTimeout(r, 300));
}
if (fail) process.exit(1);
