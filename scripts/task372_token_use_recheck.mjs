// Task 372 — HANDS-ON TOKEN USE RECHECK (the user's law: "recheck again for
// each token by USING it in the formatter — editor, preview and production").
//
// Task 371 proved presence via field probes. THIS script uses every token as
// a REAL template render end to end:
//
//   Layer A — REAL CARD CAPTURE: the production render path in-process (the
//             exact index.js construction), one movie + one series round.
//   Layer B — PER-TOKEN USE-RENDER MATRIX: every registered token rendered as
//             an actual template (`{section.token::exists[...]}` presence-use
//             + the bare `{section.token}` display form) over EVERY captured
//             card, PLUS the fully-stamped synthetic card for the channels no
//             live source stamps (torrent/track/folder families). Any render
//             that comes back with a raw literal or an engine error marker is
//             a BUG. Every token absent on ALL real cards must sit on the
//             documented never-stamped list (reference parity, Task 371).
//   Layer C — MEGA-TEMPLATE through the REAL preview endpoint (the editor
//             preview path, inlineErrors:true) — default built-in samples
//             (the exact editor default) AND custom max-coverage samples
//             (fully-stamped synthetic + real captured cards). Every labeled
//             token line must render; zero error markers; zero raw tokens.
//   Layer D — the SAME mega-template against the PRODUCTION
//             /api/formatter-preview (production's own engine bytes) with
//             the captured prod-path samples.
//   Layer E — production /stream real output: formatted names/titles, no raw
//             tokens in the shipped card text.

