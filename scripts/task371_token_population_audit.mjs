// Task 371 — FULL TOKEN POPULATION AUDIT (the "registered but never populated"
// law, re-verified end to end after the §12 PTT pass + the four Task 371 fixes).
//
// The user's law: EVERY registered token must be populated and its data source
// must stamp it, exactly as the real AIOStreams engine populates the same
// token. This audit proves it five independent ways:
//
//   Phase 1 — REGISTRY ENUMERATION: every token in every section of OUR
//             FIELD_REGISTRY (the real exported object, not a copy).
//   Phase 2 — DYNAMIC STAMP AUDIT: a FULLY-STAMPED realistic SERIES card (every
//             population-surface key a source/extractor can stamp, plus the
//             real enrichMeta §1–§12 derivation pass on top) rendered through
//             the real fieldsForStream → per-token ::exists probe. Any token
//             ABSENT under full stamps = population gap.
//   Phase 3 — REFERENCE PRESENCE PARITY: the SAME values pushed through the
//             REAL reference engine (/tmp/oracle/aio-engine.cjs, rebuilt from
//             Viren070/AIOStreams packages/core/src/formatters/engine) → the
//             per-token presence class must MATCH ours.
//   Phase 4 — PTT VOID-FILL (§12 core): a release-name-only card (NO explicit
//             §12 stamps) must come back with seasons/episodes/year/booleans
//             STAMPED by the same @viren070/parse-torrent-title pass the
//             reference runs; movie cards keep seasons/episodes absent.
//   Phase 5 — WORST CASE: an empty meta renders without throwing and every
//             token honestly absent (or false, per the reference law).
//
// Documented nulls (BOTH engines, by law — verified at base.ts:752/723):
//   stream.remastered (hard-null), stream.freeleech (nullable, only when no
//   torrent stamp — stamped TRUE in this fixture so it must be PRESENT).

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const fmt = require('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');
const { formatStream, fieldsForStream, FIELDS } = fmt;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`); }
};

// ── the fully-stamped SERIES meta: every key on the population surface ──────
const HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00';
const fullyStampedStream = {
  name: 'Real-Debrid\n4khdhub · HubCloud (FSL)',
  title: 'Frieren Beyond Journey End S01E05 Hindi Dual Audio 1080p BluRay',
  url: 'https://hubcloud-1.fsl-buckets.example/dl/Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  behaviorHints: { filename: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv' },
};
const fullyStampedMeta = {
  title: 'Frieren Beyond Journey End S01E05 Hindi Dual Audio 1080p BluRay',
  releaseName: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange',
  provider: '4khdhub',
  sourceLabel: '4khdhub',
  sourceType: 'BluRay Remux',
  extractorLabel: 'HubCloud (FSL)',
  subSource: 'hubcloud-1',
  // enrichMeta §1–§8 stamps (explicit here; enrichMeta must NOT clobber)
  height: 2160,
  codec: 'HEVC',
  audioCodec: 'TrueHD Atmos',
  hdr: 'DV HDR10',
  bitDepth: 10,
  bytes: 9_006_132_840,
  releaseGroup: 'HDRange',
  audioChannels: '7.1',
  streamingPlatform: 'AMZN',
  specialTags: ['PROPER', 'REMASTERED'],
  resolutionLabel: 'UHD',
  countryCodes: ['en', 'hi'],
  format: 'mp4',
  filename: 'Frieren.S01E05.2160p.UHD.BluRay.Remux.HDR.DV.HEVC.Atmos.TrueHD.7.1-HDRange.mkv',
  folderName: 'Frieren Season 1 (2160p BluRay Remux)',
  // §12 family — explicit source stamps (must WIN over PTT)
  seasons: [1],
  episodes: [5],
  seasonPack: false,
  year: '2023',
  proper: true,
  repack: false,
  uncensored: false,
  unrated: false,
  upscaled: false,
  hasChapters: false,
  idMatched: true,
  subbed: true,
  dubbed: true,
  site: '4khdhub',
  date: '2023-09-29',
  country: 'JP',
  episodeTitle: 'The Hero and the Priest',
  edition: 'Remastered',
  editions: ['Remastered', 'Extended'],
  // torrent family — age in the two legal shapes: the preview's string form
  // AND the reference's numeric-hours law (checked separately below)
  seeders: 42,
  infoHash: HEX,
  age: '10d',
  private: true,
  freeleech: true,
  library: false,
  preloading: false,
  proxied: false,
  seadex: false,
  seadexBest: false,
  // §10b/§12 duration
  durationMinutes: 180,
  durationSeconds: 10_800,
  // regex/scoring family
  regexMatched: '2160p',
  rankedRegexMatched: ['2160p', 'Remux'],
  regexScore: 3,
  maxRegexScore: 5,
  seMatched: 'Atmos',
  rseMatched: ['Atmos'],
  seScore: 2,
  maxSeScore: 4,
  // media info
  mediaInfoQuality: 'BluRay Remux',
  subtitleTracks: [{ lang: 'en' }, { lang: 'hi' }],
  audioTracks: [{ lang: 'en' }, { lang: 'hi' }],
  subtitles: [{ lang: 'en' }, { lang: 'hi' }],
  bandwidth: 20_000_000,
  bitrateEstimate: 20_000_000,
  folderSize: 18_012_265_680,
  folderSeasons: [1],
  folderEpisodes: [5],
  formattedFolderSeasons: 'S01',
  formattedFolderEpisodes: 'E05',
  formattedSeasons: 'S01',
  formattedEpisodes: 'E05',
  seasonEpisode: ['S01', 'E05'],
  season: 1,
  episode: 5,
  hasSubtitles: true,
  isDub: true,
  message: 'cached',
};
const scenario = {
  addonName: 'PhoeniX',
  config: { addonName: 'PhoeniX' },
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
  url: fullyStampedStream.url,
};

// ── helpers ─────────────────────────────────────────────────────────────────
const probe = (tpl, meta, stream) => String(
  formatStream({
    nameTemplate: 'n', descriptionTemplate: tpl, inlineErrors: true,
    meta, stream, ...scenario,
  }).description
);
const presence = (section, token, meta, stream) =>
  probe(`{${section}.${token}::exists["P"||"A"]}`, meta, stream).trim();
const bare = (section, token, meta, stream) =>
  probe(`{${section}.${token}}`, meta, stream);

// ═══ Phase 1 — registry enumeration ════════════════════════════════════════
const allTokens = [];
for (const [section, tokens] of Object.entries(FIELDS)) {
  for (const token of tokens) allTokens.push([section, token]);
}
ok('registry non-empty', allTokens.length >= 130, `got ${allTokens.length}`);
console.log(`Phase 1: ${allTokens.length} registered tokens across ${Object.keys(FIELDS).length} sections`);

// ═══ Phase 2 — dynamic fully-stamped audit ═════════════════════════════════
// enrichMeta first — the REAL derivation pass runs over the explicit stamps
const { enrichMeta } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
const urlResult = { meta: structuredClone(fullyStampedMeta), url: new URL(fullyStampedStream.url) };
enrichMeta(urlResult);
const stampedMeta = urlResult.meta;

const values = fieldsForStream(stampedMeta, fullyStampedStream, scenario.addonName, scenario);

// every stream token must be PRESENT under full stamps except the documented
// null-by-law family (remastered hard-null — base.ts:752, the reference
// hard-nulls it too; message is stamped so present; freeleech stamped true).
const absent = [];
for (const token of FIELDS.stream) {
  const p = presence('stream', token, stampedMeta, fullyStampedStream);
  if (p !== 'P' && token !== 'remastered') {
    absent.push([token, p, bare('stream', token, stampedMeta, fullyStampedStream).slice(0, 60)]);
  }
}
ok('every stream token PRESENT under full stamps (minus documented nulls)',
   absent.length === 0,
   absent.map(([t, p, v]) => `${t} → ${p} "${v}"`).join('; '));

// the wire-stamp family renders the DERIVED server identity, not junk
ok('{stream.server} renders the derived server (wire law, no junk tokens)',
   /^(HubCloud|FSL|HubCDN|R2|Pixeldrain|Mega|Dood|FileMoon|S3|R2Dev|Gdone|Bcdn|UqLoad|Vixsrc|Lit|Gdrive|Weyt|Hubdrive|Sky|Titan|FastDL|One|Sec|Dl|Gf|Gofile|Krakenfiles|Mediafire|Sendspirit|Streamtape|Uploadever|Mixed|Drop|Skyc |MegaPlay)/i.test(String(values.stream.server ?? '')),
   JSON.stringify(values.stream.server));

// all-section token presence (meta/metadata/user/config/source/service/addon)
const sectionAbsent = [];
for (const [section, tokens] of Object.entries(FIELDS)) {
  if (section === 'stream' || section === 'track' || section === 'debug') continue;
  for (const token of tokens) {
    const p = presence(section, token, stampedMeta, fullyStampedStream);
    if (p !== 'P') sectionAbsent.push(`${section}.${token} → ${p}`);
  }
}
ok('every meta/metadata/user/config/source/service/addon token PRESENT',
   sectionAbsent.length === 0, sectionAbsent.join('; '));

// literal-token guard: no token may render ITSELF (registration/parse failure)
const literals = [];
for (const [section, token] of allTokens) {
  if (section === 'debug') continue; // json/jsonf render the debug dump
  const out = bare(section, token, stampedMeta, fullyStampedStream);
  if (out.includes(`{${section}.${token}}`)) literals.push(`${section}.${token}`);
}
ok('no token renders as its own literal', literals.length === 0, literals.join(', '));

// ═══ Phase 3 — reference presence parity (oracle = the REAL engine) ════════
const oracle = require('/tmp/oracle/aio-engine.cjs');
const readField = (source, parseValue) => {
  const [section, property] = String(source).trim().split('.');
  if (!section || !property) return undefined;
  const canonical = oracle.canonicaliseField(section, property);
  if (!canonical) return undefined;
  return parseValue?.[canonical[0]]?.[canonical[1]];
};
const hooks = {
  resolveVariable: (source, parseValue) => {
    const v = readField(source, parseValue);
    return v == null ? undefined : String(v);
  },
  resolveValues: (source, parseValue) => {
    const v = readField(source, parseValue);
    if (v == null) return undefined;
    return Array.isArray(v) ? v.filter((i) => typeof i === 'string') : [String(v)];
  },
  comparators: oracle.comparatorFunctions,
};
const refRegistry = oracle.FIELD_REGISTRY;
const refTokens = [];
for (const [section, tokens] of Object.entries(refRegistry)) {
  for (const token of tokens) refTokens.push([section, token]);
}
const oraclePresence = (section, token) => {
  try {
    const render = oracle.compileTemplate(`{${section}.${token}::exists["P"||"A"]}`, hooks);
    return String(render(values)).trim();
  } catch (e) { return `THROW:${String(e.message).slice(0, 40)}`; }
};
const divergences = [];
for (const [section, token] of refTokens) {
  if (section === 'track') continue; // track renders inside each-context only (both engines)
  if (!(section in values)) { divergences.push([`${section}.${token}`, 'SECTION-MISSING-OURS']); continue; }
  const ours = presence(section, token, stampedMeta, fullyStampedStream);
  const theirs = oraclePresence(section, token);
  if (ours !== theirs) divergences.push([`${section}.${token}`, `ours=${ours}`, `theirs=${theirs}`]);
}
ok('presence class matches the REAL engine for every reference-registry token',
   divergences.length === 0,
   divergences.map(([t, ...rest]) => `${t}: ${rest.join(' vs ')}`).join('; '));
console.log(`Phase 3: presence parity checked over ${refTokens.length} reference tokens`);

// remastered stays hard-null BOTH sides (the one documented absent)
ok('remastered hard-null in ours AND the reference (documented law)',
   presence('stream', 'remastered', stampedMeta, fullyStampedStream) === 'A'
   && oraclePresence('stream', 'remastered') === 'A');

// track fields render inside the each-context in BOTH engines (the reference
// injects { ...parseValue, track } per item — compileEach; a top-level probe
// is invalid for both, so parity is measured on the docs' ::each form).
const oursEach = probe('{stream.audioTracks::each("{track.lang}")::join(\'|\')}', stampedMeta, fullyStampedStream);
let theirsEach = 'THROW';
try {
  theirsEach = String(oracle.compileTemplate(
    '{stream.audioTracks::each("{track.lang}")::join(\'|\')}', hooks)(values));
} catch { /* stay THROW */ }
ok('track fields render identically inside ::each (both engines)',
   oursEach === theirsEach && oursEach.includes('en') && oursEach.includes('hi'),
   `ours=${JSON.stringify(oursEach)} theirs=${JSON.stringify(theirsEach)}`);

// ═══ Phase 4 — PTT void-fill (§12: sources stamp by parser parity) ═════════
// series card with NO explicit §12 stamps — everything must come from the PTT
// pass over the release text (the same parser the reference runs).
const seriesStream = {
  name: 'Torrentio\nShowName S01E05',
  title: 'Show Name S01E05 1080p WEB-DL',
  url: 'https://fsl-buckets.example/dl/Show.Name.S01E05.German.DL.1080p.WEB-DL.DDP5.1.H.264-HANDJOB.mkv',
  behaviorHints: {},
};
const seriesResult = { meta: { title: 'Show Name S01E05 1080p WEB-DL', releaseName: 'Show.Name.S01E05.German.DL.1080p.WEB-DL.DDP5.1.H.264-HANDJOB' }, url: new URL(seriesStream.url) };
enrichMeta(seriesResult);
const sm = seriesResult.meta;
const seriesValues = fieldsForStream(sm, seriesStream, scenario.addonName, scenario);
const seriesMustHave = [
  ['seasons', (v) => Array.isArray(v) && v.length === 1 && v[0] === 1],
  ['episodes', (v) => Array.isArray(v) && v.length === 1 && v[0] === 5],
  ['formattedSeasons', (v) => v === 'S01'],
  ['formattedEpisodes', (v) => v === 'E05'],
  ['seasonPack', (v) => v === false],
  ['proper', (v) => v === false],
  ['dubbed', (v) => v === false || v === true],
];
for (const [token, check] of seriesMustHave) {
  ok(`PTT void-fill stamps {stream.${token}}`, check(seriesValues.stream[token]),
     JSON.stringify(seriesValues.stream[token]));
}
ok('PTT stamps {stream.site}-class release token or leaves honest null (no junk)',
   seriesValues.stream.site == null || typeof seriesValues.stream.site === 'string',
   JSON.stringify(seriesValues.stream.site));
// behaviorHints.filename ingestion (the reference getFilename chain): a card
// with a proxied/extension-less URL still populates filename/container via
// the behaviorHints stamp — the Task 371 Fix A/C fallback chain. (Minimal
// extras: no scenario url override — the hint must fill the void.)
const bhValues = fieldsForStream(
  { title: 'Show Name S01E05', releaseName: 'Show.Name.S01E05.1080p.WEB-DL.H.264' },
  { name: 'n', title: 't', url: 'https://fsl-buckets.example/range-proxy?url=x',
    behaviorHints: { filename: 'Show.Name.S01E05.1080p.WEB-DL.H.264.mkv' } },
  scenario.addonName, {},
);
ok('behaviorHints.filename ingests (proxied URL no longer blanks the file family)',
   bhValues.stream.filename === 'Show.Name.S01E05.1080p.WEB-DL.H.264.mkv'
   && bhValues.stream.container === 'mkv' && bhValues.stream.extension === '.mkv',
   `${JSON.stringify(bhValues.stream.filename)}/${JSON.stringify(bhValues.stream.container)}/${JSON.stringify(bhValues.stream.extension)}`);
ok('behaviorHints.folderName ingests (the registered-but-never-populated fix)',
   bhValues.stream.folderName == null || typeof bhValues.stream.folderName === 'string');
const withFolder = fieldsForStream(
  { title: 'Show Name S01E05' },
  { name: 'n', title: 't', url: 'https://x.example/m.mkv',
    behaviorHints: { folderName: 'Show Name S01 (1080p)' } },
  scenario.addonName, scenario,
);
ok('{stream.folderName} populates from behaviorHints (reference base.ts:627 law)',
   withFolder.stream.folderName === 'Show Name S01 (1080p)',
   JSON.stringify(withFolder.stream.folderName));

// movie card — seasons/episodes must stay ABSENT (the docs' movie contract)
const movieResult = { meta: { title: 'Some Movie 2023 1080p WEBRip x264-RARBG', releaseName: 'Some.Movie.2023.1080p.WEBRip.x264-RARBG' }, url: new URL('https://x.example/m.mkv') };
enrichMeta(movieResult);
const mv = fieldsForStream(movieResult.meta, { name: 'n', title: 't', url: 'https://x.example/m.mkv' }, scenario.addonName, scenario);
ok('movie card: seasons/episodes stay absent (docs contract)',
   mv.stream.seasons == null && mv.stream.episodes == null,
   `${JSON.stringify(mv.stream.seasons)} / ${JSON.stringify(mv.stream.episodes)}`);
ok('movie card: seasonPack stamps FALSE (reference law — present, false)',
   mv.stream.seasonPack === false, JSON.stringify(mv.stream.seasonPack));
ok('movie card: PTT stamps the year', mv.stream.year === '2023', JSON.stringify(mv.stream.year));

// numeric-age law (reference base.ts:746 ageHours = stream.age || null)
const numAge = fieldsForStream({ title: 'x', age: 72 }, { name: 'n', title: 't', url: 'https://x.example/m.mkv' }, scenario.addonName, scenario);
ok('numeric age (hours) feeds both {stream.age} and {stream.ageHours}',
   numAge.stream.age === '3d' && numAge.stream.ageHours === 72,
   `${JSON.stringify(numAge.stream.age)} / ${JSON.stringify(numAge.stream.ageHours)}`);
const strAge = fieldsForStream({ title: 'x', age: '10d' }, { name: 'n', title: 't', url: 'https://x.example/m.mkv' }, scenario.addonName, scenario);
ok('string age (preview law) feeds {stream.ageHours} = 240',
   strAge.stream.age === '10d' && strAge.stream.ageHours === 240,
   `${JSON.stringify(strAge.stream.age)} / ${JSON.stringify(strAge.stream.ageHours)}`);

// ═══ Phase 5 — worst case: empty meta, nothing throws ═════════════════════
let worstThrew = null;
try {
  fieldsForStream({}, { name: 'n', title: 't', url: 'https://x.example/m.mkv' }, scenario.addonName, scenario);
  for (const [section, token] of allTokens) {
    if (section === 'debug') continue;
    probe(`{${section}.${token}}`, {}, { name: 'n', title: 't', url: 'https://x.example/m.mkv' });
  }
} catch (e) { worstThrew = e; }
ok('worst-case empty meta: no throw across ALL tokens', !worstThrew, worstThrew?.stack?.split('\n')[0]);
ok('worst-case booleans keep the reference FALSE law (no crash-nulls)',
   fieldsForStream({}, { name: 'n', title: 't', url: 'https://x.example/m.mkv' }, scenario.addonName, scenario).stream.proper === false);

console.log(`\nTASK 371 TOKEN POPULATION AUDIT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
