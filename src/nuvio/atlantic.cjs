const { boundedFetchJson, boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');
const dash = require('./dashbridge.cjs'); // Task 495: DASH→HLS bridge (Chione/Lyra) — parse + signed routes
// src/nuvio/atlantic.cjs — Atlantic (atlantic.st) provider (Task 48 rewrite; Task 55 budget fix)
//
// Task 86 (2026-09-24) — Artemis is DEAD, long live Helios:
//   The current live bundle (assets/index-C7dyXE7O.js + aphrodite-gate-DFWVaQMO.js)
//   has ZERO references to stellar.hls.lol / gate b / /resolve. Server set now:
//     Helios    — GET https://stream.hls.lol/helios?tmdbId&type[&seasonId&episodeId]
//                 → {sources:{Moscow,Novo,Omsk}} — ns_ AES-GCM "nesterov" payloads
//                 (inline key in bundle) → peraspera payload-worker masters.
//                 NO signing. Verified live: Dune2 movie + Squid S1E1 both 200.
//     Aphrodite — cdn.hls.lol/content/... UNCHANGED path, but gate a's seed
//                 ROTATED again (old seed → bootstrap 403 {"error":"forbidden"}).
//                 New seed extracted from aphrodite-gate-DFWVaQMO.js via webcrack
//                 (the M/X table derivation is back: seed[a] = m[1+a*2] ^ x[a]);
//                 bootstrap verified 200 with a 30min session.
//
// Task 87 (2026-10-01) — FULL PROTOCOL REFRESH against assets/index-DlfVumuM.js
// + chunk-b47a-DrC84Olm.js (the previous generation had gone dark on prod:
// "helios: null" + "gate bootstrap HTTP 403" → 0 cards; stale/legacy cards the
// player still had showed "failed to recognize file format" SPA-shell decoys):
//   • Helios payloads: "ns_" → "hl_", new inline AES key (both kept below)
//   • Helios masters: route.transcode.cfd/m3u8-proxy.m3u8 (UA-only 403 — the
//     wrapArtemis matcher now covers the transcode.cfd family)
//   • Gate a: "aphrodite-seal-v2" — new seed derivation, v2 signature inputs,
//     X-Az-* headers, and a Cloudflare Turnstile token field in the bootstrap
//     (enforced server-side as of 2026-10-01: t:"" → 403 code=ts; the code
//     fast-fails to the unsigned fallback and will auto-recover if relaxed)
//
// Reverse engineering trail (verified live 2026-09-17):
//   https://atlantic.st/            → React SPA (Vite build), TMDB-driven catalog.
//                                     Player code lives in assets/index-BWLBkgfa.js;
//                                     request signing in assets/aphrodite-gate-*.js.
//   Stream servers (2, verbatim from the bundle):
//     Artemis   — GET https://stellar.hls.lol/resolve
//                   ?tmdbId=<tmdb>&type=movie|tv[&season=&episode=]
//                 → {found, format:"hls", source:"Orbit"|"Nova", url}
//                 NO signing. The server picks the source itself (the
//                 availableSources array is informational; a &source= param is
//                 ignored — verified). Orbit = movies/TV fMP4 up to 2160p with
//                 separate audio groups; Nova = anime/TV muxed up to 1080p.
//     Aphrodite — GET https://cdn.hls.lol/content/movie/<tmdb>
//                             https://cdn.hls.lol/content/tv/<tmdb>/<s>/<e>
//                 → {found, type:"hls", hls?|url, title, renew?}
//                 CURATED content (spotty coverage — Dune2/BB yes, Inception no)
//                 single 4K variant master. SIGNED — aphrodite.a.v1 gate:
//
//   Gate protocol (deobfuscated from aphrodite-gate-BsVicaYl.js, webcrack):
//     seed[W]    = M[b + W*2] ^ X[W]                      (M=64B table, X=32B, b=1, s=2)
//     masterKey  = SHA256("aphrodite.a.v1" || seed)
//     session    = POST /content/index {c:"a", ts, n:<8B hex>, s:HMAC(masterKey,"a|ts|n")}
//                  → {d:<hex>} = AES-256-GCM(iv 12B || ct || tag 16B) with masterKey
//                  → JSON {sid, skey:<hex>, exp}
//     per request: X-A-Sid, X-A-Ts, X-A-Nonce(8B hex),
//                  X-A-Sig = HMAC-SHA256(skey, sid|path|ts|nonce)   (path ONLY)
//     client resets the session on response renew:true (mirror: also on 401/403)
//
// Task 79 (2026-09-22) — the gates CAME BACK and multiplied:
//   • gate a's seed ROTATED (old M/X tables → bootstrap 403 {"error":"forbidden"}
//     3/3 = the Task 78 "gate bootstrap HTTP 403" root cause). New seed extracted
//     from the live bundle (aphrodite-gate-DNDGgaS1.js) via WebCrypto key-logging
//     (digest input = version||seed captured byte-exact; masterKey verified against
//     the browser's importKey bytes). The M/X derivation no longer matches —
//     seeds are embedded directly below.
//   • gate b (stellar.b.v1) is NEW: POST stellar.hls.lol/gate/handshake, session
//     headers X-S-* on /resolve GETs. UNSIGNED resolve still answers 200 but with
//     a DECOY entry: {source:"manual", url:"atlantic.st/edge-<hash>/index.m3u8"}
//     — an SPA-route placeholder that serves the React shell, not a playlist
//     (the Task 78 "artemis master failed (200)" root cause). SIGNED resolve
//     returns the real Orbit/Nova/Astra payload masters (peraspera workers.dev).
//   • the payload workers (peraspera/totallyacdn) now also soft-decoy requests
//     lacking browser headers: UA+Origin+Referer alone → 200 text/html SPA shell
//     (was: trailer 302 in Task 60). Adding Accept/Accept-Language/Sec-Fetch-*
//     (exactly what the site's own hls.js XHR sends) restored real playlists in
//     node replication. HEADERS below carries the full browser set.
//   • unsigned content fallback returns DECOY CATALOG entries (verified: 693134
//     → title "Coyote vs. Acme") — a wrong-title guard now drops any aphrodite
//     entry whose title does not match the requested title.
//
//   CDN hotlink gates (verified live): both peraspera.nbsycfzrpa4.workers.dev
//   (Artemis) and totallyacdn.org (Aphrodite) answer 200 text/html decoys to
//   UA-only requests — they require Origin/Referer https://atlantic.st. Cards
//   carry headers {Origin, Referer, User-Agent} → NuvioExtractor routes them
//   through /proxy with referer= + origin= (+ forceHls=1, URLs are ambiguous)
//   and the proxy propagates both onto the whole rewritten m3u8 tree.
//
//   SUBTITLES (Task 55 change): REMOVED from this scraper. The addon's
//   universal subtitle engine (src/utils/subtitleProviders.js — subsource /
//   SubDL / wyzie / Jimaku official APIs) runs once per title and is
//   merged into EVERY source's cards. Keeping a second inline copy here only
//   duplicated upstream load inside Atlantic's critical path — production
//   evidence (Task 55): the inline natsuki stage burned 2×5s in bare-fetch DNS
//   stalls while the unified module (via Fetcher) delivered 48 tracks, pushing
//   Atlantic past the 13s client budget → ZERO Atlantic cards in responses.
//
// Task 55 deadline architecture: every stage is raced against a shared
// deadline (default 10.5s, under the 13s client budget) so getStreams ALWAYS
// RETURNS instead of being cut off by the client budget with nothing. The
// wrapper's empty-retry is elapsed-capped so a slow first attempt cannot
// double the wall time past the budget.
//
// Metadata honesty: quality labels come from parsed master RESOLUTION lines,
// server names (Artemis/Orbit/Nova/Aphrodite) from the site's own bundle,
// audio-track counts from EXT-X-MEDIA lines. Nothing guessed, no fabricated
// sizes (HLS byte totals are not estimable — same policy as cineby Task 40).

'use strict';

const crypto = require('crypto');

// Task 493 (owner: 'Change the domain of atlantic to this new domain … https://atlantic.bz/'): the site
// migrated the frontend to atlantic.bz (verified live 2026-11-08: the bz SPA
// serves the SAME backend family — stream.hls.lol/cdn.hls.lol/aurora.hls.lol;
// the bz bundle still lists atlantic.st in JSON-LD only). ALL site-facing
// Origin/Referer headers now carry atlantic.bz. The new lane probes (this
// task, scripts/task493_probe_atlantic.py) also measured the playback edges'
// referer gate: edge-NN.transcode.cfd masters answer 403 "forbidden"
// headerless/NO-referer and 200 #EXTM3U with Referer https://atlantic.bz/ —
// the bz wrap is REQUIRED, the old st wrap 403s at play time (the owner's
// "stuck on loading screen" report).
const ATLANTIC_ORIGIN = 'https://atlantic.bz';
// Task 57 (2026-09-19): the whole Atlantic backend family migrated hosts —
// maybeoneday.ch is DOWN site-wide (stellar: connection timeout; natsuki/cdn:
// connection refused — DNS resolves, servers dead). The live site bundle
// (assets/index-ZCPe39OT.js + aphrodite-gate-BsVicaYl.js) now points at the
// hls.lol family: cdn.hls.lol (Aphrodite), stellar.hls.lol/resolve (Artemis,
// verified 200 live with sources Orbit/Nova/Astra). Gate scheme unchanged —
// same aphrodite.a.v1 HMAC/AES-GCM bootstrap, verified against the new host.
const CDN = 'https://cdn.hls.lol';
// Task 86 (2026-09-24): stellar.hls.lol/resolve (Artemis, gate b) is GONE from
// the client — the live bundle (assets/index-C7dyXE7O.js) has ZERO references
// to stellar/handshake/X-S-*/resolve. The Artemis replacement is Helios:
//   GET https://stream.hls.lol/helios?tmdbId=<tmdb>&type=movie|tv
//       [&seasonId=<s>&episodeId=<e>]
//     → {sources:{Moscow:{url}, Novo:{url}, Omsk:{url}}}
//   Each url is either a plain https URL or "ns_<hex>" — an AES-256-GCM
//   "nesterov" payload (iv 12B || ct || tag 16B, key = the inline 32B hex in
//   the bundle) decrypting to a peraspera payload-worker master URL.
//   NO signing on /helios (plain browser fetch, 8s timeout client-side).
const HELIOS_BASE = 'https://stream.hls.lol';
// Task 87 (2026-10-01) — the payload scheme rotated with the new client bundle
// (assets/index-DlfVumuM.js):
//   • prefix "ns_" → "hl_"  (same AES-256-GCM shape: iv 12B || ct || tag 16B)
//   • new key bC extracted verbatim from the bundle
//   • the client now consumes ONLY sources.Moscow (Novo/Omsk kept as fallbacks)
//   • masters are route.transcode.cfd/m3u8-proxy.m3u8?data=… (was peraspera
//     workers.dev) — UA-only requests 403, browser headers 200 #EXTM3U, so the
//     /proxy wrap (origin+referer injected, whole tree rewritten) is REQUIRED.
//   • verified live: helios 200 for movie+series, hl_ payloads decrypt to real
//     transcode.cfd masters, master+child+AES-128 key URIs all on the same host.
const HELIOS_KEY_V2_HEX = '117c358bcfcaf8fe2cfca57c9d2238a300e1c4de2efb83a5012ba84d8a31f1dd';
// Task 493 — the bz bundle's NEW plain lanes (all unsigned, referer-gated only):
//   Abigail/Vidbox — GET stream.hls.lol/vidbox?tmdbId&type[&seasonId&episodeId]
//     with Referer 'https://atlantic.bz/?x=movy.sx' (the site's own fetch
//     referrer — J0() in the bundle: `${origin}/?x=movy.sx`). Verified live:
//     plain bz/ referer ALSO answers (the decoy alternates per-request), the
//     REAL answer is sources.Vidbox {qualities:[{resolution,bandwidthMbps,
//     avgBandwidthMbps,codecs,range}], expiresAt, url}; the DECOY answer is
//     sources.Tik {url: schooling.cfd/edge-<hex>/hm-decoy/master.m3u8} —
//     dropped by the Vidbox-key check AND by isPlaceholderSegmentUrl's
//     /edge-<hex>/ guard. Masters ride edge-NN.transcode.cfd and REQUIRE the
//     atlantic.bz Referer (403 "forbidden" without) — /proxy-wrapped ships.
//     qualities[] carries the REAL 4K/HDR face: measured 3840x2160 @15.33Mbps
//     avg 10.22, codecs hvc1.2.4.L150.B0,mp4a.40.2, range "PQ" (HDR10) for
//     Iron Man; Frieren S1E1 answered real Vidbox too (anime ✓).
//   Amnesty — GET stream.hls.lol/amnesty?… (same param shape, plain bz
//     referer): per-title catalog — 200 sources.Amnesty.url for cataloged
//     titles, 404 {"detail":"amnesty: no stream for this title"} otherwise.
//     Same Tik-decoy class → same guards.
//   Horcrux/q62 — GET stream.hls.lol/q62?… returns RICH release metadata
//     (ripType/resolution/audios[label,language,channels]/subtitles) but its
//     masters ride zstream-proxy.bluevelvet.space which CF-429s (error 1027)
//     DATACENTER IPs — measured from BOTH the sandbox and the production
//     /proxy (Render egress). Validation drops it honestly (429 ≠ #EXTM3U);
//     no q62 card may ship (the old Task 60 law: never ship what does not
//     validate from our IP). Recorded here so the next audit doesn't re-add it.
//   Aurora — aurora.hls.lol/atlantic/search needs the site's X-Febbox-Token
//     (login-bound; verified 400 "token, name and tmdbId are required"
//     without). The addon's febbox rungs serve OTHER consumers' shapes; no
//     verified mapping exists — lane NOT added (only-add-if-it-works law).
const VIDBOX_REF_X = `${ATLANTIC_ORIGIN}/?x=movy.sx`;
// Task 494 (owner: "Artemis and Aphrodite's servers from Atlantic source also
// works perfectly with upto 4k streams in site, do check and fix") — the bz
// bundle's player lists ELEVEN servers (index-BKHG9IfA.js: aphrodite, theia,
// vespera, abigail, helios, chione, lyra, moscow, silvia, amnesty, horcrux
// + login-bound aurora + key-bound andromeda). "Artemis" is the historic
// addon label of the primary lane (Task 60-86 era cards) — the current
// bundle carries ZERO artemis references (grep-verified; also none on the
// movy.sx frontend), so the ask maps to: cover EVERY shippable site lane at
// its real quality. Task 494 measured lane verdicts (scripts/task494_*.mjs,
// sandbox + Render-egress via /proxy):
//
//   ADDED (all validated live, master+child parse from our IP):
//   Moscow — GET stream.hls.lol/moscow?tmdbId&type[&seasonId&episodeId] →
//     sources.Moscow.url; "ms_<hex>" payloads = AES-256-GCM(iv12||ct||tag)
//     with the bundle key below → edge-NN.transcode.cfd masters (movie+tv
//     measured; 480p-1080p ladders; children 200 media-ok).
//   Silvia — GET it.hls.lol/resolve?… → found:true && sources.Vixsrc.url →
//     route.transcode.cfd masters (Render-egress verified 200 via /proxy).
//   Theia — GET lightspeed.hls.lol/v1/source?type&tmdbId&provider=light
//     [&season&episode] → {playlist, subtitles[]} — the 4K lane (GoT master
//     measured 640x360→3840x2160 + 3 real WEBVTT en captions, 34KB) and a
//     per-title cache (404 {"error":"not_cached"} = honest no-card).
//   AnimeGG — GET anime.hls.lol/animegg?anilistId&episode&lang=sub|dub&… →
//     found:{url(kind mp4, indiacdn.sbs/mp4-proxy), audioLang ja|en, quality
//     1080, qualities[{height}]}. Payload measured 206 video/mp4 ftyp bytes
//     WITH UA+Referer; 429 headerless → /proxy-wrapped (no hls=1 — mp4 relay,
//     Range forwarded by the proxy). anilistId comes from a GUARDED AniList
//     GraphQL search (exact normalized title match + S1-only episode mapping
//     + episode-count guard, 24h cache, fail-open: no match → no cards, the
//     TV path stays untouched — Task 452 vidly matcher doctrine).
//   Aphrodite — the SAME /content path we already ride now also carries
//     subtitles[] per-title (measured present/absent by title); mapped to
//     cards when present (vtt/srt, forced/SDH labels, site OK() semantics).
//
//   Task 495 (owner: "do attempt a DASH→HLS bridge for Chione/Lyra's dub
//   tracks as a separate task") — Chione + Lyra MOVED from the not-added list
//   to SHIPPED through the addon's DASH→HLS bridge (src/nuvio/dashbridge.cjs
//   + /dashbridge/* routes): re-measured manifests are the bridgable subset
//   (no DRM, static single-Period, fixed 5s $Number%05d$ SegmentTemplate,
//   CMAF fMP4 segments answering 206+Range headerless). Resolve shapes:
//     Chione — GET dash.hls.lol/resolve?type&tmdbId&title&year[&season
//       &episode] → {tracks:[{url <id>/index.mpd, kind:"dash", quality,
//       lang, mode original|dub|sub}]}
//     Lyra — GET stream.hls.lol/mbox?tmdbId&type[&seasonId&episodeId] →
//       {server, expiresAt, subtitles[{url srt,lang,label}], tracks:[same
//       shape; url = stream.hls.lol/mbox/mpd?q=<b64>&s=<hex> which ANSWERS
//       the MPD itself]}
//     One card PER LANGUAGE TRACK (the site's own face): original + dubs +
//     hardsub faces, capped 5 per server (original → dubs → subs, quality
//     desc), each title carries the REAL audio face ("· Hindi dub" — the
//     Task 493 formatter parses language tokens from titles, zero
//     hardcoding). DECOY LAW measured this task: the mbox resolve
//     ALTERNATES real/decoy answers per request — decoy MPDs ride
//     schooling.cfd hm-decoy hosts (H.264, absurd bandwidths) → the bridge
//     refuses every non-hakunaymatata/hls.lol BaseURL host at parse AND
//     fetch time; an all-decoy resolve gets ONE bounded re-resolve (the
//     alternation is per-request).
//
//   NOT ADDED (measured, documented so no audit re-adds them):
//   Vespera — stream.hls.lol/shegu: 503 {"error":"disabled"} from sandbox AND
//     the Tik hm-decoy from Render egress → lane disabled upstream.
//     [SUPERSEDED 2026-11-18, Task 592: the lane RELOCATED to shegu.hls.lol
//     with a new shape and serves REAL bytes to datacenter egress — SHIPPED,
//     see the SHEGU_BASE block below.]
//   Helios-v2 — the bundle's NEW POST /helios/decode flow needs
//     api.wecollege.net/seed which CF-403s BOTH egresses (measured via
//     /proxy from Render) → the legacy GET /helios (still answering,
//     production-verified at v1.9.295) stays our Helios path.
//   Aurora — X-Febbox-Token login-bound (Task 493); Andromeda —
//     X-Download-Key user-bound; Horcrux — CF-1027 datacenter-gated (Task 493).
//
// Task 592 (owner: "check and fix Atlantic source and make it work, do verdict
// first each servers streams if it real playable or just vpn and dns plays. Here
// is one of the streams playable from atlantic source." + a REAL mbox/mpd URL).
// FULL LAN VERDICT, measured 2026-11-18 from sandbox + Render + a REAL Chromium
// ON the site's own page (atlantic.bz/watch/693134) — the anti-VPN gate is
// IP-TYPE (datacenter → decoy/ad everywhere; residential → real), NOT header
// or TLS fingerprint (the in-page browser got the same decoys):
//   Lyra/Prism (mbox) — resolve → server:Prism tracks 100% schooling.cfd
//     hm-decoy MPDs (0/20 real; was alternating at Task 495). The OWNER's
//     residential-minted payload (sacdn.hakunaymatata.com CloudFront q blob)
//     IS fully deliverable from datacenter egress: the wrapper IP-gates but
//     the CDN is signature-only — /mbox/mpd?q= URLs are now UNWRAPPED and
//     fetched DIRECT (<d>/index.mpd + Policy/Signature/Key-Pair-Id; measured
//     MPD 200 61.8KB, init ftyp, chunks styp 1.7-2.3MB, Range 206). The real
//     MPD shape (SegmentTimeline, 3×HEVC + per-lang AAC, no BaseURL) is now
//     bridged (dashbridge Task 592). The lane activates the moment ANY real
//     payload surfaces (alternation windows / upstream relaxation).
//   Vespera/shegu — RELOCATED + SHIPPED (the working lane today; SHEGU_BASE).
//   Vidbox — Tik decoy every try (prod 3/3 + sandbox + in-page Chromium).
//   Amnesty — 404 no-stream per-title (catalog miss for the probed titles).
//   Helios/Moscow/Silvia — resolve "ok", masters = static-ad bitrate trees
//     (the Task-583 verdict refuses them, now with the Task 592 multi-segment
//     probe so REAL varying trees — shegu's quiet 214 Kbps opener — pass).
//   Theia — NotFoundError from both egresses (the /v1/session flow is NEW
//     upstream; not replicated this task — the session POST shape is
//     unmeasured beyond "bad_json", no guessed bodies per the only-add law).
//   Chione — CF 502 weather (resolve alive in production debug windows).
//   Aphrodite — gate[a] bootstrap 403 (turnstile) → unsigned fallback →
//     decoy-guarded.
//   play4u — NEW lane seen in the site session: {languages, qualities, url}
//     97-byte pointer → schooling.cfd decoy for datacenter (NOT added).
const MOSCOW_KEY_HEX = '55060a042823f51a94c296894a58a0db15f3baef807155140983083fa799ef47';
const IT_BASE = 'https://it.hls.lol';
const THEIA_BASE = 'https://lightspeed.hls.lol';
const ANIME_BASE = 'https://anime.hls.lol';
// Task 596 (owner: "our Atlantic source streams is still not playing its stuck
// on loading while other addons streams is playing instantly") — the CURRENT
// bundle (index-DDae07iR.js, pulled 2026-11-19) added a NEW embed service lane:
//   GET https://pal.hls.lol/fs/embed?title=<t>&year=<y>&type=movie|tv
//       [&seasonId=<s>&episodeId=<e>]
//     → {found:true, id, title, year, page, embeds:[{name,url}]}
//   FileSuN (embedsun.cc/embed-*.html?sub.info=…) is the embed family the
//   bundle's own master.m3u8 regex targets. MEASURED END-TO-END from BOTH
//   egresses: embed page 200 (91KB) carries the prx-NN.vmget/vmpx.online hls2
//   master URL inline → master 200 #EXTM3U (1620x1080 SDR ladder measured;
//   the ?t=&s=&e=&asn=… signature is NOT ASN-enforced — the SAME URL 200s
//   from the Render egress via /debug/rawfetch) → child 200 headerless →
//   segment 206 REAL TS magic (47 40 00 10). The subdrc sub.info JSON
//   measured EMPTY for the probed titles — not fetched (the universal
//   subtitle engine covers cards); VOE/Dood embeds are JS-attested pages —
//   unmeasured server-side, never shipped blind (only-add-if-it-works law).
//   The vmget/vmpx hosts match NO wrapArtemis pattern → push() ships them
//   DIRECT (headerless-playable, player-IP delivery — the anti-VPN wall
//   never touches this lane).
//
// Task 606 (owner: "Yes want the 4K-tagged lanes surfaced under Vidora's name
// too (they currently ship via Atlantic)"): vidora.ac's player fires the SAME
// hls.lol lanes this source serves (the Task-605 recon skip list: Abigail/
// Aphrodite/Moscow/Silvia/Theia/Vespera-shegu/Fs/Chione/Lyra) — they were
// left out of src/nuvio/vidora.cjs to avoid double resolver load. The owner
// wants them under the Vidora source TOO, so vidora.cjs now re-runs THIS
// scraper through getStreamsShared (below) and surfaces the validated cards
// under the Vidora name; the memo (in-flight join + 60s non-empty TTL keyed
// by id:type:season:episode:hostUrl) keeps it ONE upstream pass per title per
// TTL window when both sources are enabled. Atlantic's own path, freshness
// and behavior are untouched; the play-time ares re-resolve keeps calling
// getStreams DIRECTLY on purpose (self-heals must always run fresh).
const PAL_FS_BASE = 'https://pal.hls.lol';
// Legacy Task 86 key kept for old-payload windows (ns_ prefix).
const NESTEROV_KEY_HEX = 'e4b8a1d6f2c9037b5a8e4d1c6f9b2085a7c3e9f6d1b4a8c2e5f7a0d3b6c9e2f5';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HEADERS = {
  'User-Agent': UA,
  'Origin': ATLANTIC_ORIGIN,
  'Referer': `${ATLANTIC_ORIGIN}/`,
  // Task 79: the payload workers (peraspera/totallyacdn) soft-decoy requests
  // that lack the browser's own fetch headers (200 + SPA shell instead of the
  // playlist/trailer-302 of Task 60). This is exactly what the site's hls.js
  // cross-origin XHR sends. Harmless for gate/TMDB endpoints.
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
};

// Task 153: validated-body stash — the scraper fetched the master/child bodies
// at ship-time validation from prod's IP via the Fetcher's PLAIN node TLS
// (measured 2026-10-01: plain node https → 200 six out of six resolves, while
// got-scraping from the SAME IP → 429/tarpit four out of four on the same
// URLs — the payload gateway 429-gates the got-scraping fingerprint). The
// player's first master fetch rides /proxy seconds later; handing it the
// ALREADY-VALIDATED body removes the upstream from the make-or-break path
// entirely (works even when the gateway is in a 429/tarpit mood, and after
// the ~30-60s payload rotation decoys the URL). Keyed by the exact card URL,
// TTL 55s (inside the source's 60s card TTL), FIFO cap 16.
const VALIDATED_BODY_TTL_MS = 55 * 1000;
const VALIDATED_BODY_CAP = 16;
const validatedBodies = new Map(); // url -> { body, at }
function stashValidatedBody(url, body) {
  if (!url || !body) return;
  if (validatedBodies.size >= VALIDATED_BODY_CAP) {
    const oldest = validatedBodies.keys().next().value;
    if (oldest) validatedBodies.delete(oldest);
  }
  validatedBodies.set(url, { body, at: Date.now() });
}
function takeValidatedBody(url) {
  if (!url) return null;
  const hit = validatedBodies.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > VALIDATED_BODY_TTL_MS) { validatedBodies.delete(url); return null; }
  return hit.body; // KEEP (do not delete) — players re-fetch masters
}

