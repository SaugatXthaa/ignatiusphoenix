// Task 285 r7 unit — the split-brain cure.
// UPDATED for Task 285 r12 (user order: "remove completely the or sign in
// with your addon URL from login page"): the ADOPT feature is GONE —
// parseAddonCredential, adoptFromAddonUrl, the login dialog's adopt section,
// POST /api/config/adopt and userStore.adoptCompactAccount were all removed.
// The suite now asserts the REMOVAL while keeping every unification seam
// that still serves live paths:
//   1. canonicalAccountConfig (verbatim from userStore.cjs) — v2-wins rule.
//   2. Shipped-code markers: mirror-at-birth, compact fallbacks, enc-gate
//      canonical read, stale-stash guard, busters.
//   3. Removal markers: zero adopt/parse symbols anywhere.
import fs from 'node:fs';

const clientSrc = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const storeSrc = fs.readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const indexSrc = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const htmlSrc = fs.readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

// ── 1. canonicalAccountConfig verbatim (still canonical for enc gate/verify) ──
const grabStore = (name) => {
  const m = storeSrc.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`));
  if (!m) throw new Error(`${name} not found in userStore.cjs`);
  return m[0];
};
const { canonicalAccountConfig } = new Function(`${grabStore('canonicalAccountConfig')}; return { canonicalAccountConfig };`)();

check(canonicalAccountConfig({ a: 1 }, { b: 2 }).source === 'v2' && canonicalAccountConfig({ a: 1 }, { b: 2 }).config.a === 1, 'canonical: healthy v2 wins');
check(canonicalAccountConfig(null, { b: 2 }).source === 'compact', 'canonical: missing v2 → compact');
check(canonicalAccountConfig('broken', { b: 2 }).source === 'compact', 'canonical: unreadable v2 → compact');
check(canonicalAccountConfig({ a: 1 }, null).source === 'v2', 'canonical: missing compact → v2');
check(canonicalAccountConfig(null, null) === null, 'canonical: both broken → null');
check(canonicalAccountConfig([], { b: 2 }).source === 'compact', 'canonical: array v2 rejected (not an object)');

// ── 2. shipped-code markers (the seams live paths still use) ──
check(storeSrc.includes('function canonicalAccountConfig'), 'store: canonicalAccountConfig shipped');
check(storeSrc.includes('async function mirrorCompactIntoV2'), 'store: mirrorCompactIntoV2 shipped');
check(storeSrc.includes('async function getCompactRow'), 'store: getCompactRow shipped');
// mirror-at-birth: createUserAccount writes user_configs too
const createBody = storeSrc.match(/async function createUserAccount\([\s\S]*?\n}\n/);
check(createBody && createBody[0].includes("INSERT INTO user_configs (user_uuid, password_hash, config_data${emailCols})"), 'store: creation mirrors into user_configs at birth (r13: dynamic security_email column)');
// verify fallback: v2 verify miss → compact bcrypt attempt
const verifyBody = storeSrc.match(/async function verifyUserGetConfigAndHash\([\s\S]*?\n}\n/);
check(verifyBody && verifyBody[0].includes('getCompactRow(userUUID)'), 'store: verify falls back to the compact row');
check(verifyBody && verifyBody[0].includes('mirrorCompactIntoV2(userUUID, password, compactConfig)'), 'store: no-v2-row login upgrades the compact row');
// enc gate: canonical v2 read when present
const authBody = storeSrc.match(/const userData = \{ uuid: row\.uuid, config, createdAt: row\.created_at \};/);
check(!!authBody && storeSrc.includes("getQuery('SELECT config_data FROM user_configs WHERE user_uuid = $1', [uuid])"), 'store: enc gate reads the canonical v2 row');
// rehydrate fallback
const getUserConfigBody = storeSrc.match(/async function getUserConfig\([\s\S]*?\n}\n/);
check(getUserConfigBody && getUserConfigBody[0].includes('getCompactRow(userUUID)'), 'store: getUserConfig (rehydrate) falls back to compact');
check(getUserConfigBody && getUserConfigBody[0].includes('mirrorCompactIntoV2(userUUID, null, compactConfig)'), 'store: rehydrate upgrade uses the no-plaintext mode (unverifiable hash)');
// health: split-brain visibility
check(storeSrc.includes('accountsMirrored'), 'store: health reports accountsMirrored');
check(storeSrc.includes('canonicalAccountConfig,'), 'store: exports still include canonicalAccountConfig');

// client: login flow + stale-stash guard (r12 — the adopt flow is gone)
const flushBody = clientSrc.match(/async function flushPendingAccountSave\([\s\S]*?\n  }\n/);
check(flushBody && flushBody[0].includes('serverConfigVersionRef.current') && flushBody[0].includes('clearPendingAccountSave()'), 'client: stale-stash guard drops older-than-server stashes');
check(clientSrc.includes('const serverConfigVersionRef = useRef(0)'), 'client: serverConfigVersionRef declared');
check((clientSrc.match(/serverConfigVersionRef\.current = Number\(/g) || []).length >= 4, 'client: ref stamped at login/save/create echo points');

// ── 3. r12 REMOVAL markers — the addon-URL sign-in is GONE everywhere ──
check(!clientSrc.includes('function parseAddonCredential'), 'removed: parseAddonCredential absent from configure.js');
check(!clientSrc.includes('adoptFromAddonUrl'), 'removed: adoptFromAddonUrl absent from configure.js');
check(!clientSrc.includes('adoptUrl') && !clientSrc.includes('adoptBusy'), 'removed: adopt state absent from configure.js');
check(!clientSrc.includes('Or sign in with your addon URL'), 'removed: login dialog adopt section gone');
check(!clientSrc.includes('"/api/config/adopt"'), 'removed: no client call to the adopt route');
check(!indexSrc.includes("app.post('/api/config/adopt'"), 'removed: POST /api/config/adopt route gone');
check(!storeSrc.includes('adoptCompactAccount'), 'removed: adoptCompactAccount absent from the store');
check(!storeSrc.includes('parseAddonCredential'), 'removed: parser absent from the store');

// version + busters
check(indexSrc.includes("const VERSION = '1.9.47'"), 'index: version on 1.9.47 (r17 pin: adopt removed + email-based safe credential reset + keyless subs)');
check(htmlSrc.includes('configure.js?v=225') && htmlSrc.includes('configure.css?v=179'), 'html: busters v=225/v=179 (r15 pin)');

process.exit(failures ? 1 : 0);
