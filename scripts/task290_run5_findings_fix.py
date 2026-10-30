#!/usr/bin/env python3
# Task 290 — fix schema shapes: execution arrays + trace kind chain order.
import json

P = '/home/z/my-project/security-audit-runs/phoenix-analysis/run-5/findings.json'
recs = json.load(open(P))

for r in recs:
    ex = r.get('execution')
    if ex:
        for k in ('payloads', 'instructions'):
            if isinstance(ex.get(k), str):
                ex[k] = [ex[k]]
    t = r.get('trace') or []
    if t:
        # structural chain: first=entrypoint, last=sink, middle=propagation
        t[0]['kind'] = 'entrypoint'
        for item in t[1:-1]:
            item['kind'] = 'propagation'
        t[-1]['kind'] = 'sink'

# per-record content fixes for multi-surface/multi-branch traces
for r in recs:
    fp = r['fingerprint']
    if fp == 'buffered-relay-html-content-type-unneutralized':
        t = r['trace']
        # merge the three branch sinks: keep branch-specific steps as propagation, one representative sink
        t[0]['description'] = 'Attacker crafts /proxy?forceHls=1&url=<attacker host>/x.html (hls=1 implies forceHls, never the reverse); egress policy accepts any public host (1751-1755)'
        t[2]['description'] = 'Branch (a) forceHls non-HLS relay: decoy guard (2136) keys on hls/Atlantic hosts only so it is skipped; forceHls HEAD probe (1941-1955) clears only on video/* or octet-stream → text/html keeps it; early return at 2287 relays upstream CT before the 2589 neutralizer'
        t[3]['description'] = 'Branch (b) small /stream/-path relay (2256-2266): urlIsStream kept on text/html HEAD, upstream explicit Content-Length in (0,1MB) → early return relays upstream CT (sink lines 2261-2265)'
        t[4]['description'] = 'Branch (c) /range-proxy no-Range path (3077-3092): header block adopts upstream Content-Type with no html-ish branch (neutralized siblings at 2954/3018/3065); contentDisposition stays null → 3092 no-op; 200/206 piped verbatim (sink lines 3086-3089)'
        t[-1]['description'] = 'Representative sink (branch a, L2281-2288): res.setHeader(Content-Type, upstream text/html); res.send(rawBody) — branches (b) and (c) forward identically: attacker HTML+JS served as text/html from the addon origin with no CSP'
    if fp == 'egresswatch-egress-ip-health-debug-disclosure':
        t = r['trace']
        # one chain: /health + /debug/egresswatch merged; /debug surface described in propagation
        t[2]['kind'] = 'propagation'
        t[2]['description'] = 'Sink of surface 1: /health res.json({..., egressWatch: getEgressWatchSummary()}) returns the raw IP to any anonymous caller. Surface 2: GET /debug/egresswatch (index.js 6082, behind the /debug rate tier only) serves getEgressWatchInfo()'
        t[3]['description'] = 'getEgressWatchInfo projects ip:{current,since,changes[]} (up to 10 rotation events) and cycles[] per-cycle ips (247) incl. an acer logTail'
        t[-1]['description'] = 'Boundary effect on both surfaces: shared datacenter egress IP + rotation history + per-cycle probe IPs disclosed to anonymous callers on every warm instance (>90s uptime)'
        t[-1]['line'] = 247
    if fp == 'sourcemonitor-sticky-primary-static-content-gate-bypass':
        t = r['trace']
        t[2]['kind'] = 'propagation'
        t[-1]['description'] = 'Gate neutralized for BOTH classes: anime — pinned title makes prev.title === tested.label always → staticContent never set; movies — rotation primary raises the flag (a failed probe) so the sticky secondary runs and hits the auto-clear else-branch (281-285) in the SAME sweep; index.js 1546-1556 filter finds no flagged ids and wrong-content cards ship every round'
    if fp == 'mapple-pow-midstate-nonce-straddle-underhash':
        t = r['trace']
        t[-1]['description'] = 'Solver returns a nonce accepted by hasLeadingZeroBits over the WRONG (ghost) state: real sha256(challenge+nonce) fails verification → upstream rejects (playback-init(powi) failure, honest zero for that server); lengths 48-58 burn the 4s budget to NULL; length 56 can never succeed (constant digest)'

json.dump(recs, open(P, 'w'), indent=1)
print('fixed', len(recs), 'records')
