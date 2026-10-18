#!/usr/bin/env python3
# Task 290 — run-5 Phase 4: build schema-valid findings.json from verifier records.
import json

OUT = '/home/z/my-project/security-audit-runs/phoenix-analysis/run-5/findings.json'

def tr(kind, file, line, scope, desc):
    return {"kind": kind, "file": file, "line": line, "scope": scope, "description": desc}

def ev(file, line, desc):
    return {"file": file, "line": line, "description": desc}

def cond(kind, desc):
    return {"kind": kind, "description": desc}

def sev(overall, lik_s, lik_r, imp_s, imp_r):
    return {
        "likelihood": {"score": lik_s, "reason": lik_r},
        "impact": {"score": imp_s, "reason": imp_r},
        "overall_severity": overall,
    }

def conf(score, reason):
    return {"score": score, "reason": reason}

records = []

# ── 1. config-sid-verified-write-tzd-payloadsid (confirmed, medium) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "config-sid-verified-write-tzd-payloadsid",
    "title": "POST /api/config/:sid verified-write path always 503s: payloadSid TDZ ReferenceError leaves the r22 owner-binding control dead code",
    "description": "In the POST /api/config/:sid handler the r22 owner-binding control reads `payloadSid` (src/index.js:5794) inside the password-verified branch while its `const` declaration (src/index.js:5812) comes after it — a temporal-dead-zone ReferenceError on every password-proved write when userStore.enabled(). The bare catch converts it into a misleading 503 'User accounts are unavailable.'. Net effects: no verified store entry or owner stamp can ever be created by this route on DB deployments; the r22 cross-account-verified-write 403 control is unreachable dead code; all four signed-in dashboard version-store saves fail (fail-closed, no privilege gain, but an authenticated feature is fully broken and the intended control never executes).",
    "root_cause": "Use-before-declaration of a block-scoped const across an await-verified branch: the r22 owner lookup userStore.getVersionSidOwner(payloadSid) at src/index.js:5794 was inserted above the declaration site const payloadSid = configSync.normaliseSid(sid) || sid; at src/index.js:5812; the bare catch at 5800-5801 maps the synchronous ReferenceError to 503 'User accounts are unavailable.', masking a code defect as an infrastructure outage.",
    "intended_behavior": "A password-proved write to a version sid the account owns lands verified:true with the verifying uuid stamped owner and wins the version-install heal; a proved write to a sid owned by a DIFFERENT account is refused 403 'This configuration version belongs to another account.'; anonymous writes land verified:false.",
    "trace": [
        tr("entrypoint", "src/index.js", 5753, "app.post('/api/config/:sid') after configSidWriteTier + account-sid 403 (5755)", "Authenticated or anonymous config-version write enters the handler"),
        tr("propagation", "src/index.js", 5786, "userStore.verifyUserGetConfigAndHash proves valid credentials on the DB-enabled branch (userStore.enabled(), 5784)", "Valid credentials reach the owner-lookup branch"),
        tr("sink", "src/index.js", 5794, "userStore.getVersionSidOwner(payloadSid) evaluates payloadSid in TDZ before its L5812 const declaration", "Synchronous ReferenceError thrown while evaluating the call argument"),
        tr("propagation", "src/index.js", 5800, "bare catch{} swallows the ReferenceError and answers 503 'User accounts are unavailable.'", "Code defect presented as an account-store outage; 403 owner guard (5795-5796) and owner stamp (5798-5799) unreachable"),
    ],
    "evidence": [
        ev("src/index.js", 5794, "const sidOwner = await userStore.getVersionSidOwner(payloadSid).catch(() => null); — payloadSid in TDZ"),
        ev("src/index.js", 5812, "const payloadSid = configSync.normaliseSid(sid) || sid; — declaration after use; exactly 3 occurrences in the file (5794/5812/5813), no outer binding"),
        ev("src/index.js", 5800, "bare catch{} → 503 {ok:false,error:'User accounts are unavailable.'}"),
        ev("public/configure.js", 6013, "versionStoreAuthFields sends auth_uuid+auth_password on all four version-store POSTs (5417/5866/6090/6210)"),
        ev("src/utils/userStore.cjs", 111, "enabled() true iff DATABASE_URL is a real store URL — true on the Render deployment"),
    ],
    "conditions": [
        cond("system_configuration", "userStore.enabled() true (DATABASE_URL configured) — production posture"),
        cond("authentication_level", "Request carries auth_uuid+auth_password that verify (valid account credentials); anonymous writes and bad credentials never reach the sink"),
    ],
    "execution": {
        "attacker_perspective": "Any signed-in dashboard user saving a config version triggers it; no attacker capability is gained (fail-closed) — the defect fully breaks an authenticated feature and silently disables a security control.",
        "payloads": "POST /api/config/<version-sid> with JSON body {auth_uuid:'<uuid>', auth_password:'<valid>', config:{...}} (the exact shape public/configure.js sends)",
        "instructions": "Pure-compute fixture: extract the handler text from src/index.js, stub userStore {enabled:()=>true, verifyUserGetConfigAndHash:async()=>({config:{},passwordHash:'h'}), getVersionSidOwner:async()=>null} and configSync; drive the six scenarios.",
        "observed_result": "anonymous+enabled → 200 {verified:false}; valid-creds+enabled → 503 'User accounts are unavailable.' (owner lookup never invoked — proves the synchronous TDZ throw); foreign-owner sid → 503 (the intended 403 is unreachable); account-segment sid → 403 (guard intact); no-DB boot → 200 verified:true; bad creds → 401. Post-hoist simulation: valid-creds → 200 verified:true with owner lookup invoked; foreign-owner → 403.",
    },
    "remediation": {
        "strategy": "Hoist the payloadSid declaration above the auth-verification block so every use is after initialization; add a regression test that runs the enabled-store path (suites exercising only enabled=false never reach the defect).",
        "code_changes": [
            {"file_name": "src/index.js", "fixed_code": "Move `const payloadSid = configSync.normaliseSid(sid) || sid;` from L5812 to immediately after `const body = req.body;` (before the `if (authUuid || authPassword)` block); keep uses at 5794 and 5813. Empirical caveat: a hoist anywhere after the auth block still 503s — the declaration must precede the auth block. Regression asserts: valid-creds → 200 verified:true + owner stamp; foreign-owner → 403; anonymous → 200 verified:false; account-sid → 403; bad creds → 401; no-DB boot → 200 verified:true."},
        ],
    },
    "severity": sev("medium", "medium", "Every signed-in dashboard save triggers it deterministically; no attacker privilege path (fail-closed).", "medium", "An r22 security control (owner-bound verified writes with cross-account 403) is dead code and an authenticated feature is fully broken with a misleading outage error."),
    "confidence": conf("high", "Verifier independently re-read all cited lines, reproduced the six scenarios with a pure-compute fixture of the exact handler text, and simulated the post-fix behavior."),
})

