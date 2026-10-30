// Task 285 r22 — security-audit full run (run-1 with the staged methodology)
// Parent-side generator for run-metadata.json + coverage-ledger.json.
// coverage_id encoding per RECONNAISSANCE.md: NFC, RFC3986 percent-encode
// (unreserved = A-Z a-z 0-9 - . _ ~), join surface::boundary::subsystem::attack_class.
'use strict';
const fs = require('fs');
const path = require('path');

const OUT = '/home/z/my-project/security-audit-skill/ignatiusphoenix/run-1';
fs.mkdirSync(OUT, { recursive: true });

// ---------- run-metadata.json ----------
const metadata = {
  run_id: 'ignatiusphoenix-run-1',
  repo: 'ignatiusphoenix',
  target: '/home/z/my-project/phoenix-fix',
  source_ref: 'git 7110f11 (origin/main, Task 285 r21, VERSION 1.9.53), worktree clean',
  profile: 'standard',
  scope_paths: ['src/', 'public/', 'package.json'],
  budget: null,
  execution_policy: 'sandboxed-source-and-local-only',
  companion_files: [
    'ATTACK-CLASSES.md',
    'WEB-PROTOCOL-AND-AUTH.md',
    'DATA-ISOLATION-AND-LIFECYCLE.md',
    'CLIENT-SIDE.md',
    'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md',
    'CLOUD-AND-DEPLOYMENT.md',
    'SUPPLY-CHAIN-AND-RELEASE.md'
  ],
  prior_runs: 'No compatible prior coverage-ledger.json/findings.json found in the environment. Code comments reference two earlier ad-hoc audit rounds (Task 252 run-1: unauth-stream-sweep-amplification fixed; Task 254 run-2: xff-leftmost bypass fixed; Task 253: stream-cache retention fixed) — treated as prior code-comment evidence, not a ledger; all such areas re-hunted this run.',
  shared_file_owner: 'parent (main agent)',
  run_status: 'in_progress'
};
fs.writeFileSync(path.join(OUT, 'run-metadata.json'), JSON.stringify(metadata, null, 2));

