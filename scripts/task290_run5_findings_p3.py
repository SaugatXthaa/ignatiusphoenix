#!/usr/bin/env python3
# Task 290 — run-5 Phase 4 part 3: storage-fill + egresswatch + animo + nv + rejected; assemble.
import json

def tr(kind, file, line, scope, desc):
    return {"kind": kind, "file": file, "line": line, "scope": scope, "description": desc}

def ev(file, line, desc):
    return {"file": file, "line": line, "description": desc}

def cond(kind, desc):
    return {"kind": kind, "description": desc}

def sev(overall, lik_s, lik_r, imp_s, imp_r):
    return {"likelihood": {"score": lik_s, "reason": lik_r}, "impact": {"score": imp_s, "reason": imp_r}, "overall_severity": overall}

def conf(score, reason):
    return {"score": score, "reason": reason}

records = []

# ── 7. config-save-config-row-uncapped-storage-fill (confirmed, HIGH) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "config-save-config-row-uncapped-storage-fill",
    "title": "Account config rows have no byte budget: /api/config/save|update persist ~1.5MB durable blobs per save while /api/user and configSync cap 64KB — Turso storage-fill path outside the r23/r24 durable-bytes doctrine",
    "description": "POST /api/config/save and PUT /api/config/update/:userUUID persist the client-supplied config JSON into user_configs.config_data (gzip-9 BLOB) with zero size validation, zero aggregate durable-byte budget, and zero TTL/purge. The codebase's own 64KB caps sit one layer away and do not backstop the DB row: POST /api/user rejects >64KB configs (5711-5713) and configSync.setConfig rejects >64KB (configSync.cjs 132-134) — but both config routes IGNORE setConfig's rejection return value (4988, 5319), so an oversized blob still lands durably. The r23/r24 owner doctrine budgeted durable bytes for /api/upload (UPLOAD_DURABLE_*_DAY_BYTES 8/32MB) and TTL'd/row-capped stream_cache (90min/2500) but left user_configs entirely out (verified from commits 5ee9274/12d0ce5). Amplification is source-bounded: accountTier 30/min/client + 240/min global (1214-1220), 2mb express.json body (337); the durable ceiling is ~1.5MB/save (gzip-9 floor on high-entropy JSON, demonstrated pure-compute) → ~360MB/min globally → the r23-documented Turso Free 5GB ceiling in ~14 minutes, after which every account route and store rehydration degrades (503 class). Fill requires DISTINCT fresh UUIDs (re-saves upsert); rows survive until user-initiated deletion; the 30-min storageSweep (1120-1132) covers only uploads/upload_chunks/stream_cache/probe artifacts.",
    "root_cause": "saveUserConfig (userStore.cjs 443-490) stringifies and gzip-9-encodes the caller-supplied config with no byte ceiling, and both write routes (4926-5006, 5265-5324) forward req.body.config verbatim; r23's normalizeLocalVersionsForEmbed (4835-4849) bounds local_versions STRUCTURE but not bytes (arbitrary payloads ride inside each version's nested config and any non-library top-level key); user_configs has no retention code at all (the only DELETE is user-initiated deleteUserAccount, userStore.cjs 665).",
    "intended_behavior": "Config rows sit inside the same durable-bytes doctrine the owner executed in r23/r24: a per-request byte ceiling (the 64KB the rest of the codebase already assumes), an aggregate per-client/per-day durable budget, and honest degradation of over-budget saves instead of silently filling shared storage.",
    "trace": [
        tr("entrypoint", "src/index.js", 4926, "POST /api/config/save (accountTier 30/min/client + 240/min global; express.json 2mb; sameOriginApiGuard passes Origin-less scripted clients)", "Anonymous (ADDON_PASSWORD-gated) or any credentialed client mints fresh UUIDs and submits ~2MB incompressible configs"),
        tr("propagation", "src/index.js", 4988, "configSync.setConfig's {ok:false,'config too large'} rejection is ignored", "The 64KB sync-store cap does not backstop the durable path"),
        tr("sink", "src/utils/userStore.cjs", 443, "saveUserConfig: JSON.stringify → gzipSync level 9 → INSERT ... ON CONFLICT (user_uuid) DO UPDATE into user_configs — no byte ceiling, no expiry, no quota", "~1.5MB BLOB persisted per fresh-UUID save; rows never swept (retention covers uploads/stream_cache only, index.js 1120-1132)"),
    ],
    "evidence": [
        ev("src/index.js", 5711, "POST /api/user rejects configs >64KB — the intra-repo contrast proving 64KB is the intended config scale"),
        ev("src/utils/configSync.cjs", 132, "MAX_CONFIG_BYTES=64*1024 enforced in setConfig; its rejection is ignored at index.js 4988/5319"),
        ev("src/utils/userStore.cjs", 665, "the only DELETE FROM user_configs is user-initiated deleteUserAccount; grep shows no TTL/purge/quota for the table"),
        ev("src/index.js", 5941, "UPLOAD_DURABLE_*_DAY_BYTES budgets enforced at /api/upload only (r23/r24 doctrine scope)"),
        ev("src/index.js", 337, "express.json({limit:'2mb'}) — the only per-request bound on the fill path"),
    ],
    "conditions": [
        cond("system_configuration", "ADDON_PASSWORD state modulates the actor set only (anonymous gated when set; any credentialed dashboard user retains the identical uncapped path); ACCOUNT_API_RATE_LIMIT_* env-tunable"),
        cond("data_state", "Fill requires distinct fresh UUIDs per save (same-UUID re-saves upsert); rows persist until user-initiated deletion; Turso remote VACUUM denied (r24h-measured) so freed pages do not shrink db.bytes"),
        cond("environmental_dependency", "Terminal behavior at provider quota (write-rejection vs fill) not source-knowable; driver persistence of ~1.5MB blobs established in-repo (r23 measured 16MB BLOB persistence, 20MB rejection)"),
    ],
    "execution": {
        "attacker_perspective": "A scripted client (or any credentialed user) loops POST /api/config/save with fresh UUIDs and ~2MB high-entropy configs at the account tier; the shared Turso store fills to its ceiling and every account route degrades for ALL users.",
        "payloads": "{\"config\":{\"blob\":\"<base64 random ~2MB>\"},\"password\":\"<pw>\"} per fresh UUID; 30/min per client sustained",
        "instructions": "Pure-compute bound: zlib.gzipSync level 9 on a 2mb-fitting high-entropy JSON config; measure stored blob size and round-trip. Dynamic fill measurement stays owner-side per policy (see validation plan).",
        "observed_result": "2,066,685-byte config → 1,556,620-byte stored blob (ratio 0.753, the base64 incompressibility floor), gunzip round-trip exact; source math: 240/min global × ~1.5MB ≈ 360MB/min → 5GB in ~14 min; single client 30/min × 1.5MB ≈ 45MB/min → 5GB < 2h.",
    },
    "remediation": {
        "strategy": "Enforce the codebase's own 64KB contract on the durable path and bring user_configs into the r23/r24 durable-bytes doctrine; honor configSync.setConfig's rejection instead of ignoring it.",
        "code_changes": [
            {"file_name": "src/index.js", "fixed_code": "In /api/config/save and /api/config/update: `const cfgBytes = Buffer.byteLength(JSON.stringify(body.config||{})); if (cfgBytes > 64*1024) return res.status(413).json({ok:false, error:'config too large (64KB limit)'});` mirroring 5711-5713; check the setConfig return at 4988/5319 and fail honestly on {ok:false}."},
            {"file_name": "src/utils/userStore.cjs", "fixed_code": "Add per-client/per-day durable-byte budgets for user_configs (SUM of octet_length(config_data) over created_at, r23-style UPLOAD_DURABLE shape, env-tunable) enforced in saveUserConfig; degradation path returns {ok:false, durable:false-style note} rather than silently writing."},
        ],
    },
    "severity": sev("high", "medium", "Requires scripted abuse at sustained rate (or a credentialed user); tiered but unbounded; ADDON_PASSWORD state unknown from source.", "high", "Shared Turso store driven to its 5GB ceiling in minutes-to-hours → every account route and store rehydration degrades for ALL users (the 502/503 class the owner previously battled); no automatic reclaim (remote VACUUM denied)."),
    "confidence": conf("high", "0.90 — path, caps, doctrine gap and amplification bound fully source-established; gzip floor demonstrated pure-compute; driver persistence covered by the in-repo r23 measurement; residual uncertainty limited to two deployment facts (ADDON_PASSWORD state, quota terminal behavior) that modulate impact, not the defect."),
})

