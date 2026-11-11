# Task 460 — measured production findings (2026-11-05, production v1.9.249 @ b5f53e7)

## Moana 2026 live action = tt27419466 (Cinemeta verified)
- Root door `/stream/movie/tt27419466.json`, FIRST probe (cold instance, uptime 9min): **0 cards**.
- SECOND probe (warm): **77 cards in 42.6s** → hdhub4uv2:24 peckle:9 fourkhdhubone:6 cinecat:5 streamxtv:5
  framextv:5 moviebox:4 verhdlink:4 vidlink2:3 playimdb:3 hindmovie:3 moflix:2 dexter:1 filmpalast:1 megakino:1 vixsrc:1
- **ZERO cards from: MoviesDriveV2 (_src moviesdrive), MoviesHuntV2 (movieshunt), VegaMovies (vegamovies), VegaMoviesNew** — user's exact report.
- First-probe 0 vs second-probe 77 = variance to explain (cold caches? timeouts?) — a real-user "no streams" experience risk.

## Control titles
- tt3521164 (Moana 2016, hugely popular): only **3 cards** (tenies) in 37.8s — severely degraded.
- tt13622970 (Moana 2 2024 blockbuster): **0 cards** in 33.9s — broken.
- tt0111161 (Shawshank): 29 cards in 35.2s → vavoovod:7 uhdmovies:4 cinecat:4 vidlink2:4 tenies:3 verhdlink:2 moflix:2 movix:2 filmpalast:1 (low for an 80-source addon).

## Response latency
- Every stream call takes 33-43s wall — close to/exceeding typical Stremio client patience; contributes to "no streams" UX.

## Source dir reality
- Files present: MoviesDriveV2.js, MoviesHuntV2.js, Peckle.js, VegaMovies.js, VegaMoviesNew.js (83 files in src/source/, manifest = 80 sources).
- Screenshot evidence: the reference addon shows Moana2026 via 2Peckle (4K WEB-DL 27.9Mbps 22.45GB) + 4KHDHub R2 (REMUX 52.9Mbps 42.49GB, WEB-DL 31.0Mbps 24.9GB) → 2peckle + 4khdhub DO have the title upstream with 4K.
- Our PhoeniX screenshot shows 4K cards from 4khdhub-class servers (CineWave R2 / 4KHDHub FSL / KatDrama FSL) — matches fourkhdhubone/hdhub4uv2 classes.

## Remaining task list (user's message)
E: fix moviesdrive/movieshunt/vegamovies → streams up to 4K for Moana 2026.
F: "most other sources" 0-stream general issue — verify as user in production, fix root cause.
G: 2peckle more 4K streams, multiple titles.
H: 2peckle metadata enrichment vs other addons.
I: formatter double-year bug.
J: special tags (proper/BW/imax/imax-enhanced/uncensored/director cut/remastered/hybrid/repack/uncut…) missing; default ON in formatter for all formats/templates.
K: badge gist compatibility + speed: https://gist.githubusercontent.com/SaugatXthaa/969dec572e235ee9d4565163f2f66dfd/raw/392ccb97fe5bcf5b91e1423960162956da3012f5/Badges-B&W(New&Less).json

## Rules (owner, standing)
- Never remove any source without explicit owner confirmation.
- Verify as user in production first; no guessing; don't break anything.

