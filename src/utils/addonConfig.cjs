// src/utils/addonConfig.cjs
//
// Task 98 — ADDON CONFIG layer for the same-to-same configure UI.
//
// A configured install encodes the whole config JSON into the manifest URL
// path:  https://host/<segment>/manifest.json
//   - segment = URI-encoded JSON, or "z" + base64url(deflate-raw(json)) when
//     the browser's CompressionStream produced a shorter blob (the UI picks
//     whichever is shorter, exactly like the reference implementation).
// Stremio then appends every config key to EVERY resource request as query
// params (e.g. /stream/movie/tt.json?source_4khdhub=on&res_1080=on).
//
// FAIL-OPEN CONTRACT (Task 94 heritage): an absent/empty/unparseable config
// means the legacy full-registry, unfiltered behavior — byte-identical to a
// pre-config install. Unknown keys are ignored. No config key can ever make
// /stream fail; the config layer only ever narrows or reformats results.

const zlib = require('zlib');

// Task 102: the exact "Default" template pair that shipped before the preset
// became the native pre-UI format. Saved configs carrying this exact pair are
// migrated to unset (see normalizeConfig) so those installs see the same
// native format every unconfigured install sees.
const OLD_DEFAULT_TEMPLATES = Object.freeze({
  name: '🐦‍🔥 PhoeniX · {stream.resolution::exists["{stream.resolution}"||""]}{stream.source::exists[" · {stream.source}"||""]}',
  description: '{stream.title}',
});
// Task 382: the Task 103 pass-through pair — PhoeniX-only vocabulary the
// REAL AIOStreams engine (src/utils/aioformatter) renders as
// {invalid_expression(...)} markers (the same-to-same error law). The exact
// pair migrates to unset exactly like the Task 102 pair: the native card
// builders own the Default look. Shared shape with the client's
// LEGACY_DEFAULT_FORMATTER_PAIR (cardFormatHelpers.isLegacyDefaultFormatterPair
// is the canonical helper — this .cjs mirror keeps normalizeConfig
// dependency-clean).
const LEGACY_PASSTHROUGH_TEMPLATES = Object.freeze({
  name: '{stream.provider}',
  description: '{stream.fullTitle}',
});

