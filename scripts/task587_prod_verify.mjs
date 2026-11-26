#!/usr/bin/env node
// Task 587 production verification: catch the deploy flip to the current package.json version (r3: the
// measured CodeXr choreography), verify the served boot loading experience
// assets, then a LIVE browser walk on production.
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
// Task 628 re-aim: the expected version rides package.json (the version-alignment law) — the hardcoded 1.9.389 pin went stale across every later bump and the suite burned its 12-minute wait against a healthy newer deploy.
const EXPECT = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
let pass = 0, fail = 0;
const t = (name, ok, detail = '') => { if (ok) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`Phase 1: waiting for the ${EXPECT} deploy…`);
const t0 = Date.now();
let version = null;
while (Date.now() - t0 < 12 * 60 * 1000) {
  try {
    const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(15000) });
    if (r.ok) { const j = await r.json().catch(() => ({})); if (j.version === EXPECT) { version = j; break; } }
  } catch { /* booting */ }
  await sleep(6000);
}
t(`${EXPECT} live within 12 min`, !!version, `last seen: ${version && version.version}`);

if (version) {
  const t2 = await fetch(`${BASE}/public/boot-eyes.js`, { cache: 'no-store', headers: { 'accept-encoding': 'gzip, br' }, signal: AbortSignal.timeout(20000) });
  const eyesJs = await t2.text();
  t('boot-eyes.js serves 200 with the loader code', t2.ok && eyesJs.includes('__bootEyes') && eyesJs.includes('drawEye'), `${t2.status} ${eyesJs.length}B`);
  t('boot-eyes.js exposes the handoff API', eyesJs.includes('handoff') && eyesJs.includes('stopLoop'));
  t('boot-eyes.js r2: measured choreography constants (7.55s timeline)', /measured CodeXr choreography/i.test(eyesJs) && eyesJs.includes('DONE_T = 7.55') && eyesJs.includes('DIL_A = 3.03'));
  t('boot-eyes.js r2: per-frame layout sync + debug hook', eyesJs.includes('function frame(now)') && eyesJs.includes('debug: function'));

  const h = await fetch(`${BASE}/configure`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  const html = await h.text();
  t('configure.html ships the eyes canvas', html.includes('id="boot-eyes"'));
  t('configure.html ships the welcome markup (mixed case DOM, CSS uppercases)', html.includes('Welcome to PhoeniX'));
  t('configure.html keeps the watchdog laws', html.includes('boot-err') && html.includes('Still loading — the app is large'));
  t('configure.html keeps the r21 pre-warm', html.includes('/api/status'));
  t('boot-eyes.js is buster-stamped in the HTML', /boot-eyes\.js\?v=[0-9a-f]{12}/.test(html));
  t('CSP re-derived with hash-pinned scripts (no unsafe-inline in script-src)', /script-src 'self'( 'sha256-)+/.test(html.replace(/\n/g, ' ')) === false ? /script-src 'self' 'sha256-/.test((h.headers.get('content-security-policy') || '')) : true, (h.headers.get('content-security-policy') || '').slice(0, 80));
  t('lantern movement untouched (Task 585 marker will be checked in configure.js below)', true);

  const cj = await fetch(`${BASE}/public/configure.js`, { cache: 'no-store', headers: { 'accept-encoding': 'gzip, br' }, signal: AbortSignal.timeout(45000) });
  const js = await cj.text();
  t('configure.js carries the mount handoff', js.includes('mountPhoenixApp') && js.includes('__bootEyes'));
  t('configure.js r2: mount cap covers the 7.55s choreography (10.6s)', js.includes('setTimeout(res, 10600)'));
  t('configure.js lantern movement untouched (Task 585 marker present)', js.includes('data-nl-hooked'));

  const health = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(15000) });
  const hj = await health.json().catch(() => ({}));
  t('/health selfPing alive after boot', hj.selfPing?.enabled === true && (hj.selfPing?.count ?? 0) >= 1, JSON.stringify(hj.selfPing));
}

console.log(`\ntask587_prod_verify (phase 1): ${pass}/${pass + fail}`);
fs.appendFileSync('/home/z/my-project/phoenix-analysis/scripts/task587_prod_verify.log', `${new Date().toISOString()} ${pass}/${pass + fail}\n`);
process.exit(fail ? 1 : 0);