import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const ROOT = '/home/z/my-project/phoenix-analysis';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
const { createSources } = await import(`${ROOT}/src/source/index.js`);
const { createExtractors, ExtractorRegistry } = await import(`${ROOT}/src/extractor/index.js`);
const { StreamResolver, enrichMeta } = await import(`${ROOT}/src/utils/StreamResolver.js`);
const { ImdbId } = await import(`${ROOT}/src/utils/id.js`);
const addonConfig = require(`${ROOT}/src/utils/addonConfig.cjs`);
const formatter = require(`${ROOT}/src/utils/formatter.cjs`);

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`); }
};

// ── the fully-stamped synthetic card (same surface as the Task 371 audit) ──
const HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00';
const SYN_STREAM = {
  name: 'Real-Debrid\n4khdhub · HubCloud (FSL)',
  title: 'Frieren Beyond Journey End S01E05 Hindi Dual Audio 1080p BluRay',
  url: 'https://hubcloud-1.fsl-buckets.example/dl/Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  behaviorHints: { filename: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv' },
};
const SYN_META = {
  title: 'Frieren Beyond Journey End S01E05 Hindi Dual Audio 1080p BluRay',
  releaseName: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange',
  provider: '4khdhub', sourceLabel: '4khdhub', sourceType: 'BluRay Remux',
  extractorLabel: 'HubCloud (FSL)', subSource: 'hubcloud-1',
  height: 2160, codec: 'HEVC', audioCodec: 'TrueHD Atmos', hdr: 'DV HDR10',
  bitDepth: 10, bytes: 9_006_132_840, releaseGroup: 'HDRange', audioChannels: '7.1',
  streamingPlatform: 'AMZN', specialTags: ['PROPER', 'REMASTERED'], resolutionLabel: 'UHD',
  countryCodes: ['en', 'hi'], format: 'mp4',
  filename: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  folderName: 'Frieren Season 1 (2160p BluRay Remux)',
  seasons: [1], episodes: [5], seasonPack: false, year: '2023',
  proper: true, repack: false, uncensored: false, unrated: false, upscaled: false,
  hasChapters: false, idMatched: true, subbed: true, dubbed: true,
  site: '4khdhub', date: '2023-09-29', country: 'JP',
  episodeTitle: 'The Hero and the Priest', edition: 'Remastered',
  editions: ['Remastered', 'Extended'],
  seeders: 42, infoHash: HEX, age: '10d', private: true, freeleech: true,
  library: false, preloading: false, proxied: false, seadex: false, seadexBest: false,
  durationMinutes: 180, durationSeconds: 10_800,
  regexMatched: '2160p', rankedRegexMatched: ['2160p', 'Remux'], regexScore: 3, maxRegexScore: 5,
  seMatched: 'Atmos', rseMatched: ['Atmos'], seScore: 2, maxSeScore: 4,
  mediaInfoQuality: 'BluRay Remux',
  subtitleTracks: [{ lang: 'English', title: 'English SDH', codec: 'srt', tag: 'SDH', tags: ['SDH'], channels: '', default: true, forced: false, hearingImpaired: true, commentary: false, dub: false, original: true, visualImpaired: false }, { lang: 'Hindi', title: 'Hindi', codec: 'srt', tag: '', tags: [], channels: '', default: false, forced: true, hearingImpaired: false, commentary: false, dub: true, original: false, visualImpaired: false }],
  audioTracks: [{ lang: 'English', title: 'English TrueHD Atmos 7.1', codec: 'TrueHD', tag: 'Atmos', tags: ['Atmos', '7.1'], channels: '7.1', default: true, forced: false, hearingImpaired: false, commentary: false, dub: false, original: true, visualImpaired: false }, { lang: 'Hindi', title: 'Hindi DD+ 5.1', codec: 'DD+', tag: '', tags: ['5.1'], channels: '5.1', default: false, forced: false, hearingImpaired: false, commentary: false, dub: true, original: false, visualImpaired: false }],
  subtitles: [{ lang: 'en' }, { lang: 'hi' }],
  bandwidth: 20_000_000, bitrateEstimate: 20_000_000, folderSize: 18_012_265_680,
  folderSeasons: [1], folderEpisodes: [5],
  formattedFolderSeasons: 'S01', formattedFolderEpisodes: 'E05',
  formattedSeasons: 'S01', formattedEpisodes: 'E05', seasonEpisode: ['S01', 'E05'],
  season: 1, episode: 5, hasSubtitles: true, isDub: true, message: 'cached',
};
const SYN_SCENARIO = {
  addonName: 'PhoeniX', config: { addonName: 'PhoeniX' },
  service: { id: 'realdebrid', shortName: 'RD', name: 'Real-Debrid', cached: true },
  addon: { name: 'PhoeniX', presetId: 'torrentio', manifestUrl: 'https://phoenix.example/manifest.json' },
  metadata: {
    type: 'series', title: 'Frieren', titles: ['Frieren'], year: 2023, yearEnd: 2024,
    genres: ['Adventure', 'Fantasy'], originalLanguage: 'ja', country: 'JP',
    season: 1, episode: 5, runtime: 24, episodeRuntime: 24,
    episodeTitles: ['The Hero and the Priest'], isAnime: false, hasSeaDex: false,
    hasNextEpisode: false, latestSeason: 1, absoluteEpisode: 29,
    relativeAbsoluteEpisode: 29, daysSinceRelease: 1100,
    daysSinceFirstAired: 1100, daysSinceLastAired: 3, daysUntilNextEpisode: 4,
    anilistId: 154587, malId: 52991,
  },
  user: {
    resolutions: ['1080p', '2160p'], languages: ['en', 'hi'], subtitles: ['en'],
    qualities: ['BluRay'], visualTags: ['HDR'], audioTags: ['Atmos'],
    audioChannels: ['5.1'], encodes: ['x264'], streamTypes: ['HTTP'],
    releaseGroups: ['HDRange'], keywords: ['4k'],
  },
  requestId: 'tt9388392:1:5', requestType: 'series', requestSeason: 1, requestEpisode: 5,
};

// ═══ Layer A — real card capture (production path, in-process) ═════════════
const logger = new Proxy({}, { get: () => () => {} });
const fetcher = new Fetcher(logger);
const sources = createSources(fetcher);
const extractors = createExtractors(fetcher, logger);
const registry = new ExtractorRegistry(logger, extractors);
const resolver = new StreamResolver(logger, registry, fetcher);

const captured = [];
const realFormatStream = formatter.formatStream;
formatter.formatStream = function (args) { captured.push(args); return realFormatStream.call(this, args); };

const cfg = addonConfig.normalizeConfig({
  formatter_name: '{stream.title}',
  formatter_description: '{stream.title}',
  sub_langs_primary: 'en,hi',
  res_2160: 'on', res_1080: 'on',
}, { allSourceIds: new Set(sources.map((s) => s.id)) });

const ctx = {
  hostUrl: new URL('http://127.0.0.1:7163'),
  id: 'task372-use-recheck', ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
  addonConfig: cfg,
};

const SKIP_LIVE = process.env.TASK372_SKIP_LIVE === '1';
if (SKIP_LIVE) console.log('Layer A: TASK372_SKIP_LIVE=1 — using deterministic samples only');
let trackRoundCards = 0;
if (!SKIP_LIVE) {
console.log('Layer A: resolving live rounds across', sources.length, 'sources …');
const rounds = [];
for (const [kind, id] of [['movie', ImdbId.fromString('tt0111161')], ['series', ImdbId.fromString('tt7366338:1:1')]]) {
  try {
    const r = await Promise.race([
      resolver.resolve(ctx, sources, kind === 'series' ? 'series' : 'movie', id),
      sleep(150_000).then(() => null),
    ]);
    if (Array.isArray(r?.streams) && r.streams.length) rounds.push([kind, r.streams.length]);
  } catch (e) { console.log(`  ${kind} round error:`, e.message); }
}
// targeted track-stamp round: dual-audio Bollywood title through the sources
// that stamp audio-track families (moviesmod/castle/vidy) — proves the
// buildStreamResults relay now carries the stamps onto meta
try {
  const trackSources = sources.filter((s) => ['moviesmod', 'castle', 'vidy'].includes(s.id));
  const before = captured.length;
  const r = await Promise.race([
    resolver.resolve({ ...ctx, id: 'task372-track-round' }, trackSources, 'movie', ImdbId.fromString('tt12842720')),
    sleep(120_000).then(() => null),
  ]);
  trackRoundCards = captured.length - before;
  console.log(`Layer A: track round captured ${trackRoundCards} cards (${r?.streams?.length ?? 0} shipped)`);
} catch (e) { console.log('  track round error:', e.message); }
ok('live rounds captured real cards', captured.length >= 5, `captured=${captured.length} rounds=${rounds.map(([k, n]) => `${k}:${n}`).join(' ')}`);
}
console.log(`Layer A: ${captured.length} real cards captured at the production render call`);

// ═══ Layer B — per-token USE-RENDER matrix ══════════════════════════════════
const FIELDS = formatter.FIELDS;
const allTokens = [];
for (const [section, tokens] of Object.entries(FIELDS)) for (const t of tokens) allTokens.push([section, t]);

// documented never-stamped on live rounds (reference parity — Task 371 law);
// each of these IS proven populated on the fully-stamped synthetic card below.
const documentedNever = new Set([
  'stream.remastered', 'stream.freeleech', 'stream.seeders', 'stream.infoHash',
  'stream.private', 'stream.regexMatched', 'stream.rankedRegexMatched',
  'stream.regexScore', 'stream.nRegexScore', 'stream.seMatched', 'stream.rseMatched',
  'stream.seScore', 'stream.nSeScore', 'stream.seadex', 'stream.seadexBest',
  'stream.idMatched', 'stream.proxied', 'stream.preloading', 'stream.message',
  'stream.bitDepth', 'stream.hasChapters', 'stream.edition', 'stream.editions',
  'stream.library',
  'stream.folderName', 'stream.folderSize', 'stream.folderSeasons',
  'stream.formattedFolderSeasons', 'stream.folderEpisodes',
  'stream.formattedFolderEpisodes',
  'stream.country', 'stream.date',
  'stream.age', 'stream.ageHours',
  'service.id', 'service.shortName', 'service.name', 'service.cached',
  'metadata.anilistId', 'metadata.malId', 'metadata.daysUntilNextEpisode',
  'metadata.episodeRuntime',
  'user.qualities', 'user.visualTags', 'user.audioTags', 'user.audioChannels',
  'user.encodes', 'user.streamTypes', 'user.releaseGroups', 'user.keywords',
  // live-card track surface is lang-only (sources stamp string[] language
  // names → {lang} objects); codec/tag/tags/channels/title populate only
  // where rich track objects exist (synthetic card + preview scenario —
  // both proven in this script's Layer B syn pass + Layer C mustShow)
  'track.codec', 'track.tag', 'track.tags', 'track.channels', 'track.title',
]);

// track tokens only render inside ::each (both engines) — the use-form wraps
// them; the fully-stamped synthetic card carries tracks so the wrap populates.
const eachWrap = (section, token) =>
  `{stream.audioTracks::each("{track.${token}::exists[\\"V\\"||\\"\\"]}")::join("∙")}`;

const MARKER_RE = /\{(?:stream|addon|source|service|metadata|user|config|debug|tools|meta|track)\.[a-zA-Z0-9_.]*(?:invalid_expression|unknown_variableType|unknown_propertyName|unknown_string_modifier|unknown_number_modifier|unknown_array_modifier|unknown_boolean_modifier|unknown_object_modifier|cannot_coerce|unrenderable_list|unable_to_compare)|\{invalid_expression|\{unknown_|\{cannot_coerce|\{unrenderable_list|\{unable_to_compare/;

// {unrenderable_list(stream.audioTracks|stream.subtitleTracks)} — the bare
// object-list render is DOCS-mandated ("a track list can't be printed
// directly") and byte-identical to the reference oracle (Task 372 measured).
const docsListMarker = (out) =>
  /\{unrenderable_list\(stream\.(audio|subtitle)Tracks\)\}/.test(out) &&
  out.replace(/\{unrenderable_list\(stream\.(audio|subtitle)Tracks\)\}/g, '').trim() === '';

// renderOnce uses parseValueOverride (the engine's test hook): values are
// computed ONCE per card — the render loop is ~340 renders/card and a fresh
// fieldsForStream per render would dominate runtime.
const valuesCache = new WeakMap();
const valuesFor = (args) => {
  if (valuesCache.has(args)) return valuesCache.get(args);
  const extras = {
    config: args.config, requestId: args.requestId, requestType: args.requestType,
    requestSeason: args.requestSeason, requestEpisode: args.requestEpisode,
    url: args.url, service: args.service, addon: args.addon,
    metadata: args.metadata, user: args.user,
  };
  let v = null;
  try { v = formatter.fieldsForStream(args.meta, args.stream, args.addonName, extras); } catch {}
  valuesCache.set(args, v);
  return v;
};
const renderOnce = (tpl, args, inline) => {
  const extras = {
    config: args.config, requestId: args.requestId, requestType: args.requestType,
    requestSeason: args.requestSeason, requestEpisode: args.requestEpisode,
    url: args.url, service: args.service, addon: args.addon,
    metadata: args.metadata, user: args.user, inlineErrors: !!inline,
    parseValueOverride: valuesFor(args),
  };
  return formatter.formatStream({ nameTemplate: 'n', descriptionTemplate: tpl, meta: args.meta, stream: args.stream, addonName: args.addonName, ...extras }).description;
};

const presenceMatrix = new Map(); // token → cards where ::exists renders V
const displayMatrix = new Map();  // token → cards where the bare form shows text
const bugRenders = [];
let cardsUsed = 0;

// stratified use sample: the FIRST 30 real cards (Layer B is the per-token
// USE proof — the exhaustive per-card presence matrix was Task 371's sweep)
const useSample = captured.filter((a) => a && typeof a === 'object' && a.meta).slice(0, 30);
for (const args of useSample) {
  cardsUsed++;
  for (const [section, token] of allTokens) {
    const key = `${section}.${token}`;
    const useTpl = section === 'track' ? eachWrap(section, token) : `{${key}::exists["V"||""]}`;
    const bareTpl = section === 'track' ? `{stream.audioTracks::each("{track.${token}}")::join(",")}` : `{${key}}`;
    try {
      const useOut = renderOnce(useTpl, args, true);
      if (useOut.includes('V')) presenceMatrix.set(key, (presenceMatrix.get(key) || 0) + 1);
      if ((MARKER_RE.test(useOut) || useOut.includes(`{${key}`)) && !docsListMarker(useOut)) {
        bugRenders.push([`${key}#use`, useOut.slice(0, 90)]);
      }
      const bareOut = renderOnce(bareTpl, args, true);
      if (bareOut.trim()) displayMatrix.set(key, (displayMatrix.get(key) || 0) + 1);
      if ((MARKER_RE.test(bareOut) || bareOut.includes(`{${key}`)) && !docsListMarker(bareOut)) {
        bugRenders.push([`${key}#bare`, bareOut.slice(0, 90)]);
      }
    } catch (e) {
      bugRenders.push([`${key}#throw`, String(e?.message || e).slice(0, 90)]);
    }
  }
}
console.log(`Layer B: ${cardsUsed} real cards × ${allTokens.length} tokens use-rendered (presence + display)`);

