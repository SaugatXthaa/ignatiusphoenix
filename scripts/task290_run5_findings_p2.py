#!/usr/bin/env python3
# Task 290 — run-5 Phase 4 part 2: remaining records + assemble findings.json.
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

# ── 4. sourcemonitor-sticky-primary-static-content-gate-bypass (confirmed, medium; verifier-corrected) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "sourcemonitor-sticky-primary-static-content-gate-bypass",
    "title": "Task-174 sticky probe selection neutralizes the r24 static-content gate for ALL delivering sources (anime: flag unreachable; movies: raised then auto-cleared in-sweep)",
    "description": "The r24 static-content gate flags a source only when two DIFFERENT probe titles produced the same fingerprint (prev.title !== tested.label, single-slot contentFp). The Task-174 sticky block (SourceMonitor.js 484-492) inverts that invariant: for anime-only sources it pins the last-working title as PRIMARY every sweep (ANIME_PROBES carry type:'series' === primary.type), so the cross-title comparison never runs and a wrong-content upstream serves players for the boot's life; for movie sources the sticky is demoted to SECONDARY and probeWithFallback runs it whenever the flag-raising primary 'fails' (a flagged probe counts as failed), executing the auto-clear else-branch in the SAME sweep — so the flag is raised and erased within one sweep and never durably set. Verifier correction to the hunter's wording: movie sources are NOT unaffected. The only consumer is the /stream pre-round filter (index.js 1546-1556), so wrong-content cards keep reaching players; only a dashboard-forced sweep (no sticky) or the sticky title going empty re-enables the gate.",
    "root_cause": "The Task-174 sticky preference (SourceMonitor.js 484-492) conflicts with the r24 gate's cross-title diversity requirement (270) given the single-slot contentFp (285) and the failure-triggered fallback (430-436): anime primaries are pinned to the stored title; movie fallbacks re-probe the stored title right after the flag is raised, hitting the auto-clear branch.",
    "intended_behavior": "Per the r24 user order, a source returning the same result set for different titles must be flagged staticContent and removed from /stream rounds until a later probe proves per-title variety — reachable in the DEFAULT background sweep for every source class, independent of probe-title preferences.",
    "trace": [
        tr("entrypoint", "src/index.js", 6314, "startSourceMonitor(sources, ANIME_ONLY_SOURCE_IDS) armed at boot (default; PHOENIX_SOURCE_MONITOR=0 opt-out)", "Background sweep loop starts ~20s after boot, repeating with ~60s rest"),
        tr("propagation", "src/utils/SourceMonitor.js", 489, "sticky block: if (sticky.type === (primary.type || 'movie')) primary = sticky — true for every anime-only source (ANIME_PROBES all type:'series', 118-122)", "Primary pinned to the last-working title every sweep"),
        tr("propagation", "src/utils/SourceMonitor.js", 430, "probeWithFallback runs secondary only when primary fails; a flagged probe returns success=false (278, 341)", "Anime: secondary never reached (pinned primary keeps succeeding); movies: rotation primary raises the flag, sticky secondary runs next"),
        tr("sink", "src/utils/SourceMonitor.js", 270, "sameAsBefore requires prev.title !== tested.label — pinned title makes it false → else branch 281-285 keeps staticContent=false (anime) or auto-clears the just-raised flag (movies)", "Gate never durably fires; index.js 1546-1556 filter finds no flagged ids and wrong-content cards ship every round"),
    ],
    "evidence": [
        ev("src/utils/SourceMonitor.js", 489, "sticky.type === (primary.type || 'movie') — anime probe type 'series' matches; movie probes (no type field, 88-100) demote sticky to secondary"),
        ev("src/utils/SourceMonitor.js", 270, "prev.title !== tested.label requirement + single-slot contentFp retitled at 285"),
        ev("src/utils/SourceMonitor.js", 432, "probeWithFallback probes secondary when primary returns false — a flagged probe is a failure"),
        ev("src/utils/sourceRegistry.cjs", 86, "ANIME_ONLY_SOURCE_IDS: 20 seeded ids (animeflix, anikoto, anikage, anibd, 2dhive, anidoor, animegg, hianime, animekai, animesdigital, itachi, anikototv, animotvslash, allwish, animesuge, nikastream, anichan, animo, anipm, animecube) + dynamic animeOnly registrations"),
        ev("src/index.js", 1546, "the staticContent flag's only enforcement consumer: /stream pre-round filter (fail-open when all flagged)"),
        ev("src/utils/SourceMonitor.js", 685, "probeSource exported — fixture-verified"),
    ],
    "conditions": [
        cond("system_configuration", "Background monitor default-enabled (armed at boot; in-memory state, re-pins on first post-boot sweep)"),
        cond("data_state", "Source answers every probe with >=1 result whose fingerprint is stable across titles (definitionally true for the wrong-content Castle class this gate targets)"),
        cond("authorization_role", "Anime variant scope: sources in ANIME_ONLY_SOURCE_IDS; movie variant: any non-anime source delivering on its sticky title (flag raised on rotation primary auto-cleared by sticky secondary in-sweep)"),
        cond("timing_dependency", "Escape hatches: dashboard-forced sweep (no sticky) or sticky title returning empty re-enables cross-title comparison"),
    ],
    "execution": {
        "attacker_perspective": "A wrong-content or compromised upstream simply keeps answering its sticky title; no interaction required. (Defensive quality-gate neutralization: the control the owner ordered in r24 is inert in the default path.)",
        "payloads": "Fake source whose handleInternal returns one fixed result array for every parsed id; drive the REAL exported startSourceMonitor loop",
        "instructions": "Pure-compute fixture importing the real SourceMonitor.js with two canned sources (anime-only + movie), observing getMonitorStatus across 4 real background sweeps.",
        "observed_result": "Anime fixture: one call per sweep, tested label pinned ('Solo Leveling S1E1' sweeps 1-4 where rotation would give Solo→Frieren→Sword→Solo), staticContent=false and status 'up' at every snapshot. Movie fixture: 2 calls per sweep (rotation title flagged, sticky Inception clearing), staticContent=false at every sweep end — raised-then-cleared in-sweep.",
    },
    "remediation": {
        "strategy": "Replace the single-slot contentFp/title pair with a bounded per-source map title→fingerprint and flag when ANY two distinct stored titles share a fingerprint; clear only when a probe's fingerprint differs from all stored fingerprints of other titles. This kills both the anime primary-pin bypass and the movie same-sweep raise-then-clear. Fix the movie-side sticky demotion bug (sticky.type === (primary.type||'movie') never true for movies) TOGETHER with the map — never by naively pinning movie primaries (would extend the bypass to every source). Optionally skip the sticky block while rec.staticContent is set.",
        "code_changes": [
            {"file_name": "src/utils/SourceMonitor.js", "fixed_code": "rec.fpByTitle = new Map(); on each successful probe store fp per title (cap ~8 LRU); staticContent = any two distinct titles with equal name/path-fp; auto-clear when a new title's fingerprint differs from every stored other-title fingerprint. Unit: exported probeSource fixture asserting the flag fires within <=3 background sweeps for a canned static source in BOTH classes."},
        ],
    },
    "severity": sev("medium", "high", "Default-enabled monitor; a wrong-content upstream triggers the bypass automatically with no interaction.", "medium", "The owner's r24 wrong-content control ('confirm some doesn't have same specific content before returning results') is durably neutralized in the default path — static/wrong-content cards keep reaching every player for the boot's life; escape hatches are manual."),
    "confidence": conf("high", "Verifier drove the REAL exported runSweep/sticky/probeWithFallback/probeSource path with canned sources across 4 sweeps per class and corrected the hunter's movie-variant claim from the same fixture."),
})