# ── 8. egresswatch-egress-ip-health-debug-disclosure (confirmed, low) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "egresswatch-egress-ip-health-debug-disclosure",
    "title": "Egress IP, rotation history and per-cycle probe IPs remain anonymously readable on /health and /debug/egresswatch (r22 strip covered only /status/data)",
    "description": "getEgressWatchSummary()/getEgressWatchInfo() unconditionally serialize the watch's egress-IP state and both remaining HTTP consumers serve those projections without authentication: /health embeds ip.current + ipSince + ipChanges (EgressWatch.js 229-231), /debug/egresswatch returns ip:{current,since,changes[]} plus cycles[] with per-cycle ip objects and an acer logTail (245-247). The watch is default-enabled and populates state.ip.current on its first tick (~90s after boot), so any warm instance serves the live shared datacenter egress IP to anonymous callers. The r22 fix documented the policy ('Infrastructure telemetry stripped; operational booleans stay') but applied it only to /status/data — a surface no shipped UI consumes; /health and /debug/egresswatch were left serving the same fields and no written owner exception records the carve-out (Task-89 designated them operator watch tooling, and two audit cycles left them unflagged).",
    "root_cause": "r22 remediation scope gap: the status-data-egress-ip-disclosure fix stripped /status/data only while EgressWatch.js still projects ip.current/ip.changes/per-cycle ips and the two other consumers (index.js 3420, 6082-6084) were never updated to the documented policy.",
    "intended_behavior": "Post-r22 policy applied uniformly: anonymous surfaces carry watch operational booleans/verdicts only (enabled, ticks, verdicts, cadence) — ip.current, ipSince values, ip.changes[] and cycles[].ip redacted — or the IP-bearing fields are token-gated with the exception recorded in the invariant ledger.",
    "trace": [
        tr("entrypoint", "src/index.js", 3401, "/health — anonymous GET, no auth middleware, no rate tier", "Any caller receives the egress watch summary"),
        tr("propagation", "src/utils/EgressWatch.js", 229, "getEgressWatchSummary projects ip: state.ip.current (+ ipSince 230, ipChanges 231)", "Raw shared datacenter IP serialized"),
        tr("sink", "src/index.js", 3420, "res.json({..., egressWatch: getEgressWatchSummary()})", "IP returned to any anonymous caller"),
        tr("entrypoint", "src/index.js", 6082, "/debug/egresswatch — anonymous GET behind the /debug rate tier only (90/min)", "Full info surface"),
        tr("sink", "src/utils/EgressWatch.js", 245, "getEgressWatchInfo projects ip:{current,since,changes[]} (up to 10 rotation events) and cycles[] per-cycle ips (247)", "Rotation history + per-cycle probe IPs disclosed"),
    ],
    "evidence": [
        ev("src/index.js", 3948, "r22 fix comment documents the strip policy for /status/data only ('a surface NO shipped UI consumes')"),
        ev("src/utils/EgressWatch.js", 92, "checkIp populates state.ip.current on the first successful tick (default 90s after boot, watch default-enabled)"),
        ev("src/index.js", 1201, "/debug mounts rate limits only — no authentication"),
        ev("src/index.js", 4338, "/api/status consumes only watchVerdictFor strings — no IP echo; the two cited routes are the only remaining anonymous IP surfaces"),
    ],
    "conditions": [
        cond("system_configuration", "Watch default-enabled (EGRESS_WATCH!=='off'); fields populated ~90s after boot on warm instances (the normal posture with keep-alive)"),
        cond("authentication_level", "None — both surfaces anonymous by design"),
    ],
    "execution": {
        "attacker_perspective": "Any anonymous GET /health or /debug/egresswatch on a warm instance returns the live shared datacenter egress IP (and rotation history on the debug surface).",
        "payloads": "GET /health; GET /debug/egresswatch",
        "instructions": "Owner-side: one GET on a warm instance (or local boot with EGRESS_WATCH_TEST=1 fixture IP), compare with the r22-stripped /status/data shape.",
        "observed_result": "Static-source verification only (policy: no live probing): field exposure, unauthenticated reachability and default-enabled population established from source; the live IP value itself is the only runtime-dependent element.",
    },
    "remediation": {
        "strategy": "Redact at the projection layer (keep operational booleans/verdicts for /api/status's watchVerdictFor) or token-gate the IP-bearing fields; record the decision in the invariant ledger.",
        "code_changes": [
            {"file_name": "src/utils/EgressWatch.js", "fixed_code": "getEgressWatchSummary: ip → ipSet:boolean; getEgressWatchInfo: drop ip.current value and changes[].from/to, replace cycles[].ip.ip with a boolean, keep verdicts/stats/cadence (or gate both behind addonPasswordMatches). Update memory.md §C-91 invariant to '/status/data, /health and /debug/egresswatch expose no egress ip' or record the explicit owner exception. Unit pin asserting the redacted shapes."},
        ],
    },
    "severity": sev("low", "high", "Any anonymous caller, warm instance, no interaction.", "low", "Disclosure of non-secret infrastructure internals (shared datacenter egress IP + rotation metadata) — corroboration aid for targeted abuse; matches the r22 low anchor."),
    "confidence": conf("high", "0.86 — field exposure, reachability and population statically established with exact line evidence; severity calibrated to the repo's own r22 precedent for the identical class."),
})

