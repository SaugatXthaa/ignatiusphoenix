// scripts/task266_bounded_read_e2e.cjs — SECURITY-002 bounded-read e2e suite.
// Boots the REAL app on loopback WITH PHOENIX_EGRESS_ALLOW=127.0.0.1 (the
// documented test-only allowlist) plus a local oversize responder, and proves
// the buffered-fetch paths can no longer OOM the instance:
//   • /proxy?xor=… buffers via a 64MB-capped read (old: unlimited)
//   • /proxy hls=1 buffered branch caps at 32MB and still rewrites m3u8 trees
//   • /debug/rawfetch reads are ALWAYS capped (default 64KB, explicit max)
//   • /subfix caps subtitle bodies at 2MB
//   • legitimate streaming (pipe path) is untouched — full 8MB segment flows
//   • RSS stays far below the Render 512MB tier through all of it
// Run: node scripts/task266_bounded_read_e2e.cjs

'use strict';

const { spawn } = require('child_process');
const http = require('http');

const APP_PORT = 7178;
const BIG_PORT = 7199;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const BIG = `http://127.0.0.1:${BIG_PORT}`;
const BOOT_TIMEOUT_MS = 60000;

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; failures.push({ name, detail }); console.log(`FAIL  ${name} — ${detail || ''}`); }
}

const BIG_BYTES = 80 * 1024 * 1024; // 80MB — far above every cap, far below disk

function startBigServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, BIG);
    if (url.pathname === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': String(BIG_BYTES) });
      let sent = 0;
      const chunk = Buffer.alloc(1024 * 1024, 0x41);
      const iv = setInterval(() => {
        if (sent >= BIG_BYTES) { clearInterval(iv); res.end(); return; }
        res.write(chunk); sent += chunk.length;
      }, 5);
      res.on('close', () => clearInterval(iv));
    } else if (url.pathname === '/seg.bin') {
      // legitimate 8MB "segment" — must stream through untouched
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': String(8 * 1024 * 1024) });
      res.end(Buffer.alloc(8 * 1024 * 1024, 0x47));
    } else if (url.pathname === '/playlist.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n/seg.bin\n');
    } else if (url.pathname === '/huge.srt') {
      res.writeHead(200, { 'Content-Type': 'application/x-subrip', 'Content-Length': String(BIG_BYTES) });
      res.end('1\n00:00:00,000 --> 00:00:01,000\nx\n');
    } else {
      res.writeHead(404); res.end();
    }
  });
  return new Promise((resolve) => server.listen(BIG_PORT, '127.0.0.1', () => resolve(server)));
}

async function waitForBoot() {
  const t0 = Date.now();
  while (Date.now() - t0 < BOOT_TIMEOUT_MS) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return r.json();
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('app did not boot within 60s');
}

async function rssMB() {
  const h = await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) })).json();
  return h?.memoryMB?.rss ?? -1;
}