# ── 5. sourcemonitor-name-only-fingerprint-permanent-static-flag (confirmed, low; verifier-corrected: transient) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "sourcemonitor-name-only-fingerprint-permanent-static-flag",
    "title": "Name-only fingerprint OR-condition transiently flags healthy per-title providers with generic labels (bounded episodic exclusion; designed auto-clear dead for this class)",
    "description": "The r24 gate flags when EITHER name-fp OR path-fp matches across two different titles (SourceMonitor.js 270-272) although its documentation (169-173) and rules.md 56 specify whole-fingerprint equality. A provider labeling all cards generically while serving per-title URLs collides on name-fp while path-fp differs — flagged and removed from rounds even though its result sets differ per title. While flagged, rec.contentFp is never refreshed (285 lives in the clear branch), so the DOCUMENTED auto-clear is dead for this class; the flag instead clears incidentally when the cyclic rotation re-probes the frozen title (<=6/<=3 sweeps), accelerated by Task-174 sticky/fallback. Verifier correction to the hunter: the flag is NOT permanent — fixture-measured windows are intra-sweep (entry/end state clear every sweep) with a worst observed ~3-sweep (~1.5h) window when the frozen-title fallback probe coincidentally returns empty; anime-only sources are effectively immune (sticky pin). No member of the name-generic class exists in the current 74-source registry (r24 audit re-run), so live impact today is nil; the code verifiably deviates from its own contract.",
    "root_cause": "Two compounding defects: (1) the gate implements OR over the two fingerprint components where whole-fingerprint (AND with null-fallback) is documented; (2) rec.contentFp refresh is else-branch-only (285), freezing fp+title while flagged and killing the designed 'auto-clear on the next differing probe' path (rules.md 56); the surviving clear path is the incidental same-title guard (270) reached via cyclic rotation.",
    "intended_behavior": "Flag only when the recorded fingerprint equals a DIFFERENT title's fingerprint as documented; refresh per-title fingerprint state on every successful probe so a varying identity can prove per-title variety; the /stream gate skips flagged sources but never hard-permanently.",
    "trace": [
        tr("propagation", "src/utils/SourceMonitor.js", 196, "contentFingerprint computes two independent component hashes (name-set, path-set)", "Generic-label provider yields a title-invariant name-fp while path-fp varies per title"),
        tr("sink", "src/utils/SourceMonitor.js", 270, "sameAsBefore = (prev.title !== tested.label) && (name-eq OR path-eq) — name-eq alone fires with path differing", "Flag set 273-279; contentFp NOT refreshed (285 is else-branch-only)"),
        tr("propagation", "src/index.js", 1546, "/stream pre-round filter drops flagged providers while >=1 unflagged remains", "Healthy provider episodically excluded from rounds (bounded: rotation re-probes the frozen title within <=6/<=3 sweeps → clear at 281-285)"),
    ],
    "evidence": [
        ev("src/utils/SourceMonitor.js", 270, "OR semantics: (fp.name && prev.fp.name && fp.name===prev.fp.name) || (fp.path && prev.fp.path && fp.path===prev.fp.path)"),
        ev("src/utils/SourceMonitor.js", 285, "contentFp refresh lives only in the clear branch — frozen while flagged (designed auto-clear dead for generic-label providers)"),
        ev("src/utils/SourceMonitor.js", 474, "cyclic rotation MOVIE_PROBES[sweepCount%6] / ANIME_PROBES[sweepCount%3] guarantees the frozen title recurs and clears"),
        ev("src/utils/SourceMonitor.js", 169, "documented semantics: 'When the fingerprint equals' — whole-fingerprint equality; rules.md 56: 'A flag must always auto-clear on the next differing probe'"),
    ],
    "conditions": [
        cond("data_state", "A provider's scrape-stage name+description set is identical across two different probe titles while URL identities differ — none measured in the current registry (r24 audit re-run cleared stellar/animelover, proving their name-sets differ per title)"),
        cond("timing_dependency", "Exclusion windows: movie-capable sources typically intra-sweep (seconds); worst ~3-5 continuous sweeps (~1.5-2.5h) when the flag lands while sticky is absent; anime-only effectively immune (sticky primary pin)"),
    ],
    "execution": {
        "attacker_perspective": "No attacker control — a provider's own labeling triggers it; availability-only impact on the affected provider during bounded windows.",
        "payloads": "Fake source returning [{name:'hd stream', url:'https://cdn.example/<per-title>/x.m3u8'}] for successive probe labels",
        "instructions": "Pure-compute fixture importing the real exported probeSource + replicating runSweep selection/sticky/fallback verbatim; observe flag state at sweep entry, after primary, after fallback, and at sweep end across 10 sweeps.",
        "observed_result": "Generic-label/per-title-URL movie source: midAfterPrimary=FLAG every rotation sweep with entry=clear/end=up-clear every sweep; per-title-label control never flagged; genuinely-static source shows the same transient pattern (detection survives but is swept clean by the sticky fallback); generic-label anime-only source never flagged; flaky variant opens a 3-sweep continuous window then self-clears at the frozen-title recurrence.",
    },
    "remediation": {
        "strategy": "Ship together with the sibling sticky finding (complementary, neither subsumes the other): require two colliding title-pairs (or whole-fingerprint AND with null-fallback) before flagging, refresh per-title fingerprint state on every successful probe even while flagged (the sibling's map shape), keep the same-title guard, and optionally clear/age staticContent on empty probes (287-303 currently leave a stale flag riding a down state).",
        "code_changes": [
            {"file_name": "src/utils/SourceMonitor.js", "fixed_code": "Two-pair threshold: count colliding title-pairs per component-set; flag on the second independent colliding pair; refresh the per-title map on every successful probe (including flagged ones) so a varying identity can prove variety; clear/age staticContent when a probe returns empty."},
        ],
    },
    "severity": sev("low", "low", "No attacker control; no current registry member triggers the class (r24 audit re-run); self-heals without restart.", "low", "Episodic false exclusion of a healthy provider from rounds + a false 'filtered — static content' status/health event during bounded windows."),
    "confidence": conf("high", "Verifier proved both the mechanism (name-only OR fires; frozen fp while flagged) and the bounded repair (cyclic rotation + sticky/fallback dynamics) with a fixture over the real exported functions; permanence claim corrected from the same fixture."),
})

