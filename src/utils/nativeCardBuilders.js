// src/utils/nativeCardBuilders.js — Task 374: the native card builders
// extracted VERBATIM from StreamResolver.buildName/buildTitle so the browser
// preview bundle (public/formatter-engine.js) renders the EXACT same native
// name/title lines the server endpoint renders — one source of truth, three
// consumers: real resolver cards (delegation), the /api/formatter-preview
// endpoint (unchanged prototype call), and the client-side instant preview.
// The two builders are pure string work over urlResult.meta — no instance
// state (the endpoint already calls them via StreamResolver.prototype.X
// .call(null)), no node builtins: resolution/language/types are pure ESM
// tables, bytes is isomorphic, and the formatter functions come from the
// same CJS engine the client bundle ships.
import bytes from 'bytes';
import { Format } from '../types.js';
import { getClosestResolution } from './resolution.js';
import { flagFromCountryCode, languageFromCountryCode } from './language.js';
// Task 382: the old formatter.cjs engine is GONE (replaced by the real
// AIOStreams port in ./aioformatter). The native builders keep their two
// helpers: cleanReleaseTitle from the mechanical cardFormatHelpers
// extraction, formatSmartBitrate from the SAME aioformatter module the
// engine runs (one implementation everywhere).
import { cleanReleaseTitle } from './cardFormatHelpers.cjs';
import { formatSmartBitrate } from './aioformatter/index.js';

export function buildNativeName(urlResult) {
  const meta = urlResult.meta || {};

  // Quality label (phoenix emoji for all resolutions)
  const height = meta.height;
  const qualityLabel = height >= 2160 ? '4K'
    : height >= 1440 ? '1440p'
    : height >= 1080 ? '1080p'
    : height >= 720 ? '720p'
    : height >= 480 ? '480p'
    : height > 0 ? getClosestResolution(height)
    : null;

  // Source label + subsource (server name, provider, HubCloud server type, etc.)
  // Prefer serverName (set by the source — e.g. "Orbit", "Valenox", "Nova") over
  // extractorLabel (set by the extractor — e.g. "Nuvio"). The source knows
  // the specific server, while the extractor only knows the routing type.
  let sourcePart = null;
  if (meta.sourceLabel) {
    const subSource = meta.serverName || meta.extractorLabel || meta.provider || meta.subSource;
    sourcePart = (subSource && subSource !== meta.sourceLabel)
      ? `${meta.sourceLabel} · ${subSource}`
      : meta.sourceLabel;
  }

  // Task 486 (owner: "fix movies drives formats only its showing our addon
  // name for provider or servers, fix only the formats without breaking the
  // playable streams"): the player renders the HEAD of this name as the
  // card badge — it must lead with the REAL provider/server, not the addon
  // name. New order: 🐦‍🔥 <Source · Server> · <quality> · PhoeniX; cards
  // with no source label keep the legacy shape byte-identically. Display
  // strings only — url/meta/behaviorHints untouched.
  const parts = [];
  if (sourcePart) {
    parts.push(`🐦‍🔥 ${sourcePart}`);
    if (qualityLabel) parts.push(qualityLabel);
    parts.push('PhoeniX');
  } else {
    parts.push('🐦‍🔥 PhoeniX');
    if (qualityLabel) parts.push(qualityLabel);
  }

  // Download indicator for file-hosting sources
  // (toonworld4all joins Task 275 — same gdflix/hubcloud page-card class)
  if (['fourkhdhubone', 'moviesdrivev2', 'katdrama', 'toonworld4all'].includes(meta.sourceId)) {
    parts.push('📥');
  }

  if (urlResult.isExternal) parts.push('⚠️ external');

  return parts.join(' · ');
}