(async () => {
  const bigServer = await startBigServer();
  console.log(`oversize responder on ${BIG} (${BIG_BYTES / 1048576}MB at /big)`);
  const app = spawn('node', ['src/index.js'], {
    cwd: require('path').join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      HOST: '127.0.0.1',
      CACHE_KEEPER: 'off',
      EGRESS_WATCH: 'off',
      PHOENIX_SOURCE_MONITOR: '0',
      // test-only allowlist (see src/utils/egressGuard.cjs): lets the harness
      // exercise the fetch paths against the local responder. Never set in prod.
      PHOENIX_EGRESS_ALLOW: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  app.stdout.on('data', (d) => { appLog += d.toString(); });
  app.stderr.on('data', (d) => { appLog += d.toString(); });

  try {
    await waitForBoot();
    ok('boot with allowlist: /health 200', true);

    // ── xor decrypt branch (stream-decrypt bounded 64MB) ──
    console.log('\n[1] /proxy?xor=… bounded buffer (was unlimited)');
    const t0 = Date.now();
    let r = await fetch(`${BASE}/proxy?xor=QUJDRA%3D%3D&url=${encodeURIComponent(`${BIG}/big`)}`, { signal: AbortSignal.timeout(90000) });
    const dt = Date.now() - t0;
    const bodySnippet = (await r.text()).slice(0, 120);
    ok('xor branch aborts with 5xx instead of buffering 80MB', r.status >= 500 && r.status <= 504, `status=${r.status} body=${bodySnippet}`);
    ok('xor branch aborts fast (destroy, not full download)', dt < 60000, `${dt}ms`);

    // ── hls=1 buffered branch (bounded 32MB) + m3u8 rewrite contract ──
    console.log('\n[2] /proxy hls=1 buffered branch + playlist rewrite intact');
    r = await fetch(`${BASE}/proxy?url=${encodeURIComponent(`${BIG}/big`)}&hls=1`, { signal: AbortSignal.timeout(90000) });
    ok('hls=1 branch aborts with 5xx on oversize body', r.status >= 500 && r.status <= 504, `status=${r.status}`);
    r = await fetch(`${BASE}/proxy?url=${encodeURIComponent(`${BIG}/playlist.m3u8`)}&hls=1`, { signal: AbortSignal.timeout(15000) });
    const m3u8 = await r.text();
    ok('small playlist still 200 + rewritten to /proxy children', r.status === 200 && m3u8.includes('#EXTM3U') && m3u8.includes(`/proxy?url=${encodeURIComponent(`${BIG}/seg.bin`)}`), `status=${r.status} body=${m3u8.slice(0, 120)}`);

    // ── legitimate streaming pipe untouched ──
    console.log('\n[3] streaming pipe path unchanged');
    r = await fetch(`${BASE}/proxy?url=${encodeURIComponent(`${BIG}/seg.bin`)}`, { signal: AbortSignal.timeout(60000) });
    const seg = Buffer.from(await r.arrayBuffer());
    ok('8MB video/mp2t segment pipes through fully (200, exact bytes)', r.status === 200 && seg.length === 8 * 1024 * 1024, `status=${r.status} bytes=${seg.length}`);

    // ── rawfetch default cap ──
    console.log('\n[4] /debug/rawfetch always-capped reads');
    r = await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(`${BIG}/big`)}`, { signal: AbortSignal.timeout(60000) });
    let j = await r.json().catch(() => null);
    ok('default read capped at 65536 bytes (was unlimited r.text())', r.status === 200 && j?.bytes <= 65536, `bytes=${j?.bytes}`);
    r = await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(`${BIG}/big`)}&maxbytes=1024`, { signal: AbortSignal.timeout(60000) });
    j = await r.json().catch(() => null);
    ok('explicit maxbytes=1024 honored', j?.bytes <= 1024, `bytes=${j?.bytes}`);

    // ── subfix cap ──
    console.log('\n[5] /subfix 2MB subtitle cap');
    r = await fetch(`${BASE}/subfix?url=${encodeURIComponent(`${BIG}/huge.srt`)}`, { signal: AbortSignal.timeout(60000) });
    ok('oversize subtitle → 502 (both transports bound)', r.status === 502, `status=${r.status}`);
    r = await fetch(`${BASE}/subfix?url=${encodeURIComponent(`http://127.0.0.1:${BIG_PORT}/nope.srt`)}`, { signal: AbortSignal.timeout(30000) });
    ok('missing subtitle → 502 honest failure', r.status === 502, `status=${r.status}`);

    // ── memory ceiling ──
    console.log('\n[6] memory ceiling through all of the above');
    const rss = await rssMB();
    ok(`RSS after 80MB+32MB+8MB+64KB reads stays ≪ 512MB tier (${rss}MB)`, rss > 0 && rss < 400, `rss=${rss}MB`);

    if (appLog.includes('UnhandledPromiseRejection')) {
      fail++; console.log('FAIL  unhandled promise rejection in app log');
    }
    console.log(`\ntask266_bounded_read_e2e: ${pass} passed, ${fail} failed`);
  } catch (e) {
    fail++;
    console.log(`FAIL  harness error: ${e?.message || e}\n${appLog.slice(-2000)}`);
  } finally {
    try { app.kill('SIGTERM'); } catch {}
    bigServer.close();
    await new Promise((r) => setTimeout(r, 300));
  }
  if (fail) process.exit(1);
})().catch((e) => { console.error('fatal', e); process.exit(1); });