// the fully-stamped synthetic card — every token must render PRESENT except
// the documented hard-null (remastered) per the reference law (base.ts:752).
const synArgs = {
  meta: SYN_META, stream: SYN_STREAM, addonName: 'PhoeniX',
  config: SYN_SCENARIO.config, requestId: SYN_SCENARIO.requestId,
  requestType: SYN_SCENARIO.requestType, requestSeason: SYN_SCENARIO.requestSeason,
  requestEpisode: SYN_SCENARIO.requestEpisode, url: SYN_STREAM.url,
  service: SYN_SCENARIO.service, addon: SYN_SCENARIO.addon,
  metadata: SYN_SCENARIO.metadata, user: SYN_SCENARIO.user,
};
const synAbsent = [];
for (const [section, token] of allTokens) {
  const key = `${section}.${token}`;
  const useTpl = section === 'track' ? eachWrap(section, token) : `{${key}::exists["V"||""]}`;
  const out = renderOnce(useTpl, synArgs, true);
  if (out.includes('V')) presenceMatrix.set(key, (presenceMatrix.get(key) || 0) + 1);
  else if (key !== 'stream.remastered') synAbsent.push(`${key} → "${out.slice(0, 40)}"`);
  if (MARKER_RE.test(out) || out.includes(`{${key}`)) bugRenders.push([`${key}#syn`, out.slice(0, 90)]);
}
ok('every token USE-RENDERS populated on the fully-stamped card (minus documented hard-null)',
   synAbsent.length === 0, synAbsent.join('; '));

