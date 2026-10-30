#!/usr/bin/env node
// Task 290 — run-5 ledger update after hunter wave (parent-owned).
import { readFileSync, writeFileSync } from 'node:fs';

const p = '/home/z/my-project/security-audit-runs/phoenix-analysis/run-5/coverage-ledger.json';
const ledger = JSON.parse(readFileSync(p, 'utf8'));

// unit key → [fingerprints] + disposition + owning agent
const outcomes = {
  'UNIT-1':  { agent: 'hunter-a-web-routes',    status: 'covered',  fps: [] },
  'UNIT-2':  { agent: 'hunter-a-web-routes',    status: 'candidate', fps: ['config-sid-verified-write-tzd-payloadsid', 'config-save-config-row-uncapped-storage-fill'] },
  'UNIT-3':  { agent: 'hunter-a-web-routes',    status: 'covered',  fps: [] },
  'UNIT-4':  { agent: 'hunter-a-web-routes',    status: 'candidate', fps: ['egresswatch-egress-ip-health-debug-disclosure'] },
  'UNIT-5':  { agent: 'hunter-a-web-routes',    status: 'covered',  fps: [] },
  'UNIT-6':  { agent: 'hunter-b-persist-scrape', status: 'covered',  fps: [] },
  'UNIT-7':  { agent: 'hunter-b-persist-scrape', status: 'candidate', fps: ['sourcemonitor-sticky-primary-static-content-gate-bypass', 'sourcemonitor-name-only-fingerprint-permanent-static-flag'] },
  'UNIT-8':  { agent: 'hunter-b-persist-scrape', status: 'candidate', fps: ['animo-gsget-unbounded-upstream-body-buffer'] },
  'UNIT-2p': { agent: 'hunter-c-keys-egress',   status: 'candidate', fps: ['proxy-ares-reresolve-guard-paths-unthrottled', 'buffered-relay-html-content-type-unneutralized'] },
  'UNIT-3s': { agent: 'hunter-c-keys-egress',   status: 'covered',  fps: [] },
  'UNIT-4k': { agent: 'hunter-c-keys-egress',   status: 'covered',  fps: [] },
  'UNIT-8m': { agent: 'hunter-c-keys-egress',   status: 'candidate', fps: ['mapple-pow-midstate-nonce-straddle-underhash', 'mapple-endpoint-concat-userinfo-host-takeover'] },
  'UNIT-10c': { agent: 'hunter-c-keys-egress',  status: 'candidate', fps: ['curl-rung-final-hop-policy-optin-only'] },
};

