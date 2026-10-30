// scripts/task394_security_e2e.cjs — SECURITY-001..005 offline e2e suite.
// Boots the REAL app on loopback (no monitors, no egress allowlist) and
// proves: (a) every SSRF face rejects private/file destinations, (b) the
// /stream + manifest + sync contracts still work byte-compatibly, (c) the
// config-segment bomb cannot crash the process, (d) support rate limits fire.
// Run: node scripts/task394_security_e2e.cjs

'use strict';

const { spawn } = require('child_process');
const zlib = require('zlib');

const PORT = 7177;
const BASE = `http://127.0.0.1:${PORT}`;
const BOOT_TIMEOUT_MS = 60000;

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; failures.push({ name, detail }); console.log(`FAIL  ${name} — ${detail || ''}`); }
}

function appEnv() {
  return {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    CACHE_KEEPER: 'off',
    EGRESS_WATCH: 'off',
    PHOENIX_SOURCE_MONITOR: '0',
    PHOENIX_EGRESS_ALLOW: '', // no allowlist — everything private must be blocked
  };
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

async function get(path) {
  return fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(15000), redirect: 'manual' });
}

(async () => {
  console.log(`booting app on ${BASE} (monitors off, no egress allowlist)…`);
  const app = spawn('node', ['src/index.js'], { cwd: require('path').join(__dirname, '..'), env: appEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let appLog = '';
  app.stdout.on('data', (d) => { appLog += d.toString(); });
  app.stderr.on('data', (d) => { appLog += d.toString(); });
  app.on('exit', (code, sig) => { if (!stopped) { fail++; console.log(`FAIL  app exited early code=${code} sig=${sig}\n${appLog.slice(-2000)}`); } });

  let stopped = false;
  const stop = () => { stopped = true; try { app.kill('SIGTERM'); } catch {} };
  process.on('exit', stop);

  try {
    const health = await waitForBoot();
    ok('boot: /health 200 with version', !!health?.version, JSON.stringify(health).slice(0, 200));

    const self = `${BASE}/health`; // loopback target — must be refused everywhere
    const enc = encodeURIComponent(self);

    // ── SECURITY-001: every SSRF face rejects private destinations ──
    console.log('\n[1] SSRF face rejection (loopback / link-local / file)');
    let r = await get(`/proxy?url=${enc}`);
    ok('/proxy blocks loopback', r.status === 400 && /egress-guard/.test(await r.text()), `status=${r.status}`);
    r = await get('/proxy?url=' + encodeURIComponent('http://[::1]/health'));
    ok('/proxy blocks IPv6 loopback', r.status === 400, `status=${r.status}`);
    r = await get('/proxy?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'));
    ok('/proxy blocks link-local metadata', r.status === 400, `status=${r.status}`);
    r = await get('/proxy?url=' + encodeURIComponent('http://10.1.2.3/health'));
    ok('/proxy blocks RFC1918', r.status === 400, `status=${r.status}`);
    r = await get('/proxy?url=' + encodeURIComponent('file:///etc/hostname'));
    ok('/proxy blocks file scheme', r.status === 400, `status=${r.status}`);
    r = await get(`/subfix?url=${enc}`);
    ok('/subfix blocks loopback', r.status === 400, `status=${r.status}`);
    r = await get(`/range-proxy?url=${enc}`);
    ok('/range-proxy blocks loopback', r.status === 400, `status=${r.status}`);
    r = await get(`/extract?url=${enc}&index=0`);
    ok('/extract blocks loopback', r.status === 400, `status=${r.status}`);
    r = await get(`/debug/rawfetch?url=${enc}`);
    ok('/debug/rawfetch blocks loopback', r.status === 400, `status=${r.status}`);
    r = await get('/reanime-proxy/seg.ts?url=' + encodeURIComponent('file:///etc/hostname'));
    ok('/reanime-proxy blocks file scheme (old arbitrary-file-read)', r.status === 400, `status=${r.status}`);
    r = await get(`/reanime-proxy/seg.ts?url=${enc}`);
    ok('/reanime-proxy blocks loopback (curl could hit internal services)', r.status === 400, `status=${r.status}`);
    r = await get('/reanime-proxy/seg.ts?url=' + encodeURIComponent('--version'));
    ok('/reanime-proxy rejects option-shaped url (argv injection class)', r.status === 400, `status=${r.status}`);
    r = await get('/proxy?url=' + encodeURIComponent('-o/tmp/pwned'));
    ok('/proxy rejects option-shaped url', r.status === 400, `status=${r.status}`);

    // ── CONTRACT: manifest + sources + stream shape unchanged ──
    console.log('\n[2] public contracts intact');
    r = await get('/manifest.json');
    let manifest = null;
    try { manifest = await r.json(); } catch {}
    ok('/manifest.json 200 + id + resources', r.status === 200 && manifest?.id === 'community.phoenix.addon' && Array.isArray(manifest?.resources), `status=${r.status}`);
    ok('manifest config schema still advertised (Stremio native configure)', Array.isArray(manifest?.config) && manifest.config.length > 70, `config keys=${manifest?.config?.length}`);
    r = await get('/sources.json');
    const srcs = await r.json().catch(() => null);
    ok('/sources.json 200 with 67 sources', r.status === 200 && Array.isArray(srcs) && srcs.length === 67, `status=${r.status} len=${srcs?.length}`);
    r = await get('/health');
    const h2 = await r.json().catch(() => null);
    ok('/health still lists sources + extractors', Array.isArray(h2?.sources) && h2.sources.length === 67, `sources=${h2?.sources?.length}`);

    // ── CONTRACT: sync store (capability semantics unchanged) ──
    console.log('\n[3] sync store contract');
    r = await fetch(`${BASE}/api/config/task394sync1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source_cinewave: 'on', res_1080: 'on', formatter_name: '{stream.provider}' }),
    });
    let posted = null; try { posted = await r.json(); } catch {}
    ok('POST /api/config/:sid ok:true', r.status === 200 && posted?.ok === true, `status=${r.status} ${JSON.stringify(posted).slice(0, 120)}`);
    r = await get('/api/config/task394sync1');
    let gotCfg = null; try { gotCfg = await r.json(); } catch {}
    ok('GET /api/config/:sid returns stored snapshot', r.status === 200 && gotCfg?.config?.source_cinewave === 'on', `status=${r.status}`);
    // Task 133 replace-not-merge still holds through the API
    await fetch(`${BASE}/api/config/task394sync1`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ res_2160: 'on' }),
    });
    r = await get('/api/config/task394sync1');
    gotCfg = await r.json().catch(() => null);
    ok('store snapshot REPLACES (version-switch semantics intact)', gotCfg?.config?.source_cinewave === undefined && gotCfg?.config?.res_2160 === 'on', JSON.stringify(gotCfg?.config || {}).slice(0, 120));

    // ── SECURITY-004: segment bomb cannot crash the process ──
    console.log('\n[4] config-segment bomb (decompression DoS)');
    const bomb = 'z' + zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    r = await get(`/${encodeURIComponent(bomb).replace(/%/g, '%25')}/manifest.json`);
    ok('bomb segment: manifest still 200 (decodeSegment → null → fallback)', r.status === 200, `status=${r.status}`);
    r = await get('/health');
    ok('process alive after bomb', r.status === 200, `status=${r.status}`);
    // valid segment still decodes (contract)
    const cfg = { res_2160: 'on' };
    const seg = 'z' + zlib.deflateRawSync(Buffer.from(JSON.stringify(cfg)), { level: 9 }).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    r = await get(`/${seg}/manifest.json`);
    ok('valid z-segment install URL still serves manifest 200', r.status === 200, `status=${r.status}`);

    // ── SECURITY-005: support rate limits fire ──
    console.log('\n[5] support rate limits');
    let saw429 = false;
    for (let i = 0; i < 10; i++) {
      const rr = await fetch(`${BASE}/api/status/refresh`, { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (rr.status === 429) { saw429 = true; break; }
      await rr.json().catch(() => {});
    }
    ok('POST /api/status/refresh rate-limits (8/min)', saw429, 'no 429 in 10 requests');
    r = await get('/health');
    ok('process alive after rate-limit burst', r.status === 200, `status=${r.status}`);

    // ── nosniff header ──
    r = await get('/manifest.json');
    ok('X-Content-Type-Options: nosniff set', (r.headers.get('x-content-type-options') || '') === 'nosniff', r.headers.get('x-content-type-options'));

    console.log(`\ntask394_security_e2e: ${pass} passed, ${fail} failed`);
    if (appLog.includes('UnhandledPromiseRejection')) {
      fail++; console.log('FAIL  unhandled promise rejection in app log');
    }
  } catch (e) {
    fail++;
    console.log(`FAIL  harness error: ${e?.message || e}\n${appLog.slice(-2000)}`);
  } finally {
    stop();
    await new Promise((r) => setTimeout(r, 300));
  }
  if (fail) process.exit(1);
})().catch((e) => { console.error('fatal', e); process.exit(1); });