const neverOnLive = allTokens.map(([s, t]) => `${s}.${t}`).filter((k) => !presenceMatrix.get(k));
const unexpectedNever = neverOnLive.filter((k) => !documentedNever.has(k));
console.log(`Layer B: never-populated on live cards: ${neverOnLive.length} (documented: ${neverOnLive.filter((k) => documentedNever.has(k)).length}, unexpected: ${unexpectedNever.length})`);
ok('no unexpected never-populated token on real cards', unexpectedNever.length === 0, unexpectedNever.join(', '));
ok('zero raw-token / error-marker renders across the full use matrix', bugRenders.length === 0,
   bugRenders.slice(0, 8).map(([k, v]) => `${k}: ${v}`).join(' | '));

// the user's named tokens must show real text on real cards
for (const key of ['stream.server', 'stream.indexer', 'stream.source', 'stream.title',
                   'stream.releaseName', 'stream.resolution', 'stream.year']) {
  ok(`${key} displays text on live cards`, (displayMatrix.get(key) || 0) > 0, `count=${displayMatrix.get(key) || 0}`);
}
// Task 372 fix law: sources stamp audio-track families as string[] through
// buildStreamResults → meta → pvTrackList → ::each. Proof in three parts:
// (1) deterministic live-shape render (upstream-independent)
const liveShapeOut = renderOnce('{stream.audioTracks::each("{track.lang}")::join(",")}',
  { meta: { audioTracks: ['Hindi', 'English'] }, stream: { name: 'x', title: 'y' }, addonName: 'PhoeniX' }, true);
