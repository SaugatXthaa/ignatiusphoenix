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

// ── 1. parseAddonCredential verbatim (drives the handoff decision) ──
// Brace-counting extractor — the naive /\n}/ regex truncates functions that
// are nested (copyPlain lives inside App at 2-space indent).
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
const { parseAddonCredential } = new Function(`${grabClient('parseAddonCredential')}; return { parseAddonCredential };`)();

// The USER'S actual paste (img_5169): a bare-uuid install URL — the shape
// that dead-ended with "No credential found" at d79653f.
let p = parseAddonCredential('https://ignatiusphoenix.onrender.com/a75ec923-302e-4c7e-9342-c6db5c18cd1c/manifest.json');
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc === null, 'parse: user bare-uuid install URL → uuid found, enc null (handoff path)');

p = parseAddonCredential('https://ignatiusphoenix.onrender.com/stremio/a75ec923-302e-4c7e-9342-c6db5c18cd1c/PHX1.MozE6U1_LaiYTAhVChZirueDqXWFULpcM_772buUvDtrLmJjRl4s5Bv00w/manifest.json');
check(p.uuid === 'a75ec923-302e-4c7e-9342-c6db5c18cd1c' && p.enc?.startsWith('PHX1.'), 'parse: compact PHX1 URL → adopt path still intact');

p = parseAddonCredential('https://ignatiusphoenix.onrender.com/');
check(p.uuid === null && p.enc === null, 'parse: bare domain paste → both null (guidance error)');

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

// ── 3. Shipped-code markers ──
check(clientSrc.includes('Task 285 r11'), 'markers: r11 comment present in configure.js');
check(/function copyPlain\([\s\S]*?copyTextSync\(text\)/.test(clientSrc), 'markers: copyPlain is gesture-safe (copyTextSync first)');
check(clientSrc.includes("if (!settled.v) legacyThenManual();"), 'markers: copyAddonUrl watchdog on a hung write() present');
check(!clientSrc.includes('No credential found — use the addon URL that contains the PHX1'), 'markers: the old bare-uuid DEAD END is gone');
check(clientSrc.includes('filled in — that URL has no embedded password'), 'markers: bare-uuid handoff message present');
check(clientSrc.includes('document.getElementById("login-pw-input")'), 'markers: handoff focuses the password field');
check(clientSrc.includes('Or sign in with your addon URL'), 'markers: the adopt section itself is untouched (r7 verbatim)');
check(clientSrc.includes('adoptFromAddonUrl'), 'markers: adopt flow still wired');

// ── 4. Busters + VERSION (users must actually RECEIVE the fix) ──
check(htmlSrc.includes('/public/configure.css?v=176'), 'busters: css v=176');
check(htmlSrc.includes('/public/configure.js?v=221'), 'busters: js v=221');
check(/const VERSION = '1\.9\.40';/.test(indexSrc), 'version: 1.9.40');

// ── 5. Surgical diff — NOTHING outside the fix scope changed vs d79653f ──
const diffStat = execSync('git diff --name-only d79653f -- .', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
  .trim().split('\n').filter(Boolean).sort();
check(JSON.stringify(diffStat) === JSON.stringify(['public/configure.html', 'public/configure.js', 'src/index.js']),
  `diff scope: only configure.js + configure.html + index.js changed vs d79653f (got: ${diffStat.join(', ')})`);

// index.js must differ from d79653f ONLY in the VERSION line.
const indexDiff = execSync('git diff d79653f -- src/index.js', { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
const indexChangedLines = indexDiff.split('\n').filter((l) => (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---'));
check(indexChangedLines.length === 2 && indexChangedLines[0] === "-const VERSION = '1.9.36';" && indexChangedLines[1] === "+const VERSION = '1.9.40';",
  'index.js diff: VERSION line only (d79653f server code otherwise verbatim)');

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
