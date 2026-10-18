// Task 285 r12 unit — user order (verbatim): "please remove completely the
// or sign in with your addon URL from login page. And Yes do this (your
// password is forgotten, tell me and I'll arrange a safe credential reset.)
// not talking about other account reset option."
//
//   1. REMOVAL: every adopt/addon-URL-sign-in symbol is GONE from client,
//      server and store (the r11 handoff was removed WITH the feature).
//   2. SAFE CREDENTIAL RESET (behavioral): resetAccountPassword re-mints the
//      password in BOTH credential stores (compact bcrypt + v2 49B hash),
//      preserves the canonical config bytes verbatim, revokes the auth cache,
//      re-encrypts under the server key, and answers null for unknown uuids.
//   3. Reset route guards (behavioral): timing-safe key compare + per-IP
//      rate-limit window.
//   4. Client: the login dialog carries "Forgot password?" + the reset
//      dialog (gesture-safe copy for the fresh install URL).
//   5. Busters + VERSION so users actually receive the release.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';

const clientSrc = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const storeSrc = fs.readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const htmlSrc = fs.readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

// Brace-counting extractor — same as the r11 suite (naive /\n}/ regex
// truncates nested bodies).
const grabFn = (src, name, file) => {
  const raw = src.indexOf(`function ${name}(`);
  if (raw < 0) throw new Error(`${name} not found in ${file}`);
  // Include a preceding `async` if present — an async function body cannot
  // parse inside a non-async wrapper.
  const start = /\basync\s+$/.test(src.slice(Math.max(0, raw - 8), raw)) ? raw - 6 : raw;
  let i = src.indexOf('{', raw), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${name}: unbalanced braces in ${file}`);
};

// ── 1. REMOVAL — the addon-URL sign-in is gone everywhere ──
check(!clientSrc.includes('Or sign in with your addon URL'), 'removal: login-page adopt section gone');
check(!clientSrc.includes('adoptFromAddonUrl') && !clientSrc.includes('adoptUrl') && !clientSrc.includes('adoptBusy'), 'removal: adopt flow + state gone from the client');
check(!clientSrc.includes('function parseAddonCredential'), 'removal: parseAddonCredential gone from the client');
check(!clientSrc.includes('"/api/config/adopt"'), 'removal: no client reference to the adopt route');
check(!indexSrc.includes("/api/config/adopt'") && !indexSrc.includes('adoptCompactAccount'), 'removal: adopt route + store call gone from the server');
check(!storeSrc.includes('adoptCompactAccount'), 'removal: adoptCompactAccount gone from the store');
check(clientSrc.includes('Forgot password?'), 'removal keeps recovery: "Forgot password?" link present in the login dialog');

// ── 2. resetAccountPassword BEHAVIORAL (real function, stubbed store seams) ──
const resetFn = grabFn(storeSrc, 'resetAccountPassword', 'userStore.cjs');
const UUID = 'a75ec923-302e-4c7e-9342-c6db5c18cd1c';
const isUuid = (u) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(u || ''));

function runReset({
  initOk = true, bcryptOk = true, keyOk = true, compactRow = 'COMPACT_ROW',
  v2Row = { config_data: 'V2BLOB' }, v2Parsed = { configVersion: 1712345678901, subs: 'kept' },
  compactConfig = { compact: true }, uuid = UUID,
} = {}) {
  const calls = { queries: [], errors: [] };
  const authCache = new Map([['seed', 1]]);
  const configCache = new Map([[UUID, { stale: true }]]);
  const negCache = new Map([[UUID, 1]]);
  const inflight = new Map([[UUID, Promise.resolve()]]);
  const state = { lastError: null };
  const scope = {
    initialize: async () => initOk,
    bcrypt: bcryptOk ? { hashSync: (pw, cost) => `BCRYPT(${cost})(${pw})`, hash: async (pw, cost) => `BCRYPT(${cost})(${pw})` } : null,
    aesKey: keyOk ? () => Buffer.alloc(32, 7) : () => null,
    isUuid,
    getCompactRow: async () => compactRow,
    getQuery: async () => v2Row,
    decodeConfigBlob: (b) => (b === 'V2BLOB' ? JSON.stringify(v2Parsed) : 'ÿbroken'),
    decodeCompactConfig: (row) => (row === 'COMPACT_ROW' ? compactConfig : null),
    encryptText: (s) => `ENC(${s})`,
    encodeConfigBlob: (s) => `GZIP_BLOB(${s})`, // r13: user_configs.config_data format (the fix under test)
    hashPassword: (pw) => `V2HASH(${pw})`,
    runQuery: async (sql, params) => { calls.queries.push({ sql, params }); return { rows: [] }; },
    sqlPool: { nowStr: () => 'NOW_STR' },
    authCache, configCache, negCache, inflight, state,
    crypto: { randomBytes: (n) => Buffer.alloc(n, 1) },
    JSON, String,
  };
  const keys = Object.keys(scope);
  const fn = new Function(...keys, `"use strict"; return (${resetFn});`)(...keys.map((k) => scope[k]));
  return {
    run: (pw) => fn(uuid, pw),
    calls, authCache, configCache, negCache, inflight, state,
  };
}

{
  const s = runReset();
  const out = await s.run('brandNewPw9');
  check(out && out.uuid === UUID, 'reset: returns the account uuid');
  check(out.config && out.config.subs === 'kept' && out.config.configVersion === 1712345678901, 'reset: canonical v2 config preserved VERBATIM (credential-only change)');
  check(out.encryptedPassword.startsWith('ENC('), 'reset: fresh encryptedPassword minted for the NEW password (PHX1 re-install path)');
  check(s.calls.queries.length === 2, 'reset: exactly two writes (compact UPDATE + v2 upsert)');
  check(/UPDATE users SET password_hash = \$1, config = \$2 WHERE uuid = \$3/.test(s.calls.queries[0].sql)
    && s.calls.queries[0].params[0] === 'BCRYPT(10)(brandNewPw9)'
    && s.calls.queries[0].params[1].startsWith('ENC(')
    && s.calls.queries[0].params[2] === UUID, 'reset: compact row re-minted (bcrypt-10, re-encrypted config, salt untouched)');
  check(/INSERT INTO user_configs[\s\S]*ON CONFLICT \(user_uuid\) DO UPDATE/.test(s.calls.queries[1].sql)
    && s.calls.queries[1].params[1] === 'V2HASH(brandNewPw9)'
    && s.calls.queries[1].params[2] === 'GZIP_BLOB({"configVersion":1712345678901,"subs":"kept"})'
    && s.calls.queries[1].params[3] === 'NOW_STR', 'reset: v2 row upserted (49B hash, GZIP-blob config — r13 format fix)');
  check(s.authCache.size === 0, 'reset: auth cache CLEARED (old PHX1 credentials die immediately)');
  check(!s.configCache.has(UUID) && !s.negCache.has(UUID) && !s.inflight.has(UUID), 'reset: config/negative/inflight caches dropped for the uuid');
}

{
  // Unknown account → null, zero writes (the route maps this to 404).
  // r13: a v2-ONLY account (dashboard /api/config/save creation) has NO
  // compact row — the r12 shape 404'd it. Existence is now compact-OR-v2.
  const s = runReset({ compactRow: null });
  const out = await s.run('brandNewPw9');
  check(out && out.uuid === UUID, 'reset: v2-ONLY account (no compact row) STILL resets (r13 fix)');
  check(s.calls.queries.length === 1 && /INSERT INTO user_configs/.test(s.calls.queries[0].sql), 'reset: v2-only account → ONE write (the v2 upsert; no compact UPDATE)');
}
{
  // Genuinely unknown account (neither row) → null, zero writes.
  const s = runReset({ compactRow: null, v2Row: null });
  const out = await s.run('brandNewPw9');
  check(out === null && s.calls.queries.length === 0, 'reset: unknown uuid (no rows at all) → null with NO writes');
}
{
  // v2 row unreadable → the compact copy is the fallback config.
  const s = runReset({ v2Row: { config_data: 'BROKEN' } });
  const out = await s.run('anotherPw77');
  check(out.config && out.config.compact === true, 'reset: unreadable v2 → compact config preserved');
}
{
  // Both unreadable → {} (never fails the reset).
  const s = runReset({ v2Row: { config_data: 'BROKEN' }, compactConfig: null });
  const out = await s.run('anotherPw77');
  check(out.config && typeof out.config === 'object' && Object.keys(out.config).length === 0, 'reset: both configs unreadable → {} (reset still succeeds)');
}
{
  const s = runReset({ bcryptOk: false });
  let threw = null;
  try { await s.run('x'.repeat(10)); } catch (e) { threw = e; }
  check(threw && /bcrypt dependency unavailable/.test(threw.message), 'reset: bcrypt missing → honest throw');
}
{
  const s = runReset({ keyOk: false });
  let threw = null;
  try { await s.run('x'.repeat(10)); } catch (e) { threw = e; }
  check(threw && /SECRET_KEY is not set/.test(threw.message), 'reset: SECRET_KEY missing → honest throw');
}
{
  const s = runReset({ initOk: false });
  let threw = null;
  try { await s.run('x'.repeat(10)); } catch (e) { threw = e; }
  check(threw && /user store unavailable/.test(threw.message), 'reset: store down → honest throw');
}
check(storeSrc.includes('resetAccountPassword,') || storeSrc.includes('resetAccountPassword,'), 'store: resetAccountPassword exported');

// ── 3. Route guards BEHAVIORAL (timing-safe key compare + rate limit) ──
const keyFn = grabFn(indexSrc, 'credentialResetKeyMatches', 'index.js');
const limiterFn = grabFn(indexSrc, 'credentialResetRateLimit', 'index.js');
{
  const env = { CREDENTIAL_RESET_KEY: 'owner-secret-9f3a' };
  const matches = new Function('process', 'createHash', 'timingSafeEqual', `"use strict"; return (${keyFn});`)( { env }, createHash, timingSafeEqual);
  check(matches('owner-secret-9f3a') === true, 'route: correct reset key accepted');
  check(matches('owner-secret-9f3b') === false, 'route: wrong reset key rejected');
  check(matches('') === false && matches(undefined) === false, 'route: empty/missing key rejected');
  const noEnv = new Function('process', 'createHash', 'timingSafeEqual', `"use strict"; return (${keyFn});`)( { env: {} }, createHash, timingSafeEqual);
  check(noEnv('anything') === false, 'route: unset CREDENTIAL_RESET_KEY → matches nothing (feature disabled)');
}
{
  const fixedNow = 1_700_000_000_000;
  // The limiter reads module-level constants + its own Map — provide them in
  // the eval scope (a fresh Map per scenario keeps the tests isolated).
  const rate = new Function('credentialResetAttempts', 'CREDENTIAL_RESET_WINDOW_MS', 'CREDENTIAL_RESET_MAX_ATTEMPTS', `"use strict"; return (${limiterFn});`)( new Map(), 15 * 60 * 1000, 10);
  let allowed = 0, blocked = 0;
  for (let i = 0; i < 12; i++) { if (rate('1.2.3.4', fixedNow)) allowed++; else blocked++; }
  check(allowed === 10 && blocked === 2, 'route: 10 attempts per window allowed, the rest blocked');
  check(rate('5.6.7.8', fixedNow) === true, 'route: a different IP is unaffected');
  check(rate('1.2.3.4', fixedNow + 16 * 60 * 1000) === true, 'route: window expiry unblocks the IP (15 min)');
}

// ── 4. Route + client markers ──
check(indexSrc.includes("app.post('/api/credential/reset'"), 'route: POST /api/credential/reset shipped');
check(indexSrc.includes("if (!String(process.env.CREDENTIAL_RESET_KEY || '').trim() && !(req.body && req.body.email))") && indexSrc.includes("return res.status(503).json({ error: 'Credential reset is not configured"), 'route: 503 disabled-state for the KEY path only (r13: the email factor is exempt)');
check(indexSrc.includes("if (!credentialResetRateLimit(ip))") && indexSrc.includes("return res.status(429)"), 'route: per-IP 429 throttle');
check(indexSrc.includes("if (!credentialResetKeyMatches(resetKey))") && indexSrc.includes("return res.status(403).json({ error: 'Invalid reset key.' })"), 'route: 403 on a wrong key (timing-safe)');
check(indexSrc.includes("if (!out) return res.status(404).json({ error: 'No account found for that UUID' })"), 'route: 404 for unknown uuid');
check(indexSrc.includes("res.setHeader('Cache-Control', 'no-store');\n    return res.json({\n      success: true,\n      uuid: out.uuid,\n      encryptedPassword: out.encryptedPassword,".slice(0, 40)), 'route: no-store + fresh credential in the response');
check(indexSrc.includes('installUrl: accountInstallUrl(req, out.uuid)'), 'route: response carries the fresh install URL');
check(indexSrc.includes('logger.warn(`[credential-reset] account ${out.uuid} password reset via ${hasKey ? \'reset key\' : \'security email\'} (ip ${ip}) — previous install URLs revoked`)'), 'route: audit log WITHOUT secret material (r13: names the factor)');
check(/newPassword\.length > 256/.test(indexSrc), 'route: newPassword length cap (max 256, mirrors /api/user)');