// Task 55: per-fetch cap. Warm measurements: resolve ~0.5-1.1s, master ~0.3-0.6s,
// child validation ~0.4-0.9s. Caps keep the serial chain (resolve → master →
// validate) inside the shared 10.5s deadline even when both attempts fire:
// artemis resolve 2×4.5s + 0.4s backoff = 9.4s worst < 10.5s deadline.
const MASTER_TIMEOUT_MS = 6500;
const RESOLVE_TIMEOUT_MS = 4500;

// Task 48→60 history: Cloudflare 429-gates datacenter IPs (incl. Render's) on
// the payload workers — INTERMITTENTLY (Render passed at 03:5x, 429'd at
// 04:1x on 2026-09-19). Task 60 RETIRES the old "ship direct with
// requestHeaders" doctrine: live verification showed peraspera AND
// totallyacdn 302 a HEADERLESS request to a YouTube trailer (yqr1BnpY628),
// and iOS players never send custom headers — so direct shipping hung every
// card at "loading". Cards now ship ONLY when they validate from our IP and
// always through the addon /proxy (origin+referer injected; see wrapArtemis
// in getStreams). isDatacenterGated survives only as documentation.
const DATACENTER_GATE_HOST_RE = /(^|\.)workers\.dev$/i;
function isDatacenterGated(url) {
  try { return DATACENTER_GATE_HOST_RE.test(new URL(url).hostname); } catch { return false; }
}
void isDatacenterGated;

// Production evidence (Render 0.1 CPU, Task 48 deploy day): under resolve
// storms all upstream stages can fail SIMULTANEOUSLY (~3.3s) — the
// DNS-resolver/socket hiccup class, since the same hosts answer 200 via
// /debug/rawfetch and /proxy from the same instance seconds later. A single
// fast retry per call absorbs it. HTTP-status answers (404/403/429/5xx) are
// REAL answers — returned as-is, never retried.
//
// Task 625 (the owner's Render-log report, 2026-11-25 16:26-16:29Z window):
// every delivery-class call below runs attempts:2 — the SAME storm window
// dropped the TLS handshake to moscow-master/helios-master/shegu-master AND
// vidlink.pro simultaneously ("Client network socket disconnected before
// secure TLS connection was established", lanes dropped at attempt 1/1 while
// the sandbox answered the same hosts 200 in <1s). One fast 400ms-waited
// retry on connection-level errors rides the storm out; HTTP-status answers
// still return as-is (never retried — gated/quota hosts are not hammered).
// The anilist/anilist-gate observability probes stay at 1 (fast fail-open).
// Task 55: when the caller provides the addon Fetcher (preloaded.fetcher +
// preloaded.ctx), all GETs route through it — family:4 forced, node-level
// timeout, got-scraping CF fallback. Bare undici fetch hangs on Render during
// resolve storms past AbortSignal deadlines (the documented DNS-stall class —
// Task 55 measured it killing the natsuki stage at 2×5s while the Fetcher path
// returned 48 items in <1s). Bare fetch remains the fallback (local tooling).
async function ftext(url, { headers = {}, timeoutMs = MASTER_TIMEOUT_MS, fetcher, ctx, attempts = 2, tag = '', method, data } = {}) {
  // → { ok, status, data } — never throws. Task 494: method/data passthrough
  // added for the AniList GraphQL POST (AniList answers GET with 404 —
  // measured); GET callers are byte-identical (undefined method/data).
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 400));
    if (fetcher && ctx) {
      try {
        const r = await fetcher.fetchWithTimeout(ctx, new URL(url), { timeout: timeoutMs, headers, ...(method ? { method } : {}), ...(data ? { data } : {}) });
        return { ok: r.status >= 200 && r.status < 300, status: r.status, data: String(r.data || '') };
      } catch (e) {
        // Task 626 FIX: this read was DEAD since the fetcher path shipped —
        // the Fetcher error classes carry .status (HttpError) or nothing at
        // all (NotFoundError / TooManyRequestsError / BlockedError carried
        // neither), so status was ALWAYS 0 and every real HTTP answer (404
        // not-found, 403 gated, 429 datacenter gate) burned a second attempt
        // + 400ms inside the lane deadline — measured eating the whole
        // 10.5s budget on 404-ing masters during storm windows. The classes
        // now carry their real status (Task 626 additive fields), so this
        // read finally does what its comment always claimed.
        const status = (e?.status ?? e?.statusCode) || 0;
        console.log(`[Atlantic] fetcher fail${tag ? ` (${tag})` : ''} attempt ${i + 1}/${attempts}: ${e?.constructor?.name || ''} ${e?.message || e} (${url.slice(0, 70)})`);
        // Real HTTP answers are not retried (404 = not-found, 403 = gated,
        // 429 = datacenter gate — the ipGated advisory logic handles them).
        if (status >= 400) return { ok: false, status, data: '' };
        continue; // network-level error → one fast retry
      }
    }
    try {
      const res = await fetch(url, { method, body: data, headers, signal: AbortSignal.timeout(timeoutMs) });
      const data2 = await boundedFetchText(res)
      return { ok: res.ok, status: res.status, data: data2 };
    } catch (e) {
      console.log(`[Atlantic] fetch fail${tag ? ` (${tag})` : ''} attempt ${i + 1}/${attempts}: ${e?.message || e} (${url.slice(0, 70)})`);
    }
  }
  return { ok: false, status: 0, data: '' };
}

// Task 625b (bridge heal — complements the attempts:2 storm retry): the
// upstream's m3u8-proxy bridge HOST ROTATES and the new one (measured live
// 2026-11-25: lookup.insidethisplaceiswarm.cc) can be DEAD from both Render
// and sandbox egress — connection-level failure in ~0.13s on EVERY attempt,
// so no retry count heals it. Measured: the SAME ?data= payload served on the
// live bridge route.transcode.cfd returns the full #EXTM3U master (children
// rewritten to the live host — the whole tree plays through it). The heal
// fires ONLY when every attempt ended transport-dead (status 0, no HTTP
// answer) on a bridge-shaped URL: one retry on the live bridge, and the
// chain ships the HEALED url (validation, stashValidatedBody and the card
// all carry it — the player never sees the dead host). An alive bridge (any
// HTTP status) or a non-bridge URL is never touched; a healed master that
// still fails validation drops honestly exactly as before.
const BRIDGE_URL_RE = /^https?:\/\/[^/]+\/m3u8-proxy\.m3u8\?/;
const BRIDGE_LIVE_HOST = process.env.ATLANTIC_BRIDGE_LIVE || 'route.transcode.cfd';
async function fetchMasterHealed(url, opts) {
  // Task 626 hedge: attempt 1 on the original; the moment it ends
  // transport-dead (status 0 — no HTTP answer), the healed-bridge fetch races
  // the original's remaining attempt INSTEAD of waiting for it to exhaust
  // first. The 625b serial order spent 2 stalled attempts + 400ms BEFORE the
  // heal even started — during TLS-storm windows that alone ate the whole
  // lane deadline (measured: moscow/helios "null +10907ms" with both bridge
  // heals still mid-flight). First usable answer wins; on any non-ok outcome
  // the HEALED result is preferred so validation, stash and the card never
  // carry the dead host (the 625b contract). An alive bridge (any HTTP
  // status) or a non-bridge URL is never touched; a healed master that still
  // fails validation drops honestly exactly as before.
  let u = null;
  if (BRIDGE_LIVE_HOST && BRIDGE_URL_RE.test(String(url || ''))) {
    try { u = new URL(url); } catch { u = null; }
  }
  const healable = !!(u && u.hostname && u.hostname !== BRIDGE_LIVE_HOST);
  if (!healable) return { r: await ftext(url, opts), url };
  const r1 = await ftext(url, { ...opts, attempts: 1 });
  if (r1.ok || r1.status !== 0) return { r: r1, url };
  const healed = `${u.protocol}//${BRIDGE_LIVE_HOST}${u.pathname}${u.search}`;
  console.log(`[Atlantic] bridge heal: ${u.hostname} → ${BRIDGE_LIVE_HOST} (${opts.tag || 'master'}) — dead bridge host swapped, master validation still gates the swap`);
  const [rh, r2] = await Promise.all([
    ftext(healed, { ...opts, attempts: 2, tag: `${opts.tag || 'master'}-healed` }),
    ftext(url, { ...opts, attempts: 1 }),
  ]);
  if (rh.ok) return { r: rh, url: healed };
  if (r2.ok) return { r: r2, url };
  if (rh.status > 0) return { r: rh, url: healed };
  if (r2.status > 0) return { r: r2, url };
  return { r: rh, url: healed };
}