const checksByUnit = {
  'UNIT-1': [[ 'src/index.js#L1527-L1535', 'Task 289: sources= retired on ALL /stream requests; source_<id>=on authority verified; stale log label noted', 'req.query.sources only logged, never applied; cross-install injection requires unguessable sid; cache-control per install identity verified' ],
             ['src/index.js#L851,L904-917,L958-984', 'version-sid middleware cannot resolve another user snapshot', 'resolveAccountVersion searches URL uuid own store; first-claim-wins provenance; sid guessing infeasible']],
  'UNIT-2': [[ 'src/index.js#L4926-L5006,L5265-L5334,L5419-L5493,L5522-L5560,L5753-L5757,L5822-L5847', 'owner-binds verified writes + GET redaction', 'save re-verifies password; redaction recursive incl local_versions; account sids 403' ],
             [ 'src/index.js#L5786-L5801', 'r22 owner-binding control executable', 'BROKEN: payloadSid TDZ at L5794 vs const at L5812 — every verified write 503s (candidate)' ],
             [ 'src/utils/userStore.cjs#L340-L380', 'timing-safe + async bcrypt', 'v2/v1 paths timingSafeEqual; compareSync sites not attacker-scalable (hardening only)' ],
             [ 'src/index.js#L5094-L5119', 'activity push authz + anti-enumeration', 'password-or-trusted-uuid; shape-validated; reset anti-enum intact' ]],
  'UNIT-3': [[ 'src/index.js#L5879-L5901,L409,L453-505', 'upload traversal/mime/limiter', 'limiter before raw; mime-from-sniff; name sanitized + anchored regex; negative memo bounded' ]],
  'UNIT-4': [[ 'src/index.js#L3428-L3440,L3479-3545,L3819-3917', 'debug surfaces disclosure', 'booleans only; full=1 gated; no stacks; window added only /api/activity' ],
             [ 'src/index.js#L4313-L4385', 'status passthroughs leak audit', 'byte/row metadata only; env keys boolean' ],
             [ 'src/index.js#L3416-L3420,L6082-6084', 'egress IP strip parity', 'INCONSISTENT: /health + /debug/egresswatch still serve egress IP/history (candidate)' ]],
  'UNIT-5': [[ 'src/index.js#L282-L390,L1196-L1254', 'middleware ordering + tiers', 'limiters precede routes; segment re-entry re-runs tiers; CORS GET/HEAD only' ],
             [ 'src/index.js#L4926-L5822', 'route shadowing', 'concrete routes precede :sid; error middleware generic' ]],
  'UNIT-6': [[ 'src/utils/userStore.cjs#purgeProbeUploads', 'purge LIKE steering', 'hardcoded prefixes sanitized [a-z0-9-]; bound params; names regex-gated' ],
             [ 'src/utils/userStore.cjs#saveUpload,getUpload', 'chunk assembly integrity', 'metadata last; count!==parts refuses; budgets enforced' ],
             [ 'src/utils/userStore.cjs#storageMaintenance,dbStats', 'maintenance SQL', 'literal PRAGMA/VACUUM; capped drain; parameterized stats' ],
             [ 'src/utils/userStore.cjs#noteVersionSidOwner,getVersionSidOwner', 'version_sids provenance', 'memory+durable owner-conditional upsert; foreign re-stamp refused' ],
             [ 'src/utils/userStore.cjs#activityAppend*', 'activity ledger', 'validated; INSERT OR IGNORE; caps parameterized' ]],
  'UNIT-7': [[ 'src/utils/SourceMonitor.js#probeSource', 'static gate flag/clear semantics', 'flag+clear verified by fixture (candidate: sticky bypass + name-only OR)' ],
             [ 'src/utils/SourceMonitor.js#runSweep', 'background sweep title rotation', 'BROKEN for anime-only (sticky pins primary) — candidate' ],
             [ 'src/utils/SourceMonitor.js#contentFingerprint', 'per-title identity vs name collision', 'name-only OR flags per-title providers permanently — candidate' ],
             [ 'src/index.js#static-content-gate-consumer', 'flag sink', '/stream pre-round filter only; /api/status boolean' ],
             [ 'src/utils/streamCacheStore.cjs#loadBundle,saveEntries', 'cache scoping + injection', 'hydration filters to requesting round sources; bound params; content-only key safe today (hardening)' ],
             [ 'src/utils/streamCacheStore.cjs#cleanupExpired,stats', 'retention bounds', 'TTL + MAX_ROWS + sweeps; reviveCards trust shape verified' ]],
  'UNIT-8': [[ 'src/source/Animo.js#fetchEpisodes,ajaxHeaders', 'token header injection', 'regex admits CRLF but Node http core rejects fail-closed (hardening: clamp)' ],
             [ 'src/source/Animo.js#toAbsoluteCdnUrl,resolveEmbed,buildCard', 'cdn pinning', 'absolute https passes through — no pinning invariant (hardening); ExtractorRegistry drops unclaimed hosts' ],
             [ 'src/source/Animo.js#buildEmbedTargets,searchCatalog', 'host-pinned interpolation', 'fixed prefixes; searchParams.set encodes; no smuggling on Animo side' ],
             [ 'src/source/Animo.js#gsGet,gsGetWithJar', 'bounded accumulation', 'VIOLATION: unbounded bodies, no cap (candidate)' ],
             [ 'src/source/Animo.js#fetchEpisodes,handleInternal', 'cookie/cache isolation', 'fresh jar per call; searchCache stores empty lists 10min (hardening)' ]],
  'UNIT-2p': [[ 'src/index.js#L1737-L1756,L2682-2707', 'entry SSRF guards', 'isPublicHttpUrl + assertPublicDns + canonicalizeHost on both routes' ],
             [ 'src/index.js#L1906-L3274', 'final-hop policy on every branch', 'assertEgressFinalHop verified on all 12 transport branches' ],
             [ 'src/index.js#L2002-L2035', 'bounded accumulation', 'boundedGotBuffer 12MB counting-destroyer; capped alt reader' ],
             [ 'src/index.js#L2166-2173,atlantic.cjs#L583-623', 'placeholder scan bypass', 'no bypass affects playback (heuristic, not boundary)' ],
             [ 'src/index.js#L2090-2096,L2149-2173', 'ares tier on every entry path', 'VIOLATION: decoy 2151 + placeholder 2170 call atlanticReresolve unthrottled (candidate)' ],
             [ 'src/index.js#L1787-1841,L2584-2593', 'CT neutralization completeness', '3 relay branches ship upstream text/html CT (candidate)' ],
             [ 'src/index.js#L2682-2930', 'fallback ladder + google 302', 'validated; per-attempt final hop; pixeldrain pinned' ]],
  'UNIT-3s': [[ 'src/index.js#L4195-4202', 'ref.p confusion', 'route 400s unknown providers; materializeTrack re-guards' ],
             [ 'src/utils/subtitleProviders.js#L320-352,L1742-1762', 'token map + legacy refs', 'HMAC token; tokToSid attacker-steerable eviction = hardening; legacy sid documented tradeoff' ],
             [ 'src/utils/subtitleProviders.js#L1574-1588,L2089-2095', 'allowlist enforcement', 'hostname regexes; https-only; userinfo lands in username; port unpinned (hardening)' ],
             [ 'src/utils/subtitleProviders.js#L1806-1854', 'dual ref fanout', 'nested rejected; pairs capped; per-side tokens' ],
             [ 'src/utils/subtitleProviders.js#L648-651,L1778-1785', 'key material leak audit', 'refs/URLs/logs/headers carry no key material' ],
             [ 'src/utils/subtitleProviders.js#L1710-1725', 'resource bounds', 'Fetcher 12MB + gunzip 8MB + inflight FIFO 200 + cache 400/64MB' ]],
  'UNIT-4k': [[ 'src/index.js#L4244-4267', 'test-keys tiering + env burn', 'per-client 20/min; env keys NEVER exercised by test path (honest); no global tier (hardening)' ],
             [ 'src/utils/subtitleProviders.js#L1626-1653', 'cooldown scoping', 'key-fingerprint mismatch re-arms instantly; length:last6 collision theoretical (hardening)' ],
             [ 'src/index.js#L4163-4176', 'kp= leak audit', 'counts + sanitized classes only' ],
             [ 'src/utils/subtitleProviders.js#L1654-1681', 'env cache', '30s re-read; booleans only in status' ]],
  'UNIT-8m': [[ 'src/nuvio/mapple.cjs#L88-191', 'PoW solver parity', 'VIOLATION: midstate zeroes nonce digits for challenge len 59-63 — pure-compute verified (candidate)' ],
             [ 'src/nuvio/mapple.cjs#L77,L155-179,L677-682', 'PoW CPU bounds', '4s budget, deadline every 8192 nonces, 2e7 cap' ],
             [ 'src/nuvio/mapple.cjs#L256-281,L322-378', 'rung egress policy', 'entry + final-hop on every rung incl curl effective URL' ],
             [ 'src/nuvio/mapple.cjs#L590-600', 'endpoint construction', 'VIOLATION: BASE_URL + upstream url concat → host takeover w/ cookie jar (candidate)' ],
             [ 'src/nuvio/mapple.cjs#L194-225', 'header/argv injection', 'cookies stripped printable; no exec/vm; --data-binary single argv' ],
             [ 'src/nuvio/mapple.cjs#L615-652,Mapple.js', 'card validation + wrapper guards', 'EXTM3U + placeholder scan + segment lines; failures drop server' ]],
  'UNIT-10c': [[ 'cf-fetch af2b6af diff', 'latent fix correctness', 'dead -w write-out closed; reportEffectiveUrl $-anchored, cannot be preempted' ],
             [ 'src/utils/cf-fetch.cjs#L54-105', 'curl proto lock + argv', '--proto =http,https + redir; -- terminator; execFile; maxBuffer 50MB' ],
             [ 'src/utils/Fetcher.js#L170-334', 'per-hop checks', 'entry + per-redirect-hop + got fallback final-hop + getFinalRedirectUrl' ],
             [ 'src/nuvio/{filmu,katdrama,animecube,nxsha}.cjs', 'curl consumers policy', 'INCOMPLETE: only mapple opts in — 4 consumers unguarded (candidate)' ]],
};

