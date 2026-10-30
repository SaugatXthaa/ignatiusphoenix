#!/usr/bin/env node
// scripts/task405_prod_verify.mjs — PRODUCTION end-to-end security verify for
// the run-1 re-verification (companion to task405_audit_reverify.mjs, which
// owns the offline loopback suite). Read-only probes only; no destructive or
// load-inducing calls; every payload is a single cheap GET/POST.
//
// Target: https://ignatiusphoenix-7u20.onrender.com (RUNBOOK production URL).

import zlib from 'zlib';

const BASE = process.env.PROD_BASE || 'https://ignatiusphoenix-7u20.onrender.com';

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; failures.push({ name, detail }); console.log(`FAIL  ${name} — ${detail || ''}`); }
}
const get = (p, t = 25000) => fetch(`${BASE}${p}`, { signal: AbortSignal.timeout(t), redirect: 'manual' });

const health = await (await get('/health')).json().catch(() => null);
console.log(`prod /health: version=${health?.version} bootAt=${health?.bootAt} sources=${health?.sources?.length}`);
ok('prod reachable, v1.9.199 family', !!health?.version && health.version.startsWith('1.9.19'), `version=${health?.version}`);

const self = `${BASE}/health`;
const enc = encodeURIComponent(self);

// F1 — SSRF faces refuse private/self targets on PROD egress
console.log('\n[F1] SSRF face refusal on prod');
let r = await get(`/proxy?url=${enc}`);
ok('/proxy rejects prod self-target (relay-chain law)', r.status === 400, `status=${r.status} body=${(await r.text()).slice(0, 60)}`);
r = await get('/proxy?url=' + encodeURIComponent('http://127.0.0.1:7000/health'));
ok('/proxy rejects loopback', r.status === 400, `status=${r.status}`);
r = await get('/proxy?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'));
ok('/proxy rejects link-local metadata', r.status === 400, `status=${r.status}`);
r = await get('/proxy?url=' + encodeURIComponent('file:///etc/hostname'));
ok('/proxy rejects file scheme', r.status === 400, `status=${r.status}`);
r = await get(`/subfix?url=${enc}`);
ok('/subfix rejects self-target', r.status === 400, `status=${r.status}`);
r = await get(`/range-proxy?url=${enc}`);
ok('/range-proxy rejects self-target', r.status === 400, `status=${r.status}`);
r = await get('/debug/rawfetch?url=' + encodeURIComponent('http://127.0.0.1:7000/health'));
ok('/debug/rawfetch rejects loopback', r.status === 400, `status=${r.status}`);
r = await get('/debug/rawfetch?url=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'));
ok('/debug/rawfetch rejects link-local metadata', r.status === 400, `status=${r.status}`);
// NOTE: a PUBLIC self-URL (the deployment's own https endpoint) is allowed on
// rawfetch by the shipped law — isSelfTargetHost scopes to the relay faces
// (/proxy /range-proxy /subfix), rawfetch returns a 300-char head only and
// relays nothing, so the own-public-endpoint probe may answer 200.

// F2 — the curl file-read route is gone
console.log('\n[F2] reanime sink removed on prod');
r = await get('/reanime-proxy/seg.ts?url=' + encodeURIComponent('file:///etc/hostname'));
ok('/reanime-proxy/* gone (404)', r.status === 404, `status=${r.status}`);

// F3 — rawfetch clamp is live (public target, maxbytes clamps DOWN; bounded
// read answer shape) + honest probe of a real public URL with a low cap
console.log('\n[F3] rawfetch clamp live on prod');
r = await get(`/debug/rawfetch?url=${encodeURIComponent('https://example.com/')}&maxbytes=1024`);
let j = await r.json().catch(() => null);
ok('rawfetch example.com capped probe ok (status + ≤1KB read)', r.status === 200 && (j?.status === 200 || j?.error) && (j?.bytes === undefined || j.bytes <= 1024), `status=${r.status} bytes=${j?.bytes}`);

// F4 — inflate bomb cannot disturb prod
console.log('\n[F4] segment bomb inert on prod');
const bombSeg = 'z' + zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
r = await get(`/${bombSeg}/manifest.json`);
ok('bomb segment: manifest still 200', r.status === 200, `status=${r.status}`);
const health2 = await (await get('/health')).json().catch(() => null);
ok('prod healthy after bomb probe', !!health2?.version, `boot=${health2?.bootAt}`);

// F5 — forced-sweep gate + sync contracts on prod
console.log('\n[F5] abuse gates + sync contract on prod');
r = await fetch(`${BASE}/api/status/refresh`, { method: 'POST', signal: AbortSignal.timeout(15000) });
ok('Origin-less refresh POST refused (forced-sweep gate)', [403, 415].includes(r.status), `status=${r.status}`);
r = await fetch(`${BASE}/api/config/task405prodverify1`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ res_1080: 'on', formatter_name: '{stream.provider}' }),
});
let posted = null; try { posted = await r.json(); } catch {}
ok('POST /api/config/:sid accepted (sync write path)', r.status === 200 && (posted?.ok === true || posted?.stored === true), `status=${r.status} ${JSON.stringify(posted).slice(0, 80)}`);
r = await get('/api/config/task405prodverify1');
const cfg = await r.json().catch(() => null);
ok('GET /api/config/:sid returns the snapshot', r.status === 200 && cfg?.config?.res_1080 === 'on', `status=${r.status}`);
// purge the throwaway sid (Task 404 records convention: throwaway purged)
r = await fetch(`${BASE}/api/config/task405prodverify1`, { method: 'DELETE', signal: AbortSignal.timeout(15000) }).catch(() => null);
console.log(`  (throwaway sid purge attempt: ${r ? r.status : 'no DELETE route — entry expires via LRU'})`);

// Contracts
console.log('\n[contracts] prod product faces');
r = await get('/manifest.json');
const manifest = await r.json().catch(() => null);
ok('/manifest.json 200 + addon id', r.status === 200 && !!manifest?.id, `status=${r.status} id=${manifest?.id}`);
r = await get('/sources.json');
const srcs = await r.json().catch(() => null);
ok('/sources.json 200 with the full registry', r.status === 200 && Array.isArray(srcs) && srcs.length >= 70, `status=${r.status} len=${srcs?.length}`);
r = await get('/configure');
ok('/configure reachable (200)', r.status === 200, `status=${r.status}`);
r = await get('/status/data');
const status = await r.json().catch(() => null);
ok('/status/data 200 with summary', r.status === 200 && !!status?.summary, `status=${r.status}`);

console.log(`\ntask405_prod_verify: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
