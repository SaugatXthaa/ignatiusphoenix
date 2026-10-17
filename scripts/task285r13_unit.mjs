// Task 285 r13 unit — user order (verbatim):
//   "users creating the password for creating first uuid also add box for
//    Email Address below of confirm password, as a security for when users
//    tries to reset password then users shall verify adding same email
//    address no password required for email address, just to verify and
//    users can add new password with confirmation password again. Then only
//    change if users first added email address matches to while forgot
//    password asked email addess. If not then show error showing eg like
//    Email address not verified with your added security email address."
//   + "don't make it required add as optional. Give warning if not added
//      then can't rest the password."
//
//   1. STORE: security_email column on BOTH tables (fresh CREATE TABLE +
//      idempotent ALTER migration), normalization matrix (behavioral),
//      createUserAccount + saveUserConfig write paths, verifySecurityEmail
//      behavioral matrix (match / mismatch / no-email via stubbed seams).
//   2. SERVER: POST /api/credential/reset/verify (rate-limited, 404 unknown,
//      409 no-email, 403 EXACT mismatch text), /api/credential/reset accepts
//      the EMAIL factor (server re-verifies; key path intact; 503 gate no
//      longer blocks the email path), /api/config/save + /api/user accept
//      the optional securityEmail.
//   3. CLIENT: optional email box below Confirm Password with the
//      skip-warning, two-stage reset dialog (verify → set with confirmation),
//      exact server error surfaced verbatim, Save button NOT gated on email.
//   4. Busters v=224/178 + VERSION 1.9.42; app-diff scope unchanged
//      (configure.js + configure.html + index.js + userStore.cjs).
import fs from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { execSync } from 'node:child_process';

const clientSrc = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const storeSrc = fs.readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const htmlSrc = fs.readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