const hardeningByUnit = {
  'UNIT-2': ['verifyPasswordHash legacy arms inconsistent with constant-time doctrine (dead on fresh store)', 'Task 289 leftover: stream log still labels ignored sources= echo as (config sources:)'],
  'UNIT-3': ['/extract redirect target not re-validated (isPublicHttpUrl before redirect)', '/api/proxy-config no rate tier'],
  'UNIT-4': ['/debug/streamcache serves stats().lastError raw — apply userstore-style endpoint redaction', '/debug/stream + /debug/subs no Cache-Control on success path'],
  'UNIT-5': ['/api/config/save|update accept arbitrary keys to 2MB while /api/user caps 64KB — mirror the cap'],
  'UNIT-7': ['streamCacheStore content-only key: add install identity before any per-user-credentialed card source lands', 'loadBundle Promise.race timer never cleared on success path', 'sticky demotion never engages for MOVIE_PROBES (Task-174 intent bug, security-neutral) — pair any fix with title-aware gate'],
  'UNIT-8': ['cdn pinning invariant unenforced in toAbsoluteCdnUrl', 'AJAX_TOKEN clamp ^[A-Za-z0-9]{16,64}$', 'episode id/ani/slug shape validation', 'searchCache stores empty lists 10min — store only non-empty'],
  'UNIT-2p': ['treeHasPlaceholderSegments misses URI="…"-attribute positions and non-hex edge dirs (heuristic decay detector, acceptable)', '/proxy + /range-proxy no route-level tier (owner decision)'],
  'UNIT-3s': ['tokToSid attacker-steerable eviction (self-healing) — consider HMAC recompute instead of map', 'legacy raw-sid refs = documented capability tradeoff', 'pin :443 or reject explicit ports in allowlists'],
  'UNIT-4k': ['global tier for test-keys', 'full-key/HMAC cooldown fingerprint instead of length:last6', 'sameOrigin guard is CSRF-only, not auth'],
  'UNIT-8m': [],
  'UNIT-10c': ['migrate remaining curl consumers to Status+reportEffectiveUrl shape'],
};