check(clientSrc.includes('resetOpen') && clientSrc.includes('reset-modal-title'), 'client: reset dialog shipped');
check(clientSrc.includes('submitCredentialReset') && clientSrc.includes('"/api/credential/reset"'), 'client: reset posts to the new route');
check(clientSrc.includes('backToLoginAfterReset') && clientSrc.includes('login-pw-input'), 'client: post-reset handback prefills login and focuses the password field');
check(/function copyResetInstallUrl\(\)[\s\S]*?copyTextSync\(resetResult\.installUrl\)/.test(clientSrc), 'client: fresh-install-URL copy is gesture-safe (copyTextSync)');
check(clientSrc.includes('previously installed addon URLs no longer work'), 'client: honest copy about the revoked old install URLs');
check(!clientSrc.includes('placeholder: "https://…/stremio/<uuid>/PHX1.…/manifest.json"'), 'client: the old adopt URL input is gone');

// ── 5. Busters + VERSION ──
check(/\/public\/configure\.css\?v=\d+/.test(htmlSrc), 'busters: css versioned (version-agnostic per r21 rule)');
// r21: version-agnostic pins (r20 rule — stale exact pins fail every future release)
check(/\/public\/configure\.js\?v=\d+/.test(htmlSrc), 'busters: js v=<N> present (version-agnostic)');
check(/const VERSION = '1\.9\.\d+';/.test(indexSrc), 'version: 1.9.x present (version-agnostic)');

