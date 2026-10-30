// task285r30_unit — r30 directives:
//   1. "don't keep any caches for new users and new configuration, don't cache
//      or don't keep anything after user reload or closes the browser and re
//      open again until users saves anything in the uuid account" — the whole
//      configuration surface is MEMORY-ONLY: boot purge + no localStorage
//      writes for theme/look/changes/preview/sidebar/savedAccounts/lastAccount.
//   2. "if the browser url has uuid and reload the page then make it re-login
//      again without saving any changes until user saves" — session stays
//      memory-only (no token storage), gear deep link re-asks the password,
//      and the activity push is GATED behind a successful Save (one-shot).
//   3. "Once user allow for action motion and orientation, don't keep asking
//      for it … make it accessible to allow and deny from the device setting"
//      — the ONE permission decision is persisted (LS.motionPerm), decided
//      states never call requestPermission() again, sensor events self-heal
//      a device-settings re-allow, and the status row says so.
//   4. Sign-out resets look + theme + feed (nothing config-derived survives).
//   5. uiTheme rides config.look (Save persists, login restores).
// Pure-source: reads the served bundle text (same contract the r26–r29
// suites pin).
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
};

console.log('\n== 1. Boot purge — every unsaved-state survivor key is removed at load ==');
for (const key of ['LS.changes', '"phoenix-look"', 'LS.preview', 'LS.sidebar', 'LS.savedAccounts', 'LS.lastAccount']) {
  check(`purged at boot: ${key}`, new RegExp(`localStorage\\.removeItem\\(${key.replace(/\./g, '\\.')}\\)`).test(js));
}
check('phoenix-theme NOT purged (status.html owns it)', !/localStorage\.removeItem\(LS\.theme\)/.test(js));
check('purge block documents the r30 order', /don't keep any caches for new users and new configuration/.test(js));

console.log('\n== 2. No-write surface — the browser never persists unsaved state again ==');
check('no theme write', !/localStorage\.setItem\(LS\.theme/.test(js));
check('no look mirror write', !/phoenix-look"`?\s*,\s*JSON\.stringify/.test(js) && !/localStorage\.setItem\(LS_LOOK_KEY/.test(js));
check('no changes-feed write', !/localStorage\.setItem\(LS\.changes/.test(js));
check('no preview-draft write', !/localStorage\.setItem\(LS\.preview/.test(js));
check('no sidebar write', !/localStorage\.setItem\(LS\.sidebar/.test(js));
check('no savedAccounts write', !/localStorage\.setItem\(LS\.savedAccounts/.test(js));
check('no lastAccount write', !/localStorage\.setItem\(LS\.lastAccount/.test(js));
check('rememberSavedAccount retired to a no-op', /function rememberSavedAccount\(\)\s*\{\s*\/\* r30: intentional no-op/.test(js));
const survivors = [...js.matchAll(/localStorage\.setItem\(([^,]+),/g)].map((m) => m[1].trim());
check('exactly 3 survivor writes: motionPerm + syncId + pendingSave',
  survivors.length === 3 && survivors.includes('LS.motionPerm') && survivors.includes('LS.syncId') && survivors.includes('LS.pendingSave'),
  `got: ${survivors.join(', ')}`);

console.log('\n== 3. Memory-only boots ==');
check('changeLog boots EMPTY', /const \[changeLog, setChangeLog\] = useState\(\[\]\);/.test(js));
check('theme boots dark every load', /const \[theme, setTheme\] = useState\("dark"\);/.test(js));
check('look boots stock defaults (mirror gone)', /const \[look, setLookState\] = useState\(\(\) => parseLookConfig\(null\)\);/.test(js));
check('preview boots default movie input', /const \[previewInput, setPreviewInput\] = useState\(\(\) => applyScenarioInput\("movie"\)\);/.test(js));
check('sidebar boots expanded', /const \[sidebarCollapsed, setSidebarCollapsed\] = useState\(false\);/.test(js));
check('changeLogRef mirror exists for the sync path', /const changeLogRef = useRef\(\[\]\);/.test(js));

console.log('\n== 4. Activity push gate — only SAVED changes reach the server ledger ==');
check('one-shot gate ref declared', /const activityPushGateRef = useRef\(false\);/.test(js));
check('sync pushes ONLY through the gate', /const push = activityPushGateRef\.current \? changeLogRef\.current\.slice\(0, CHANGE_LOG_CAP\) : \[\];/.test(js));
check('gate drained after a landed push', /activityPushGateRef\.current = false;\s*$\n\s*\}/m.test(js) || /the gate is ONE-SHOT[\s\S]{0,200}activityPushGateRef\.current = false;/.test(js));
check('feed-change effect gated on the push gate', /if \(!changeLog\.length \|\| !activityPushGateRef\.current\) return;/.test(js));
check('saveToAccount opens the gate', /logChange\("Saved configuration to server"\);[\s\S]{0,200}activityPushGateRef\.current = true;/.test(js));
check('createConfiguration opens the gate', /accountApplyAuth\(j\.userUUID, pw1\);[\s\S]{0,320}activityPushGateRef\.current = true;/.test(js));
check('flushPendingAccountSave opens the gate', /clearPendingAccountSave\(\);\s*\n\s*\/\/ r30: the recovered save is a real save[\s\S]{0,80}activityPushGateRef\.current = true;/.test(js));
check('sign-out closes the gate', /setChangeLog\(\[\]\);\s*\n\s*activityPushGateRef\.current = false;/.test(js));

console.log('\n== 5. Motion permission memory — ask ONCE, device settings own the rest ==');
check('LS.motionPerm key exists', /motionPerm: "phoenix-motion-perm"/.test(js));
check('bus boots the stored decision', /JSON\.parse\(localStorage\.getItem\(LS\.motionPerm\) \|\| "null"\)/.test(js));
check('decided states NEVER re-ask', /if \(G\.granted === true \|\| G\.granted === "denied"\) return;/.test(js));
check('real outcomes recorded once', /motionPermStore\(res\)/.test(js) && /motionPermStore\(p\)/.test(js));
check('retryable failures NOT recorded', /bad gesture — retryable, NOT recorded/.test(js));
check('engine self-heals a device-settings re-allow', /if \(G && G\.granted === "denied"\) \{ G\.granted = true; G\.state = "granted"; if \(G\.store\) G\.store\("granted"\); \}/.test(js));
check('recorder exposed to the engine', /window\.__phxGyro\.store = motionPermStore;/.test(js));
check('denied copy: stays denied until device settings', /It stays denied — no more prompts — until you re-enable it in your device settings/.test(js));
check('undecided copy: asked only this once', /you will be asked only this once; the choice is remembered/.test(js));
check('granted-no-data copy: no re-ask promise', /remembered — you will not be asked again/.test(js));

console.log('\n== 6. uiTheme rides the saved config ==');
check('LOOK_DEFAULTS carries uiTheme', /uiTheme: "dark",/.test(js));
check('buildConfig spreads the LIVE theme state', /config\.look = JSON\.stringify\(\{ \.\.\.look, uiTheme: theme \}\);/.test(js));
check('applyServerConfig restores the saved theme', /if \(restoredLook\.uiTheme === "light" \|\| restoredLook\.uiTheme === "dark"\) setTheme\(restoredLook\.uiTheme\);/.test(js));
check('Reset themes preserves the base theme', /setLook\(\{ \.\.\.LOOK_DEFAULTS, uiTheme: look\.uiTheme \}/.test(js));

console.log('\n== 7. Sign-out resets the whole session view ==');
check('sign-out resets the look', /setLook\(\{ \.\.\.LOOK_DEFAULTS \}\);\s*\n\s*setTheme\("dark"\);/.test(js));
check('sign-out clears the feed', /setChangeLog\(\[\]\);/.test(js));

console.log('\n== 8. Session + deep link — reload re-asks the password ==');
check('no auth token in any storage', !/(sessionStorage|document\.cookie)/.test(js));
check('gear deep link still auto-opens the locked login', /openLogin\(urlConfigUuid\);\s*\n\s*setLoginUuidLocked\(true\);/.test(js));
check('delete flow clears legacy registry keys', /try \{ localStorage\.removeItem\(LS\.savedAccounts\); \} catch \{\}/.test(js));

console.log('\n== 9. Version + busters bumped in the same release ==');
const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
check('addon VERSION semver (version-agnostic per r21 rule)', /const VERSION = '\d+\.\d+\.\d+';/.test(indexSrc));
check('configure.html serves versioned js/css busters (version-agnostic)', /configure\.css\?v=\d+/.test(html) && /configure\.js\?v=\d+/.test(html));

console.log(`\n====================================================`);
console.log(`task285r30_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
