// src/source/index.js
// Ported from research/webstreamr-mbg/src/source/index.ts

import { createRequire } from 'module';
// Task 110: capability auto-registration — every instantiated source declares
// its routing/classification/tags on the instance; this registry line makes
// /sources.json tags, NuvioExtractor routing, anime-only classification and
// gated hosts all sync automatically when sources are added or deleted.
const registry = createRequire(import.meta.url)('../utils/sourceRegistry.cjs');
import { CineWave } from './CineWave.js';
import { AnimeFlix } from './AnimeFlix.js';
import { FrameX } from './FrameX.js';
import { CineJoyAllInOne } from './CineJoyAllInOne.js';
// nikastream.blog — anime sub+dub via Anivexa API (multi-language subtitles)
import { NikaStream } from './NikaStream.js';
// (vidy REMOVED Task 570 — user order, verified dead in production: the
// wecollege city-server API IP-gates the Render egress; vidy.st pages ride
// CF. File + engine deleted.)
// tenies.space — TMDB-native Vercel SPA (Task 419, user: "only add if it
// works"). Server2 videodb.cloud: direct MP4 files on cdn3-videodb.online,
// upstream verified live BEFORE the code landed (player.php inline file
// lists, splayer.php whole-season lists, 206-verified CDN bytes, anime
// measured). Server1 was vidy.st (removed Task 570); server3
// (allarknow.online) measured browser-attestation terminal — trail in
// src/nuvio/tenies.cjs + worklog Task 419.
import { Tenies } from './Tenies.js';
// atlantic.st — movies/TV/anime via Aphrodite (signed CDN) + Artemis (Orbit 4K
//   / Nova anime) with granite+natsuki subtitles (Task 48 reverse engineering)
import { Atlantic } from './Atlantic.js';
// vidora.ac — TMDB/MAL embed API sharing atlantic's hls.lol backend family;
//   adds the Dizipal lane + the animesalt/zokoanime/animegg sub+dub anime
//   faces (Task 605; measured lane verdict in src/nuvio/vidora.cjs)
import { Vidora } from './Vidora.js';
// mapple.fun REMOVED 2026-10-26 (Task 360, user request) — Render-egress
//   CF-gated at entry (403 "Just a moment" on every transport, Tasks 357/359
//   verified with the full TLS ladder) + Turnstile-class request-token
//   attestation. Browser-attestation terminal class; files + engine deleted.
// beta.cinecat.eu — P-Stream-family aggregator onboarded server-side (Task
//   310): cinecat's own ZCDN resolver + febbox.andresdev.org public
//   SuperStream proxy (4k_hdr HLS + ORG mp4) + 13-server xprime fan-out +
//   Lumen (lul.aether.cx) + keyless vdrk multi-language subs. Provider trail
//   in src/nuvio/cinecat.cjs (string tables decoded 2026-10-22)
import { Cinecat } from './Cinecat.js';
// (stellar REMOVED 2026-10, user request — Task 357 terminal verdict: operator
//  "Service Discontinued — permanently terminated"; api.stellar.gdn NXDOMAIN;
//  stellargdn.com = parking page. File + engine + playtime resolver deleted.)
// stellar.rip REMOVED 2026-10-26 (Task 360, user request) — Render-egress
//   CF-gated at the ENTRY page (403 on plain fetch AND got-scraping desktop
//   TLS, Task 359 measured with the full ladder). Browser-attestation class;
//   files + engine deleted with the Task-359 protocol trail.
// HDHub4u v2 — movies/TV via new5.hdhub4u.cl sitemap search (up to 4K)
import { HDHub4uV2 } from './HDHub4uV2.js';
// MoviesHunt v2 REVIVED Task 410 (2026-10-31) on new4.movieshunt.website per
// user request ("Check this is the new site for movieshunt… Only add if it
// works") — upstream verified live BEFORE the code landed (lookup.php JSON
// contract, abhilinks → hubcloud.ist → 206-verified R2 4K finals, anime
// season packs). Was removed Task 408 when new3 died.
import { MoviesHuntV2 } from './MoviesHuntV2.js';
// MoviesDrive v2 — movies/TV via new2.moviesdrive.cyou WP API (up to 4K, Task 521)
import { MoviesDriveV2 } from './MoviesDriveV2.js';
// Task 209 (user-uploaded drafts ported to the .cjs layer, live-verified):
// KatDrama — new.katmoviehd.top (movies) + new.katdrama.my (TV) SvelteKit
// sites; hubcloud/gdflix pages resolve via HubExtractor. AnimeCube —
// animecube.live donghua/anime via Dailymotion + Rumble (4K + goodSub).
import { KatDrama } from './KatDrama.js';
// MkvDrama — mkvdrama.net (Task 646, owner-pointed github.com/Dhairya3391/mkvdrama.git
//   ported verbatim): Asian drama/movie direct-file MKV packs, AES-GCM handshake,
//   ouo.io shortener + container decrypt → pixeldrain direct finals (direct-play,
//   no Referer), every quality tier the release lists ranked 4K-first. Egress-class
//   note: CF managed-challenge gated for datacenter IPs (measured both egresses,
//   Task 646) — challenge detection ships honest empties; the Render got-scraping
//   rung is measured via /debug/source/mkvdrama on the first prod verify.
import { MkvDrama } from './MkvDrama.js';
// Fli — fli.cx (Task 648, owner-provided adapter ported verbatim): multi-server
//   HLS aggregator (Flicx/Vega/Sirius/Rigel/Altair/... — measured 4K ladders),
//   imdb-keyed sources+subtitles APIs (696/615 tracks measured), TLS-shaped
//   header gate passed by got-scraping + prod /proxy whole-tree injection;
//   ephemeral source tokens → 3min ttl (Task-65 law).
import { Fli } from './Fli.js';
// Bingebang — bingebang.sx (Task 648, owner-provided adapter ported verbatim):
//   ticket-gated player stack (XOR page config → SHA-256-CTR payload decrypt
//   → per-server resolve); CF managed-challenge measured terminal on every
//   transport from both egresses (the Task-646 IP-score class) — challenge
//   detection ships honest empties, BINGEBANG_PROXY|ALL_PROXY unblock wired;
//   the prod got-scraping rung is measured via /debug/source/bingebang.
import { Bingebang } from './Bingebang.js';
// ToonWorld4All — toonworld4all.me (toon/anime multi-audio dubs; Task 275)
import { ToonWorld4All } from './ToonWorld4All.js';
// AnimeSalt — animesalt.cx (Task 446): anime/toon via WP search → torofilm
// player stack → ravok.buzz signed multi-audio HLS (up to 5 audio languages,
// 240p–1080p ladder, caption SRTs); abyssplayer embeds measured DEAD upstream
// (GCS billing) → skipped honestly. Upstream verified live before the code
// landed; evidence trail in src/nuvio/animesalt.cjs + specs/446.
import { AnimeSalt } from './AnimeSalt.js';
// Gotaku — gotaku.to (Task 448): anime via the gotakudl.top encrypted player
// stack — addon-served signed HLS (see src/nuvio/gotaku.cjs header)
import { Gotaku } from './Gotaku.js';
// (Vidly REMOVED Task 570 — user order, verified dead in production: vidly.pro
// 403s every surface from Render's egress while the sandbox passes (measured
// Task 465/569 — egress-reputation class, no working transport). File +
// engine deleted; the AniList resolver AniVibe shared now lives in
// src/nuvio/anilistResolve.cjs.)
// Antarctica — direct-file aggregator (Task 489): pixeldrain direct files —
// the vendored One Pace seed (192/192 lists verified live) + the self-grown
// index of our own resolved pixeldrain files + env remote-index/R2 lanes
// (Sootio package port; VapLayer lane skipped — duplicate of PlayImdb, Task 487)
import { Antarctica } from './Antarctica.js';
// NekoWatch — nekowatch.xyz (Task 455): anime aggregator over the site's own
// signed /proxy/hls gateway — Konbanwa/Konichiwa direct-resolve (AniList-exact
// identity) + Arigato/Yoru/Ramen behind the measured matchScore gate; cards
// ride /proxy whole-tree injection (their relay locks CORS to their origin),
// subs ride /proxy+subsan (see src/nuvio/nekowatch.cjs header)
import { Nekowatch } from './Nekowatch.js';
import { AnimeCube } from './AnimeCube.js';
// (AnimeLover REMOVED Task 598 — owner order; site-side "no live servers" + IP-gated upstream, measured Task 597.)
import { CineLite } from './CineLite.js';
import { Gogo } from './Gogo.js';
// Task 178 (revives the Task 177 dormant class): Movix ONBOARDED —
// api.movix.cash is alive (measured 7-9 player_links/movie) and the UqLoad
// extractor (Task 178) covers its uqload.<tld> embeds (packed jwplayer →
// signed HLS via /proxy). Remaining hosts drop honestly in the registry
// until their extractors land (veev/waaw/vidmoly/emmmmbed/wishonly/coflix —
// see src/extractor/UqLoad.js header for the measured state).
import { Movix } from './Movix.js';
// ('FourKHDHub' source REMOVED Task 185 — duplicate registration of the SAME
// shared scraper as FourKHDHubOne; see StreamResolver wave-0 comment.)
// CineFreak REMOVED Task 264 — the cinecloud mint flow now requires a logged-in
// Google account (OAuth drive-scope, getLoginUrl modal) + Cloudflare Turnstile
// + a browser nonce (2026-10-12 site change); /w/ and /d/ endpoints 404. The
// search/detail/extraction legs still work but NO anonymous final URL exists.
import { MovieBox } from './MovieBox.js';
import { Necro } from './Necro.js';
import { VerHdLink } from './VerHdLink.js';
import { VidSrcSbs } from './VidSrcSbs.js';
import { WatchSeries } from './WatchSeries.js';
// vidking source REMOVED Task 148 (dead-source audit): www.vidking.net DNS
//   A-records empty globally — the VidKing EXTRACTOR (src/extractor/) stays.
import { VidFast } from './VidFast.js';
import { VidLink } from './VidLink.js';
// vidup REMOVED Task 659 (dead-source audit, the Task-570 vidy class):
//   the EncDecEndpoints vidup protocol was implemented and VERIFIED end to
//   end from the sandbox (4-hop chain, measured 2160p/1080p/720p/480p ladder
//   on moon.goldenkite.top, goldenkite Referer-required, subtitle tracks,
//   TMDB-id anime JUJUTSU KAISEN delivered) — but on PRODUCTION vidup.to
//   CF-blocks the Render egress at the FIRST hop (page GET 403 x6/6 across
//   3+ minutes, cf-ray HKG; got-scraping AND plain fetch; commit 9e3d4eca
//   deployed as 1.9.477 measured count=0 on every /debug/source/vidup round).
//   Free CORS relays measured dead in this repo (AniChan Task-301 note:
//   cors.eu.org 429 / corsproxy.io 401 / codetabs 522); no operator proxy
//   exists; no alternate domains resolve (vidup.cc/.sx/.io/.cc dead). The
//   measured protocol implementation is preserved in git history for a
//   future re-port if the site unblocks Render (or an operator proxy lands:
//   the vidy Task-416c VIDY_PROXY_URL wire shape).
import { VegaMoviesNew } from './VegaMoviesNew.js';
// New sources (additive — no existing source modified)
// streamxtv — streamxtv.sbs direct playable HLS via api.framextv.tech
//   (20 providers, up to 4K, multi-language subtitles) + streamxtv.tech
//   TMDB/AniList aggregator with megaplay anime (sub/dub) as fallback
import { StreamXTV } from './StreamXTV.js';
import { Anikoto } from './Anikoto.js';
import { AniKage } from './AniKage.js';
// 4animo.xyz — anime movies+series via the kryzox API (Task 140): 4 servers
//   (a-1/s-1/hd-1/hd-2) × sub+dub, direct /p?t= HLS validated per card
//   (#EXTM3U), multi-language subtitle tracks, all routed through /proxy
//   (cdn.4animo.xyz is Referer-gated; measured live)
import { Animo } from './Animo.js';
// ani.pm — anime TV+movies via ani.pm's own API → settlar embed → self-hosted
// media.settlar.io HLS (Task 150: UA-gated master, raw direct cards +
// requestHeaders, sub+dub, 8-10 VTT subs in-source-proxied)
import { AniPm } from './AniPm.js';
// (AniBD import REMOVED 2026-10 — source removed by user request.)
import { TwoDhive } from './TwoDhive.js';
import { AniDoor } from './AniDoor.js';
// nowhdtime REMOVED 2026-09 (Task 96) — nhdapi.com 401s Render's egress at the
//   resolve step (server-held key class); zero deliveries from prod ever.
// pantyflix REMOVED 2026-10-26 (Task 360, user request) — pantyflix.org
//   ETIMEDOUT / .com CF-challenged ("Just a moment" 403) from Render's
//   datacenter egress; browser-attestation terminal class. Files deleted.
import { AnimeGG } from './AnimeGG.js';
import { Peckle } from './Peckle.js';
// aether.ist / beta.cinecat.eu family — Fem API gateway (fembox.aether.cx)
// powering the sites' flagship Febbox/SuperStream engine: direct CDN files up
// to 4K, source-provided srt/vtt subtitle tracks, dub-language tokens
// (token: per-user febbox_ui_token config > FEBBOX_COOKIES env, 2Peckle parity)
import { Aether } from './Aether.js';
import { HiAnime } from './HiAnime.js';
import { AnimeKai } from './AnimeKai.js';
import { AniChan } from './AniChan.js';
import { AnimeSuge } from './AnimeSuge.js';
import { AniVibe } from './AniVibe.js';
// Vivarium — vivarium.st (Task 614): signed multi-provider HLS aggregator
// (Hemera/Hermes 4K HDR + dub roster legs + headerless WebVTT sidecars; see
// src/nuvio/vivarium.cjs for the measured evidence log).
import { Vivarium } from './Vivarium.js';
// Kadar — kadar.lol / anigato.lol (Task 616): the owner-named new source.
// kadar.lol is the catalog layer; its episode pages embed the anigato.lol
// engine (anilistId-keyed /api/watch, Referer-gated HLS masters, up to 22
// subtitle languages, sub + dub lanes — see src/nuvio/kadar.cjs for the
// measured evidence log). Series S1 via atlantic's AniList mapping.
import { Kadar } from './Kadar.js';
// CineSrc — cinesrc.st (Task 619): the owner-ordered seal-port. The site's
// own challenge chain (bootstrap → stage-1 attestation → parallel pack PoW →
// single-use ticket → ticket decrypt) runs server-side in an isolated vm
// sandbox; see src/nuvio/cinesrc.cjs for the measured evidence log and the
// vidrock non-port verdict (CF managed-challenge wall).
import { CineSrc } from './CineSrc.js';
import { AniMoTVSlash } from './AniMoTVSlash.js';
// BollyFlix — movies/TV download links via bollyflix.photo (up to 4K)
import { BollyFlix } from './BollyFlix.js';
// Task 254 — RogMovies (rogmovies.one): ts-search Typesense API → nexdrive
//   mirrors → VegaDrive/gofile → DIRECT video URLs (up to 4K HEVC; Hindi
//   dual-audio; h5 movie + h3 series header shapes both handled)
import { RogMovies } from './RogMovies.js';
// Task 254 — MoviesMod (moviesmod.ai.in): domain from the shared domains.json
//   tracker → h4 quality rows → modrefer/modpro lockers → driveseed direct or
//   urlflix→gofile direct (up to 4K HEVC; Hindi-English dual audio)
import { MoviesMod } from './MoviesMod.js';
// 4KHDHub — movies/TV via 4khdhub.one (Task 186: label renamed from '4KHDHub.one'
// after Task 185 removed the duplicate '4khdhub' registration — same scraper/site)
import { FourKHDHubOne } from './FourKHDHubOne.js';
// (Cineby REMOVED Task 570 — user order, verified dead in production: the
// filmu singularity API 301s to vidly.pro and CF-hostiles the Render egress
// (Task 569 measurement); the filmu.cjs transport STAYS — VidEasy + the hub
// extractor chain still ride it. File deleted.)
// hindmoviez — movies/TV MKV (hshare.ink → workers.dev, 4K/1080p)
import { HindMoviez } from './HindMoviez.js';
import { PlayImdb } from './PlayImdb.js';
// Task 66: ported from the original repo (phoenix-hgs3 parity) — app.cloud-mb.xyz
// signed-URL API, 1080p HLS; delivered 4 cards in the orig-vs-mine A/B.
import { MovieBlast } from './MovieBlast.js';
// Re-added sources (from uploaded Nuvio scrapers — each with dedicated source file)
import { UHDMovies } from './UHDMovies.js';
// Nuvio provider sources — Batch 2 (each has its own dedicated source file)
import { VidEasy } from './VidEasy.js';
import { AnikotoTV } from './AnikotoTV.js';
import { AnimesDigital } from './AnimesDigital.js';
// itachi.tv — anime-only sub+dub via VidHawk REST API + MegaPlay fallback
//   VidHawk: 3 servers × 2 audio = 6 HLS streams + English VTT subtitles
//   MegaPlay: 2 fallback URLs (sub + dub) — resolved by Megaplay extractor
import { Itachi } from './Itachi.js';
// imdbplay.tech — movies/TV/anime via vidsrc.me backend (up to 4K)
//   Returns external embed URLs with enriched metadata from vidsrc.me API
import { IMDBPlay } from './IMDBPlay.js';
// raflix source REMOVED Task 148 (dead-source audit): raflixx.vercel.app
//   HTTP 402 — Vercel DEPLOYMENT_DISABLED.
// hindmovie.fit — movies/TV/anime via GDShine API (direct MKV, up to 4K)
import { HindMovie } from './HindMovie.js';
// rivestream.ru — multi-server direct HLS (11 providers, up to 4K)
import { RiveStream } from './RiveStream.js';
// ReAnime REMOVED Task 264 — upstream API is alive (search + flix verified
// from residential egress) but Cloudflare challenges EVERY production-egress
// transport (curl/got-scraping/node-child with full Chrome UA) at BOTH
// reanime.to and flixcloud.cc hops, and every public relay (allorigins 522/520,
// codetabs 522, cors.lol rate-limit). Egress-gated, not API-gutted.
// desiflix — movies/TV/anime via manifest.desitvhub.eu.org Stremio addon
//   Aggregates multiple upstream providers (flixsix.com MP4, vcdnx.com HLS,
//   peakstorm.top 4K). Scraper has built-in retry for cold-start 504s.
import { DesiFlix } from './DesiFlix.js';
import { WatchAPI } from './WatchAPI.js';
// dexter.pw — movies/TV/anime via its own HLS servers (Task 166): movies ship
//   per-tier DIRECT cards from open CDN masters (4K ceiling, ACAO *, Range
//   206 = native seek); anime episodes ship SUB/DUB adaptive cards through
//   /proxy (relative /api/v/ trees need UA injection + CORS), site-synced
//   VTT subtitles on every card. Non-anime TV is embed-only there → honest [].
import { Dexter } from './Dexter.js';
// (Nexa REMOVED Task 598 — owner order; the sealed plane served the banned
//   placeholder through the Task-597 audit window and its runtime is gone.)
// Task 487 (owner: "Check this repo, and add and integrate all the working
// sources it has … https://github.com/krouu-x/pmor.git"): the pmor provider
// set audited provider-by-provider with liveness+extraction+playability probes
// from BOTH the sandbox AND Render's egress before any integration. ONE new
// source verified and integrated — OneTouchTV (api3.devcorp.me AES-256
// armoured vod API: k-dramas/anime/anime-movies, per-episode multi-server
// lanes, card-level works bar, subtitle-file tracks). REJECTED WITH EVIDENCE:
// pmor's "vaplayer" provider = the SAME streamdata.vaplayer.ru API our
// existing PlayImdb source already rides (tmdb= param, same
// nextgencloudfabric headers, same strategicgrowthpartners.site masters —
// deeper: release-name mining + egress guards) → duplicate, not added;
// pmor's videasy lane (api.speedracelight.com) 404 on EVERY route from both
// egresses (no working videasy exists to upgrade to); zxcstreams (DNS-dead);
// dahmermovies (dir 200 sandbox but 403 from Render's IP + CF-challenged
// worker); hdghartv (API gone, SPA fallback on every path); streamflix
// (data.json 403 from Render — WAF-gated); castletv = our existing Castle
// source at lower depth; Showbox = febbox needing user cookies we don't hold;
// netmirror EXCLUDED by owner order. pmor's proxy layer is a cinepro-derived
// self-hosted m3u8 rewriter — strictly a subset of our /proxy → nothing to
// integrate.
import { OneTouchTV } from './OneTouchTV.js';
// (PersianStremio REMOVED Task 598 — owner order; the vercel.app host answers
//   HTTP 402 plan-limit on every route from every egress, measured Task 597.)
// MultiShows REMOVED Task 264 — dead from BOTH egresses: search returns 0,
// sitemaps cold-timeout, trending times out, slug-guess misses (16s → 0 cards
// locally AND on prod); the relay ladder is drowning (allorigins NETERR
// timeouts, codetabs 429/503/522) and the Livewire POST is unrelayable through
// GET-only public relays.
// videasyto REMOVED (user request) — source + file deleted; 'videasy' (player.videasy.net) stays.
// kmmovies REMOVED 2026-09 (Task 96) — w3.magiclinks.lol CF-gates Render's
//   egress at the resolve step (Tasks 86→88, egress IP never rotated);
//   zero deliveries from prod since Task 86.
// MovieLinkBD REMOVED Task 264 — CF managed-auto challenges EVERY egress
// including the sandbox (all 5 family mirrors 403 to got-scraping); the Task
// 260 solver is SOLVER_UNAVAILABLE on Render (no playwright in the build) and
// was UNSOLVED when attempted; watcher armed since Task 260 with 0 recovery.
// antarctica REMOVED 2026-09 (user request) — comet.feels.legal + TorBox
//   debrid source deleted entirely (see git history, Task 85).
// ─── Orphan sources (complete but never registered — batch add) ───
// All verified as complete with unique source IDs. Some use Nuvio scrapers,
// others use got-scraping or this.fetcher directly.
import { CineHDPlus } from './CineHDPlus.js';
import { Vidzee } from './Vidzee.js';
import { VixSrc } from './VixSrc.js';
import { AllWish } from './AllWish.js';
// ─── Task 110: Nuvio-repo providers (deobfuscated + live-verified) ────
// castle — api.hlowb.com AES-CBC API: multi-language AUDIO tracks + external
//   multi-language VTT subtitle files, direct HLS (ceiling FHD 1080p)
import { Castle } from './Castle.js';
// nxsha REMOVED 2026-10-26 (Task 360, user request) — direct egress CF-403
//   on every transport (Tasks 357/359 measured; free CORS relays gated too).
//   The NXSHA_PROXY owner option was the structural fix; user chose removal.
//   VidSrcSbs's separate web.nxsha.app EMBED row is unaffected (different
//   surface, its own provider list).
// asiantv1.lol — Asian dramas/movies/shows via its JSON API (direct HLS,
//   per-language servers, live height parsing; measured recon in AsianTV.js)
import { AsianTV } from './AsianTV.js';
// k-drama.in — KatDrama's own TMDB-keyed drama/anime/movie site; the site's
//   server grid rides the VidSync shard family + the FrameX API (both
//   server-resolvable, playability measured to MPEG-TS bytes; Task 571)
import { KDramaIn } from './KDramaIn.js';
// movies4u.gp — WordPress dual-audio download site (movies / web series / TV /
//   Hindi-dubbed anime / multi-country dramas), prints up to 2160p (Task 595):
//   fastdl direct rows resolved server-side, hubcloud page cards resolved at
//   play time by HubExtractor (extractor-proven to R2/PixelDrain finals)
import { Movies4U } from './Movies4U.js';
// Task 596 — vidbolt.xyz multi-server HLS (orion + callisto multi-language
// bridge + quantum), TMDB-native; real bytes verified per lane before the
// code landed (src/nuvio/vidbolt.cjs header). Anime rides the same TMDB path
// (Frieren S1E1 measured 8 language faces incl. sub/dub classes).
import { VidBolt } from './VidBolt.js';
// anisnatch — anisnatch.top anime hub (Task 120): encrypted-API RE (clean
//   cipher byte-verified against the site's own bundle), ~20 servers per
//   episode across sub/dub/soft-sub, direct HLS/TS with per-family Referer,
//   multi-language VTT subtitles, AniList-id matching
import { AniSnatch } from './AniSnatch.js';
// devideosrc — DeVideoSRC (meinecloud.click) IMDb-embed API, the product that
//   replaced the deleted MeineCloud flow (Task 126c). Signed-token page →
//   POST /api/resolve → hoster embeds resolved by the existing extractor chain
//   (Task 127 reverse engineering).
import { DeVideoSRC } from './DeVideoSRC.js';
// Task 380 — German source wave from the user-supplied Sources.zip drafts
// (webstreamr-family TypeScript, ported FAITHFULLY to this repo's ESM-JS
// conventions; getTmdbId arg order + TmdbId static helper adapted, no
// shared file touched). All are DE-labeled (CountryCode.de) and join the
// pool neutrally (no priority override — see per-file headers):
//   (KinoGer REMOVED Task 598 — owner order; CF 403s the Render datacenter IP
//                on every transport, measured Task 597.)
//   Filmpalast   filmpalast.to     movies+series, currentStreamLinks
//                data-player-url + STREAMING_HOSTS href filter
//   MegaKino     megakino20.com    movies, DLE search → nested player pages,
//                yg=token interstitial answered in-source
//   (HDFilme REMOVED Task 570 — user order, verified dead in production:
//   hd-filme.lat 301s to .skin = a DLE CMS rebuild with the old ?s= search
//   dead and CF on do=search — a site replacement needing a port, measured
//   Task 569. File deleted.)
//   VavooVod     vavoo.to family   movies+series, MediaHubMX JSON POST keyed
//                by TMDB id — direct playable entries, 4-mirror failover
//   Moflix       moflix-stream.xyz movies+series, window.bootstrapData
//                (balanced-brace), premium-locked skipped, meta.height ≤4K
import { FilmpalastTO } from './FilmpalastTO.js';
import { MegaKino } from './MegaKino.js';
import { VavooVod } from './VavooVod.js';
// (SerienStream import REMOVED Task 380 — terminal browser-attestation
//   class: every link-box data-play-url is a /r?t=<encrypted> frameBridge
//   token that only resolves after a Cloudflare TURNSTILE + Altcha solve
//   (episode page data-redirect-gate-tier="turnstile_altcha", measured
//   2026-10-28). The returned /r URLs are unplayable server-side — the
//   Task 360 precedent (mapple/nxsha/pantyflix) applies. Ported file kept
//   out of the tree; evidence trail in worklog Task 380.)
// (Filmo import REMOVED Task 380 — terminal IP-class block: filmo.to is
//   Google-frontend-fronted and 403s EVERY path/transport from datacenter
//   egress (direct fetch, got-scraping fallback, www. host — all 403,
//   measured 2026-10-28). Same terminal family as mapple.fun/nxsha. The
//   draft's own flow cannot pass without a residential egress.)
import { Moflix } from './Moflix.js';
// purstream + dahmermovies4k REMOVED (Task 111, user keep-or-remove rule):
//   prod-verified zero deliveries — purstream's API 403s Render's egress IP
//   class on every search (zero cards on the real deployment); dahmermovies4k
//   is double-gated (directory listing 403s Render egress AND file delivery
//   CF-challenges datacenter IPs). Source+provider files deleted; registry,
//   waves and UI all auto-sync via sourceRegistry.
// nxsha — RE-ADDED Task 112 as a full multi-server aggregator (34 servers,
//   16 web_support): curl → got-scraping → fetch transport ladder (the
//   Task-111 removal was decided off a got-scraping/fetch-only probe — curl
//   was never tried; curl passes the TLS-fingerprint gates that node's
//   handshake fails, measured on the nitro CDN class), per-server curl
//   sniff validation (no dead cards — the rive-citadel auth_key went
//   sign-expired within a day, so nothing is hardcoded), direct HLS +
//   direct-file cards up to 4K, OpenSubtitles multi-language subtitle
//   files for all, anime [SUB]/[DUB]/multi-audio in-band.

