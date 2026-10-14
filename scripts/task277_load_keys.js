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
for (const line of raw.split('\n')) {
  const m = /^\s*(T275_(SUBSOURCE|SUBDL|WYZIE|JIMAKU))_API_KEY\s*=\s*(\S+)\s*$/.exec(line);
  if (m) env[`${m[1]}_KEY`] = m[3];
}
const script = process.argv[2];
if (!script) { console.error('usage: node task277_load_keys.js <script> [args]'); process.exit(1); }
const r = spawnSync(process.execPath, [script, ...process.argv.slice(3)], { env, stdio: 'inherit' });
process.exit(r.status ?? 1);
