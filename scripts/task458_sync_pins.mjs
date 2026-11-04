// Task 458 — pins for the resolveHubDrive candidate order + the Task-458
// surfaces. Static source-shape pins (the live upstream behavior is covered by
// task458_full_chain_probe.mjs / task458_fsl_probe.mjs evidence runs and the
// production /dl check); the order CANNOT silently revert after this suite.
import fs from 'node:fs';
const ROOT = '/home/z/my-project/phoenix-analysis';
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const src = fs.readFileSync(`${ROOT}/src/utils/playtimeResolve.js`, 'utf8');

// ── A. candidate order inside resolveHubDrive ──
const fnStart = src.indexOf('export async function resolveHubDrive');
const fnEnd = src.indexOf('export async function resolveVideasy');
const body = src.slice(fnStart, fnEnd);
t('A1 resolveHubDrive exists', fnStart !== -1 && fnEnd !== -1);

const dlIdx = body.indexOf('const dl = findBtn(/Download File/i);');
const fslIdx = body.indexOf("const fsl = findBtn(/FSL v2|FSLv2|Stream Server|FSL Server|Stream\\b/i);");
const fastIdx = body.indexOf("const fast = findBtn(/10Gbps/i);");
const pxIdx = body.indexOf('const px = buttons.find(b => /pixeldrain');
t('A2 all four candidate anchors present', dlIdx !== -1 && fslIdx !== -1 && fastIdx !== -1 && pxIdx !== -1,
  `dl=${dlIdx} fsl=${fslIdx} fast=${fastIdx} px=${pxIdx}`);
t('A3 order: Download File first', dlIdx !== -1 && dlIdx < fslIdx && dlIdx < fastIdx && dlIdx < pxIdx);
t('A4 order: FSL/Stream above 10Gbps (the Task-458 seekability fix)', fslIdx !== -1 && fslIdx < fastIdx);
t('A5 order: pixeldrain last', pxIdx !== -1 && pxIdx > fastIdx && pxIdx > fslIdx);

// ── B. the gates ride along unchanged ──
t('B1 FSL candidate keeps its headerless+Referer probe gate', /const noRef = await probeStatus\(fsl\.href, \{\}\);/.test(body) && /const withRef = await probeStatus\(fsl\.href, \{ Referer: driveUrl \}\);/.test(body));
t('B2 FSL Referer-gated class still wraps /proxy (header injection)', /\/proxy\?url=\$\{encodeURIComponent\(fsl\.href\)\}&referer=\$\{encodeURIComponent\(driveUrl\)\}/.test(body));
t('B3 10Gbps google class still ships the /range-proxy wrap (fail-open)', /\/range-proxy\?url=\$\{encodeURIComponent\(resolved\)\}/.test(body));
t('B4 10Gbps non-google finals keep the shallow probe adoption', /const probe = await probeStatus\(resolved, \{\}\);\s*\n\s*if \(probe\.status === 200 \|\| probe\.status === 206\) return \{ location: resolved \};/.test(body));
t('B5 Download File keeps the two-probe flap-tolerant gate', /const p1 = await probeStatus\(dl\.href, headers\);/.test(body) && /const p2 = await probeStatus\(dl\.href, headers\);/.test(body) && /setTimeout\(r, 800\)/.test(body));
t('B6 pixeldrain keeps the /api/file transform', /pixeldrain\.dev\/api\/file\/\$\{id\}/.test(body));

// ── C. the docstring carries the measured rationale (future readers) ──
t('C1 docstring names the measured R2 206 evidence', /R2 finals that answer true 206 \+ Content-Range at shallow\s*\* AND mid-file offsets/.test(src));
t('C2 docstring names the google linear class (Task 183/199)', /the Task-183\/199 linear class/.test(src));
t('C3 docstring pins the fail-open contract (10Gbps-only pages unchanged)', /pages with ONLY a 10Gbps button still reach Candidate 3/.test(src));
t('C4 docstring references the user report it fixes', /not seekable/.test(src));

// ── D. version + suite markers ──
t('D1 VERSION bumped to 1.9.248', fs.readFileSync(`${ROOT}/src/index.js`, 'utf8').includes("const VERSION = '1.9.248';"));
t('D2 task110 stale pins re-aimed (subsro roster + Task-457 save shape)', /'subsro'\]\)\);/.test(fs.readFileSync(`${ROOT}/scripts/task110_config_sync.mjs`, 'utf8')) && /void runLiveKeyTest\(\)/.test(fs.readFileSync(`${ROOT}/scripts/task110_config_sync.mjs`, 'utf8')));

console.log(`\n${pass}/${pass + fail} passed${fail ? ' — FAILURES PRESENT' : ' — ALL GREEN'}`);
process.exit(fail ? 1 : 0);
