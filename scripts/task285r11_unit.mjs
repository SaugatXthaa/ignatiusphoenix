// Task 285 r11 unit — the two user-reported fixes on top of the verbatim
// d79653f revert:
//   1. Copy icons (UUID / Install URL) getting stuck until refresh —
//      copyPlain must be gesture-safe (execCommand FIRST inside the click,
//      async clipboard only a backup, watchdog on a hung backup promise).
//   2. "Sign in with your addon URL" dead-ending on bare-uuid addon URLs —
//      adoptFromAddonUrl must prefill the login UUID and hand over to the
//      password step (Task 252 forbids UUID-only takeover, so adopt without
//      a PHX1 credential is impossible; the handoff is the honest path).
// Plus: busters bumped so users actually receive the new bundle, VERSION
// bumped so the deploy is identifiable, and NOTHING ELSE changed vs d79653f.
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

// ── 1. Brace-counting extractor (kept for the copy-plain behavioral tests) ──
// r12 UPDATE: parseAddonCredential itself was REMOVED (user order: the whole
// "Or sign in with your addon URL" feature is gone) — its behavioral matrix
// was retired with it; the r12 suite asserts the removal.
const grabClient = (name) => {
  const start = clientSrc.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found in configure.js`);
  let i = clientSrc.indexOf('{', start), depth = 0;
  for (; i < clientSrc.length; i++) {
    const c = clientSrc[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return clientSrc.slice(start, i + 1); }
  }
  throw new Error(`${name}: unbalanced braces`);
};

// ── 2. copyPlain behavioral simulation (the stuck-icon fix) ──
const grabFns = ['copyTextSync', 'copyPlain'].map(grabClient).join('\n');

function runCopyPlain({ execOk, clipMode }) {
  // clipMode: 'hang' (the iOS stale-activation bug — promise never settles),
  // 'ok', 'reject', 'absent'.
  const calls = { copied: [], exec: 0, writeText: 0, timers: [] };
  const state = { copiedField: null };
  const setCopiedField = (v) => { state.copiedField = v; if (v !== null) calls.copied.push(v); };
  const document = {
    body: { appendChild() {}, removeChild() {} },
    createElement() {
      return {
        value: '', style: { cssText: '' }, contentEditable: '', readOnly: false,
        focus() {}, select() {}, remove() {}, setAttribute() {},
        setSelectionRange() {},
      };
    },
    execCommand() { calls.exec += 1; return execOk; },
  };
  const asyncOk =
    clipMode === 'hang' ? new Promise(() => {}) :
    clipMode === 'ok' ? Promise.resolve(true) :
    clipMode === 'reject' ? Promise.reject(new Error('denied')) :
    Promise.resolve(false);
  const navigator = clipMode === 'absent'
    ? {}
    : { clipboard: { writeText() { calls.writeText += 1; return asyncOk; } } };
  const window = { setTimeout(fn, ms) { calls.timers.push(ms); const t = setTimeout(fn, Math.min(ms, 25)); if (t && t.unref) t.unref(); return t; } };
  const sandbox = new Function(
    'document', 'navigator', 'window', 'setCopiedField', 'copiedRef',
    `${grabFns}
     return function copyPlainShim(text, field) { return copyPlain(text, field); };`,
  )(document, navigator, window, setCopiedField, { current: null });
  return { run: (t, f) => sandbox(t, f), calls, state };
}

// The reported bug: iOS writeText HANGS. The fix must (a) still run
// execCommand synchronously — the copy happens, (b) report feedback without
// awaiting the hung promise.
{
  const s = runCopyPlain({ execOk: true, clipMode: 'hang' });
  s.run('a75ec923-302e-4c7e-9342-c6db5c18cd1c', 'uuid');
  check(s.calls.exec === 1, 'copyPlain iOS-hang: execCommand ran synchronously inside the gesture');
  check(s.calls.copied.includes('uuid'), 'copyPlain iOS-hang: feedback fired (no dead button)');
  check(s.calls.timers.length >= 1 && s.calls.timers[0] === 1400, 'copyPlain iOS-hang: only the icon-reset timer scheduled (no dependence on the hung promise)');
}

// Strict webview: execCommand unavailable AND clipboard hangs → the watchdog
// must turn the dead button into feedback within its window.
{
  const s = runCopyPlain({ execOk: false, clipMode: 'hang' });
  s.run('https://ignatiusphoenix.onrender.com/a75ec923-302e-4c7e-9342-c6db5c18cd1c/manifest.json', 'url');
  check(s.calls.copied.length === 0, 'copyPlain watchdog: no feedback while the backup is still pending');
  await new Promise((r) => setTimeout(r, 60));
  check(s.calls.copied.includes('url'), 'copyPlain watchdog: hung backup → watchdog fired feedback');
}

// Normal desktop: execCommand fails, async API succeeds → feedback from the
// settle path exactly once.
{
  const s = runCopyPlain({ execOk: false, clipMode: 'ok' });
  s.run('x', 'uuid');
  await new Promise((r) => setTimeout(r, 20));
  check(s.calls.copied.filter((f) => f === 'uuid').length === 1, 'copyPlain async-ok: exactly one feedback');
}

// Clipboard absent entirely (old webviews): legacy-only path still reports.
{
  const s = runCopyPlain({ execOk: true, clipMode: 'absent' });
  s.run('x', 'url');
  check(s.calls.exec === 1 && s.calls.copied.includes('url'), 'copyPlain legacy-only: execCommand + feedback');
}

// ── 3. Shipped-code markers (r12: the adopt/handoff code is GONE) ──
check(clientSrc.includes('Task 285 r11'), 'markers: r11 comment present in configure.js');
check(/function copyPlain\([\s\S]*?copyTextSync\(text\)/.test(clientSrc), 'markers: copyPlain is gesture-safe (copyTextSync first)');
check(clientSrc.includes("if (!settled.v) legacyThenManual();"), 'markers: copyAddonUrl watchdog on a hung write() present');
check(!clientSrc.includes('No credential found — use the addon URL that contains the PHX1'), 'markers: the old bare-uuid DEAD END is gone');
check(!clientSrc.includes('filled in — that URL has no embedded password'), 'markers: bare-uuid handoff removed with the adopt feature (r12)');
check(clientSrc.includes('document.getElementById("login-pw-input")'), 'markers: post-reset handback still focuses the password field');
check(!clientSrc.includes('Or sign in with your addon URL'), 'markers: the adopt section REMOVED (r12 user order)');
check(!clientSrc.includes('adoptFromAddonUrl'), 'markers: adopt flow removed (r12 user order)');

// ── 4. Busters + VERSION (users must actually RECEIVE the fix) ──
check(/\/public\/configure\.css\?v=\d+/.test(htmlSrc), 'busters: css versioned (version-agnostic per r21 rule)');
check(/\/public\/configure\.js\?v=\d+/.test(htmlSrc), 'busters: js versioned (version-agnostic per r21 rule)');
check(/const VERSION = '\d+\.\d+\.\d+';/.test(indexSrc), 'version: semver (version-agnostic per r21 rule)');

// ── 5. Diff scope vs d79653f (r12-aware) ──
// r11 was client-only over verbatim d79653f; r12 additionally removes the
// adopt route (index.js) + adoptCompactAccount and adds resetAccountPassword
// (userStore.cjs). The allowed file set grows accordingly.
const diffStat = execSync('git diff --name-only d79653f -- .', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
  .trim().split('\n').filter(Boolean).sort();
// APP code that ships to Render must be EXACTLY these files; suite
// scripts under scripts/ are allowed to change (they never deploy).
// r14 adds: status.html (status-area UI), HubCloud.js (parallel hub extraction),
// streamGate.cjs (file-level alive TTL).
const appDiff = diffStat.filter((f) => !f.startsWith('scripts/') && fs.existsSync(new URL('../' + f, import.meta.url).pathname)); // r19: deleted files (dead-code sweep) are no longer part of the shipped scope
check(JSON.stringify(appDiff) === JSON.stringify([".gitignore", "memory.md", "package-lock.json", "package.json", "public/configure.css", "public/configure.html", "public/configure.js", "public/logo.png", "public/status.html", "public/vendor/BUSTER.md", "public/vendor/react-dom-client.mjs", "public/vendor/react-dom.mjs", "public/vendor/react.mjs", "public/vendor/scheduler.mjs", "rules.md", "src/extractor/AnimeDirect.js", "src/extractor/ExtractorRegistry.js", "src/extractor/HubCloud.js", "src/extractor/HubExtractor.js", "src/extractor/SuperVideo.js", "src/index.js", "src/nuvio/4khdhub_one.cjs", "src/nuvio/atlantic.cjs", "src/nuvio/mapple.cjs", "src/source/AnimeLover.js", "src/source/Animo.js", "src/source/CineLite.js", "src/source/CineWave.js", "src/source/Gogo.js", "src/source/Mapple.js", "src/source/NikaStream.js", "src/source/index.js", "src/utils/Fetcher.js", "src/utils/SourceMonitor.js", "src/utils/StreamResolver.js", "src/utils/addonConfig.cjs", "src/utils/cf-fetch.cjs", "src/utils/configSync.cjs", "src/utils/formatter.cjs", "src/utils/metaProbe.js", "src/utils/opensubtitlesXmlRpc.cjs", "src/utils/sourceRegistry.cjs", "src/utils/sqlPool.cjs", "src/utils/streamCacheStore.cjs", "src/utils/streamGate.cjs", "src/utils/subSanitize.cjs", "src/utils/subtitleProviders.js", "src/utils/subtitleText.js", "src/utils/userStore.cjs", "worklog.md"]),
  `app diff scope: r14+r17 files vs d79653f (got: ${appDiff.join(', ')})`);

// index.js diff must carry the VERSION bump and the adopt→reset route swap.
const indexDiff = execSync('git diff d79653f -- src/index.js', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
check(/[-+]const VERSION = '\d+\.\d+\.\d+';/.test(indexDiff),
  'index.js diff: VERSION line changed vs baseline (version-agnostic per r21 rule)');
check(indexDiff.includes("-app.post('/api/config/adopt'") && indexDiff.includes("+app.post('/api/credential/reset'"),
  'index.js diff: adopt route replaced by the credential-reset route');

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