// ---------- coverage ledger ----------
const enc = (s) => [...Buffer.from(s.normalize('NFC'), 'utf8')]
  .map(b => (/^[A-Za-z0-9\-._~]$/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0')))
  .join('');

const AC = 'ATTACK-CLASSES.md#';
const units = [];
function unit(surface, boundary, subsystem, attackClass, startingPaths, companions, excluded, wave = 1) {
  units.push({
    coverage_id: [surface, boundary, subsystem, attackClass].map(enc).join('::'),
    canonical_refs: { surface, boundary, subsystem, attack_class: attackClass },
    surface, boundary, subsystem, attack_class: attackClass,
    starting_paths: startingPaths,
    ordinary_attack_class_block: attackClass.startsWith('ATTACK-CLASSES.md#') ? attackClass : null,
    selected_companion_blocks: companions,
    excluded_blocks: excluded || [],
    prior_status: 'none',
    attempts: [],
    wave,
    status: 'planned',
    agent_id: null,
    reviewed_paths: [],
    local_checks: [],
    result_fingerprints: [],
    unresolved: []
  });
}

const ANON = 'repo-trust-model#anon-internet-to-server (controls: sameOriginApiGuard src/index.js:375, xffClientKey rate tiers src/index.js:1062, egress-guard src/utils/egress-guard.cjs)';
const ACCT = 'repo-trust-model#dashboard-password-to-account-api (controls: accountTier PHX1 verify src/index.js:4575+, bcrypt in src/utils/userStore.cjs)';
const UUID = 'repo-trust-model#uuid-holder-to-version-resources (controls: stremioUserAuthMiddleware src/index.js:1008, versionInstallMiddleware src/index.js:1009)';
const UP = 'repo-trust-model#remote-upstream-to-fetcher (controls: egress-guard.cjs assertPublic* family, response size/CT caps at sinks)';
const BRW = 'repo-trust-model#browser-to-dashboard-dom (controls: CSP src/index.js:311-327, X-Frame-Options, sanitize-on-emit)';
const ENV = 'repo-trust-model#owner-env-to-runtime (control: SECRET_KEY discipline rules.md#38, keys never echoed)';

const CORE_WEB = ['WEB-PROTOCOL-AND-AUTH.md#Core discipline', 'WEB-PROTOCOL-AND-AUTH.md#Universal moves', 'WEB-PROTOCOL-AND-AUTH.md#Validation rules'];
const CORE_DATA = ['DATA-ISOLATION-AND-LIFECYCLE.md#Core discipline', 'DATA-ISOLATION-AND-LIFECYCLE.md#Universal moves', 'DATA-ISOLATION-AND-LIFECYCLE.md#Validation rules'];
const CORE_CLIENT = ['CLIENT-SIDE.md#Core discipline', 'CLIENT-SIDE.md#Universal moves', 'CLIENT-SIDE.md#Validation rules'];
const CORE_RES = ['RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Core discipline', 'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Universal moves', 'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Validation rules'];

// H1 — network relay / SSRF family
unit('src/index.js#/proxy + /range-proxy', ANON, 'src/fetch', AC + 'Injection',
  ['src/index.js', 'src/utils/egress-guard.cjs'], CORE_WEB, []);
unit('src/index.js#/proxy + /range-proxy', ANON, 'src/fetch', AC + 'Resource and file handling',
  ['src/index.js', 'src/utils/egress-guard.cjs'], CORE_RES, []);
unit('src/index.js#/extract + /subfix + /debug/rawfetch', ANON, 'src/fetch', AC + 'Injection',
  ['src/index.js', 'src/utils/egress-guard.cjs'], CORE_WEB, []);
unit('src/utils/egress-guard.cjs', UP, 'src/fetch', AC + 'Chained vulnerabilities and trust boundaries',
  ['src/utils/egress-guard.cjs', 'src/index.js'], CORE_WEB, []);

// H2 — auth / access control / business logic
unit('src/index.js#/api/user + /api/config/:sid (GET/POST)', ANON, 'src/server', AC + 'Access control',
  ['src/index.js', 'src/utils/userStore.cjs'], CORE_DATA, []);
unit('src/index.js#accountTier routes (save/load/update/library/delete-user/security-email)', ACCT, 'src/server', AC + 'Access control',
  ['src/index.js', 'src/utils/userStore.cjs'], CORE_DATA, []);
unit('src/index.js#accountTier routes (save/load/update/library/delete-user/security-email)', ACCT, 'src/server', AC + 'Business logic',
  ['src/index.js', 'src/utils/configSync.cjs'], CORE_DATA, []);
unit('src/index.js#/api/credential/reset + /verify + /api/config/is-trusted/:uuid', ANON, 'src/server', AC + 'Cryptography and secrets',
  ['src/index.js', 'src/utils/userStore.cjs'], CORE_WEB, []);
unit('src/index.js#/stream/:type/:id.json + /manifest.json + stremioUserAuthMiddleware', UUID, 'src/server', AC + 'Access control',
  ['src/index.js', 'src/utils/configSync.cjs'], CORE_DATA, []);

// H3 — file handling + storage + injection
unit('src/index.js#/api/upload + /public/uploads/:name + /upload', ANON, 'src/server', AC + 'Resource and file handling',
  ['src/index.js', 'src/utils/userStore.cjs'], CORE_RES, []);
unit('src/utils/userStore.cjs (Turso/libSQL queries)', ANON, 'src/storage', AC + 'Injection',
  ['src/utils/userStore.cjs', 'src/utils/streamCacheStore.cjs'], [], []);
unit('src/utils/userStore.cjs (bcrypt/AES-256-GCM/PHX1)', ACCT, 'src/storage', AC + 'Cryptography and secrets',
  ['src/utils/userStore.cjs'], [], []);
unit('src/index.js#/api/formatter-preview + src/utils/formatter.cjs', ANON, 'src/server', AC + 'Injection',
  ['src/index.js', 'src/utils/formatter.cjs'], [], []);

// H4 — client surfaces
unit('src/index.js#/status + /status/data + /api/status + /api/status/refresh', ANON, 'src/server', AC + 'Feature abuse and data leakage',
  ['src/index.js'], CORE_CLIENT, []);
unit('public/configure.js DOM sinks', BRW, 'src/client', 'CLIENT-SIDE.md#DOM and object-state attack classes',
  ['public/configure.js', 'public/configure.html'], CORE_CLIENT, []);
unit('public/configure.js cross-origin/storage', BRW, 'src/client', 'CLIENT-SIDE.md#Cross-origin messaging and network attack classes',
  ['public/configure.js', 'public/configure.html'], CORE_CLIENT, []);

// H5 — availability / leakage / resource
unit('src/index.js#/debug/*', ANON, 'src/server', AC + 'Feature abuse and data leakage',
  ['src/index.js'], CORE_WEB, []);
unit('src/utils/streamCacheStore.cjs + configSync maps + module-level caches', UP, 'src/storage', 'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Resource accumulation attack classes',
  ['src/utils/streamCacheStore.cjs', 'src/utils/configSync.cjs', 'src/index.js'], CORE_RES, []);
unit('src/index.js rate-limit coverage + middleware chain', ANON, 'src/server', 'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Computational amplification attack classes',
  ['src/index.js'], CORE_RES, []);
unit('src/index.js process lifecycle (unhandled rejection, intervals, event-loop blockers, memory)', UP, 'src/server', 'RESOURCE-EXHAUSTION-AND-AVAILABILITY.md#Failure and recovery attack classes',
  ['src/index.js', 'src/utils/userStore.cjs'], CORE_RES, []);

// H6 — subtitles + extractors + supply chain
unit('src/index.js#/subtitles + /subtitle-file/:ref', ANON, 'src/subtitles', AC + 'Feature abuse and data leakage',
  ['src/index.js', 'src/utils/subtitleProviders.js', 'src/utils/dualMerge.cjs'], CORE_WEB, []);
unit('src/utils/subtitleProviders.js + opensubtitlesXmlRpc.cjs response parsing', UP, 'src/subtitles', AC + 'Injection',
  ['src/utils/subtitleProviders.js', 'src/utils/opensubtitlesXmlRpc.cjs'], [], []);
unit('src/source/* + src/nuvio/* extractor parsers (sampled: CineWave, HubCloud family, NuvioExtractor, zxcstream)', UP, 'src/fetch', AC + 'Injection',
  ['src/source', 'src/nuvio', 'src/utils/streamGate.cjs'], [], []);
unit('package.json + public/vendor/* + Dockerfile/render.yaml', ENV, 'repo-supply', 'SUPPLY-CHAIN-AND-RELEASE.md#Dependency and build attack classes',
  ['package.json', 'public/vendor', 'Dockerfile', 'render.yaml'], [], []);

units.sort((a, b) => a.coverage_id < b.coverage_id ? -1 : a.coverage_id > b.coverage_id ? 1 : 0);
const ids = new Set(units.map(u => u.coverage_id));
if (ids.size !== units.length) { console.error('DUPLICATE coverage_id'); process.exit(1); }
fs.writeFileSync(path.join(OUT, 'coverage-ledger.json'), JSON.stringify(units, null, 2));
console.log(`metadata + ledger written: ${units.length} units -> ${OUT}`);
