// Task 370 — server→{stream.indexer} cross-addon mapping + {stream.site} population battery.
//
// The user's asks this task closes:
//   ① "map server to something visible in AIOStreams instead of dropping it"
//      → the wire stamps behaviorHints.indexer = deriveServerIdentity(meta, url)
//        (the ONE structured string channel AIOStreams' base StreamParser reads
//        from an external addon), and crossAddonTemplate maps the server family
//        ({stream.server}/{stream.serverName}/{meta.serverName}/
//        {stream.subSource}/{meta.subSource}) → {stream.indexer}.
//   ② "{stream.site} is not working" → real cards never stamped meta.site;
//      the engine now derives the release-name site token with
//      parse-torrent-title-parity shapes (PTT is what the reference pipeline
//      uses on the filename text).
//   ③ the token answer sheet: 4khdhub/uhdmovies = {stream.source} (ours) /
//      {addon.name} (reference, addon-level); FSL/mega/pixeldrain =
//      {stream.server} (ours) / {stream.indexer} (reference, fed by our wire
//      stamp); release-name site tokens = {stream.site} (both engines now).
//
// Oracle: the REAL AIOStreams engine bundle (/tmp/oracle/aio-engine.cjs —
// rebuild recipe in task369_conformance.mjs). PTT differential: the real
// @viren070/parse-torrent-title when /tmp/ptt-check has it, else embedded
// expectations measured from the real package (0.9.2).

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '..');

const oracle = require('/tmp/oracle/aio-engine.cjs');
const ours = require(join(REPO, 'src/utils/formatter.cjs'));

let pass = 0;
let fail = 0;
const failures = [];
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push(name); console.log(`FAIL ${name}${detail ? `\n  ${detail}` : ''}`); }
};

// ── oracle render with their base.ts post-pass (same as task369) ──────────
const hooks = {
  resolveVariable: (source, parseValue) => {
    const value = source.split('.').reduce((o, k) => (o == null ? o : o[k]), parseValue);
    return value == null ? undefined : String(value);
  },
  resolveValues: (source, parseValue) => {
    const value = source.split('.').reduce((o, k) => (o == null ? o : o[k]), parseValue);
    if (value == null) return undefined;
    return Array.isArray(value) ? value.filter((i) => typeof i === 'string') : [String(value)];
  },
  comparators: oracle.comparatorFunctions,
};
const renderAio = (template, parseValue) =>
  oracle.compileTemplate(template, hooks)(parseValue)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');
// our render through the REAL card path
const renderOursCard = (template, meta, url) => ours.formatStream({
  nameTemplate: template, descriptionTemplate: '', meta, stream: { name: '', title: '' },
  addonName: 'PhoeniX', inlineErrors: true, url,
}).name;

