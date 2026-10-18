// Task 285 r15 unit — user orders (verbatim):
//   "Remove this welcome back texts, just do same like before no unwanted
//    texts and speeches." (img_5176)
//   "Also fix this too many rest attempts try again while i just tried for
//    first time. Fix this issue"
//   "I have already add the credential reset key as you gave me earlier."
//
//   1. WELCOME-BACK HINT REMOVED (client): the r14 reload-resume prompt
//      renders the SAME plain login dialog as the manual one — the hint
//      paragraph and its resumeLogin state are gone; the prefill/focus/
//      dismissable behavior stays.
//   2. RESET THROTTLE KEYING (server): the credential-reset limiter's bucket
//      key moves from req.ip (the shared internal proxy hop with trust proxy
//      off — one GLOBAL bucket for every user, which 429'd the user's FIRST
//      attempt) to the Task-254 xffClientKey walker (real client IP).
//   3. Limiter semantics UNCHANGED (behavioral): 10/15min, per-key isolation,
//      expiry, blocked calls do not extend the window.
//   4. xffClientKey BEHAVIORAL: right-to-left walk, private/infra skipped,
//      leftmost spoof never wins, garbage falls back to req.ip.
//   5. Busters + VERSION + diff scope.
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const clientSrc = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const htmlSrc = fs.readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

// Brace-counting extractor for `function name(` declarations (r12 pattern).
const grabFn = (src, name, file) => {
  const raw = src.indexOf(`function ${name}(`);
  if (raw < 0) throw new Error(`${name} not found in ${file}`);
  let i = src.indexOf('{', raw), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(raw, i + 1); }
  }
  throw new Error(`${name}: unbalanced braces in ${file}`);
};
// Same for `const name = (...) => {` arrows (xffClientKey is an arrow).
const grabArrow = (src, name, file) => {
  const raw = src.indexOf(`const ${name} = `);
  if (raw < 0) throw new Error(`${name} not found in ${file}`);
  let i = src.indexOf('{', raw), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(raw, i + 1); }
  }
  throw new Error(`${name}: unbalanced braces in ${file}`);
};

// ── 1. WELCOME-BACK HINT REMOVED (client) ──
check(!clientSrc.includes('Welcome back — this browser last saved configuration'), 'client: the "Welcome back —…" hint string is GONE');
check(!clientSrc.includes('resumeLogin'), 'client: the resumeLogin state (hint-only) is GONE');
check(clientSrc.includes('phoenix-last-account'), 'client: session resume still records LS.lastAccount');
check(clientSrc.includes('lastAccount: "phoenix-last-account"'), 'client: the last-account pointer key still exists (r30: sign-out cleanup target, auto-resume reader removed)');
{
  // Task 285 r18 (user order): the r14 session-resume AUTO-PROMPT is REMOVED —
  // a plain URL open must land on the fresh default configuration; the login
  // prompt exists ONLY on a uuid gear deep link (urlConfigUuid → openLogin).
  check(!clientSrc.includes('resumePromptedRef'), 'client: the r14 session-resume auto-prompt effect is REMOVED (r18 login-gate scope)');
  check(clientSrc.includes('LOGIN GATE SCOPE'), 'client: the r18 login-gate-scope marker is present (resume auto-prompt removed; only the uuid deep link prompts)');
  check(clientSrc.includes('if (!urlConfigUuid || urlLoginPromptedRef.current || !sourcesReady) return;'), 'client: the uuid deep-link login gate (greyed uuid) is the ONLY auto-prompt');
}
check(clientSrc.includes('"Enter your UUID and password to load your saved configuration."'), 'client: the plain manual-login copy is the ONLY dialog intro (same as before)');
check(clientSrc.includes('Forgot password?'), 'client: "Forgot password?" recovery link intact');

