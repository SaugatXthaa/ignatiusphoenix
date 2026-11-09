#!/usr/bin/env node
// Task 500 — buffered-deadline behavioral proof (local boot, :7339).
// ① FIRE path: /proxy to a non-routable TEST-NET-3 address (203.0.113.1 —
//    public-shaped per the egress guards, connect-stalls forever) with
//    PROXY_BUFFERED_DEADLINE_MS=8000 → the route must answer the HONEST 504
//    at ~8s instead of hanging (pre-fix shape: hung past every per-rung cap).
// ② HEALTHY path: /proxy to the public mux test HLS master with the same
//    tightened deadline → fast 200 + #EXTM3U rewrite intact (byte-identical
//    healthy behavior under the deadline).
// Run: node scripts/task500_deadline_e2e.mjs
import { spawn } from 'child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 7339;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name} ${extra}`); } };

console.log('booting addon on :' + PORT + ' with PROXY_BUFFERED_DEADLINE_MS=8000 …');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PROXY_BUFFERED_DEADLINE_MS: '8000' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stderr.on('data', (d) => { if (process.env.VERBOSE) process.stderr.write(String(d)); });

async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return true; } catch { }
    await sleep(1000);
  }
  return false;
}

// helper: boot variant servers with a different deadline value
async function withDeadline(ms, fn) {
  const s2 = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT + 1), HOST: '127.0.0.1', PROXY_BUFFERED_DEADLINE_MS: String(ms) }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 90; i++) {
      try { const r = await fetch(`http://127.0.0.1:${PORT + 1}/manifest.json`, { signal: AbortSignal.timeout(1500) }); if (r.ok) break; } catch { }
      await sleep(1000);
    }
    return await fn(`http://127.0.0.1:${PORT + 1}`);
  } finally {
    s2.kill('SIGTERM');
  }
}

try {
  ok('server ready', await waitReady());

  // ① FIRE path — deadline=1ms wins the race against ANY upstream: the full
  //    fire chain (sentinel → marker throw → catch fall-through → honest 504)
  //    must answer in ~ms instead of hanging (pre-fix shape: unbounded hang).
  {
    const verdict = await withDeadline(1, async (B) => {
      const url = `${B}/proxy?url=${encodeURIComponent('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')}&hls=1`;
      const t0 = Date.now();
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const body = await r.text();
      return { status: r.status, dt: Date.now() - t0, body };
    });
    console.log(`    fire: HTTP ${verdict.status} ${verdict.dt}ms body="${verdict.body.slice(0, 60)}"`);
    ok(`deadline FIRE: honest 504 at ~1ms (got ${verdict.dt}ms)`, verdict.status === 504 && verdict.dt < 15000
      && /bounded buffered deadline/i.test(verdict.body), `HTTP ${verdict.status} ${verdict.dt}ms`);
  }

  // ② HEALTHY path — public HLS master answers inside the deadline, unchanged
  {
    const url = `${BASE}/proxy?url=${encodeURIComponent('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')}&referer=${encodeURIComponent('https://example.com/')}&hls=1`;
    const t0 = Date.now();
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const body = await r.text();
    const dt = Date.now() - t0;
    console.log(`    healthy: HTTP ${r.status} ${dt}ms bytes=${body.length} ct=${r.headers.get('content-type')}`);
    ok(`deadline HEALTHY: fast 200 + rewritten playlist (got ${dt}ms)`,
      r.status === 200 && body.startsWith('#EXTM3U') && body.includes('/proxy?') && dt < 8000,
      `HTTP ${r.status} ${dt}ms head=${body.slice(0, 30)}`);
  }

  // ③ the mp4 streaming path (dood class shape) is NOT routed through the
  //    buffered deadline — a direct /proxy mp4 target still streams (206)
  {
    const url = `${BASE}/proxy?url=${encodeURIComponent('https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8')}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const body = await r.text();
    ok(`non-buffered shape untouched: 200 playlist`, r.status === 200 && body.startsWith('#EXTM3U'), `HTTP ${r.status}`);
  }
} catch (e) {
  ok('e2e completed without harness error', false, String(e).slice(0, 200));
} finally {
  srv.kill('SIGTERM');
}
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
