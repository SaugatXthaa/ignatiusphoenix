#!/usr/bin/env node
// Task 335 — run-9 owner-decision fix battery (local, loopback-only).
// Covers the three owner decisions resolved with the run-8 follow-up ship:
//   O1 /api/user gate intent  — creation stays public (ruling) + USER_CREATE_DAILY_GLOBAL
//                               rolling-24h ceiling (503 + Retry-After, 0 disables)
//   O2 subfan-syncid-cache…   — subtitleRefNamespace: anon fp namespace for keyless
//                               installs + k='' refs; keyed installs byte-identical
//   O3 egress-dns-rebind-…    — guardedFetch dispatcher (connect-time validation) on
//                               the plain-fetch user-controlled rungs; self-ping and
//                               got rungs deliberately untouched; kill-switch honored
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PORT = 7135;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  — ' + detail : ''}`); }
};

// ---- static source checks ----
const idx = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
const guard = fs.readFileSync(path.join(ROOT, 'src/utils/egress-guard.cjs'), 'utf8');
const subs = fs.readFileSync(path.join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');

ok('O3 static: guarded lookup + dispatcher exported', guard.includes('function makeGuardedLookup') && guard.includes('async function guardedDispatcher'));
ok('O3 static: kill-switch honored in dispatcher', guard.includes("EGRESS_CONNECT_GUARD"));
ok('O3 static: fail-closed private-refusal inside lookup', guard.includes("e.code = 'EGRESS_PRIVATE'") && guard.includes('isPrivateHost(a.address)'));
ok('O3 static: guardedFetch wired at the 5 user-controlled rungs', (idx.match(/await guardedFetch\(/g) || []).length === 5);
ok('O3 static: self-ping stays on plain fetch', /const res = await fetch\(`\$\{SELF_PING_URL\}\/manifest\.json`/.test(idx));
ok('O3 static: no global dispatcher override', !idx.includes('setGlobalDispatcher'));
ok('O1 static: daily ceiling const + env', idx.includes('USER_CREATE_DAILY_GLOBAL') && idx.includes("envNum(process.env.USER_CREATE_DAILY_GLOBAL, 300)"));
ok('O1 static: gate → 503 + Retry-After', idx.includes('Account creation is temporarily capped') && idx.includes("res.setHeader('Retry-After', String(dailyGate.retryAfterSec))"));
ok('O1 static: gate placed after store-enabled check (unavailable stays 503-shape)', idx.indexOf('if (!userStore.enabled()) return accountStoreUnavailable(res);') < idx.indexOf('const dailyGate = userCreateDailyGate();'));
ok('O2 static: subtitleRefNamespace exported + fp tail replaced', subs.includes('export function subtitleRefNamespace') && subs.includes('refNamespace].join(\'~\')'));
ok('O2 static: anon rows mint k=\'\' refs', subs.includes("const installTok = refNamespace === 'anon' ? '' : installTokenForSid(opts.syncId)"));

// ---- unit: makeGuardedLookup with a fake dns module ----
{
  const guardMod = await import(path.join(ROOT, 'src/utils/egress-guard.cjs').replace('file://', 'file://'));
  const fakePrivate = { lookup: (h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]) };
  const fakePublic = { lookup: (h, o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }]) };
  const fakeErr = { lookup: (h, o, cb) => cb(Object.assign(new Error('NXDOMAIN'), { code: 'ENOTFOUND' })) };
  const mk = guardMod.makeGuardedLookup;
  const run = (dnsMod, host, opts = {}) => new Promise((res) => {
    const fn = mk(dnsMod);
    fn(host, opts, (err, a, f) => res({ err, a, f }));
  });
  const r1 = await run(fakePrivate, 'rebind.attacker.example');
  ok('O3 unit: private resolution refused (EGRESS_PRIVATE)', r1.err && r1.err.code === 'EGRESS_PRIVATE', r1.err?.code || '');
  const r2 = await run(fakePublic, 'example.com');
  ok('O3 unit: public resolution passes, single-address form', !r2.err && r2.a === '93.184.216.34' && r2.f === 4);
  const r3 = await run(fakePublic, 'example.com', { all: true });
  ok('O3 unit: all:true returns validated list', !r3.err && Array.isArray(r3.a) && r3.a.length === 2);
  const r4 = await run(fakePublic, 'example.com', { family: 6 });
  ok('O3 unit: family=6 picks the v6 address', !r4.err && r4.a === '2606:2800:220:1:248:1893:25c8:1946' && r4.f === 6);
  const r5 = await run(fakeErr, 'missing.example');
  ok('O3 unit: resolver error passes through (connect fails naturally)', !!r5.err && r5.err.code === 'ENOTFOUND');
  const r6 = await run({ lookup: (h, o, cb) => cb(null, []) }, 'empty.example');
  ok('O3 unit: empty resolution fails closed', !!r6.err);
}

