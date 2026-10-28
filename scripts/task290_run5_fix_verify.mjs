#!/usr/bin/env node
// Task 290 — run-5 FIX VERIFICATION (all confirmed findings' remediations).
// Pure-compute + real-module fixtures + one local file-DB boot (loopback only).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const require_ = createRequire(import.meta.url);

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}`); } };

// ── 1. payloadSid TDZ fix — handler fixture (real text, stubbed deps) ──
console.log('\n== 1. config-sid-verified-write-tzd-payloadsid ==');
{
  const fs = require_('node:fs');
  const src = fs.readFileSync('src/index.js', 'utf8');
  const start = src.indexOf("app.post('/api/config/:sid'");
  const end = src.indexOf("});", src.indexOf("res.json({ ok: true, sid: out.sid", start));
  const handlerText = src.slice(start, end + 4);
  ok(handlerText.includes('const payloadSid = configSync.normaliseSid(sid) || sid;'), 'payloadSid declared in handler');
  const declAt = handlerText.indexOf('const payloadSid');
  const useAt = handlerText.indexOf('getVersionSidOwner(payloadSid)');
  const authAt = handlerText.indexOf('if (authUuid || authPassword)');
  ok(declAt >= 0 && useAt > declAt && authAt > declAt, `declaration precedes BOTH the owner lookup and the auth block (decl=${declAt} auth=${authAt} use=${useAt})`);
  ok(!/const payloadSid[\s\S]*const payloadSid/.test(handlerText.slice(handlerText.indexOf('const payloadSid') + 20)), 'no duplicate declaration');
  // drive the handler: stub configSync/userStore, verify the r22 403 is REACHABLE now
  const res = () => ({ statusCode: 0, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  const makeDeps = (owner) => ({
    configSync: {
      normaliseSid: (s) => s,
      setConfig: (sid, payload, opts) => ({ ok: true, sid, verified: opts?.verified, owner: opts?.owner }),
      stats: () => ({ entries: 1 }),
    },
    userStore: {
      isUuid: () => true,
      enabled: () => true,
      verifyUserGetConfigAndHash: async () => ({ config: {}, passwordHash: 'h' }),
      getVersionSidOwner: async (sid) => owner,
      isAccountSegmentSidLike: () => false,
    },
    isAccountSegmentSid: () => false,
    isVersionSid: () => false, // the route body references isVersionSid(payloadSid) — stub it
  });
  async function drive(deps, body) {
    const cfg = { ...deps };
    let handler;
    const mod = { configSync: cfg.configSync, userStore: cfg.userStore, isAccountSegmentSid: cfg.isAccountSegmentSid, isVersionSid: cfg.isVersionSid, logger: { log() {}, error() {} }, ADDON_NAME: 'X' };
    // evaluate the handler with the stubs in scope (async-capable: AsyncFunction ctor)
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction('configSync', 'userStore', 'isAccountSegmentSid', 'isVersionSid', 'logger', 'ADDON_NAME', 'req', 'res',
      handlerText.replace("app.post('/api/config/:sid', ...configSidWriteTier, async (req, res) => {", 'return await (async (req, res) => {')
      + '})');
    handler = await fn(cfg.configSync, cfg.userStore, cfg.isAccountSegmentSid, cfg.isVersionSid, mod.logger, mod.ADDON_NAME);
    const r = res();
    await handler({ params: { sid: 'vtest1' }, body }, r);
    return r;
  }
  const body = { auth_uuid: '11111111-1111-1111-1111-111111111111', auth_password: 'pw', config: { a: 1 } };
  const r1 = await drive(makeDeps(null), body);
  ok((r1.statusCode === 0 || r1.statusCode === 200) && r1.body?.verified === true, `valid creds → 200 verified:true, owner lookup reached (got ${r1.statusCode} ${JSON.stringify(r1.body).slice(0, 70)})`);
  const r2 = await drive(makeDeps('22222222-2222-2222-2222-222222222222'), body);
  ok(r2.statusCode === 403, `foreign-owner sid → 403 (the r22 control is REACHABLE again) (got ${r2.statusCode})`);
  const r3 = await drive(makeDeps(null), { config: { a: 1 } });
  ok((r3.statusCode === 0 || r3.statusCode === 200) && r3.body?.verified === false, 'anonymous → 200 verified:false');
}

// ── 2. ares gate at the shared boundary ──
console.log('\n== 2. proxy-ares-reresolve-guard-paths-unthrottled ==');
{
  const src = require_('node:fs').readFileSync('src/index.js', 'utf8');
  const fnStart = src.indexOf('async function atlanticReresolve');
  const fnEnd = src.indexOf('\n}', src.indexOf('return url +', fnStart));
  const fn = src.slice(fnStart, fnEnd);
  ok(fn.includes('aresLimiter(req)'), 'aresLimiter call lives INSIDE atlanticReresolve (shared boundary)');
  const gateAt = fn.indexOf('aresLimiter(req)');
  const bailAt = fn.indexOf('if (!tmdbId) return null;');
  ok(gateAt > bailAt, 'gate sits after the non-ares bail checks (non-ares callers uncharged)');
  ok((src.match(/if \(aresLimiter\(req\)\)/g) || []).length === 0, 'no inline double-gate remains (old >=400 branch cleaned)');
  ok((src.match(/await atlanticReresolve\(req\)/g) || []).length >= 3, `every await call site rides the shared gate (found ${(src.match(/await atlanticReresolve\(req\)/g) || []).length} — the pin was 3; a later task added a 4th caller)`);
}

// ── 3. CT neutralizer at every relay exit ──
console.log('\n== 3. buffered-relay-html-content-type-unneutralized ==');
{
  const src = require_('node:fs').readFileSync('src/index.js', 'utf8');
  const calls = (src.match(/neutralizeHtmlRelay\(/g) || []).length;
  ok(calls >= 4, `shared neutralizer defined + applied (found ${calls} references, need def + 3 call sites)`);
  // behavior check of the same regex semantics standalone
  const RE = /text\/html|application\/xhtml/i;
  ok(RE.test('text/html; charset=utf-8') && RE.test('APPLICATION/XHTML+XML') && !RE.test('video/mp2t') && !RE.test('application/vnd.apple.mpegurl'), 'html-ish detection correct, media CTs untouched');
  ok(src.includes("res.setHeader('Content-Disposition', neut.disposition)"), 'attachment disposition applied with the neutralized CT');
}

// ── 4. SourceMonitor gate rework — real-module fixtures ──
console.log('\n== 4. sourcemonitor sticky bypass + name-only flag ==');
{
  const SM = await import('../src/utils/SourceMonitor.js').catch((e) => { console.log('  import fail:', e.message); return null; });
  ok(Boolean(SM?.probeSource), 'SourceMonitor exports probeSource');
  if (SM) {
    // NOTE: startSourceMonitor owns a module-level loop — drive the exported
    // probeSource directly with the runSweep selection semantics replicated
    // (sticky is now secondary-only; the gate logic under test is probeSource's).
    const mkSource = (name, fn) => ({ id: name, label: name, handleInternal: async () => fn() });
    const ctx = { hostUrl: new URL('https://source-monitor.local'), id: 'monitor', ip: '', config: { multi: 'on', en: 'on' } };
    // fixture A: static source (identical name+path across titles) — flagged on cross-title, PERSISTS across a same-title re-probe
    const statik = mkSource('fx-static', () => [{ name: 'Movie HD', url: 'https://cdn.example/same/seg.m3u8' }]);
    const probes = [
      { raw: 'tt111', label: 'Title A', tmdb: 11 },
      { raw: 'tt222', label: 'Title B', tmdb: 22 },
      { raw: 'tt111', label: 'Title A', tmdb: 11 }, // sticky-style re-probe of a stored title
      { raw: 'tt333', label: 'Title C', tmdb: 33 },
    ];
    const states = [];
    for (const p of probes) {
      await SM.probeSource(statik, p);
      states.push(SM.getMonitorStatus().providers['fx-static']?.staticContent);
    }
    ok(states[1] === true, `static source flagged on first cross-title pair (states=${states.join(',')})`);
    ok(states[2] === true, `same-title re-probe does NOT clear the flag (sticky class killed) (states=${states.join(',')})`);
    ok(states[3] === true, 'third identical title keeps the flag (map holds all pairs)');
    // fixture B: generic-label per-title-URL provider — NEVER flagged (name-only OR dead)
    const generic = mkSource('fx-generic', () => [{ name: 'HD Stream', url: `https://cdn.example/file/${Math.random().toString(36).slice(2, 7)}/x.m3u8` }]);
    for (const p of probes.slice(0, 3)) await SM.probeSource(generic, p);
    ok(SM.getMonitorStatus().providers['fx-generic']?.staticContent === false, 'generic-label per-title-URL provider never flagged (AND semantics)');
    ok(SM.getMonitorStatus().providers['fx-generic']?.status === 'up', 'and stays UP in rounds');
    // fixture C: healthy per-title provider — never flagged, stays up
    const healthy = mkSource('fx-healthy', () => [{ name: `Title ${Math.random().toString(36).slice(2, 6)}`, url: `https://cdn.example/${Math.random().toString(36).slice(2, 7)}/seg.m3u8` }]);
    for (const p of probes) await SM.probeSource(healthy, p);
    const hs = SM.getMonitorStatus().providers['fx-healthy'];
    ok(hs?.staticContent === false && hs?.status === 'up', 'healthy per-title provider unaffected');
    // fixture D: recovery — a flagged source whose later probe proves variety clears
    let mode = 'static';
    const recovering = mkSource('fx-recover', () => (mode === 'static' ? [{ name: 'Same HD', url: 'https://cdn.example/fixed/x.m3u8' }] : [{ name: `Var ${Math.random().toString(36).slice(2, 6)}`, url: `https://cdn.example/v/${Math.random().toString(36).slice(2, 7)}.m3u8` }]));
    await SM.probeSource(recovering, probes[0]);
    await SM.probeSource(recovering, probes[1]);
    ok(SM.getMonitorStatus().providers['fx-recover']?.staticContent === true, 'recover fixture: flagged after cross-title pair');
    mode = 'varied';
    await SM.probeSource(recovering, probes[3]);
    ok(SM.getMonitorStatus().providers['fx-recover']?.staticContent === false, 'flag auto-clears on the first probe that proves per-title variety');
  }
}