## FIXES APPLIED (sandbox-verified, 2026-11-05)
1. **src/nuvio/movieshunt_v2.cjs** — Task-65 poll early-exit `allStreams >= 2` fired ~2-4s in and DISCARDED the second abhilinks archive mid-flight on every movie run (Moana 2026: archive 43081 landed 4 streams; archive 43372 holding the 2160p 4K chain, which resolves in 0.7s standalone, discarded 100% of runs). Fix: EARLY_EXIT_MIN_STREAMS = tv?2:Infinity; movies wait for pool settle (36s cap unchanged). Measured: 4 → **10 streams incl. 2160p R2 in 4.9s**.
2. **src/nuvio/moviesdrive_v2.cjs + src/source/MoviesDriveV2.js** — production /debug/source (isolated!) delivered 0/4 chains in 32.5s: chains measure ~20-30s on 0.1 CPU vs an 18s resolve window that includes discovery. Fix: MDV2_RESOLVE_DEADLINE_MS default 18s→**26s**, wrapper RACE_MS 32s→**34s**, TOPUP_EMPTY_DELAY 6s→**2.5s** (top-up harvest window inside the race; pool continuation resumes in-flight chains). Sandbox re-verified 2160p-first ladder (2160p R2 + 1080/720/480 pixeldrain).
3. **VegaMovies 2160p = upstream-dead (documented, NOT fixable server-side)**: Moana post carries 9 nexdrive links; 2160p + 1080p-HQ pages have NO fastdl mirrors, only vegadrive tokens; the Task-187 pixeldrain bridge is gone (`.me/s/` page now lists skydrop/gofile/buzzheavier/vikingfile); gofile → error-notPremium for guests; buzzheavier → 403 CF; vikingfile/skydrop → JS-gated. Our 480/720/1080 fastdl path works (verified). VegaMovies tops out 1080p on this title.
4. **Production context (why "no streams" happened at all)**: first probe per title on a cold/idle instance = 0 cards (burst starvation, 0.1 CPU); second probe = 77-114 cards with moviesdrivev2/movieshuntv2/vegamovies2 all present. Honest-zero never cached; background completions + cacheKeeper (3min idle gate) warm later requests. The two fixes above raise first-window delivery for the two worst multi-hop offenders.

## FORMATTER DIAGNOSIS (Tasks I/J/K)
- **Double-year root cause (REPRODUCED)**: adapter toParsedStream title = cleanReleaseTitle(meta.title) which KEEPS trailing "(2026)"/"Moana 2026" (Task-119 stop-token law), while templates render ({stream.year}) separately → "Moana (2026) (2026)". Dotted release names parse clean ("Moana.2026.2160p…" → "Moana"); only space/paren-curated titles double.
- **Special tags chain**: enrichMeta §8c parses meta.specialTags (PROPER/REPACK/UNCUT/UNCENSORED/REMASTERED/HYBRID/DC/SE/EXTENDED/THEATRICAL/IMAX/B&W/CENSORED/REMIXED/UPSCALED/Open Matte/60FPS) ✓; PTT gap-fill stamps meta.proper/repack/uncensored/unrated/upscaled/editions ✓; **adapter toParsedStream DROPS meta.specialTags** (no mapping) → {stream.specialTags} renders empty on real cards (UI preview sample carries it directly, so preview shows what cards never do). Missing tag: IMAX ENHANCED (IMAX regex catches only IMAX).
- Stock definitions render {stream.editions} (🏆) — filling editions from edition-class tags makes ALL stock formats show special tags with ZERO template edits (definitions.js is a byte-identical reference port — do NOT touch).
- UI token palette (public/configure.js ~2509) already lists stream.specialTags etc. — tokens exist, the server starves them.
- **Badges (Task K)**: gist JSON = {groups:10, filters:221} — each filter {id,name,groupId,isEnabled,pattern(regex)}. No badge engine in our codebase. Plan: src/utils/badgeEngine.cjs — boot-time fetch+compile of the JSON (owner URL as default), LRU memoized matcher, enrichMeta stamps meta.badges/badgeList (zero request-path network), adapter exposes {stream.badges}/{stream.badgeList}, palette + preview updated.

## 2PECKLE STATUS (Tasks G/H)
- Production peckle: 9 cards Moana 2026 incl. 2160p DV (7.2GB) + Original (22.45GB) — 4K IS returned.
- Meta gap: codec/sourceType parse from fileName exists but Moana filenames lack markers → empty. Honest additions possible: bitrate estimate from bytes+runtime (the reference addon shows ~27.9Mbps = bytes×8/duration).
