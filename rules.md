# rules.md — Non-Negotiable Rules (PhoeniX / ignatiusphoenix)

> Read together with `memory.md`. These rules exist because breaking them caused
> real incidents (task numbers reference `/home/z/my-project/worklog.md`).

## A. Product guarantees (never regress any of these)

1. **No torrent, ever.** P2P/WebTorrent embeds are excluded at extraction (e.g. AniMoTVSlash "Animo" p2pplay).
2. **Every card must be directly playable**: direct HLS/mp4, or wrapped in `/proxy` / `/range-proxy`. Zero html-url cards.
3. **4K priority**: sources supporting up-to-4K sort/rank first (height/bytes ordering + wave-0 4K group). Never downgrade ordering.
4. **Subtitles on every card** (Atlantic pipeline, normalized WebVTT). 100% coverage on warm merged responses is the acceptance bar.
5. **Anime parity**: all anime sources (21 registered incl. ours-only `animotvslash`) must deliver where their upstream is alive; sub+dub both shipped when the site offers them.
6. **Fail honestly**: an upstream dead end must produce a fast, documented zero — never a fake/hardcoded card, never a silent swallow, never a stuck-loading class on our side.

## B. Change discipline

7. **Evidence before code.** No fix without a measured root cause (real logs via `/debug/source` sequential probes, `/debug/stream` timings, ffmpeg probes, or A/B vs orig deployment). "Without guessing" is a hard user requirement.
8. **Minimal diffs.** Touch only the lines the root cause demands. If a fix needs a rewrite of a working source, stop and re-verify the diagnosis. ("Don't mess up / don't break anything unnecessarily.")
9. **Never edit working sources to "improve" them without a failing measurement first.** Task 66 proved byte-identical sources were victims of infra, not code.
10. **Baseline guard before and after** any infra change: `node scripts/task51_verify_all.cjs` must stay 6/6. Use git-stash A/B to attribute failures.
11. **Stale comments are bugs**: when behavior changes, update the comment AT the site (Task 66: the leftover "heavy aggregators go last" note could have resurrected the tail-starvation bug). Never let comments contradict code.
12. **One concept per verdict**: streamGate verdict classes (§4 of memory.md) are measured precedents. New host classes get their own evidence + note string (e.g. `nexabloom-ipclass-gate`); do not loosen 'dead' for a host without proving the device-side story.
13. **The host circuit breaker is file-level-exempt for pixeldrain and MUST STAY that way** (FILE_LEVEL_HOST_RE). Re-tightening it resurrects the Task 66 systemic zero-stream regression.
14. **Scheduling constants are orig-calibrated**: concurrency 15, budget 40s, wave ordering with light-first + cinewave/watchseries/necro at front positions 7–9. Changes require a production-measured reason, not a theory. **The "heavy aggregator" stays — it was measured fast (46 cards @1.5s) and removing it would lose the biggest deliverer.**
15. **Pre-warm must NOT return** (user-ordered removal; it degraded instances — 17-stream incident).
16. **DahmerMovies / DahmerMovies4k stay deleted** (user-ordered).
17. **Cache semantics**: empty results cache 15s max (anti-poisoning), non-empty `min(ttl, 15min)`; sources with signed/expiring URLs may declare shorter `this.ttl` (Task 65 movielinkbd lesson). Never cache errors.
18. **Diagnostic-layer honesty**: `/debug/source` console capture is global — concurrent probes cross-contaminate logs. Sequential probes + unique x-request-ids only. Judge sources on WARM merged rounds (cold r1 under-counts; 15s empty caches + late wave-1 starts).

## C. Upstream reality classes (expected, documented — do not "fix" blindly)

19. Datacenter-IP gates (magiclinks/kmmovies, persianstremio, desiflix workers.dev empty, stellarrip 18-server gate, lh3 403-image, nexabloom 403): addon-side code stays correct + fails fast/honest; device IPs stream. Route such finals DIRECT (NO_REFERER_HOSTS) or 'unknown' them in the gate — never /proxy them from Render.
20. Transport ladders for tarpit hosts: plain fetch before got-scraping where measured (framextv, zoko); workers.dev before tarpitting desitvhub manifest.
21. Site re-uploads/renames happen (animotvslash `-episode-N-2` duplicate slugs; hubcloud TLD moves): re-RE the live site before touching the parser, and keep the old path as a fallback rung, never a replacement.

## D. Verification & delivery protocol

22. Every fix: local E2E (scratch port, gate-survival + subs + html checks) → baseline guard → commit with task-ID message → push → Render deploy verified (uptime reset + behavior marker) → production merged `/stream` checks on ≥2 titles (cards, per-source groups, 100% subs, 0 html, 4K present, playprobe one card) → only then report.
23. Client truth matters: the acceptance bar is Stremio/Nuvio on the user's device, not just API JSON.
24. Append every task to `/home/z/my-project/worklog.md` (format fixed, append-only). Scripts persist under `scripts/` (taskNN_*.mjs) — they are the reproducible evidence chain; never delete past task scripts.
25. Chat replies stay short; no report/file dumps unless the user asks.

## E. STANDING RULE — every NEW source the user sends (Task 68, user-ordered)

When the user sends a new source URL to add, apply the user's standing prompt to it, every time:

26. **Reverse engineer the site properly and carefully before any code** — live-probe search, catalog pages, episode/movie pages, every player iframe and every server; decode packed JS (FirePlayer packers, base64 payload maps, aes/packed evals) rather than guessing; record every measured fact (endpoints, headers, referer gates, dead services) as comments at the code site.
27. **Direct playable streams** — every card must be directly playable (`/proxy`, `/range-proxy`, or direct + `behaviorHints.proxyHeaders` for client-IP delivery when the CDN 403s datacenter egress / requires Referer). Zero html-url cards.
28. **Correct enriched metadata** — real quality parsed from the source (never a hardcoded guess), audio-track languages surfaced through `audioTracks` → meta flags, honest sizes/labels.
29. **Sub + dub, multi-language, all servers** — ship every language track the site offers (sub and dub) and every working server. For multi-audio HLS masters, surface the language list on the card; never drop a working server.
30. **Up to 4K when the source has it** — report the real max (1080p sources ship 1080p — never fake 4K; 4K sources sort first per rule 3).
31. **Subtitles from the source when it has them** — pass through when present; when absent, universal Atlantic subs attach at StreamResolver level. Never ship a guessed/dead subtitle URL (the old `/cdn/down/<hash>/Subtitle/subtitle_eng.srt` guess 404s — removed).
32. **Only add if it works — and do everything to make it work** — exhaust the paths (direct, relay ladders, alternate TLDs/mirrors, player-domain shortcuts) with MEASUREMENTS before declaring an upstream class. If the upstream gates datacenter egress, document it as an honest-zero class (§C) and keep the source registered + correct so it self-heals if the upstream unblocks; device IPs may still stream.
33. **Never break anything while adding** — the new source is additive: no edits to other sources, no infra changes unless a measured failure demands it, baseline guard 6/6 before and after.

## F. STANDING RULE — enriched metadata & server identity (Task 215, user-ordered)

34. **Every card renders a meaningful `{stream.server}` / `{stream.indexer}`** — the identity chain is
    `meta.serverName → meta.extractorLabel → meta.provider → meta.subSource → URL-host-derived label`
    (formatter.cjs, Task 215 hardening). Every link is JUNK-GUARDED: tokens that are not server
    identities (`hls`, `direct`, `download`, verb labels, bare hex ids, raw URLs, >120 chars) are
    SKIPPED and the chain falls through — junk must never render verbatim again.
35. **Per-source names come from the source's own parsed data — never a formatter hardcode.** Sources
    stamp what they know (`serverName` from parsed server tags — CineJoy Lisbon/Nebula/…, Megaplay
    SUB/DUB, RiveStream Apex/Citadel, CineWave per-host Pixeldrain/R2/FSL/FSLv2; `subSource` from
    per-file host labels — FourKHDHubOne HubCloud/Pixeldrain). The formatter only skips junk and
    derives from the stream URL host when nothing was stamped (known CDN families render their real
    name; unknown hosts render their first meaningful label; IP literals/hex hosts stay honestly null).
36. **Enriched metadata is stamped when the source has it and never invented**: height, bytes,
    sourceType, subtitles, audioTracks, countryCodes, bitDepth, releaseName, specialTags. The
    all-sources inventory (`scripts/task215_source_meta_inventory.cjs` →
    `/home/z/my-project/download/task215_source_meta_inventory.json`) is the ground truth of who
    stamps what — re-run it after adding a source and keep the chain verdicts honest.