export { Source } from './Source.js';

export const createSources = (fetcher) => {
  const disabledSources = (process.env.DISABLED_SOURCES || '').split(',').filter(Boolean);

  const sources = [
    // multi
    // (MultiShows + CineFreak REMOVED Task 264 — see removal notes at the
    // import block above for the measured per-source verdicts.)
    new MovieBox(fetcher),
    new CineWave(fetcher),
    new WatchSeries(fetcher),
    new Necro(fetcher),
    new VidSrcSbs(fetcher),
    new VidLink(fetcher),
    // (vidup REMOVED Task 659 — see the import-block note; Render egress
    //  CF-blocked at the page hop, verified count=0 on 1.9.477 prod.)
    // vidking REMOVED Task 148 (dead-source audit): www.vidking.net DNS
    //   A-records empty globally (check-host.net 12-node evidence) — the
    //   domain dropped its records; the source shipped dead embed cards.
    //   The VidKing EXTRACTOR stays (resolves foreign vidking.net URLs).
    new VidFast(fetcher),
    // vegamovies (old VidKing-placeholder source) REMOVED Task 462 per the
    // owner's explicit removal authorization — MEASURED dead 2026-11-05:
    // vegamovies.enterprises answers fetch-failed (DNS/connection dead; the
    // 2026-10-27 record already had it 404-stub) and its only card was a
    // VidKing placeholder that nothing can resolve since the Task 148
    // VidKing extractor removal (production /debug/source: 1 card, format
    // null, dropped by the user path — a dead card riding the list).
    // The vegamovies FAMILY still delivers through VegaMovies Direct
    // (vegamovies2, untouched).
    // netlio REMOVED Task 126 (upstream data provider wiped — the
    // Watchout2025/api GitHub repo that hosted every HLS URL was reduced to a
    // 48-byte README; source + extractor deleted).
    // anime
    new AnimeFlix(fetcher),
    // anineko REMOVED 2026-09 (user request): upstream platform dead —
    // nekovault.online DB routes refuse all connections (Task 83/84 evidence).
    // AL
    // ES / MX
    new VerHdLink(fetcher),
    // DE
    // meinecloud REMOVED Task 126 (the meinecloud.click domain pivoted to a
    // different product — "DeVideoSRC" embed API; the old player pages the
    // source scraped no longer exist). DeVideoSRC itself is a potential
    // future source (IMDb-integrated embed API) if the user wants it RE'd.
    // IT — Eurostreaming and MostraGuarda removed (DNS dead)
    // New sources (additive — no existing source modified)
    // streamxtv — streamxtv.sbs direct streams (api.framextv.tech, 20
    // providers, up to 4K, multi-language subs) + megaplay anime (sub/dub)
    new StreamXTV(fetcher),
    // anikoto.cz — anime-only with sub/dub via megaplay.buzz
    new Anikoto(fetcher),
    // anikage.cc — anime-only with clean JSON API + og.bakayaro.live direct
    // HLS via /proxy (referer+origin; Task 140: search endpoint, koto/kiwi/
    // wave/dib servers, multi-language subtitles)
    new AniKage(fetcher),
    // 4animo.xyz — anime movies+series via kryzox API (Task 140): 4 servers ×
    // sub+dub, per-card-validated /p?t= HLS through /proxy (hls=1), subs
    new Animo(fetcher),
    // ani.pm — anime TV+movies via settlar embed → media.settlar.io HLS
    // (Task 150): sub+dub, per-card-validated master, UA-gated direct cards
    new AniPm(fetcher),
    // (anibd REMOVED 2026-10, user request — animeapps API cluster 404-drift
    //  measured 2026-10-01, zero prod deliveries; file deleted.)
    // 2dhive.com — MAL-ID-keyed anime archive via megaplay.buzz (sub/dub)
    new TwoDhive(fetcher),
    // allwish → anirex.to (Task 570 port — the old all-wish.me Laravel/AJAX
    // platform is gone; anirex is AniList-keyed with its own watch API)
    // anidoor.me — public sources.json templates + AniList GraphQL (sub/dub)
    new AniDoor(fetcher),
    // nowhdtime REMOVED 2026-09 (Task 96) — nhdapi.com gates Render egress.
    // pantyflix REMOVED 2026-10-26 (Task 360, user request) — CF/timeout
    // datacenter-egress gates; registration + files deleted.
    // animegg.org — anime sub+dub direct MP4 (720p/1080p)
    new AnimeGG(fetcher),
    // 2peckle / ShowBox — movies/series via FebBox (requires FEBBOX_COOKIE)
    // 2Peckle — ShowBox share flow → FebBox (FEBBOX_COOKIES token)
    new Peckle(fetcher),
    // aether — Aether/Cinecat family via the Fem API gateway (fembox.aether.cx):
    // SuperStream direct files up to 4K + srt/vtt subs + dub tokens (Task 303)
    new Aether(fetcher),
    // hianime.at — anime sub+dub HLS (pure JS, no Playwright)
    new HiAnime(fetcher),
    // animekai.at — anime sub+dub HLS via zokoanime.video (pure JS, uses curl)
    new AnimeKai(fetcher),
    // ─── Nuvio provider sources (each has its own dedicated source file) ───
    // All purely additive — no existing source modified. Each loads a CommonJS
    // provider module from src/nuvio/*.cjs and returns URL results with proper
    // meta for enriched metadata (quality, codec, sourceType, audioCodec, etc.)
    // Routing: HLS+Referer → /proxy, MP4+Referer → requestHeaders, direct → direct
    // (cineby REMOVED Task 570 — see the import-block note above.)
    // hindmoviez — movies/TV MKV (hshare.ink → workers.dev, 4K/1080p)
    new HindMoviez(fetcher),
    // playimdb — movies/TV HLS (scalableimpactgroup.site, 1080p)
    new PlayImdb(fetcher),
    // movieblast — movies/TV HLS (app.cloud-mb.xyz, 1080p) — Task 66 orig parity
    new MovieBlast(fetcher),
    // ─── Re-added sources (from uploaded Nuvio scrapers) ───
    // animezey REMOVED Task 148 (dead-source audit): animezey.com ENOTFOUND +
    //   worker ENOTFOUND + upstream blob-crypto break (Task 62) — triple-dead.
    // uhdmovies — movies-only (googleusercontent, 4K/1080p)
    new UHDMovies(fetcher),
    // ─── Nuvio provider sources — Batch 2 ───
    // videasy — movies/TV HLS (moon.ironwallnet.net, 10 speedracelight servers, Referer: vidking.net, up to 4K)
    new VidEasy(fetcher),
    // anikototv — anime-only sub+dub (megap.akirax.buzz, Referer: megaplay.buzz)
    new AnikotoTV(fetcher),
    // animeworldindia REMOVED 2026-09 (user request): infrastructure closed to
    // every reachable egress (sandbox 522 / Render 403 / zephyrix dead / no mirror).
    // animesdigital — anime-only (cdn.imagesskill.com, Portuguese sub/dub)
    new AnimesDigital(fetcher),
    // itachi.tv — anime-only sub+dub via VidHawk REST API + MegaPlay fallback
    new Itachi(fetcher),
    // imdbplay.tech — movies/TV/anime via vidsrc.me backend (up to 4K)
    new IMDBPlay(fetcher),
    // raflix REMOVED Task 148 (dead-source audit): raflixx.vercel.app HTTP 402
    //   — Vercel DEPLOYMENT_DISABLED killed the upstream deployment.
    // hindmovie.fit — movies/TV/anime via GDShine API (direct MKV, up to 4K)
    new HindMovie(fetcher),
    // rivestream.ru — multi-server direct HLS (11 providers, up to 4K)
    new RiveStream(fetcher),
    // (ReAnime REMOVED Task 264 — CF egress gate at both upstream hops.)
    // desiflix — movies/TV/anime via manifest.desitvhub.eu.org (multi-provider aggregation)
    new DesiFlix(fetcher),
    // watchapi — Task 666: Watchout2025/api static catalog (bigbang 4K
    //   multi-audio HLS + orion embedded-subs HLS + hls live subset
    //   cloudfront/rumble), TMDB-keyed via raw.githubusercontent; every
    //   host verified live from BOTH egresses before shipping
    new WatchAPI(fetcher),
    // dexter.pw — movies 4K direct CDN tiers + anime SUB/DUB proxied masters
    //   (Task 166 RE: /api/{movie,tv,subs/*}, UA-gated /api/v/ trees)
    new Dexter(fetcher),
    // (nexa REMOVED Task 598 — owner order.)
    // onetouchtv — Task 487: api3.devcorp.me AES-256 armoured vod API,
    //   k-dramas/anime/anime-movies, per-episode multi-server lanes,
    //   card-level works bar (dead masters skipped honestly), subtitle
    //   files attached when the wire carries absolute http(s) urls.
    //   Direct cards ride the NuvioExtractor no-Referer pass-through
    //   (kisskh/loklok masters measured bare-200 from both egresses).
    new OneTouchTV(fetcher),
    // movix.cash — French multi-host aggregator (Task 178 onboarding wave 1):
    //   uqload embeds extract to signed HLS through /proxy; the remaining
    //   embed hosts drop in the registry until their extractors land.
    new Movix(fetcher),
    // (persianstremio REMOVED Task 598 — owner order.)
    // anichan.net — anime sub+dub HLS (AniList ID, /api/watch/m3u8, 1080p)
    new AniChan(fetcher),
    // animesuge.at — anime sub+dub HLS via megaplay.buzz (1080p)
    new AnimeSuge(fetcher),
    // anivibe.me — Task 565: AniList-keyed anime (sub+dub 1080p) via the
    // megua direct-HLS family (API-free — the site's own discovery API is
    // measured IP-fenced from the Render egress; see src/nuvio/anivibe.cjs)
    new AniVibe(fetcher),
    // vivarium.st — Task 614: signed /api/es SSE discovery (first wave <1s),
    // one dub-roster leg, Referer-gated /api/c master through /proxy
    // (NuvioExtractor referer+hls law), soft-subs + Task-137 meta probe fills
    // real bandwidth/height. Measured 4K HDR-HEVC on 5 titles before shipping.
    new Vivarium(fetcher),
    // kadar.lol — the owner-named new source (Task 616): anigato.lol watch
    // engine, Referer-gated masters validated per resolve, /subfix-wrapped
    // multi-language sidecars, sub + dub lanes, S1 AniList mapping.
    new Kadar(fetcher),
    // cinesrc.st — the owner-ordered seal-port (Task 619): the site's own
    // challenge chain replayed server-side (vm sandbox + hybrid workers),
    // open-CDN masters validated per resolve, rank-ordered provider lanes.
    new CineSrc(fetcher),
    new AniMoTVSlash(fetcher),
    // bollyflix.photo — movies/TV download links (up to 4K, Hindi-English)
    // (2026-10-12 Task 254: domain moved bollyflix.free → bollyflix.photo)
    new BollyFlix(fetcher),
    // rogmovies.one — movies/TV direct links via nexdrive/gofile (up to 4K,
    // Hindi dual-audio; Task 254 port of the user-uploaded draft)
    new RogMovies(fetcher),
    // moviesmod.ai.in — movies/TV direct links via driveseed/gofile lockers
    // (up to 4K HEVC, Hindi-English dual audio; Task 254)
    new MoviesMod(fetcher),
    // 4khdhub (id fourkhdhubone) — movies/TV via HubCloud/HubDrive up to 4K
    // (Task 186: label '4KHDHub.one'→'4KHDHub'; sole registration of the site)
    new FourKHDHubOne(fetcher),
    // framextv.xyz — movies/TV/anime (sub+dub) via FrameX API (up to 4K HLS)
    new FrameX(fetcher),
    // cinejoy.pk (was cinejoy.to) — movies/TV/anime via Noise protocol, up to 4K
    new CineJoyAllInOne(fetcher),
    // nikastream.blog — anime sub+dub HLS via Anivexa API (multi-language subtitles)
    new NikaStream(fetcher),
    // (vidy REMOVED Task 570 — see the import-block note above.)
    // tenies.space — videodb.cloud direct-MP4 server (Task 419; multi-audio
    // GEO/RU/EN cards, whole-season serial lists, anime covered; quality
    // labels filename-first with the measured 4K-bucket rule)
    new Tenies(fetcher),
    // stellarrip REVIVED 2026-10 (user request) — the 2026-09 removal reason
    // (Task 82/83: egress-IP-class gate on the OLD stream step) is stale: the
    // site shipped a NEW protocol (/api/ui/session + /api/ui/playback PoW +
    // /api/ui/envelope) and a NEW CDN family (*.jordanblackwell.bid) whose
    // gate is USER-AGENT based (mobile UA passes, desktop 403s — Task 359
    // measured A/B). Full protocol trail in src/nuvio/stellarrip.cjs.
    // stellar.rip REMOVED 2026-10-26 (Task 360, user request) — CF-gated
    // entry from Render's datacenter egress; registration + files deleted.
    // HDHub4u v2 — movies/TV via new5.hdhub4u.cl sitemap search (up to 4K)
    new HDHub4uV2(fetcher),
    // MoviesHunt v2 — movies/TV/anime via new4.movieshunt.website → abhilinks
    // → hubcloud.ist → R2/GDrive finals (up to 2160p 4K HDR10+/DV, ESub;
    // Task 410 revival — upstream verified live first)
    new MoviesHuntV2(fetcher),
    // MoviesDrive v2 — movies/TV via new2.moviesdrive.cyou WP API (up to 4K, Task 521)
    new MoviesDriveV2(fetcher),
    // KatDrama — movies/TV via new.katmoviehd.top + new.katdrama.my (SvelteKit
    // NDJSON → kmhd/hubcloud/gdflix/mnmcloud/gofile; up to 4K, Task 209)
    new KatDrama(fetcher),
    // MkvDrama — mkvdrama.net (Task 646): Asian drama/movie direct MKV packs
    //   (AES-GCM handshake → ouo → container → pixeldrain finals; up to 4K when
    //   the release carries it; embedded soft-subs + the unified subs engine)
    new MkvDrama(fetcher),
    // Fli — fli.cx (Task 648): multi-server HLS (4K ladders + the site's own
    //   subtitle CDN 2-per-lang through /proxy; ephemeral tokens, 3min ttl)
    new Fli(fetcher),
    // Bingebang — bingebang.sx (Task 648): ticket-gated player stack (4K
    //   tiers; CF-challenge egress class — honest empties + proxy unblock)
    new Bingebang(fetcher),
    // ToonWorld4All — toon/anime via toonworld4all.me (search → archive
    // __PROPS__ → AES-CTR redirect decrypt → hubcloud/gdflix page cards
    // resolved downstream by HubExtractor; multi-audio Hindi dubs, Task 275)
    new ToonWorld4All(fetcher),
    // AnimeSalt — anime/toon via animesalt.cx (ravok.buzz multi-audio signed
    // HLS through /proxy — UA-gated master measured; caption SRTs on the
    // card; Task 446)
    new AnimeSalt(fetcher),
    // Gotaku — anime via gotaku.to (encrypted gotakudl.top player stack:
    // AES-GCM/HKDF API + playlists, AES-CTR segment heads; the addon serves
    // the decrypted tree via signed /gotaku routes; JA/EN servers measured,
    // Task 448)
    new Gotaku(fetcher),
    // (Vidly REMOVED Task 570 — see the import-block note above.)
    // Antarctica — Task 489: direct-file lanes (pixeldrain 206-seekable, no
    //   Referer → NuvioExtractor direct pass-through). Seed = One Pace recut
    //   catalog (sub+dub packs, per-episode original-episode bindings);
    //   self-grown index captures pixeldrain finals from our own rounds.
    new Antarctica(fetcher),
    // NekoWatch — nekowatch.xyz (Task 455): anime-only aggregator, 5 measured
    // live servers (sub+dub), soft-sub sidecars, 1080p ladders — the wrong-
    // title class fenced by the matchScore gate (see nekowatch.cjs header)
    new Nekowatch(fetcher),
    // AnimeCube — anime via animecube.live (Dailymotion/Rumble, 4K + goodSub,
    // Task 209) — ANIME_ONLY: skipped on non-anime movie requests
    new AnimeCube(fetcher),
    // (animelover REMOVED Task 598 — owner order.)
    // CineLite — anime via the cinelite.wtf embed player's ungated chain
    // (Task 222): vidnest direct HLS + megaplay embeds, sub+dub, multi-subs
    // — ANIME_ONLY, series-only (core CineLite API is Turnstile-gated)
    new CineLite(fetcher),
    // GogoAnime — gogoanime.by (dramastream WP): player-page server-side
    // decrypt → megavid.buzz/mal direct HLS (+subs) or megaplay.su embeds
    // (Task 223 RE) — ANIME_ONLY, series-only, Mega-family rows only
    new Gogo(fetcher),
    // VegaMovies Direct — movies/TV/anime via new2.vegamovies.futbol nexdrive→fastdl (up to 4K)
    new VegaMoviesNew(fetcher),
    // ─── Orphan sources (registered in batch — all additive) ───
    // cinehdplus — ES/MX series via cinehdplus.com
    new CineHDPlus(fetcher),
    // dahmermovies + dahmermovies4k REMOVED (Task 50, user request)
    // vidzee — 8 servers, multi-language embeds
    new Vidzee(fetcher),
    // vixsrc — VixSrc embed (requires MediaFlowProxy)
    new VixSrc(fetcher),
    // allwish — anirex.to (Task 570 port): AniList-keyed search/episodes/watch
    // APIs → flixcloud embed cards (sub+dub dual player)
    new AllWish(fetcher),
    // kmmovies REMOVED 2026-09 (Task 96) — magiclinks.lol CF-gates Render egress.
    // atlantic.st — movies/TV/anime via Aphrodite (4K, signed) + Artemis
    // (Orbit 4K multi-audio / Nova muxed), granite+natsuki subtitles, all
    // cards live-validated before shipping (Task 48)
    new Atlantic(fetcher),
    // vidora.ac — Dizipal (multi-audio 720p/1080p) + AnimeSalt/ZokoAnime/
    // AnimeGG sub+dub anime faces; measured lanes only, /proxy-wrapped ships
    // (Task 605)
    new Vidora(fetcher),
    // mapple.fun REMOVED 2026-10-26 (Task 360, user request) — CF-gated
    // entry + Turnstile attestation; registration + files deleted.
    // beta.cinecat.eu — ZCDN + febbox (public SuperStream proxy) + 13 xprime
    // servers + Lumen + vdrk multi-language subs, up to 4K HDR (Task 310)
    new Cinecat(fetcher),
    // (MovieLinkBD REMOVED Task 264 — CF managed-auto on every egress; the
    // Task 260 solver watch retired with the source. Task 58 chain is history.)
    // ─── Task 110: Nuvio-repo providers (user-requested sources) ───
    // castle — multi-language audio + multi-language subtitle FILES,
    //   direct HLS; anime rides the TV path (TMDB)
    new Castle(fetcher),
    // nxsha REMOVED 2026-10-26 (Task 360, user request) — datacenter-egress
    // CF wall on every transport; registration + files deleted.
    // anisnatch — anime hub (Task 120): [SUB]/[DUB]/[SOFT-SUB] server cards,
    //   direct HLS/TS up to the server's ceiling, multi-language VTT subs,
    //   AniList-id exact matching (anime movies via the movie path)
    new AniSnatch(fetcher),
    // devideosrc — German multi-host embed API (Task 127): doodstream /
    //   dropload / supervideo / mixdrop servers behind the meinecloud.click
    //   custom player, movies + series by IMDb id with catalog validation
    //   (honest zeros outside the ~34k-title catalog)
    new DeVideoSRC(fetcher),
    // ─── Task 380: German wave from user-supplied Sources.zip (additive) ───
    // (kinoger REMOVED Task 598 — owner order.)
    // filmpalast — filmpalast.to movies+series (currentStreamLinks player
    //   URLs + STREAMING_HOSTS-filtered hrefs)
    new FilmpalastTO(fetcher),
    // megakino — megakino20.com movies (DLE search → nested player pages,
    //   yg=token interstitial handled in-source)
    new MegaKino(fetcher),
    // (hdfilme REMOVED Task 570 — see the import-block note above.)
    // vavoovod — vavoo.to mirror family movies+series (MediaHubMX JSON POST
    //   keyed by TMDB id → direct playable entries, 4-mirror failover)
    new VavooVod(fetcher),
    // (serienstream registration REMOVED Task 380 — Turnstile+Altcha gated
    //   /r frameBridge tokens, unplayable server-side; see import block.)
    // (filmo registration REMOVED Task 380 — IP-class 403 wall on every
    //   transport from datacenter egress; see import block.)
    // moflix — moflix-stream.xyz movies+series (window.bootstrapData HTML
    //   bootstrap; premium-locked skipped; quality → meta.height up to 4K)
    new Moflix(fetcher),
    // antarctica REMOVED 2026-09 (user request) — source + provider deleted.
    // asiantv1.lol — Asian dramas/movies/shows (HK TVB / K-drama / C-drama),
    //   direct CORS-open HLS (1080p measured; height parsed live), one card
    //   per language server, fail-honest master validation, no /proxy needed
    //   (CORS *, no Referer gating — measured)
    new AsianTV(fetcher),
    // k-drama.in — KatDrama's own TMDB-keyed drama/anime/movie site (Task
    //   571): exact-id site discovery + the site's server grid resolved
    //   through the VidSync shard family and the FrameX API; dead servers
    //   (vidzee WASM, pvrplay, kisskh, modiplay, zxcstream — all measured)
    //   ship nothing, never a dead card.
    new KDramaIn(fetcher),
    // movies4u.gp — WordPress dual-audio download site, up to 2160p prints
    //   (Task 595): WP-REST discovery + scored title matching; fastdl.beer
    //   "G-Direct" rows resolve server-side to googleusercontent directs,
    //   hubcloud.mov rows ride the play-time HubExtractor (R2/PixelDrain
    //   finals measured with real MKV bytes); CF-dead hosters never ship.
    new Movies4U(fetcher),
    new VidBolt(fetcher),
  ].filter(source => !disabledSources.includes(source.id));

  // Task 575 (user: "make sure never show domain names to sources selection
  // list and provider list in configuration ui"): the display-label domain
  // law runs at BOOT, before any observer — /sources.json (provider cards),
  // the manifest descriptor titles, /api/status records — so a source whose
  // label is a bare domain ('k-drama.in' class) can never render one in any
  // UI surface. Wire bases (baseUrl/upstream hostnames) are untouched.
  for (const s of sources) {
    const clean = registry.sanitizeDisplayLabel(s.label);
    if (clean && clean !== s.label) s.label = clean;
  }

  // Task 110: auto-sync — every source's declared capabilities (Nuvio
  // routing, anime-only, gated hosts, tags) land in the shared registry
  // BEFORE any request/status/manifest can observe the sets. Adding or
  // deleting a source now updates the providers order, sources list, tags,
  // status kinds and extractor routing in one step.
  registry.registerSourceCapabilitiesAll(sources);

  return sources;
};