// ── 5. EgressWatch redaction shapes ──
console.log('\n== 5. egresswatch-egress-ip-health-debug-disclosure ==');
{
  const fs = require_('node:fs');
  const src = fs.readFileSync('src/utils/EgressWatch.js', 'utf8');
  ok(src.includes('ipSet: Boolean(state.ip.current)'), 'summary carries ipSet boolean, not the IP value');
  ok(!/ip: state\.ip\.current/.test(src), 'summary no longer serves the raw IP');
  ok(src.includes('set: Boolean(state.ip.current)'), 'info surface carries set boolean');
  ok(/changes: state\.ip\.changes\.map\(\(ch\) => \(\{ at: ch\.at, rotated: true \}\)\)/.test(src), 'rotation history values stripped (booleans only)');
  ok(src.includes("out.ip = { ...out.ip, ip: out.ip.ip ? true : false }"), 'per-cycle probe IPs redacted to booleans');
  ok(src.includes('acermovies canary REMOVED'), 'acer upstream canary stays REMOVED (source removed by user request — the old logTail producer is gone)');
  const EW = await import('../src/utils/EgressWatch.js');
  ok(JSON.stringify(EW.getEgressWatchSummary()) === '{"enabled":false}' || typeof EW.getEgressWatchSummary() === 'object', 'summary callable (disabled shape before boot)');
}