// Brace-counting extractor — same contract as the r11/r12 suites.
const grabFn = (src, name, file) => {
  const raw = src.indexOf(`function ${name}(`);
  if (raw < 0) throw new Error(`${name} not found in ${file}`);
  const start = /\basync\s+$/.test(src.slice(Math.max(0, raw - 8), raw)) ? raw - 6 : raw;
  let i = src.indexOf('{', raw), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${name}: unbalanced braces in ${file}`);
};

// ── 1. STORE — schema + migration ──
check(/CREATE TABLE IF NOT EXISTS user_configs \([\s\S]*?security_email TEXT/.test(storeSrc), 'store: fresh user_configs CREATE TABLE carries security_email');
check(/CREATE TABLE IF NOT EXISTS users \([\s\S]*?security_email TEXT/.test(storeSrc), 'store: fresh users CREATE TABLE carries security_email');
check(storeSrc.includes('`ALTER TABLE ${table} ADD COLUMN security_email TEXT`'), 'store: idempotent ALTER migration for pre-existing DBs');
check(/duplicate column\/i/.test(storeSrc.replace('\/', '/')) || storeSrc.includes('/duplicate column/i'), 'store: duplicate-column error treated as success');
check(/for \(const table of \['user_configs', 'users'\]\)/.test(storeSrc), 'store: migration covers BOTH tables');
check(storeSrc.includes('let emailColumnsOk = false;'), 'store: emailColumnsOk gate flag declared');

// ── 1b. STORE — normalizeSecurityEmail behavioral matrix ──
{
  const src = grabFn(storeSrc, 'normalizeSecurityEmail', 'userStore.cjs');
  // Rebuild the FULL declaration — the capture group is only the literal.
  const reDecl = 'const SECURITY_EMAIL_RE = ' + storeSrc.match(/const SECURITY_EMAIL_RE = (\/.+\/);/)?.[1] + ';';
  // Inject the const declaration; NO parameter of the same name (a param +
  // const with one name would collide, and a string param isn't a regex).
  const norm = new Function(`${reDecl}\n${src}\nreturn normalizeSecurityEmail;`)();
  check(norm('User@Example.COM ') === 'user@example.com', 'normalize: trims + lowercases');
  check(norm('') === null && norm('   ') === null && norm(undefined) === null && norm(null) === null, 'normalize: absent → null (OPTIONAL field)');
  check(norm('no-at-sign') === false && norm('a@b') === false, 'normalize: malformed → false');
  check(norm('a b@example.com') === false, 'normalize: whitespace inside local part rejected');
  check(norm(`${'x'.repeat(64)}@example.com`) === 'x'.repeat(64) + '@example.com', 'normalize: 64-char local part accepted');
  check(norm(`${'x'.repeat(65)}@example.com`) === false, 'normalize: 65-char local part rejected');
  check(norm(`u@example.${'y'.repeat(300)}.com`) === false, 'normalize: >254 total rejected');
  check(norm('USER+tag@sub.Example.CO.UK') === 'user+tag@sub.example.co.uk', 'normalize: plus-addressing + multi-label kept');
}

// ── 1c. STORE — verifySecurityEmail behavioral (stubbed seam) ──
{
  const fnSrc = grabFn(storeSrc, 'verifySecurityEmail', 'userStore.cjs');
  const normSrc = grabFn(storeSrc, 'normalizeSecurityEmail', 'userStore.cjs');
  const reDecl = 'const SECURITY_EMAIL_RE = ' + storeSrc.match(/const SECURITY_EMAIL_RE = (\/.+\/);/)?.[1] + ';';
  const mk = (stored) => new Function('getSecurityEmail', 'crypto', `
    ${reDecl}
    ${normSrc}
    ${fnSrc}
    return verifySecurityEmail;
  `)(stored, { createHash: (a) => createHash(a), timingSafeEqual });
  (async () => {
    const ok = await mk(async () => 'user@example.com')('00000000-0000-4000-8000-000000000000', 'User@Example.com');
    check(ok && ok.ok === true, 'verify: matching email (case-insensitive) → ok');
    const mismatch = await mk(async () => 'user@example.com')('00000000-0000-4000-8000-000000000000', 'other@example.com');
    check(mismatch && mismatch.ok === false && mismatch.reason === 'mismatch', 'verify: wrong email → mismatch (route maps to the user\'s exact 403 text)');
    const noEmail = await mk(async () => null)('00000000-0000-4000-8000-000000000000', 'user@example.com');
    check(noEmail && noEmail.ok === false && noEmail.reason === 'no-email', 'verify: account without a stored email → no-email (route collapses to the unified 403, r23)');
    const malformed = await mk(async () => 'user@example.com')('00000000-0000-4000-8000-000000000000', 'not-an-email');
    check(malformed && malformed.ok === false && malformed.reason === 'mismatch', 'verify: malformed candidate can never match');

    // ── 2. SERVER markers ──
    check(indexSrc.includes("app.post('/api/credential/reset/verify'"), 'server: verify route registered');
    check(indexSrc.includes("CREDENTIAL_RESET_VERIFY_ERROR = 'Email address not verified with your added security email address.'"), 'server: the user\'s EXACT mismatch error text');
    // r23 (NV `email-sole-reset-factor`, owner decision): the 404/409 oracle
    // classes are GONE — the no-email constant + text and the existence
    // pre-check no longer exist; all no-go classes share the one 403 shape.
    check(!indexSrc.includes('CREDENTIAL_RESET_NOEMAIL_ERROR') && !indexSrc.includes('No security email is set on this account'), 'r23: the no-email 409 constant + text are GONE (no email-set-state oracle)');
    check(!/res\.status\(409\)\.json\(\{ error: CREDENTIAL_RESET_/.test(indexSrc), 'r23: no 409 class remains in the reset/verify routes');
    check((indexSrc.match(/Email address not verified with your added security email address\./g) || []).length >= 2, 'server: exact text in BOTH the error constant and the route doc');
    check(/app\.post\('\/api\/credential\/reset\/verify'[\s\S]*?credentialResetRateLimit\(ip\)/.test(indexSrc), 'server: verify route is rate-limited (shared reset throttle)');
    check(/app\.post\('\/api\/credential\/reset\/verify'[\s\S]*?userStore\.isUuid\(String\(uuid \|\| ''\)\)/.test(indexSrc), 'server: verify validates uuid format');
    check(!indexSrc.slice(indexSrc.indexOf("app.post('/api/credential/reset/verify'"), indexSrc.indexOf("app.post('/api/credential/reset'")).includes('No account found for that UUID'), 'r23: verify no longer 404s unknown uuids (unified 403 — no uuid-existence oracle)');
    {
      const verifyRoute = indexSrc.slice(indexSrc.indexOf("app.post('/api/credential/reset/verify'"), indexSrc.indexOf("app.post('/api/credential/reset'"));
      check(verifyRoute.includes('return res.status(403).json({ error: CREDENTIAL_RESET_VERIFY_ERROR });') && !verifyRoute.includes('getUserConfig'), 'r23: verify maps EVERY no-go class to the one 403 (no existence pre-check)');
    }
    check(/app\.post\('\/api\/credential\/reset\/verify'[\s\S]*?res\.status\(403\)\.json\(\{ error: CREDENTIAL_RESET_VERIFY_ERROR \}\)/.test(indexSrc), 'server: verify maps mismatch → 403 exact text');

    // reset route: email factor + re-verify + key path intact
    check(indexSrc.includes("const { uuid, newPassword, resetKey, email } = req.body || {};"), 'server: reset route accepts the email factor');
    check(indexSrc.includes("'Either the security email or the reset key is required'"), 'server: reset requires ONE factor');
    check(indexSrc.includes('if (!String(process.env.CREDENTIAL_RESET_KEY || \'\').trim() && !(req.body && req.body.email))'), 'server: 503 gate exempts the email path (user reset works without the owner env)');
    check(/else \{\s*\n\s*if \(!userStore\.enabled\(\)\) return accountStoreUnavailable\(res\);\s*\n\s*const verdict = await userStore\.verifySecurityEmail\(String\(uuid\)\.trim\(\), email\);/.test(indexSrc), 'server: reset RE-VERIFIES the email server-side (verify stage is UX only)');
    check(indexSrc.includes('password reset via ${hasKey ? \'reset key\' : \'security email\'}'), 'server: audit log names the factor WITHOUT secrets');
    check(indexSrc.includes("if (!credentialResetKeyMatches(resetKey))"), 'server: owner key path intact (fallback for no-email accounts)');

    // creation paths carry the optional email
    check(/app\.post\('\/api\/config\/save'[\s\S]*?userStore\.saveUserConfig\(userUUID, passwordHash, configWithTimestamp, securityEmailNorm\)/.test(indexSrc), 'server: /api/config/save persists securityEmailNorm');
    check(/app\.post\('\/api\/user'[\s\S]*?userStore\.createUserAccount\(password, configForCreate, securityEmailNorm\)/.test(indexSrc), 'server: /api/user persists securityEmailNorm (r23: configForCreate carries the shaped library)');
    check((indexSrc.match(/Invalid security email format/g) || []).length >= 2, 'server: both creation routes 400 invalid emails');

    // v2-only accounts (dashboard /api/config/save creation) MUST be resettable:
    // the r12 shape 404'd them (requireCompactRow bug, measured live on prod).
    check(storeSrc.includes('if (!compact && !v2Row) return null;'), 'store: resetAccountPassword accepts compact-OR-v2 existence (v2-only dashboard accounts)');
    // THE r13 root-cause fix (measured on real SQLite): user_configs.config_data is GZIP (encodeConfigBlob) —
    // every write into it must use encodeConfigBlob, NEVER encryptText (the compact users.config format).
    check(/resetAccountPassword[\s\S]*?user_configs[\s\S]*?encodeConfigBlob\(configJson\)/.test(storeSrc), 'store: reset upsert writes config_data as a GZIP blob (was encryptText — parse-dead rows)');
    check(/createUserAccount[\s\S]*?INSERT INTO user_configs[\s\S]*?encodeConfigBlob\(configJson\)/.test(storeSrc), 'store: mirror-at-birth writes a HEALTHY v2 row (was encryptText)');
    check(/mirrorCompactIntoV2[\s\S]*?encodeConfigBlob\(JSON\.stringify\(config/.test(storeSrc), 'store: lazy upgrade + rehash write GZIP blobs (was encryptText)');
    check(/if \(compact\) \{\s*\n\s*await runQuery\('UPDATE users SET password_hash/.test(storeSrc), 'store: compact re-mint is conditional (v2-only accounts have no compact row)');

    // ── 3. CLIENT markers ──
    check(clientSrc.includes('"Email Address (optional)"'), 'client: email box labeled OPTIONAL (user order: not required)');
    check(clientSrc.includes('id: "pw-email-input"'), 'client: email input shipped below Confirm Password');
    check(clientSrc.includes('Warning: if you skip this and later forget your password, it cannot be reset'), 'client: the skip-warning (user order: "Give warning if not added then can\'t reset the password")');
    check(clientSrc.includes('Used only to verify a password reset'), 'client: filled-state hint (what the email is for)');
    check(/disabled: savingCfg \|\| pw1\.length < 6 \|\| pw1 !== pw2/.test(clientSrc), 'client: Save button NOT gated on the email (stays optional)');
    check(clientSrc.includes('securityEmail: pwEmail.trim() || undefined'), 'client: email rides the create payload (empty → undefined)');
    check(clientSrc.includes('setPw1(""); setPw2(""); setPwEmail("");'), 'client: email state cleared after creation');

    // two-stage reset dialog
    check(clientSrc.includes('const [resetStage, setResetStage] = useState("verify");'), 'client: two-stage reset state (opens at verify)');
    check(clientSrc.includes('id: "reset-email-input"'), 'client: reset dialog security email input');
    check(clientSrc.includes('id: "reset-pw2-input"'), 'client: reset dialog CONFIRM password input');
    check(clientSrc.includes('async function verifyResetEmail()'), 'client: stage-1 verify handler');
    check(clientSrc.includes('"/api/credential/reset/verify"'), 'client: verify posts the new endpoint');
    check(clientSrc.includes('body: JSON.stringify({ uuid, newPassword: resetPw, email: resetEmail.trim() })'), 'client: reset posts uuid+newPassword+email (no key from the UI)');
    check(clientSrc.includes('The confirmation password does not match the new password.'), 'client: confirmation mismatch check');
    check(clientSrc.includes('"Verify email"'), 'client: stage-1 button');
    // Task 285 r14 (user order: "remove this change email option just show only
    // rest password option"): the stage-1 escape hatch is GONE — stage 2 shows
    // ONLY the reset action.
    check(!clientSrc.includes('← Change email'), 'client: back-to-verify escape hatch REMOVED (r14 user order)');
    check(!clientSrc.includes('id: "reset-key-input"'), 'client: the old Reset Key input is GONE from the dialog');
    check(!clientSrc.includes('setResetKey'), 'client: resetKey state removed');
    check(clientSrc.includes('resetStage === "verify"'), 'client: stage switching wired');
    check(clientSrc.includes('j?.error || `Verification failed'), 'client: server error text surfaced verbatim (the dictated mismatch message arrives from the server)');

    // ── 4. busters + version ──
    check(/configure\.js\?v=\d+/.test(htmlSrc), 'html: js buster v=<N> present (version-agnostic, r21)');
    check(/configure\.css\?v=\d+/.test(htmlSrc), 'html: css buster present (buster-generic per r20 rule)');
    check(/const VERSION = '1\.9\.\d+';/.test(indexSrc), 'server: VERSION 1.9.x present (version-agnostic, r21)');

    // app-diff scope: r13 touches only the r12 file set
    try {
      const diff = execSync('git diff --stat d9cd5a5 -- src/index.js src/utils/userStore.cjs public/configure.js public/configure.html package.json', { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname });
      const touched = diff.split('\n').filter((l) => l.includes('|')).map((l) => l.split('|')[0].trim());
      const allowed = ['src/index.js', 'src/utils/userStore.cjs', 'public/configure.js', 'public/configure.html', 'package.json']; // r19: package.json carries the compression/header-generator dep churn
      check(touched.every((f) => allowed.includes(f)) && touched.length > 0, `diff scope: only app files touched (${touched.join(', ')})`);
    } catch { console.log('SKIP: diff scope (git unavailable or no commits yet)'); }

    console.log(`\nr13 unit: ${failures === 0 ? 'ALL GREEN' : failures + ' FAILURES'}`);
    process.exit(failures === 0 ? 0 : 1);
  })();
}
