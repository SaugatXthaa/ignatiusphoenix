#!/usr/bin/env node
// Task 382 DIFFERENTIAL PARITY HARNESS.
// Bundles the REAL AIOStreams engine (reference TS) with esbuild, then runs
// BOTH engines over a battery of templates × parsed-streams and diffs every
// rendered byte. Our port passes only when every case is byte-identical.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);

// 1) Bundle the reference engine (formatters/base.ts + custom.ts + utils) to a
//    self-contained ESM file. `--platform=node` keeps Buffer for base64.
const REF_ENTRY = '/home/z/my-project/aiostreams-reference/packages/core/src/formatters/index.ts';
const REF_OUT = '/tmp/ref_engine.mjs';
execSync(
  `bun x esbuild ${REF_ENTRY} --bundle --platform=node --format=esm --outfile=${REF_OUT} --external:../db/schemas.js --log-level=error`,
  { cwd: '/home/z/my-project/aiostreams-reference', stdio: 'inherit' }
);
// The bundle imports ../db/schemas.js for TYPES only — esbuild keeps value
// imports; patch any leftover import (there should be none, but guard).
let refSrc = fs.readFileSync(REF_OUT, 'utf8');
refSrc = refSrc.replace(/import\s*\{[^}]*\}\s*from\s*['"][^'"]*schemas(\.js)?['"];?/g, '');
fs.writeFileSync(REF_OUT, refSrc);
const reference = await import(REF_OUT);

// 1b) The reference's builtin definitions (exported from utils, not the
//     formatters index) — bundle that file too.
const DEFS_OUT = '/tmp/ref_defs_engine.mjs';
execSync(
  `bun x esbuild /home/z/my-project/aiostreams-reference/packages/core/src/utils/formatter-definitions.ts --bundle --platform=node --format=esm --outfile=${DEFS_OUT} --log-level=error`,
  { cwd: '/home/z/my-project/aiostreams-reference', stdio: 'inherit' }
);
const refDefs = (await import(DEFS_OUT)).BUILTIN_FORMATTER_DEFINITIONS;

// 2) Our port.
const ours = await import('/home/z/my-project/phoenix-analysis/src/utils/aioformatter/index.js');