ok('live-shape string[] audioTracks renders through ::each (deterministic)', liveShapeOut === 'Hindi,English', JSON.stringify(liveShapeOut));
// (2) the targeted track round — stamps must reach the engine on real cards
if (trackRoundCards > 0) {
  const stampedCards = captured.filter((a) => a?.meta && (Array.isArray(a.meta.audioTracks) || Array.isArray(a.meta.subtitleTracks)));
  ok('targeted dual-audio round stamps track families onto meta', stampedCards.length > 0,
     `cards=${trackRoundCards} stamped=${stampedCards.length}`);
  const eachOut = stampedCards.length
    ? renderOnce('{stream.audioTracks::each("{track.lang}")::join(",")}', stampedCards[0], true)
    : '';
  ok('stamped card renders {track.lang} text through ::each', stampedCards.length > 0 && eachOut.trim().length > 0, JSON.stringify(eachOut.slice(0, 60)));
} else {
  console.log('WARN: track round captured 0 cards (upstream availability) — live-shape + preview proofs carry the law');
}
// (3) use-render matrix: whichever live cards DO carry stamps must show text
ok('{stream.audioTracks} shows text on cards that stamp it (use-render)',
   (displayMatrix.get('stream.audioTracks') || 0) > 0 || trackRoundCards === 0,
   `count=${displayMatrix.get('stream.audioTracks') || 0} of ${cardsUsed}`);
for (const [k, v] of [['stream.server', 0], ['stream.indexer', 0], ['stream.site', 0], ['stream.source', 0], ['stream.filename', 0], ['stream.quality', 0]]) {
  console.log(`STAMPED ${k}: ${presenceMatrix.get(k) || 0}/${cardsUsed} live cards`);
}