// ═══ 1. THE WIRE ↔ ENGINE EQUIVALENCE (the decisive layer) ════════════════
// For every real stamp shape: what our card renders for {stream.server} must
// be EXACTLY what AIOStreams renders for {stream.indexer} after ingesting our
// behaviorHints.indexer stamp (their getIndexer reads behaviorHints first).
{
  const SCENARIOS = [
    ['cinewave per-host serverName', { sourceLabel: 'CineWave', serverName: 'Pixeldrain' }, 'https://pixeldrain.com/u/abc', 'Pixeldrain'],
    ['4khdhub wrapped subSource', { sourceLabel: '4KHDHub', subSource: 'HubCloud (FSL)' }, 'https://hubcloud.example/d/xyz', 'FSL'],
    ['extractor wrapped (verb tail)', { extractorLabel: 'HubCloud (Download)' }, 'https://hubcloud.example/d/xyz', 'HubCloud'],
    ['provider only', { provider: 'MegaPlay SUB' }, '', 'MegaPlay SUB'],
    ['no stamps → URL family fallback', {}, 'https://fsl-buckets.example.net/v/file.mkv', 'FSL'],
    ['no stamps, plain host', {}, 'https://speedycdn.example/file.mkv', 'Speedycdn'],
    ['junk host → honest void', {}, 'https://123.45.67.89/file.mkv', null],
    // Task 370 ROUTER GUARD — routing-only extractor labels never name a
    // server (measured: uhdmovies cards rendered "Nuvio"); the chain falls
    // through to the URL-host family instead.
    ['nuvio router label skipped', { extractorLabel: 'Nuvio' }, 'https://video-downloads.googleusercontent.com/ADGPM2abc', 'HubCDN'],
    ['proxy wrapper label skipped', { extractorLabel: 'Proxy' }, 'https://pub-abc.r2.dev/file.mkv', 'R2'],
    ['embed router label skipped', { extractorLabel: 'Embed' }, 'https://fsl-buckets.net/f.mkv', 'FSL'],
    ['delivery-page labels stay', { extractorLabel: 'DoodStream' }, '', 'DoodStream'],
    // Task 370 SERVICE-TOKEN GUARD (bug hunt): debrid short-name shapes are
    // junk — their parseServiceData over our ORIGINAL name would classify
    // direct-http cards as debrid (false type/badges). Guarded in the chain,
    // in enrichMeta §11 and therefore in the wire stamp.
    ['aio host label skipped', { extractorLabel: 'Aio' }, 'https://video-downloads.googleusercontent.com/x', 'HubCDN'],
    ['nzb host label skipped', { subSource: 'Nzb' }, 'https://fsl-buckets.net/f.mkv', 'FSL'],
    ['bare DL stamped → honest void', { serverName: 'DL' }, '', null],
    ['wrapped tail DL → family prefix', { extractorLabel: 'HubCloud (DL)' }, '', 'HubCloud'],
    ['FSL/R2/HubCloud survive', { serverName: 'FSL' }, '', 'FSL'],
  ];
  for (const [name, meta, url, want] of SCENARIOS) {
    const derived = ours.deriveServerIdentity(meta, url);
    ok(`wire server derivation: ${name}`, derived === want, `got ${JSON.stringify(derived)} want ${JSON.stringify(want)}`);
    if (derived == null) continue;
    // their getIndexer replica (packages/core/src/parser/streams.ts)
    const behaviorHints = { indexer: derived, bingeGroup: 'phoenix-x-y' };
    const theirIndexer = typeof behaviorHints.indexer === 'string' && behaviorHints.indexer.trim()
      ? behaviorHints.indexer.trim() : undefined;
    ok(`their getIndexer picks up our stamp: ${name}`, theirIndexer === derived);
    // THE decisive byte-equality: our {stream.server} == their {stream.indexer}
    const oursRender = renderOursCard('{stream.server}', meta, url);
    const theirRender = renderAio('{stream.indexer}', { stream: { indexer: theirIndexer } });
    ok(`our {stream.server} ≡ their {stream.indexer}: ${name}`,
      oursRender === theirRender, `ours=${JSON.stringify(oursRender)} theirs=${JSON.stringify(theirRender)}`);
    // our own {stream.indexer} alias agrees too (Task 213 semantics)
    const oursIndexerRender = renderOursCard('{stream.indexer}', meta, url);
    ok(`our {stream.indexer} alias agrees: ${name}`, oursIndexerRender === derived, JSON.stringify(oursIndexerRender));
  }
}

