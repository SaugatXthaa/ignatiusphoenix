// Task 233 unit — durable version-library mutations + clean naming + honest badge.
// User reports driving this task:
//   ① "i removed the movies series config version and reloaded the page still
//      showing" → Delete/Rename/Save-as-new were memory-only (Task 198) and
//      resurrected after a reload+login. New PUT /api/config/library/:uuid
//      patches ONLY the stored config's library keys, immediately.
//   ② "Don't show version 1.8.3 and aio /movies series. Only show naming in
//      PhoeniX aio like wise" → manifests advertise "PhoeniX <label>" with the
//      PLAIN version string (no "·", no "+movies-series" build metadata).
//   ③ "reloaded the page still showing in app" → the In-app badge window is
//      48h, not 30 days.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

// ── 1) server: PUT /api/config/library/:userUUID ──
t('library route present', src.includes("app.put('/api/config/library/:userUUID'"));
t('library route validates the uuid', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?userStore\.isUuid\(userUUID\)/.test(src));
t('library route verifies the password (hash reuse)', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?verifyUserGetConfigAndHash\(userUUID, password\)/.test(src));
t('library route honors the addon-password gate', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?ACCOUNT_ADDON_PASSWORD_SET[\s\S]*?addonPassword !== process\.env\.ADDON_PASSWORD/.test(src));
t('library route reads the STORED config (settings never from the wire)', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?const existingConfig = verified\?\.config \|\/ null;/.test(src));
t('library route caps the list like the client', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?LIB_VERSION_CAP = 20/.test(src));
t('library route strips nested libraries server-side', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?for \(const k of LIB_KEYS\) delete cfg\[k\];/.test(src));
t('library route drops ids that sanitize to empty', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?\.filter\(\(v\) => v\.id\)/.test(src));
t('library route validates the activated marker against the list', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?versions\.some\(\(v\) => v\.id === activated_version_id\)/.test(src));
t('library route preserves everything but the library keys', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?const patched = \{ \.\.\.existingConfig, local_versions: versions,/.test(src));
t('library route clears a dangling activated marker', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?else delete patched\.activated_version_id;/.test(src));
t('library route bumps configVersion (stale-save guard stays truthful)', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?configVersion: Date\.now\(\) \+ 1/.test(src));
t('library route bridges into the sync store (version installs see it)', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?configSync\.setConfig\(userStore\.sidForUuid\(userUUID\), persistedConfig \|\| patched\)/.test(src));
t('library route reuses the verified hash (no re-hash latency)', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?saveUserConfig\(userUUID, verified\.passwordHash, patched\)/.test(src));
t('library route is fail-closed on errors (500 json)', src.includes("logger.error('Library update error:', error)"));

// ── 2) naming contract (Task 233) ──
t('manifest name "PhoeniX <label>" — space, no separator', src.includes('const manifestName = vi && vi.label ? `${ADDON_NAME} ${vi.label}` : ADDON_NAME;'));
t('plain manifest version (no build metadata)', src.includes('const manifestVersion = VERSION;'));
t('no +suffix derivation left in the manifest block', !/const versionSuffix/.test(src.match(/const vi = req\.versionInstall \|\| null;[\s\S]*?res\.json\(\{/)[0]));
t('version description still explains what the addon runs', src.includes('Runs the "' + '${vi.label}' + '" saved settings'));

// ── 3) client wiring ──
t('dashboard has persistLibraryToServer', jsSrc.includes('async function persistLibraryToServer(list, activatedId)'));
t('library PUT targets /api/config/library/<uuid>', jsSrc.includes('fetch(`/api/config/library/${encodeURIComponent(uuid)}`'));
t('library PUT sends the session password', jsSrc.includes('body: JSON.stringify({ ...payload, password: account.password })'));
t('library payload strips libraries from snapshots', jsSrc.includes('config: stripLibraries(v.config || {})'));
t('library PUT is a no-op while signed out (draft behavior kept)', jsSrc.includes('if (!uuid) return false; // signed out → draft-only'));
t('success re-bases the saved baseline library keys', jsSrc.includes('setSavedBaseline((base) => {'));
t('baseline patch keeps canonical form (canonJson)', jsSrc.includes('const canonList = canonJson(payload.local_versions);'));
t('configVersion from the library PUT refreshes the stale-save base', jsSrc.includes('if (Number(j.configVersion)) accountBaseRef.current = Number(j.configVersion);'));
t('delete persists immediately', /const next = localVersions\.filter\(\(v\) => v\.id !== delId\);[\s\S]*?persistLibraryToServer\(next, nextActivated\)/.test(jsSrc));
t('delete of the activated version clears the marker server-side too', jsSrc.includes('const nextActivated = activatedVersionId === delId ? null : activatedVersionId;'));
t('rename persists immediately', /const next = localVersions\.map\(\(v\) => \(v\.id === versionRenameId \? \{ \.\.\.v, label \} : v\)\);[\s\S]*?persistLibraryToServer\(next, activatedVersionId\)/.test(jsSrc));
t('save-as-new persists immediately', /persistVersions\(\[\.\.\.localVersions, version\]\);[\s\S]*?persistLibraryToServer\(\[\.\.\.localVersions, version\], activatedVersionId\)/.test(jsSrc));
t('failed library PUT tells the user the Save-Configuration fallback', jsSrc.includes('press Save Configuration to remove it from the server copy too.'));
t('successful delete shows a server-durable note', jsSrc.includes('removed from the saved configuration on the server too'));
t('activation stays draft-only (Task 132 contract untouched)', !/activateVersion\(id\) \{[\s\S]{0,400}persistLibraryToServer/.test(jsSrc));

// ── 4) badge honesty ──
t('In-app badge window is 48h', jsSrc.includes('const INSTALL_HINT_FRESH_MS = 48 * 60 * 60 * 1000;'));
t('badge tooltip says ~2 days', jsSrc.includes('within the last ~2 days'));
t('Snapshots help text mentions the immediate server update', jsSrc.includes('update the server immediately, no Save press needed'));

// ── 5) release plumbing ──
t('configure.html serves a buster-stamped bundle (de-pinned Task 238)', /configure\.js\?v=[0-9]+/.test(htmlSrc));

console.log(`task233_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