# ── 2. proxy-ares-reresolve-guard-paths-unthrottled (confirmed, medium) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "proxy-ares-reresolve-guard-paths-unthrottled",
    "title": "/proxy ares re-resolve runs unthrottled on the decoy and placeholder guard paths, defeating the run-4 per-client tier",
    "description": "The run-4 fix (3d31444) scoped ARES_RATE_LIMIT_PER_CLIENT (default 30/min/client) to only the >=400 branch of the /proxy buffered path (check at 2091, call at 2092). Two sibling branches of the same handler call atlanticReresolve(req) with NO limiter: the decoy/non-media guard (call 2151) and the placeholder-tree guard (call 2170). /proxy carries no route-level tier and no auth, so an unauthenticated caller triggers a full ~10.5-12s upstream-heavy Atlantic resolve per request on those paths — the exact amplification the run-4 fix's own contract commits to capping — replayable across clients without bound.",
    "root_cause": "The run-4 limiter was placed inline at one of three atlanticReresolve entry points instead of at the shared function boundary; the Task-287-era decoy/placeholder guard branches were never retrofitted, and atlanticReresolve (3293-3323) itself has no rate gate, memo, or in-flight dedupe (it imports the Atlantic cjs directly, bypassing Source.js inflightHandles).",
    "intended_behavior": "Every entry path into ares re-resolve work must pass the same per-client tier (ARES_RATE_LIMIT_PER_CLIENT, 0 disables) regardless of which upstream failure class triggers it, while legit 1-2x-per-playback decay self-heals continue to 302.",
    "trace": [
        tr("entrypoint", "src/index.js", 1709, "app.get('/proxy') — unauthenticated; no rate-limiting middleware on the path", "Attacker picks any public URL and appends hls=1&ares=1&aretry=<tmdb>:<type>"),
        tr("propagation", "src/index.js", 2139, "decoy guard: !isHls && (hls==='1' || isAtlanticPayload) && (looksHtml || looksJson) — fires for ANY public host answering 200 text/html", "Branch taken without touching the limiter"),
        tr("sink", "src/index.js", 2151, "atlanticReresolve(req) — no aresLimiter call (repo-wide grep: single call site at 2091)", "Full upstream Atlantic resolve races a 12s timer per unauthenticated request; placeholder twin at 2170 for isAtlanticPayload hosts (any free *.workers.dev) serving an edge-<hex> tree"),
        tr("propagation", "src/index.js", 3307, "atlanticReresolve races mod.getStreams at 12000ms with no memo/dedupe", "Each request performs TMDB meta + helios GET/decrypt + master validations + gate-signed GET"),
    ],
    "evidence": [
        ev("src/index.js", 2091, "if (aresLimiter(req)) — the ONLY functional aresLimiter call site (verified by repo-wide grep)"),
        ev("src/index.js", 2151, "decoy-guard atlanticReresolve(req) with no limiter"),
        ev("src/index.js", 2170, "placeholder-guard atlanticReresolve(req) with no limiter"),
        ev("src/index.js", 1196, "tier mounts (1196-1254) cover only /stream, /debug, /subtitle-file, /subtitles — no /proxy mount"),
        ev("security-audit/RUNBOOK.md", 60, "run-4 fix contract: 'scripted ares amplification ... caps out at the tier' — the sibling paths defeat exactly that contract"),
        ev("src/nuvio/atlantic.cjs", 681, "getStreams uncached per call (gate handshake dedupe only) — resolve count is uncapped"),
    ],
    "conditions": [
        cond("user_interaction", "None — fully unauthenticated scripted access"),
        cond("third_party_dependency", "Decoy path needs any public HTTP host answering 200 text/html (attacker's own); placeholder path needs an isAtlanticPayload host (free *.workers.dev) serving an #EXTM3U body with /edge-<6+hex>/ URLs; upstream must answer <400"),
        cond("data_state", "ares=1 + aretry=<nonzero tmdbId>[:<type>] present; ar absent"),
    ],
    "execution": {
        "attacker_perspective": "Scripted unauthenticated client replays GET /proxy?url=<attacker HTML host>&hls=1&ares=1&aretry=1:1 from many IPs at high rate.",
        "payloads": "url=https://attacker.example/x + hls=1 + ares=1 + aretry=1:1 (decoy); url=https://evil.workers.dev/tree.m3u8 serving #EXTM3U with /edge-abcdef01/ segments (placeholder)",
        "instructions": "Pure-compute reproduction: transcribe the limiter (429-438), guard conditions (2120/2136-2168), host regexes (1856-1859) and gate (3295-3301); simulate request sequences against them.",
        "observed_result": "15/15 assertions: decoy fires on a 200 text/html upstream with hls=1 and consumes ZERO limiter slots; placeholder fires on a workers.dev splash tree with ZERO slots; the >=400 branch caps at exactly 30/min while the decoy branch keeps resolving after exhaustion; xffClientKey keys on the rightmost non-private XFF (spoof-proof); bail conditions (ar=1, missing ares, bad aretry) intact.",
    },
    "remediation": {
        "strategy": "Hoist the tier into the shared boundary: check aresLimiter inside atlanticReresolve after the 3295-3298 bail checks (return the honest 502-path on exhaustion), or wrap all three call sites in one gated helper — covering >=400, decoy (HTML+JSON), and placeholder paths in one place. Keep ARES_RATE_LIMIT_PER_CLIENT=0 disable semantics; optionally add a global ceiling.",
        "code_changes": [
            {"file_name": "src/index.js", "fixed_code": "Inside atlanticReresolve after the L3295-3298 bail checks: `if (!aresLimiter(req)) return null;` (callers already treat null as honest failure), and drop the now-redundant inline check at 2091 or keep it as documentation. Regression: >30/min per client stops producing re-resolve work on ALL three paths; a legit decay self-heal (1-2 per playback) still 302s."},
        ],
    },
    "severity": sev("medium", "high", "Unauthenticated, trivially scripted, replayable across clients; each request costs a ~12s upstream-heavy resolve.", "medium", "Sustained amplification against shared egress CPU and the Atlantic upstream (request-flood class); defeats the run-4 fix's committed cap without touching its tiered branch."),
    "confidence": conf("high", "Verifier reproduced all three branches pure-compute (15/15), confirmed the single limiter call site by grep, and traced the run-4 contract from the fix commit message."),
})

