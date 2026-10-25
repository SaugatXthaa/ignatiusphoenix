#!/usr/bin/env node
// Task 285 r21 unit suite — the anti-502 / fast-login release (img_5187).
//
// User report: "Still server side 502 error and still taking long time to
// login and also it takes long time to open login page after you open login
// page from installed addon gear icon. Make sure no more 502 error now."
//
// Five root causes fixed:
//   1. HIBERNATE: /health proved the instance slept DESPITE UptimeRobot and
//      every wake window serves 502s for 30-60s. Fix: in-app self-ping every
//      10 min (Render idles at 15) — hibernation becomes structurally
//      impossible. SELF_PING=off reverts.
//   2. RETRY TOO SHORT: fetchResilient's 3 attempts / ~5s exhausted long
//      before a real wake finished ("retrying (2/3)" in the user's screenshot).
//      Fix: 8 attempts × 30s timeout × staged backoff (3/5/8/12/15/15/15 ≈ 80s).
//   3. SLOW PAGE: React rode the esm.sh cross-origin chain (3-10s on phones)
//      and Google Fonts was render-blocking. Fix: React vendored same-origin
//      (/public/vendor, single shared instance), fonts non-blocking.
//   4. SLOW LOGIN: getSecurityEmail was a THIRD sequential Turso roundtrip in
//      the login response. Fix: joins the trust/verify Promise.all batch.
//   5. SLOW BOOT: DUMMY_BCRYPT_HASH ran bcrypt(10) at module load (~1-2s on
//      the 0.1-CPU tier) before listen on EVERY boot. Fix: lazy on first use.
//
// Run: node scripts/task285r21_unit.mjs   (offline — source pins + boot probe)
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

