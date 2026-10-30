#!/usr/bin/env node
// Task 372/382 — formatter token USE-RECHECK, rewritten for the REAL
// AIOStreams engine (src/utils/aioformatter — differential-proven
// byte-identical to Viren070/AIOStreams). The old engine's formatStream spy
// is gone with the engine; the resolver now renders through
// CustomFormatter.prototype.format, so that is the capture point.
//   Layer A — resolve LIVE rounds through the real StreamResolver and capture
//             every ParsedStream at the production render call.
//   Layer B — sweep every FIELD_REGISTRY token over the captured cards + the
//             fully-stamped synthetic card: {section.token::exists["V"||""]}
//             (use) and the bare form (display). A token that renders an
//             inline error marker on EVERY card must be documented-never —
//             the registered-but-never-populated bug class (Task 371) dies
//             here. The documented-never set is measured, not guessed: both
//             directions are asserted so the list can never rot.
//   Layer C — the fully-stamped synthetic card MUST SHOW a focused set of
//             tokens with real values (the population contract).
// Run: node scripts/task372_token_use_recheck.mjs   (live rounds)
//      TASK372_SKIP_LIVE=1 node scripts/task372_token_use_recheck.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const ROOT = '/home/z/my-project/phoenix-analysis';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
const { createSources } = await import(`${ROOT}/src/source/index.js`);
const { createExtractors, ExtractorRegistry } = await import(`${ROOT}/src/extractor/index.js`);
const { StreamResolver, enrichMeta } = await import(`${ROOT}/src/utils/StreamResolver.js`);
const { ImdbId } = await import(`${ROOT}/src/utils/id.js`);
const addonConfig = require(`${ROOT}/src/utils/addonConfig.cjs`);
const aio = await import(`${ROOT}/src/utils/aioformatter/index.js`);
const { CustomFormatter, FIELD_REGISTRY, toParsedStream, toFormatterContext, toUserData } = aio;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── the fully-stamped synthetic card (the adapter's full vocabulary) ──────
const SYN_META = {
  title: 'Frieren Beyond Journey End S01E05 Hindi Dual Audio 1080p BluRay',
  height: 2160, bytes: 51_611_776_512, folderSize: 103_223_553_024,
  sourceType: 'BluRay Remux', hdr: 'DV,HDR10+', codec: 'HEVC', audioCodec: 'TrueHD',
  audioChannels: '7.1', countryCodes: ['ja', 'en'], format: 'mkv',
  bandwidth: 20_400_000, releaseGroup: 'HDRange',
  filename: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  folderName: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDRange',
  indexer: 'RARBG', seeders: 125, age: 10, duration: 1_440_000,
  message: 'Cached', streamingPlatform: 'Crunchyroll', site: 'uindex.org',
  date: '2023-09-29', episodeTitle: 'A Journey of a Thousand Years',
  country: 'JP', proper: true, seasonPack: true, seasons: [1], episodes: [5],
  audioTracks: [{ lang: 'Japanese', channels: '7.1', title: 'TrueHD Atmos', commentary: true }, { lang: 'English', channels: '5.1' }],
  subtitleTracks: [{ lang: 'English', title: 'SDH', forced: false, hearingImpaired: true }, { lang: 'Japanese', forced: true }],
  subbed: true, dubbed: true, mediaInfoQuality: 'probe',
};
const SYN_USER = {
  resolutions: ['1080p', '2160p'], languages: ['English', 'Hindi'], subtitles: ['English'],
  qualities: ['BluRay'], visualTags: ['HDR10+'], audioTags: ['Atmos'],
  audioChannels: ['7.1'], encodes: ['HEVC'], streamTypes: ['debrid'],
  releaseGroups: ['HDRange'], keywords: ['4k'],
};
const SYN_METADATA = {
  type: 'series', isAnime: true, title: 'Frieren: Beyond Journey\'s End',
  titles: ['Frieren', 'Sousou no Frieren'], year: 2023, runtime: 24,
  genres: ['Animation', 'Adventure'], originalLanguage: 'Japanese', country: 'JP',
  season: 1, episode: 5, episodeTitles: ['A Journey of a Thousand Years'],
  anilistId: 154587, malId: 52991,
};
const SYN_EXTRAS = {
  url: 'https://hubcloud-1.fsl-buckets.example/dl/Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  requestType: 'series', requestId: 'tt9388392:1:5', requestSeason: 1, requestEpisode: 5,
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix', manifestUrl: 'https://x/manifest.json' },
  service: { id: 'realdebrid', cached: true },
  serverIdentity: 'FSL',
  user: SYN_USER,
};
// the resolver's EXACT call chain (StreamResolver.js Task 382 block)
const synUserData = toUserData({ user: SYN_USER, addonName: 'PhoeniX' });
const synCtx = toFormatterContext(SYN_METADATA, { userData: synUserData, addonName: 'PhoeniX', ...SYN_EXTRAS });
const synParsed = toParsedStream(SYN_META, SYN_EXTRAS);
const syntheticCard = { parsedStream: synParsed, ctx: synCtx };

// ═══ Layer A — real card capture (production path, in-process) ═════════════
const logger = new Proxy({}, { get: () => () => {} });
const fetcher = new Fetcher(logger);
const sources = createSources(fetcher);
const extractors = createExtractors(fetcher, logger);
const registry = new ExtractorRegistry(logger, extractors);
const resolver = new StreamResolver(logger, registry, fetcher);

const captured = []; // ParsedStreams at the production render call
const realFormat = CustomFormatter.prototype.format;
CustomFormatter.prototype.format = function (ps) { captured.push(ps); return realFormat.call(this, ps); };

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
if (SKIP_LIVE) console.log('Layer A: TASK372_SKIP_LIVE=1 — synthetic card only');
if (!SKIP_LIVE) {
  console.log('Layer A: resolving live rounds across', sources.length, 'sources …');
  for (const [kind, id] of [['movie', ImdbId.fromString('tt0111161')], ['series', ImdbId.fromString('tt7366338:1:1')]]) {
    try {
      const r = await Promise.race([
        resolver.resolve(ctx, sources, kind === 'series' ? 'series' : 'movie', id),
        sleep(150_000).then(() => null),
      ]);
      if (Array.isArray(r?.streams) && r.streams.length) console.log(`  ${kind}: ${r.streams.length} cards`);
    } catch (e) { console.log(`  ${kind} round error:`, e.message); }
  }
  ok('live rounds captured real cards', captured.length >= 5, `captured=${captured.length}`);
}
console.log(`Layer A: ${captured.length} real cards captured at the production render call`);

// ═══ Layer B — per-token USE-RENDER matrix over FIELD_REGISTRY ═════════════
const allTokens = [];
for (const [section, tokens] of Object.entries(FIELD_REGISTRY)) for (const t of tokens) allTokens.push([section, t]);
console.log(`Layer B: ${allTokens.length} registry tokens`);

const MARKER_RE = /\{(?:invalid_expression|unknown_|cannot_coerce|unrenderable_list|unable_to_compare)/;
// {unrenderable_list(stream.audioTracks|stream.subtitleTracks)} — the bare
// object-list render is DOCS-mandated ("a track list can't be printed
// directly") — byte-identical to the reference oracle (differential-proven).
const docsListMarker = (out) =>
  /\{unrenderable_list\(stream\.(audio|subtitle)Tracks\)\}/.test(out) &&
  out.replace(/\{unrenderable_list\(stream\.(audio|subtitle)Tracks\)\}/g, '').trim() === '';

const renderOn = (tpl, card) => {
  const f = new CustomFormatter('n', tpl, card.ctx);
  return f.format(card.parsedStream).description;
};

// track tokens only render inside ::each (both engines) — the use-form wraps
// them; the fully-stamped synthetic card carries tracks so the wrap populates.
const useTplFor = (section, token) =>
  section === 'track'
    ? `{stream.audioTracks::each("{track.${token}::exists[\\"V\\"||\\"\\"]}")::join("∙")}`
    : `{${section}.${token}::exists["V"||""]}`;
const bareTplFor = (section, token) =>
  section === 'track'
    ? `{stream.audioTracks::each("{track.${token}}")::join(",")}`
    : `{${section}.${token}}`;

const useSample = SKIP_LIVE ? [] : captured.slice(0, 30);
const cards = [syntheticCard, ...useSample.map((ps) => ({ parsedStream: ps, ctx: synCtx }))];
const presenceMatrix = new Map(); // token → cards where ::exists renders V
const markerEverywhere = new Set();
for (const [section, token] of allTokens) {
  const key = `${section}.${token}`;
  let useHits = 0, markerCards = 0;
  for (const card of cards) {
    try {
      const useOut = renderOn(useTplFor(section, token), card);
      if (useOut.includes('V')) useHits++;
      if (MARKER_RE.test(useOut) && !docsListMarker(useOut)) markerCards++;
    } catch { markerCards++; }
  }
  if (useHits > 0) presenceMatrix.set(key, useHits);
  if (markerCards === cards.length) markerEverywhere.add(key);
}
const populated = [...presenceMatrix.keys()];
console.log(`Layer B: ${populated.length}/${allTokens.length} tokens USE-populate on ≥1 card`);

// measured marker-everywhere set — every marker-everywhere token MUST be
// documented here (a token that renders empty-absent everywhere is the legal
// third class and needs no documentation). Both directions are asserted so
// the list can never rot silently.
const documentedNever = new Set([
  // (calibrated from the measured run — currently EMPTY: the adapter maps
  // enough of the reference vocabulary that no registry token renders an
  // error marker on every card; fields our pipeline never stamps render the
  // legal empty-absent class instead. If a future adapter regression makes a
  // token marker-everywhere, the assertion below fires and the token must be
  // either fixed or honestly documented here.)
]);
const undocumentedMarkers = [...markerEverywhere].filter((k) => !documentedNever.has(k));
ok('no undocumented marker-everywhere tokens', undocumentedMarkers.length === 0,
  `measured markers: ${undocumentedMarkers.join(', ') || '(none)'}`);
const staleNever = [...documentedNever].filter((k) => presenceMatrix.has(k));
ok('documented-never list has no stale entries', staleNever.length === 0,
  `stale: ${staleNever.join(', ') || '(none)'}`);

// ── Layer C — the fully-stamped synthetic card MUST SHOW real values ──────
const mustShow = [
  ['stream.title', 'Frieren Beyond Journey End'],
  ['stream.resolution', '2160p'],
  ['stream.size', '51611776512'],
  ['stream.quality', 'BluRay Remux'],
  ['stream.encode', 'HEVC'],
  ['stream.indexer', 'RARBG'],
  ['stream.languages', 'Japanese'],
  ['stream.filename', 'Frieren.S01E05.2160p'],
  ['stream.folderName', 'Frieren.S01E05.2160p'],
  ['addon.name', 'PhoeniX'],
  ['config.addonName', 'PhoeniX'],
  ['service.id', 'realdebrid'],
  ['metadata.title', 'Frieren'],
  ['user.resolutions', '2160p'],
  ['user.languages', 'English'],
];
for (const [key, needle] of mustShow) {
  const [section, token] = key.split('.');
  let shown = false;
  try {
    const out = renderOn(bareTplFor(section, token), syntheticCard);
    shown = String(out).includes(needle);
  } catch { shown = false; }
  ok(`C ${key} shows ${JSON.stringify(needle)}`, shown);
}
// track wrap populates on the synthetic card (rich track objects)
{
  const out = renderOn('{stream.audioTracks::each("{track.lang}")::join("·")}', syntheticCard);
  ok('C track.lang wrap shows both languages', out.includes('Japanese') && out.includes('English'), out);
}

console.log(`\n═══ TASK372: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