// ─── HLS.LOL gates (two gates, identical protocol, Task 79) ───
//   a = aphrodite.a.v1  — cdn.hls.lol/content/index    → /content/* GETs (X-A-*)
//   b = stellar.b.v1    — stellar.hls.lol/gate/handshake → /resolve GETs (X-S-*)
//
// Task 87 (2026-10-01) — gate a rotated to "aphrodite-seal-v2" (chunk
// chunk-b47a-DrC84Olm.js, webcrack-deobfuscated):
//   • seed: 32 bytes derived from two embedded tables
//     b[160] ^ v[48]  with (23+R*61)%160 / (R*5+3)%48 rotation + rotate-left
//     (R*3%7+1) + xor (R*29+91)&255 — then masterKey = SHA256("aphrodite.a.v2"||seed)
//   • bootstrap sig: HMAC(masterKey, "v2:a:ts:nonce")   (was "a|ts|nonce")
//   • bootstrap body: {c,ts,n,s,t} — t = Cloudflare Turnstile token. The real
//     client solves the turnstile (sitekey 0x4AAAAAAFKHk-d0tX52Xj8j, action
//     "gate"); server-side we send "" — measured: 403 {"code":"ts"} while the
//     turnstile is ENFORCED, so the gate fast-fails into the unsigned fallback
//     (decoy-guarded). If the operator relaxes the check, the same code path
//     auto-recovers with zero changes.
//   • session unwrap: d = AES-GCM(HMAC(masterKey,"aphrodite-seal-v2|ts|nonce"), iv||ct||tag)
//     (was: masterKey directly)
//   • request sig: HMAC(skey, "v2:sid:path:ts:nonce") with headers
//     X-Az-Id / X-Az-Ts / X-Az-Nonce / X-Az-Tag   (was "sid|path|ts|nonce", X-A-*)
const GATES = {
  a: {
    cLabel: 'a',
    version: 'aphrodite.a.v2',
    proto: 2,                       // Task 87 — aphrodite-seal-v2
    seedHex: null,                  // derived below (v2 tables)
    bootstrapUrl: 'https://cdn.hls.lol/content/index',
    prefix: 'X-Az',
  },
  // gate b (stellar.b.v1) REMOVED — stellar/resolve retired upstream (Task 86).
};

// Task 87 v2 seed derivation — verbatim from chunk-b47a-DrC84Olm.js (tt()).
const GATE_V2_TABLE_B = new Uint8Array([173, 118, 206, 112, 85, 136, 30, 12, 211, 209, 208, 170, 136, 74, 246, 32, 253, 209, 19, 98, 210, 33, 77, 105, 201, 148, 113, 167, 28, 102, 221, 12, 6, 228, 118, 91, 222, 84, 204, 17, 125, 162, 13, 189, 41, 169, 142, 234, 122, 172, 17, 188, 106, 244, 75, 239, 91, 26, 149, 13, 170, 38, 213, 62, 168, 184, 199, 101, 165, 22, 229, 128, 45, 28, 144, 221, 48, 54, 106, 157, 173, 50, 206, 221, 188, 179, 107, 182, 137, 226, 142, 11, 210, 184, 36, 64, 229, 14, 181, 218, 46, 175, 102, 117, 130, 158, 199, 21, 225, 171, 148, 126, 237, 160, 70, 44, 103, 241, 87, 173, 204, 173, 101, 242, 110, 51, 57, 231, 121, 122, 45, 26, 147, 235, 218, 19, 97, 178, 6, 130, 197, 174, 21, 33, 236, 26, 6, 49, 250, 79, 227, 162, 158, 81, 87, 157, 215]);
const GATE_V2_TABLE_V = new Uint8Array([25, 216, 76, 64, 141, 251, 238, 129, 168, 107, 116, 246, 212, 76, 0, 58, 69, 13, 38, 226, 242, 225, 138, 141, 128, 59, 5, 91, 139, 17, 26, 43, 33, 149, 222, 61, 108, 120, 177, 103, 174, 50, 137, 49, 94, 183, 128, 132]);
function deriveGateV2Seed() {
  const out = Buffer.alloc(32);
  const B = GATE_V2_TABLE_B, V = GATE_V2_TABLE_V;
  for (let R = 0; R < 32; R++) {
    const N = B[(23 + R * 61) % B.length] ^ V[(R * 5 + 3) % V.length];
    const w = R * 3 % 7 + 1;
    out[R] = (((N << w | N >> (8 - w)) & 255) ^ ((R * 29 + 91) & 255)) & 255;
  }
  return out;
}
for (const g of Object.values(GATES)) {
  const seed = g.seedHex ? Buffer.from(g.seedHex, 'hex') : deriveGateV2Seed();
  g.masterKey = crypto.createHash('sha256')
    .update(Buffer.concat([Buffer.from(g.version, 'utf8'), seed]))
    .digest();
}

const gateSessions = new Map();   // label → { sid, skey:<Buffer>, exp }
const gateInflights = new Map();  // label → Promise<session>

function gateReset(label) {
  if (label) { gateSessions.delete(label); return; }
  gateSessions.clear();
}

// POST is not supported by the addon Fetcher (no body option) — bare fetch.
async function gateBootstrap(g) {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomBytes(8).toString('hex');
  // Task 87: v2 signature input "v2:a:ts:nonce"; Turnstile token field t=""
  // (server-side we cannot solve the challenge — see the Task 87 header note).
  const sig = (g.proto === 2)
    ? crypto.createHmac('sha256', g.masterKey).update(`v2:${g.cLabel}:${ts}:${nonce}`).digest('hex')
    : crypto.createHmac('sha256', g.masterKey).update(`${g.cLabel}|${ts}|${nonce}`).digest('hex');
  const body = (g.proto === 2)
    ? { c: g.cLabel, ts, n: nonce, s: sig, t: '' }
    : { c: g.cLabel, ts, n: nonce, s: sig };
  const res = await fetch(g.bootstrapUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...HEADERS },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    // Task 87: read the app-level error code — "ts" = Turnstile enforced.
    // Throw the code so gateGet can log WHY and fast-fail (no session churn).
    let code = '';
    try { code = (await boundedFetchJson(res))?.code || ''; } catch { /* non-JSON body */ }
    throw new Error(`gate bootstrap HTTP ${res.status}${code ? ` code=${code}` : ''}`);
  }
  const j = await boundedFetchJson(res)
  if (!j || !j.d) throw new Error('gate bootstrap missing payload');
  const blob = Buffer.from(j.d, 'hex');
  if (blob.length < 28) throw new Error('gate payload too short');
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(blob.length - 16);
  // Task 87: v2 unwraps the session with HMAC(masterKey,"aphrodite-seal-v2|ts|nonce"),
  // not the raw masterKey.
  const unwrapKey = (g.proto === 2)
    ? crypto.createHmac('sha256', g.masterKey).update(`aphrodite-seal-v2|${ts}|${nonce}`).digest()
    : g.masterKey;
  const d = crypto.createDecipheriv('aes-256-gcm', unwrapKey, iv);
  d.setAuthTag(tag);
  const plain = Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]);
  const obj = JSON.parse(plain.toString('utf8'));
  if (!obj || !obj.sid || !obj.skey) throw new Error('gate session missing fields');
  return { sid: String(obj.sid), skey: Buffer.from(String(obj.skey), 'hex'), exp: Number(obj.exp) || 0 };
}

async function gateGetSession(g) {
  const now = Math.floor(Date.now() / 1000);
  const cur = gateSessions.get(g.cLabel);
  if (cur && cur.exp - now > 60 && cur.skey.length === 32) return cur;
  if (!gateInflights.get(g.cLabel)) {
    const p = gateBootstrap(g)
      .then((s) => { gateSessions.set(g.cLabel, s); return s; })
      .finally(() => gateInflights.delete(g.cLabel));
    gateInflights.set(g.cLabel, p);
  }
  return gateInflights.get(g.cLabel);
}

function gateSignHeaders(g, sess, path) {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomBytes(8).toString('hex');
  // Task 87: v2 signs "v2:sid:path:ts:nonce" and uses the X-Az-* header set.
  const sig = (g.proto === 2)
    ? crypto.createHmac('sha256', sess.skey).update(`v2:${sess.sid}:${path}:${ts}:${nonce}`).digest('hex')
    : crypto.createHmac('sha256', sess.skey).update(`${sess.sid}|${path}|${ts}|${nonce}`).digest('hex');
  const tagField = (g.proto === 2) ? 'Tag' : 'Sig';
  return {
    [`${g.prefix}-Id`]: sess.sid,
    [`${g.prefix}-Ts`]: String(ts),
    [`${g.prefix}-Nonce`]: nonce,
    [`${g.prefix}-${tagField}`]: sig,
  };
}

// Signed GET — one renew/401/403-triggered session reset + retry (mirrors the
// client's renew flow; the wasm-less sibling of cinejoy's 404→refresh-retry).
// Task 79: when the bootstrap stage fails (gate rotated/disabled again), the
// callers fall back to the UNSIGNED path — which now carries decoy classes
// (SPA-shell "edge" urls for resolve, wrong-title catalog entries for content)
// that the callers' validation + title guard drop honestly.
async function gateGet(g, url, path, fetcher, ctx) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let sess;
    try {
      sess = await gateGetSession(g);
    } catch (e) {
      console.log(`[Atlantic] gate[${g.cLabel}] bootstrap unavailable (${e?.message || e}) — unsigned fallback`);
      return unsignedGateGet(url, fetcher, ctx); // gate gone — plain GET fallback (decoy-guarded by callers)
    }
    const r = await ftext(url, {
      headers: { ...gateSignHeaders(g, sess, path), ...HEADERS }, fetcher, ctx, attempts: 2, tag: `gate-${g.cLabel}`,
    });
    if (r.status === 401 || r.status === 403) {
      gateReset(g.cLabel);
      continue; // fresh session, retry once
    }
    if (!r.ok) return r; // 404 = not on this server (curated catalog)
    if (!r.data || r.data[0] !== '{') return { ok: false, status: r.status, data: '' };
    let j;
    try { j = JSON.parse(r.data); } catch { return { ok: false, status: r.status, data: '' }; }
    if (j.renew === true) {
      gateReset(g.cLabel);
      if (attempt === 0) continue;
      return { ok: false, status: r.status, data: '' };
    }
    return { ok: true, status: r.status, json: j };
  }
  return { ok: false, status: 0, data: '' };
}

// Unsigned GET of a gate-path — fallback when the gate is down/rotated.
// Decoy classes on this path are guarded by the callers (m3u8 sniff + title match).
function unsignedGateGet(url, fetcher, ctx) {
  return ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'gate-plain' })
    .then((r) => {
      if (!r.ok) return r;
      if (!r.data || r.data[0] !== '{') return { ok: false, status: r.status, data: '' };
      try { return { ok: true, status: r.status, json: JSON.parse(r.data) }; }
      catch { return { ok: false, status: r.status, data: '' }; }
    });
}

// ─── Stream servers ───

// Task 86→87: helios payload decrypt — "ns_<hex>"/"hl_<hex>" URLs from /helios
// are AES-256-GCM(iv 12B || ct || tag 16B) with the inline bundle key, decrypting
// to the real payload master URL. Plain http(s) URLs pass through.
function heliosPayloadDecrypt(url) {
  const prefix = url.startsWith('hl_') ? 'hl_'
    : url.startsWith('ns_') ? 'ns_' : null;
  if (!prefix) return url;
  const keyHex = prefix === 'hl_' ? HELIOS_KEY_V2_HEX : NESTEROV_KEY_HEX;
  const blob = Buffer.from(url.slice(prefix.length), 'hex');
  if (blob.length < 29) throw new Error('helios payload too short');
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(blob.length - 16));
  return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]).toString('utf8');
}
const nesterovDecrypt = heliosPayloadDecrypt; // legacy name

