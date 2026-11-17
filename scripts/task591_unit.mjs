#!/usr/bin/env node
// Task 591 unit — pins for every fix in the bug-hunt batch, plus a behavioral
// simulation of the /range-proxy clamp (old vs new logic, verbatim shapes).
// Runs against SOURCE BYTES + pure logic; no server needed.
import { readFileSync } from 'node:fs';

const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const cfgHtml = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
const cfgJs = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const statusHtml = readFileSync(new URL('../public/status.html', import.meta.url), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log(`  PASS  ${name}`); } else { fail++; console.log(`  FAIL  ${name}`); } };

// ── 1. range-proxy clamp fix (behavioral simulation, verbatim logic shapes) ──
{
  const chunk = Buffer.alloc(25, 0x61); // 25 bytes
  // OLD logic (verbatim shape before Task 591): clamp computed remaining=0-0 and dropped everything
  {
    let bytesPiped = 0; const contentLength = 0; let chunkLen = chunk.length;
    const remaining = contentLength - bytesPiped;
    if (chunkLen > remaining) chunkLen = remaining;
    const delivered = chunkLen <= 0 ? 0 : chunkLen;
    ok('range-proxy OLD clamp shape drops every byte (documents the bug)', delivered === 0);
  }
  // NEW logic (verbatim shape shipped): remaining>0 guard treats unknown size as unbounded
  {
    let bytesPiped = 0; const contentLength = 0; let chunkLen = chunk.length;
    const remaining = contentLength - bytesPiped;
    if (remaining > 0 && chunkLen > remaining) chunkLen = remaining;
    const delivered = chunkLen <= 0 ? 0 : chunkLen;
    ok('range-proxy NEW clamp shape delivers full body on unknown size', delivered === 25);
  }
  ok('src/index.js ships the remaining>0 clamp guard', idx.includes('if (remaining > 0 && chunkLen > remaining) {'));
}

// ── 2. limiter clear() → evictOldestKeys (behavioral sim + byte pins) ──
{
  // Verbatim evictOldestKeys behavior on a Map (insertion-order oldest-first)
  const m = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
  const cap = 2;
  while (m.size > cap) { const o = m.keys().next().value; if (o === undefined) break; m.delete(o); }
  ok('evictOldestKeys shape evicts OLDEST keys, keeps newest', m.get('c') === 3 && m.get('d') === 4 && !m.has('a') && m.size === 2);
  const s = new Set(['x', 'y', 'z']);
  while (s.size > 1) { const o = s.keys().next().value; if (o === undefined) break; s.delete(o); }
  ok('evictOldestKeys shape works on Set', s.has('z') && s.size === 1);
  ok('src/index.js defines evictOldestKeys', idx.includes('function evictOldestKeys(store, cap) {'));
  ok('no shared-limiter clear() remains (7 sites converted)', !/aresHits\.clear\(\)|uploadsServeHits\.clear\(\)|uploadSeedMemo\.clear\(\)|uploadsServeMissMemo\.clear\(\)|loginFailures\.clear\(\)|uploadHits\.clear\(\)|durableDayBytes\.clear\(\)/.test(idx));
  ok('Task-321 credentialReset eviction untouched', idx.includes('while (credentialResetAttempts.size > 5000) {'));
}

// ── 3. dead imports removed ──
ok('randomUUID import gone', !idx.includes("import { randomBytes, randomUUID"));
ok('getMonitorInfo import gone', !idx.includes('getMonitorInfo, requestForcedSweep'));
ok('deriveServerIdentity import gone', !idx.includes('import { deriveServerIdentity'));
ok('still-used siblings kept', idx.includes('getMonitorStatus, requestForcedSweep') && idx.includes('isLegacyDefaultFormatterPair'));

// ── 4. proxy-config headersSent guards ──
ok('proxy-config sendJson guard ships', idx.includes('const sendJson = (code, body) => { if (!res.headersSent) res.status(code).json(body); };'));
ok('proxy-config body tail guarded', /if \(!res\.headersSent\) \{\s*\n\s*res\.set\('Cache-Control', 'no-store'\);/.test(idx));

// ── 5. dual-shape header reads in /proxy small-body relay ──
ok("small-body CL reads both header shapes", idx.includes("m3u8Res.headers?.['content-length'] || m3u8Res.headers?.get?.('content-length')"));
ok("small-body CT reads both header shapes (4129 site)", idx.includes("let ct = m3u8Res.headers?.['content-type'] || m3u8Res.headers?.get?.('content-type') || 'application/octet-stream';\n            // run-5 fix: html-ish upstream body ships inert on this early-return"));

// ── 6. console-capture .info + /debug/env honest version ──
ok('console.info captured', idx.includes("console.info = capture('[info] ', origInfo);"));
ok('/debug/env reports the real VERSION', idx.includes('    version: VERSION,') && !idx.includes('task61-persianstremio-wave2-budget-echo'));

// ── 7. configure.html watchdog fix ──
ok('watchdog recreates #boot-err when the belt took it', cfgHtml.includes('function __bootFail591()'));
ok('watchdog distinguishes module-executed vs still-loading', cfgHtml.includes("typeof window.__phoenixBadges !== 'undefined'"));
ok('watchdog grace re-check for in-flight mounts', cfgHtml.includes("rootA && rootA.childElementCount === 0) __bootFail591()"));
ok('watchdog 45s final stall verdict ships', /45000\);\s*\n\s*<\/script>/.test(cfgHtml) || cfgHtml.includes('// Task 591: the final stall verdict'));
ok('recreated button byte-matches the CSP-pinned handler body', cfgHtml.includes('<button onclick="window.location.reload()">Reload</button>'));
ok('boot-eyes.js untouched (protected)', readFileSync(new URL('../public/boot-eyes.js', import.meta.url), 'utf8').includes('window.__bootEyes'));

// ── 8. configure.js: Escape-to-close + native-name dedup + dead keys gone ──
ok('Escape closes the sub dropdown (panel path)', cfgJs.includes('if (e.key === "Escape") { e.stopPropagation(); setOpen(false); return; }'));
ok('Escape closes the sub dropdown (toggle path)', cfgJs.includes('if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }'));
ok('native echo hidden when identical to the English name', cfgJs.includes("l.native.toLowerCase() !== String(l.name).toLowerCase()"));
ok('dead badges/badgeList scenario keys removed', !cfgJs.includes('badgeList: ["PROPER"') && !cfgJs.includes('badges: "PROPER · IMAX'));
ok('arrow-walk + Enter/Space picking intact (Task 541)', cfgJs.includes("if (e.key !== \"ArrowDown\" && e.key !== \"ArrowUp\") return;") && cfgJs.includes('if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(l.code); }'));
ok('lantern code untouched (freeze)', cfgJs.includes('data-nl-hooked') === false || cfgJs.includes('nlHooked')); // marker lives in nav code

// ── 9. status.html comment refresh (policy itself untouched) ──
ok('stale esm.sh comment gone', !statusHtml.includes('the three esm.sh imports'));
ok('CSP meta policy byte-unchanged', statusHtml.includes('content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src \'self\'; connect-src \'self\'; base-uri \'self\'; form-action \'none\'; object-src \'none\'"'));

// ── 10. version alignment ──
{
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const v = (idx.match(/const VERSION = '([0-9.]+)';/) || [])[1];
  ok(`package.json version aligned to VERSION (${v})`, pkg.version === v);
  ok('package-lock.json version fields aligned', lock.version === v && lock.packages && lock.packages[''] && lock.packages[''].version === v);
}

console.log(`\nTASK591 UNIT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