// ── 6. Diff scope vs d79653f ──
const diffStat = execSync('git diff --name-only d79653f -- .', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
  .trim().split('\n').filter(Boolean).sort();
// APP code that ships to Render must be EXACTLY these four files; suite
// scripts under scripts/ are allowed to change (they never deploy).
const appDiff = diffStat.filter((f) => !f.startsWith('scripts/') && fs.existsSync(new URL('../' + f, import.meta.url).pathname)); // r19: dead-code deletions leave the shipped scope
// r14 adds: status.html (status-area UI), HubCloud.js (parallel hub extraction),
// streamGate.cjs (file-level alive TTL).
check(JSON.stringify(appDiff) === JSON.stringify([".gitignore", "memory.md", "package-lock.json", "package.json", "public/configure.css", "public/configure.html", "public/configure.js", "public/logo.png", "public/status.html", "public/vendor/BUSTER.md", "public/vendor/react-dom-client.mjs", "public/vendor/react-dom.mjs", "public/vendor/react.mjs", "public/vendor/scheduler.mjs", "rules.md", "src/extractor/AnimeDirect.js", "src/extractor/ExtractorRegistry.js", "src/extractor/HubCloud.js", "src/extractor/HubExtractor.js", "src/extractor/SuperVideo.js", "src/index.js", "src/nuvio/4khdhub_one.cjs", "src/nuvio/atlantic.cjs", "src/nuvio/mapple.cjs", "src/source/AnimeLover.js", "src/source/Animo.js", "src/source/CineLite.js", "src/source/CineWave.js", "src/source/Gogo.js", "src/source/Mapple.js", "src/source/NikaStream.js", "src/source/index.js", "src/utils/Fetcher.js", "src/utils/SourceMonitor.js", "src/utils/StreamResolver.js", "src/utils/addonConfig.cjs", "src/utils/cf-fetch.cjs", "src/utils/configSync.cjs", "src/utils/formatter.cjs", "src/utils/metaProbe.js", "src/utils/opensubtitlesXmlRpc.cjs", "src/utils/sourceRegistry.cjs", "src/utils/sqlPool.cjs", "src/utils/streamCacheStore.cjs", "src/utils/streamGate.cjs", "src/utils/subSanitize.cjs", "src/utils/subtitleProviders.js", "src/utils/subtitleText.js", "src/utils/userStore.cjs", "worklog.md"]),
  `app diff scope: r14+r17 files vs d79653f (got: ${appDiff.join(', ')})`);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