// ── 2. RESET THROTTLE KEYING (server) ──
const OLD_IP = "const ip = req.ip || req.socket?.remoteAddress || 'unknown';";
const NEW_IP = 'const ip = xffClientKey(req);';
check(!indexSrc.includes(OLD_IP), 'server: the req.ip bucket key is GONE from every reset-path route');
// r19: the upload limiter + the account-family tiers also use xffClientKey
// now — the pin becomes a FLOOR (≥3) instead of an exact count.
check((indexSrc.match(new RegExp(NEW_IP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length >= 3,
  'server: all THREE limiter call sites (reset/verify/security-email) key on xffClientKey');
check((indexSrc.match(/if \(!credentialResetRateLimit\(ip\)\) \{/g) || []).length === 3, 'server: the three routes still gate on the shared throttle');
check(indexSrc.includes('const xffClientKey = (req) =>'), 'server: the Task-254 xffClientKey walker is present');
check(indexSrc.includes('return req.ip || \'unknown\';'), 'server: xffClientKey keeps the req.ip fallback for garbage/all-private chains');

// ── 3. Limiter semantics UNCHANGED (behavioral, r12 harness) ──
const limiterFn = grabFn(indexSrc, 'credentialResetRateLimit', 'index.js');
{
  const fixedNow = 1_700_000_000_000;
  const rate = new Function('credentialResetAttempts', 'CREDENTIAL_RESET_WINDOW_MS', 'CREDENTIAL_RESET_MAX_ATTEMPTS', `"use strict"; return (${limiterFn});`)(new Map(), 15 * 60 * 1000, 10);
  let allowed = 0, blocked = 0;
  for (let i = 0; i < 12; i++) { if (rate('1.2.3.4', fixedNow)) allowed++; else blocked++; }
  check(allowed === 10 && blocked === 2, 'throttle: 10 attempts per window, the rest 429');
  check(rate('5.6.7.8', fixedNow) === true, 'throttle: a different client key is unaffected');
  // Blocked calls must NOT extend the window (no lockout spiral).
  for (let i = 0; i < 20; i++) rate('1.2.3.4', fixedNow + 60_000); // blocked retries at +1min
  check(rate('1.2.3.4', fixedNow + 15 * 60_000 + 1) === true, 'throttle: blocked retries do not extend the window (expiry at 15min unblocks)');
}

// ── 4. xffClientKey BEHAVIORAL (stubs for the egress-guard helpers) ──
const xffFn = grabArrow(indexSrc, 'xffClientKey', 'index.js');
{
  const isPrivateHost = (h) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(h) || h === '::1' || h === 'localhost';
  const canonicalizeHost = (h) => String(h).toLowerCase();
  const arrowBody = xffFn.slice(xffFn.indexOf('=') + 1).trim().replace(/;$/, '');
  const walker = new Function('isPrivateHost', 'canonicalizeHost', `"use strict"; return (${arrowBody});`)(isPrivateHost, canonicalizeHost);
  const req = (xff, ip) => ({ headers: xff == null ? {} : { 'x-forwarded-for': xff }, ip });
  // The measured Task-254 shape: spoof, real client, CF edge, internal hop →
  // lands on the CF edge node (infrastructure, not attacker input).
  check(walker(req('6.6.6.6,47.57.242.119, 172.68.175.47, 10.24.242.28', '10.24.242.28')) === '172.68.175.47',
    'xff: measured 4-hop chain → CF edge node (right-walk, private skipped)');
  // No CF hop (plain Render edge): the REAL client IP.
  check(walker(req('8.8.4.4, 10.1.2.3', '10.1.2.3')) === '8.8.4.4', 'xff: plain edge chain → real client IP');
  // The old req.ip key collapsed BOTH of the above into ONE bucket — the r15 defect.
  check(walker(req('9.9.9.9, 5.5.5.5, 10.0.0.1', '10.0.0.1')) === '5.5.5.5', 'xff: leftmost spoof never wins (rotation-resistant)');
  check(walker(req('8.8.8.8:993, 10.0.0.1', '10.0.0.1')) === '8.8.8.8', 'xff: v4:port entries are stripped');
  check(walker(req('10.0.0.1, not-an-ip', '10.9.9.9')) === '10.9.9.9', 'xff: all-private/garbage chain → req.ip fallback');
  check(walker(req(null, '10.9.9.9')) === '10.9.9.9', 'xff: no XFF header → req.ip fallback');
  // Different real clients now get DIFFERENT buckets (the fix itself).
  const a = walker(req('1.1.1.1, 10.0.0.1', '10.0.0.1'));
  const b = walker(req('2.2.2.2, 10.0.0.1', '10.0.0.1'));
  check(a === '1.1.1.1' && b === '2.2.2.2' && a !== b, 'xff: two clients behind the same edge hop get SEPARATE buckets (the r15 fix)');
}

// ── 5. Busters + VERSION + r12/r13/r14 regression markers ──
check(/configure.css\?v=\d+/.test(htmlSrc), 'busters: css buster present (buster-generic per r20 rule)');
// r21: version-agnostic pins (r20 rule — stale exact pins fail every future release)
check(/\/public\/configure\.js\?v=\d+/.test(htmlSrc), 'busters: js v=<N> present (version-agnostic)');
check(/const VERSION = '1\.9\.\d+';/.test(indexSrc), 'version: 1.9.x present (version-agnostic)');
check(clientSrc.includes('Email Address (optional)'), 'r13 intact: optional security email at signup');
check(indexSrc.includes("const CREDENTIAL_RESET_VERIFY_ERROR = 'Email address not verified with your added security email address.';"), 'r13 intact: exact mismatch error text (server constant; the client renders the server error)');
check(clientSrc.includes('"Security Email"') && clientSrc.includes('/api/account/security-email'), 'r14 intact: Account-tab Security Email card');
check(!clientSrc.includes('← Change email'), 'r14 intact: change-email escape hatch still GONE');
check(clientSrc.includes('/status?embed=1&theme='), 'r14 intact: status embed mode');
check(indexSrc.includes("app.post('/api/credential/reset'") && indexSrc.includes("app.post('/api/credential/reset/verify'"), 'r12/r13 intact: reset + verify routes present');

// ── 6. Diff scope vs d79653f — r19 note: the freeze list grew with the
// r16–r19 rounds (keyless layers, security audit, subtitle hardening,
// dead-code sweep). The pin now asserts the CURRENT expected set; anything
// ADDED beyond it in a future round should be examined, not silenced.
// r24 additions (examined): public/configure.css (Themes look layer),
// src/utils/SourceMonitor.js (static-content fingerprints) and
// src/utils/streamCacheStore.cjs (durable-cache row ceiling + TTL cap) — all user-ordered.
const diffStat = execSync('git diff --name-only d79653f -- .', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
  .trim().split('\n').filter(Boolean).sort();
const appDiff = diffStat.filter((f) => !f.startsWith('scripts/') && fs.existsSync(new URL('../' + f, import.meta.url).pathname)); // r19: deleted files (dead-code sweep) are no longer part of the shipped scope
const R19_EXPECTED_SCOPE = [".gitignore", "memory.md", "package-lock.json", "package.json", "public/configure.css", "public/configure.html", "public/configure.js", "public/logo.png", "public/status.html", "public/vendor/BUSTER.md", "public/vendor/react-dom-client.mjs", "public/vendor/react-dom.mjs", "public/vendor/react.mjs", "public/vendor/scheduler.mjs", "rules.md", "src/extractor/AnimeDirect.js", "src/extractor/ExtractorRegistry.js", "src/extractor/HubCloud.js", "src/extractor/HubExtractor.js", "src/extractor/SuperVideo.js", "src/index.js", "src/nuvio/4khdhub_one.cjs", "src/nuvio/atlantic.cjs", "src/nuvio/mapple.cjs", "src/source/AnimeLover.js", "src/source/Animo.js", "src/source/CineLite.js", "src/source/CineWave.js", "src/source/Gogo.js", "src/source/Mapple.js", "src/source/NikaStream.js", "src/source/index.js", "src/utils/Fetcher.js", "src/utils/SourceMonitor.js", "src/utils/StreamResolver.js", "src/utils/addonConfig.cjs", "src/utils/cf-fetch.cjs", "src/utils/configSync.cjs", "src/utils/formatter.cjs", "src/utils/metaProbe.js", "src/utils/opensubtitlesXmlRpc.cjs", "src/utils/sourceRegistry.cjs", "src/utils/sqlPool.cjs", "src/utils/streamCacheStore.cjs", "src/utils/streamGate.cjs", "src/utils/subSanitize.cjs", "src/utils/subtitleProviders.js", "src/utils/subtitleText.js", "src/utils/userStore.cjs", "worklog.md"];
check(JSON.stringify(appDiff) === JSON.stringify(R19_EXPECTED_SCOPE),
  `app diff scope: r19 expected set (got: ${appDiff.join(', ')})`);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