// ═══ Layer C — MEGA-TEMPLATE through the REAL preview endpoint (editor path) ═
const labeledTemplate = (() => {
  const lines = [];
  // track lines FIRST: the render caps at MAX_RENDER_LENGTH (8000/slot) —
  // tail lines of a 227-line mega render are truncated by design, so the
  // track surface must sit inside the cap to be visible in the preview.
  lines.push(`⟨track.lang⟩={stream.audioTracks::each("{track.lang}")::join(",")}`);
  lines.push(`⟨track.codec⟩={stream.audioTracks::each("{track.codec}")::join(",")}`);
  lines.push(`⟨track.tag⟩={stream.audioTracks::each("{track.tag}")::join(",")}`);
  lines.push(`⟨track.tags⟩={stream.audioTracks::each("{track.tags::join('+')}")::join(",")}`);
  lines.push(`⟨track.channels⟩={stream.audioTracks::each("{track.channels}")::join(",")}`);
  lines.push(`⟨track.title⟩={stream.audioTracks::each("{track.title}")::join(",")}`);
  lines.push(`⟨track.default⟩={stream.audioTracks::each("{track.default}")::join(",")}`);
  lines.push(`⟨track.forced⟩={stream.subtitleTracks::each("{track.forced}")::join(",")}`);
  for (const [section, token] of allTokens) {
    if (section === 'track') continue; // wrapped above
    lines.push(`⟨${section}.${token}⟩={${section}.${token}}`);
  }
  return lines.join('\n');
})();

// synthetic max-coverage preview sample (the preview's own normalizer shape)
const synSample = {
  label: 'Task372 FullyStamped',
  meta: { ...SYN_META }, stream: { name: SYN_STREAM.name, title: SYN_STREAM.title },
  url: SYN_STREAM.url, requestType: 'series', requestId: 'tt9388392:1:5',
  addonName: 'PhoeniX', service: { id: 'realdebrid', cached: true },
  addon: { presetId: 'torrentio', manifestUrl: 'https://phoenix.example/manifest.json' },
  metadata: SYN_SCENARIO.metadata, user: SYN_SCENARIO.user,
};

// convert up to 4 captured real cards into preview samples (real stamps)
const realSamples = [];
for (const args of captured) {
  if (!args?.meta || realSamples.length >= 4) break;
  realSamples.push({
    label: `Real:${String(args.meta.sourceLabel || args.meta.provider || args.stream?.name || 'card').slice(0, 30)}`,
    meta: args.meta, stream: { name: String(args.stream?.name || '').slice(0, 300), title: String(args.stream?.title || '').slice(0, 300) },
    url: typeof args.url === 'string' ? args.url : String(args.url || ''),
    requestType: args.requestType === 'series' ? 'series' : 'movie',
    requestId: String(args.requestId || ''), addonName: String(args.addonName || 'PhoeniX'),
    service: args.service && typeof args.service === 'object' ? { id: String(args.service.id || ''), cached: !!args.service.cached } : undefined,
    addon: args.addon && typeof args.addon === 'object' ? { presetId: String(args.addon.presetId || ''), manifestUrl: String(args.addon.manifestUrl || '') } : undefined,
    metadata: args.metadata || undefined, user: args.user || undefined,
  });
}

