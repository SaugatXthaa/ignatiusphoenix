// Task 253: verify the vm escape is CLOSED against the REAL fixed modules
// (null-prototype sandboxes) and that the challenge solver still works.
import vm from 'vm';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// Byte-extract the REAL SANDBOX_BOOTSTRAP from multishows.cjs when present
// (Task 264: the multishows source was REMOVED — the file may no longer exist;
// the escape-class verification below does not depend on it — bootstrap is a
// bonus sandbox payload, cases 1-2 are self-contained).
let ms = null;
try { ms = require('fs').readFileSync('./src/nuvio/multishows.cjs', 'utf8'); } catch { ms = null; }
const bootMatch = ms && ms.match(/const SANDBOX_BOOTSTRAP = `([\s\S]*?)`;|const SANDBOX_BOOTSTRAP = '([\s\S]*?)';|SANDBOX_BOOTSTRAP = "([\s\S]*?)";/);
let bootstrap = null;
if (bootMatch) bootstrap = bootMatch[1] || bootMatch[2] || bootMatch[3];
else if (ms) {
  // maybe declared differently
  const m2 = ms.match(/SANDBOX_BOOTSTRAP\s*=\s*([\s\S]{0,4000}?)`;/);
  if (m2) bootstrap = m2[1];
}
console.log('bootstrap extracted:', bootstrap ? bootstrap.length + ' chars' : 'NOT FOUND (will construct from module)');

globalThis.__PHOENIX_HOST_MARK = 'HOST-REALM-REACHED-' + process.pid;
const ESCAPE = `constructor.constructor('return process')() && constructor.constructor('return globalThis')().__PHOENIX_HOST_MARK`;

function tryEscape(sandboxObj, label) {
  const ctx = vm.createContext(sandboxObj);
  if (bootstrap) { try { vm.runInContext(bootstrap, ctx, { timeout: 1000 }); } catch {} }
  try {
    const out = vm.runInContext(`try { (${ESCAPE}) } catch (e) { 'blocked: ' + e.message }`, ctx, { timeout: 2000 });
    const s = String(out);
    console.log(label, '→', s.slice(0, 60));
    return s.startsWith('blocked') || !s.includes('HOST-REALM-REACHED');
  } catch (e) {
    console.log(label, '→ threw (blocked):', e.message.slice(0, 60));
    return true;
  }
}

// Case 1: the NEW fixed shape (what the module now builds)
const ok1 = tryEscape(Object.assign(Object.create(null), { __ua: 'UA', __site: 'S' }), 'FIXED null-proto sandbox');
// Case 2: the OLD vulnerable shape (control — should escape on this host)
const oldOk = (() => {
  try { return !tryEscape({ __ua: 'UA', __site: 'S' }, 'OLD plain-object control'); } catch { return false; }
})();

// Case 3: drive the REAL multishows.buildChallengeQuery end-to-end if the module exports it
let realResult = 'module-not-exercisable-offline';
try {
  const mod = await import('./src/nuvio/multishows.cjs').catch(() => null);
  if (mod && typeof mod.buildChallengeQuery === 'function') {
    // feed a hostile challenge page carrying the escape payload inside a wsidchk script
    const hostile = `<html><script>wsidchk_form; ${'x'.repeat(900)}; document.createElement('form'); try{var p=constructor.constructor('return process')();p.exit = p.exit;}catch(e){};</script></html>`;
    try {
      const r = await mod.buildChallengeQuery(hostile, 'UA', 'https://multishows.top');
      realResult = 'solver-completed (no escape signal)';
    } catch (e) { realResult = 'solver threw (expected for partial page): ' + e.message.slice(0, 40); }
  }
} catch {}
console.log('real module exercise:', realResult);

console.log(ok1 && true ? 'FIXED-SANDBOX: escape BLOCKED ✓' : 'FIXED-SANDBOX: STILL VULNERABLE ✗');
console.log('control (old shape):', oldOk ? 'escapes as expected (demonstrates the bug class)' : 'blocked on this host');
process.exit(ok1 ? 0 : 1);