// 3) Battery.
const USER_DATA = {
  addonName: 'PhoeniX',
  preferredLanguages: ['English'],
  preferredSubtitles: ['English'],
  preferredResolutions: ['2160p', '1080p'],
  preferredQualities: ['BluRay'],
  preferredVisualTags: ['HDR10+'],
  preferredAudioTags: ['Atmos'],
  preferredAudioChannels: ['7.1'],
  preferredEncodes: ['HEVC'],
  preferredStreamTypes: ['debrid'],
  preferredReleaseGroups: ['GROUP'],
  preferredKeywords: [],
};
const CTX = {
  userData: USER_DATA,
  addonName: 'PhoeniX',
  type: 'movie',
  queryType: 'movie',
  isAnime: false,
  title: 'Inception',
  titles: ['Inception'],
  year: 2010,
  runtime: 148,
  genres: ['Action', 'Sci-Fi'],
  originalLanguage: 'English',
  country: 'US',
  season: undefined,
  episode: undefined,
  episodeTitles: undefined,
  maxRegexScore: 10,
  maxSeScore: 20,
};
const STREAMS = [
  {
    id: 'a', type: 'debrid', proxied: false, size: 62_500_000_000, folderSize: 125_000_000_000,
    age: 240, duration: 9_120_000, bitrate: 20_000_000, indexer: 'RARBG',
    torrent: { seeders: 125, private: false, freeleech: true, infoHash: 'abc123' },
    parsedFile: {
      resolution: '2160p', quality: 'BluRay', encode: 'HEVC', releaseGroup: 'GROUP',
      languages: ['English', 'Japanese'], subtitles: ['English'],
      visualTags: ['DV', 'HDR10+'], audioTags: ['TrueHD', 'Atmos'], audioChannels: ['7.1'],
      title: 'Inception.2010', year: '2010', editions: ["Director's Cut"],
      seasons: [1, 2], episodes: [3, 4], seasonPack: true, proper: true, hasChapters: false,
      container: 'mkv', extension: '.mkv', network: 'HBO', site: 'UIndex',
      date: '2023-07-04', episodeTitle: 'Cold Wind', country: 'UK',
      audioTracks: [{ lang: 'English', channels: '7.1', title: 'TrueHD Atmos', commentary: true }, { lang: 'Japanese', channels: '5.1' }],
      subtitleTracks: [{ lang: 'English', title: 'SDH', forced: false, hearingImpaired: true }, { lang: 'French', forced: true }],
      mediaInfoQuality: 'probe',
    },
    filename: 'Inception.2010.2160p.BluRay.DV.HDR10.TrueHD.Atmos.7.1-GROUP.mkv',
    folderName: 'Inception.2010.2160p.GROUP',
    message: 'Cached',
    regexMatched: { name: '4K', index: 0 }, regexScore: 8,
    rankedRegexesMatched: ['4K', 'Bling'],
    streamExpressionMatched: { name: 'Best', index: 0 }, streamExpressionScore: 15,
    rankedStreamExpressionsMatched: ['Best', 'Alt'],
    seadex: { isSeadex: true, isBest: true }, idMatched: true, library: false,
    addon: { name: 'Torrentio', preset: { type: 'torrentio' }, manifestUrl: 'https://x/manifest.json' },
    service: { id: 'realdebrid', cached: true },
  },
  {
    id: 'b', type: 'p2p', size: 4_000_000_000,
    parsedFile: { resolution: '720p', languages: [], title: 'Movie', year: '2020' },
    torrent: { seeders: 0, private: true },
  },
  { id: 'c', type: 'http' },
  {
    id: 'd', type: 'debrid', age: 5, size: 700_000_000,
    parsedFile: { resolution: '480p', languages: ['Portuguese (Brazil)', 'Latino'], subbed: true, dubbed: true },
    addon: { name: 'X' }, service: { id: 'torbox', cached: false },
  },
];
const TEMPLATES = [
  // every builtin (name+description)
  ...Object.entries(refDefs).flatMap(([, d]) => [d.name, d.description]),
  // modifier coverage
  '{stream.size::bytes}/{stream.size::sbytes}/{stream.size::sbytes2}/{stream.size::rbytes2}',
  '{stream.bitrate::bitrate}/{stream.bitrate::sbitrate}/{stream.bitrate::rbitrate}',
  '{stream.duration::time}/{stream.duration::time(\'[%-Hh ]%-Mm[ %-Ss]\')}',
  '{stream.date::date(\'%B %o, %Y\')}/{stream.date::date(\'%-d %b %Y\')}/{stream.date::date(\'%A %o\')}',
  '{stream.title::upper::truncate(10)}/{\'n/a\'::upper}/{\'Ready\'::smallcaps}/{stream.title::reverse}',
  '{stream.languages::join(\' | \')}/{stream.languageEmojis::join(\'\')}/{stream.languageCodes::join(\',\')}/{stream.smallLanguageCodes::join(\',\')}',
  '{stream.uLanguages::join(\',\')}/{stream.uLanguageEmojis::join(\',\')}/{stream.uSmallSubtitleCodes::join(\',\')}',
  '{stream.subtitles::exists["S"||"N"]}/{stream.subbed["SUB"||"NOSUB"||"ABSENT"]}/{stream.freeleech["F"||"NF"||"?"]}',
  '{stream.audioTracks::where(\'commentary\')::pluck(\'lang\')::join(\',\')}',
  '{stream.subtitleTracks::where(\'lang={user.languages}\', \'!forced\')::each("{track.lang::languageCode}{track.hearingImpaired[\" [CC]\"||\"\"]}")::join(\', \')}',
  '{stream.audioTracks::each("{track.lang} {track.channels::default(\'?\")}")::unique::join(\', \')}/{stream.audioTracks::length}/{stream.audioTracks::first}',
  '{stream.seeders::>0[">0"||"<=0"]}/{stream.seeders::>=125["ge"||"lt"]}/{stream.quality::$Blu["starts"||"no"]}/{stream.quality::~Ray["has"||"no"]}/{stream.quality::^Ray["ends"||"no"]}',
  '{stream.languages::in(\'english\')["en"||"other"]}/{stream.quality::in(\'BluRay\', \'Web\')["q"||"x"]}',
  '{stream.title::exists[\'{stream.title::title::truncate(25)}\'||\'none\']}',
  '{stream.proxied["P"||"U"]}{stream.private["priv"||"pub"]}{config.addonName}',
  '{?📅 {stream.age} ?}|{?📡 {stream.quality} ?}|{?{stream.filename}?}',
  '{tools.newLine}A{tools.removeLine}B\nC',
  '{stream.wrongfield}/{stream.size::notamodifier}/{stream.title::bytes}/{stream.size::upper}',
  '{debug.json}',
  '{a::or::b}', // unparseable -> literal
  "text {stream.languages::remove({user.languages})::join(', ')} | {stream.audioTags::keep({user.audioTags})::join(', ')}",
  '{stream.languages::languagecode::join(",")}/{stream.languages::languageemoji::join("")}',
  '{stream.nRegexScore}/{stream.nSeScore}/{stream.regexMatched}/{stream.rseMatched::join(\'+\')}/{stream.seMatched}',
  '{stream.wedontknowwhatakilometeris::join(\',\')}',
];

let pass = 0, fail = 0;
const failures = [];
for (let si = 0; si < STREAMS.length; si++) {
  for (let ti = 0; ti < TEMPLATES.length; ti++) {
    const t = TEMPLATES[ti];
    let refOut, ourOut;
    try {
      const f = new reference.CustomFormatter(t, t, JSON.parse(JSON.stringify(CTX)));
      refOut = await f.format(STREAMS[si]); // the reference compiles async; await works for both engines
    } catch (e) {
      refOut = { __error: String(e?.message || e) };
    }
    try {
      const f = new ours.CustomFormatter(t, t, JSON.parse(JSON.stringify(CTX)));
      ourOut = f.format(STREAMS[si]);
    } catch (e) {
      ourOut = { __error: String(e?.message || e) };
    }
    const rs = JSON.stringify(refOut), os = JSON.stringify(ourOut);
    if (rs === os) { pass++; continue; }
    fail++;
    let i = 0;
    while (i < Math.min(rs.length, os.length) && rs[i] === os[i]) i++;
    failures.push({ stream: si, template: t.slice(0, 80), at: i, ref: rs.slice(Math.max(0, i - 40), i + 60), our: os.slice(Math.max(0, i - 40), i + 60) });
  }
}
console.log(`DIFFERENTIAL: ${pass} byte-identical, ${fail} diffs / ${pass + fail} cases`);
for (const f of failures.slice(0, 12)) {
  console.log(`\n✗ stream=${f.stream} tpl=${f.template}`);
  console.log(`  ref: ...${f.ref}`);
  console.log(`  our: ...${f.our}`);
}
process.exit(fail ? 1 : 0);