// ── Source metadata for the configure page (/sources.json) ──────────────
// Curated from the Task 78/83 per-source audits + known site behavior.
// tags: [quality lead first, then speed/coverage tags]. Anime/movie-only
// classification comes from the registry + ANIME_ONLY_SOURCE_IDS.
const SOURCE_TAGS = {
  // ('4khdhub' REMOVED Task 185 — duplicate registration of fourkhdhubone)
  'fourkhdhubone':  ['4K', '1080p', 'Mainstream', 'Series', 'Direct'],
  'hdhub4uv2':      ['4K', '1080p', 'Hindi', 'Dual Audio', 'WEB-DL', 'Series'],
  'moviesdrivev2':  ['4K', '1080p', 'Direct', 'Series', 'Dual Audio', 'Anime'],
  // Task 209 — user-uploaded drafts ported live-verified
  'katdrama':       ['4K', '1080p', 'Hindi', 'Dual Audio', 'Series', 'Direct'],
  'animecube':      ['Anime', '4K', 'HLS', 'Subtitles', 'Dub', 'Fast'],
  // Task 646 — mkvdrama.net: Asian drama/movie direct MKV packs (pixeldrain
  //   direct finals; every quality tier ranked 4K-first; embedded soft-subs +
  //   the unified subs engine; CF-managed-challenge egress class measured —
  //   challenge-aware honest empties, Render got-scraping rung pending measure)
  'mkvdrama':       ['Direct', '1080p', 'Series', 'Subtitles', 'Drama'],
  // Task 648 — fli.cx: multi-server HLS aggregator (Flicx/Vega/Sirius/Rigel/…
  //   measured 4K ladders; imdb-keyed sources+subtitles APIs — 696/615 tracks
  //   measured; TLS-shaped header gate passed by got-scraping + prod /proxy
  //   whole-tree injection; ephemeral source tokens → 3min ttl)
  'fli':            ['4K', '1080p', 'HLS', 'Subtitles', 'Multi-Server', 'Fast'],
  // Task 648 — bingebang.sx: ticket-gated player stack (XOR page config →
  //   SHA-256-CTR payload → per-server resolve; 2160p/1080p declared tiers;
  //   resolve-time subs in ALL languages; CF-managed-challenge egress class
  //   measured — honest empties + BINGEBANG_PROXY|ALL_PROXY unblock wired)
  'bingebang':      ['4K', '1080p', 'Subtitles', 'Multi-Server'],
  // movieshuntv2 REVIVED Task 410 — 4K verified on new4 (2160p HDR10+/DV
  // R2 finals; ESub baked), anime season packs + series + movies.
  'movieshuntv2':    ['4K', '1080p', 'Hindi', 'Dual Audio', 'Series', 'Anime'],
  // (cinefreak tags REMOVED Task 264 — source removed: OAuth+Turnstile mint gate.)
  'bollyflix':      ['4K', '1080p', 'Hindi', 'Dual Audio', 'Regional'],
  'vegamovies2':    ['4K', '1080p', 'Regional', 'Direct', 'Dual Audio', 'Anime'],
  // ('vegamovies' old-source tags REMOVED Task 462 — source removed per the
  //  owner's explicit authorization; see src/source/index.js registry note)
  'moviebox':       ['Fast', '1080p', 'Regional', 'Anime', 'Indie'],
  'cinewave':       ['HLS', '4K', '1080p', 'Mainstream', 'Series', 'Subtitles', 'Anime'],
  // Task 614: vivarium.st — signed multi-provider aggregator, 4K HDR + dubs.
  'vivarium':       ['HLS', '4K', '1080p', 'Mainstream', 'Series', 'Subtitles', 'Dub', 'Anime', 'Fast'],
  // Task 616: kadar.lol / anigato.lol — the owner-named new source (anigato
  // watch engine, Referer-gated masters, up to 22 sub languages, sub + dub).
  'kadar':          ['HLS', '1080p', 'Series', 'Subtitles', 'Dub', 'Anime', 'Fast'],
  // Task 619: cinesrc.st — the owner-ordered seal-port (server-side challenge
  // chain, open-CDN masters, rank-ordered provider lanes, movie + series).
  'cinesrc':        ['HLS', '1080p', 'Mainstream', 'Series', 'Fast'],
  'vidfast':        ['HLS', '4K', '1080p', 'Mainstream', 'Series', 'Fast'],
  // Task 178: movix.cash — French multi-host aggregator (uqload HLS wave 1)
  'movix':          ['HLS', '1080p', 'Mainstream', 'Series', 'Fast'],
  'vidlink2':       ['HLS', '4K', '1440p', '1080p', 'Mainstream', 'Classic TV', 'Fast', 'Anime'],
  // vidking REMOVED Task 148 — www.vidking.net DNS A-records empty globally
  // (check-host.net multi-location evidence); source shipped dead embeds.
  'vidsrcsbs':      ['HLS', '1080p', 'Mainstream'],
  // (vidy + vidly tags REMOVED Task 570 — sources removed per user order after
  //  production verification: vidy's city-server API IP-gates the Render
  //  egress; vidly.pro 403s every surface from Render (Task 465/569).)
  // Task 565 — AniVibe (anivibe.me): anime sub+dub server-discovery API
  // (1080p masters TS-verified; referer-gated lanes through /proxy)
  'anivibe':        ['HLS', '1080p', 'Multi-Server', 'Subtitles', 'Anime', 'Dub'],
  // Task 571 — k-drama.in: KatDrama's own TMDB-keyed drama/anime/movie site;
  // the site's server grid (VidSync shard family + FrameX API, real audio
  // tracks + subtitle channels; 1080p measured, 4K via the FrameX rungs)
  'kdramain':       ['HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Drama', 'Anime'],
  // Task 595 — movies4u.gp: WordPress dual-audio download site (movies / web
  // series / TV / Hindi-dubbed anime / multi-country dramas), prints up to
  // 2160p; fastdl direct rows + hubcloud play-time hub rows (HubExtractor)
  'movies4u':       ['4K', '1080p', 'Hindi', 'Dual Audio', 'Direct', 'Drama', 'Anime'],
  // Task 596 — vidbolt.xyz: multi-server HLS (orion 1080p + callisto
  // multi-language DASH-bridge + quantum), native subs, anime via TMDB ids
  'vidbolt':        ['HLS', '1080p', 'Multi-Audio', 'Subtitles', 'Anime', 'Fast'],
  // Task 489 — Antarctica direct-file aggregator (pixeldrain 206-seekable
  // direct files; One Pace seed sub+dub, self-grown index, env R2 lanes)
  'antarctica':     ['Direct', '1080p', 'Anime', 'Subtitles', 'Dub', 'OnePace'],
  // Task 455 — nekowatch.xyz anime aggregator (5 measured live servers)
  'nekowatch':      ['Anime', 'HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Dub'],
  'watchseries':    ['HLS', '1080p', 'Series', 'Classic TV'],
  'necro':          ['HLS', '1080p', 'Multi-Source', 'Anime'],
  'videasy':        ['HLS', '4K', '1080p', 'Multi-Server', 'Subtitles'],
  // (cineby tags REMOVED Task 570 — source removed per user order: filmu
  //  API 301s to vidly.pro, CF-hostile to Render (Task 569 measurement).)
  'vixsrc':         ['HLS', '1080p', 'Regional'],
  'vidzee':         ['HLS', '1080p', 'Multi-Server', 'Subtitles'],
  'streamxtv':      ['HLS', '4K', '1080p', 'Multi-Provider', 'Anime'],
  'framextv':       ['HLS', '4K', '1080p', 'Anime', 'Subtitles'],
  'cinejoyaio':     ['HLS', '4K', '1080p', 'Subtitles', 'Series', 'Anime'],
  'atlantic':       ['HLS', '4K', '1080p', 'Multi-Audio', 'Anime'],
  // Task 605: vidora.ac — measured tags only (Dizipal 720p/1080p + anime
  // 1080p multi-audio; no 4K lane measured, so none claimed).
  // Task 606 re-tag: the shared hls.lol lanes now surface under the Vidora
  // source too (the atlantic shared-resolution memo) — the 4K class rides
  // them (Theia 3840x2160 GoT / Abigail 4K HDR10 PQ / Aphrodite 2160p
  // masters), the same measured law atlantic's own '4K' tag rests on.
  'vidora':         ['HLS', '4K', '1080p', 'Multi-Audio', 'Anime', 'Subtitles'],
  // (mapple tags REMOVED 2026-10-26 — source removed by user request, Task 360:
  //  Render-egress CF-gate + Turnstile attestation, browser-attestation class.)
  // (stellar + stellarrip tags REMOVED 2026-10/2026-10-26 — sources removed by
  //  user request; Task 357 terminal verdict + Task 360 CF-gate removal.)
  'anikoto':        ['Anime', 'HLS', 'Subtitles', 'Dub'],
  'anikototv':      ['Anime', 'HLS', 'Series'],
  'anikage':        ['Anime', 'HLS', 'Dub', 'Series', 'Subtitles'],
  'animo':          ['Anime', 'HLS', 'Dub', 'Series', 'Subtitles'],
  'anipm':          ['Anime', 'HLS', 'Dub', 'Series', 'Subtitles'],
  // (anibd tags REMOVED 2026-10 — source removed by user request; animeapps
  //  API cluster 404-drift measured 2026-10-01.)
  'animeflix':      ['Anime', 'HLS', 'Dub', 'Series'],
  '2dhive':         ['Anime', 'HLS', 'Movies Only'],
  'anidoor':        ['Anime', 'HLS', 'Dub'],
  // (pantyflix tags REMOVED 2026-10-26 — source removed by user request, Task 360.)
  'animegg':        ['Anime', 'HLS', 'Dub'],
  'peckle':         ['4K', '1080p', 'Mainstream', 'Series'],
  'hianime':        ['Anime', 'HLS', 'Dub', 'Subtitles'],
  'animekai':       ['Anime', 'HLS', 'Subtitles'],
  // animezey REMOVED Task 148 — animezey.com ENOTFOUND + worker ENOTFOUND +
  // upstream crypto break (Task 62); triple-dead upstream.
  'animesdigital':  ['Anime', 'Series Only', 'Dub'],
  'itachi':         ['Anime', 'HLS', 'Dub'],
  // (reanime tags REMOVED Task 264 — source removed: CF egress gate.)
  'allwish':        ['Anime', 'Sub+Dub', 'Embed'],
  'nikastream':     ['Anime', '4K', 'HLS', 'Subtitles', 'Dub'],
  // Task 222 — cinelite.wtf embed chain (vidnest direct HLS + megaplay)
  'cinelite':       ['Anime', '1080p', 'HLS', 'Subtitles', 'Dub'],
  // Task 223 — gogoanime.by (megavid direct HLS + megaplay.su embeds)
  'gogoanime':      ['Anime', '1080p', 'HLS', 'Subtitles', 'Dub'],
  'anichan':        ['Anime', 'HLS', '1080p'],
  'animesuge':      ['Anime', '4K', 'HLS', '1080p', 'Dub'],
  'animotvslash':   ['Anime', '1080p'],
  'hindmoviez':     ['4K', '1080p', 'Hindi', 'Regional', 'Series'],
  'hindmovie':      ['4K', 'Hindi', 'Regional', 'Anime'],
  'desiflix':       ['Multi-Provider', 'Regional', 'Series', 'Anime'],
  // (persianstremio tags REMOVED Task 598 — source removed by owner order.)
  'cinehdplus':     ['Regional', 'Series Only', 'HLS'],
  'verhdlink':      ['1080p', 'Direct', 'Movies Only'],
  // (movielinkbd tags REMOVED Task 264 — source removed: CF managed-auto gate.)
  'playimdb':       ['HLS', '1080p', 'Mainstream'],
  'imdbplay':       ['4K', 'HLS', '1080p', 'Mainstream', 'Anime'],
  // raflix REMOVED Task 148 — raflixx.vercel.app HTTP 402 (Vercel
  // DEPLOYMENT_DISABLED); upstream deployment killed by Vercel.
  'rivestream':     ['4K', 'HLS', '1080p', 'Multi-Server', 'Anime'],
  'movieblast':     ['HLS', '1080p', 'Mainstream'],
  // Task 490: uhdmovies gained the series lane (per-episode REMUX/x264/x265
  // release blocks on the same DriveSeed chain) — 'Movies Only' → 'Multi',
  // honest 'Remux' tag for the release class the site carries.
  'uhdmovies':      ['4K', '1080p', 'Direct', 'Multi', 'Dual Audio', 'Remux'],
  // (multishows tags REMOVED Task 264 — source removed: Livewire/relay collapse.)
};