export function buildNativeTitle(urlResult) {
  const meta = urlResult.meta || {};
  const titleLines = [];

  // Line 1: Movie/show title (from source meta)
  // Task 119: cleaned — the native/fail-open card must render the CONTENT
  // title ("Inception (2010)"), never the raw release/page string
  // ("Inception (2010) (4KHDHub 2160p) [12.4GB]", dotted filenames, site
  // tags). Same cleaner the custom formatter's {stream.title} uses; the
  // raw string stays reachable via meta.releaseName / {stream.releaseName}.
  if (meta.title) titleLines.push(cleanReleaseTitle(meta.title) || meta.title);

  // Line 2: Technical specs — Quality · SourceType · Codec · AudioCodec · HDR · BitDepth
  const specs = [];

  // Quality
  const height = meta.height;
  if (height >= 2160) specs.push('2160p');
  else if (height >= 1440) specs.push('1440p');
  else if (height >= 1080) specs.push('1080p');
  else if (height >= 720) specs.push('720p');
  else if (height >= 480) specs.push('480p');
  else if (height > 0) specs.push(getClosestResolution(height));

  // Source Type (BluRay Remux, WebDL, etc.)
  if (meta.sourceType) specs.push(meta.sourceType);

  // Video Codec (HEVC, AVC, AV1)
  if (meta.codec) {
    specs.push(meta.codec);
  } else if (meta.codecs) {
    const codecStr = meta.codecs;
    if (codecStr.includes('avc1')) specs.push('AVC');
    else if (codecStr.includes('hvc1') || codecStr.includes('hev1')) specs.push('HEVC');
    else if (codecStr.includes('av01')) specs.push('AV1');
  }

  // Audio Codec (TrueHD, Atmos, DD+, DTS, etc.)
  if (meta.audioCodec) specs.push(meta.audioCodec);

  // Audio channels (5.1, 7.1, etc.) — show with audio codec
  if (meta.audioChannels) specs.push(meta.audioChannels);

  // HDR (Dolby Vision, HDR10+, HDR)
  if (meta.hdr) specs.push(meta.hdr);

  // Bit Depth (10-bit, 8-bit)
  if (meta.bitDepth) specs.push(meta.bitDepth);

  // Container/stream format
  if (urlResult.format === Format.hls) specs.push('HLS');
  else if (urlResult.format === Format.mp4) specs.push('MP4');

  // Bitrate — Task 302: auto-unit through the formatter's formatBitrate so
  // the built-in card speaks the user's "20Mbps/20Kbps" speed language:
  // ≥1 Mbps renders "~20 Mbps", sub-Mbps figures render "~716 Kbps" (the
  // old renderer hardcoded one-decimal Mbps, so Kbps-class streams showed
  // a misleading "~0.7 Mbps"). Provenance order unchanged: real HLS
  // BANDWIDTH first, then the honest direct-file estimate (bytes÷runtime,
  // §10c) or explicit title token (§10d). The "~" honesty convention: an
  // estimate/manifest figure, never presented as exact.
  const bitrateBps = Number(meta.bandwidth) > 0 ? Number(meta.bandwidth)
    : Number(meta.bitrateEstimate) > 0 ? Number(meta.bitrateEstimate) : null;
  if (bitrateBps) specs.push(`~${formatSmartBitrate(bitrateBps)}`);

  if (specs.length > 0) titleLines.push(specs.join(' · '));

  // Line 3: File size
  // Task 416c: HLS cards have NO byte channel at all (manifests carry
  // BANDWIDTH, not Content-Length) — when the resolver derived an estimated
  // footprint from the REAL manifest bandwidth × the title's REAL runtime,
  // render it with the "~" honesty convention the bitrate line already uses.
  // Real bytes always win; nothing fabricated when the runtime was unknown.
  if (meta.bytes) titleLines.push(`💾 ${bytes.format(meta.bytes)}`);
  else if (meta.sizeEstimate) titleLines.push(`💾 ~${bytes.format(meta.sizeEstimate)} (est)`);

  // Line 4: Audio languages with flags (e.g. "Audio: 🇮🇳 Hindi, 🇺🇸 English").
  // meta.countryCodes is the language-flag system: sources set it directly
  // or via buildStreamResults from the API's audioTracks field, and
  // flagFromCountryCode maps each code to its emoji. Deduped — sources
  // that merge defaults with title-parsed languages used to double up.
  if (meta.countryCodes && meta.countryCodes.length > 0) {
    const langs = [...new Set(meta.countryCodes
      .filter(cc => cc !== 'multi')
      .map(cc => {
        const lang = languageFromCountryCode(cc);
        const flag = flagFromCountryCode(cc);
        return lang && lang !== 'Multi' ? (flag ? `${flag} ${lang}` : lang) : '';
      })
      .filter(Boolean))];
    if (langs.length > 0) {
      titleLines.push(`Audio: ${langs.join(', ')}`);
    }
  }

  // Line 4b: Task 285 — source-provided subtitle tracks (meta.subtitles:
  // Dexter/NikaStream/AniSuge/atlantic-class sources ship them WITH the
  // stream). The picker lists them per card already; the card now SAYS so.
  // Rendered from the tracks' own lang codes — same table as the Audio
  // line — capped so a 20-track source can't wallpaper the card.
  if (Array.isArray(meta.subtitles) && meta.subtitles.length > 0) {
    const codes = [];
    const seen = new Set();
    for (const t of meta.subtitles) {
      const code = String(t?.lang || '').split('-')[0].toLowerCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
    }
    if (codes.length > 0) {
      const shown = codes.slice(0, 4).map((code) => {
        const lang = languageFromCountryCode(code);
        const flag = flagFromCountryCode(code);
        return flag ? `${flag} ${lang}` : lang;
      });
      const rest = codes.length - shown.length;
      titleLines.push(`Subs: ${shown.join(', ')}${rest > 0 ? ` +${rest} more` : ''}`);
    }
  }

  // Line 5: Release group (if parsed from filename)
  if (meta.releaseGroup) {
    titleLines.push(`🏷️ ${meta.releaseGroup}`);
  }

  // Line 5b: Streaming platform + special tags
  const extraTags = [];
  if (meta.streamingPlatform) extraTags.push(meta.streamingPlatform);
  if (meta.specialTags) extraTags.push(meta.specialTags);
  if (meta.resolutionLabel) extraTags.push(meta.resolutionLabel);
  // Task 506 — the gist badge channel (§8e meta.badgeList, the owner's
  // 221-filter badge config) now reaches the native face ADDITIVELY: only
  // tokens whose normalized text is not already carried by the assembled
  // lines (structured codec/channels/sourceType/platform fields, specialTags,
  // language lists) are appended — so SEADEX / CRITERION / TRUE-HUE /
  // REGRADED / subtitle / extra streaming tokens surface without
  // duplicating '5.1', 'Hindi', 'WEB-DL' or any §8c tag. No hardcoding: the
  // gist stays the single source of tokens — new gist filters flow through
  // automatically. Cards without a badgeList render byte-identically (the
  // no-invention law); the segment caps at 12 tokens so a multi-language
  // release cannot bloat the face.
  if (Array.isArray(meta.badgeList) && meta.badgeList.length) {
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
    const covered = norm(`${titleLines.join('\n')} ${extraTags.join(' · ')}`);
    const gistOnly = [];
    for (const b of meta.badgeList) {
      const nb = norm(b);
      if (!nb || covered.includes(nb)) continue;
      if (gistOnly.some((t) => norm(t) === nb)) continue;
      gistOnly.push(String(b).slice(0, 40));
    }
    if (gistOnly.length) extraTags.push(gistOnly.slice(0, 12).join(' · '));
  }
  // Task 118: the former "⚠️ no seek" title suffix (HubCloud non-seekable
  // servers) became a flag so meta.title stays a clean display title.
  if (meta.noSeek) extraTags.push('⚠️ no seek');
  if (extraTags.length > 0) {
    titleLines.push(`📌 ${extraTags.join(' · ')}`);
  }

  // Line 6: Source link
  const sl = meta.sourceLabel;
  if (sl && sl !== urlResult.label) {
    titleLines.push(`🔗 ${urlResult.label} from ${sl}`);
  } else {
    titleLines.push(`🔗 ${urlResult.label}`);
  }

  return titleLines.join('\n');
}