// Helios (Task 86 — Artemis replacement): plain GET stream.hls.lol/helios,
// no gate signing. Returns the CANDIDATE master URLs (Moscow → Novo → Omsk)
// in priority order; the chain below tries them until one master validates.
// Decoy guard retained: any candidate pointing at the SPA origin is dropped.
async function resolveHelios(tmdbId, type, season, episode, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('tmdbId', String(tmdbId));
  q.set('type', type);
  if (type === 'tv') {
    q.set('seasonId', String(season || 1));
    q.set('episodeId', String(episode || 1));
  }
  const url = `${HELIOS_BASE}/helios?${q.toString()}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'helios' });
  if (!r.ok || !r.data || r.data[0] !== '{') return [];
  let j;
  try { j = JSON.parse(r.data); } catch { return []; }
  const sources = j && typeof j.sources === 'object' ? j.sources : null;
  if (!sources) return [];
  const out = [];
  for (const name of ['Moscow', 'Novo', 'Omsk']) {
    const raw = sources?.[name]?.url;
    if (typeof raw !== 'string' || !raw) continue;
    let u;
    try { u = heliosPayloadDecrypt(raw); } catch (e) { console.log(`[Atlantic] helios ${name} decrypt failed: ${e?.message || e}`); continue; }
    if (!/^https?:\/\//.test(u)) continue;
    try { if (new URL(u).hostname === 'atlantic.st') continue; } catch { continue; }
    out.push({ url: u, server: `Helios · ${name}` });
  }
  return out;
}

// Task 493 — Vidbox (site label "Abigail"): plain GET, no gate. The decoy
// alternates per-request (sources.Tik), so the lane retries a bounded number
// of times and accepts ONLY the real Vidbox key. The qualities[] array is the
// API's own resolution/bitrate/range face — carried through as { qualities }
// so the card assembly can tag HDR/DV from REAL upstream data (never guessed).
async function resolveVidbox(tmdbId, type, season, episode, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('tmdbId', String(tmdbId));
  q.set('type', type);
  if (type === 'tv') {
    q.set('seasonId', String(season || 1));
    q.set('episodeId', String(episode || 1));
  }
  const url = `${HELIOS_BASE}/vidbox?${q.toString()}`;
  // Task 626: the decoy alternates per-request and the measured window shape
  // ("Tik/Tik/Vidbox") has drifted — recent rounds rolled Tik on every one of
  // the 3 tries ("no real Vidbox in 3 tries (last HTTP 200)") while the REAL
  // face carries the source's only 4K rendition (3840x2160 PQ, measured). One
  // more bounded roll (4 tries, 700ms waits ≈ +1.5s worst case inside the
  // lane's own raced budget) — the lane is deadline-capped, so the round can
  // never exceed it; the extra roll only widens the 4K acquisition window.
  const tries = 4; // decoy alternates per-request (measured: Tik/Tik/Vidbox windows)
  let lastStatus = 0;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 700));
    const r = await ftext(url, { headers: { ...HEADERS, Referer: VIDBOX_REF_X }, fetcher, ctx, attempts: 2, tag: 'vidbox' });
    lastStatus = r.status;
    if (!r.ok || !r.data || r.data[0] !== '{') continue;
    let j;
    try { j = JSON.parse(r.data); } catch { continue; }
    const vb = j && typeof j.sources === 'object' ? j.sources.Vidbox : null;
    if (!vb || typeof vb.url !== 'string' || !/^https?:\/\//.test(vb.url)) continue;
    let u;
    try { if (new URL(vb.url).hostname === 'atlantic.bz') continue; } catch { continue; }
    return {
      url: vb.url,
      server: 'Abigail',
      qualities: Array.isArray(vb.qualities) ? vb.qualities : [],
      expiresAt: typeof vb.expiresAt === 'string' ? vb.expiresAt : '',
    };
  }
  if (lastStatus) console.log(`[Atlantic] vidbox: no real Vidbox in ${tries} tries (last HTTP ${lastStatus})`);
  return null;
}

// Task 493 — Amnesty: the second plain lane (per-title catalog, same param
// shape, plain bz referer). 404 = not cataloged for this title (real answer,
// not an error). Same decoy/Tik-guard law as vidbox.
async function resolveAmnesty(tmdbId, type, season, episode, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('tmdbId', String(tmdbId));
  q.set('type', type);
  if (type === 'tv') {
    q.set('seasonId', String(season || 1));
    q.set('episodeId', String(episode || 1));
  }
  const url = `${HELIOS_BASE}/amnesty?${q.toString()}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'amnesty' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  const am = j && typeof j.sources === 'object' ? j.sources.Amnesty : null;
  if (!am || typeof am.url !== 'string' || !/^https?:\/\//.test(am.url)) return null;
  try { if (new URL(am.url).hostname === 'atlantic.bz') return null; } catch { return null; }
  return { url: am.url, server: 'Amnesty', qualities: [] };
}

// Title guard (Task 79): the unsigned content path serves DECOY catalog
// entries (verified live: tmdb 693134 → "Coyote vs. Acme"). Require the
// returned title to match the requested one (token-overlap, order-free).
function titleMatches(returned, expected) {
  if (!returned || !expected) return true; // nothing to compare — don't block
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const a = norm(returned), b = norm(expected);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const at = new Set(a.split(' ')), bt = b.split(' ');
  const hits = bt.filter(t => at.has(t)).length;
  return bt.length > 0 && hits / bt.length >= 0.6;
}

async function resolveAphrodite(tmdbId, type, season, episode, fetcher, ctx, expectedTitle) {
  const path = type === 'tv'
    ? `/content/tv/${tmdbId}/${season || 1}/${episode || 1}`
    : `/content/movie/${tmdbId}`;
  const r = await gateGet(GATES.a, `${CDN}${path}`, path, fetcher, ctx);
  if (!r.ok || !r.json || r.json.found !== true) return null;
  const j = r.json;
  if (!titleMatches(j.title, expectedTitle)) {
    console.log(`[Atlantic] aphrodite title mismatch: "${String(j.title).slice(0, 60)}" ≠ "${String(expectedTitle).slice(0, 60)}" — dropping (decoy guard)`);
    return null;
  }
  // Task 79: accept j.hls OR any http(s) j.url — upstream dropped the
  // type:"hls" marker in the gate-b era response; downstream validation
  // (m3u8 sniff + child/segment probes) is the real gate.
  const url = (typeof j.hls === 'string' && j.hls) ||
    (typeof j.url === 'string' && /^https?:\/\//.test(j.url) ? j.url : '');
  if (!url || !/^https?:\/\//.test(url)) return null;
  // Task 494: per-title captions — the site maps j.subtitles through OK()
  // (language/url/format vtt|srt/label with forced+SDH detection). Keep the
  // same semantics; cards attach them raw ({id,url,lang}) and nuvioHelpers
  // enforces the public-https name policy at the scraper→wrapper boundary.
  return {
    url,
    server: 'Aphrodite',
    title: typeof j.title === 'string' ? j.title : '',
    subtitles: mapAphroditeSubs(j.subtitles),
  };
}

// Task 494 — site OK() semantics: keep url+language rows, forced rows last,
// SDH/CC/hearing/(hi) flagged. Raw shape for nuvioHelpers passthrough.
const APH_SUB_SDH_RE = /(sdh|cc|hearing|hi)/i;
const APH_SUB_FORCED_RE = /forced/i;
function mapAphroditeSubs(raw) {
  if (!Array.isArray(raw)) return [];
  const rows = raw.filter(s => s && typeof s.url === 'string' && s.url && typeof s.language === 'string' && s.language);
  const rank = (s) => (APH_SUB_FORCED_RE.test(s.label ?? '') ? 2 : 0) + (APH_SUB_SDH_RE.test(s.label ?? '') ? 1 : 0);
  return rows
    .map((s, index) => ({ s, index }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.index - b.index)
    .map(({ s }) => ({
      id: `ap:${s.id ?? s.url}`.slice(0, 8),
      url: s.url,
      lang: s.language.toLowerCase(),
    }));
}

// Task 494 — Moscow: plain GET /moscow → sources.Moscow.url; ms_ payloads
// decrypt with the bundle key (same AES-256-GCM shape as hl_).
function moscowPayloadDecrypt(url) {
  if (!url.startsWith('ms_')) return url;
  const blob = Buffer.from(url.slice(3), 'hex');
  if (blob.length < 29) throw new Error('moscow payload too short');
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(MOSCOW_KEY_HEX, 'hex'), blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(blob.length - 16));
  return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]).toString('utf8');
}

function plainLaneParams(tmdbId, type, season, episode) {
  const q = new URLSearchParams();
  q.set('tmdbId', String(tmdbId));
  q.set('type', type);
  if (type === 'tv') {
    q.set('seasonId', String(season || 1));
    q.set('episodeId', String(episode || 1));
  }
  return q.toString();
}

async function resolveMoscow(tmdbId, type, season, episode, fetcher, ctx) {
  const url = `${HELIOS_BASE}/moscow?${plainLaneParams(tmdbId, type, season, episode)}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'moscow' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  const raw = j && typeof j.sources === 'object' ? j.sources.Moscow?.url : null;
  if (typeof raw !== 'string' || !raw) return null;
  let u;
  try { u = moscowPayloadDecrypt(raw); } catch (e) { console.log(`[Atlantic] moscow decrypt failed: ${e?.message || e}`); return null; }
  if (!/^https?:\/\//.test(u)) return null;
  try { if (new URL(u).hostname === 'atlantic.bz') return null; } catch { return null; }
  return { url: u, server: 'Moscow' };
}

// Task 494 — Silvia: GET it.hls.lol/resolve → found:true && sources.Vixsrc.url
// (Render-egress verified 200; no signing, plain bz referer).
async function resolveSilvia(tmdbId, type, season, episode, fetcher, ctx) {
  const url = `${IT_BASE}/resolve?${plainLaneParams(tmdbId, type, season, episode)}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'silvia' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  if (j?.found !== true) return null;
  const u = j && typeof j.sources === 'object' ? j.sources.Vixsrc?.url : null;
  if (typeof u !== 'string' || !/^https?:\/\//.test(u)) return null;
  try { if (new URL(u).hostname === 'atlantic.bz') return null; } catch { return null; }
  return { url: u, server: 'Silvia' };
}

// Task 494 — Theia: GET lightspeed/v1/source (provider=light) → {playlist,
// subtitles[]} — the 4K lane. 404 {"error":"not_cached"} = per-title cache
// miss (a REAL answer, not an error — honest no-card like Amnesty 404).
// Subtitles are REAL WEBVTT (measured 34KB en) but referer-gated (403
// headerless) → each URL rides the addon /proxy with bz origin/referer
// injected (players fetch captions from our own origin — no header support
// needed, the exact wrap law of every card in this source).
async function resolveTheia(tmdbId, type, season, episode, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('type', type);
  q.set('tmdbId', String(tmdbId));
  q.set('provider', 'light');
  if (type === 'tv') {
    q.set('season', String(season || 1));
    q.set('episode', String(episode || 1));
  }
  const url = `${THEIA_BASE}/v1/source?${q.toString()}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'theia' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  if (typeof j?.playlist !== 'string' || !/^https?:\/\//.test(j.playlist)) return null;
  const subs = Array.isArray(j.subtitles)
    ? j.subtitles
      .filter(s => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url) && typeof s.language === 'string' && s.language)
      .map(s => ({ id: `th:${s.id ?? s.url}`.slice(0, 8), url: s.url, lang: s.language.toLowerCase() }))
    : [];
  return { url: j.playlist, server: 'Theia', subtitles: subs };
}

// ─── Task 494: AnimeGG (anime sub/dub lanes with REAL audioLang metadata) ───
// The site feeds AniList media objects; our requests are TMDB-shaped. A
// WRONG anilist id would ship wrong-title streams, so the mapping is a
// GUARDED exact-title search (Task 452 vidly doctrine): AniList SEARCH_MATCH
// candidates must normalized-exact-match the TMDB title against
// romaji/english/native (+ synonyms param below carries them upstream), and
// only season-1 requests map episodes (TMDB anime S1 = AniList absolute
// episode for the shows where the mapping is unambiguous; S≥2 carries the
// One Piece-class drift → the lane honestly skips rather than guesses).
// Fail-open everywhere: any mismatch/block → no animegg cards, TV lanes
// unaffected. 24h per-tmdb cache.
const ANILIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Task 616b: a null mapping is a TRANSIENT verdict (search throttle/timeout),
// not a title-owned fact — re-search after 5 minutes instead of pinning null
// for the positive-TTL's 24h (the kadar/animegg silent-skip class).
const ANILIST_NEG_TTL_MS = 5 * 60 * 1000;
const anilistCache = new Map(); // tmdbKey -> { media, at } — media null = known-no-match (negative cache)
function normTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
// Pure + unit-testable: a candidate matches ONLY when one of its own title
// faces normalized-equals the requested title. Never fuzzy, never partial.
function matchAnilistCandidate(cands, title) {
  const nt = normTitle(title);
  if (!nt) return null;
  return (Array.isArray(cands) ? cands : []).find(m => m && [m.romaji, m.english, m.native, ...(Array.isArray(m.synonyms) ? m.synonyms : [])]
    .some(t => normTitle(t) === nt)) || null;
}
async function anilistSearchAnime(title, fetcher, ctx) {
  // Task 605 FIX (owner ask carried in the Task-495 doctrine: "keep monitoring
  // AnimeGG — it activates automatically if AniList unblocks Render"): the
  // premise was WRONG — AniList was NEVER blocking our egress. The recurring
  // 400s (sandbox AND Render, the Task-495 ledger's every BLOCKED verdict)
  // were GraphQL SCHEMA validation errors: this query asked for `romaji`
  // `english` `native` DIRECTLY on Media, but the AniList schema carries them
  // under `Media.title { romaji english native }`. `Cannot query field
  // \"romaji\" on type \"Media\"` — a malformed request, not an IP block.
  // The query is corrected (titles nested) and the results FLATTENED back to
  // the shape every consumer already reads (matchAnilistCandidate's
  // m.romaji/m.english/m.native, resolveAnimegg's anilist.english/romaji/
  // native, the resolveAnilistForTmdb log face) — zero downstream changes.
  // Verified live: corrected query → 200 with Frieren (id 154587, idMal
  // 52991, TV, ep28) from bare node fetch.
  const query = 'query ($s:String){ Page(perPage:8){ media(search:$s, type:ANIME, sort:SEARCH_MATCH){ id idMal episodes format title { romaji english native } synonyms } } }';
  const r = await ftext('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Accept': 'application/json', 'Content-Type': 'application/json' },
    data: JSON.stringify({ query, variables: { s: String(title || '') } }),
    timeoutMs: 9000, fetcher, ctx, attempts: 1, tag: 'anilist',
  });
  if (!r.ok || !r.data || r.data[0] !== '{') return [];
  try {
    const media = JSON.parse(r.data)?.data?.Page?.media || [];
    return media.map((m) => ({
      ...m,
      romaji: m?.title?.romaji ?? null,
      english: m?.title?.english ?? null,
      native: m?.title?.native ?? null,
    }));
  } catch { return []; }
}
async function resolveAnilistForTmdb(id, type, season, preloaded, fetcher, ctx) {
  const key = `${id}:${type}:${season || 0}`;
  const hit = anilistCache.get(key);
  // Task 616b: a NULL verdict is NOT the same class of fact as a positive one.
  // The original law cached null for the SAME 24h TTL — so one transient
  // AniList throttle/timeout (search → []) pinned the mapping to null for a
  // full DAY and the consumers (animegg, kadar) silently skipped the title on
  // every resolve with zero logs (kadar's post-deploy probe measured exactly
  // that: count 0 durationMs 0, no console lines — the cache-hit path returns
  // before any log face). Positive mappings keep the 24h TTL (title-owned
  // fact); a null verdict now expires after ANILIST_NEG_TTL_MS so the next
  // resolve re-runs the search once the transient window passes.
  if (hit && Date.now() - hit.at < (hit.neg ? ANILIST_NEG_TTL_MS : ANILIST_CACHE_TTL_MS)) return hit.media;
  const title = String(preloaded?.title || '').trim();
  let media = null;
  try {
    if (title && type === 'tv' && (season || 1) === 1) {
      const cands = await anilistSearchAnime(title, fetcher, ctx);
      media = matchAnilistCandidate(cands, title);
      if (media) console.log(`[Atlantic] anilist match: ${media.id} "${media.romaji}" (${media.format}, ep${media.episodes ?? '?'})`);
      else console.log(`[Atlantic] anilist: no exact match for "${title}" (${cands.length} candidates) — animegg skipped`);
    }
  } catch (e) {
    console.log(`[Atlantic] anilist search failed (${e?.message || e}) — animegg skipped`);
    media = null;
  }
  anilistCache.set(key, { media, at: Date.now(), neg: !media });
  return media;
}

// lang: 'sub' | 'dub'. Response: {url(kind mp4), audioLang, quality,
// qualities, subtitles, audioTracks, expiresAt}. 404 = not cataloged.
const AUDIO_LANG_LABEL = { ja: 'Japanese', en: 'English' };
// Task 495 (owner: "keep monitoring AnimeGG — it activates automatically if
// AniList unblocks Render"): honest reachability instrument for the gate that
// holds the AnimeGG lane closed. Runs the SAME guarded POST the lane mapping
// uses (ftext, attempts:1) against graphql.anilist.co and classifies:
// reachable (parsed GraphQL media array) vs blocked (HTTP status / malformed).
// Served by /debug/anilist-gate; the recurring watcher records its verdicts.
async function anilistGateProbe(fetcher, ctx) {
  const t0 = Date.now();
  // Task 605 FIX: the probe query had the same malformed shape as the search
  // (romaji queried directly on Media → AniList answered 400 schema-error to
  // EVERY egress — the "gate blocked" readings in the Task-495 ledger were
  // this, not an IP block). Titles nested; the classification below only
  // needs j.data.Page.media to be an array, so the shape change is
  // transparent to it.
  const query = 'query ($s:String){ Page(perPage:5){ media(search:$s, type:ANIME){ id title { romaji } } } }';
  const r = await ftext('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Accept': 'application/json', 'Content-Type': 'application/json' },
    data: JSON.stringify({ query, variables: { s: 'Frieren' } }),
    timeoutMs: 9000, fetcher, ctx, attempts: 1, tag: 'anilist-gate',
  });
  const ms = Date.now() - t0;
  if (!r.ok) return { reachable: false, status: r.status || 0, ms };
  let j = null;
  try { j = JSON.parse(r.data); } catch { }
  const media = j?.data?.Page?.media;
  if (!Array.isArray(media)) return { reachable: false, status: r.status || 200, malformed: true, ms };
  return { reachable: true, candidates: media.length, sample: media[0]?.id ?? null, ms };
}

async function resolveAnimegg(anilist, episode, lang, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('anilistId', String(anilist.id));
  q.set('episode', String(episode || 1));
  q.set('lang', lang);
  if (anilist.idMal) q.set('malId', String(anilist.idMal));
  if (anilist.english) q.set('english', String(anilist.english));
  if (anilist.romaji) q.set('romaji', String(anilist.romaji));
  if (anilist.native) q.set('native', String(anilist.native));
  if (anilist.episodes) q.set('episodes', String(anilist.episodes));
  if (anilist.format) q.set('format', String(anilist.format));
  const url = `${ANIME_BASE}/animegg?${q.toString()}`;
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'animegg' });
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  if (j?.found !== true || typeof j.url !== 'string' || !/^https?:\/\//.test(j.url) || j.kind !== 'mp4') return null;
  return {
    url: j.url,
    audioLang: typeof j.audioLang === 'string' ? j.audioLang : (lang === 'dub' ? 'en' : 'ja'),
    quality: j.quality ?? null,
    subs: Array.isArray(j.subtitles) ? j.subtitles : [],
  };
}

// Task 592 — Vespera/shegu resolve (shape measured from the site's own player
// session; see the SHEGU_BASE block for the full evidence trail).
async function resolveShegu(id, type, season, episode, fetcher, ctx) {
  const path = type === 'tv'
    ? `/resolve/tv/${season || 1}/${episode || 1}/${id}`
    : `/resolve/movie/${id}`;
  const r = await ftext(`${SHEGU_BASE}${path}`, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'shegu' });
  // 403/503/502 are REAL answers (header gate / weather / per-title miss) —
  // returned as-is by ftext's law, mapped to an honest null here.
  if (!r.ok || !r.data || r.data[0] !== '{') return null;
  let j;
  try { j = JSON.parse(r.data); } catch { return null; }
  if (j?.found !== true || typeof j.url !== 'string' || !/^https?:\/\//.test(j.url)) return null;
  try { if (new URL(j.url).hostname === 'atlantic.bz') return null; } catch { return null; }
  return {
    url: j.url,
    server: 'Vespera',
    // fileName is REAL upstream data ("Dune.Part.Two.2024.REPACK.2160p...")
    // — kept for the log face only; the card quality comes from the MASTER's
    // own ladder (the site transcodes 2160p sources to 1080-top ladders).
    fileName: typeof j.fileName === 'string' ? j.fileName.slice(0, 120) : '',
  };
}

// ─── Task 495: Chione + Lyra — DASH lanes through the addon's HLS bridge ───
// Resolve shapes + the decoy law are documented in the header block above;
// the manifests are parsed/validated/served by src/nuvio/dashbridge.cjs and
// the /dashbridge/* routes in index.js. Everything here is resolve → validate
// → per-language card, the SAME only-add-if-it-validates law as every lane.
const CHIONE_BASE = 'https://dash.hls.lol';
const MBOX_BASE = 'https://stream.hls.lol';
// Task 592 — the Vespera lane (shegu) RELOCATED upstream: stream.hls.lol/shegu
// answered 503 disabled at Task 494; live again 2026-11-18 at shegu.hls.lol
// with a NEW shape captured from the site's own player session:
//   movie: GET /resolve/movie/<tmdb>  → {found, tmdbId, type, title, fileName, url}
//   tv:    GET /resolve/tv/<season>/<episode>/<tmdb>  (503 "unavailable" = the
//          honest per-title miss, same class as Amnesty 404)
// The token master (shegu.hls.lol/m/<tok>.m3u8) parses to a REAL ladder
// (2592x1080 BANDWIDTH 3.4Mbps + ENG 5.1 AAC and EC3 audio groups — Dune 2
// measured: child 200 with 961 real segments, init ftyp 783B, first chunk
// moof 273KB, Range 206 — REAL BYTES from DATACENTER egress, the FIRST
// Atlantic lane the anti-VPN wall does not hold). Header law measured:
// UA+Origin+Referer alone → 403 forbidden; the FULL browser set (Accept,
// Accept-Language, Sec-Fetch-*) → 200 8/8 — the scraper HEADERS already carry
// it, and the /proxy's isAtlanticPayload set (hls.lol + totallyacdn.cc both
// match) injects the same set at play time, so the wrapArtemis ship works.
const SHEGU_BASE = 'https://shegu.hls.lol';
// Per-server track cap (deadline law): original face first, then dubs, then
// hardsub faces, each group quality-descending. Measured rosters: Iron Man
// Chione 4 / GoT Chione 7 / Frieren Lyra 8 — the cap keeps the mpd+probe
// rounds inside the shared 10.5s deadline at full parallelism.
const DASH_TRACK_CAP = 5;

// Pure + unit-pinned: which tracks ship, in which order (kind:"dash" only —
// other kinds are unmeasured and never guessed; original → dub → sub rank).
function dashTrackPick(tracks) {
  const rank = (t) => (t?.mode === 'original' ? 0 : t?.mode === 'dub' ? 1 : 2);
  const qv = (t) => { const m = /(\d{3,4})/.exec(String(t?.quality || '')); return m ? -parseInt(m[1], 10) : 0; };
  return (Array.isArray(tracks) ? tracks : [])
    .filter(t => t && t.kind === 'dash' && /^https?:\/\//.test(String(t.url || '')) && typeof t.lang === 'string')
    .sort((a, b) => rank(a) - rank(b) || qv(a) - qv(b))
    .slice(0, DASH_TRACK_CAP);
}

// The card's language face mirrors the SITE'S OWN labels verbatim
// ("Original Audio" / "French dub" / "Hindi dub" / "Arabic sub"), with the
// one addon-law touch: mode "sub" is labeled hardsub (it is a hardsubbed
// video face — the burned-sub language, original audio underneath). The
// Task 493 formatter parses these language tokens out of titles — no
// hardcoded audio anywhere.
const DASH_CODE_NAME = { ja: 'Japanese', en: 'English', fr: 'French', hi: 'Hindi', ru: 'Russian', id: 'Indonesian', tl: 'Tagalog', ar: 'Arabic', ko: 'Korean', es: 'Spanish', pt: 'Portuguese', de: 'German', ta: 'Tamil', te: 'Telugu', th: 'Thai', vi: 'Vietnamese', tr: 'Turkish' };
function dashTrackTitle(server, track, plan) {
  const raw = String(track.lang || '').trim();
  const m = /^(.*?)\s*(?:\b(dub|sub)\b)?\s*$/i.exec(raw);
  let name = (m?.[1] || raw).trim() || 'Unknown';
  const suffix = (m?.[2] || '').toLowerCase();
  const q = plan?.videoReps?.[0]?.height ? qualityLabel(plan.videoReps[0].height) : String(track.quality || 'Auto');
  if (track.mode === 'dub' || suffix === 'dub') return `${server} — ${q} · ${name} dub`;
  if (track.mode === 'sub' || suffix === 'sub') return `${server} — ${q} · ${name} hardsub`;
  // original: the MPD's own audio lang attr is the REAL face (measured
  // lang="jpn" on Frieren original, "und" on movie originals — the
  // parenthetical only when the manifest actually says).
  const codeName = plan?.audioLang ? DASH_CODE_NAME[plan.audioLang] : null;
  return `${server} — ${q} · Original${codeName ? ` (${codeName} audio)` : ''}`;
}

async function resolveChione(id, type, season, episode, title, year, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('type', type);
  q.set('tmdbId', String(id));
  if (title) q.set('title', String(title));
  if (year) q.set('year', String(year));
  if (type === 'tv') { q.set('season', String(season ?? 1)); q.set('episode', String(episode ?? 1)); }
  const url = `${CHIONE_BASE}/resolve?${q.toString()}`;
  let r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: 'chione' });
  // Measured CF flap: the resolve gateway answers bare 502/504 bad-gateway
  // pages per-request (never a real per-title answer — 200s return tracks
  // seconds later). One bounded retry on exactly those two statuses; every
  // other status is a REAL answer and stays untried (ftext law).
  if (r.status === 502 || r.status === 504) {
    await new Promise(rr => setTimeout(rr, 400));
    r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: 'chione-retry' });
  }
  if (!r.ok || !r.data || r.data[0] !== '{') return { tracks: [] };
  try {
    const j = JSON.parse(r.data);
    return { tracks: Array.isArray(j?.tracks) ? j.tracks : [] };
  } catch { return { tracks: [] }; }
}

