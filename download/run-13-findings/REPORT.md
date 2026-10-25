# run-13 REPORT — moviesdrive_v2 sibling (scoped standard run)

- **Run**: run-13 · profile `standard-scoped` · status **complete** · date 2026-10-25
- **Target**: PhoeniX addon (clone `/home/z/my-project/phoenix-analysis`) at source ref **0e70f2b (main, v1.9.137, Task 341-b prod-verified)**, worktree clean at start
- **Scope paths**: `src/nuvio/moviesdrive_v2.cjs`, `src/source/MoviesDriveV2.js`, plus the `buildStreamResults` ship-boundary in `src/source/nuvioHelpers.js` (boundary read-only). Everything else = `out_of_scope` ledger unit.
- **Execution policy**: `sandboxed-source-and-local-only` — static source review + harmless loopback fixtures with dummy data only; NO live probing of the deployed instance; NO external network (fixtures enforce offline DNS policies / stubbed transports; canaried where relevant).
- **Prior runs**: runs 1-12 ledgers were LOST to sandbox resets (#1-#5); surviving prior input = repo worklog/memory records (§331-336) + RUNBOOK history rows. The run-11 findings ⑤⑥ root causes (both fixed in Task 338) were carried as hunter exclusions and their pins were re-verified HOLDING by fixture (S5: 9/9) — not re-reported. This run is the execution of run-12's recorded out-of-scope item ("moviesdrive_v2 sibling = first item for a future scoped run"). **This is a partial-coverage run by design (scoped); no fleet-wide coverage claim is made or implied.**
- **Agent structure (documented deviation)**: the platform gateway killed full-hunter sessions (repeated `context deadline exceeded` on long agent runs), so each hunter pack was split into fast, independent SLICE agents that read source themselves and saw no other agent's conclusions: 6 wave-1 slices (hunter13a1/2/3, hunter13b1/2/3) + 1 wave-2 slice (hunter13b4, critic-ordered reassignment) + 2 critics (post-wave + distinct final-clean, `stop=true`) + 8 candidate verifiers + 8 record verifiers = **25 agent invocations**. Every check in the ledger records its own slice `agent_id` under the unit owner.

## Security posture summary

The moviesdrive_v2 sibling sits **below the repo's own Task-337/338 guardedProbe parity bar**. The Task-338 fix wave hardened exactly two adoption sites (fetchRedirectChain per-hop policy + anchored familyOriginFromLocation) and left the rest of the file's transport, probe, adoption, and ship surfaces un-wired: an unguarded got-scraping fallback rung reachable on every guarded-rung network failure, three unguarded liveness rungs, four unpolicy-checked upstream URL adoptions (two of which ship as playable cards), a second unfixed unanchored base-adoption site with worse persistence than the one Task 338 fixed, uncapped upstream bodies on every non-Fetcher rung, and a wrapper ship boundary that grants full trust to any scraper output. All 8 confirmed records were demonstrated with loopback-only fixtures (real sockets, real module code, offline DNS policies); severity discipline held at 7 medium + 1 low, with the low record honestly downgraded after the post-ship transport faces were settled (all server-side dials are egress-guarded; the realized class is client-dialed playback spoofing). No critical/high finding: the addon exposes no privileged principal, and the shared-process egress bar (Fetcher/proxy entry guards) contained the worst demonstrated shapes.

## Confirmed findings (8; all independently verified in Phase 5)

| # | Severity | Fingerprint | Boundary | One-line observed result |
|---|---|---|---|---|
| 1 | medium | `moviesdrive_v2.cjs:fetchText-got-scraping-fallback-unguarded-dials` | transport dial policy (assertPublicProbeHop) | Loopback: fallback rung dialed a private-literal URL and auto-followed its 302 to a second private target while the guarded rungs refused the same URL pre-socket (8/8) |
| 2 | medium | `moviesdrive_v2.cjs:fetchRedirectChain-hop-exhaustion-unchecked-location-adoption` | adopted-URL policy (assertPublicProbeUrl) | Loopback: a 6-hop 302 chain's final private Location returned verbatim by the exported walk; same chain with 1 hop of budget left → null (12/12 × 4 runs) |
| 3 | medium | `src/nuvio/moviesdrive_v2.cjs.probe-rungs-unguarded-followRedirect` | probe dial policy | Loopback: headOk/rangeOk/probeGpdl sockets landed on hostile fronts and auto-followed 302s onto private-literal targets; repo guard refuses every such hop (8/8 + 6/6) |
| 4 | medium | `moviesdrive_v2.probeGpdl-redirect-final-url-adopted-and-shipped-unvalidated` | adoption→ship policy | Loopback full `getStreams` drive: hostile gpdl front's 302 final URL (private literal) adopted from res.url and SHIPPED as the only playable card (6/6) |
| 5 | medium | `moviesdrive_v2.gamer-page-mirror-urls-shipped-without-policy` | adoption-time anchor/policy | Loopback: poisoned wp-json permalink dialed verbatim; var-url gamerUrl dialed; attacker workers.dev/R2 URLs shipped as the PRIMARY card through getStreams + wrapper (4/4 + 7/8) |
| 6 | medium | `src/nuvio/moviesdrive_v2.cjs:upstream-body-accumulation-uncapped` | 12MB body-cap parity bar | Loopback: got rung buffered a full 13MB upstream body (token at END found = full buffering); Fetcher cap refusal routes into the uncapped rung (2/2 × 2 runs) |
| 7 | medium | `src/nuvio/moviesdrive_v2.cjs.__hubcloudBase-unanchored-adoption` | module-global base adoption (run-11 ⑥ class, second site) | Loopback: `hubcloud.cfd` latched process-globally pre-fetch; later requests' token+title queries dialed the attacker origin; no TTL (5/5 + T6) |
| 8 | low | `mdv2-ship-urls-without-wrapper-egress-recheck` | scraper→wrapper ship boundary | Loopback: private-URL stream crossed the boundary with `nuvioProvider=true` and shipped DIRECT to the player; every server-side dial face verified egress-guarded (4/4 + T4) |

## NEEDS VALIDATION

None. NEEDS-VALIDATION.md is empty (0 records).

## Out-of-scope leads (source-confirmed during the run, recorded for future runs — NOT run-13 findings)

1. **`src/utils/Fetcher.js:got-fallback-body-uncapped`** — the shared transport's got-scraping 403/CF fallback resolves `resp.body` with no byte cap (Fetcher.js:350-355); the 12MB counting-destroyer covers only the direct path (419-431). Real class, fleet-wide surface — belongs to the next full transport run.
2. **`src/utils/streamGate.cjs:probeVeevCdn-unguarded-followRedirect-rung`** — got `followRedirect:true` probe rung with no entry/per-hop policy (streamGate.cjs:234-259), not reachable from moviesdrive_v2's dials; owning surface = streamGate probe circuit.
3. **`src/source/nuvioHelpers.js:s-headers-verbatim-adoption-non-mdv2`** — provider `s.headers` adopted verbatim into /proxy parameters for NON-moviesdrive Nuvio sources (nuvioHelpers.js:290-300); the moviesdrive sibling never exercises this face (constant headers, dropped by the wrapper).

## Hardening notes (non-finding)

- `getMainUrl`'s own got dial (cjs:95-101) is safe only by constant provenance (`followRedirect:false`, hardcoded candidates) — running it through the shared assert would make "every dial checked" hold by construction.
- `probeGpdl`'s GET rung buffers res.rawBody; when fixing the rungs, route through a bounded reader (adjacent to finding 6).
- `cjs:1412-1418` accepts fetchRedirectChain results by SUBSTRING (`includes('workers.dev')` / `includes('googleusercontent.com')`) — replace with host-anchored URL checks (query-substring ride-along ships mislabeled cards).
- `CHAIN_CAP_MS` (cjs:1587) settles the pool result but does not abort the underlying chain (no AbortController) — bounded today, sockets linger up to per-hop timeouts.
- `_pdAliveCache` clears wholesale above 256 (cjs:884) — FIFO delete (the mdv2CacheSet shape) avoids mass re-probe bursts.
- `TMDB_API_KEY` hardcoded at cjs:124 vs the site-secrets.cjs registry (TMDB_PRIMARY) used by the wrapper — migrate for rotation parity (no boundary result; the key only ever reaches api.themoviedb.org).
- Wrapper's strict `s.url === r.url.href` enrichment match (MoviesDriveV2.js:233) silently drops meta on any normalization difference — display-only fragility.
- Stale-input note: the wave-1 packs referenced `mirrorMode/_mirrorPage/serverStat` (anisnatch identifiers) — hunter13b2 verified they do not exist in moviesdrive_v2.cjs; corrected on the record.

## Positive source patterns (verified holding)

- Task-338 pins on `fetchRedirectChain` (per-hop assertPublicProbeHop cjs:232, terminal EGRESS_PRIVATE/EGRESS_PAYLOAD_TOO_LARGE → null cjs:260, link-param + google/lh3 adoption value checks cjs:319/325/327) and `familyOriginFromLocation` (END-anchored, https-only, no-port) — fixture S5 re-verified 9/9.
- The pixeldrain liveness path rides `streamGate` → `guardedProbeFetch` (entry+DNS+per-hop+final-hop, fail-closed) — the exact bar the three flagged rungs skip.
- `decodeGamerxytBridge` pins the link param to two Google-owned hosts, fail-closed.
- Regex anchors on pixelUrl/gpdlUrl/pixeldrainIds/getDownloadLinks/resolveTvEpisode adoptions are sound (single-label TLDs cannot ride suffixes; charsets exclude injection).
- Cache discipline holds: mdv2CacheSet sweep+cap+TTL (64), _tmdbInfoCache (64), _pdAliveCache (256, definitive-only), injective keys; mapPool bounded (3 × 26s chain cap); pool never rejects.
- Every server-side post-ship dial face (proxy/range-proxy/extract entries, Fetcher, metaProbe, streamGate/seekGate) enforces the egress policy — the reason finding 8 grades low.

## Coverage summary (ledger)

6 units: **5 candidate** (all carried 8 confirmed fingerprints to Phase 3/5 and close as candidate-bearing covered work for the fix queue) + **1 out_of_scope** (scoped-run boundary). Wave history: wave 1 = 6 slices; post-wave critic accepted 1 reassignment (U2 permalink face — wave 2, hunter13b4, consolidated into fingerprint 5); final-clean critic `stop=true` (no missing units, no reassigns). Attempts archive: 1 (U2 wave-1 terminal state, preserved with owner + evidence). Validators: `validate-findings.cjs` PASS (8 records), `validate-coverage-ledger.cjs` PASS (6 units) — both re-run after Phase 5.

## Fix-queue priority order (for the maintainer's fix wave — the audit does not modify source)

1. **One guardedProbe wiring pattern closes 1+2+3 (dial faces)**: map `EGRESS_PAYLOAD_TOO_LARGE` terminal in `fetchViaFetcher` (cjs:160) alongside EGRESS_PRIVATE; entry `assertPublicProbeEntry` + manual `followRedirect:false` walk with per-hop `assertPublicProbeHop` on the fetchText fallback rung; same walk shape on headOk/probeGpdl; `guardedProbeFetch` for rangeOk; adoption-gate workerUrl/r2Url/gpdlUrl with `assertPublicProbeUrl`. (Mirrors run-11/run-12's one-pattern-wins shape.)
2. **Adoption-time policy closes 4+5 (ship faces)**: `assertPublicProbeUrl` at the resolveGpdlTarget return (fail-closed → PixelDrain fallback); family-anchor the wp-json permalink + var-url gamerUrl adoptions; policy-check workerUrl/r2Url before the ship ladder.
3. **End-anchored + TTL'd `__hubcloudBase` adoption (7)** — the familyOriginFromLocation parity shape.
4. **boundedGotBuffer wiring on the three non-Fetcher rung families (6)** at FETCHER_BODY_CAP parity.
5. **Wrapper boundary re-check (8)**: `assertPublicProbeUrl` in buildStreamResults before granting `nuvioProvider` trust (protects all Nuvio-family wrappers).
6. Hardening riders from the list above (substring class-gate, bounded gpdl GET, FIFO eviction, TMDB key registry migration).