# ── 9. animo-gsget-unbounded-upstream-body-buffer (confirmed, low; systemic) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "animo-gsget-unbounded-upstream-body-buffer",
    "title": "Scraper-local got buffered reads accumulate full auto-decompressed upstream bodies with no byte cap — Animo instance of a 52-site repo-wide class violating the 12MB bounded-read doctrine",
    "description": "Animo's gsGet/gsGetWithJar (Animo.js 98-107, 111-125) call gotScraping.get with defaults (decompress:true, responseType:'text') and return res.body.toString() with no size option and no post-read cap, on all 6 chain fetches (search, watch page, episodes, embed page, getSources JSON, master m3u8) against documented-hostile third-party upstreams. Not an outlier: a census found 52 uncapped gotScraping.get sites across src/source (29 files), src/extractor (12), src/nuvio (local helpers + the shared got_scraping_helper.cjs httpGet), and even Fetcher.js's own CF-fallback (311-355) — zero cap references in any scraper directory. The repo's bounded-read doctrine (12MB counting-destroyer, created after run-2 MEASURED the identical mechanism: 65KB gzip → 67MB in-memory) was applied only to server-facing paths. Verifier correction: the fetches are NOT fully unbounded — got's request timer spans body transfer, so each fetch is wall-clock-bounded at ~20s; the violation is byte-unboundedness within that window (memory ceiling ≈ 20s × egress bandwidth × compression ratio, sufficient to exceed the 512MB tier on the measured amplification class).",
    "root_cause": "Scraper-local got helpers use got's default promise buffering with no byte cap, while boundedGotBuffer/FETCHER_BODY_CAP (12MB) backstop only server-facing paths; the systemic fix was never extended to the 52 scraper-local sites.",
    "intended_behavior": "Every upstream buffered read in a scraper chain is bounded at the repo-standard 12MB decompressed cap via a counting destroyer, failing with EGRESS_PAYLOAD_TOO_LARGE (fail-honest card drop) instead of risking instance OOM.",
    "trace": [
        tr("entrypoint", "src/source/Animo.js", 253, "searchCatalog gsGet /ajax/search (plus watch 316, episodes 325, embed 389, getSources 404, master 419)", "Upstream response begins streaming"),
        tr("propagation", "src/source/Animo.js", 106, "gotScraping.get default buffering accumulates the full auto-decompressed body in-library (no size option; 20s wall clock covers the transfer)", "Memory grows with decompressed body size"),
        tr("sink", "src/source/Animo.js", 124, "res.body.toString() returned whole — no post-read cap anywhere on the path", "A hostile/compromised upstream (or gzip bomb) can drive instance RSS past the 512MB tier during the bounded window (measured precedent: 65KB gzip → 67MB via the same library mechanism)"),
    ],
    "evidence": [
        ev("src/utils/bounded-read.cjs", 15, "PROXY_BUFFER_CAP 12MB counting-destroyer doctrine; header records the measured 65KB gzip → 67MB got-buffered amplification"),
        ev("src/utils/Fetcher.js", 22, "FETCHER_BODY_CAP 12MB enforced on http(s) paths — but the got-scraping CF-fallback at 311-355 accumulates resp.body uncapped (same class inside the doctrine file)"),
        ev("src/utils/got_scraping_helper.cjs", 24, "shared nuvio helper httpGet returns response.body unbounded"),
        ev("src/utils/Fetcher.js", 416, "EGRESS_PAYLOAD_TOO_LARGE counting-destroyer exists as the pattern to reuse"),
    ],
    "conditions": [
        cond("third_party_dependency", "A hostile or compromised upstream (the scraper's own site hosts/CDNs — WAF-gated and historically hostile per measured classes) returns an oversized or gzip-bomb body during a resolve or monitor sweep"),
        cond("timing_dependency", "Exposure window bounded by got's 20s request timer (spans body transfer) + StreamResolver mint deadline + Animo's batch-of-2 pacing"),
    ],
    "execution": {
        "attacker_perspective": "The upstream serves a >512MB or gzip-bomb body to any resolve/sweep touching it; instance RSS spikes within the transfer window.",
        "payloads": "HTTP response with Content-Encoding: gzip whose decompressed body exceeds the instance heap (65KB → 67MB measured precedent)",
        "instructions": "Owner-side dynamic proof (out of this run's no-server policy): loopback peer streaming an oversized body + a gzip bomb against gsGet, observing RSS growth vs the bounded patch aborting at 12MB.",
        "observed_result": "Static: zero cap options/post-read checks on all 52 sites (rg census); got 14.6.6 defaults decompress:true + responseType:'text' confirmed in the installed library; the 65KB→67MB measurement of the identical mechanism stands as the in-repo fixture substitute.",
    },
    "remediation": {
        "strategy": "One shared bounded helper for scraper-local got reads: convert gsGet/gsGetWithJar to delegate to boundedGotBuffer (got-response-shaped; map EGRESS_PAYLOAD_TOO_LARGE to the existing fail-honest null-card paths) and roll the same conversion across the 52-site census in one sweep — include Fetcher.js's CF-fallback and got_scraping_helper.cjs httpGet in the same change.",
        "code_changes": [
            {"file_name": "src/source/Animo.js", "fixed_code": "gsGet/gsGetWithJar delegate to boundedGotBuffer(url, {headers, timeout:{request:timeoutMs}, throwHttpErrors:false, headerGeneratorOptions}, PROXY_BUFFER_CAP) and return {status, text: body.toString()}; oversized → honest []/null exactly like today's failure paths."},
        ],
    },
    "severity": sev("low", "low", "Requires a hostile/compromised upstream serving oversized bodies during active resolves; time-bounded window.", "low", "Instance OOM/restart risk (all installs' playback + dashboards) within the bounded window; systemic aggregate across 52 sites raises the real exposure."),
    "confidence": conf("high", "Verifier read every cited site, confirmed got's library defaults in the installed package, ran the 52-site census, and corrected the hunter's '5 fetches/unbounded' framing (6 fetches; byte-unbounded within a 20s wall clock)."),
})