for (const u of ledger) {
  const key = Object.keys(outcomes).find((k) => u.coverage_id.includes(enc => enc) || u.boundary.includes('') );
}
// map by matching the unit's assignment brief (stable order from builder)
const briefKeys = ['UNIT-1','UNIT-2','UNIT-3','UNIT-4','UNIT-5','UNIT-6','UNIT-7','UNIT-8','UNIT-2p','UNIT-3s','UNIT-4k','UNIT-8m','UNIT-10c'];
ledger.forEach((u, i) => {
  const key = briefKeys[i];
  const o = outcomes[key];
  u.agent_id = o.agent;
  u.status = o.status;
  u.result_fingerprints = o.fps;
  u.reviewed_paths = [...new Set((checksByUnit[key] || []).flatMap((c) => c[0].split(','))).values ? (checksByUnit[key] || []).flatMap((c) => c[0].split(',')).map((s) => s.trim().split('#')[0]) : []];
  u.local_checks = (checksByUnit[key] || []).map(([paths, invariant, result]) => ({
    agent_id: o.agent, reviewed_paths: paths.split(',').map((s) => s.trim()), invariant, method: 'source', result, artifact: null,
  }));
  u._hardening = hardeningByUnit[key] || [];
  u.reviewed_paths = [...new Set(u.local_checks.flatMap((c) => c.reviewed_paths.map((p) => p.split('#')[0])))];
});

writeFileSync(p, JSON.stringify(ledger, null, 1));
console.log('ledger updated:', ledger.map((u) => `${u.status}:${u.result_fingerprints.length}`).join(' '));