async function resolveLyra(id, type, season, episode, fetcher, ctx) {
  const q = new URLSearchParams();
  q.set('tmdbId', String(id));
  q.set('type', type);
  if (type === 'tv') { q.set('seasonId', String(season ?? 1)); q.set('episodeId', String(episode ?? 1)); }
  const url = `${MBOX_BASE}/mbox?${q.toString()}`;
  let r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: 'lyra' });
  if (r.status === 502 || r.status === 504) {
    await new Promise(rr => setTimeout(rr, 400));
    r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 1, tag: 'lyra-retry' });
  }
  if (!r.ok || !r.data || r.data[0] !== '{') return { tracks: [], subtitles: [] };
  try {
    const j = JSON.parse(r.data);
    return {
      tracks: Array.isArray(j?.tracks) ? j.tracks : [],
      subtitles: Array.isArray(j?.subtitles) ? j.subtitles : [],
    };
  } catch { return { tracks: [], subtitles: [] }; }
}

// Build the per-language cards for one dash lane: parallel mpd-fetch →
// guarded parse (the decoy host law fires INSIDE parseDASH) → init+chunk
// magic probe → plan stash → self-hosted master card. Runs INSIDE the
// getStreams closures (needs wrapPlainProxy + the streams/seen sets).
// Task 592 — pure + unit-pinned: unwrap an mbox/mpd track URL into the direct
// CloudFront signed URL. q = b64url JSON {d, p, s, k, e}:
//   d = the CDN resource prefix, p = the CloudFront Policy (b64), s = the
//   Signature (CloudFront URL-safe alphabet, used AS-IS — measured),
//   k = the Key-Pair-Id. Returns { mpdUrl, cfAuth, decoy, host }:
//   mpdUrl = '<d>/index.mpd?<auth>' (the measured real-manifest location),
//   decoy = true when the payload's d-host is NOT in the dash allowlist
//   (schooling.cfd hm-decoy class) — the caller refuses before any fetch.
function unwrapMboxPayload(url) {
  const out = { mpdUrl: String(url || ''), cfAuth: '', decoy: false, host: '' };
  let qj = null;
  try {
    const qRaw = new URL(out.mpdUrl).searchParams.get('q');
    if (qRaw) {
      let b64 = qRaw.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      qj = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    }
  } catch { qj = null; }
  if (!qj || typeof qj.d !== 'string' || !qj.p || !qj.s || !qj.k) return out; // not an unwrap-shape payload
  try { out.host = new URL(qj.d).hostname.toLowerCase(); } catch { out.host = ''; }
  if (!dash.dashHostAllowed(out.host)) { out.decoy = true; return out; }
  out.cfAuth = `Policy=${encodeURIComponent(String(qj.p))}&Signature=${encodeURIComponent(String(qj.s))}&Key-Pair-Id=${encodeURIComponent(String(qj.k))}`;
  out.mpdUrl = `${qj.d.replace(/\/+$/, '')}/index.mpd?${out.cfAuth}`;
  return out;
}

async function buildDashLaneCards(serverName, tracks, subtitles, h) {
  const chosen = dashTrackPick(tracks);
  if (!chosen.length) return { cards: 0, decoy: false };
  let decoy = false;
  const wrappedSubs = (Array.isArray(subtitles) ? subtitles : [])
    .filter(s => s && /^https?:\/\//.test(String(s.url || '')))
    .slice(0, 8)
    .map(s => ({ id: `${serverName.toLowerCase()}:${String(s.lang || s.label || '').slice(0, 24)}`, url: h.wrapPlainProxy(s.url), lang: String(s.lang || '').slice(0, 24) }));
  const verdicts = await Promise.all(chosen.map(async (t) => {
    try {
      // Task 592 — CloudFront unwrap (pure helper, unit-pinned): the wrapper
      // (mbox/mpd) IP-gates datacenter egresses to the Tik decoy JSON, but
      // the CDN itself is signature-gated ONLY (no IP condition in the
      // measured policy) — fetching <d>/index.mpd DIRECTLY with the
      // payload's own Policy/Signature/Key-Pair-Id works from our egress
      // (verified end-to-end: MPD 200 61.8KB, init ftyp, chunks styp
      // 1.7-2.3MB). Decoy payloads (schooling.cfd d-host) are refused
      // BEFORE any fetch — the decoy law survives intact, the re-resolve
      // logic still fires. Non-unwrap URLs (chione index.mpd) ride the
      // original path unchanged.
      const unwrapped = unwrapMboxPayload(String(t.url || ''));
      const mpdUrl = unwrapped.mpdUrl;
      const cfAuth = unwrapped.cfAuth;
      if (unwrapped.decoy) return { t, plan: null, decoy: true };
      const r = await ftext(mpdUrl, { headers: HEADERS, fetcher: h.fetcher, ctx: h.ctx, attempts: 2, tag: `${serverName.toLowerCase()}-mpd`, timeoutMs: 8000 });
      if (!r.ok || !r.data || r.data[0] !== '<') return { t, plan: null, decoy: false };
      const parsed = dash.parseDASH(r.data, mpdUrl);
      if (parsed.error === 'decoy-host') return { t, plan: null, decoy: true };
      if (!parsed.plan) return { t, plan: null, decoy: false };
      if (cfAuth) parsed.plan.cfAuth = cfAuth; // init+segments authenticate (dashUpstreamUrl appends)
      const ok = await dash.probeDashStart(parsed.plan, parsed.plan.videoReps[0].id);
      if (!ok) return { t, plan: null, decoy: false };
      return { t, plan: parsed.plan, decoy: false };
    } catch { return { t, plan: null, decoy: false }; }
  }));
  for (const v of verdicts) {
    if (v.decoy) decoy = true;
    if (!v.plan) continue;
    const ref = dash.stashDashPlan(v.plan);
    const tok = dash.encodePayload({ r: ref });
    const title = dashTrackTitle(serverName, v.t, v.plan);
    const q = v.plan.videoReps[0].height ? qualityLabel(v.plan.videoReps[0].height) : String(v.t.quality || 'Auto');
    const url = `${h.selfOrigin}/dashbridge/master/${encodeURIComponent(tok)}`;
    if (h.seen.has(url)) continue;
    h.seen.add(url);
    const card = { url, quality: q, title, name: 'Atlantic' };
    // Task 495: NO headers field — the /dashbridge routes are self-hosted
    // public HLS (CORS *, server-injected upstream headers). A card-level
    // Referer/Origin would trip NuvioExtractor's "HLS + Referer → /proxy"
    // law and double-wrap our own route inside /proxy, which then refuses
    // the self-target (measured locally: every dash card wrapped → dead).
    // Direct play is the whole point of the bridge.
    if (wrappedSubs.length) card.subtitles = wrappedSubs;
    h.streams.push(card);
  }
  const dashHs = [...new Set(verdicts.filter(v => v.plan).map(v => v.plan.videoReps[0]?.height).filter(Boolean))].sort((a, b) => b - a);
  console.log(`[Atlantic] ${serverName.toLowerCase()}: ${verdicts.filter(v => v.plan).length}/${chosen.length} tracks bridged${decoy ? ' (decoy faces seen + refused)' : ''} heights=[${dashHs.join(',')}] +${Date.now() - h.t0}ms`);
  return { cards: verdicts.filter(v => v.plan).length, decoy };
}

// ─── Master playlist parsing ───
// Returns { variants:[{h, bw, codecs, uri}], audioTracks:[names], separateAudio }
function parseMaster(text) {
  const lines = String(text || '').split('\n');
  const variants = [];
  const audioTracks = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (L.startsWith('#EXT-X-MEDIA:')) {
      if (/TYPE=AUDIO/.test(L)) {
        const name = /NAME="([^"]*)"/.exec(L)?.[1];
        if (name) audioTracks.push(name);
      }
      continue;
    }
    if (L.startsWith('#EXT-X-STREAM-INF:')) {
      const res = /RESOLUTION=(\d+)x(\d+)/.exec(L);
      const bw = /BANDWIDTH=(\d+)/.exec(L);
      const codecs = /CODECS="([^"]*)"/.exec(L)?.[1] || '';
      let uri = '';
      for (let k = i + 1; k < lines.length; k++) {
        if (lines[k].trim() && !lines[k].startsWith('#')) { uri = lines[k].trim(); break; }
      }
      if (uri) variants.push({ h: res ? parseInt(res[2], 10) : 0, bw: bw ? parseInt(bw[1], 10) : 0, codecs, uri });
    }
  }
  return {
    variants: variants.sort((a, b) => b.h - a.h || b.bw - a.bw),
    audioTracks,
    separateAudio: audioTracks.length > 0,
  };
}

// Muxed check: every variant declares an audio codec inside CODECS (Nova style:
// "mp4a.40.2,avc1.640028") → children carry their own audio → per-variant
// cards are safe. Separated-audio masters (AUDIO="audio" group, video-only
// children — verified: Orbit init segments carry a video trak only) MUST ship
// as the master so players keep the audio-group context.
function isMuxedVariants(parsed) {
  if (parsed.separateAudio) return false;
  if (parsed.variants.length === 0) return false;
  return parsed.variants.every(v => /mp4a|ac-3|ec-3|opus|vorbis/i.test(v.codecs));
}

// ─── Live validation ("only add if it works") ───
// Upstream serves decoy/stub manifests in some windows (verified live: the
// Aphrodite Dune2 payload returned a 345-byte 8-segment TS stub whose
// root-relative segment URLs 400 — unplayable on the real site too). Cards are
// shipped ONLY when the exact bytes players will need validate.

// A child/variant playlist must be an m3u8 with at least one playable line.
// Task 146: the upstream now serves a PLACEHOLDER stream through perfectly
// valid master+child playlists — measured live on Infinity Castle AND Dune 2:
// every card's tree resolved 200 #EXTM3U but every segment sat at
//   https://atlantic.st/test-video/seg_NNN.ts
// (480 × 8.33s segments, 60:02 total — the "disable Warp VPN" splash the user
// screenshotted). Structural checks pass; only the segment URL betrays it.
// Reject a child whose segments (a) live under a /test-video/ path or
// (b) point at the atlantic.st site origin instead of a real CDN —
// placeholders self-host on the site origin, real media never does.
// Task 287: the splash ROTATED again — the decayed-tree class now serves
//   https://atlantic.st/edge-<hex>/a11/seg_v720_000.ts
// (real FFmpeg TS bytes — the "don't use Cloudflare VPN / Brave browser" ad
// the user reports), through an OTHERWISE-VALID totallyacdn payload child.
// The old first-segment-only check missed two things: (1) the /edge-<hex>/
// path class, (2) trees where a LATER segment line is the splash. The scan
// now covers every segment line and the /edge-<hex>/ path pattern.
function treeHasPlaceholderSegments(body, baseUrl) {
  const lines = String(body || '').split('\n');
  for (const raw of lines) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    let abs = l;
    if (!/^https?:\/\//i.test(abs)) {
      try { abs = new URL(l, baseUrl || undefined).href; } catch { continue; }
    }
    if (isPlaceholderSegmentUrl(abs)) return true;
  }
  return false;
}

async function validatePlaylistChild(url, fetcher, ctx) {
  const r = await ftext(url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'child' });
  if (!r.ok) return false;
  if (!r.data.startsWith('#EXTM3U')) return false;
  // Task 287: full-tree scan BEFORE stashing — a stashed body must never be
  // the splash (the proxy serves it verbatim on the play-time cache hit).
  if (treeHasPlaceholderSegments(r.data, url)) return false;
  const segLine = r.data.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
  if (!segLine) return false;
  // Task 583 (owner: 'all streams are showing the same error all time vpn and
  // cloudflare'): the CURRENT splash class is a REAL-CONTENT-SHAPED tree —
  // valid master + valid child + REAL TS segments (the 'disable Warp VPN /
  // classroom.best' ad rendered as video) served to datacenter egresses. The
  // placeholder scans cannot see it (legit hosts, no /edge-<hex>/ paths,
  // mpegts magic passes) and the owner played the ad end-to-end. The one
  // measured fingerprint that cannot lie: the ad is a STATIC frame loop —
  // segments measured 96-107 Kbps at 10.01s across hosts (schooling.cfd decoy
  // AND totallyacdn.cc multicdn) while real content is Mbps-class (the 480p
  // ladder floor measured Task 494 ≈ 500-800 Kbps; the vidbox 4K face 15.3
  // Mbps). Content verdict on the first segment: Content-Range total ÷ the
  // child's first EXTINF. Fail-open (probe blip/unknown total → not splash —
  // never break a real card on a probe failure).
  if (await childIsSplash(r.data, url, fetcher, ctx)) {
    console.log(`[Atlantic] child splash verdict: static-ad bitrate tree — refusing ${url.slice(0, 80)}`);
    return false;
  }
  stashValidatedBody(url, r.data); // Task 153: hand the validated body to /proxy
  return true;
}

// Task 146 placeholder-segment detector — shared by the flat-playlist paths.
// The aphrodite/flat trees serve a real-TS placeholder (magic probe PASSES):
// only the URL betrays it (atlantic.st origin, /test-video/ path).
// Task 287: /edge-<hex>/ added — the current splash path class.
function isPlaceholderSegmentUrl(u) {
  if (!u) return true;
  if (/\/test-video\//i.test(u)) return true;
  if (/\/edge-[0-9a-f]{6,}\//i.test(u)) return true;
  try {
    const h = new URL(u).hostname.toLowerCase();
    if (/(^|\.)atlantic\.st$/i.test(h)) return true;
  } catch { return true; }
  return false;
}

// First bytes of a media segment — TS sync byte or fMP4 box magic. Bare fetch
// with a Range + body-cancel (NOT the addon Fetcher: it buffers the whole body,
// and a Range-hostile CDN would mean a full multi-MB segment download).
// Task 583: ALSO reads Content-Range's total so ONE probe returns both the
// magic verdict and the FULL segment size (the splash verdict's numerator) —
// no second request. total=0 when the CDN omits Content-Range (fail-open:
// the splash verdict needs a KNOWN total, never guesses from a range length).
async function probeSegmentInfo(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), MASTER_TIMEOUT_MS);
  try {
    // Task 390 (audit-cf-run1: nuvio-bare-fetch-tier atlantic): this raw leg skipped the module
    // fetcher AND egress policy — guardedProbeFetch now; EGRESS_PRIVATE → catch → false (dead probe).
    const res = await guardedProbeFetch(url, { headers: { ...HEADERS, Range: 'bytes=0-4095' }, signal: ac.signal });
    if (!res.ok && res.status !== 206) return { magic: false, total: 0 };
    let total = 0;
    try {
      const cr = res.headers?.get?.('content-range') || '';
      const m = /\/(\d+)\s*$/.exec(String(cr));
      if (m) total = parseInt(m[1], 10) || 0;
    } catch { /* header absent → total 0 → fail-open */ }
    const reader = res.body.getReader();
    const { value } = await reader.read();
    try { await reader.cancel(); } catch { /* already closed */ }
    if (!value || value.length < 4) return { magic: false, total };
    let magic = false;
    if (value[0] === 0x47 && value[188] === 0x47) magic = true; // MPEG-TS
    // Task 607 FIX: the mp4 box check was DEAD since Task 386 — `value` is a
    // plain Uint8Array (undici body reader chunk), and TypedArray.prototype
    // .toString() IGNORES the encoding argument (Array.prototype.toString:
    // comma-joined numbers — measured live: subarray(4,8).toString('latin1')
    // === '102,116,121,112', never 'ftyp'). Every ftyp/styp/moov probe has
    // answered magic:false since — the animegg mp4 faces (and any other mp4
    // payload this probe gates) could never ship even when the payload
    // answered 206 video/mp4 with a perfect ftyp header (measured end-to-end
    // this task). Buffer.from(uint8array) copies; Buffer.toString decodes.
    else { const m4 = Buffer.from(value.subarray(4, 8)).toString('latin1'); magic = m4 === 'ftyp' || m4 === 'styp' || m4 === 'moov'; } // fMP4/MP4
    return { magic, total };
  } catch { return { magic: false, total: 0 }; } finally { clearTimeout(timer); }
}

