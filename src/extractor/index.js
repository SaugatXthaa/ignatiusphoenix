// src/extractor/index.js
// Ported from research/webstreamr-mbg/src/extractor/index.ts

import { DoodStream } from './DoodStream.js';
import { Dropload } from './Dropload.js';
import { ExternalUrl } from './ExternalUrl.js';
import { FileMoon } from './FileMoon.js';
import { Fsst } from './Fsst.js';
import { HBLinks } from './HBLinks.js';
import { HDStream4U } from './HDStream4U.js';
import { HubExtractor } from './HubExtractor.js';
import { LuluStream } from './LuluStream.js';
import { MovieBox } from './MovieBox.js';
import { MixDrop } from './MixDrop.js';
import { SaveFiles } from './SaveFiles.js';
import { StreamEmbed } from './StreamEmbed.js';
import { SuperVideo } from './SuperVideo.js';
import { Vidara } from './Vidara.js';
import { Vidsonic } from './Vidsonic.js';
import { VidKing } from './VidKing.js';
// DirectStream — passthrough for direct playable CDN URLs (CineWave HdHub, Fmovies)
import { DirectStream } from './DirectStream.js';
import { EmbedResolver } from './EmbedResolver.js';
// netlio extractor REMOVED Task 126 (upstream data provider wiped — source deleted)
// AnimeDirect — passthrough for anime HLS/MP4 URLs (AniNeko, HiAnime, etc.)
import { AnimeDirect } from './AnimeDirect.js';
// Megaplay — megaplay.buzz / vidtube.site embed pages (Anikoto, StreamXTV anime)
import { Megaplay } from './Megaplay.js';
// Gotaku — gotakudl.top embed pages (Gotaku source, Task 448)
import { GotakuExtractor } from './GotakuExtractor.js';
// VidHawk — vidhawk.buzz embed pages (Itachi source) — REST API → HLS + subs
import { VidHawk } from './VidHawk.js';
// (ReAnime extractor REMOVED Task 264 with the source — /reanime-proxy URLs no longer exist.)
// AnirexEmbed — Task 570: the allwish (anirex.to) player-card claimer —
// ships the episode's flixcloud.cc dual-audio player as an externalUrl card
// (server-side resolution is the Task-264 terminal CF class; the page plays
// in the client's web view). Claims ONLY sourceId 'allwish'.
import { AnirexEmbed } from './AnirexEmbed.js';
// Pantyflix extractor REMOVED 2026-10-26 (Task 360, user request) — the
// source (and its direct-MP4 passthrough extractor) is deleted.
// AnimeGG — routes animegg.org MP4 through /proxy with Referer
import { AnimeGG as AnimeGGExtractor } from './AnimeGG.js';
// 2Peckle — passthrough for shegu.net direct MKV/HLS URLs
import { Peckle as PeckleExtractor } from './Peckle.js';
// Aether — passthrough for Fem API (fembox.aether.cx) / SuperStream CDN URLs
import { Aether as AetherExtractor } from './Aether.js';
// HiAnime — routes aniwatchtv.uk HLS through /proxy with Referer
import { HiAnime as HiAnimeExtractor } from './HiAnime.js';
// AnimeKai — routes aniwatchtv.uk HLS through /proxy with Referer (same backend as HiAnime)
import { AnimeKai as AnimeKaiExtractor } from './AnimeKai.js';
// Nuvio — wraps Nuvio provider streams with /proxy when Referer is needed
import { NuvioExtractor } from './NuvioExtractor.js';
// VidZee — dedicated resolver for player.vidzee.wtf embeds (TMDB API → HLS).
// Task 25: the ported extractor existed but was never registered — vidzee
// embeds fell through to EmbedResolver, which can't resolve the JS app, so
// the VidZee source shipped 0 streams in production.
import { Vidzee } from './Vidzee.js';
// VidSrcMe — Task 30: vidsrc.me/vidsrcme.ru chain (necro embeds) — data API +
// per-5-min-window ChaCha20 WASM decrypt + generate.php JWT → /proxy HLS.
import { VidSrcMe } from './VidSrcMe.js';
// UnlimPlay — Task 92: unlimplay.com Spanish multi-server aggregator (CineHDPlus
// delivery) — EMBEDS map + _sl=1 async loader + f.php?_hlsextract=1 worker.
import { UnlimPlay } from './UnlimPlay.js';
// UqLoad — Task 178: uqload.<tld> embed pages (Movix delivery) — p.a.c.k.e.d
// jwplayer setup → signed HLS master; playback rides /proxy with the
// measured site-level referer (embed-style referers are CDN-blocked).
import { UqLoad } from './UqLoad.js';
// Waaw — Task 179 (wave 2): waaw.to /e|f/<id> embeds (Movix delivery) —
// full get_md5.php protocol RE'd (see file header); bounded honest resolve.
import { Waaw } from './Waaw.js';
// Vidmoly — Task 179 (wave 2): vidmoly.<tld> embed-*.html (Movix delivery) —
// measured manual redirect-map walk (auto-follow strips the id); currently
// upstream-dead ids (10/10 titles not-found) — honest zero until revival.
import { Vidmoly } from './Vidmoly.js';
// Veev — Task 181 (wave 3): veev.to /e|f/<id> (Movix delivery) — gi API +
// LZW decode chain fully RE'd → direct veevcdn MP4 (UA-gated, native Range).
import { Veev } from './Veev.js';
// Coflix — Task 181 (wave 3): coflix.upn.one/#<hash> (Movix delivery) —
// AES-CBC envelope (derived KEY/IV) over /api/v1/video; currently
// upstream-dead ids (3/3 not-found) — honest zero until revival.
// Wishonly — Task 181 (wave 3) → Task 184 REVIVAL: wishonly.site / StreamHG.
// The Task 181 dormancy (datacenter tarpit: /stream hung 4/4 >90s from
// Render's IP) LIFTED on the 2026-10-05 re-check — /d/ 580ms and /e/ 249ms
// from prod egress (rawfetch measured). The hls4 token stays IP-bound to the
// extracting egress, so cards ride /proxy same-egress (f60c639 contract).
import { Wishonly } from './Wishonly.js';
import { Coflix } from './Coflix.js';

