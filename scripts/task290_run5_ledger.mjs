#!/usr/bin/env node
// Task 290 — run-5 coverage ledger builder (quick profile, deterministic IDs).
// Encodes canonical refs RFC 3986 (unreserved = A-Z a-z 0-9 - . _ ~), joins
// surface::boundary::subsystem::attack_class, sorts lexicographically.
import { writeFileSync } from 'node:fs';

const enc = (s) => Buffer.from(s, 'utf8').toString('latin1')
  .replace(/[^\x21-\x7e]|[\x22\x23\x24\x25\x26\x27\x28\x29\x2a\x2b\x2c\x2f\x3a\x3b\x3c\x3d\x3e\x3f\x40\x5b\x5c\x5d\x5e\x60\x7b\x7c\x7d]/g, (c) => '%' + Buffer.from(c, 'utf8').toString('hex').toUpperCase())
  .replace(/[!$&'()*+,;=@]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
// simpler + exact: build from bytes
function encRef(s) {
  const bytes = Buffer.from(s, 'utf8');
  let out = '';
  for (const b of bytes) {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c)) out += c;
    else out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

const SUB = 'profile/quick/all-in-scope-subsystems';
const AC = {
  access: 'ATTACK-CLASSES.md#Access control',
  resfile: 'ATTACK-CLASSES.md#Resource and file handling',
  crypto: 'ATTACK-CLASSES.md#Cryptography and secrets',
  logic: 'ATTACK-CLASSES.md#Business logic',
  injection: 'ATTACK-CLASSES.md#Injection',
  obvious: 'ATTACK-CLASSES.md#Obvious things',
  wildcard: 'ATTACK-CLASSES.md#Wildcard',
};
const WEB = {
  core: 'WEB-PROTOCOL-AND-AUTH.md#Core discipline',
  framing: 'WEB-PROTOCOL-AND-AUTH.md#Request framing and desynchronization',
  cache: 'WEB-PROTOCOL-AND-AUTH.md#Web cache poisoning through unkeyed input',
  cacheDec: 'WEB-PROTOCOL-AND-AUTH.md#Cache deception and private-response caching',
  host: 'WEB-PROTOCOL-AND-AUTH.md#Host and forwarded-header trust',
  cookie: 'WEB-PROTOCOL-AND-AUTH.md#Cookie scope and transport',
  keyScope: 'WEB-PROTOCOL-AND-AUTH.md#API-key scope and resource binding',
  keyExpo: 'WEB-PROTOCOL-AND-AUTH.md#API-key exposure and unsafe transport',
};

const units = [
  {
    surface: 'src/index.js#/stream/:type/:id.json + version-sid middleware',
    boundary: 'src/index.js#activeSources selection (Task 289 sources= retirement; source_<id>=on authority)',
    attack_class: AC.access,
    companions: [WEB.core, WEB.cache],
    starting_paths: ['src/index.js'],
    brief: 'Task 289 removed the legacy sources= whitelist gate; verify no query parameter can still narrow/widen selection across install identities and that source_<id>=on keys cannot be injected by a lower-trust caller into another install snapshot.',
  },
  {
    surface: 'src/index.js#/proxy + /range-proxy',
    boundary: 'src/index.js#egress guards + placeholder-tree validation (Task 287 ares/aretry mid-tree self-heal) + run-4 ares rate tier',
    attack_class: AC.resfile,
    companions: [WEB.core, WEB.host],
    starting_paths: ['src/index.js', 'src/utils/cf-fetch.cjs'],
    brief: 'Relay of attacker-influenceable URLs: SSRF/DNS-rebinding/redirect handling, the Task-287 placeholder scanning (edge-<hex>), ares=1 re-resolve amplification tier, HTML CT neutralization, header passthrough.',
  },
  {
    surface: 'src/index.js#/subtitle-file/:ref + src/utils/subtitleProviders.js materialization',
    boundary: 'src/subtitleProviders.js#assertAllowedUrl host allowlist + HMAC capability token (installTokenForSid) + decodeTrackRef',
    attack_class: AC.access,
    companions: [WEB.core, WEB.keyScope],
    starting_paths: ['src/index.js', 'src/utils/subtitleProviders.js'],
    brief: 'Track refs must not leak keys or cross installs; token→sid map, legacy raw-sid refs, forged ref.p/ref.u, dual-ref a+b alts; per-provider allowlist enforcement at materialization and search time.',
  },
  {
    surface: 'src/index.js#/api/subtitles/test-keys + keyed-provider cooldown',
    boundary: 'src/utils/subtitleProviders.js#authCooldown key-fingerprint scoping + env underlay merge order',
    attack_class: AC.crypto,
    companions: [WEB.keyExpo, WEB.keyScope],
    starting_paths: ['src/index.js', 'src/utils/subtitleProviders.js'],
    brief: 'Keyed-provider flow: keys never echoed/logged; cooldown scoping (key change re-arms), env underlay cannot override install keys, kp= header leaks no material, unauthenticated test-key abuse (SSRF/quota burn via the four upstream providers).',
  },
  {
    surface: 'src/index.js#/api/config/save + /api/config/load/:uuid + account endpoints',
    boundary: 'src/index.js#owner-binds verified writes + password-verified load redaction (r22 lineage)',
    attack_class: AC.access,
    companions: [WEB.core, WEB.cookie],
    starting_paths: ['src/index.js', 'src/utils/configSync.cjs'],
    brief: 'Owner binding on config writes, redaction on reads, account segment stream path (<uuid>/stream) config resolution, activity push, timing-safe password compare, bcrypt async usage.',
  },
  {
    surface: 'src/utils/userStore.cjs storage maintenance (vacuum/purge/TTL/byte budgets) + chunked uploads store',
    boundary: 'src/utils/userStore.cjs#storageMaintenance + purge LIKE patterns + upload_chunks assembly',
    attack_class: AC.injection,
    companions: [WEB.core],
    starting_paths: ['src/utils/userStore.cjs'],
    brief: 'SQL construction (LIKE patterns fed by names/ids), purge substring semantics deleting wrong rows, chunk reassembly limits, transaction/locking behavior under concurrency.',
  },
  {
    surface: 'src/index.js#/upload + /public/uploads serving',
    boundary: 'src/index.js#uploadsServeLimiter + extension/content checks + chunked assembly (Task 285 r23/r23f)',
    attack_class: AC.resfile,
    companions: [WEB.core],
    starting_paths: ['src/index.js'],
    brief: 'Path traversal in stored names, extension allowlist vs served content type, chunk count/size limits, negative memo TTL, limiter ordering vs express.raw.',
  },
  {
    surface: 'src/nuvio/mapple.cjs (new) + src/source/Mapple.js',
    boundary: 'src/nuvio/mapple.cjs#PoW solver (node:crypto rewrite) + mreq rungs + encrypted stream endpoint decode',
    attack_class: AC.crypto,
    companions: [WEB.core],
    starting_paths: ['src/nuvio/mapple.cjs', 'src/source/Mapple.js'],
    brief: 'SHA-256 PoW solver correctness (fix2/fix3 rewrites), request-token → playback-init → encrypted endpoints, key/iv envelope handling, per-server master validation, header injection into mreq bodies, egress usage.',
  },
  {
    surface: 'src/source/Animo.js (zanix.tr rewrite)',
    boundary: 'src/source/Animo.js#watch-page token gate (AJAX_TOKEN+PHPSESSID jar) + embed chain headers',
    attack_class: AC.resfile,
    companions: [WEB.core],
    starting_paths: ['src/source/Animo.js'],
    brief: 'Cookie jar handling across sessions, token regex extraction from upstream HTML (injection into subsequent request headers/URLs), embed target construction from search payloads, /proxy referer construction.',
  },
  {
    surface: 'src/utils/cf-fetch.cjs (latent fix) + Fetcher egress helpers',
    boundary: 'src/utils/cf-fetch.cjs#redirect/egress hop checks + body caps',
    attack_class: AC.resfile,
    companions: [WEB.core, WEB.host],
    starting_paths: ['src/utils/cf-fetch.cjs', 'src/utils/Fetcher.js'],
    brief: 'The af2b6af latent bug fix; verify redirect target validation, per-hop checks on all transports, body cap enforcement on every accumulation path.',
  },
  {
    surface: 'src/utils/SourceMonitor.js static-content gate + src/utils/streamCacheStore.cjs retention',
    boundary: 'src/utils/SourceMonitor.js#fingerprint static-content flag + streamCacheStore scoping',
    attack_class: AC.logic,
    companions: [WEB.core],
    starting_paths: ['src/utils/SourceMonitor.js', 'src/utils/streamCacheStore.cjs'],
    brief: 'A forged/wrong fingerprint removes sources from rounds (availability/selection manipulation); cache entries scoped per config identity; retention/boot-purge bounds.',
  },
  {
    surface: 'src/index.js#/debug/* + /api/status + /status/data surfaces (window passthroughs)',
    boundary: 'src/index.js#status/staticContent passthrough + storageStatus + subtitleEnvKeys booleans',
    attack_class: AC.obvious,
    companions: [WEB.core],
    starting_paths: ['src/index.js', 'src/utils/addonConfig.cjs'],
    brief: 'New diagnostic fields must leak no key material, internal hosts beyond prior policy, or stack traces; /api/status db.tables counts; staticContent flags; storageStatus bytes.',
  },
  {
    surface: 'src/index.js#global route registry + middleware ordering (whole window)',
    boundary: 'src/index.js#rate-limit tiers + route registration order vs body parsers',
    attack_class: AC.wildcard,
    companions: [WEB.core, WEB.framing],
    starting_paths: ['src/index.js'],
    brief: 'Undocumented routes/parameters added in the window; limiter-before-parser ordering for new endpoints; unexpected method/parameter combinations the client never sends.',
  },
];

const unitsOut = units.map((u) => {
  const refs = {
    surface: u.surface,
    boundary: u.boundary,
    subsystem: SUB,
    attack_class: u.attack_class,
  };
  const encoded = encRef(refs.surface) + '::' + encRef(refs.boundary) + '::' + encRef(refs.subsystem) + '::' + encRef(refs.attack_class);
  return {
    coverage_id: encoded,
    canonical_refs: refs,
    surface: u.surface,
    boundary: u.boundary,
    subsystem: SUB,
    attack_class: u.attack_class,
    starting_paths: u.starting_paths,
    ordinary_attack_class_block: u.attack_class,
    selected_companion_blocks: u.companions,
    excluded_blocks: [
      { block: 'WEB-PROTOCOL-AND-AUTH.md#Federated-identity attack classes', reason: 'target has no OAuth/OIDC/SAML surface in the window (password/account model only)' },
      { block: 'WEB-PROTOCOL-AND-AUTH.md#mTLS peer and application-identity confusion', reason: 'no mTLS surface; XFF client key already hardened (Task 254) and unchanged in window' },
      { block: 'WEB-PROTOCOL-AND-AUTH.md#MFA, passkey, and account-transition attack classes', reason: 'no MFA/passkey surface; security-email gate (run-1) unchanged in window' },
      { block: 'WEB-PROTOCOL-AND-AUTH.md#Web cache poisoning through unkeyed input', reason: 'applies only on units whose responses feed shared caches (stream/subtitles set no-store/private; unit 1 keeps the cache block selected)' },
      { block: 'WEB-PROTOCOL-AND-AUTH.md#Request framing and desynchronization', reason: 'express/node HTTP parser layer; window adds no custom parser (kept selected only on the global registry unit)' },
    ],
    prior_status: 'none',
    attempts: [],
    wave: 1,
    status: 'planned',
    agent_id: null,
    reviewed_paths: [],
    local_checks: [],
    result_fingerprints: [],
    unresolved: [],
    assignment_brief: u.brief,
  };
});

unitsOut.sort((a, b) => (a.coverage_id < b.coverage_id ? -1 : 1));
const ids = new Set();
for (const u of unitsOut) {
  if (ids.has(u.coverage_id)) { console.error('DUPLICATE ID', u.coverage_id); process.exit(1); }
  ids.add(u.coverage_id);
}
writeFileSync('/home/z/my-project/security-audit-runs/phoenix-analysis/run-5/coverage-ledger.json', JSON.stringify(unitsOut, null, 1));
console.log(`ledger written: ${unitsOut.length} units`);