// ═══ 2. EXPORTER mapping — the server family is visible, not dropped ══════
{
  const X = ours.crossAddonTemplate;
  const CASES = [
    ['{stream.server}', '{stream.indexer}'],
    ['🛰️ Server {stream.server}', '🛰️ Server {stream.indexer}'],
    ['{?💾 {stream.server}?}', '{?💾 {stream.indexer}?}'],
    ['{stream.server::exists["💾 {stream.server}"||""]}', '{stream.indexer::exists["💾 {stream.indexer}"||""]}'],
    ['{stream.serverName}', '{stream.indexer}'],
    ['{meta.serverName}', '{stream.indexer}'],
    ['{stream.subSource}', '{stream.indexer}'],
    ['{meta.subSource}', '{stream.indexer}'],
    ['{stream.SUBSOURCE::exists["s"||""]}', '{stream.indexer::exists["s"||""]}'],
    ['{stream.source}', '{addon.name}'],               // identity family unchanged
    ['{stream.bitDepth}', ''],                          // residue still drops
    ['{stream.specialTags::exists["t"||"f"]}', 'f'],
  ];
  let mapPass = 0;
  for (const [input, want] of CASES) {
    const out = X(input);
    if (out === want) mapPass++;
    else console.log(`  MAP ${JSON.stringify(input)}\n    got: ${JSON.stringify(out)}\n    exp: ${JSON.stringify(want)}`);
  }
  ok(`exporter server-family mappings ${CASES.length}/${CASES.length}`, mapPass === CASES.length, `${mapPass}/${CASES.length}`);

  // the exported owner-style pair: server line survives as {stream.indexer}
  const OWNER_DESC = [
    '{stream.type::=debrid["⚡ Cloud"||""]}',
    '🛰️ Source {stream.source}',
    '{stream.server::exists["💾 Server: {stream.server}"||""]}',
  ].join('\n');
  const exported = X(OWNER_DESC);
  ok('exported owner description carries the server via {stream.indexer}',
    exported.includes('{stream.indexer::exists["💾 Server: {stream.indexer}"||""]}'), JSON.stringify(exported));
  ok('exported owner description carries the source via {addon.name}',
    exported.includes('{addon.name}'), JSON.stringify(exported));
  // every surviving field is reference-registry
  const refs = [...oracle.collectFieldReferences(exported)];
  ok('exported references are all reference-registry fields',
    refs.every((f) => ours.CROSS_ADDON_REAL_FIELDS.has(f)), JSON.stringify(refs));

  // END-TO-END VISIBILITY: render the exported description in the ORACLE with
  // the parse value their pipeline builds from our wire stamp (indexer=FSL,
  // addon.name=PhoeniX) — the server must APPEAR.
  const theirValue = { stream: { indexer: 'FSL', type: 'http' }, addon: { name: 'PhoeniX' } };
  const theirRender = renderAio(exported, theirValue);
  ok('AIOStreams render shows the server (FSL) from our wire stamp',
    theirRender.includes('FSL'), JSON.stringify(theirRender));
  ok('AIOStreams render shows the addon identity line',
    theirRender.includes('PhoeniX'), JSON.stringify(theirRender));
  // and OUR card renders the same server value on the same stream
  const oursRender = ours.formatStream({
    nameTemplate: '', descriptionTemplate: OWNER_DESC,
    meta: { sourceLabel: '4KHDHub', subSource: 'HubCloud (FSL)' },
    stream: { name: '', title: '' }, addonName: 'PhoeniX', inlineErrors: true,
    url: 'https://hubcloud.example/d/xyz',
  }).description;
  ok('our card renders the same server value for the same stream',
    oursRender.includes('FSL'), JSON.stringify(oursRender));
}

// ═══ 3. {stream.site} population (PTT parity) ═════════════════════════════
{
  // fixtures measured against the REAL @viren070/parse-torrent-title 0.9.2
  // (parseTorrentTitle on the release text)
  const PTT_CASES = [
    ['Dune.Part.Two.2024.2160p.WEB-DL.Hindi.[www.UHDMovies.win].mkv', 'www.UHDMovies.win'],
    ['Movie.2023.1080p.WEB-DL.x264-www.UHDMovies.Com.mkv', 'www.UHDMovies.Com'],
    ['Furiosa.2024.2160p.WEB-DL-[www.UHDMovies.win].mkv', 'www.UHDMovies.win'],
    ['The.Movie.2024.1080p.WEB-DL.[MoviesDrive.in].mkv', 'MoviesDrive.in'],
    ['Kungfu.Panda.4.2024.1080p.WEB-DL.Hindi.5.1-DDP.2.0.x264-[4KHDHub.com].mkv', '4KHDHub.com'],
    ['Movie (2024) (4KHDHub 2160p HubCloud) [2.5GB]', null],
    ['Inception.2010.1080p.BluRay.x264-YIFY', null],
    ['Inception (2010) (4KHDHub 2160p) [12.4GB]', null],
    ['www.UHDMovies.win - Oppenheimer 2023 2160p HDR', 'www.UHDMovies.win'],
  ];
  // live differential when the real package is present
  let livePtt = null;
  try { livePtt = require('/tmp/ptt-check/node_modules/@viren070/parse-torrent-title/dist/index.js'); } catch { /* embedded expectations stand */ }
  let sitePass = 0;
  for (const [release, want] of PTT_CASES) {
    const got = ours.deriveReleaseSite({ title: release }, '');
    const passCase = got === want;
    if (livePtt) {
      const pttSite = livePtt.parseTorrentTitle(release)?.site ?? null;
      if (pttSite !== want) console.log(`  NOTE embedded expectation drifts from live PTT: ${release} → ptt=${JSON.stringify(pttSite)} embedded=${JSON.stringify(want)}`);
      if (pttSite === got) { sitePass++; continue; } // the differential is the law
    }
    if (passCase) sitePass++;
    else console.log(`  SITE ${release}\n    got: ${JSON.stringify(got)}\n    exp: ${JSON.stringify(want)}`);
  }
  ok(`site derivation (PTT parity) ${PTT_CASES.length}/${PTT_CASES.length}`, sitePass === PTT_CASES.length, `${sitePass}/${PTT_CASES.length}`);

  // the engine populates {stream.site} on real-card-shaped meta
  const meta = { title: 'Dune.Part.Two.2024.2160p.WEB-DL.Hindi.[www.UHDMovies.win].mkv', sourceLabel: 'UHDMovies' };
  const rendered = renderOursCard('{stream.site}', meta, '');
  ok('our engine renders {stream.site} on a real release title', rendered === 'www.UHDMovies.win', JSON.stringify(rendered));
  const absent = renderOursCard('{stream.site}', { title: 'Inception (2010)' }, '');
  ok('{stream.site} stays honestly absent without a site token', absent === '', JSON.stringify(absent));
  // reference registry carries site (the token is REAL there too)
  ok('{stream.site} is a reference-registry field', ours.CROSS_ADDON_REAL_FIELDS.has('stream.site'));
  ok('{stream.indexer} is a reference-registry field', ours.CROSS_ADDON_REAL_FIELDS.has('stream.indexer'));
  ok('{stream.server} is NOT a reference field (why the mapping exists)', !ours.CROSS_ADDON_REAL_FIELDS.has('stream.server'));
  // an AIOStreams-native template using {stream.site} renders identically in
  // both engines given the same data (import direction)
  const aioTemplate = '{stream.site::exists["🌐 {stream.site}"||""]}';
  const theirSite = renderAio(aioTemplate, { stream: { site: 'www.UHDMovies.win' } });
  const ourSite = ours.formatStream({
    nameTemplate: aioTemplate, descriptionTemplate: '', meta: {}, stream: { name: '', title: '' },
    addonName: 'PhoeniX', inlineErrors: true,
    parseValueOverride: { stream: { site: 'www.UHDMovies.win' }, meta: {}, addon: {}, service: {}, config: {}, user: {}, metadata: {}, track: {}, source: {}, debug: {} },
  }).name;
  ok('AIOStreams {stream.site} template renders identically in ours', theirSite === ourSite,
    `theirs=${JSON.stringify(theirSite)} ours=${JSON.stringify(ourSite)}`);
}