# ── 10. curl-rung-final-hop-policy-optin-only (needs_validation) ──
records.append({
    "verdict": "needs_validation",
    "fingerprint": "curl-rung-final-hop-policy-optin-only",
    "title": "cf-fetch's final-hop egress policy is opt-in and only mapple adopted it — filmu/katdrama/animecube/nxsha curl rungs follow redirects with no host policy",
    "description": "af2b6af added the curl final-hop mechanism (fetchWithCurlStatus's opt-in reportEffectiveUrl returning %{url_effective}) and wired the full policy ONLY into src/nuvio/mapple.cjs. The other four cf-fetch consumers keep unguarded redirect-following rungs: curlArgsFor pins schemes only (--proto-redir =http,https — no host constraint), -sL follows any http(s) redirect, and fetchWithCurl exposes no effective URL at all. Verified per consumer: filmu (fetchWithCurl at 73; entry hosts are module constants), katdrama (117 fetchText fallback + 619 gofileApiFetch; katdrama-constructed constants with encoded upstream IDs), animecube (70; BASE_URL/TMDB/dailymotion/rumble constants), nxsha (222 fetchWithCurlStatus WITHOUT reportEffectiveUrl) — zero isPublicHttpUrl/assertPublicDns/isPrivateHost occurrences in any of the four. Adjacent wider gap: nxsha's own curlSniff (430-443) spawns `curl -L` DIRECTLY on fully upstream-parsed stream URLs with no --proto pin and no host policy. If one of the small fixed set of upstream hosts turns malicious/compromised (or DNS-hijacked), its 302 drives our curl subprocess at internal hosts and the internal response body becomes parser input — an internal GET read primitive the upstream cannot obtain by itself. Static gap is airtight; exploitability depends on unproven preconditions (upstream compromise; Render internal-network posture incl. IMDSv1-vs-v2), hence needs_validation.",
    "claimed_root_cause": "The run-4 fix shipped as an opt-in mechanism with exactly one adopter; the four remaining consumers predate it, were never migrated, and contain no entry or effective-URL host checks of their own. (Run-2's 'post-redirect checks everywhere' fix was scoped to the index.js proxy surfaces, not scraper curl rungs — an incomplete class-fix, not a regression of a previously confirmed finding.)",
    "trace": [
        tr("entrypoint", "src/nuvio/katdrama.cjs", 619, "gofileApiFetch → fetchWithCurl on the gofile ladder (entry hosts katdrama-constructed; upstream IDs encodeURIComponent'd)", "A compromised upstream host answers 302 instead of the expected API body"),
        tr("propagation", "src/utils/cf-fetch.cjs", 62, "curlArgsFor: -sL with scheme-only --proto-redir — hosts unconstrained; fetchWithCurl (85-105) exposes no effective URL; fetchWithCurlStatus's reportEffectiveUrl defaults false (only mapple sets it)", "curl follows the redirect to any http(s) host, private or public"),
        tr("sink", "src/nuvio/katdrama.cjs", 117, "body returned to scraper parsing (fetchText fallback) with no host check", "Internal-target body becomes parser input (parsed card fields + logs); same shape for filmu 73, animecube 70, nxsha 222 — and nxsha's curlSniff 430-443 additionally lacks the --proto pin on fully upstream-parsed URLs"),
    ],
    "evidence": [
        ev("src/utils/cf-fetch.cjs", 120, "fetchWithCurlStatus's reportEffectiveUrl opt-in; repo-wide grep shows mapple.cjs as the sole adopter"),
        ev("src/nuvio/mapple.cjs", 355, "the adopter contrast: reportEffectiveUrl:true + isPrivateHost/assertPublicDns on the effective URL"),
        ev("src/nuvio/nxsha.cjs", 430, "curlSniff spawns curl -L directly on upstream-parsed stream URLs (validateServer accepts ^https?://; dnsAlive checks resolvability, not privateness) — wider adjacent gap, no --proto pin"),
        ev("security-audit/RUNBOOK.md", 49, "run-2's 'post-redirect checks everywhere' HIGH was scoped to index.js proxy surfaces (336bfb6 diff confirms scraper curl rungs never covered)"),
    ],
    "blockers": [
        "Live redirect behavior of the unguarded rungs toward an internal target not demonstrated (verifier policy forbids network/curl execution; mitigants in-repo: Task 265 measured redirect following, af2b6af live-verified %{url_effective} capture — the undemonstrated residue is the end-to-end poisoned-chain case)",
        "Trigger precondition unproven: the four rungs' ENTRY URLs are constant-host (own site + kmhd/mnmcloud/gofile/TMDB/dailymotion/rumble), so exploitation requires one of those upstream hosts (or their DNS) to be malicious/compromised",
        "Impact posture unverified: whether an internal target reachable from Render yields useful readback (loopback addon endpoints; link-local metadata with IMDSv1 enabled vs IMDSv2 PUT-gated) and whether the readback surfaces into cards/logs requires deployment-side confirmation"
    ],
    "validation_plan": {
        "local": "Zero-network units extending the task288 pattern: per consumer, migrate to fetchWithCurlStatus with reportEffectiveUrl:true and assert the returned effectiveUrl passes isPublicHttpUrl+assertPublicDns (egress-guard.cjs) before the body is parsed/shipped; fixture redirect chain (loopback-only origin server) public→302→http://127.0.0.1:9/ and →http://169.254.169.254/ expecting refusal and zero body parse; same fixture against nxsha curlSniff's raw spawn; assert honest-empty cards from refused bodies.",
        "deployment": "Staging with one consumer's upstream stubbed (hosts/env override) to 302 toward a link-local canary: confirm the rung refuses (no fetch, honest []), confirm no regression on the normal ladder (200 path unchanged), and record Render's internal-network posture (metadata reachability, IMDS version) to settle impact.",
    },
})

