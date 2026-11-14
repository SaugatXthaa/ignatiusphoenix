// Task 562 — production verifier (owner: "fix it to update if the gist is not removed").
//   §1 served bytes: the live deploy carries the Task-562 update laws (verdict-keyed delete
//      entry + the 422 content-only belt + the flattened GitHub errors) and the v=51 family
//      + VERSION 1.9.359;
//   §2 the REAL remembered gist (read-only): 97ae62e… still live on GitHub with our pack file
//      (the exact state that 422'd every update before the fix);
//   §3 no real gist is created, patched, or deleted here — the only GitHub touch is a GET.
// Run: node scripts/task562_prod_verify.mjs
const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
const REAL_GIST = '97ae62e19b71524527e0ce921ee9e4b5';

let pass = 0, fail = 0;
const t = (name, ok, got) => {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 200) + ')' : '')); }
};

/* §1 served bytes */
const [chipHtml, appJs, manifest, cfgJs, cat] = await Promise.all([
  fetch(BASE + '/chip/?v=51').then((r) => r.text()),
  fetch(BASE + '/chip/app.js?v=51').then((r) => r.text()),
  fetch(BASE + '/manifest.json').then((r) => r.json()),
  fetch(BASE + '/public/configure.js?v=300').then((r) => r.text()),
  fetch(BASE + '/chip/catalog.js?v=51').then((r) => r.text()),
]);
t('P1 manifest 1.9.359', manifest.version === '1.9.359', manifest.version);
t('P2 /chip/ data-v="51"', chipHtml.includes('data-v="51"'));
t('P3 app.js serves the verdict-keyed delete law',
  /const legacySeen = !!\(gistVerify && gistVerify\.legacyFile === true\);/.test(appJs) &&
  /const patchFiles = legacySeen \? \{ \.\.\.files, \[LEGACY_GIST_FILE\]: null \} : \{ \.\.\.files \};/.test(appJs) &&
  !/const patchFiles = \{ \.\.\.files, 'chip-badges\.json': null \};/.test(appJs));
t('P4 app.js serves the 422 content-only belt',
  /if \(r\.status === 422 && legacySeen\) \{/.test(appJs) &&
  /body: JSON\.stringify\(\{ files, description: 'PhoeniX Stream Badge pack for Nuvio' \}\)/.test(appJs));
t('P5 app.js serves the legacyFile verdict record',
  /const legacyFile = gistJson \? Object\.prototype\.hasOwnProperty\.call\(gistJson\.files \|\| \{\}, LEGACY_GIST_FILE\) : null;/.test(appJs));
t('P6 app.js flattens GitHub errors[] (no [object Object] formatter left)',
  /const fmt = \(x\) => \{/.test(appJs) && !/x\.message\) \|\| x/.test(appJs));
t('P7 configure.js rides iframe busters v=546', (cfgJs.match(/v=546/g) || []).length === 2, (cfgJs.match(/v=546/g) || []).length);
t('P8 catalog.js CHIP_V "50"', cat.includes('window.CHIP_V = "51"'));

/* §2 the REAL gist — READ-ONLY (the exact gist whose update 422'd before the fix).
 * The GET rides the repo PAT when present (authenticated 5,000/h) and falls back to the
 * headerless GET; either way NOTHING is written and the token itself is never printed. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
{
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'phoenix-task562-prod-verify' };
  try { headers.Authorization = 'Bearer ' + readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.secrets', 'gh-token'), 'utf8').trim(); } catch { /* headerless fallback */ }
  const r = await fetch(`https://api.github.com/gists/${REAL_GIST}`, { headers });
  t('P9 the real remembered gist is live on GitHub (HTTP 200)', r.status === 200, r.status);
  if (r.status === 200) {
    const j = await r.json();
    const files = Object.keys(j.files || {});
    t('P10 the real gist carries our pack file', files.includes('PhoeniX-badges.json'), files);
    t('P11 the real gist carries NO legacy file (content-only updates apply to it)',
      !files.includes('chip-badges.json'), files);
    t('P12 the real gist owner matches the remembered account', j.owner && j.owner.login === 'SaugatXthaa', j.owner && j.owner.login);
  }
  const raw = await fetch(`https://gist.githubusercontent.com/SaugatXthaa/${REAL_GIST}/raw/PhoeniX-badges.json`, { redirect: 'follow' });
  t('P13 the pinned raw import URL serves the pack (HTTP 200)', raw.status === 200, raw.status);
  if (raw.status === 200) {
    const pack = await raw.json();
    t('P14 the served pack is a real badge pack (groups + filters)',
      Array.isArray(pack.groups) && pack.groups.length > 0 && Array.isArray(pack.filters) && pack.filters.length > 0,
      { groups: (pack.groups || []).length, filters: (pack.filters || []).length });
  }
}

console.log(`\ntask562_prod_verify: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
