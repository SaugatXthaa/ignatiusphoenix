// Task 235 unit — the ACTIVATED version follows the saved draft (client).
//
// User report driving this task (after Task 234's deploy):
//   "At least its activated to test when i login using gear icon from test.
//    But i selected these 4 anime sources, and its showing streams from
//    cinewave and other soucres. Fix it properly this issue."
//
// Prod-reproduced root cause (scripts/task235_repro_poison.sh, 6/6 on the
// live deploy): the version addon serves its DURABLE LIBRARY snapshot, and
// the only gesture that used to refresh it was the version card's small
// "Save this change" button. The real user flow (gear → login → auto-activate
// Test → fix the sources → press the ordinary Save Changes / just close the
// page) left the library poisoned — the Test addon streamed 54 cinewave-class
// cards while the UI showed 4 anime sources. Fix (client): the ACTIVATED
// version's snapshot follows the draft on (A) every Save Configuration and
// (B) hide/close with unsaved edits; the library PUT rebases configVersion
// so later saves never 409. Server contracts (Task 233/234) unchanged.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
const srvSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// ── 1) the follow helpers exist and guard correctly ──
t('draftSnapshotForActivatedVersion is defined', jsSrc.includes('function draftSnapshotForActivatedVersion()'));
t('draftSnapshotForActivatedVersion requires an activated version', /function draftSnapshotForActivatedVersion\(\) \{\s*\n\s*if \(!activatedVersionId \|\| !sourcesReady\) return null;/.test(jsSrc));
t('draftSnapshotForActivatedVersion returns null when the draft matches (no ghost publish)', /function draftSnapshotForActivatedVersion\(\) \{[\s\S]*?if \(stableString\(live\) === stableString\(saved\)\) return null;/.test(jsSrc));
t('follow compare is the restore-faithful one (canonicalSettingsForCompare on BOTH sides)', /function draftSnapshotForActivatedVersion\(\) \{[\s\S]*?canonicalSettingsForCompare\(stripLibraries\(buildConfig\(\)\)\)[\s\S]*?canonicalSettingsForCompare\(stripLibraries\(\{ \.\.\.version\.config \}\)\)/.test(jsSrc));
t('follow compare excludes sync_id on both sides', /function draftSnapshotForActivatedVersion\(\) \{[\s\S]*?delete live\.sync_id;[\s\S]*?delete saved\.sync_id;/.test(jsSrc));
t('follow snapshot = stripLibraries(draft) + the version sync id', /const snapshot = \{ \.\.\.stripLibraries\(buildConfig\(\)\), sync_id: version\.id \};/.test(jsSrc));

// ── 2) publishVersionFollow — durable writes + configVersion rebase ──
t('publishVersionFollow is defined', jsSrc.includes('async function publishVersionFollow(follow'));
t('publish POSTs the version\'s own store entry', /async function publishVersionFollow[\s\S]*?fetch\(`\/api\/config\/\$\{follow\.version\.id\}`[\s\S]*?method: "POST"/.test(jsSrc));
t('publish PUTs ONLY the library keys on the account route', /async function publishVersionFollow[\s\S]*?`\/api\/config\/library\/\$\{encodeURIComponent\(uuid\)\}`[\s\S]*?local_versions: follow\.nextList\.slice\(-LIB_VERSION_CAP\)/.test(jsSrc));
t('library PUT payload carries activated_version_id + password (Task 233 auth)', /async function publishVersionFollow[\s\S]*?activated_version_id: activatedVersionId \|\| null,[\s\S]*?password: account\.password,/.test(jsSrc));
t('library PUT response configVersion is rebased (next save must not 409)', /async function publishVersionFollow[\s\S]*?if \(Number\(j\.configVersion\)\) accountBaseRef\.current = Number\(j\.configVersion\);/.test(jsSrc));
t('publish snapshots strip the library fields (no recursive nesting)', /async function publishVersionFollow[\s\S]*?config: stripLibraries\(v\.config \|\| \{\}\)/.test(jsSrc));

// ── 3) applyVersionFollow — client state + visible feedback ──
t('applyVersionFollow persists the healed list into the client state', /function applyVersionFollow\(follow\) \{[\s\S]*?persistVersions\(follow\.nextList\);/.test(jsSrc));
t('applyVersionFollow flashes the version card (Saved ✓)', /function applyVersionFollow\(follow\) \{[\s\S]*?setSavedVersionFlash\(follow\.version\.id\);/.test(jsSrc));
t('applyVersionFollow explains the follow in the version note', /function applyVersionFollow\(follow\) \{[\s\S]*?now follows the saved configuration/.test(jsSrc));
t('applyVersionFollow refreshes the cached embed URL', /function applyVersionFollow\(follow\) \{[\s\S]*?versionUrlsRef\.current\.delete\(follow\.version\.id\);[\s\S]*?manifestPath\(follow\.snapshot\)/.test(jsSrc));

// ── 4) Save Configuration wiring (BOTH save paths) ──
t('saveToAccount computes the follow before building the payload', /async function saveToAccount\(\) \{[\s\S]*?const follow = draftSnapshotForActivatedVersion\(\);[\s\S]*?const config = withFollowedLibrary\(buildConfig\(\), follow\);/.test(jsSrc));
t('saveToAccount carries the healed library in the update payload', /async function saveToAccount\(\) \{[\s\S]*?body: JSON\.stringify\(\{ config, password: account\.password, baseVersion: accountBaseRef\.current \|\| undefined \}\)/.test(jsSrc));
t('saveToAccount publishes the follow ONLY after the save succeeded', /async function saveToAccount\(\) \{[\s\S]*?setSavedBaseline\(stableConfigJson\(config\)\);[\s\S]*?if \(follow\) applyVersionFollow\(follow\);/.test(jsSrc));
t('saveToAccount 409 path never publishes the follow', /if \(res\.status === 409\) \{ setAccountMsg\(\{ kind: "err", text: j\?\.error \|\| "This configuration changed on another device[^"]*"\}\); setChipNote\(\{ kind: "err", text: "Changed elsewhere — load it first" \}\); setSavingCfg\(false\); return; \}/.test(jsSrc));
t('createConfiguration follows too (fresh account saves publish the activated version)', /async function createConfiguration\(\) \{[\s\S]*?const follow = draftSnapshotForActivatedVersion\(\);[\s\S]*?const config = withFollowedLibrary\(buildConfig\(\), follow\);[\s\S]*?if \(follow\) applyVersionFollow\(follow\);/.test(jsSrc));
t('createConfiguration baselines the patched payload (no false dirty after follow)', /async function createConfiguration\(\) \{[\s\S]*?setSavedBaseline\(stableConfigJson\(config\)\);/.test(jsSrc));
t('withFollowedLibrary patches local_versions with the healed list', /function withFollowedLibrary\(config, follow\) \{[\s\S]*?local_versions: follow\.nextList\.slice\(-LIB_VERSION_CAP\)/.test(jsSrc));

// ── 5) edit-and-close publisher (pagehide / visibilitychange) ──
t('hide publisher effect is registered', jsSrc.includes('const versionFollowHideRef = useRef(false);'));
t('hide publisher listens to visibilitychange AND pagehide', /document\.addEventListener\("visibilitychange", onVisChange\);[\s\S]*?window\.addEventListener\("pagehide", publish\);/.test(jsSrc));
t('hide publisher fires only on hidden', /const onVisChange = \(\) => \{\s*\n\s*if \(document\.visibilityState === "hidden"\) publish\(\);\s*\n\s*else versionFollowHideRef\.current = false;\s*\n\s*\};/.test(jsSrc));
t('hide publisher is once-per-hide (re-arms on visible)', /const publish = \(\) => \{\s*\n\s*if \(versionFollowHideRef\.current\) return;/.test(jsSrc));
t('hide publisher requires an authed session + password', /const publish = \(\) => \{[\s\S]*?if \(!accountRef\.current\?\.uuid \|\| !account\.password\) return;/.test(jsSrc));
t('hide publisher publishes with keepalive (survives the unload)', /persistVersions\(follow\.nextList\);\s*\n\s*publishVersionFollow\(follow, \{ keepalive: true \}\);/.test(jsSrc));
t('hide publisher effect requires authed + activated version + ready sources', /if \(!account\.authed \|\| !activatedVersionId \|\| !sourcesReady\) return;/.test(jsSrc));
t('hide publisher listener cleanup is symmetric', /document\.removeEventListener\("visibilitychange", onVisChange\);[\s\S]*?window\.removeEventListener\("pagehide", publish\);/.test(jsSrc));

// ── 6) contracts preserved ──
t('explicit "Save this change" flow untouched (still library-durable)', /function saveChangesToVersion\(id\) \{[\s\S]*?persistLibraryToServer\(nextList, activatedVersionId\)/.test(jsSrc));
t('Task 196: with NO version activated nothing auto-publishes (follow returns null)', jsSrc.indexOf('function draftSnapshotForActivatedVersion()') < jsSrc.indexOf('if (!activatedVersionId || !sourcesReady) return null;'));
t('server: the Task 234 bridge still converges on every durable write', (srvSrc.match(/bridgeVersionsIntoStore\(/g) || []).length >= 5);
t('server bridge library-PUT route intact', /app\.put\('\/api\/config\/library\/:userUUID'[\s\S]*?bridgeVersionsIntoStore\(persistedConfig \|\| patched\)/.test(srvSrc));

// ── 7) release plumbing ──
t('configure.html serves a buster-stamped bundle (de-pinned Task 238)', /configure\.js\?v=[0-9]+/.test(htmlSrc));
t('bundle carries the Task 235 markers', jsSrc.includes('draftSnapshotForActivatedVersion') && jsSrc.includes('publishVersionFollow') && jsSrc.includes('versionFollowHideRef'));

console.log(`task235_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