# ── 11. mapple-endpoint-concat-userinfo-host-takeover (rejected) ──
records.append({
    "verdict": "rejected",
    "fingerprint": "mapple-endpoint-concat-userinfo-host-takeover",
    "title": "Mapple stream-endpoint concatenation lets a hostile upstream value move the request host, but grants the upstream no capability it does not already have by design — hardening, not a vulnerability",
    "description": "All mechanical claims verified: mapple.cjs 596 builds streamEndpoint = BASE_URL + encrypted.url (upstream JSON field, unvalidated beyond truthiness) + tokens, and mreq attaches the session Cookie jar to whatever host that parses to; the '@attacker.test' userinfo form yields hostname attacker.test which passes isPublicHttpUrl. The finding fails the impact test: the only actor who can plant encrypted.url is the mapple.fun upstream itself (request-body fields are regex-constrained — no input reflection), and that actor already (1) Set-Cookie'd every value in the jar, (2) issued the request/playback tokens it would 'leak', and (3) owns an equivalent by-design relay one step later (stream_url — fully upstream-chosen, fetched with the same jar; rungs 2/3 merge Cookie: jar.serialize() and the final-hop policy refuses only PRIVATE finals). A hostile upstream learns nothing new; no internal SSRF (all private/metadata userinfo forms verified refused); no user credentials (disposable per-resolve scraper session).",
    "claimed_root_cause": "String concatenation of a semi-trusted upstream field into a URL authority position without parse-then-assert host binding; the egress guard validates public-ness only.",
    "trace": [
        tr("entrypoint", "src/nuvio/mapple.cjs", 591, "POST /api/encrypt response JSON field url (unvalidated beyond truthiness) — plantable only by the mapple upstream itself", "Hostile upstream value shapes the endpoint URL"),
        tr("propagation", "src/nuvio/mapple.cjs", 596, "streamEndpoint = BASE_URL + encrypted.url + tokens — '@attacker.test/x' parses to hostname attacker.test, isPublicHttpUrl true", "Egress policy (public-ness) satisfied"),
        tr("sink", "src/nuvio/mapple.cjs", 597, "mreq dispatches with Cookie: jar.serialize() to the attacker-chosen public origin", "Scraper's own disposable mapple session cookies + tokens relayed — all values the same upstream already issued; no capability gain"),
    ],
    "evidence": [
        ev("src/nuvio/mapple.cjs", 53, "run-4 hardening comment scopes the control to internal hosts ('a poisoned stream URL could drive got-scraping/curl at internal hosts') — public-ness is the documented contract, and it holds"),
        ev("src/nuvio/mapple.cjs", 607, "the by-design parallel: stream_url (fully upstream-chosen, any public host) is fetched by validateMaster with the same session jar (618-621; rungs merge Cookie at 313/356)"),
        ev("src/utils/egress-guard.cjs", 22, "verified pure-compute: '@169.254.169.254', '@127.0.0.1', '@10.0.0.5', '@metadata.google.internal' all refused — no internal-SSRF regression"),
    ],
    "reason": "Mechanics confirmed but impact refutes vulnerability classification: (1) no capability gain — the trigger requires a poisoned mapple.fun response and that actor already owns the jar contents and both tokens; (2) redundant with an intended flow — the immediately following rung already attaches the same jar to a fully upstream-chosen public host; (3) the module's documented control is public-ness egress/anti-SSRF, which holds; (4) no user data — disposable per-resolve scraper session for a public site. Value retained as hardening: replace L596 with new URL(encrypted.url, BASE_URL) + hostname==='mapple.fun' assert (drop the server honestly on mismatch); note a complete credential-confinement fix must also gate the rung-2/3 Cookie merge the stream_url path relies on.",
})

records.sort(key=lambda r: r["fingerprint"])
json.dump(records, open('/tmp/run5_records_part3.json', 'w'), indent=1)

# assemble final findings.json sorted by fingerprint
p1 = json.load(open('/tmp/run5_records_part1.json'))
p2 = json.load(open('/tmp/run5_records_part2.json'))
allr = p1 + p2 + records
allr.sort(key=lambda r: r["fingerprint"])
json.dump(allr, open('/home/z/my-project/security-audit-runs/phoenix-analysis/run-5/findings.json', 'w'), indent=1)
counts = {}
for r in allr:
    counts[r['verdict']] = counts.get(r['verdict'], 0) + 1
print('findings.json:', len(allr), 'records', counts)