// ── Config decode ────────────────────────────────────────────────────────

// Task 117: 'h' (hex) segments — CASE-PROOF config encoding.
// The z-segments are base64url, which is CASE-SENSITIVE: anything between the
// configure UI and the player that normalizes URL case (iOS paste flows, link
// previews, messaging apps, client-internal URL normalization) silently
// corrupts the payload — decodeSegment() returns null, the addon still
// INSTALLS (manifest route treats a failed decode as no-config), and every
// configured setting vanishes: native cards for every source and every
// stream, exactly the "no formats show at all" report. Hex digits survive
// both lower- and upper-casing, so the segment is decoded after a
// toLowerCase() normalization and is immune to that entire mangling class.
// 'z' stays accepted for every existing install.
function decodeSegment(segment) {
  if (!segment || typeof segment !== 'string') return null;
  try {
    if (segment.startsWith('z') || segment.startsWith('Z')) {
      const b64 = segment.slice(1).replace(/-/g, '+').replace(/_/g, '/');
      // r22 security-audit run-1 (configsync-bootstrap-seed-unbounded-store):
      // inflateRawSync without maxOutputLength inflated an ~11KB URL segment
      // into an 8MB config object (measured: 78MB RSS delta per request).
      // Legit configs are ≤64KB by the API contract — a 1MB output cap is
      // ~15× headroom; exceeding it throws into the existing catch → null.
      const json = zlib.inflateRawSync(Buffer.from(b64, 'base64'), { maxOutputLength: 1024 * 1024 }).toString('utf8');
      const parsed = JSON.parse(json);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
    }
    if (segment.startsWith('h') || segment.startsWith('H')) {
      const hex = segment.slice(1).toLowerCase();
      if (!/^[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0) return null;
      const json = zlib.inflateRawSync(Buffer.from(hex, 'hex'), { maxOutputLength: 1024 * 1024 }).toString('utf8');
      const parsed = JSON.parse(json);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
    }
    const json = decodeURIComponent(segment);
    const parsed = JSON.parse(json);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch {
    return null;
  }
}

// Parse the query params Stremio appends (config values ride as params).
// Returns the raw key/value map (strings). Absent → {}.
// Task 115: EMPTY/whitespace-only values are DROPPED — clients that save an
// addon through their native configure screen store untouched TEXT fields as
// "" and echo them on EVERY resource request (checkboxes are saved on/off and
// stay harmless). An empty echo previously CLOBBERED the path-segment's
// formatter templates (query-wins merge) — the exact "preview shows my
// format, Stremio/Nuvio show native cards" report. An empty param is
// indistinguishable from an untouched field, so it must never override.
function configFromQuery(query) {
  const out = {};
  if (!query) return out;
  for (const [k, v] of Object.entries(query)) {
    if (typeof v === 'string') { if (v.trim() !== '') out[k] = v; }
    else if (Array.isArray(v) && typeof v[0] === 'string' && v[0].trim() !== '') out[k] = v[0];
  }
  return out;
}

// Task 521 (owner: "add more quality selection option 576p 240p, 144p and unknown"): the
// tier ladder grows. 576p sits between 720 and 480 (PAL SD — heights 576..719 used to ride
// the 480 tier, so ABSENT res_576 inherits the 480 toggle, the same law res_1440 has with
// 1080). 240p/144p extend the low end — heights below 360 previously fell to rank 0 and
// were DROPPED whenever any whitelist was active, so ABSENT res_240/res_144 keep exactly
// that (off). res_unknown is the explicit Unknown tier: ABSENT key = legacy install, the
// fail-open law (no-height cards kept) stays byte-identical; PRESENT key obeys the toggle.
const RANKS = [2160, 1440, 1080, 720, 576, 480, 360, 240, 144];

// ── Task 609: quality-metadata FILTER ladders (owner: pengu.uk-style Source
// types / Codecs / HDR formats, "instead of preference make it filtering like
// our resolutions"; Resolutions keeps its own res_* ladder) ──
// UI key → resolver class token. The filter law is the res_* whitelist law
// cloned: a group is ACTIVE only when ≥1 key of that ladder is present in the
// config (the configure UI emits every key on/off explicitly, so "all
// selected" == "everything passes" and an unselected class == "that stream is
// never returned"); each ladder's *_unknown tier is the explicit Unknown class
// (cards whose metadata carries NO such tag) and mirrors res_unknown's law:
// ABSENT key = fail-open keep, PRESENT = obey.
const SOURCE_TYPE_CLASSES = {
  stype_remux: 'remux', stype_bluray: 'bluray', stype_webdl: 'webdl',
  stype_webrip: 'webrip', stype_hdtv: 'hdtv', stype_hdrip: 'hdrip',
  stype_dvdrip: 'dvdrip', stype_cam: 'cam', stype_ts: 'ts', stype_tc: 'tc',
  stype_scr: 'scr',
};
const CODEC_CLASSES = {
  vcodec_av1: 'av1', vcodec_hevc: 'hevc', vcodec_avc: 'avc', vcodec_vc1: 'vc1',
  vcodec_xvid: 'xvid', vcodec_divx: 'divx', vcodec_mpeg4: 'mpeg4',
};
const HDR_CLASSES = {
  hdr_dv: 'dv', hdr_hdr10p: 'hdr10p', hdr_hdr10: 'hdr10', hdr_hdr: 'hdr',
  hdr_sdr: 'sdr',
};

// Normalize a raw config map into the resolved options the resolver and the
// /stream route consume. Anything not explicitly configured stays "unset"
// (falsy) → legacy behavior. Unknown source keys are IGNORED (fail-open if
// they turn out to be the only keys).
function normalizeConfig(raw, { allSourceIds } = {}) {
  const cfg = {
    // source whitelist: null = no source_* keys present (all sources)
    sourceIds: null,
    // quality whitelist: null = no res_* keys present (all heights)
    heights: null,
    subtitlesDisabled: false,
    disableDirect: false,      // hide non-inline-playable (external player-page) cards
    minBytes: null,
    maxBytes: null,
    groupBy: null,             // 'provider' | 'quality' | null
    sortBy: null,              // 'size' | null
    providerOrder: null,       // [sourceId,...] | null
    maxTimeoutSec: null,       // 5..45 | null
    qualityCaps: null,         // Map<'<sourceId>_<height|unknown>', n> (0 = block tier)
    // Task 521: the Unknown resolution tier — null = legacy install (no
    // res_unknown key; no-height cards stay fail-open kept, byte-identical),
    // 'keep' | 'drop' = the user's explicit Unknown toggle.
    unknownHeights: null,
    // Task 609: quality-metadata filter groups — every field null = no key of
    // that ladder present = the filter INACTIVE (legacy installs byte-
    // identical). *Types are selected-class arrays; the *Unknown fields mirror
    // unknownHeights' law exactly (null = fail-open keep). Bitrate bounds are
    // bps, parsed from min/max_bitrate_mbps the same way min/max_size_gb is.
    sourceTypes: null,
    sourceTypesUnknown: null,
    codecTypes: null,
    codecUnknown: null,
    hdrTypes: null,
    hdrUnknown: null,
    minBitrateBps: null,
    maxBitrateBps: null,
    // Task 610: the Unknown-bitrate toggle (pengu parity). null = the key is
    // absent (legacy install) = the historical fail-open keep; 'keep'/'drop'
    // = the user's explicit choice. Independent of the range bounds: the
    // drop arms the filter chain on its own (hasAny).
    keepUnknownBitrate: null,
    formatterName: null,
    formatterDescription: null,
    // Task 266: official subtitle providers (subsource/subdl/wyzie/jimaku;
    // Task 270: OpenSubtitles removed). Absent keys → legacy fail-open: engine
    // runs with its
    // defaults (English, no dual) and only the keys the config carries.
    subKeys: null,             // {subsource_api_key:..., ...} — trimmed strings
    subPrimaryLangs: null,     // [ISO-639-1 codes] user order
    subSecondaryLangs: null,   // [ISO-639-1 codes] user order
    subDual: false,            // dual-subtitle merge toggle
    // Task 426: AI translation (StremioSubMaker port) — null = no tr_* keys
    // present; shape: { enabled, provider, targets, keys, model, workflow,
    // customUrl, customModel }.
    subTranslation: null,
    hasAny: false,
  };
  if (!raw || typeof raw !== 'object') return cfg;

  const known = allSourceIds instanceof Set ? allSourceIds : null;
  const picked = [];
  let sawSourceKey = false;
  for (const [k, v] of Object.entries(raw)) {
    if (k.startsWith('source_')) {
      sawSourceKey = true;
      const id = k.slice('source_'.length);
      if (v === 'on' || v === '1' || v === 'true') {
        if (!known || known.has(id)) picked.push(id);
      }
    }
  }
  if (sawSourceKey) {
    cfg.sourceIds = picked.length ? picked : [];
    cfg.hasAny = true;
  }

  const heights = [];
  let sawRes = false;
  for (const rank of RANKS) {
    let v = raw[`res_${rank}`];
    // Backward compat: installs configured before the 1440p option existed
    // carry no res_1440 key — QHD rode the 1080p tier then, so it inherits
    // the 1080p toggle's state. The current UI always emits res_1440
    // explicitly (on AND off), so new installs are never affected.
    if (rank === 1440 && v == null) v = raw.res_1080;
    // Task 521: the same inheritance for 576p — heights 576..719 rode the
    // 480p tier before 576p got its own checkbox, so an ABSENT res_576 key
    // inherits the 480p toggle's state (legacy installs keep 576p streams
    // exactly when they kept them before).
    if (rank === 576 && v == null) v = raw.res_480;
    if (v != null) {
      sawRes = true;
      if (v === 'on' || v === '1' || v === 'true') heights.push(rank);
    }
  }
  // Task 521: the Unknown tier — a stream with NO resolution tag anywhere.
  // ABSENT key = legacy install → null → the resolver keeps its fail-open law
  // (no-height cards are always kept). PRESENT key → obey it explicitly.
  // (Inline on-test — the shared `on` helper is declared below this block.)
  if (raw.res_unknown != null) {
    cfg.unknownHeights = (raw.res_unknown === true || raw.res_unknown === 'on' || raw.res_unknown === '1' || raw.res_unknown === 'true') ? 'keep' : 'drop';
    sawRes = true;
  }
  if (sawRes) {
    cfg.heights = heights;
    cfg.hasAny = true;
  }

  // r19 audit fix: boolean TRUE now counts as on() — the /stream path read
  // normalizeConfig's result (booleans dropped → false) while /subtitles
  // also accepted raw === true, so the same stored config toggled one path
  // but not the other. Both paths now resolve through this single rule.
  const on = (v) => v === true || v === 'on' || v === '1' || v === 'true';
  if (raw.subtitles_disabled != null) { cfg.subtitlesDisabled = on(raw.subtitles_disabled); cfg.hasAny = true; }
  if (raw.disable_direct != null) { cfg.disableDirect = on(raw.disable_direct); cfg.hasAny = true; }

  const num = (v) => {
    const n = Number(v);
    return (v != null && v !== '' && Number.isFinite(n) && n > 0) ? n : null;
  };
  const minGb = num(raw.min_size_gb);
  const maxGb = num(raw.max_size_gb);
  if (minGb != null) { cfg.minBytes = Math.round(minGb * 1024 ** 3); cfg.hasAny = true; }
  if (maxGb != null) { cfg.maxBytes = Math.round(maxGb * 1024 ** 3); cfg.hasAny = true; }

  // ── Task 609: quality-metadata filter parsing — the res_* whitelist law
  // cloned for the three new ladders. A group is ACTIVE only when ≥1 of its
  // class keys is present (the custom UI emits every key on/off explicitly;
  // a native-screen install that never touches the group sends nothing →
  // inactive, byte-identical legacy). The *_unknown tier mirrors res_unknown
  // byte-for-byte: ABSENT = the legacy fail-open keep (streams with no such
  // metadata stay kept), PRESENT = obey ('keep' | 'drop'). The `on` helper
  // is declared above this block (same shape as the res_unknown inline test).
  const pickClassGroup = (table) => {
    const picked = [];
    let saw = false;
    for (const [k, cls] of Object.entries(table)) {
      const v = raw[k];
      if (v == null) continue;
      saw = true;
      if (v === true || v === 'on' || v === '1' || v === 'true') picked.push(cls);
    }
    return { saw, picked };
  };
  const stPick = pickClassGroup(SOURCE_TYPE_CLASSES);
  // The *_unknown key is part of its ladder — its PRESENCE alone arms the
  // group (mirrors res_unknown alone setting sawRes: active with an empty
  // class whitelist + the explicit unknown verdict).
  if (stPick.saw || raw.stype_unknown != null) { cfg.sourceTypes = stPick.picked; cfg.hasAny = true; }
  if (raw.stype_unknown != null) { cfg.sourceTypesUnknown = on(raw.stype_unknown) ? 'keep' : 'drop'; cfg.hasAny = true; }
  const vcPick = pickClassGroup(CODEC_CLASSES);
  if (vcPick.saw || raw.vcodec_unknown != null) { cfg.codecTypes = vcPick.picked; cfg.hasAny = true; }
  if (raw.vcodec_unknown != null) { cfg.codecUnknown = on(raw.vcodec_unknown) ? 'keep' : 'drop'; cfg.hasAny = true; }
  const hdrPick = pickClassGroup(HDR_CLASSES);
  if (hdrPick.saw || raw.hdr_unknown != null) { cfg.hdrTypes = hdrPick.picked; cfg.hasAny = true; }
  if (raw.hdr_unknown != null) { cfg.hdrUnknown = on(raw.hdr_unknown) ? 'keep' : 'drop'; cfg.hasAny = true; }
  // Bitrate range — Mbps → bps, mirroring the GB → bytes filesize bounds.
  const minMb = num(raw.min_bitrate_mbps);
  const maxMb = num(raw.max_bitrate_mbps);
  if (minMb != null) { cfg.minBitrateBps = Math.round(minMb * 1e6); cfg.hasAny = true; }
  if (maxMb != null) { cfg.maxBitrateBps = Math.round(maxMb * 1e6); cfg.hasAny = true; }
  // Task 610: the Unknown-bitrate toggle — 'off'/false = the explicit drop of
  // cards with no bitrate channel; 'on'/true = keep (default); absent = null
  // = legacy fail-open keep (byte-identical). Presence arms the chain
  // (hasAny) so the toggle alone hides unknowns even with no range set.
  if (raw.keep_unknown_bitrate != null) { cfg.keepUnknownBitrate = (raw.keep_unknown_bitrate === 'off' || raw.keep_unknown_bitrate === false) ? 'drop' : 'keep'; cfg.hasAny = true; }

  if (raw.group_by === 'provider' || raw.group_by === 'quality') { cfg.groupBy = raw.group_by; cfg.hasAny = true; }
  if (raw.sort_by === 'size') { cfg.sortBy = 'size'; cfg.hasAny = true; }
  if (typeof raw.provider_order === 'string' && raw.provider_order.trim()) {
    const ids = raw.provider_order.split(',').map(s => s.trim()).filter(Boolean);
    if (ids.length) { cfg.providerOrder = ids; cfg.hasAny = true; }
  }
  const t = num(raw.max_timeout);
  if (t != null) { cfg.maxTimeoutSec = Math.min(45, Math.max(5, Math.round(t))); cfg.hasAny = true; }

  const caps = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k.startsWith('quality_limit_')) continue;
    // key: quality_limit_<sourceId>_<rank|unknown> (Task 521: the unknown tier caps too)
    const rest = k.slice('quality_limit_'.length);
    const m = /^(.+)_(2160|1440|1080|720|576|480|360|240|144|unknown)$/.exec(rest);
    if (!m) continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) continue;
    if (n > 0 || n === 0) { caps[`${m[1]}_${m[2]}`] = Math.round(n); cfg.hasAny = true; }
  }
  // Backward compat for pre-1440p installs: the 1080p cap governed QHD cards
  // too (they shared the tier before 1440p got its own checkbox), so mirror
  // every <src>_1080 cap onto <src>_1440. Installs that carry an explicit
  // res_1440 key are new-style and keep fully independent per-tier caps.
  if (raw.res_1440 == null) {
    for (const [k, v] of Object.entries(caps)) {
      if (k.endsWith('_1080')) caps[`${k.slice(0, -5)}_1440`] = v;
    }
  }
  // Task 521: the same mirror for 576p — heights 576..719 counted against the
  // 480p caps before 576p got its own tier, so an ABSENT res_576 key mirrors
  // every <src>_480 cap onto <src>_576 (legacy caps keep governing exactly the
  // cards they governed before).
  if (raw.res_576 == null) {
    for (const [k, v] of Object.entries(caps)) {
      if (k.endsWith('_480')) caps[`${k.slice(0, -4)}_576`] = v;
    }
  }
  if (Object.keys(caps).length) cfg.qualityCaps = caps;

  // Task 101: template length caps — templates ride inside the compressed
  // config segment and every Stremio resource URL; anything beyond these
  // bounds cannot survive a URL roundtrip and would only break installs.
  // Task 102: installs that clicked "Default" while the old simplified
  // default template shipped carry that pair in their saved config. The
  // Default preset is now the native pre-UI format (empty templates), so
  // the exact old pair is migrated to unset — the resolver's native card
  // builder runs again, exactly like before the formatter UI existed.
  const isOldDefaultPair = (raw.formatter_name === OLD_DEFAULT_TEMPLATES.name
    && raw.formatter_description === OLD_DEFAULT_TEMPLATES.description)
    || (raw.formatter_name === LEGACY_PASSTHROUGH_TEMPLATES.name
    && raw.formatter_description === LEGACY_PASSTHROUGH_TEMPLATES.description);
  if (typeof raw.formatter_name === 'string' && raw.formatter_name.trim() && !isOldDefaultPair) {
    // Task 383: UNCAPPED (unlimited-templates law) — the resolver must format
    // with the exact bytes the user saved; slicing here rendered different
    // cards than the preview showed. Size is bounded at the durable gate.
    cfg.formatterName = raw.formatter_name; cfg.hasAny = true;
  }
  if (typeof raw.formatter_description === 'string' && raw.formatter_description.trim() && !isOldDefaultPair) {
    cfg.formatterDescription = raw.formatter_description; cfg.hasAny = true;
  }

  // Task 549: the badge_pack_url key (Task 548) is GONE with the addon-side
  // badge channel — the owner removed the Stream Badge URL option and the
  // {stream.badge} formatter token. Legacy saved configs still carrying the
  // key are tolerated (the unknown key is simply dropped here, hasAny false)
  // so old snapshots normalize without error.

  // Task 266: official subtitle provider settings. Language lists accept a
  // comma string (segment config) or an array (store payload); codes are
  // validated against a permissive shape here, and the engine's
  // SUB_LANG_BY_CODE does the final known-language filter (keeps this CJS
  // module self-contained).
  // 2026-10-15 followup (bug hunt): the shape rejected the repo's es-419
  // (Latin-American Spanish, shipped with the wyzie mapping) and any 3-letter
  // form — selecting them in the configure UI silently lost them at save.
  // The cap was the Task 267 table size (68) hardcoded — the Task 285 repo
  // expansion grew the table to 81 entries, so the last 13 languages were
  // silently dropped from every full-table selection ("all repo languages
  // selectable" contract). Shape widened; cap raised above the table with
  // headroom (the engine filter remains the real gate).
  const isLangCode = (s) => /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/.test(s);
  const langList = (v) => {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(',') : []);
    const out = [];
    for (const c of arr) {
      const code = String(c || '').trim().toLowerCase();
      if (isLangCode(code) && !out.includes(code)) out.push(code);
      // Task 267: unlimited selection — the cap is the full language table
      // (285 entries since the Task 427 extended-languages merge) with
      // headroom, not an arbitrary 24/68/96.
      if (out.length >= 320) break;
    }
    return out;
  };
  const subKeys = {};
  // Task 426: the fifth keyed provider (Subs.ro, StremioSubMaker port) joins
  // the same subKeys admission list — one trim+cap rule for every key.
  for (const k of ['subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key', 'subsro_api_key']) {
    const v = raw[k];
    if (typeof v === 'string' && v.trim()) subKeys[k] = v.trim().slice(0, 300);
  }
  if (Object.keys(subKeys).length) { cfg.subKeys = subKeys; cfg.hasAny = true; }
  // Task 303: Aether (fembox.aether.cx Fem API) per-user febbox ui token —
  // the same token aether.ist/cinecat onboarding asks for. Per-user first,
  // instance env (FEBBOX_COOKIES, 2Peckle parity) as the resolver fallback.
  if (typeof raw.febbox_ui_token === 'string' && raw.febbox_ui_token.trim()) {
    cfg.febboxUiToken = raw.febbox_ui_token.trim().slice(0, 300);
    cfg.hasAny = true;
  }
  const primaryLangs = langList(raw.sub_langs_primary);
  const secondaryLangs = langList(raw.sub_langs_secondary);
  if (primaryLangs.length) { cfg.subPrimaryLangs = primaryLangs; cfg.hasAny = true; }
  if (secondaryLangs.length) { cfg.subSecondaryLangs = secondaryLangs; cfg.hasAny = true; }
  if (raw.sub_dual != null) { cfg.subDual = on(raw.sub_dual) || raw.sub_dual === true; cfg.hasAny = true; }
  // Task 267: subsource-reference subtitle preferences — Subtitle Type
  // (csv/array subset of translated,retail,machine,forced), Hearing
  // Impairment (include|exclude|only), Platform (app|webapp). Sanitization
  // to the full default set lives in subtitleProviders.js (single source of
  // truth); here we only admit known values so the segment stays clean.
  const SUB_TYPE_IDS = ['translated', 'retail', 'machine', 'forced'];
  const subTypesIn = Array.isArray(raw.sub_types) ? raw.sub_types : String(raw.sub_types ?? '').split(',');
  const subTypes = [...new Set(subTypesIn.map((s) => String(s).trim().toLowerCase()).filter((s) => SUB_TYPE_IDS.includes(s)))];
  if (subTypes.length) { cfg.subTypes = subTypes; cfg.hasAny = true; }
  if (raw.sub_hi != null) {
    const hi = String(raw.sub_hi).trim().toLowerCase();
    if (['include', 'exclude', 'only'].includes(hi)) { cfg.subHi = hi; cfg.hasAny = true; }
  }
  if (raw.sub_platform != null) {
    const pl = String(raw.sub_platform).trim().toLowerCase();
    if (['app', 'webapp'].includes(pl)) { cfg.subPlatform = pl; cfg.hasAny = true; }
    // r19 audit fix: the NATIVE Stremio screen renders sub_platform as a
    // checkbox (index.js manifest schema) — it emits 'on', which was
    // silently dropped here. A checked native toggle now maps to 'webapp'
    // (the only platform the web dashboard has ever shipped).
    else if (pl === 'on' || pl === '1' || pl === 'true') { cfg.subPlatform = 'webapp'; cfg.hasAny = true; }
  }

  // ── Task 426: AI translation config (StremioSubMaker port) ──────────────
  // Admission-only here (shapes + caps); the engine's TR_PROVIDERS table is
  // the single source of truth for ids/models. Keys trim to 300 like every
  // other secret. Task 428: the language directions derive from the install's
  // primary/secondary selections and the multi-provider tick replaces the
  // fallback pair — see the blocks below.
  const on2 = on; // alias for readability below
  const trProviderRaw = typeof raw.tr_provider === 'string' ? raw.tr_provider.trim().toLowerCase() : '';
  // Task 428 (owner: "Also merge this source language and target language to
  // our already primary and secondary languages, make sure connect and wire
  // it with also ai translation and every options and settings"): the AI
  // translation directions now DERIVE from the install's own language
  // selections — targets = the secondary languages (translate INTO your
  // second languages; with no secondary selected, into your primary), and
  // the source gate = the primary languages (only while a secondary exists;
  // empty = every found source language, the old blank-list semantics). The
  // standalone SOURCE key stays gone; the TARGET field returns in Task 432
  // (tr_target_langs, explicit override — see below; the cap is 6 since
  // Task 433) and the langList cap (320) already bounds both lists while the
  // picker minting caps entries at 24.
  const primLangs = langList(raw.sub_langs_primary);
  const secLangs = langList(raw.sub_langs_secondary);
  // Task 432 (owner: "also add languages selection options to get translation
  // upto 3 languages for ai translation language. …") — the Task-427
  // target-language field RETURNED with explicit picks that override the
  // primary/secondary derivation when set; with no picks the Task-428 merge
  // stays the fallback (targets = the secondary languages, else the primary,
  // else English), so no existing install changes behavior. Task 433 (owner:
  // "Make target language upto 6 languages for ai language translation")
  // raises the cap 3 → 6 — the semantics are untouched, only the ceiling.
  const trTargetPicks = langList(raw.tr_target_langs).slice(0, 6);
  const trTargets = trTargetPicks.length ? trTargetPicks : (secLangs.length ? secLangs : (primLangs.length ? primLangs : ['en']));
  const trSourceLangs = secLangs.length ? primLangs : [];
  const trKeys = {};
  for (const k of ['tr_gemini_api_key', 'tr_openai_api_key', 'tr_anthropic_api_key', 'tr_deepl_api_key', 'tr_deepseek_api_key', 'tr_xai_api_key', 'tr_mistral_api_key', 'tr_openrouter_api_key', 'tr_cloudflare_api_key', 'tr_custom_api_key']) {
    const v = raw[k];
    // Task 467 (owner: "AI translation still showing error and busy" + prod
    // e2e measured 0 "Make {Lang} (AI)" entries with a VALID OpenRouter key
    // riding the query config): the ENGINE keys this map by PROVIDER ID —
    // effectiveProvider reads keys[p.id], and the vault (rememberTrConfig),
    // store (rememberTrConfigShape) and env (envTrConfig) rungs all key by
    // id. This rung historically keyed by the FULL config-key name
    // (tr_openrouter_api_key), so every config-sourced key was invisible to
    // the picker gate (effectiveProviderChain → []) and the materializer's
    // normalizeConfig rung: the exact "error and busy with the same keys
    // working elsewhere" report. Key by the provider id like every other
    // rung; the shape change is internal (the sole subTranslation consumer
    // is the index.js picker gate, measured by grep).
    const pid = /^tr_(.+)_api_key$/.exec(k)?.[1];
    if (typeof v === 'string' && v.trim() && pid) trKeys[pid] = v.trim().slice(0, 300);
  }
  const trCustomUrl = typeof raw.tr_custom_url === 'string' ? raw.tr_custom_url.trim().slice(0, 300) : '';
  // Task 466: per-provider AI model picks (owner: "integrate the ai model
  // selections for all the ai providers") — registry-valid ids only, ≤120
  // each, keyed WITHOUT the tr_model_ prefix (the engine's trCfg.models
  // shape). Model names are not secrets — they ride exports + sync.
  const trModelIds = ['gemini', 'openai', 'anthropic', 'deepseek', 'xai', 'mistral', 'openrouter', 'cfworkers', 'custom', 'googletranslate'];
  const trModels = {};
  for (const tid of trModelIds) {
    const v = raw[`tr_model_${tid}`];
    if (typeof v === 'string' && v.trim()) trModels[tid] = v.trim().slice(0, 120);
  }
  // Task 428 (owner: "for ai language translation, add a option for tick box
  // with multiple providers … when multiple providers is tick make it choose
  // able multiple providers"): tr_multi + tr_providers REPLACE the Task-427
  // fallback-provider pair (removed completely). The ordered failover chain
  // is [provider, ...providers];
  // shape-sanitized here (lowercase csv, dedup, primary dropped), and the
  // engine re-validates every id against its registry at job time (single
  // source of truth, same doctrine as before).
  const trMulti = on2(raw.tr_multi) === true;
  const trProvidersIn = Array.isArray(raw.tr_providers) ? raw.tr_providers : String(raw.tr_providers ?? '').split(',');
  const trProviders = [...new Set(trProvidersIn.map((s) => String(s).trim().toLowerCase()).filter((s) => s && s !== trProviderRaw))];
  // Task 429 (owner: "Add learn mode below of the secondary language, after
  // they enable ai translation then only show that settings to toggle on for
  // learn mode and show the language choose option"): Learn Mode returns —
  // tr_learn_enabled + tr_learn_langs, the same langList admission as the
  // primary/secondary selections, capped at 6 (the repo's combined
  // targetLimit rule; the picker's own cap stays the hard bound — 36 since
  // Task 433, the exact 6-targets × 6-source-tracks worst case).
  const trLearnEnabled = on2(raw.tr_learn_enabled) === true;
  const trLearnLangs = trLearnEnabled ? langList(raw.tr_learn_langs).slice(0, 6) : [];
  if (raw.tr_enabled != null || trProviderRaw || trProviders.length || Object.keys(trKeys).length || trCustomUrl || raw.tr_multi != null
    || raw.tr_learn_enabled != null || raw.tr_learn_langs != null || raw.tr_target_langs != null || Object.keys(trModels).length) {
    cfg.subTranslation = {
      // enabled is ONLY true when something actionable rides along — a stray
      // tr_enabled=on without provider/targets/keys must never mint Make
      // entries that would 404 at materialization.
      enabled: on2(raw.tr_enabled) === true && !!(trProviderRaw || Object.keys(trKeys).length) && trTargets.length > 0,
      provider: trProviderRaw,
      // Task 428: the multi-provider tick + the extra providers csv (chain
      // tail after `provider`). multi off → providers ride empty.
      multi: trMulti,
      providers: trMulti ? trProviders : [],
      // Task 428: language directions derived from the install's own
      // primary/secondary selections (see above) — Task 432: the explicit
      // tr_target_langs picks (cap 3) override the derivation when set.
      targets: trTargets,
      sourceLangs: trSourceLangs,
      // Task 429: the learn rung — the toggle rides AI translation being
      // enabled (the minting gate checks tr.enabled first, so a learn=on
      // without tr_enabled=on never mints).
      learnEnabled: trLearnEnabled,
      learnLangs: trLearnLangs,
      keys: trKeys,
      // Task 466: the per-provider model picks (tr_model_<id> → models map).
      models: trModels,
      customUrl: trCustomUrl,
      customModel: typeof raw.tr_custom_model === 'string' ? raw.tr_custom_model.trim().slice(0, 120) : '',
    };
    cfg.hasAny = true;
  }
  return cfg;
}

module.exports = { decodeSegment, configFromQuery, normalizeConfig, SOURCE_TAGS, RANKS };