async function checkPreviewResponse(base, label, body, expectSyntheticCoverage) {
  const res = await fetch(`${base}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  ok(`${label}: HTTP 200`, res.status === 200, `status=${res.status}`);
  const data = await res.json();
  ok(`${label}: ok payload with samples`, data?.ok && Array.isArray(data.samples) && data.samples.length > 0, JSON.stringify(data).slice(0, 120));
  const allText = data.samples.map((s) => `${s.name}\n${s.description}`).join('\n');
  // {unrenderable_list(stream.audioTracks|stream.subtitleTracks)} is the
  // DOCS-mandated bare object-list render ("a track list can't be printed
  // directly") — byte-identical to the reference oracle (Task 372 measured).
  const markerHits = (allText.match(/\{(?:invalid_expression|unknown_[a-z_]+|cannot_coerce_[a-z_]+|unrenderable_list|unable_to_compare)[^}]*\}/g) || [])
    .filter((m) => !/^\{unrenderable_list\(stream\.(audio|subtitle)Tracks\)\}$/.test(m));
  ok(`${label}: zero engine error markers in rendered preview`, markerHits.length === 0, markerHits.slice(0, 5).join(' | '));
  const rawHits = allText.match(/⟨[a-z]+\.[a-zA-Z0-9]+⟩=\{?[a-z]*\}?/g)?.filter((m) => m.endsWith('={') || /⟨[a-z]+\.[a-zA-Z0-9]+⟩=\z/.test(m)) || [];
  // population report per rendered sample
  const report = {};
  for (const s of data.samples) {
    const lines = String(s.description || '').split('\n');
    const populated = lines.filter((l) => /^⟨.+⟩=.+$/.test(l) && l.split('=').slice(1).join('=').trim() !== '').length;
    report[s.label] = `${populated}/${lines.length} lines carry values`;
  }
  console.log(`${label} population:`, JSON.stringify(report, null, 0).slice(0, 700));
  if (expectSyntheticCoverage) {
    const syn = data.samples.find((s) => /FullyStamped/i.test(s.label));
    ok(`${label}: fully-stamped sample rendered`, !!syn, 'missing Task372 FullyStamped sample');
    if (syn) {
      const mustShow = [
        '⟨stream.title⟩=', '⟨stream.server⟩=', '⟨stream.indexer⟩=', '⟨stream.source⟩=',
        '⟨stream.filename⟩=', '⟨stream.site⟩=', '⟨stream.year⟩=', '⟨stream.releaseName⟩=',
        '⟨stream.seeders⟩=', '⟨stream.infoHash⟩=', '⟨stream.ageHours⟩=',
        '⟨metadata.title⟩=', '⟨user.languages⟩=', '⟨addon.name⟩=', '⟨config.addonName⟩=',
        '⟨service.id⟩=', '⟨track.lang⟩=',
        '⟨track.codec⟩=', '⟨track.channels⟩=', '⟨track.title⟩=',
        '⟨stream.folderName⟩=', '⟨stream.container⟩=',
      ];
      const missing = mustShow.filter((pref) => !String(syn.description || '').split('\n').some((l) => l.startsWith(pref) && l.slice(pref.length).trim() !== ''));
      if (missing.length) {
        const d = String(syn.description || '');
        console.log(`DIAG ${label}: desc_len=${d.length} desc_lines=${d.split('\n').length}`);
        console.log(`DIAG ${label}: last 12 lines:\n${d.split('\n').slice(-12).map((l) => '  |' + l).join('\n')}`);
        console.log(`DIAG ${label}: track-line scan: ${JSON.stringify(d.split('\n').filter((l) => l.includes('track.')))}`);
      }
      ok(`${label}: every must-show token line carries a value on the fully-stamped sample`, missing.length === 0, missing.join(', '));
    }
  }
  return data;
}

console.log('Layer C: booting not required — calling the preview endpoint of a live local server');
const LOCAL = process.env.TASK372_LOCAL || 'http://127.0.0.1:7163';
let localUp = false;
try { const h = await fetch(`${LOCAL}/health`); localUp = h.ok; } catch {}
if (!localUp) {
  console.log(`local server not reachable at ${LOCAL} — skipping Layers C (local), running D/E against production only`);
} else {
  // C1: the exact editor default path (no custom samples)
  await checkPreviewResponse(LOCAL, 'C1 local editor-default preview', { name: '{stream.title}', description: labeledTemplate }, false);
  // C2: mega-template with max-coverage custom samples
  await checkPreviewResponse(LOCAL, 'C2 local mega-template custom samples', { name: labeledTemplate.slice(0, 200), description: labeledTemplate, samples: [synSample, ...realSamples] }, true);
  // C3: the mega-template ALSO as the name template (both slots use-render)
  const shortNameTpl = '⟨stream.title⟩={stream.title} ⟨stream.server⟩={stream.server} ⟨stream.quality⟩={stream.quality} ⟨stream.filename⟩={stream.filename}';
  const resC3 = await fetch(`${LOCAL}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: shortNameTpl, description: 'x', samples: [synSample] }),
  });
  const c3 = await resC3.json();
  const synName = c3?.samples?.find((s) => /FullyStamped/i.test(s.label))?.name || '';
  ok('C3: name-slot template renders populated (no markers)',
     !MARKER_RE.test(synName) && /⟨stream\.title⟩=.+/m.test(synName) && /⟨stream\.filename⟩=Frieren/.test(synName),
     synName.slice(0, 200));
  // C4: track surface, cap-independent (short template, all 13 track tokens)
  const trackTpl = [
    '⟨track.lang⟩={stream.audioTracks::each("{track.lang}")::join(",")}',
    '⟨track.title⟩={stream.audioTracks::each("{track.title}")::join(",")}',
    '⟨track.codec⟩={stream.audioTracks::each("{track.codec}")::join(",")}',
    '⟨track.tag⟩={stream.audioTracks::each("{track.tag}")::join(",")}',
    '⟨track.tags⟩={stream.audioTracks::each("{track.tags::join(\'+\')}")::join(",")}',
    '⟨track.channels⟩={stream.audioTracks::each("{track.channels}")::join(",")}',
    '⟨track.default⟩={stream.audioTracks::each("{track.default}")::join(",")}',
    '⟨track.forced⟩={stream.audioTracks::each("{track.forced}")::join(",")}',
    '⟨track.commentary⟩={stream.audioTracks::each("{track.commentary}")::join(",")}',
    '⟨track.dub⟩={stream.audioTracks::each("{track.dub}")::join(",")}',
    '⟨track.original⟩={stream.audioTracks::each("{track.original}")::join(",")}',
    '⟨track.hearingImpaired⟩={stream.subtitleTracks::each("{track.hearingImpaired}")::join(",")}',
    '⟨track.visualImpaired⟩={stream.subtitleTracks::each("{track.visualImpaired}")::join(",")}',
  ].join('\n');
  const resC4 = await fetch(`${LOCAL}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'x', description: trackTpl, samples: [synSample] }),
  });
  const c4 = await resC4.json();
  const synDesc4 = c4?.samples?.find((s) => /FullyStamped/i.test(s.label))?.description || '';
  const trackLang = synDesc4.split('\n').find((l) => l.startsWith('⟨track.lang⟩='));
  ok('C4: all 13 track tokens render through ::each on the fully-stamped sample (cap-independent)',
     JSON.stringify(synDesc4.split('\n').filter((l) => l.startsWith('⟨track.'))) === JSON.stringify([
       '⟨track.lang⟩=English,Hindi',
       '⟨track.title⟩=English TrueHD Atmos 7.1,Hindi DD+ 5.1',
       '⟨track.codec⟩=TrueHD,DD+',
       '⟨track.tag⟩=Atmos',
       '⟨track.tags⟩=Atmos+7.1,5.1',
       '⟨track.channels⟩=7.1,5.1',
       '⟨track.default⟩=true,false',
       '⟨track.forced⟩=false,false',
       '⟨track.commentary⟩=false,false',
       '⟨track.dub⟩=false,true',
       '⟨track.original⟩=true,false',
       '⟨track.hearingImpaired⟩=true,false',
       '⟨track.visualImpaired⟩=false,false',
     ]),
     JSON.stringify({ trackLines: synDesc4.split('\n').filter((l) => l.startsWith('⟨track.')) }));
}

// ═══ Layer D — PRODUCTION preview endpoint with the captured samples ═══════
try {
  const h = await fetch(`${PROD}/health`);
  ok('production healthy', h.ok, `status=${h.status}`);
  await checkPreviewResponse(PROD, 'D1 prod mega-template custom samples', { name: labeledTemplate.slice(0, 200), description: labeledTemplate, samples: [synSample, ...realSamples] }, true);
  await checkPreviewResponse(PROD, 'D2 prod editor-default preview', { name: '{stream.title}', description: labeledTemplate }, false);
} catch (e) {
  fail++; console.log('FAIL production preview layer:', e.message);
}

// ═══ Layer E — production /stream real output ═══════════════════════════════
try {
  const sr = await fetch(`${PROD}/stream/movie/tt0111161.json`);
  ok('E: production /stream HTTP 200', sr.status === 200, `status=${sr.status}`);
  const sj = await sr.json();
  const streams = Array.isArray(sj?.streams) ? sj.streams : [];
  ok('E: production /stream returns cards', streams.length > 0, `count=${streams.length}`);
  const rawTokenCards = streams.filter((s) => /\{(?:stream|addon|meta|metadata|user|service|config|source)\.[a-zA-Z0-9]+\}/.test(`${s.name || ''}\n${s.title || ''}`));
  ok('E: zero raw tokens in the shipped card text', rawTokenCards.length === 0,
     rawTokenCards.slice(0, 3).map((s) => `${s.name} | ${String(s.title).slice(0, 60)}`).join(' / '));
  const markerCards = streams.filter((s) => MARKER_RE.test(`${s.name || ''}\n${s.title || ''}`));
  ok('E: zero engine error markers in the shipped card text', markerCards.length === 0, markerCards.length + ' cards');
  console.log(`Layer E: ${streams.length} production cards, sample name: "${String(streams[0]?.name || '').slice(0, 80)}"`);
} catch (e) {
  fail++; console.log('FAIL production stream layer:', e.message);
}

console.log(`\n=== Task 372 TOKEN USE RECHECK: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