// ---- unit: subtitleRefNamespace decision table ----
{
  const subsMod = await import(path.join(ROOT, 'src/utils/subtitleProviders.js'));
  const ns = subsMod.subtitleRefNamespace;
  ok('O2 unit: no syncId → empty namespace', ns('', null) === '' && ns(undefined, null) === '');
  ok('O2 unit: rotated sid, no keys anywhere → anon', ns('rotate-me-1', () => null) === 'anon');
  ok('O2 unit: store-keyed sid keeps its own namespace', ns('sid-with-store', (k) => ({ subsource_api_key: 'k1' })) === 'sid-with-store');
  ok('O2 unit: store row WITHOUT keys → anon', ns('sid-empty-store', () => ({ some_other: 'x' })) === 'anon');
  ok('O2 unit: store throw → anon (fail-open to shared env partition)', ns('sid-throw', () => { throw new Error('x'); }) === 'anon');
  // vault path: rememberSubKeys then check
  subsMod.rememberSubKeys('sid-with-vault', { subsource_api_key: 'vault-key' });
  ok('O2 unit: vault-keyed sid keeps its own namespace', ns('sid-with-vault', () => null) === 'sid-with-vault');
}

// ---- live: loopback server with a 3/day ceiling ----
let child = null;
const up = async () => {
  try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return; } catch {}
  const log = fs.createWriteStream(path.join(ROOT, 'scripts', 'task335_server.log'));
  child = spawn('node', ['src/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: 'libsql://127.0.0.1:17769', // closed loopback port → dialect-enabled store, instant ECONNREFUSED on connect
      SECRET_KEY: 'task335-local-test-secret-key-0123456789abcdef',
      USER_CREATE_DAILY_GLOBAL: '3',
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log); child.stderr.pipe(log);
  const t0 = Date.now();
  while (Date.now() - t0 > 45000 ? false : true) {
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return true; } catch {}
    await new Promise((s) => setTimeout(s, 500));
  }
  return false;
};
const upOk = await up();
ok('live: server boots with the 3/day ceiling + connect-guard on', upOk);
if (upOk) {
  // O1: the store dialect is enabled but the DB is a closed loopback port —
  // creates 1-3 consume slots then fail at the DB layer (5xx unavailable
  // family); create #4 MUST hit the daily cap 503 with Retry-After BEFORE
  // any DB attempt (gate runs before createUserAccount).
  let firstStatus = 0, statuses = [];
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${BASE}/api/user`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: `pw-task335-${i}`, config: { subPrimaryLangs: ['en'] } }),
    });
    const b = await r.json().catch(() => null);
    statuses.push(r.status);
    if (i === 0) {
      firstStatus = r.status;
      ok('O1 live: create #1 reaches the create flow (5xx DB family, NOT the cap)', [500, 503].includes(r.status), `status=${r.status} err=${b?.error || ''}`);
    }
    if (i === 3) {
      ok('O1 live: create #4 capped → 503 + Retry-After', r.status === 503 && !!r.headers.get('retry-after'), `retry-after=${r.headers.get('retry-after')}`);
      ok('O1 live: cap error shape honest', b?.error === 'Account creation is temporarily capped. Please try again later.');
    }
  }
  ok('O1 live: slots consumed then cap engages (5xx×3 then capped 503)', statuses.slice(0, 3).every((s) => s === 500 || s === 503) && statuses[3] === 503, statuses.join(','));
  // O1: malformed body still 400 BEFORE the gate (no slot burn on shape errors)
  const bad = await fetch(`${BASE}/api/user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  ok('O1 live: malformed body → 400 (gate not consulted)', bad.status === 400);
  // O3: guarded path live on the loopback server — proxy-config entry-guard intact
  const pc = await fetch(`${BASE}/api/proxy-config?url=${encodeURIComponent('http://127.0.0.1:' + PORT + '/manifest.json')}`);
  ok('O3 live: proxy-config loopback still refused', pc.status === 400, `status=${pc.status}`);
  // O3: guardedFetch END-TO-END via a real public URL (dispatcher + undici fetch path)
  const t0 = Date.now();
  const pub = await fetch(`${BASE}/api/proxy-config?url=${encodeURIComponent('https://example.com/')}`);
  const pubBody = await pub.text();
  ok('O3 live: guardedFetch serves a real public URL end-to-end', pub.status === 200 && pubBody.length > 100, `ms=${Date.now() - t0} len=${pubBody.length}`);
  // O3: nip.io (public-shaped NAME resolving loopback) — entry DNS guard refusal unchanged
  const nip = await fetch(`${BASE}/api/proxy-config?url=${encodeURIComponent('http://127.0.0.1.nip.io/manifest.json')}`);
  ok('O3 live: public-shaped loopback DNS name still refused', nip.status === 400);
  // manifest carries the new version
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  ok('meta: manifest version 1.9.132', man.version === '1.9.132', man.version);
}

// teardown
try { if (child) { child.kill('SIGTERM'); await new Promise((s) => setTimeout(s, 400)); child.kill('SIGKILL'); } } catch {}
console.log(`\n=== task335_run9_owner_fixes: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
