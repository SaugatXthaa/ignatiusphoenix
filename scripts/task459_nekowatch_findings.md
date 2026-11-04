# Nekowatch re-attempt — measured findings (2026-11-05, v1.9.248 era)

## Why it was removed (answer to owner)
Task 455 added nekowatch.xyz as the 80th source (v1.9.245). It worked in every
SANDBOX gate because the sandbox egress is effectively stable toward nekowatch.
The final PRODUCTION spot-check (ab42f74, on live Render v1.9.245) then proved
the site's signed /proxy/hls relay binds the RESOLVER's egress IP; Render
assigns outbound IPs per connection, so every /proxy replay 403'd upstream
(×16+, 100% reproducible). Per the owner's own "Only add if it works" gate,
Task 456 (v1.9.246) surgically removed it. 79 sources since. The dormant
production gate script was kept for exactly this re-attempt.

## Today's measurements (fresh, this session)
1. Site alive: search 200, /api/anime/watch/konbanwa/21/sub/konbanwa-1 → 200
   ok=true (1 HLS stream), master 200 m3u8 same-process (379-414ms).
2. Full fresh chain green in-process: master 200 → variant 200 (AES-128 KEY
   present — segments are encrypted ciphertext, so 0x47 sync does NOT apply;
   segment Range 0-4095 → 206, 4096 real bytes).
3. CROSS-PROCESS replay (fresh node process = fresh TCP): 10/10 rounds → 200.
   Initially looked like "binding dropped".
4. TAMPER test: flipped 4 sig chars → 403 {"error":"invalid_hls_signature"}
   (same error class as recorded in Task 456). Good-sig control → 200.
5. CROSS-NETWORK replay (WebFetch = Z.ai egress, different network entirely):
   SAME signed URL that is 200 from this sandbox → 403
   {"error":"invalid_hls_signature"}.
   ⇒ VERDICT: the egress-IP binding is STILL ENFORCED. The 10/10 green was the
   sandbox NAT being sticky toward nekowatch.xyz (per-destination/windowed),
   which is precisely the sandbox blind spot that fooled the Task-455 gates.
6. sig exp window measured: ~20245s ≈ 5.6h from mint.
7. flixcloud JWT inside the relay url decodes client_ip=<resolver egress IP>
   (IPv6 here) — matches the recorded "JWT carries client_ip" claim.
8. Production /proxy forwards only a FIXED header set (UA/Accept + nua/cookie/
   referer/origin/Range specials) — cannot relay the nekowatch resolve API
   (needs X-Requested-With + X-Neko-Provider-Purpose), so no Render-side mint
   without deploying the source.

## Render egress research (subagent, live-verified Nov 2026)
- Render DOES offer "Dedicated IPs": Pro workspace plan+ ($25/member/mo) and
  $100/month PER IP SET; each set = 3 IPv4 in one region.
  CAVEAT (docs): "A service's outbound requests might use any IP in its
  assigned set" → 3 IPs, not 1 → alone it does NOT guarantee mint==replay IP.
  Sources: render.com/docs/dedicated-ips, render.com/pricing.
- Default egress: shared per-region ranges, "might use any IP within its
  associated ranges"; Render "periodically rotates in-use IP addresses" and
  resets affected TCP connections (docs/outbound-ip-addresses,
  docs/outbound-connection-resets).
- True single-IP alternatives: QuotaGuard Static $19-89/mo (pair of IPs,
  official Render guide), Fixie from $5/mo, IPRoyal dedicated ~$1.39-1.80/mo
  (single IP). All integrate via HTTPS_PROXY + undici ProxyAgent.

## The fix that needs NO owner spend (and composes with any of the above)
Same TCP connection ⇒ same NAT egress IP for the flow's lifetime (a NAT
mapping cannot change under an established flow). Therefore:
1. Module-scope SINGLETON undici Agent for nekowatch.xyz (connections:1,
   keep-alive tuned) used by BOTH the adapter (mint/resolve/validation) AND
   the /proxy replay of nekowatch.xyz targets → mint and every rung replay
   share one connection ⇒ same IP ⇒ signature valid. Zero extra latency while
   the connection lives (the common case).
2. Bounded self-heal for connection death (idle timeout / Render rotation):
   on 403 invalid_hls_signature from a nekowatch target → ONE fresh resolve
   (cache-bypass) on the current connection → re-locate the requested rung
   structurally (variant index / segment index) → serve.
3. Verify: local churn test (mint → force new connection → 403 → self-heal →
   200/206) + full local e2e + RESTORE the source (80) + deploy + run the
   dormant production gate on Render. Green ⇒ ship. Red ⇒ revert to the exact
   Task-456 removal state (proven commit) and report the single-IP egress
   options for the owner to choose.

## Owner's standing orders honored
- No source removed without confirmation (this task ADDS back, never removes).
- "Only add if it works" — production gate decides; revert path is the
  already-proven Task-456 removal commit.
- Fixed-IP egress researched first per owner instruction; conclusion: Render
  Dedicated IPs alone are insufficient (3-IP set) but the connection-pinning
  makes ANY egress topology work, including the default shared NAT.

## PRODUCTION VERDICT (2026-11-05, post-deploy)
task455_prod_proxy_check.mjs (re-aimed + [3d] self-heal rung + AES-128-aware [4b]):
ALL RUNGS GREEN in 86.4s on https://ignatiusphoenix-7u20.onrender.com —
master 200 (1.1s), children rewritten, multi-audio, tampered-sig self-heal 200 (1.0s),
variant 200 + 246 segs, segment 206→AES-128-CBC decrypt→TS 0x47@0+@188 TRUE,
user-path 3 cards 3/3 wrapped, subtitle 200 WEBVTT. Health 80 sources.
The egress-IP binding is DEFEATED for real Render traffic.