37. **Account storage is "Server", never "the database"** (user-ordered UI copy, refined Task 216): the
    Account tab renders `Storage: Server`, and the session status is COLOR-CODED — green
    (`var(--success)`) when signed in, red (`var(--danger)`) when not. Every account/overview copy
    line says "server" ("Stored on server", "save it to the server", "the saved configuration lives on
    the server") — the word "database" never reaches the UI.
38. **SECRET_KEY discipline**: one `openssl rand -hex 32` value shared by local `.env` AND the Render
    environment — set ONCE per deployment, never per user, never rotated after accounts exist
    (AES-256-GCM configs + PHX1 credentials become undecryptable). Account passwords are stored ONLY
    as bcrypt(10) hashes; the encryptedPassword credential is AES-256-GCM under SECRET_KEY.
39. **Dialog button order: proceed FIRST, cancel LAST** (user-ordered, Task 216): every modal that
    asks (Create Password, Load Saved Configuration, Save/Rename format, Save/Rename version, both
    Delete confirms) renders its primary action (Save/Load/Confirm/Delete) as the FIRST button and
    Cancel/Close LAST — on mobile the stack shows the primary on top. Never regress the order.
40. **The `{meta.*}` namespace exists** (Task 216): `{meta.serverName}` ≡ `{stream.server}` (the derived
    chain), `{meta.sourceName}`/`{meta.sourceLabel}` ≡ `{stream.source}`, plus `{meta.extractorLabel}`,
    `{meta.provider}`, `{meta.subsource}` (case-insensitive). Unknown `{meta.*}` spellings FAIL OPEN
    (`meta.` is in UNRENDERED_TOKEN) — a broken template can never ship literal tokens to Stremio.
41. **No random strings and numbers on identity tokens** (user-ordered, Task 216): the URL-derived
    server fallback refuses digit-bearing labels and 3-part random worker names
    (sweet-pond-114b → null, not "Sweet-pond-114b"); wrapped extractor labels resolve their
    parenthesised SERVER tail ("HubCloud (FSL)" → "FSL"; verb tails fall back to the family prefix
    "HubCloud (Download)" → "HubCloud").
42. **/debug/source captures are request-scoped** (Task 216): console capture routes through
    AsyncLocalStorage — a probe's capture contains ONLY its own async chain's lines; concurrent
    /stream traffic or parallel probes can never leak in (the katdrama capture that shipped another
    request's "Obsession.2026" lines must stay impossible). Sources must log their failure reasons
    (katdrama gofile mint/contents failures now always log) — a zero-count capture must explain
    itself.
43. **gofile resilience for shared egress IPs** (Task 216): the katdrama gofile guest token is kept up
    to 24h and reused when a fresh mint hits error-rateLimit (60s mint backoff; resolved finals
    cache 20min per fileId). Never hammer /accounts per request.
44. **New-source checklist — every source ships before merge** (user-ordered consolidation, Task 224):
    (a) REAL server name per card — `_serverName`/`meta.serverName` = the upstream's own server or
    provider label ("Hubdrive", "Pika", "zuna"), NEVER invented, NEVER random strings/numbers; a
    single-server source may skip it only when its extractor stamps a real extractorLabel downstream.
    (b) Titles carry the raw release name so enrichMeta can parse height/codec/sourceType/audioCodec/
    HDR/bitDepth/bytes — a source whose titles are bare URLs starves every {stream.*} quality token.
    (c) countryCodes per audio leg (sub vs dub cards are DIFFERENT cards, [SUB]/[DUB] tagged, dub
    countryCodes gain 'en'); subtitle tracks wrapped through /subfix when the upstream 403s headerless.
    (d) ship-time validation on every card (EXTM3U check / range probe) — a dead card must never ship.
    (e) honest zeros with self-explaining logs (a zero-count /debug/source capture must say WHY).
    (f) egress-IP-bound tokens (streamwish family, dood pass_md5) ship through self-host /proxy — the
    PLAYER's IP must never need the minting IP.
    (g) register in the source registry (imports + instantiation + seeds + SOURCE_TAGS) — the config
    UI, /sources.json, presets and status page auto-sync; verify the registry count moves.
    (h) multi-title verification (movie + series + anime sample) locally AND on prod before done.
45. **Title→series mapping for anime aggregators — measure, never guess** (Task 224): WP-theme search
    pages mix REAL results (`<article class="bs">`) with a trending widget — scope extraction to the
    article blocks or trending shows pollute every query. Existing-but-renamed slugs 301 to their
    canonical; missing slugs 301 home AND soft-200 a generic shell (same byte length, sidebar votes)
    — reject on redirect-to-home AND on prefix-relation failure. Spinoff/special titles that merely
    CONTAIN the base name ("One Piece: Heroines", "Vigilante: …Illegals 2nd Season") must be
    rest-token-guarded: what follows the base prefix may only be season markers/edition words.
    Sequel rungs in order: search hits with a real season signal → derived slug ladder
    (-Nth-season/-season-N/arc names from the TMDB season name) → cumulative absolute-episode leg for
    flat franchises (Demon Slayer S3E1 = TV ep 26+7+1 = 34; guard prevSum>0 against rate-limited
    TMDB season data) → bare base only for absolute-numbered long-runners (requested episode >
    the TMDB season's own episode count — One Piece S21E1095). Local-numbered seasons must NEVER
    fall back to bare: the bare series' episode-N page is S1 content (wrong ship). TMDB aliases only
    join the chain when the primary-name search yields ZERO articles (alternative titles carry
    unrelated international garbage — One Piece lists "Ek Tukda"); and an article must be scored
    against EVERY chain name before exclusion (the English base being guarded must not kill a
    romaji-alias match). Gogo purges old episode pages (Frieren S1 keeps only eps 25-28) — an
    honest zero on a purged episode is the CORRECT verdict, not a bug.
46. **Slow anime-direct sources vs the client budget** (Task 224 measurement): gogo/cinelite/
    stellar/nikastream chains run 10-20s and are wave-scheduled LAST, so a cold /stream round's
    40s budget reliably early-ships without them; their results complete in background and land
    in the 5min per-source caches for the NEXT request. This is the designed contract — do not
    "fix" it by raising the budget (it starves the fast sources) or by caching the budget-cut
    partial as final. Verify source health with /debug/source (cache-bypassed), not with one
    cold /stream round.

## G. STANDING RULE — persistent stream-cache tier + first-response completeness (Task 225, user-ordered)

47. **First open after idle/restart/deploy must NOT be starved** (Task 225): the user's report
    "only 2-3 sources returned streams from 74" is the cold-instance class — the per-instance
    memory caches (Source.handle + extraction cache) die with every Render free-tier spin-down
    and deploy, so every first open re-ran the SLOW extraction stage and shipped only the
    instant-card sources. Fix architecture (standing):
    (a) cards, not raw scrapes, are what persist — `stream_cache` (Neon, PK (content_key,
    source_id), gzip BYTEA + ts/ttl_ms). The extraction cache is exactly what dies; persisting
    raw would re-run extraction every round (pointless).
    (b) hydrated sources are PRE-RESOLVED: they skip scrape AND extraction, are excluded from
    the concurrency race, and their cards ship in round 1. Measured: post-restart first open
    went 5-6 cards/3 sources → 114 cards/37 sources.
    (c) the Neon pool is WARMED AT BOOT (streamCacheStore.warm()) — a cold initialize() costs
    ~2-3s and blew the hydration race window (measured hydrateHits=1 with 0 pre-resolved).
    (d) fail-open everywhere: any DB error degrades to the pre-Task-225 behavior; the kill
    switch is STREAM_CACHE_DB=0; /debug/streamcache exposes counters.
    (e) empty/failed results are NEVER persisted; rows carry the min(source.ttl, 15min) TTL
    class exactly like the memory path; the resolver re-checks freshness (belt+braces).
48. **Concurrency is NOT the lever for cold rounds** (Task 225 A/B): raising the source cap
    15→24 on CPU-bound hosts (2 vCPU sandbox, 0.1-CPU Render) was a measured REGRESSION —
    ship landed at 48.1s with FEWER cards (1 vs 6) and the budget poll starved past the
    hard-ship line. The starved-first-round class is fixed by (a)-(e) + the learned wave-0,
    NOT by wider concurrency. Keep 15 unless a host proves otherwise.
49. **Learned wave-0 ordering** (Task 225): productiveSourceIds(type) (SourceStatus passive
    telemetry, 24h window) promotes sources that PROVED productive for the request type into
    the first wave. Static wave tables stay the backbone; the boost never joins the wave-0
    ship gate; callers without telemetry keep byte-identical legacy order (4th param default
    null). Never hand-maintain per-title wave lists when telemetry can learn them.
50. **Formatter server-tag contract** (Task 225b): the server identity chain can be perfect
    and the tag STILL invisible if the saved template lacks {stream.server} — audit the USER's
    stored template (debug/configsync?full=1) before blaming the chain. migrateFormatterServerTag
    (configSync write path) heals the legacy template signature idempotently on every app-side
    re-push; any NEW template work must include the tag by default.
51. **Persistence TTL ≠ memory TTL** (Task 225e): the stream_cache rows live up to 6h (min(
    declared source ttl, 6h)) while the memory path caps at 15min — the DB tier exists for the
    first-open-hours-later scenario and a 15min row expired before the next session (measured:
    deploy reset → stale rows → starved round again). Fast-token families keep their declared
    short ttl via min(); empties are never persisted so a temporarily-broken source keeps its
    last-good row until a fresh resolve overwrites.
52. **Overview copies must be render-derived, never effect-timed** (Task 226): any UI surface that mirrors install state (Install URL box, copy buttons) derives from the session itself at render (`overviewInstallUrl`); effect-timed state races the session and resurrected the anonymous giant segment on signed-in devices. The same applies to future copy surfaces: derive from `accountRef`, fall back to state only when anonymous.
53. **Version installs are parallel identities wired to ONE account** (Task 231, user-ordered supersession of the Task 230 alias doctrine): per-version manifests get id `community.phoenix.addon.<versionId>` (the version's STABLE id — renames change the advertised NAME, never the addon identity) + name `PhoeniX <label>` (so Stremio/Nuvio keep them side-by-side; Task 233 user order dropped the "·" and the `+label` version suffix) while configURL stays welded to the MAIN uuid's configure — a version's gear button must NEVER open an anonymous dashboard, it opens the MAIN account login (explicit user contract). The middleware seeds the version's snapshot into the store under its own sid ABSENT-ONLY (the dashboard's POSTs are never clobbered) and rewrites onto the proven s-form; resolution failure / unknown-renamed slug falls back to the account alias (never 404 — Task 230's resilience stays). The page emits version-id URLs (`/stremio/<uuid>-<versionId>/manifest.json`); label-slug links from the Task 226 era still resolve. `segmentConfigMiddleware` must PRESERVE a previous `req.accountUUID` stamp (`uuidSegment || req.accountUUID || null`) or the s-form rewrite strands the gear.
54. **Dirty checks compare through the restore's semantics** (Task 226): "Save this change"-class UI compares both sides through `canonicalSettingsForCompare` (restore-faithful: absent sources/qualities = off, max_timeout default 15, formatter pair default, none/quality unset, unknown keys dropped). Raw byte-compare of buildConfig() vs any older snapshot WILL fake a diff on every new source addition — the user reads it as "changed without touching anything".
55. **Library mutations are durable immediately; settings persist only via Save** (Task 233): Delete / Rename / Save-as-new on config versions MUST `PUT /api/config/library/:uuid` right away — payload carries ONLY local_versions + activated_version_id, and the server patches the STORED config (settings bytes preserved), so a library op can never publish draft settings (Task 196's "server touched only by Save" still owns SETTINGS). Success re-bases savedBaseline's library keys so the Sync card stays truthful; failure falls back to the next Save with an honest note. Per-version manifests advertise `PhoeniX <label>` + the PLAIN version string (Stremio/Nuvio render the version under the name — no "·", no `+label` build metadata; user order). The In-app badge window is 48h: stale hits must read as "removed", not linger for weeks. Gear auto-activation only works for installs whose STORED manifest carries `?version=` — pre-232 installs need one manifest re-fetch (update) or a remove+re-add; never "bridge" an identity the URL does not carry.
56. **Version configs have ONE truth — the library — and the store follows it** (Task 234): the account's local_versions copy and the version's own sync-store sid MUST carry the same bytes. Every durable account write (save / load / update / library-PUT) bridges each embedded version snapshot into its own sid (bridgeVersionsIntoStore), and every client-side version mutation that updates the store sid (Save-this-change class) MUST also persistLibraryToServer — a store-only update silently desyncs the gear auto-activation and the cold-boot seeds, which read the LIBRARY (the user's exact "anime-only version runs cinewave + gear lands on aio" report). Version cards surface the snapshot's ON-source count so divergence is visible in the UI. /debug/stream must apply the same source whitelist as /stream — a debug probe that runs the full registry lies about configured installs and pollutes the shared per-title card cache.
57. **The ACTIVATED version follows the saved draft** (Task 235): a version addon serves its durable LIBRARY snapshot, so every gesture that means "this draft is what I want" MUST refresh the activated version's snapshot — the ordinary Save Configuration (create/update payloads carry the healed local_versions; the Task-234 bridge converges the store sid) AND hide/close with unsaved edits (visibilitychange-hidden / pagehide publisher: version store POST + library PUT, keepalive, once-per-hide, re-arms on visible). The follow compare is the SAME restore-faithful one as "Save this change" (canonicalSettingsForCompare, sync_id excluded) — never a raw byte-compare. A library-write response's configVersion MUST rebase accountBaseRef or every later save 409s. With NO version activated nothing auto-publishes (Task 196's settings-save-contract owns the main config); explicit "Save this change" stays.

## H. STANDING RULES — per-version isolation & the config-identity contract (Tasks 236–245, user-ordered)

58. **The durable LIBRARY is the ENFORCED truth for version store sids** (Task 242): configSync entries carry a VERIFIED flag — set ONLY by writes that prove the account password server-side. Anonymous POSTs to a version sid can heal but NEVER stick (a fresh updatedAt must not beat the library). sync_id is FORCED to the sid on version writes (the WYSIWYG read can never reject what the addon serves). Load bridges ABSENT-ONLY (Task 238) — a READ path must never full-overwrite; user writes (save/update/library-PUT) stay full-overwrite.

59. **A version identity NEVER fails open to the all-on default** (Tasks 240/243/244): resolution failure (deleted version / unknown slug), store MISS after a restart, and the bare version-sid form ALL end in owner-map rehydration or `req.versionGhost` honest empties — never {streams: all-on}, never the main alias. Legacy NON-version sids keep the documented no-config default (compat). The `version_sids` Neon owner map is stamped by every bridge + versionInstallMiddleware and purged on version delete.

60. **Install/copy URLs are CLEAN manifest.json — no query stamps** (Task 244): Nuvio-class clients validate the addon URL (nuvioweb: "must end with manifest.json") or append "/manifest.json" to whatever they get; a `?r=` freshness stamp on an install URL silently kills the re-add. `withFreshness` survives ONLY on the Diagnose link. The server still accepts `?r=` anywhere (transport-cache buster on re-fetch).

61. **The in-flight dedup key MUST carry config identity** (Task 245 — the root cause of the whole saga): `type+id` alone made Stremio's simultaneous fan-out to ALL installed addons reuse the FIRST request's promise — the main config's cards were served to every version identity while Diagnose (pressed later, idle) showed the correct set. Key = `type + id + ctx.configIdentity` (`sync:<sid>` for store-backed installs, `cfg:<sha1>` for legacy embedded/query). Per-resolve telemetry (minTtlMs / partial / sourceTimings) comes from RETURNED values, never raced instance fields.

62. **The CONCURRENT FAN-OUT is the standard verification shape** (Task 245): fire every identity's stream request for the SAME video AT ONCE (the app's real behavior) — sequential probing never collides and is what hid the dedup bug for five tasks. Any per-version isolation claim is only proven after a COLD and a WARM concurrent fan-out with per-source timings leak-detection.

63. **An armed save targets THE VERSION ONLY; login makes the marker REAL** (Task 240): the restored activated_version_id REACTIVATES for real (the version's own store snapshot becomes the draft + the follow arms) — a save while armed must never call the main update route. Deactivate restores the session's main bytes and disarms. Unresolvable version links serve honest empties (no main-alias serve).

64. **Gear deep links carry `?version=<id>&label=<slug>` and activate the version's OWN bytes** (Tasks 238/240): the login reactivation + resolveAndActivateVersion mark THAT version "Activated ✓" in the Account section with the store-first WYSIWYG read; a failed store read self-heals (activation heal publishes the applied bytes). The manifest version bump (1.8.3→1.8.4, Task 239) was the intentional one-time mechanism that re-fetched old gear URLs — don't bump for cosmetics, bump only when old installs must refresh their stored manifest.

65. **Import accepts only a PhoeniX-shaped config** (Task 245): a bare JSON object passes the shape gate only when it looks like one (source_ keys / formatter / library array / sync_id); everything else gets the honest "Invalid configuration file format" — a manifest or arbitrary JSON must NEVER silently wipe the draft (no source_ keys = every source off).

66. **The per-install request trace is the FIRST diagnostic stop** (Task 244): `/api/install-hints` + the version card's connection line classify app-vs-browser and show the last served card count — check whether the APP actually hit the server before diagnosing "the app shows X". Stremio/Nuvio keep the INSTALL-TIME manifest; settings resolve per-request (live sync without reinstall — Task 246 doctrine), but manifest bytes (name/url) only refresh when the app re-fetches.

67. **Account-surface help is collapsed by DEFAULT, expanded on demand** (Task 247, the Task 230 pattern generalized): long explanatory copy on a tab (the Account Snapshots paragraphs, the formatter syntax wall) lives inside a one-line `<details>` expander — never as always-open walls of text on mobile. Text stays verbatim (string asserts keep passing); only placement collapses. Functional controls (cards, buttons, banners) never hide inside the expander.

68. **The SSRF guard must test EMBEDDED bytes, not string spellings** (Task 247): URL normalization rewrites IPv4-mapped literals to hex (`[::ffff:127.0.0.1]` → hostname `::ffff:7f00:1`), so string-prefix IPv4 patterns miss them. Expand IPv6 to its 8 hex groups and test the embedded IPv4 for the mapped `::ffff:0:0/96`, NAT64 `64:ff9b::/96`, and IPv4-compatible forms; malformed literals fail CLOSED. The same rule applies to ANY future fetch-shim (proxy, webhook, importer): normalize first, then classify.

69. **Hunt harnesses must generate VALID identities and seed under the REAL keys** (Task 247): uuids from `randomUUID()`-derived strings (Math.random hex slices can be short; prefixes must be hex-only), account entries under `sidForUuid`'s `u<uuid-no-dashes>` key. A harness bug MIMICS a server bug — before blaming the server, check the honest-fallback shapes (generic draft manifest id, ghost telemetry) that prove the route never resolved the probe's identity.
70. **Rate-limited upstreams get window-aware sweeps, not brute force** (Task 248): when an API exposes per-IP call windows (vidy.st's ~20-call 429 window measured live), the sweep declares its budget BEFORE coding: count every call (seed+source = 2 per unit), trim the primary list to fit the window, prefetch shared state (seeds) SEQUENTIALLY (parallel issuance invalidated siblings), give bonus tiers single attempts + late entry gates, ABORT the whole sweep on the first window-verdict (429), and cool down module-level (30-45s honest fast-zeros) so overlapping requests don't dig deeper. A source that hammers a throttled upstream poisons itself for minutes AND every other source sharing the egress.

71. **A multi-leg source isolates its legs — a leg failure must never kill its fallback** (Task 249): when a provider has a primary leg and a fallback leg (vidy's doc-accurate anikoto anime leg → TMDB-TV city sweep), the primary runs inside its OWN try/catch that logs and lets the fallback proceed; the wrapper's whole-call catch is the LAST resort, not the isolation boundary. The Task 249 rewrite dropped a module-level `const` (it lived in the replaced section header) — the ReferenceError propagated past the leg into the wrapper catch and honest-zeroed BOTH legs; the e2e caught it as "count=0 in 2.8s with no leg logs". Corollaries: (a) integrate against the SOURCE'S OWN DOC first (vidy routes doc: movies TMDB, series TMDB+s+e, anime AniList+episode, defaults 1) and mirror the site's own player chain, not an invented mapping; (b) ID-mapping for catalog-specific sources goes through the catalog's native registry (AniList GraphQL + its season-as-separate-entry model) with format filtering and scored title matching — never raw TMDB names; (c) probe suites classify an empty result against a cheap upstream health probe before calling it a regression (429 window = documented honest-zero class, anything else = code fault).

72. **"200-with-empty" is an EGRESS verdict until proven otherwise — and the site's own working route is the fix** (Task 250, user img_5122: the site plays from their browser while our API leg returns hollow empties): before declaring an upstream dead, (a) re-measure with BOTH curl AND got-scraping (different TLS/HTTP2 fingerprints), (b) check whether the platform ANSWERS at a sibling domain (anikoto.cz CF-challenges server fetches; anikototv.com — the SAME site — answers clean), and (c) if an in-site player works, RE the player page chain instead of the dead API: static catalog index (the site's own live-search fetch — it IS the search API) → per-page player token → a /get-style mint endpoint → the page's client-side decrypt (replicate its EXACT crypto: base64-of-key-string → AES-GCM, iv=payload head; obfuscated pages rotate their string array first — replay the rotation checksum before decoding, and substitute EVERY decoder alias, not just _0xNNN). Mock/error bodies are free intel ("Server N is not wired yet — MAL 44042" names the id space). Corollaries: (d) season-marker rows are scored on their STRIPPED BASE (the base is the show identity; scoring the full title under-rates short names — "Jujutsu Kaisen" vs "… Season 2" = 54.8 contains — and the S1 row wins, absolute-numbering into the wrong episode); (e) flat long-running rows (one row, 1000+ eps) need TMDB season-sum absolute numbering, per-season rows use the episode directly; (f) a legacy provider whose /getSources returns 0 while getSourcesNew delivers is DEAD — rewire the source, don't debug the corpse; (g) a generic audit matrix (Inception/BB/Frieren) misclassifies catalog-specific sources — classify a zero only after an isolated probe with the source's OWN strong title; (h) pinned prod-verify literals (manifest version, asset buster) go VERSION-AGNOSTIC (assert served == repo constant; assert the referenced bundle actually serves) or every bump breaks the suite.

73. **Never trust a stale local checkout — fresh-clone before work** (Task 275, user directive "Completely remove your local copy and clone my real latest update repo. Keep it in rule.md"): origin/main is the only source of truth. Every session starts by removing the local copy entirely and cloning the repo fresh (see /home/z/my-project/rule.md for the procedure). Origin had already shipped 100+ tasks beyond a stale checkout once (Task 274 reconciliation); working from a stale tree re-implements shipped work and risks collisions. Verify the clone's HEAD against `git ls-remote origin main` before the first edit.
74. **The keyless subtitle layer is a PRODUCT GUARANTEE — never re-gate it** (Task 285 r18): granite + natsuki + subtitlecat + anonymous OpenSubtitles ride EVERY search with ZERO API keys (KEYLESS_SEARCHERS), unlimited per selected language. Any change that makes subtitles require a key again re-creates the "users see no subtitles from any source" incident. Keyed providers layer ON TOP of the keyless set, never replace it.
75. **The configure-UI save flow must NEVER block a zero-key subtitles-ON save** (Task 285 r18): the Task-268-era "add at least one valid API key or disable subtitles" gate was the real root cause of keyless users shipping zero-subtitle installs. Zero keys = valid save (keyless layers serve). Rejected keys may WARN after save but must not block. Any future save-validation must preserve this.
76. **Anonymous OpenSubtitles is download-ad-walled — the canary circuit must stay** (Task 285 r18, measured): OS serves anonymous accounts a 102-byte VIP ad instead of real files on every download path while metadata looks normal. The search-time canary (download top candidate; ad payload → suppress the whole layer 30min) is what keeps dead tracks out of the picker. Removing the canary re-ships dead tracks; removing the suppression window hammers OS with doomed downloads. If OS lifts the wall, the layer self-revives — no code change needed.
77. **The login prompt exists ONLY on a uuid gear deep link** (Task 285 r18, user order): a plain addon-URL open lands on the fresh default configuration (r6 behavior) — the r14 LS.lastAccount session-resume auto-prompt is deliberately removed. Do not re-introduce boot-time login prompts; the sidebar login button covers manual restores. ("make same for this configuration login only, not for other settings or anything.")
78. **Keyless scraped sources carry their gates INSIDE the engine** (Task 285 r18): natsuki needs Origin/Referer https://atlantic.st on search AND download (403 UA-only — measured), imdbId-keyed queries only (tmdbId-keyed returns empty), the Task-62 imdbId-echo wrong-content guard, and the Task-57 maybeoneday.ch→hls.lol host rewrite; subtitlecat needs the dot-folding title-similarity gate ("Game.of.Thrones" vs "Game of Thrones"), episode-matched TV pools, MT ("translate…") page demotion, and per-detail-page try/catch (one dead page must not kill the query). All keyless payloads pass cue-level sanitize; osub additionally strips the OS ad-line classes ('OpenSubtitles.org', 'osdb.link', 'Advertise your').
79. **Owner free keys are ENV underlays, never UI-required** (Task 285 r18): SUBDL_API_KEY/WYZIE_API_KEY/SUBSOURCE_API_KEY/JIMAKU_API_KEY arm server-side fallbacks (search: merged UNDER install keys; materialize: last rung of resolveKeysForRef). Pasted keys always win; keys never appear in track URLs. The Subtitles tab copy says the built-in layers are always on and a free SubDL/Wyzie key adds coverage — it must never imply a key is required.
80. **The configure shell must never render a black void** (Task 285 r18): configure.html keeps the inline-styled boot splash inside #root (replaced by React on mount, 20s watchdog → honest reload message). Any future shell change keeps instant visible feedback — no empty-body dark page while the module bundle loads. Deploy-facing assets stay lean: logo.png is the 512px/42KB optimized copy; re-optimizing means re-checking the manifest logo render, not re-enlarging it.
81. **The Subtitles toggle is the API-key-providers switch — keyless is UNCONDITIONAL** (Task 285 r19, user doctrine): `subtitles_disabled` must never gate the keyless layers (granite/natsuki/subtitlecat/anonymous OpenSubtitles) or source-provided tracks — it zeroes ONLY the four keyed providers (subsource/subdl/wyzie/jimaku, pasted AND env-underlay). The /subtitles route must never short-circuit on the toggle; the engine's keysDisabled flag is the single gate. The UI greys ONLY the Providers section when the toggle is off — languages/dual/type/HI stay active because the keyless layers honor them on every install. Re-coupling the toggle to keyless re-creates the "zero subtitles for users" incident class.
82. **Deleted UI state leaves dangling setters — grep before removal** (Task 285 r19 P0): the r18 session-resume teardown removed the `resumeLogin` state but left `setResumeLogin(false)` in openLogin — a ReferenceError on EVERY login path (gear effect = full React unmount = permanent blank page; buttons = dialog never opens). When removing state, grep for every setter/caller. The watchdog now also covers the post-mount-crash class (empty #root after 20s → honest error panel), because a crash AFTER mount detaches the splash and used to be invisible.
83. **Sources that mint meta.nuvioProvider cards MUST be in NUVIO_ROUTED_SOURCE_IDS** (Task 285 r19, third instance of the Task-167 trap): NuvioExtractor.supports() keys off that set — a missing entry silently drops every card at the extractor stage while /debug/source shows "results" (the count is recorded BEFORE extraction). movieblast/moviesmod/rogmovies/vegamovies2 all shipped dead this way. Any new source using buildStreamResults with nuvio providers registers in sourceRegistry.cjs in the same commit — and /status resultCount masking means ONLY an end-to-end /stream probe proves delivery.
84. **Per-card isolation is mandatory in the ship loop** (Task 285 r19): one throw inside the card-build/enrich loops converts the whole 40s resolve into {streams:[]} (the r16 incident shape). Every loop over urlResults carries per-card try/catch with a logged skip; mergeCardSubs filters non-object entries before touching fields; raced promises (engine searches, materializations) ALWAYS carry .catch before Promise.race — an unobserved rejection kills Node ≥15 even with a global handler.
85. **Credentials: pepper over bcrypt for the v2 hash** (Task 285 r19): the 49B v2 format stays sha256-speed (the free-tier latency contract Task 202 set — bcrypt-10's 60-100ms per login on 0.1 CPU was rejected), but the digest is now sha256(salt || HMAC-SHA256(PEPPER, pwd)) with the pepper derived from SECRET_KEY — a DB-only leak is no longer crackable offline, and rotating SECRET_KEY already invalidated the AES blobs so the pepper adds no new failure mode. v1 rows verify + transparently upgrade. bcrypt in the account paths is ASYNC (hashSync in a request handler is an event-loop DoS at ~20 concurrent creations). Account API routes are rate-limited (xffClientKey tiers) — a leaked UUID must never allow unlimited password guesses.
86. **Every fetch sink carries the egress contract — no exceptions** (Task 285 r19): metaProbe was the last raw `fetch` with redirect:'follow' and zero policy. Any new fetch of extractor-derived URLs gets isPublicHttpUrl + assertPublicDns at entry + final-hop re-check. The DNS-rebinding TOCTOU on got-scraping relays is the documented accepted-risk (pinning requires replacing the TLS-fingerprint agents every source depends on). Relay routes (/proxy family) are deliberately NOT rate-limited — players fetch dozens of segments/sec and memory caps already bound them.
87. **Decompression is bounded everywhere; caches carry byte budgets** (Task 285 r19): every gunzip/unzip of third-party bytes uses maxOutputLength/filter ≤8MB; every text cache (VTT/SRT bodies are 100KB+) has BOTH a count cap AND a byte budget with byte-aware eviction (Buffer.byteLength, never .length — CJK undercounts ~3×); dual-subtitle materializations ride the same fileCache/inflight dedupe as singles (the merge is CPU-heavy — 6000×6000 pair enumeration). Whole-map clear() on overflow is banned (thundering-herd re-probes); evict oldest.
88. **Diff-scope freezes evolve with the rounds — update the freeze, never the behavior to fit it** (Task 285 r15→r19): the r-suites pin "exactly these files changed since d79653f"; a new round legitimately extends the set, so the expected list is UPDATED (with deleted files filtered out via fs.existsSync) and any FUTURE addition should be examined, not silenced. Same for call-site counts (xffClientKey sites are now a ≥3 floor). Suites are regression guards, not straitjackets: when the product change is intentional, the pin documents the new contract.
89. **The instance must never hibernate — the in-app self-ping is the structural guarantee** (Task 285 r21): after listen, the app fetches its own `${RENDER_EXTERNAL_URL}/manifest.json` 60s after boot, then every 10 min (Render idles at 15). External monitors (UptimeRobot) are NOT sufficient — /health proved the instance hibernated despite a healthy monitor, and every wake window serves 502s for 30-60s. The ping is deliberately NOT a prewarm (no upstream TLS, no source work — the Task-54 no-prewarm user contract stands); it targets /manifest.json so keepalive.rootHits stays honest external-monitor telemetry; SELF_PING=off reverts. Never "optimize it away".
90. **Client cold-start retries must cover a REAL wake** (Task 285 r21): fetchResilient = 8 attempts × 30s timeout × staged backoff (3/5/8/12/15/15/15s ≈ 80s coverage), retrying ONLY 502/503/504 + network/abort. The r4-era 3×~5s budget died 10× before a wake finished (the user's "retrying (2/3)" screenshot). New account-critical calls ride fetchResilient; validation failures (400/401/403/409) are NEVER retried. The configure page also pre-warms /api/status on open AND on every bfcache pageshow (a restored tab re-runs no effects — the wake must start before the user submits).
91. **React is vendored same-origin — respect the dual-React trap** (Task 285 r21): the dashboard imports /public/vendor/react.mjs + react-dom-client.mjs (+scheduler), NOT esm.sh (the cross-origin chain cost 3-10s of page-open on phones and was a third-party script origin in CSP). Module identity is the full URL: every import of react.mjs MUST carry the SAME ?v= buster — configure.js uses `./vendor/react.mjs?v=N` and react-dom.mjs must import `./react.mjs?v=N` (public/vendor/BUSTER.md) — mismatched URLs load TWO React instances ("Cannot read properties of null (reading 'useState')", dead #root). Google Fonts loads non-blocking (media="print" + onload swap) — a render-blocking stylesheet in <head> delays even the boot splash. Keep esm.sh OUT of script-src/connect-src.
47. **Transport bounds are systemic** (r22 audit): every server-side upstream read is byte-capped at Fetcher (12MB counting-destroyer) — never re-introduce an uncapped `chunks.push` path; every relay entry validates `isPublicHttpUrl`; redirect resolvers carry per-hop checks; z-segment inflate carries maxOutputLength.
48. **Store writes are bounded and owner-bound** (r22 audit): bootstrap seeding obeys MAX_CONFIG_BYTES + MAX_ENTRIES exactly like setConfig (lastWriteAt evicts alongside); verified store entries carry the verifying uuid and the Task-242 heal trusts only owner-matching verified writes — a verified write for someone else's version sid is a 403, never a freshness race.
49. **Anonymous compute surfaces carry tiers** (r22 audit): config-sid POST/GET, /subtitles, /subtitle-file, /api/formatter-preview, /api/status/refresh are tiered like /stream; template parsing is window-bounded (2048 probe / 4096 input) — no Θ(n²) failure paths on the shared event loop; the zip aggregate budget (16MB) rides the per-entry 8MB cap.
50. **Secrets never echo** (r22 audit): GET /api/config/:sid redacts the four provider API-key values (count-only doctrine); the dashboard re-hydrates keys exclusively through the password-verified account load. Relay paths never forward upstream text/html CT (octet-stream + attachment instead).
51. **The reset/verify wire carries exactly ONE failure shape** (r23 audit NV `email-sole-reset-factor`, owner decision executed): unknown uuid, no-email-on-file and wrong email all answer the byte-identical 403 with the user's dictated text ("Email address not verified with your added security email address.") — the old 404/409 split differentially enumerated uuid existence AND email-set state. The store layer still reports the internal reason ('no-email' vs 'mismatch') to the LOG only; the existence pre-check is gone (one less Turso roundtrip); the owner key path (403 wrong key / 404 unknown uuid after a key-verified check) is unaffected — it is auth-gated and has no oracle. Never re-split the classes; the honest no-email note lives client-side as STATIC text only.
52. **Durable uploads carry DAILY byte budgets** (r23 audit NV `storage-accumulation`, owner decision executed): retention bounds AGE (UPLOAD_RETENTION_DAYS=14), never volume — the audit's worst case (30 × 20MB every 10 min per client ≈ 864GB/day) would fill the Turso Free plan's 5GB total storage in minutes. /api/upload enforces UPLOAD_DURABLE_PER_CLIENT_DAY_BYTES (default 32MB, in-memory per xffClientKey) and UPLOAD_DURABLE_GLOBAL_DAY_BYTES (default 128MB, the DB's own SUM(bytes) via the indexed uploadsDayBytes read — the data IS the counter, restart-proof). Over budget → durable:false + durableNote, never a 5xx (disk-only serving keeps the paste-link workflow alive). Steady-state worst case = 14 × 128MB ≈ 1.8GB ≈ 36% of the plan. 0 disables a budget.
53. **local_versions are server-shaped at EVERY write path; a missing embed config means inherited-empty** (r23 audit NV `version-entry-configless-skip`, owner decision executed): /save, /update, /api/user and the library PUT all run normalizeLocalVersionsForEmbed (cap 20, id/label/createdAt slices, config:{} fallback, nested library keys stripped) — a config-less version row can no longer be CREATED. The version-install heal + the bridge treat a missing embed config as {} (storeUsable=false → re-align to {} + inherited subtitle settings on the hit; an already-aligned entry is a no-op), so a legacy row or an anonymous POST /api/config/:sid can never stick. The sid↔owner stamp runs for config-less versions too. Deleting the heal arm or re-introducing a `continue` on missing config resurrects the permanent-poison class.
52b. **Large durable uploads persist CHUNKED — the row limit is measured, not assumed** (r23 follow-up): the prod bounded test batch measured 16MB BLOB rows persisting and 20MB rows REJECTING on the deployed Turso/driver — so saveUpload splits at UPLOAD_BLOB_CHUNK_BYTES (default 8MB) into upload_chunks rows and writes the uploads metadata row (parts=N) LAST. Never persist a >threshold BLOB in one row; never serve a partial chunk set (getUpload fails honestly); never double-count chunk bytes in the daily budget (uploads.bytes stays the logical size). UPLOAD_BLOB_CHUNK_BYTES=0 reverts to single-row behavior.
