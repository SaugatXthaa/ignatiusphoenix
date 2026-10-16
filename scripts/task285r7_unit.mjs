// Task 285 r7 unit — the split-brain cure:
//   1. parseAddonCredential (verbatim from configure.js) — every paste shape.
//   2. canonicalAccountConfig (verbatim from userStore.cjs) — v2-wins rule.
//   3. Shipped-code markers: adopt route, mirror-at-birth, compact fallbacks,
//      enc-gate canonical read, stale-stash guard, busters.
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

// ── 1. parseAddonCredential verbatim ──
const grabClient = (name) => {
  const m = clientSrc.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`));
  if (!m) throw new Error(`${name} not found in configure.js`);
  return m[0];
};
const { parseAddonCredential } = new Function(`${grabClient('parseAddonCredential')}; return { parseAddonCredential };`)();

const fullUrl = 'https://ignatiusphoenix.onrender.com/stremio/a75ec923-302e-4c7e-9342-c6db5c18cd1c/PHX1.MozE6U1_LaiYTAhVChZirueDqXWFULpcM_772buUvDtrLmJjRl4s5Bv00w/manifest.json';
let p = parseAddonCredential(fullUrl);
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc === 'PHX1.MozE6U1_LaiYTAhVChZirueDqXWFULpcM_772buUvDtrLmJjRl4s5Bv00w', 'parse: full compact URL');

p = parseAddonCredential('/stremio/11111111-2222-4333-8444-555555555555/PHX1.abc_-123/stream/movie/tt1.json');
check(p.uuid === '11111111-2222-4333-8444-555555555555' && p.enc === 'PHX1.abc_-123', 'parse: path fragment');

p = parseAddonCredential('a75ec923-302e-4c7e-9342-c6db5c18cd1c,\n PHX1.xyz_789');
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc === 'PHX1.xyz_789', 'parse: uuid+credential split across lines');

p = parseAddonCredential('just some random text');
check(p.uuid === null && p.enc === null, 'parse: junk → nulls');

p = parseAddonCredential('');
check(p.uuid === null && p.enc === null, 'parse: empty → nulls');

p = parseAddonCredential('a75ec923-302e-4c7e-9342-c6db5c18cd1c');
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc === null, 'parse: bare uuid → enc null');

// repeated parse must not bleed lastIndex (regex object is per-call)
check(parseAddonCredential(fullUrl).enc && parseAddonCredential(fullUrl).enc, 'parse: repeatable (no regex lastIndex bleed)');

// a bare-uuid dashboard URL (no PHX1) must not be mistaken for an enc credential
p = parseAddonCredential('https://host/stremio/a75ec923-302e-4c7e-9342-c6db5c18cd1c/manifest.json');
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc === null, 'parse: bare account URL → enc null');

// ── 2. canonicalAccountConfig verbatim ──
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

// ── 3. shipped-code markers ──
// server: adopt route + unification seams
check(indexSrc.includes("app.post('/api/config/adopt'"), 'index: adopt route shipped');
check(indexSrc.includes('userStore.adoptCompactAccount'), 'index: adopt calls the store seam');
check(indexSrc.includes('subtitleStateOf(config)'), 'index: adopt echoes subtitleState');
check(storeSrc.includes('async function adoptCompactAccount'), 'store: adoptCompactAccount shipped');
check(storeSrc.includes('function canonicalAccountConfig'), 'store: canonicalAccountConfig shipped');
check(storeSrc.includes('async function mirrorCompactIntoV2'), 'store: mirrorCompactIntoV2 shipped');
check(storeSrc.includes('async function getCompactRow'), 'store: getCompactRow shipped');
// mirror-at-birth: createUserAccount writes user_configs too
const createBody = storeSrc.match(/async function createUserAccount\([\s\S]*?\n}\n/);
check(createBody && createBody[0].includes("INSERT INTO user_configs (user_uuid, password_hash, config_data)"), 'store: creation mirrors into user_configs at birth');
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
check(storeSrc.includes('adoptCompactAccount, canonicalAccountConfig,'), 'store: exports include the new seams');

// client: adopt flow + stale-stash guard
check(clientSrc.includes('async function adoptFromAddonUrl'), 'client: adoptFromAddonUrl shipped');
check(clientSrc.includes('"/api/config/adopt"'), 'client: adopt posts to the adopt route');
check(clientSrc.includes('function parseAddonCredential'), 'client: parseAddonCredential shipped');
const flushBody = clientSrc.match(/async function flushPendingAccountSave\([\s\S]*?\n  }\n/);
check(flushBody && flushBody[0].includes('serverConfigVersionRef.current') && flushBody[0].includes('clearPendingAccountSave()'), 'client: stale-stash guard drops older-than-server stashes');
check(clientSrc.includes('const serverConfigVersionRef = useRef(0)'), 'client: serverConfigVersionRef declared');
check((clientSrc.match(/serverConfigVersionRef\.current = Number\(/g) || []).length >= 4, 'client: ref stamped at login/adopt/save/create echo points');
check(clientSrc.includes('Or sign in with your addon URL'), 'client: login dialog carries the adopt section');
check(clientSrc.includes('accountApplyAuth(j.userUUID || parsed.uuid, j.password)'), 'client: adopt signs in with the returned password');

// version + busters
check(indexSrc.includes("const VERSION = '1.9.40'"), 'index: version on 1.9.40 (r11 fix release over verbatim d79653f)');
check(htmlSrc.includes('configure.js?v=221') && htmlSrc.includes('configure.css?v=176'), 'html: busters v=221/v=176');

process.exit(failures ? 1 : 0);