export { Extractor } from './Extractor.js';
export { ExtractorRegistry } from './ExtractorRegistry.js';

export const createExtractors = (fetcher, logger) => {
  const disabledExtractors = (process.env.DISABLED_EXTRACTORS || '').split(',').filter(Boolean);

  const hubExtractor = new HubExtractor(fetcher, logger);

  return [
    // AnimeGG — routes animegg.org MP4 through /proxy with Referer
    new AnimeGGExtractor(fetcher, logger),
    // 2Peckle — passthrough for shegu.net direct MKV/HLS URLs
    new PeckleExtractor(fetcher, logger),
    // Aether — passthrough for Fem API / SuperStream CDN URLs (keeps meta:
    // subtitles + audioTracks + quality riding through to the resolver)
    new AetherExtractor(fetcher, logger),
    // HiAnime — routes aniwatchtv.uk HLS through /proxy with Referer
    new HiAnimeExtractor(fetcher, logger),
    // AnimeKai — routes aniwatchtv.uk HLS through /proxy with Referer
    new AnimeKaiExtractor(fetcher, logger),
    // Nuvio — wraps Nuvio provider streams with /proxy when Referer is needed
    new NuvioExtractor(fetcher, logger),
    // AnimeDirect — passthrough for anime HLS/MP4 URLs
    new AnimeDirect(fetcher, logger),
    // Megaplay — megaplay.buzz / vidtube.site embed pages (Anikoto, StreamXTV anime)
    new Megaplay(fetcher, logger),
    // Gotaku — gotakudl.top embed pages (Gotaku source, Task 448): encrypted
    // player stack resolved at request time; ships /gotaku/hls signed cards
    // served by the addon's own decrypting routes
    new GotakuExtractor(fetcher, logger),
    // VidHawk — vidhawk.buzz embed pages (Itachi source) — REST API → HLS + subs
    new VidHawk(fetcher, logger),
    // (ReAnime extractor REMOVED Task 264 with the source.)
    // HubCloud extractors (must come first — handles hubcloud/hubdrive/hubcdn)
    hubExtractor,
    new HBLinks(fetcher, logger, hubExtractor),

    // Direct video host extractors (no MediaFlowProxy needed)
    new DoodStream(fetcher, logger),
    new Dropload(fetcher, logger),
    new FileMoon(fetcher, logger),
    new Fsst(fetcher, logger),
    new HDStream4U(fetcher, logger),
    new LuluStream(fetcher, logger),
    new MovieBox(fetcher, logger),
    new SaveFiles(fetcher, logger),
    new StreamEmbed(fetcher, logger),
    new SuperVideo(fetcher, logger),
    // MixDrop — mixdrop.* embeds → MDCore.wurl direct MP4 (verhdlink mirrors)
    new MixDrop(fetcher, logger),
    new Vidara(fetcher, logger),
    new Vidsonic(fetcher, logger),

    // VidKing — speedracelight API fallback (TMDB-based)
    new VidKing(fetcher, logger),

    // Cinepro-org/core ports (additive — placed before fallback)
    // DirectStream — passthrough for direct playable CDN URLs
    new DirectStream(fetcher, logger),
    // VidZee — dedicated player.vidzee.wtf resolver (claims before the
    // generic EmbedResolver fallback, whose page-scrape can't read the JS app)
    new Vidzee(fetcher, logger),
    // VidSrcMe — Task 30: necro's vidsrc.me embeds → direct HLS via decoded
    // vidsrcme.ru chain (WASM decrypt + IP-bound JWT → /proxy). Claims before
    // the generic EmbedResolver fallback, which cannot execute the chain.
    new VidSrcMe(fetcher, logger),
    // UnlimPlay — Task 92: unlimplay.com embed pages (CineHDPlus delivery).
    // Must claim BEFORE EmbedResolver/ExternalUrl — the aggregator page is a
    // JS+PHP app the generic fallback cannot read, and ExternalUrl would list
    // the embed as an unplayable external card.
    new UnlimPlay(fetcher, logger),
    // UqLoad — Task 178: uqload embeds (Movix delivery). Claims before the
    // generic EmbedResolver fallback, which cannot unpack the jwplayer setup.
    new UqLoad(fetcher, logger),
    // Waaw — Task 179 (wave 2): waaw.to embeds (Movix delivery). Claims
    // before the generic fallback; the get_md5 gate is browser-integrity
    // bound — bounded honest resolve, no retry spirals (see file header).
    new Waaw(fetcher, logger),
    // Vidmoly — Task 179 (wave 2): vidmoly embeds (Movix delivery). Manual
    // redirect-map walk (auto-follow strips the id); upstream-dead ids ship
    // honest zero (see file header).
    new Vidmoly(fetcher, logger),
    // Veev — Task 181 (wave 3): veev embeds (Movix delivery). Claims before
    // the generic fallback; direct veevcdn MP4 via /proxy (TLS-fingerprint
    // gate, measured 206 end-to-end).
    new Veev(fetcher, logger),
    // Wishonly — Task 181 wave 3 (full RE) → Task 184 REVIVAL → Task 186
    // SAME-EGRESS TOKEN GATE: the 184 re-check measured only the PAGE tier
    // (/d/ /e/ fast from prod) — the /stream/<token> tier STILL tarpits
    // Render's egress (Task 186: hang >60s ×3 same-egress; cross-IP fast-403
    // unchanged). The extractor now self-gates: tokens are probed from the
    // serving egress before any card ships (6s cap) — honest zero while the
    // tarpit persists, automatic revival when it lifts. No manual dormancy.
    new Wishonly(fetcher, logger),
    // Coflix — Task 181 (wave 3): coflix fragment-hash embeds (Movix
    // delivery). AES-CBC envelope decrypt; upstream-dead ids ship honest
    // zero (see file header).
    new Coflix(fetcher, logger),
    // AnirexEmbed — Task 570: allwish's flixcloud.cc player → externalUrl
    // card (claims sourceId 'allwish' only; before the generic fallbacks).
    new AnirexEmbed(fetcher, logger),
    // EmbedResolver — generic fallback for embed pages (vidsrc.to, vidzee, voe, etc.)
    new EmbedResolver(fetcher, logger),

    // Fallback — must come last
    new ExternalUrl(fetcher, logger),
  ].filter(extractor => !disabledExtractors.includes(extractor.id));
};