# ── 6. mapple-pow-midstate-nonce-straddle-underhash (confirmed, low) ──
records.append({
    "verdict": "confirmed",
    "fingerprint": "mapple-pow-midstate-nonce-straddle-underhash",
    "title": "Mapple SHA-256 PoW midstate hashes a ghost message for two-block challenges (byte-length 55-63 fail-wrong measured; 48-58 fail-closed burn; <=47 and >=64 correct)",
    "description": "The Fix3 midstate optimization (solveProofOfWork, mapple.cjs 150-191) compresses complete prefix blocks into the midstate BEFORE the per-nonce digit write, then recompresses only the last block per nonce. For two-block messages where any nonce digit byte falls below byte 64, those digits are frozen at 0x00 inside the compressed block and contribute zero to the digest — the solver hashes the ghost message prefix||0x00…||liveSuffix instead of challenge+nonce. Pure-compute sweep: challenge byte-lengths 59-63 return nonces that FAIL real node:crypto sha256 verification (upstream rejects → that server's resolve dies honestly); 52-58 burn to NULL (deadline, fail-closed); <=47 and >=64 fully correct; length 56 can never succeed (constant digest). The shipped unit (task288_sha_verify.mjs) never exercised the two-block regime (max fixture 44 bytes), which is why the invariant regression passed. Not an unvalidated-card path — card validation is independent.",
    "root_cause": "L173-175 compress the static frame (prefix + zero fill + 0x80 + bit length) over blocks [0, firstDynamicBlock) before L181-184 write digit bytes at [prefixLength, messageLength-1]; firstDynamicBlock = paddedLength/64-1 = 1 for messageLength 56..119, so digit positions below 64 land inside the compressed block. Corruption condition: prefixLength <= 63 && prefixLength+digits >= 56.",
    "intended_behavior": "Every returned nonce must satisfy real sha256(challenge+nonce) leading-zero-bits >= difficulty for all challenge/digit lengths (the Fix3 byte-identical invariant, rules.md r77), else return null (fail closed).",
    "trace": [
        tr("entrypoint", "src/nuvio/mapple.cjs", 553, "createSession PoW branch calls solveProofOfWork(initData.pow.challenge, difficulty, budget) on the upstream's requiresPow response", "Challenge is upstream-chosen; any rotation of their format can land in the divergent window"),
        tr("propagation", "src/nuvio/mapple.cjs", 173, "midstate compressed over blocks [0, firstDynamicBlock) with digit positions still zero", "Digit bytes written at 181-184 into positions prefixLength..63 contribute nothing when prefixLength < firstDynamicBlock*64"),
        tr("sink", "src/nuvio/mapple.cjs", 185, "returns a nonce accepted by hasLeadingZeroBits over the WRONG state", "Upstream verifies with real SHA-256 and rejects (playback-init(powi) failure → honest zero for that server); lengths 48-58 burn the 4s budget to NULL"),
    ],
    "evidence": [
        ev("src/nuvio/mapple.cjs", 173, "static frame built + midstate compressed before the nonce-digit write loop (181-184)"),
        ev("scripts/task288_sha_verify.mjs", 33, "fixtures are 1-44 bytes — every scanned digit length single-block (firstDynamicBlock=0); the midstate branch is never executed by the unit"),
        ev("src/nuvio/mapple.cjs", 79, "invariant comment claims byte-identical digests (Fix3, b421d10) — holds only for single-block messages"),
    ],
    "conditions": [
        cond("third_party_dependency", "mapple.fun's playback-init must respond requiresPow with a challenge whose UTF-8 byte length is 55-63 (fail-wrong, dominant 61-63 at prod d18) or 48-58 (fail-closed burn); observed upstream shape is a 36-byte UUID so the bug is latent until their format changes"),
        cond("system_configuration", "Failure surfaces as that server shipping zero cards (honest zero) — availability/correctness of the Fix3 invariant, not card integrity"),
    ],
    "execution": {
        "attacker_perspective": "None directly (upstream-controlled parameter); defensive correctness break of the solver's own invariant.",
        "payloads": "node: require('./src/nuvio/mapple.cjs').solveProofOfWork('d'.repeat(59), 12, 10000) then verify the returned nonce against crypto.createHash('sha256')",
        "instructions": "Pure compute: sweep lengths 30-80 at d12 verifying every nonce against node:crypto; 6-trial d12/10s window; 4-trial d18/4s prod-shaped; ghost-digest dissection (solver digest vs sha256(prefix||0x00..||suffix)); crafted constant-digest prefix proof.",
        "observed_result": "len 59-63 INVALID (real digest 0-4 leading-zero bits vs difficulty; ghost digest satisfies 12-14 bits — proving the ghost message); 56 NULL at any budget (constant digest); 48-58 NULL 6/6; <=47 and 64-111 VALID; solver's returned nonce equals real sha256(prefix||0x00x(64-prefixLength)||liveSuffix) — ghost confirmed.",
    },
    "remediation": {
        "strategy": "In solveProofOfWork, when prefixLength < firstDynamicBlock*64 for the current digit length, either skip the midstate (full compress per nonce for that digit length) or keep a two-level midstate (compress blocks wholly below the prefix once, per nonce recompress floor(prefixLength/64)..firstDynamicBlock). Guard the >=112 scratch-cap skip explicitly. Extend task288_sha_verify.mjs to assert node:crypto parity for challenge lengths 30-80 across digit lengths 1-8.",
        "code_changes": [
            {"file_name": "src/nuvio/mapple.cjs", "fixed_code": "Inside the nonce loop: `if (prefixLength < firstDynamicBlock * 64) { /* per-nonce full compress from H0 for this digit length */ } else { /* existing midstate path */ }` — plus the parity unit pinning lengths 30-80."},
        ],
    },
    "severity": sev("low", "low", "Latent: requires the upstream to rotate its challenge format into the 55-63 window; today's 36-byte UUIDs are correct.", "low", "Availability/correctness: an affected challenge length yields honest zeros for that server (fail-wrong rejects, fail-closed 4s burns) — no unvalidated-card path."),
    "confidence": conf("high", "Verifier independently reproduced the divergence with pure compute (sweeps, ghost dissection, crafted constant-digest proof, boundary probes) and identified why the shipped unit missed the window."),
})

json.dump(records, open('/tmp/run5_records_part2.json', 'w'), indent=1)
print('part2:', len(records), 'records')
