// Task 285 r19 LIVE e2e — the NEW toggle semantics through the REAL routes on
// a locally booted server (zero keys everywhere):
//   • subtitles_disabled=on (toggle OFF) must STILL return keyless tracks on
//     /subtitles AND on /stream cards — the toggle now gates ONLY the four
//     keyed providers, the keyless layers answer regardless.
//   • the r18 baseline (toggle ON) is unchanged.
//   • deployment identity: the current 1.9.x line (version-agnostic, 285b), no setResumeLogin in the
//     served bundle, security headers present, x-powered-by gone, compression
//     active, /debug/subs alive again.
// Run: node scripts/task285r19_live_e2e.mjs   (boots + kills its own server)

import { spawn } from 'node:child_process';

const PORT = process.env.PORT || 7336;
const BASE = `http://127.0.0.1:${PORT}`;
const Q = 'sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on';
const Q_OFF = `${Q}&subtitles_disabled=on`; // toggle OFF — the API-key-providers switch

let pass = 0, fail = 0;
const ck = (name, ok) => { if (ok) { pass++; console.log(`  PASS: ${name}`); } else { fail++; console.log(`  FAIL: ${name}`); } };

const srv = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));

async function waitForBoot() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

try {
  const up = await waitForBoot();
  ck('server boots (zero-DB fail-soft mode)', up);
  if (!up) throw new Error('no server');
  const toLocal = (u) => String(u).replace(/^https:\/\/[^/]+/, BASE);

  // ── THE NEW SEMANTICS: toggle OFF still returns keyless tracks ──
  const subOff = await (await fetch(`${BASE}/subtitles/movie/tt1375666.json?${Q_OFF}`, { signal: AbortSignal.timeout(90000) })).json();
  const tracksOff = subOff.subtitles || [];
  const dualOff = tracksOff.find((t) => /Dual \(/.test(t.label || ''));
  ck(`toggle OFF: /subtitles STILL answers ${tracksOff.length} keyless tracks (>=3)`, tracksOff.length >= 3);
  ck('toggle OFF: a Dual (ENG+KOR) track is still listed', Boolean(dualOff));

  // r18 baseline: toggle ON (no param) — unchanged behavior
  const subOn = await (await fetch(`${BASE}/subtitles/movie/tt1375666.json?${Q}`, { signal: AbortSignal.timeout(90000) })).json();
  const tracksOn = subOn.subtitles || [];
  ck(`toggle ON: /subtitles answers ${tracksOn.length} tracks (>=3, r18 baseline)`, tracksOn.length >= 3);

  // dual materializes under toggle OFF (keyless layer unaffected end-to-end)
  if (dualOff) {
    const vtt = await (await fetch(toLocal(dualOff.url), { signal: AbortSignal.timeout(30000) })).text();
    ck(`toggle OFF: dual materializes ${vtt.length}B with Korean secondary`, vtt.length > 2000 && /[\uac00-\ud7af]/.test(vtt));
  } else ck('toggle OFF: dual track URL present', false);

  // /stream cards under toggle OFF carry keyless tracks (merge gate removed)
  const streamOff = await (await fetch(`${BASE}/stream/movie/tt1375666.json?${Q_OFF}`, { signal: AbortSignal.timeout(90000) })).json();
  const cardsOff = streamOff.streams || [];
  let withSubs = 0;
  for (const s of cardsOff) if ((s.subtitles || []).length > 0) { withSubs++; break; }
  ck(`toggle OFF: /stream (${cardsOff.length} cards) still carry subtitle tracks`, cardsOff.length > 0 && withSubs > 0);

  // ── deployment identity + security ──
  const health = await (await fetch(`${BASE}/health`)).json();
  // Task 285b: version-agnostic per the r21 housekeeping rule (the suite pins
  // the CURRENT release line, not the historical 1.9.51 — the pin rotted and
  // failed on every later deploy while the contract stayed green).
  ck(`/health reports a 1.9.x version (got ${health.version})`, /^1\.9\.\d+$/.test(String(health.version)));

  const homeRes = await fetch(`${BASE}/`);
  const homeHeaders = homeRes.headers;
  ck('security: X-Content-Type-Options nosniff on /', homeHeaders.get('x-content-type-options') === 'nosniff');
  ck('security: Referrer-Policy set on /', Boolean(homeHeaders.get('referrer-policy')));
  ck('security: HSTS present on /', Boolean(homeHeaders.get('strict-transport-security')));
  ck('security: CSP frame-ancestors on /configure surface', /frame-ancestors 'self'/.test(String(homeHeaders.get('content-security-policy'))));
  ck('security: x-powered-by is GONE', homeHeaders.get('x-powered-by') === null);

  const jsRes = await fetch(`${BASE}/public/configure.js?v=227`, { headers: { 'Accept-Encoding': 'gzip' } });
  const jsBody = await jsRes.text();
  ck('served js: buster v=227 resolves', jsRes.status === 200);
  ck('perf: compression active (content-encoding gzip)', (jsRes.headers.get('content-encoding') || '') === 'gzip');
  ck('served js: the P0 setResumeLogin call is GONE from the SERVED bundle', !jsBody.includes('setResumeLogin(false)'));
  ck('served js: the new toggle copy is IN the served bundle', jsBody.includes('API-key providers on/off'));
  ck('served js: the keyless note replaced the stale blocker', jsBody.includes('sub-keys-note') && !jsBody.includes('sub-keys-warning'));

  const htmlRes = await fetch(`${BASE}/public/configure.html`);
  const htmlBody = await htmlRes.text();
  ck('served html: watchdog covers the empty-root crash class', htmlBody.includes('childElementCount === 0'));

  // /debug/subs is alive again (was "fetchUnifiedSubs is not defined")
  const dbg = await (await fetch(`${BASE}/debug/subs?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(60000) })).json();
  ck('/debug/subs no longer references the retired function', dbg.error !== 'fetchUnifiedSubs is not defined');
  ck(`/debug/subs probes the keyless layer (count=${dbg.count})`, Number.isFinite(dbg.count) && dbg.count >= 0);

  // movieblast registration — the extractor stage no longer drops it
  try {
    const mb = await (await fetch(`${BASE}/debug/source/movieblast`, { signal: AbortSignal.timeout(45000) })).json();
    ck(`movieblast /debug/source answers (${Array.isArray(mb.results) ? mb.results.length : 0} results, no registration crash)`, mb && !mb.error);
  } catch { ck('movieblast /debug/source answers', false); }
} catch (e) {
  fail++;
  console.log('  FAIL: e2e aborted:', e?.message || e);
  console.log(srvLog.slice(-30).join(''));
} finally {
  try { srv.kill('SIGKILL'); } catch { /* already gone */ }
}
console.log(`\nr19 LIVE e2e: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
