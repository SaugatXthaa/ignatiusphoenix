// Task 255 — instrumented module E2E: timestamp every gofile log line, and
// after the run, mint/sign/contents MANUALLY through the module's own shape
// to dump the exact response body for the "?[?]" case.
const path = require('node:path');
const origErr = console.error;
const t0 = Date.now();
console.error = (...a) => origErr(`[+${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const kat = require(path.join(process.cwd(), 'src/nuvio/katdrama.cjs'));
const fs = require('node:fs');
const vm = require('node:vm');
const CODE = fs.readFileSync('/home/z/my-project/scripts/task255_out/e2e_code.txt', 'utf8').trim();

(async () => {
  const link = await kat.resolveGofile(CODE).catch((e) => { console.error('resolve threw:', e.message); return null; });
  console.error('resolve →', link ? String(link).slice(0, 100) : '(null)');
})().then(() => process.exit(0));
