// Task 277 — silent subtitle-key loader for local probes.
// Reads repo-external /home/z/my-project/secrets.env (never committed),
// maps T275_<PROVIDER>_API_KEY → process.env.T275_<PROVIDER>_KEY shape
// the task270/task277 suites expect, then runs the given script.
// Usage: node scripts/task277_load_keys.js <script.mjs> [args...]
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const envPath = '/home/z/my-project/secrets.env';
const raw = readFileSync(envPath, 'utf8');
const env = { ...process.env };
// Task 283 lesson: the Task-282 secrets re-persist wrote `export T275_…=` lines —
// the old `^\s*T275_` anchor silently matched ZERO lines and key-gated suites ran
// with empty keys (indistinguishable from honest upstream zeros). Accept an
// optional `export ` prefix and WARN loudly when any of the 4 keys is missing.
for (const line of raw.split('\n')) {
  const m = /^\s*(?:export\s+)?(T275_(SUBSOURCE|SUBDL|WYZIE|JIMAKU))_API_KEY\s*=\s*(\S+)\s*$/.exec(line);
  if (m) env[`${m[1]}_KEY`] = m[3];
}
const EXPECTED = ['T275_SUBSOURCE_KEY', 'T275_SUBDL_KEY', 'T275_WYZIE_KEY', 'T275_JIMAKU_KEY'];
const missing = EXPECTED.filter((k) => !env[k]);
if (missing.length) {
  console.error(`[task277_load_keys] WARNING: ${missing.length}/4 subtitle keys NOT loaded (${missing.join(', ')}) — key-gated rounds will return honest zeros, NOT product failures`);
}
const script = process.argv[2];
if (!script) { console.error('usage: node task277_load_keys.js <script> [args]'); process.exit(1); }
const r = spawnSync(process.execPath, [script, ...process.argv.slice(3)], { env, stdio: 'inherit' });
process.exit(r.status ?? 1);