// ═══ 4. registry parity sweep (docs fields × our engine) ══════════════════
{
  // The docs' FULL token tables (reference/custom-formatter, captured this
  // task) — every documented token must exist in the REAL registry AND parse
  // in ours. Docs ⊆ registry ⊆ ours is the parity law.
  const DOCS_TOKENS = [
    'config.addonName',
    'stream.type', 'stream.proxied', 'stream.library', 'stream.idMatched', 'stream.indexer', 'stream.message', 'stream.infoHash',
    'stream.filename', 'stream.folderName', 'stream.size', 'stream.folderSize', 'stream.bitrate', 'stream.duration', 'stream.container', 'stream.extension',
    'stream.quality', 'stream.resolution', 'stream.visualTags', 'stream.encode', 'stream.network', 'stream.hasChapters',
    'stream.audioTags', 'stream.audioChannels', 'stream.audioTracks',
    'stream.languages', 'stream.languageEmojis', 'stream.languageCodes', 'stream.smallLanguageCodes', 'stream.uLanguages', 'stream.uLanguageEmojis', 'stream.uLanguageCodes', 'stream.uSmallLanguageCodes',
    'stream.subtitles', 'stream.subtitleEmojis', 'stream.subtitleCodes', 'stream.smallSubtitleCodes', 'stream.uSubtitles', 'stream.uSubtitleEmojis', 'stream.uSubtitleCodes', 'stream.uSmallSubtitleCodes', 'stream.subtitleTracks', 'stream.subbed',
    'stream.mediaInfoQuality',
    'track.lang', 'track.title', 'track.codec', 'track.tags', 'track.tag', 'track.channels', 'track.default', 'track.forced', 'track.hearingImpaired', 'track.commentary', 'track.dub', 'track.original', 'track.visualImpaired',
    'stream.title', 'stream.year', 'stream.country', 'stream.date', 'stream.releaseGroup', 'stream.site', 'stream.editions', 'stream.repack', 'stream.proper', 'stream.regraded', 'stream.uncensored', 'stream.unrated', 'stream.upscaled',
    'stream.seasonPack', 'stream.seasons', 'stream.formattedSeasons', 'stream.folderSeasons', 'stream.formattedFolderSeasons', 'stream.episodes', 'stream.formattedEpisodes', 'stream.folderEpisodes', 'stream.formattedFolderEpisodes', 'stream.seasonEpisode', 'stream.episodeTitle',
    'stream.seeders', 'stream.private', 'stream.freeleech', 'stream.age', 'stream.ageHours',
    'stream.seadex', 'stream.seadexBest',
    'stream.regexMatched', 'stream.rankedRegexMatched', 'stream.regexScore', 'stream.nRegexScore', 'stream.seScore', 'stream.nSeScore', 'stream.seMatched', 'stream.rseMatched',
    'service.id', 'service.shortName', 'service.name', 'service.cached',
    'addon.presetId', 'addon.name', 'addon.manifestUrl',
    'metadata.queryType', 'metadata.type', 'metadata.isAnime', 'metadata.title', 'metadata.titles', 'metadata.year', 'metadata.yearEnd', 'metadata.runtime', 'metadata.episodeRuntime', 'metadata.genres', 'metadata.originalLanguage', 'metadata.country', 'metadata.season', 'metadata.episode', 'metadata.absoluteEpisode', 'metadata.relativeAbsoluteEpisode', 'metadata.episodeTitle', 'metadata.episodeTitles', 'metadata.latestSeason', 'metadata.daysSinceRelease', 'metadata.daysSinceFirstAired', 'metadata.daysSinceLastAired', 'metadata.hasNextEpisode', 'metadata.daysUntilNextEpisode', 'metadata.anilistId', 'metadata.malId', 'metadata.hasSeaDex',
    'user.languages', 'user.subtitles', 'user.resolutions', 'user.qualities', 'user.visualTags', 'user.audioTags', 'user.audioChannels', 'user.encodes', 'user.streamTypes', 'user.releaseGroups', 'user.keywords',
    'debug.json', 'debug.jsonf',
  ];
  const oracleFields = new Set(
    Object.entries(oracle.FIELD_REGISTRY).flatMap(([s, ps]) => ps.map((p) => `${s}.${p}`))
  );
  let docsPass = 0;
  for (const token of DOCS_TOKENS) {
    const inOracle = oracleFields.has(token);
    const inOurs = ours.CROSS_ADDON_REAL_FIELDS.has(token);
    if (inOracle && inOurs) docsPass++;
    else console.log(`  DOCS ${token}: oracle=${inOracle} ours=${inOurs}`);
  }
  ok(`docs token tables: all ${DOCS_TOKENS.length} documented tokens exist in BOTH registries`, docsPass === DOCS_TOKENS.length, `${docsPass}/${DOCS_TOKENS.length}`);

  const PARSE_VALUE = {
    config: { addonName: 'PhoeniX' },
    stream: Object.fromEntries(oracle.FIELD_REGISTRY.stream.map((p) => [p, null])),
    metadata: Object.fromEntries(oracle.FIELD_REGISTRY.metadata.map((p) => [p, null])),
    user: Object.fromEntries(oracle.FIELD_REGISTRY.user.map((p) => [p, null])),
    track: Object.fromEntries(oracle.FIELD_REGISTRY.track.map((p) => [p, null])),
    service: Object.fromEntries(oracle.FIELD_REGISTRY.service.map((p) => [p, null])),
    addon: Object.fromEntries(oracle.FIELD_REGISTRY.addon.map((p) => [p, null])),
    debug: Object.fromEntries(oracle.FIELD_REGISTRY.debug.map((p) => [p, null])),
    meta: Object.fromEntries(['serverName', 'sourceName', 'sourceLabel', 'extractorLabel', 'provider', 'subSource'].map((p) => [p, null])),
    source: { name: null },
  };
  let regPass = 0;
  let regTotal = 0;
  for (const [section, properties] of Object.entries(oracle.FIELD_REGISTRY)) {
    for (const property of properties) {
      regTotal++;
      const template = `{${section}.${property}}`;
      const rendered = ours.formatStream({
        nameTemplate: template, descriptionTemplate: '', meta: {}, stream: { name: '', title: '' },
        addonName: 'PhoeniX', inlineErrors: true, parseValueOverride: PARSE_VALUE,
      }).name;
      if (!rendered.includes(`{${section}.${property}}`)) regPass++;
      else console.log(`  registry MISS: {${section}.${property}} → ${JSON.stringify(rendered)}`);
    }
  }
  ok(`registry sweep: all ${regTotal} reference fields parse in our engine`, regPass === regTotal, `${regPass}/${regTotal}`);
}

console.log(`\n=== Task 370 parity battery: ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