let pass = 0, fail = 0;
const results = [];
function t(name, fn) {
  try { fn(); pass++; results.push(`  ✓ ${name}`); }
  catch (e) { fail++; results.push(`  ✗ ${name}: ${e.message}`); }
}
async function at(name, fn) {
  try { await fn(); pass++; results.push(`  ✓ ${name}`); }
  catch (e) { fail++; results.push(`  ✗ ${name}: ${e.message}`); }
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const storeSrc = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ─── 1. SELF-PING (the 502 killer) ─────────────────────────────────────────
await t('self-ping: constants + selfPingOnce defined; pings own /manifest.json', () => {
  assert.match(indexSrc, /const SELF_PING_URL = process\.env\.RENDER_EXTERNAL_URL \|\| '';/);
  assert.match(indexSrc, /SELF_PING_INTERVAL_MS = 10 \* 60 \* 1000/);
  assert.match(indexSrc, /async function selfPingOnce\(reason\)/);
  assert.match(indexSrc, /\/manifest\.json`, \{[\s\S]*?PhoeniX-SelfPing\/1\.0/);
});
await t('self-ping: armed in listen unless SELF_PING=off; first ping 60s after boot', () => {
  assert.match(indexSrc, /process\.env\.SELF_PING !== 'off' && SELF_PING_URL/);
  assert.match(indexSrc, /setTimeout\(\(\) => \{ selfPingOnce\('first'\); \}, 60 \* 1000\)/);
  assert.match(indexSrc, /setInterval\(\(\) => \{ selfPingOnce\('interval'\); \}, SELF_PING_INTERVAL_MS\)/);
  // the interval timer must not hold the process open at shutdown
  assert.match(indexSrc, /pingTimer\.unref\?\.\(\)/);
});
await t('self-ping: telemetry exposed on /health (enabled/count/lastStatus)', () => {
  assert.match(indexSrc, /selfPing: SELF_PING_URL\s*\?\s*\{ enabled: process\.env\.SELF_PING !== 'off'/);
});
await t('self-ping: excluded from the keepalive.rootHits monitor telemetry', () => {
  // the ping targets /manifest.json, not / — the rootHits counter must not count it
  assert.match(indexSrc, /is excluded from the keepalive\.rootHits/);
  assert.doesNotMatch(indexSrc, /rootHits\+\+[\s\S]{0,200}SelfPing/);
});

// ─── 2. BOOT-COST: lazy DUMMY_BCRYPT_HASH ──────────────────────────────────
await t('boot: NO module-load bcrypt.hashSync (was ~1-2s on the 0.1-CPU tier)', () => {
  // the only hashSync CALL allowed is INSIDE the lazy getter body
  // (comment MENTIONS of "hashSync" don't count — r19's F6 note)
  const lazy = storeSrc.match(/function dummyBcryptHash\(\) \{[\s\S]*?\n\}/);
  assert.ok(lazy, 'lazy dummyBcryptHash() getter missing');
  const callOutside = storeSrc.replace(lazy[0], '').match(/\.hashSync\(/);
  assert.ok(!callOutside, 'hashSync still runs outside the lazy getter');
});
await t('boot: legacy auth path uses the lazy getter (timing-equalization kept)', () => {
  assert.match(storeSrc, /bcrypt\.compareSync\(password, row \? row\.password_hash : dummyBcryptHash\(\)\)/);
  assert.ok(!storeSrc.includes(': DUMMY_BCRYPT_HASH)'), 'direct DUMMY_BCRYPT_HASH use remains');
});

// ─── 3. LOGIN: the security-email read joins the parallel batch ────────────
await t('login: trust + verify + securityEmail fetched in ONE Promise.all batch', () => {
  const batch = indexSrc.match(/const \[isTrusted, verified, securityEmailRow\] = await Promise\.all\(\[[\s\S]*?\]\);/);
  assert.ok(batch, 'parallel batch missing');
  assert.match(batch[0], /userStore\.isUUIDTrusted\(userUUID\)/);
  assert.match(batch[0], /userStore\.verifyUserGetConfigAndHash\(userUUID, password\)/);
  assert.match(batch[0], /userStore\.getSecurityEmail\(userUUID\)\.catch\(\(\) => null\)/);
  // and the response path must NOT re-await it (the old third sequential RTT)
  assert.ok(!/securityEmail: await userStore\.getSecurityEmail/.test(indexSrc), 'sequential await still in the response path');
  assert.match(indexSrc, /securityEmail: securityEmailRow,/);
});

// ─── 4. VENDORED REACT (page-open speed) ───────────────────────────────────
await t('vendor: 4 files exist with provenance headers; no esm.sh URLs remain', () => {
  for (const f of ['react.mjs', 'scheduler.mjs', 'react-dom.mjs', 'react-dom-client.mjs']) {
    const p = new URL(`../public/vendor/${f}`, import.meta.url);
    assert.ok(existsSync(p), `${f} missing`);
    const src = readFileSync(p, 'utf8');
    assert.ok(src.includes('PhoeniX vendored build'), `${f} missing provenance header`);
    assert.ok(!/from"\/(react|react-dom|scheduler)@/.test(src) && !/from "\/(react|react-dom|scheduler)@/.test(src), `${f} still imports an esm.sh absolute URL`);
  }
});
await t('vendor: dual-React guard — every vendor import is QUERY-LESS (one URL per module; ETag revalidation; R14-23)', () => {
  const dom = readFileSync(new URL('../public/vendor/react-dom.mjs', import.meta.url), 'utf8');
  const appImports = [...jsSrc.matchAll(/\.\/vendor\/(react|react-dom-client)\.mjs/g)];
  assert.equal(appImports.length, 2, 'configure.js must import both vendor files, query-less');
  assert.ok(!/\.\/vendor\/(react|react-dom-client)\.mjs\?/.test(jsSrc), 'no ?v= pin on vendor import specifiers (any ?v= earns immutable 7d with nothing to move it — R14-23)');
  assert.ok(dom.includes('from"./react.mjs"') && !/react\.mjs\?v=/.test(dom), 'react-dom.mjs imports ./react.mjs query-less (dual-React guard)');
});
await t('configure.js: zero esm.sh imports remain', () => {
  assert.ok(!jsSrc.includes('esm.sh/react') && !jsSrc.includes('esm.sh/react-dom'), 'esm.sh import remains');
});

// ─── 5. FONTS: non-blocking load ───────────────────────────────────────────
await t('fonts: media=print + onload swap (no render-blocking stylesheet); noscript fallback', () => {
  assert.match(htmlSrc, /rel="stylesheet" media="print" onload="this\.media='all'"/);
  assert.match(htmlSrc, /<noscript><link href="https:\/\/fonts\.googleapis\.com/);
});

// ─── 6. RETRY: wake window sized for a real wake ───────────────────────────
await t('retry: fetchResilient defaults 8 attempts × 30s; staged backoff ≈ 80s coverage', () => {
  assert.match(jsSrc, /attempts = 8, timeoutMs = 30000/);
  assert.match(jsSrc, /WAKE_BACKOFF_MS = \[3000, 5000, 8000, 12000, 15000, 15000, 15000\]/);
  // no stale /3 counters anywhere (the img_5187 "retrying (2/3)" class)
  assert.ok(!jsSrc.includes('${n + 1}/3)'), 'stale /3 retry counter remains');
});
await t('retry: only cold-start classes retried; validation failures return as-is', () => {
  assert.match(jsSrc, /const WAKE_RETRY_STATUS = new Set\(\[502, 503, 504\]\)/);
});

// ─── 7. PRE-WARM + bfcache heal ────────────────────────────────────────────
await t('pre-warm: inline /api/status fetch at page open + bfcache pageshow heal', () => {
  assert.match(htmlSrc, /fetch\("\/api\/status", \{ cache: "no-store" \}\)\.catch\(function \(\) \{\}\)/);
  assert.match(htmlSrc, /addEventListener\("pageshow", function \(e\) \{[\s\S]*?e\.persisted/);
});

// ─── 8. CSP: no third-party script origin remains ──────────────────────────
await t('CSP: script-src drops esm.sh (React is same-origin now)', () => {
  assert.match(indexSrc, /"script-src 'self' 'unsafe-inline'",/);
  assert.ok(!indexSrc.includes('"script-src \'self\' \'unsafe-inline\' https://esm.sh"'), 'esm.sh still in script-src');
});

// ─── 9. identity pins (version-agnostic per the r20 rule) ──────────────────
await t('identity: VERSION 1.9.x present; configure.js buster v=N; html pre-warm present', () => {
  assert.match(indexSrc, /const VERSION = '1\.9\.\d+';/);
  assert.match(htmlSrc, /configure\.js\?v=\d+/);
});

// ─── 10. LIVE BOOT PROBE: self-ping fires against a local RENDER_EXTERNAL_URL ──
await at('boot probe: self-ping armed + first ping lands (RENDER_EXTERNAL_URL loopback)', async () => {
  const PORT = 7198;
  const child = spawn('node', ['src/index.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', SECRET_KEY: 'r21-unit-selfping', RENDER_EXTERNAL_URL: `http://127.0.0.1:${PORT}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });
  try {
    // wait for listen
    const t0 = Date.now();
    let up = false;
    while (Date.now() - t0 < 20000) {
      if (out.includes('listening on')) { up = true; break; }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(up, 'server did not reach listen in 20s');
    assert.match(out, /self-ping armed/, 'self-ping not armed with RENDER_EXTERNAL_URL set');
    // first ping is 60s after boot — wait for it (bounded)
    const t1 = Date.now();
    while (Date.now() - t1 < 80000) {
      if (out.includes('[self-ping] #1')) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.match(out, /\[self-ping\] #1 \(first\) 200/, 'first self-ping did not land 200');
  } finally {
    child.kill('SIGKILL');
  }
}, 120000);

console.log(results.join('\n'));
console.log(`task285r21_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
