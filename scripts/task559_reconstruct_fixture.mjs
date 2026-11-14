#!/usr/bin/env node
// Task 559 fixture reconstruction (Task-564 doctrine, reusable after every sandbox recycle
// that wipes download/): fetch the surviving fallback gist (969dec572e235ee9d4565163f2f66dfd,
// "Badges-B&W(New&Less).json", owner SaugatXthaa) → apply the Task-545 data transform (the 8
// RESTORE_IDS patterns restored to the Task-509 fixture versions, everything else
// byte-identical) → /tmp/pack544.json, then run scripts/task559_fix_lang_sub_pack.mjs to
// regenerate download/PhoeniX_badge_language_subtitle_fixed_task559.json.
// NOTE: task545_badge_pack_fix.mjs itself cannot run since Task 549 deleted
// src/utils/badgeEngine.cjs (by design) — this script carries only its DATA transform,
// no engine dependency.
import { writeFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const req = createRequire(import.meta.url);

// ① the live fallback gist bytes (authed API GET; the token is never echoed)
const token = readFileSync(ROOT + '.secrets/gh-token', 'utf8').trim();
const res = await fetch('https://api.github.com/gists/969dec572e235ee9d4565163f2f66dfd', {
  headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'phoenix-task559-recon', Accept: 'application/vnd.github+json' },
});
if (!res.ok) { console.error('gist GET failed:', res.status); process.exit(1); }
const gj = await res.json();
const file = gj.files && (gj.files['Badges-B&W(New&Less).json'] || Object.values(gj.files)[0]);
if (!file || !file.content) { console.error('gist carries no file content', Object.keys(gj.files || {})); process.exit(1); }
const live = JSON.parse(file.content);
console.log('live gist filters:', (live.filters || []).length, 'groups:', (live.groups || []).length);

// ② the Task-545 data transform: restore the 8 corrupted patterns from the Task-509 fixture
const RESTORE_IDS = ['a-dd-dv', 'a-dtsx-hdma', 'a-dtsx-hd', 'a-dtsx', 'ch-20', 'ch-51', 'ch-61', 'ch-71'];
const fixed509 = req(ROOT + 'scripts/fixtures/owner_badges_gist_task509.json');
const fix509 = new Map((fixed509.filters || []).filter((f) => RESTORE_IDS.includes(f.id)).map((f) => [f.id, f.pattern]));
const out = JSON.parse(JSON.stringify(live));
let restored = 0;
for (const f of out.filters || []) {
  if (RESTORE_IDS.includes(f.id) && fix509.has(f.id)) { f.pattern = fix509.get(f.id); restored++; }
}
if (restored !== RESTORE_IDS.length) console.error(`WARN: restored ${restored}/${RESTORE_IDS.length}`);
writeFileSync('/tmp/pack544.json', JSON.stringify(out));
console.log('task544-corrected pack written: /tmp/pack544.json (restored ' + restored + ' patterns)');

// ③ the Task-559 generator → the deliverable (the sandbox download dir, not the repo)
import { mkdirSync } from 'node:fs';
mkdirSync('/home/z/my-project/download', { recursive: true });
execFileSync('node', [ROOT + 'scripts/task559_fix_lang_sub_pack.mjs', '/tmp/pack544.json', '/home/z/my-project/download/PhoeniX_badge_language_subtitle_fixed_task559.json'], { stdio: 'inherit' });
console.log('reconstruction complete');