// Task 583 — the splash-class content verdict (pure + unit-pinned).
// Measured fingerprint (2026-11-16, The Dog Stars tmdb 1384216): the ad tree's
// segments run 96-107 Kbps at 10.01s on BOTH splash hosts (schooling.cfd
// hm-decoy AND totallyacdn.cc multicdn), whole tree (seg #0 → #600 uniform),
// while real content is Mbps-class (Task 494's 480p-1080p ladders; the
// vidbox 4K face 15.3 Mbps). A static ad cannot exceed ~400 Kbps and real
// video never falls below it — the threshold has 4× margin on both sides.
// total <= 0 (unknown Content-Range) → NOT splash (fail-open law).
// Task 592 (owner: 'make Atlantic work — here is one of the streams playable'):
// the first-segment-only probe FALSE-POSITIVED the new REAL shegu lane (its
// real child opens at 214 Kbps — a quiet scene of the same 1080p HEVC ladder
// whose master declares BANDWIDTH 3.4Mbps). The measured splash law is
// UNIFORMITY (the ad tree is one static frame loop, seg #0 → #600 identical),
// so the verdict now probes up to THREE spread segments (first / middle /
// last) and classifies splash only when EVERY probed segment is sub-400 Kbps
// with magic; ANY ≥400 Kbps segment is real content. Probe failures and
// unknown totals stay fail-open (never refuse a real card on a blip).
const SPLASH_KBPS = 400;
function isSplashBitrate(totalBytes, durationSec) {
  const total = Number(totalBytes) || 0;
  const dur = Number(durationSec) || 0;
  if (total <= 0 || dur <= 0) return false;
  return (total * 8) / dur / 1000 < SPLASH_KBPS;
}

// Shared multi-segment splash classifier (Task 592): body → EXTINF+URL pairs,
// probe first/middle/last, splash iff every probed segment is sub-splash.
function collectSegmentPairs(body) {
  const lines = String(body || '').split('\n');
  const durs = [];
  const segs = [];
  for (const raw of lines) {
    const t = raw.trim();
    if (!t || t.startsWith('#')) {
      const m = /^#EXTINF:\s*([\d.]+)/.exec(t);
      if (m) durs.push(parseFloat(m[1]) || 0);
      continue;
    }
    segs.push({ url: t, dur: durs.length ? durs[durs.length - 1] : 0 });
  }
  return segs;
}
async function childIsSplash(body, baseUrl, _fetcher, _ctx) {
  try {
    const segs = collectSegmentPairs(body);
    if (!segs.length) return false;
    const picks = [0, Math.floor(segs.length / 2), segs.length - 1]
      .filter((v, i, a) => a.indexOf(v) === i && segs[v] && segs[v].dur > 0);
    const probeOne = async (idx) => {
      let segUrl = segs[idx].url;
      if (!/^https?:\/\//i.test(segUrl)) {
        try { segUrl = new URL(segUrl, baseUrl || undefined).href; } catch { return null; }
      }
      if (isPlaceholderSegmentUrl(segUrl)) return null; // placeholder paths gate elsewhere
      const info = await probeSegmentInfo(segUrl);
      if (!info.magic) return null; // probe blip → fail-open (skip)
      if (info.total <= 0 || segs[idx].dur <= 0) return null; // unknown → fail-open
      return (info.total * 8) / segs[idx].dur / 1000;
    };
    // First segment decides the fast path: ≥400 Kbps = real content, done
    // (one probe, the old latency). Sub-400 → the uniformity check: the
    // remaining spread probes run IN PARALLEL (deadline law — serial probes
    // pushed the shegu verdict to the deadline edge locally).
    // Verdict = MEDIAN of the probed kbps (Task 592, distribution-measured):
    // shegu's REAL tree runs median 3080 Kbps (99% ≥1000, one quiet 214
    // opener) while the mixed ad class (silvia's route.transcode.cfd child,
    // 2504 segs measured 37-265 Kbps with rare 1369 spikes) and the uniform
    // Task-583 ad tree (96-107 Kbps #0→#600) both sit median-sub-400. Any-
    // one-high-pass was measured too lenient (it shipped the mixed ad); the
    // median keeps real varying trees and refuses both ad classes.
    const first = await probeOne(picks[0]);
    if (first === null) return false;
    if (first >= SPLASH_KBPS) return false;
    const rest = await Promise.all(picks.slice(1).map(probeOne));
    const probed = [first, ...rest.filter(v => v !== null)].sort((a, b) => a - b);
    if (!probed.length) return false;
    const median = probed[Math.floor(probed.length / 2)];
    return median < SPLASH_KBPS;
  } catch { return false; } // fail-open
}

// Task 583 — shared flat-media-playlist validation: placeholder scans + magic
// probe + the splash content verdict, ONE law for every lane's flat branch
// (the old per-branch segOk triples drifted once already). Fail-open on the
// probe/deadline: a missing verdict never refuses a card by itself.
async function flatSegmentVerdict(flatBody, baseUrl) {
  const body = String(flatBody || '');
  if (!body) return { ok: false, why: 'empty' };
  if (treeHasPlaceholderSegments(body, baseUrl)) return { ok: false, why: 'placeholder-tree' };
  const firstSeg = body.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
  let segUrl = null;
  try { if (firstSeg) segUrl = new URL(firstSeg, baseUrl || undefined).href; } catch { segUrl = null; }
  if (!segUrl || isPlaceholderSegmentUrl(segUrl)) return { ok: false, why: 'placeholder-seg' };
  const info = await probeSegmentInfo(segUrl);
  if (!info || !info.magic) return { ok: false, why: 'magic' };
  // Task 592: the content verdict rides the SAME multi-segment classifier as
  // the variant-child path (uniformity law) — one splash law everywhere.
  if (await childIsSplash(body, baseUrl)) {
    const durM = /#EXTINF:\s*([\d.]+)/.exec(body);
    const dur = durM ? parseFloat(durM[1]) : 0;
    return { ok: false, why: 'splash', kbps: dur > 0 ? Math.round((info.total * 8) / dur / 1000) : undefined };
  }
  return { ok: true, why: 'ok' };
}

function qualityLabel(h) {
  if (h >= 2160) return '2160p';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  if (h > 0) return `${h}p`;
  return 'Auto';
}

// Task 494 — shared card assembly for the new plain lanes (Moscow/Silvia/
// Theia). Byte-for-byte the SAME validation law as the helios/vidbox/
// amnesty blocks: separate-audio (or non-muxed) masters ship ONE master
// card (children are video-only renditions there — bare variant URLs would
// be silent), muxed ladders ship per-variant cards (top 4, per-height best
// bandwidth), flat media playlists (no #EXT-X-STREAM-INF, Task 71 class)
// validate the whole tree for placeholders + first segment by magic bytes.
async function assemblePlainMasterCards(m, { push, withDeadline, fetcher, ctx, t0, label }) {
  if (!m || !m.parsed) return;
  const { variants, audioTracks, separateAudio } = m.parsed;
  if (variants.length > 0) {
    const maxH = variants[0].h;
    // Task 626: one roster line per master round — the per-lane height face
    // (up to 4K) becomes visible in every debug probe instead of only inside
    // the card titles, so a missing 4K is diagnosable upstream-vs-us.
    const rosterHs = [...new Set(variants.map(v => v.h).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
    console.log(`[Atlantic] ${label} roster heights=[${rosterHs.join(',')}] audio=${audioTracks.length}`);
    const audioNote = audioTracks.length > 1
      ? `, ${audioTracks.length} audio tracks (player audio menu)`
      : (audioTracks.length === 1 ? ', 1 audio track' : '');
    if (separateAudio || !isMuxedVariants(m.parsed)) {
      const topChildOk = variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false;
      console.log(`[Atlantic] ${label} top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
      if (topChildOk) {
        push(m.url, qualityLabel(maxH), `${m.server} — Auto (up to ${qualityLabel(maxH)})${audioNote}`);
      }
    } else {
      const perH = new Map();
      for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
      const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
      const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
      top.forEach((v, i) => {
        if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${m.server} — ${qualityLabel(v.h)}`);
      });
    }
  } else if (/#EXTINF/.test(m.flatBody || m.body || '')) {
    const flatBody = m.flatBody || m.body || '';
    const segV = await withDeadline(flatSegmentVerdict(flatBody, m.url));
    const segOk = !!segV?.ok;
    console.log(`[Atlantic] ${label} media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
    if (segOk) {
      push(m.url, 'Auto', `${m.server} — Auto`);
    }
  }
}

// ─── TMDB fallback (wrapper normally preloads title/year/imdbId) ───
async function getTmdbMeta(tmdbId, mediaType, fetcher, ctx) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const key = process.env.TMDB_API_KEY || '439c478a771f35c05022f9feabcca01c';
  const r = await ftext(`https://api.themoviedb.org/3/${type}/${tmdbId}?api_key=${key}&append_to_response=external_ids`, {
    timeoutMs: 8000, fetcher, ctx, attempts: 2, tag: 'tmdb',
  });
  if (!r.ok) return null;
  try {
    const j = JSON.parse(r.data);
    return {
      title: (type === 'tv' ? j.name : j.title) || '',
      year: ((type === 'tv' ? j.first_air_date : j.release_date) || '').slice(0, 4),
      imdbId: j.external_ids?.imdb_id || '',
    };
  } catch { return null; }
}