// ── 6. durable cap — source markers + threshold semantics (Task 383 revision) ──
// (dynamic 413 probe is owner-side prod verify — this sandbox's libsql driver
// is the documented r23/r24 rot: DATABASE_URL=file: boots with "sql driver
// unavailable", so /save 503s before the cap is reachable)
// Task 383 (unlimited-templates law): the gate is the COMPRESSED durable
// bytes — userStore.encodeConfigBlob, the exact codec the Turso row stores —
// replacing the raw 64KB gates. Dense multi-MB template text passes
// (compresses 10-50×); incompressible fill stays bounded.
console.log('\n== 6. config-save-config-row-uncapped-storage-fill ==');
{
  const src = require_('node:fs').readFileSync('src/index.js', 'utf8');
  const gates = (src.match(/if \(durableConfigTooLarge\(/g) || []).length;
  ok(gates === 4 && src.includes('function durableConfigTooLarge(configObj)'), `compressed durable gate: all 4 durable writers (create/save/update/library): ${gates}`);
  ok(!/> 64 \* 1024/.test(src), 'no raw 64KB byte gate remains (Task 383 revision — compressed metric replaces it)');
  ok(src.includes('MAX_DURABLE_CONFIG_BYTES'), 'userStore.MAX_DURABLE_CONFIG_BYTES is the ceiling source');
  const saveAt = src.indexOf("app.post('/api/config/save'");
  const capAt = src.indexOf('durableConfigTooLarge(configWithTimestamp)', saveAt);
  const shapedAt = src.indexOf('normalizeLocalVersionsForEmbed(config.local_versions)', capAt);
  const savedAt = src.indexOf('await userStore.saveUserConfig', capAt);
  ok(capAt > saveAt && capAt < shapedAt && capAt < savedAt, 'save cap sits BEFORE shaping + durable write (rejected before any byte lands)');
  const setOuts = (src.match(/if \(setOut && setOut\.ok === false\)/g) || []).length;
  ok(setOuts >= 1, `setConfig rejection honored (found ${setOuts} honor sites — was silently ignored)`);
  // threshold semantics on the REAL metric (the store's own gzip codec):
  // dense template text compresses far under the ceiling; incompressible
  // bytes exceed it.
  const { encodeConfigBlob, MAX_DURABLE_CONFIG_BYTES } = require_('../src/utils/userStore.cjs');
  const dense = { formatter_description: '🎬🔥📌 {stream.title} '.repeat(130 * 1024) }; // ~1.8MB dense text
  const denseBytes = encodeConfigBlob(JSON.stringify(dense)).length;
  ok(denseBytes <= MAX_DURABLE_CONFIG_BYTES, `dense ~1.8MB template compresses under the ceiling (${denseBytes} bytes ≤ ${MAX_DURABLE_CONFIG_BYTES})`);
  // base64-of-random ≈ 6 bits/char — JSON-legal and near-incompressible (hex
  // would re-compress ~2:1 and false-fail this check)
  const junk = Buffer.from(require_('node:crypto').randomBytes(900 * 1024)).toString('base64');
  const junkBytes = encodeConfigBlob(JSON.stringify({ blob: junk })).length;
  ok(junkBytes > MAX_DURABLE_CONFIG_BYTES, `incompressible 1.2MB payload exceeds the ceiling (${junkBytes} bytes)`);
}

// ── 7. PoW parity incl. the two-block window ──
console.log('\n== 7. mapple-pow-midstate-nonce-straddle-underhash ==');
{
  // Task 383: mapple.cjs no longer exists in the tree (source retired) —
  // the PoW section SKIPs honestly instead of crashing the whole suite.
  if (!require_('node:fs').existsSync('src/nuvio/mapple.cjs')) {
    console.log('  SKIP mapple PoW (src/nuvio/mapple.cjs removed from the tree)');
  } else {
  const { solveProofOfWork } = require_('../src/nuvio/mapple.cjs');
  const crypto = require_('node:crypto');
  const bits = (nonce, ch) => {
    const h = crypto.createHash('sha256').update(ch + nonce).digest();
    let b = 0;
    for (const byte of h) { if (byte === 0) { b += 8; continue; } b += Math.clz32(byte) - 24; break; }
    return b;
  };
  let v = 0, n = 0;
  for (const L of [36, 50, 53, 56, 59, 60, 63, 64, 80]) {
    const ch = 'k'.repeat(L);
    const nonce = solveProofOfWork(ch, 12, 6000);
    if (nonce === null) continue; // deadline is honest
    bits(nonce, ch) >= 12 ? v++ : n++;
  }
  ok(n === 0 && v >= 7, `every returned nonce verifies against real sha256 (${v} verified, ${n} failed)`);
  }
}

// ── 8. Animo bounded reads + source markers ──
console.log('\n== 8. animo-gsget-unbounded-upstream-body-buffer ==');
{
  const fs = require_('node:fs');
  const src = fs.readFileSync('src/source/Animo.js', 'utf8');
  ok(!src.includes("gotScraping.get(url"), 'no uncapped gotScraping.get remains in the Animo chain helpers');
  ok((src.match(/boundedGotBuffer\(/g) || []).length >= 2, 'gsGet + gsGetWithJar ride boundedGotBuffer (12MB counting-destroyer)');
  ok(src.includes("createRequire(import.meta.url)('../utils/bounded-read.cjs')"), 'bounded-read doctrine imported');
  const mod = await import('../src/source/Animo.js');
  ok(typeof mod.Animo === 'function', 'Animo module still loads');
}

console.log(`\nTASK290 FIX-VERIFY: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