# ── 3. buffered-relay-html-content-type-unneutralized (confirmed, medium) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "buffered-relay-html-content-type-unneutralized",
    "title": "Three /proxy and /range-proxy relay branches still serve upstream text/html with its own Content-Type (r22 neutralization incomplete)",
    "description": "The r22 fix neutralizes html/xhtml upstream responses to application/octet-stream + attachment on the /proxy streaming relay (2589-2593) and three /range-proxy exits (2954-2958, 3018-3021, 3065-3068). Three sibling relay branches return BEFORE the neutralizer and forward the upstream Content-Type verbatim, so attacker-chosen text/html from any public host renders as HTML/JS on the addon origin (no CSP on these routes; nosniff is inert against explicit text/html). Impact honestly stated: reflected, click-required origin XSS with no cookie theft (the app sets no cookies; dashboard credentials are memory-only) — demonstrated impact is trusted-origin phishing (a fake re-auth prompt harvesting the UUID+password, which IS the account credential), reading localStorage (uuid + config snapshot), and same-origin script execution; all /api/config mutations still require the body password.",
    "root_cause": "The r22 neutralizer was implemented as a post-hoc check on ONE exit of each relay: in /proxy the two buffered exits (2256-2266 small /stream/ relay; 2281-2288 forceHls non-HLS relay) return early and never reach the 2589-2593 check; in /range-proxy the final header block (3077-3092) adopts the upstream Content-Type with no html-ish branch at all.",
    "intended_behavior": "No relayed response on any /proxy or /range-proxy exit may carry text/html or application/xhtml unless it is the deliberate HLS/subtitle rewrite path; every such relay ships inert (octet-stream + attachment) per the r22 finding's own fix field ('in BOTH /proxy and /range-proxy relay paths').",
    "trace": [
        tr("entrypoint", "src/index.js", 1726, "forceHls = req.query.forceHls === '1' (hls=1 implies forceHls, never the reverse); egress policy accepts any public host (1751-1755)", "Attacker crafts /proxy?forceHls=1&url=<attacker host>/x.html"),
        tr("propagation", "src/index.js", 2136, "decoy guard keys on req.query.hls==='1' or isAtlanticPayload only — forceHls=1 on a non-Atlantic host skips it; forceHls HEAD probe clears only on video/* or octet-stream so text/html keeps it set", "Branch reaches the buffered non-HLS relay"),
        tr("sink", "src/index.js", 2281, "res.setHeader('Content-Type', upstream ct); res.send(rawBody) — early return before the 2589 neutralizer", "Attacker HTML+JS served as text/html from the addon origin"),
        tr("sink", "src/index.js", 2258, "small /stream/-path buffered relay (urlIsStream, HEAD keeps it on text/html, upstream explicit Content-Length in (0,1MB)) → res.setHeader('Content-Type', upstream ct) at 2261-2265", "Same unneutralized outcome for variant (b)"),
        tr("sink", "src/index.js", 3077, "/range-proxy no-Range path: header block 3077-3092 adopts upstream Content-Type with no neutralization (contentDisposition stays null → 3092 no-op) and pipes the body", "Attacker HTML served on 200/206 from the relay for variant (c)"),
    ],
    "evidence": [
        ev("src/index.js", 2589, "the r22 neutralizer exists on the streaming fall-through only — after both buffered early returns"),
        ev("src/index.js", 1726, "forceHls param parsing; decoy guard condition at 2136 does not test forceHls"),
        ev("src/index.js", 2261, "branch (b) sink: upstream CT + rawBody, early return"),
        ev("src/index.js", 2283, "branch (a) sink: upstream CT + rawBody, early return"),
        ev("src/index.js", 3078, "branch (c) sink: contentType = upstream text/html; no html test in 3077-3092 (neutralized siblings at 2954/3018/3065)"),
        ev("src/index.js", 309, "CSP middleware covers only /, /configure, /stremio/*, /upload — not the relay routes; nosniff at 300 does not block explicit text/html"),
        ev("public/configure.js", 2545, "no cookies anywhere in src/ (grep: zero res.cookie/Set-Cookie); dashboard UUID+password memory-only — bounds the XSS blast radius to phishing + localStorage"),
        ev("scripts/task285r22_findings.cjs", 376, "r22 closed the identical class as confirmed medium with the same impact framing"),
    ],
    "conditions": [
        cond("user_interaction", "Victim must be lured to open the crafted relay URL in a browser (reflected, not stored); Stremio/mpv players do not render HTML"),
        cond("third_party_dependency", "Any attacker-controlled PUBLIC http(s) host serving text/html (egress policy permits any non-private host); branch (b) additionally needs an explicit upstream Content-Length in (0,1MB)"),
        cond("authentication_level", "None — relay routes are unauthenticated by design"),
    ],
    "execution": {
        "attacker_perspective": "Attacker hosts text/html, sends the victim a link to https://<addon>/range-proxy?url=https://attacker.example/x (or the /proxy variants); the relay forwards body + Content-Type unchanged with no CSP.",
        "payloads": "/proxy?forceHls=1&url=https://attacker.example/x.html; /proxy?url=https://attacker.example/stream/x (with CL: 600); /range-proxy?url=https://attacker.example/x.html (no Range header, or shallow Range <=24MB against a Range-ignoring 200 upstream)",
        "instructions": "Pure-compute branch simulation mirroring the source condition chains, plus in-process Express check that an explicit CT + Buffer relays verbatim.",
        "observed_result": "All three branches reach their sinks with upstream text/html intact (SINK-A forceHls, SINK-B small-stream, SINK-C no-Range 200 and shallow-Range 206); contrasts confirm hls=1 hits the decoy 502 and media CTs keep current semantics; Express relays explicit text/html verbatim.",
    },
    "remediation": {
        "strategy": "Extract the r22 neutralizer into one helper and call it at all three gaps (or hoist a single pre-send/pre-pipe check per handler so future exits cannot diverge); extend task285r22_unit A8 to pin the helper at every relay exit instead of counting marker occurrences.",
        "code_changes": [
            {"file_name": "src/index.js", "fixed_code": "Shared helper `neutralizeHtmlRelay(res, contentType)` → text/html|application/xhtml maps to application/octet-stream + Content-Disposition: attachment (filename=\"download.bin\"). Call before res.send at 2283, 2262, and in the /range-proxy header block at 3078-3089. Regression: crafted URLs answer octet-stream+attachment; real m3u8/TS/MP4/subtitle relays byte-identical."},
        ],
    },
    "severity": sev("medium", "medium", "Requires luring a victim to a crafted link; no automated vector.", "medium", "Reflected same-origin script execution: trusted-origin phishing for the account credential pair, localStorage read (uuid + config snapshot), no cookie theft, no new server-side API capability."),
    "confidence": conf("high", "Verifier read every cited branch, simulated all condition chains pure-compute, checked every preventing layer (CSP scope, nosniff, sameOriginApiGuard, auth-middleware regexes, cookie absence) and matched the r22 precedent's severity calibration."),
})

json.dump(records, open('/tmp/run5_records_part1.json', 'w'), indent=1)
print('part1:', len(records), 'records')