// ─── Main ───
// getStreams(tmdbId, mediaType, season, episode, preloaded)
// preloaded: { title, year, imdbId, hostUrl, fetcher, ctx }
//   - hostUrl: enables /proxy-wrapped sub URLs (unused since Task 55 — kept
//     for wrapper compatibility)
//   - fetcher + ctx: route all upstream GETs through the addon Fetcher
//     (Task 55 — kills the Render bare-fetch DNS-stall class in-budget)
// Returns nuvio stream objects for buildStreamResults. Cards carry NO
// subtitles field — StreamResolver merges the unified granite+natsuki set
// (the SAME providers the site uses) into every source's cards.
// Task 596 — the pal.hls.lol Fs embed service (title+year search; the site
// logs "server: asking pal.hls.lol for the embed"). Returns master-URL
// candidates in the same shape the other lane resolvers hand their chains.
// TV rides seasonId/episodeId params (the bundle's own query build).
async function resolveFsEmbed(type, season, episode, title, year, fetcher, ctx) {
  const t = String(title || '').trim();
  const y = String(year || '').trim();
  if (!t || !y) return [];
  const qs = new URLSearchParams({ title: t, year: y, type });
  if (type === 'tv') {
    qs.set('seasonId', String(season || 1));
    qs.set('episodeId', String(episode || 1));
  }
  const r = await ftext(`${PAL_FS_BASE}/fs/embed?${qs.toString()}`, { headers: HEADERS, fetcher, ctx, attempts: 2, timeoutMs: RESOLVE_TIMEOUT_MS, tag: 'fs-embed' });
  if (!r.ok || !r.data) return [];
  let j = null;
  try { j = JSON.parse(r.data); } catch { return []; }
  if (!j || j.found !== true || !Array.isArray(j.embeds)) return [];
  // FileSuN only — the measured family (VOE/Dood are JS-attested; blind
  // shipping is against the Task-60 law).
  const fs = j.embeds.find(e => e && /embedsun\.cc/i.test(String(e.url || '')));
  if (!fs) return [];
  const page = await ftext(String(fs.url), { headers: HEADERS, fetcher, ctx, attempts: 2, timeoutMs: RESOLVE_TIMEOUT_MS, tag: 'fs-page' });
  if (!page.ok || !page.data) return [];
  const masters = [...page.data.matchAll(/https?:\/\/[^'"\s\\]+master\.m3u8[^'"\s\\]*/g)].map(m => m[0]);
  return [...new Set(masters)].slice(0, 2).map(u => ({ server: 'Fs', url: u }));
}

async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  try {
    const type = mediaType === 'tv' ? 'tv' : 'movie';
    const id = parseInt(tmdbId, 10);
    if (!id) return [];

    const fetcher = preloaded?.fetcher || null;
    const ctx = preloaded?.ctx || null;

    let imdbId = preloaded?.imdbId || '';
    if (!imdbId) {
      const meta = await getTmdbMeta(id, type, fetcher, ctx);
      if (meta?.imdbId) imdbId = meta.imdbId;
    }

    // Task 55: SHARED DEADLINE. Everything is raced against it so this
    // function always RETURNS (with whatever validated in time) instead of
    // being truncated by the resolver's client budget with zero cards.
    const DEADLINE_MS = Math.max(4000, parseInt(process.env.ATLANTIC_DEADLINE_MS, 10) || 12000);
    const t0 = Date.now();
    const remainingMs = () => DEADLINE_MS - (Date.now() - t0);
    const withDeadline = (p) => Promise.race([
      p.catch(() => null),
      new Promise(r => setTimeout(() => r(null), Math.max(250, remainingMs()))),
    ]);

    const timed = (label, v) => {
      const desc = v === null || v === undefined ? 'null'
        : Array.isArray(v) ? `${v.length} items`
        : (v && v.kind) ? v.kind : 'ok';
      console.log(`[Atlantic] ${label}: ${desc} +${Date.now() - t0}ms`);
      return v;
    };

    // Task 495 (production-measured): the dash-lane builds must START at t0 —
    // v1.9.297's assembly-phase placement measured bridging landing at
    // +10.56s on Render, a hair past the shared 10.5s deadline (the cards
    // validated but missed the return). SELF_ORIGIN/streams/seen/
    // wrapPlainProxy therefore live HERE, and the Chione/Lyra chains build
    // their cards in parallel with the other lanes' chains.
    const SELF_ORIGIN = String(preloaded?.hostUrl || '').replace(/\/+$/, '');
    const streams = [];
    const seen = new Set();
    const wrapPlainProxy = (u) => {
      if (!SELF_ORIGIN || !u) return u;
      return `${SELF_ORIGIN}/proxy?url=${encodeURIComponent(u)}` +
        `&origin=${encodeURIComponent(ATLANTIC_ORIGIN)}` +
        `&referer=${encodeURIComponent(`${ATLANTIC_ORIGIN}/`)}`;
    };
    const dashLaneH = { selfOrigin: SELF_ORIGIN, wrapPlainProxy, streams, seen, fetcher, ctx, t0 };

    // — Helios (Task 86, replaces Artemis/stellar): plain /helios GET →
    //   nesterov-decrypted candidate masters, tried in order until one parses —
    const heliosChain = (async () => {
      const candidates = await resolveHelios(id, type, season, episode, fetcher, ctx);
      for (const a of candidates) {
        const mh = await fetchMasterHealed(a.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'helios-master' });
        const r = mh.r;
        if (r.ok && r.data.startsWith('#EXTM3U')) {
          stashValidatedBody(mh.url, r.data); // Task 153: validation→play master handoff
          // flatBody: raw master kept for the Task 71 flat-media-playlist branch
          return { ...a, url: mh.url, parsed: parseMaster(r.data), masterOk: true, flatBody: r.data };
        }
        console.log(`[Atlantic] helios master failed (${r ? r.status : 'no-response'}) for ${a.server} — trying next candidate`);
      }
      // Master fetch failed from OUR IP. Task 60: the old "advisory" card
      // (direct + requestHeaders) is now known-broken — headerless player
      // requests get 302'd to a YouTube trailer by the payload workers (iOS
      // never sends custom headers), so an advisory card = stuck-on-loading.
      // When the resolve passes, the parsed branch above ships a fully-
      // validated /proxy-wrapped card instead. Drop honestly otherwise.
      if (candidates.length > 0) console.log(`[Atlantic] helios: all ${candidates.length} candidates failed master validation — dropping (no advisory)`);
      return null;
    })();

    // — Aphrodite: gate-signed resolve → master parse, deadline-raced —
    const aphroditeChain = (async () => {
      const a = await resolveAphrodite(id, type, season, episode, fetcher, ctx, preloaded?.title || '');
      if (!a) return null;
      const mh = await fetchMasterHealed(a.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'aphrodite-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data); // Task 153: validation→play master handoff
      return { ...a, url: mh.url, body: r.data, parsed: parseMaster(r.data) };
    })();

    // — Task 493: Vidbox/Abigail + Amnesty — the bz bundle's plain lanes.
    // Same master-parse + validate contract as the helios/aphrodite chains;
    // vidbox carries the API's qualities[] for the REAL HDR/DV face tag.
    const vidboxChain = (async () => {
      const v = await resolveVidbox(id, type, season, episode, fetcher, ctx);
      if (!v) return null;
      const mh = await fetchMasterHealed(v.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'vidbox-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      return { ...v, url: mh.url, body: r.data, parsed: parseMaster(r.data) };
    })();

    const amnestyChain = (async () => {
      const a = await resolveAmnesty(id, type, season, episode, fetcher, ctx);
      if (!a) return null;
      const mh = await fetchMasterHealed(a.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'amnesty-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      return { ...a, url: mh.url, body: r.data, parsed: parseMaster(r.data) };
    })();

    // — Task 494: Moscow / Silvia / Theia — the bz bundle's additional plain
    // lanes, same master-parse + validate contract; theia carries per-title
    // VTT captions (wrapped at card assembly, SELF_ORIGIN is known there).
    const moscowChain = (async () => {
      const v = await resolveMoscow(id, type, season, episode, fetcher, ctx);
      if (!v) return null;
      const mh = await fetchMasterHealed(v.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'moscow-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      return { ...v, url: mh.url, body: r.data, parsed: parseMaster(r.data), flatBody: r.data };
    })();

    const silviaChain = (async () => {
      const v = await resolveSilvia(id, type, season, episode, fetcher, ctx);
      if (!v) return null;
      const mh = await fetchMasterHealed(v.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'silvia-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      return { ...v, url: mh.url, body: r.data, parsed: parseMaster(r.data), flatBody: r.data };
    })();

    const theiaChain = (async () => {
      const v = await resolveTheia(id, type, season, episode, fetcher, ctx);
      if (!v) return null;
      const mh = await fetchMasterHealed(v.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'theia-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      return { ...v, url: mh.url, body: r.data, parsed: parseMaster(r.data), flatBody: r.data };
    })();

    // — Task 592: Vespera/shegu — the RELOCATED lane (shegu.hls.lol, new
    // path shape; see SHEGU_BASE). The ONLY Atlantic lane measured serving
    // REAL bytes to datacenter egress today — same master-parse + validate
    // contract as every other lane (the master's children ride totallyacdn.cc
    // with the headers blob embedded in the URL; the wrapArtemis matcher
    // covers both hosts and the proxy injects the full browser header set).
    const sheguChain = (async () => {
      const v = await resolveShegu(id, type, season, episode, fetcher, ctx);
      if (!v) return null;
      const mh = await fetchMasterHealed(v.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'shegu-master' });
      const r = mh.r;
      if (!r.ok || !r.data.startsWith('#EXTM3U')) return null;
      stashValidatedBody(mh.url, r.data);
      const parsed = parseMaster(r.data);
      const out = { ...v, url: mh.url, body: r.data, parsed, flatBody: r.data };
      // Task 592: the master-card child validation runs INSIDE the chain —
      // the assembly is serial (artemis's splash probes ahead of it pushed
      // shegu's verdict to +10.5s locally, the deadline edge); from t0 the
      // chain lands inside the same race as every other lane.
      if (parsed.variants.length > 0 && (parsed.separateAudio || !isMuxedVariants(parsed)) && parsed.variants[0].uri) {
        out.topChildOk = await validatePlaylistChild(parsed.variants[0].uri, fetcher, ctx);
      }
      return out;
    })();

    // — Task 495: Chione + Lyra — resolve AND bridge inside these early
    // chains (production-measured law: an assembly-phase build landed at
    // +10.56s on Render, a hair past the shared 10.5s deadline — from t0 the
    // bridged cards land inside the same race as every other lane). Chione
    // wants title+year params (the bundle sends TMDB-derived title/year) —
    // from the wrapper preload when present, one TMDB fallback call otherwise.
    const dashMetaNeeded = !String(preloaded?.title || '').trim() || !String(preloaded?.year || '').trim();
    const dashMetaChain = dashMetaNeeded ? getTmdbMeta(id, type, fetcher, ctx).catch(() => null) : Promise.resolve(null);
    // Task 495: resolve AND build inside the early chain (production law —
    // the assembly-phase build measured missing the deadline); the all-decoy
    // bounded re-resolve rides here too.
    const chioneChain = (async () => {
      const meta = await dashMetaChain;
      const title = String(preloaded?.title || meta?.title || '').trim();
      const year = String(preloaded?.year || meta?.year || '').trim();
      const res = await resolveChione(id, type, season, episode, title, year, fetcher, ctx);
      let b = await buildDashLaneCards('Chione', res?.tracks, null, dashLaneH);
      if (!b.cards && b.decoy) {
        const r2 = await resolveChione(id, type, season, episode, title, year, fetcher, ctx);
        b = await buildDashLaneCards('Chione', r2.tracks, null, dashLaneH);
      }
      return b;
    })();
    const lyraChain = (async () => {
      const res = await resolveLyra(id, type, season, episode, fetcher, ctx);
      let b = await buildDashLaneCards('Lyra', res?.tracks, res?.subtitles, dashLaneH);
      if (!b.cards && b.decoy) {
        const r2 = await resolveLyra(id, type, season, episode, fetcher, ctx);
        b = await buildDashLaneCards('Lyra', r2.tracks, r2.subtitles, dashLaneH);
      }
      return b;
    })();

    // — Task 596: Fs (pal.hls.lol embed service) — title+year lane, the only
    // current-bundle lane measured serving REAL bytes to datacenter egress
    // today. Same master-parse + validate contract as every other chain.
    // Task 592 early-build law: the child validations run INSIDE the chain
    // from t0 (the assembly-phase probes of the failing ad-tree lanes eat the
    // shared deadline — measured first run: the fs block expired behind
    // artemis/silvia verdicts with zero cards).
    const fsChain = (async () => {
      const candidates = await resolveFsEmbed(type, season, episode, String(preloaded?.title || ''), String(preloaded?.year || ''), fetcher, ctx);
      for (const a of candidates) {
        const mh = await fetchMasterHealed(a.url, { headers: HEADERS, fetcher, ctx, attempts: 2, tag: 'fs-master' });
        const r = mh.r;
        if (r.ok && r.data.startsWith('#EXTM3U')) {
          stashValidatedBody(mh.url, r.data);
          const parsed = parseMaster(r.data);
          const out = { ...a, url: mh.url, body: r.data, parsed, flatBody: r.data };
          if (parsed.variants.length > 0) {
            if (parsed.separateAudio || !isMuxedVariants(parsed)) {
              out.topChildOk = parsed.variants[0].uri ? await validatePlaylistChild(parsed.variants[0].uri, fetcher, ctx) : false;
            } else {
              const perH = new Map();
              for (const v of parsed.variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
              const top = [...perH.values()].sort((x, y) => y.h - x.h).slice(0, 4);
              out.variantVerdicts = top.map(v => ({ v, ok: false }));
              const verdicts = await Promise.all(top.map(v => validatePlaylistChild(v.uri, fetcher, ctx)));
              out.variantVerdicts = top.map((v, i) => ({ v, ok: !!verdicts[i] }));
            }
            console.log(`[Atlantic] fs chain verdicts: ${out.topChildOk !== undefined ? `master ${out.topChildOk ? 'ok' : 'FAIL'}` : (out.variantVerdicts || []).filter(x => x.ok).length + '/' + (out.variantVerdicts || []).length + ' variants ok'}`);
          } else if (/#EXTINF/.test(r.data)) {
            const segV = await flatSegmentVerdict(r.data, a.url);
            out.flatOk = !!segV?.ok;
          }
          return out;
        }
        console.log(`[Atlantic] fs master failed (${r ? r.status : 'no-response'}) — trying next embed`);
      }
      if (candidates.length > 0) console.log(`[Atlantic] fs: all ${candidates.length} embeds failed master validation — dropping`);
      return null;
    })();

    // — Task 494: AnimeGG sub/dub — guarded AniList mapping first (fail-open),
    // then both audio faces resolved in parallel; payloads validate by magic
    // probe before any card ships.
    // Task 607: the magic probe moved INSIDE the chain (the Task-605b
    // streaming-face law). Measured failure mode: the ship block ran AFTER
    // Promise.all collected all 12 chains (past the 10.5s deadline on every
    // real round — the chains' own validations consumed the budget), so
    // withDeadline(probeSegmentInfo(...)) raced a 250ms timer that ALWAYS won
    // (remainingMs() ≤ 0) and every animegg face read "failed magic probe —
    // dropped" even though the SAME probe answered 206 video/mp4 ftyp on a
    // raw tap (sandbox + Render /debug/rawfetch both 206). The chain now
    // validates each face the moment it resolves, with ONE 1.5s-delayed retry
    // for the indiacdn 429 burst class (the shared-resolution memo's vidora
    // faces hit the same payload host in the same round); a genuinely dead
    // payload still drops honestly.
    const animeggValidateFace = async (v) => {
      if (!v) return null;
      let ok = false;
      try { ok = (await probeSegmentInfo(v.url))?.magic || false; } catch { ok = false; }
      if (!ok) {
        await new Promise((r) => setTimeout(r, 1500));
        try { ok = (await probeSegmentInfo(v.url))?.magic || false; } catch { ok = false; }
      }
      if (!ok) console.log('[Atlantic] animegg face failed magic probe (in-chain, +retry) — dropped');
      return ok ? v : null;
    };
    const animeggChain = (async () => {
      if (type !== 'tv') return null;
      const anilist = await resolveAnilistForTmdb(id, type, season, preloaded, fetcher, ctx);
      if (!anilist) return null;
      const ep = episode || 1;
      // Drift guard: a TMDB episode beyond the AniList run length is exactly
      // the One Piece-class absolute-episode drift — skip rather than guess.
      if (anilist.episodes && ep > anilist.episodes) {
        console.log(`[Atlantic] animegg: ep${ep} > anilist run ${anilist.episodes} — skipping (drift guard)`);
        return null;
      }
      const [sub, dub] = await Promise.all([
        resolveAnimegg(anilist, ep, 'sub', fetcher, ctx).then(animeggValidateFace).catch(() => null),
        resolveAnimegg(anilist, ep, 'dub', fetcher, ctx).then(animeggValidateFace).catch(() => null),
      ]);
      return { sub, dub };
    })();

    const [artemisMaster, aphroditeMaster, vidboxMaster, amnestyMaster, moscowMaster, silviaMaster, theiaMaster, sheguMaster, fsMaster, animegg, chioneRes, lyraRes] = await Promise.all([
      withDeadline(heliosChain).then(v => timed('helios', v)),
      withDeadline(aphroditeChain).then(v => timed('aphrodite', v)),
      withDeadline(vidboxChain).then(v => timed('vidbox', v)),
      withDeadline(amnestyChain).then(v => timed('amnesty', v)),
      withDeadline(moscowChain).then(v => timed('moscow', v)),
      withDeadline(silviaChain).then(v => timed('silvia', v)),
      withDeadline(theiaChain).then(v => timed('theia', v)),
      withDeadline(sheguChain).then(v => timed('shegu', v)),
      withDeadline(fsChain).then(v => timed('fs', v)),
      withDeadline(animeggChain).then(v => timed('animegg', v)),
      withDeadline(chioneChain).then(v => timed('chione', v)),
      withDeadline(lyraChain).then(v => timed('lyra', v)),
    ]);

    // Task 60: peraspera payload masters 302 → a YouTube trailer whenever the
    // request lacks Origin/Referer (verified live: browser-UA-only curl → 302
    // youtube.com/watch; same URL with Origin+Referer → 200 #EXTM3U master;
    // payload TTL ≥ 40min, far above this source's 10min cache). iOS players
    // NEVER send custom headers, so the previous direct-with-requestHeaders
    // shipping hung every artemis card on the trailer redirect = "stuck on
    // loading". Ship the payload through the addon's OWN /proxy instead: the
    // proxy injects origin+referer upstream and rewriteM3u8Urls re-attaches
    // them onto every (absolute) peraspera child URL, so the whole tree
    // authenticates from Render without any player-side header support.
    // SELF_ORIGIN/streams/seen/wrapPlainProxy moved ABOVE the chains (Task 495
    // production law — the dash builds start at t0). wrapArtemis + push keep
    // their positions; both close over the now-earlier declarations.
    // Wrap BOTH payload-CDN hosts: peraspera (Artemis/Orbit) and totallyacdn
    // (Aphrodite's current CDN) — both 302 headerless requests to a YouTube
    // trailer, so player-side fetch is never viable; the proxy injects the
    // Origin/Referer the workers demand onto the whole rewritten tree.
    const wrapArtemis = (u) => {
      if (!SELF_ORIGIN || !u) return u;
      // Task 79 fix: match the HOSTNAME, not the URL string. The old
      // `(^|\.)totallyacdn\.org` alternative never matched
      // "https://totallyacdn.org/…" (preceded by "/" from "//", not a dot or
      // string start) — aphrodite cards shipped UNWRAPPED and ate the
      // headerless trailer-302 at play time.
      let host = '';
      try { host = new URL(u, ATLANTIC_ORIGIN).hostname.toLowerCase(); } catch { return u; }
      // Task 86: match ANY workers.dev subdomain — Helios-era payloads still
      // ride peraspera but the workers subdomain rotates upstream (the old
      // exact `peraspera.nbsycfzrpa4` match would silently un-wrap a rotated
      // host and eat headerless trailer-302s at play time).
      // Task 87: the CURRENT Helios masters ride route.transcode.cfd —
      // UA-only requests 403 (verified live) so an unwrapped card dies at play
      // time exactly like the old trailer-302 class. Match the transcode.cfd
      // family (subdomain may rotate) alongside workers.dev/totallyacdn.
      // Task 87b: the Helios API ALSO rotates to a second master mode hosted
      // on stream.hls.lol ITSELF (/helios/master.m3u8?q=<b64>, verified live)
      // — its stale/expired q-blobs answer 200 application/json, so an
      // unwrapped card feeds the player JSON = mpv "Failed to recognize file
      // format". Wrap the whole hls.lol family (stream./cdn. share the gate).
      // Task 488: the Aphrodite CDN rotated TLD totallyacdn.org → .cc (live
      // 2026-11-07: totallyacdn.cc/cdn-m3u8 answers 429 to a bare-UA request
      // and 200 #EXTM3U with Origin+Referer — the same header gate as .org).
      // The stale .org-only matcher shipped .cc cards UNWRAPPED, so players
      // ate the 429/decoy directly = the owner-reported "Atlantic shows the
      // 403/error splash for all streams" while only the wrapped Helios card
      // kept working. Match the TLD-rotating family, not a single TLD.
      if (!/\.workers\.dev$/i.test(host) &&
          !/(^|\.)transcode\.cfd$/i.test(host) &&
          !/(^|\.)totallyacdn\.(org|cc)$/i.test(host) &&
          !/(^|\.)hls\.lol$/i.test(host)) return u;
      // Task 153: mark every wrapped card as play-time re-resolvable. Stremio
      // caches /stream responses for minutes while payload URLs rotate every
      // ~30-60s (Task 79) — a card clicked after that window decoys/429s at
      // play time no matter what ship-time validation did. ares=1 + aretry
      // (tmdb:type:season:episode) lets /proxy mint a FRESH payload via the
      // scraper when the upstream answer is dead/non-media, and 302 the player
      // to it. ar=1 (appended by the proxy on the redirect) bounds the chain
      // to one retry. rewriteM3u8Urls only propagates origin/hls, so children
      // never carry these params (no child-level re-resolves).
      return `${SELF_ORIGIN}/proxy?url=${encodeURIComponent(u)}` +
        `&origin=${encodeURIComponent(ATLANTIC_ORIGIN)}` +
        `&referer=${encodeURIComponent(`${ATLANTIC_ORIGIN}/`)}` +
        `&hls=1` +
        `&ares=1&aretry=${encodeURIComponent(`${id}:${type}:${season || 0}:${episode || 0}`)}`;
    };

    // streams/seen/wrapPlainProxy declared above (Task 495 early-build law).
    const push = (url, quality, title, ipGated = false, wrapPlain = false) => {
      if (!url || !/^https?:\/\//.test(url)) return;
      const finalUrl = wrapPlain ? wrapPlainProxy(url) : wrapArtemis(url);
      if (seen.has(finalUrl)) return;
      seen.add(finalUrl);
      const card = {
        url: finalUrl,
        quality,
        title,
        name: 'Atlantic',
        headers: HEADERS,
        // Task 60: artemis cards now ride the addon /proxy (wrapArtemis) —
        // the old ipGated→direct-with-headers mapping no longer applies (a
        // /proxy URL cannot match the raw stream map in the wrapper, and
        // proxy-injected headers work from any player).
      };
      streams.push(card);
      return card;
    };

    // — Artemis (Orbit/Nova) —
    if (artemisMaster) {
      if (artemisMaster.parsed) {
        const { variants, audioTracks, separateAudio } = artemisMaster.parsed;
        if (variants.length > 0) {
          const maxH = variants[0].h;
          const audioNote = audioTracks.length > 1
            ? `, ${audioTracks.length} audio tracks (player audio menu)`
            : (audioTracks.length === 1 ? ', 1 audio track' : '');
          const ipGated = false; // Task 60: gate passed (master parsed) — strict validation, /proxy-wrapped ship
          if (separateAudio || !isMuxedVariants(artemisMaster.parsed)) {
            // Master card — players pick quality (and audio) natively. Children
            // are video-only renditions here; bare variant URLs would be silent.
            const topChildOk = variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false;
            console.log(`[Atlantic] artemis top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
            if (topChildOk) {
              push(artemisMaster.url, qualityLabel(maxH), `${artemisMaster.server} — Auto (up to ${qualityLabel(maxH)})${audioNote}`, ipGated);
            }
          } else {
            // Muxed children — per-variant cards, strictly validated then
            // /proxy-wrapped by push().
            const perH = new Map();
            for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
            const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
            const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
            top.forEach((v, i) => {
              if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${artemisMaster.server} — ${qualityLabel(v.h)}`, ipGated);
            });
          }
        } else if (/#EXTINF/.test(artemisMaster.flatBody || '')) {
          // Task 71: FLAT media playlist (no #EXT-X-STREAM-INF) — the edge
          // serving format the upstream migrated to (verified live: Dune 2
          // resolves to atlantic.st/edge-*/index.m3u8, 345-byte 8-segment VOD
          // whose segments answer 206 video/mp2t headerless). The variant-only
          // branch above silently skipped this class → artemis honest-zeroed
          // production-wide. Validate the first segment's magic bytes exactly
          // like the aphrodite flat path below, then ship the master (players
          // resolve the relative segment URLs against the master URL; the edge
          // host answers headerless so no /proxy wrap is needed).
          // Task 583: the shared verdict rides flatSegmentVerdict — placeholder
          // scans + magic + the splash content verdict, one law everywhere.
          const segV = await withDeadline(flatSegmentVerdict(artemisMaster.flatBody || '', artemisMaster.url));
          const segOk = !!segV?.ok;
          console.log(`[Atlantic] artemis media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
          if (segOk) {
            push(artemisMaster.url, 'Auto', `${artemisMaster.server} — Auto`);
          }
        }
      }
      // Task 60: the old unvalidated advisory push for unparseable gated
      // masters is REMOVED — a card that cannot be validated from our IP
      // cannot be validated at all (payload workers trailer-redirect
      // headerless player requests), so it never ships blind again.
    }

    // — Aphrodite —
    const aphroditeCardStart = streams.length;
    if (aphroditeMaster && aphroditeMaster.parsed) {
      const { variants, audioTracks } = aphroditeMaster.parsed;
      if (variants.length > 0) {
        // Real master (probed earlier: single 2160p variant + audio group)
        // Task 626: roster line + top-child log parity (this block was the
        // only silent top-child gate — a dropped 4K face was invisible).
        const aphHs = [...new Set(variants.map(v => v.h).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
        console.log(`[Atlantic] aphrodite roster heights=[${aphHs.join(',')}] audio=${audioTracks.length}`);
        const topChildOk = variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false;
        console.log(`[Atlantic] aphrodite top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
        if (topChildOk) {
          const audioNote = audioTracks.length > 1 ? `, ${audioTracks.length} audio tracks` : '';
          push(aphroditeMaster.url, qualityLabel(variants[0].h), `Aphrodite — ${qualityLabel(variants[0].h)}${audioNote}`);
        }
      } else if (/#EXTINF/.test(aphroditeMaster.body)) {
        // Flat media playlist — validate first segment before shipping
        // (Task 583: shared flatSegmentVerdict law — placeholder + magic + splash).
        const segV = await withDeadline(flatSegmentVerdict(aphroditeMaster.body, aphroditeMaster.url));
        const segOk = !!segV?.ok;
        console.log(`[Atlantic] aphrodite media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
        if (segOk) {
          push(aphroditeMaster.url, 'Auto', 'Aphrodite — Auto');
        }
      }
    }

    // Task 494: per-title captions measured on the /content response —
    // attach (site OK() ordering preserved by mapAphroditeSubs) to every
    // card the block above pushed.
    if (aphroditeMaster?.subtitles?.length && streams.length > aphroditeCardStart) {
      for (let i = aphroditeCardStart; i < streams.length; i++) streams[i].subtitles = aphroditeMaster.subtitles;
      console.log(`[Atlantic] aphrodite: ${aphroditeMaster.subtitles.length} captions attached to ${streams.length - aphroditeCardStart} cards`);
    }

    // — Task 494: Vidbox (Abigail) — per-variant cards when the children are
    // muxed, master card when audio is separate. The qualities[] range tag is
    // REAL API data (range:"PQ" measured for the 3840x2160 Iron Man face) —
    // appended ONLY when the tagged quality's height matches the master's top
    // variant height (a qualities/master mismatch means the master doesn't
    // carry that rendition — no invented 4K face).
    if (vidboxMaster && vidboxMaster.parsed) {
      const { variants, audioTracks, separateAudio } = vidboxMaster.parsed;
      if (variants.length > 0) {
        const maxH = variants[0].h;
        // Task 626: roster line incl. the API's OWN resolution/range faces —
        // the 3840x2160 PQ 4K face becomes visible even when the master
        // fetch or a child validation later drops the lane.
        const vbHs = [...new Set(variants.map(v => v.h).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
        const vbFaces = (vidboxMaster.qualities || []).map(q => `${q?.resolution || '?'}${q?.range ? '@' + q.range : ''}`).slice(0, 6);
        console.log(`[Atlantic] vidbox roster heights=[${vbHs.join(',')}] faces=[${vbFaces.join(',')}]`);
        const rangeTag = (q) => {
          const mh = parseInt(String(q?.resolution || '').split('x')[1], 10);
          if (!mh || mh !== maxH) return '';
          if (q.range === 'PQ') return ' · HDR10';
          if (q.range === 'HLG') return ' · HLG';
          if (/^(dv|dolby.?vision)$/i.test(String(q.range || ''))) return ' · DV';
          return '';
        };
        const topTag = (vidboxMaster.qualities || []).map(rangeTag).find(Boolean) || '';
        const audioNote = audioTracks.length > 1
          ? `, ${audioTracks.length} audio tracks (player audio menu)`
          : (audioTracks.length === 1 ? ', 1 audio track' : '');
        if (separateAudio || !isMuxedVariants(vidboxMaster.parsed)) {
          const topChildOk = variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false;
          console.log(`[Atlantic] vidbox top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
          if (topChildOk) {
            push(vidboxMaster.url, qualityLabel(maxH), `${vidboxMaster.server} — Auto (up to ${qualityLabel(maxH)}${topTag})${audioNote}`);
          }
        } else {
          const perH = new Map();
          for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
          const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
          const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
          top.forEach((v, i) => {
            const tag = v.h === maxH ? topTag : '';
            if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${vidboxMaster.server} — ${qualityLabel(v.h)}${tag}`);
          });
        }
      } else if (/#EXTINF/.test(vidboxMaster.body)) {
        // Task 583: shared flatSegmentVerdict law — placeholder + magic + splash.
        const segV = await withDeadline(flatSegmentVerdict(vidboxMaster.body, vidboxMaster.url));
        const segOk = !!segV?.ok;
        console.log(`[Atlantic] vidbox media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
        if (segOk) {
          push(vidboxMaster.url, 'Auto', `${vidboxMaster.server} — Auto`);
        }
      }
    }

    // — Task 592: Vespera/shegu — identical validation law to the other
    // master lanes (master card when audio separates — the measured Dune 2
    // tree carries TWO audio groups (AAC 2ch + EC3 5.1) so the master card
    // ships and players pick quality+audio natively; per-variant cards when
    // the children are muxed; flat branch with the shared verdict).
    if (sheguMaster && sheguMaster.parsed) {
      const { variants, audioTracks, separateAudio } = sheguMaster.parsed;
      if (variants.length > 0) {
        const maxH = variants[0].h;
        const audioNote = audioTracks.length > 1
          ? `, ${audioTracks.length} audio tracks (player audio menu)`
          : (audioTracks.length === 1 ? ', 1 audio track' : '');
        if (separateAudio || !isMuxedVariants(sheguMaster.parsed)) {
          // Task 592: the chain pre-computed the verdict (early-build law);
          // fall back to the assembly race only when it is missing.
          const topChildOk = sheguMaster.topChildOk !== undefined
            ? sheguMaster.topChildOk
            : (variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false);
          console.log(`[Atlantic] shegu top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
          if (topChildOk) {
            push(sheguMaster.url, qualityLabel(maxH), `${sheguMaster.server} — Auto (up to ${qualityLabel(maxH)})${audioNote}`);
          }
        } else {
          const perH = new Map();
          for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
          const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
          const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
          top.forEach((v, i) => {
            if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${sheguMaster.server} — ${qualityLabel(v.h)}`);
          });
        }
      } else if (/#EXTINF/.test(sheguMaster.flatBody || sheguMaster.body || '')) {
        const segV = await withDeadline(flatSegmentVerdict(sheguMaster.flatBody || sheguMaster.body || '', sheguMaster.url));
        const segOk = !!segV?.ok;
        console.log(`[Atlantic] shegu media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
        if (segOk) {
          push(sheguMaster.url, 'Auto', `${sheguMaster.server} — Auto`);
        }
      }
    }

    // — Task 596: Fs (pal.hls.lol) — identical validation law to the other
    // master lanes, with the Task-592 early-build law: the child verdicts
    // pre-computed INSIDE the chain (assembly only pushes — zero probe time
    // after the Promise.all). The vmget/vmpx delivery hosts match NO
    // wrapArtemis pattern → push() ships DIRECT; master/child/segment
    // measured headerless 200/200/206 real TS from datacenter AND Render.
    if (fsMaster && fsMaster.parsed) {
      const { variants, audioTracks } = fsMaster.parsed;
      if (variants.length > 0) {
        const maxH = variants[0].h;
        const audioNote = audioTracks.length > 1
          ? `, ${audioTracks.length} audio tracks (player audio menu)`
          : (audioTracks.length === 1 ? ', 1 audio track' : '');
        if (fsMaster.separateAudio || !isMuxedVariants(fsMaster.parsed)) {
          const topChildOk = fsMaster.topChildOk !== undefined
            ? fsMaster.topChildOk
            : (variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false);
          console.log(`[Atlantic] fs top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
          if (topChildOk) {
            push(fsMaster.url, qualityLabel(maxH), `${fsMaster.server} — Auto (up to ${qualityLabel(maxH)})${audioNote}`);
          }
        } else if (Array.isArray(fsMaster.variantVerdicts)) {
          fsMaster.variantVerdicts.forEach(({ v, ok }) => {
            if (ok) push(v.uri, qualityLabel(v.h), `${fsMaster.server} — ${qualityLabel(v.h)}`);
          });
        } else {
          const perH = new Map();
          for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
          const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
          const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
          top.forEach((v, i) => {
            if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${fsMaster.server} — ${qualityLabel(v.h)}`);
          });
        }
      } else if (/#EXTINF/.test(fsMaster.flatBody || fsMaster.body || '')) {
        const segOk = fsMaster.flatOk !== undefined
          ? fsMaster.flatOk
          : !!(await withDeadline(flatSegmentVerdict(fsMaster.flatBody || fsMaster.body || '', fsMaster.url)))?.ok;
        console.log(`[Atlantic] fs media-playlist validation: ${segOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
        if (segOk) {
          push(fsMaster.url, 'Auto', `${fsMaster.server} — Auto`);
        }
      }
    }

    // — Task 493: Amnesty — same validation law (catalog lane, often 404 =
    // not cataloged; a REAL answer, not an error). Muxed-per-variant ship,
    // master card when audio separates.
    if (amnestyMaster && amnestyMaster.parsed) {
      const { variants, audioTracks, separateAudio } = amnestyMaster.parsed;
      if (variants.length > 0) {
        const maxH = variants[0].h;
        const audioNote = audioTracks.length > 1
          ? `, ${audioTracks.length} audio tracks (player audio menu)`
          : (audioTracks.length === 1 ? ', 1 audio track' : '');
        if (separateAudio || !isMuxedVariants(amnestyMaster.parsed)) {
          const topChildOk = variants[0].uri ? await withDeadline(validatePlaylistChild(variants[0].uri, fetcher, ctx)) : false;
          console.log(`[Atlantic] amnesty top-child validation: ${topChildOk ? 'ok' : 'FAIL'} +${Date.now() - t0}ms`);
          if (topChildOk) {
            push(amnestyMaster.url, qualityLabel(maxH), `${amnestyMaster.server} — Auto (up to ${qualityLabel(maxH)})${audioNote}`);
          }
        } else {
          const perH = new Map();
          for (const v of variants) { if (!perH.has(v.h) || perH.get(v.h).bw < v.bw) perH.set(v.h, v); }
          const top = [...perH.values()].sort((a, b) => b.h - a.h).slice(0, 4);
          const verdicts = await Promise.all(top.map(v => withDeadline(validatePlaylistChild(v.uri, fetcher, ctx))));
          top.forEach((v, i) => {
            if (verdicts[i]) push(v.uri, qualityLabel(v.h), `${amnestyMaster.server} — ${qualityLabel(v.h)}`);
          });
        }
      } else if (/#EXTINF/.test(amnestyMaster.body)) {
        // Task 583: shared flatSegmentVerdict law — placeholder + magic + splash.
        const segV = await withDeadline(flatSegmentVerdict(amnestyMaster.body, amnestyMaster.url));
        const segOk = !!segV?.ok;
        console.log(`[Atlantic] amnesty media-playlist validation: ${segOk ? 'ok' : `FAIL (${segV?.why || 'deadline'})`} +${Date.now() - t0}ms`);
        if (segOk) {
          push(amnestyMaster.url, 'Auto', `${amnestyMaster.server} — Auto`);
        }
      }
    }

    // — Task 494: Moscow / Silvia / Theia — the new plain lanes through the
    // SAME validation law as helios/vidbox/amnesty (shared helper). The three
    // run in PARALLEL (each is a child-validation chain — serial awaits were
    // measured eating the shared deadline: GoT theia 4K child expired at
    // 10.5s behind a 6.5s silvia timeout). theia's REAL per-title captions
    // (referer-gated upstream, measured 403 headerless) ride wrapPlainProxy
    // onto ITS OWN cards only (per-lane collector — an interleaved parallel
    // push makes index-window attribution racy).
    const theiaCards = [];
    // Task 495: the Chione/Lyra card builds now run INSIDE their early chains
    // (production-measured law: an assembly-phase build landed at +10.56s on
    // Render — past the 10.5s shared deadline; from t0 the bridged cards are
    // already in `streams` when the big Promise.all resolves).
    await Promise.all([
      assemblePlainMasterCards(moscowMaster, { push, withDeadline, fetcher, ctx, t0, label: 'moscow' }),
      assemblePlainMasterCards(silviaMaster, { push, withDeadline, fetcher, ctx, t0, label: 'silvia' }),
      assemblePlainMasterCards(theiaMaster, {
        push: (u, q, t) => { const c = push(u, q, t); if (c) theiaCards.push(c); return c; },
        withDeadline, fetcher, ctx, t0, label: 'theia',
      }),
    ]);
    if (theiaMaster?.subtitles?.length && theiaCards.length) {
      const wrappedSubs = theiaMaster.subtitles.map(s => ({ ...s, url: wrapPlainProxy(s.url) }));
      for (const c of theiaCards) c.subtitles = wrappedSubs;
      console.log(`[Atlantic] theia: ${wrappedSubs.length} wrapped captions attached to ${theiaCards.length} cards`);
    }

    // — Task 494: AnimeGG sub/dub — REAL audio-language faces from the API
    // (audioLang ja|en measured), mp4 payloads magic-probed then shipped
    // through the PLAIN proxy wrap (headerless 429 measured; no hls=1/ares
    // on an mp4 byte relay).
    if (animegg && (animegg.sub || animegg.dub)) {
      for (const [face, v] of [['Sub', animegg.sub], ['Dub', animegg.dub]]) {
        if (!v) continue;
        // Task 607: the magic probe lives INSIDE animeggChain now (streaming-
        // face law) — the ship block only pushes pre-validated faces. The
        // old post-Promise.all probe always raced a dead deadline and
        // dropped every face (see the chain's Task-607 note).
        const qLabel = v.quality ? qualityLabel(parseInt(String(v.quality), 10) || 0) : 'Auto';
        const langName = AUDIO_LANG_LABEL[v.audioLang] || v.audioLang || '';
        push(v.url, qLabel, `AnimeGG — ${face}${langName ? ` · ${langName} audio` : ''}`, false, true);
      }
    }

    // 4K first (Stremio renders cards top-down)
    streams.sort((a, b) => {
      const rank = (q) => { const m = /(\d{3,4})/.exec(String(q)); return m ? parseInt(m[1], 10) : 0; };
      return rank(b.quality) - rank(a.quality);
    });
    console.log(`[Atlantic] getStreams done: ${streams.length} cards in ${Date.now() - t0}ms (deadline ${DEADLINE_MS}ms)`);
    return streams;
  } catch (e) {
    console.error('[Atlantic]', e?.message || e);
    return [];
  }
}

// Task 606 — the shared-resolution memo (see the Task-606 header block).
// memoizeStreams is a pure factory (exported for the unit battery): in-flight
// join + a short TTL on NON-EMPTY results. Laws:
//   • first caller runs, concurrent joiners await the SAME promise (one
//     upstream pass for both sources);
//   • EMPTY results are NEVER cached (the entry is dropped on settle — the
//     sources' empty-retry stays live and an upstream blip never pins zero);
//   • entries expire after ttlMs — 60s, the same freshness both Source
//     classes already declare (their own per-source caches), so a joined
//     result is never staler than what the atlantic source itself serves;
//   • the key carries hostUrl because the /proxy wraps bake SELF_ORIGIN into
//     every card URL (a cross-host join would mint wrong-origin wraps);
//   • the map is bounded (max entries, oldest-first eviction + an amortized
//     expired sweep on every miss).
function memoizeStreams(fn, { ttlMs = 60 * 1000, max = 256, store = new Map() } = {}) {
  const keyFor = (tmdbId, mediaType, season, episode, preloaded) =>
    `${parseInt(tmdbId, 10) || 0}:${mediaType === 'tv' ? 'tv' : 'movie'}:${parseInt(season, 10) || 0}:${parseInt(episode, 10) || 0}:${String(preloaded?.hostUrl || '')}`;
  return function memoized(tmdbId, mediaType, season, episode, preloaded) {
    const key = keyFor(tmdbId, mediaType, season, episode, preloaded);
    const now = Date.now();
    const hit = store.get(key);
    if (hit) {
      if (now - hit.at < ttlMs) return hit.promise;
      store.delete(key);
    }
    if (store.size) for (const [k, v] of store) { if (now - v.at >= ttlMs) store.delete(k); }
    const p = (async () => {
      const out = await fn(tmdbId, mediaType, season, episode, preloaded);
      if (!Array.isArray(out) || out.length === 0) store.delete(key); // empty = never cached
      return out;
    })().catch((e) => { store.delete(key); throw e; });
    store.set(key, { promise: p, at: now });
    if (store.size > max) {
      const oldest = store.keys().next();
      if (!oldest.done && oldest.value !== key) store.delete(oldest.value);
    }
    return p;
  };
}
const getStreamsShared = memoizeStreams(getStreams, { ttlMs: 60 * 1000, max: 256 });

// Task 287: treeHasPlaceholderSegments/isPlaceholderSegmentUrl exported for
// unit tests + the play-time proxy guard's documentation value (pure helpers).
// Task 494: + the new-lane pure faces (ms_ decrypt, caption mapping, AniList
// matcher) so the unit battery pins them without network.
// Task 495: + dashTrackPick/dashTrackTitle (pure lane faces) + anilistGateProbe
// (the AnimeGG activation instrument) for the unit battery + the gate watcher.
module.exports = { getStreams, gateReset, takeValidatedBody, treeHasPlaceholderSegments, isPlaceholderSegmentUrl, moscowPayloadDecrypt, mapAphroditeSubs, normTitle, matchAnilistCandidate, parseMaster, dashTrackPick, dashTrackTitle, anilistGateProbe,
  // Task 583: the splash-class content verdict faces — the play-time /proxy
  // gate reuses probeSegmentInfo + isSplashBitrate so ship-time and play-time
  // share ONE law (and the unit battery pins the threshold both sides).
  probeSegmentInfo, isSplashBitrate, SPLASH_KBPS,
  // Task 592: the unwrap + splash-unit pure faces.
  unwrapMboxPayload, collectSegmentPairs,
  // Task 605 (Vidora source, src/nuvio/vidora.cjs): ADDITIVE shared faces —
  // the vidora lanes ride the SAME validation/assembly/anilist-mapping law
  // instead of a second diverging copy. assemblePlainMasterCards + the
  // master-ladder law, resolveAnilistForTmdb (cached AniList mapping, the
  // anime lanes' fail-open dependency), qualityLabel. Zero behavior change
  // for Atlantic itself — export-only.
  assemblePlainMasterCards, resolveAnilistForTmdb, qualityLabel,
  // Task 606 (Vidora shared-lane surface): memoizeStreams (exported pure for
  // the unit battery) + getStreamsShared — the memoized resolution the Vidora
  // source's shared-lane chain rides (see the Task-606 header block above).
  memoizeStreams, getStreamsShared };
