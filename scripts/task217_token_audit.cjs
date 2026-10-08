#!/usr/bin/env node
// Task 217 — formatter token-by-token registration audit (v2, correct input keys).
// Feed the builder's ACTUAL input keys (meta.bytes / meta.height /
// meta.countryCodes / meta.hdr / meta.audioCodec / meta.codec / extras.url …)
// with a distinct marker value each, then render {section.field} one at a time.
'use strict';
const { formatStream, FIELDS } = require('../src/utils/formatter.cjs');

const meta = {
  // composite drivers
  bytes: 16106127360,
  height: 2160,
  bandwidth: 20000000,
  format: 'mp4',
  countryCodes: ['en', 'hi'],
  subtitles: [{ lang: 'English' }, { lang: 'Spanish' }],
  hdr: 'DV/HDR10',
  audioCodec: 'DDP5.1 AUDMARK',
  codec: 'HEVC CODECMARK',
  sourceType: 'WEB-DL',
  streamType: 'http',
  // file meta
  filename: 'Inception.2010.2160p.WEB-DL.PHONEIX-MARKER.mkv',
  folderName: 'Inception (2010) [2160p] MARKERFOLDER',
  folderSize: 8589934592,
  bitDepth: '10-bit',
  specialTags: 'PROPER+IMAX',
  resolutionLabel: 'UHD',
  subSource: 'mkvcages-host',
  // identity chain
  serverName: 'HubCloud (FSL MARKSRV)',
  extractorLabel: 'HubCloud (FSL MARKX)',
  sourceLabel: 'SRCLABEL-MARK',
  provider: 'PROVMARK',
  indexer: 'INDEXERMARK',
  // release fields
  releaseGroup: 'GRP-MARK',
  streamingPlatform: 'HBOMARK',
  site: 'RARBMARK',
  country: 'US',
  date: '2026-01-02',
  episodeTitle: 'The Assembled MARKER Ep',
  editions: ['Extended'],
  edition: 'EXTMARK',
  remastered: true, regraded: true, repack: true, proper: true,
  uncensored: true, unrated: true, upscaled: true, hasChapters: true,
  idMatched: true, seasonPack: true,
  seasons: [1, 2], formattedSeasons: 'S01-S02FM',
  folderSeasons: [2], formattedFolderSeasons: 'S02FFM',
  episodes: [1, 2, 3], formattedEpisodes: 'E01-E03FM',
  folderEpisodes: [4, 5], formattedFolderEpisodes: 'E04-E05FM',
  seasonEpisode: ['S02E04FM'],
  title: 'Inception MARKTITLE 2010 2160p WEB-DL x264 junktail',
  releaseName: 'Inception.2010.2160p.WEB-DL.RNMARK.mkv',
  year: '2010',
  seeders: 42, age: '3d', duration: 9000, infoHash: 'abc123HASH',
  message: 'MSGMARK body',
  library: false, private: true, freeleech: true, preloading: true,
  proxied: true,
  regexMatched: 'REGEXMARK', rankedRegexMatched: ['R1MARK'],
  regexScore: 77, maxRegexScore: 100,
  seMatched: 'SEMARK', rseMatched: ['RSE1'], seScore: 88, maxSeScore: 100,
  seadex: true, seadexBest: true,
  subbed: true, dubbed: true,
  audioTracks: [
    { lang: 'English', codec: 'AC3', tag: 'ENGA', channels: '5.1', title: 'Eng 5.1 ATMARK', default: true, dub: false },
    { lang: 'Hindi', codec: 'AAC', tag: 'HINA', channels: '2.0', title: 'Hin 2.0', default: false, dub: true },
  ],
  subtitleTracks: [
    { lang: 'English', forced: true, default: true, title: 'SDH SUBMARK' },
    { lang: 'Spanish', forced: false, default: false, title: 'Latino' },
  ],
  audioChannels: '5.1',
  mediaInfoQuality: '2160p-PROBED',
  season: 2,
  episode: 4,
};
const stream = {
  name: 'Inception 2160p WEB-DL MARKNAME',
  title: 'Inception MARKTITLE 2010 2160p WEB-DL x264 junktail',
  url: 'https://example-cdn.host/file/Inception.2010.2160p.WEB-DL.mkv',
  size: 16106127360,
  behaviorHints: { filename: 'Inception.2010.2160p.WEB-DL.mkv' },
};
const extras = {
  url: 'https://example-cdn.host/file/Inception.2010.2160p.WEB-DL.mkv',
  addonName: 'PHX-AUDIT-ADDON',
  service: { id: 'realdebrid', cached: true },
  addon: { presetId: 'preset-MARKP', manifestUrl: 'https://manifest.host/manifest.json' },
  metadata: {
    type: 'series', title: 'Inception Series MDTITLE', year: 2010, yearEnd: 2014,
    season: 2, episode: 4, episodeTitles: ['The Assembled MARKER Ep'],
    titles: ['Inception MDT1', 'Beginning MDT2'],
    absoluteEpisode: 33, relativeAbsoluteEpisode: 12,
    genres: ['Action', 'Sci-Fi'], runtime: 48, episodeRuntime: 48,
    originalLanguage: 'en', country: 'US', latestSeason: 3,
    daysSinceRelease: 500, daysSinceFirstAired: 5000, daysSinceLastAired: 30,
    hasNextEpisode: true, daysUntilNextEpisode: 7, anilistId: 99, malId: 55,
    hasSeaDex: true, isAnime: false,
  },
  user: {
    languages: ['English'], subtitles: ['English'],
    resolutions: ['2160p'], qualities: ['WEB-DL'], visualTags: ['DV'],
    audioTags: ['DDP5.1'], audioChannels: ['5.1'], encodes: ['H.264'],
    streamTypes: ['http'], releaseGroups: ['GRP-MARK'], keywords: ['kw1'],
  },
  config: { res_2160: 'on', res_1080: 'on' },
  requestId: 'tmdb:27205:2:4',
  requestType: 'series', requestSeason: 2, requestEpisode: 4,
  inlineErrors: true,
};

function render(tpl) {
  const out = formatStream({ nameTemplate: tpl, descriptionTemplate: '', meta, stream, ...extras });
  return typeof out === 'string' ? out : out.name || '';
}

const results = [];
for (const [section, fields] of Object.entries(FIELDS)) {
  for (const field of fields) {
    const token = `{${section}.${field}}`;
    if (section === 'track') {
      const tpl = `{stream.audioTracks::each("♪${token}♪")}`;
      const out = render(tpl);
      const pieces = out.split('♪').filter(Boolean);
      const ok = pieces.length >= 2 && pieces.some((p) => p.trim() !== '');
      results.push({ token, verdict: ok ? 'RENDERED(each)' : `EMPTY(each)` , out: out.slice(0, 70) });
      continue;
    }
    if (section === 'debug') {
      const out = render(token);
      results.push({ token, verdict: out.includes('stream') ? 'RENDERED' : 'FAIL', out: out.slice(0, 50) });
      continue;
    }
    const out = render(token);
    // docs-exact: direct print of an object list renders the inline error
    // marker ("A track list can't be printed directly: narrow it with
    // ::where, then … ::pluck, or render each track with ::each") — by design.
    const unrenderableByDesign = out.includes(`{unrenderable_list(${section}.${field})}`);
    if (unrenderableByDesign) { results.push({ token, verdict: 'RENDERED(design)', out: out.slice(0, 70) }); continue; }
    const literal = out.includes(`{${section}.${field}}`) || out.includes('{unknown_') || out.includes('{unrenderable');
    if (literal) results.push({ token, verdict: 'LITERAL', out: out.slice(0, 70) });
    else if (out.trim() === '') results.push({ token, verdict: 'EMPTY', out: '' });
    else results.push({ token, verdict: 'RENDERED', out: out.slice(0, 70) });
  }
}
for (const t of ['{tools.newLine}', '{tools.removeLine}']) {
  const out = render(`A${t}B`);
  results.push({ token: t, verdict: !out.includes(t) ? 'RENDERED(sentinel)' : 'LITERAL', out: JSON.stringify(out).slice(0, 40) });
}
const bad = results.filter((r) => /LITERAL|FAIL/.test(r.verdict));
const empty = results.filter((r) => r.verdict === 'EMPTY' || r.verdict === 'EMPTY(each)');
const ok = results.filter((r) => r.verdict.startsWith('RENDERED'));
console.log(`TOTAL=${results.length} RENDERED=${ok.length} EMPTY=${empty.length} BAD=${bad.length}`);
if (bad.length) { console.log('\n--- BAD ---'); for (const r of bad) console.log(`${r.token}  → ${JSON.stringify(r.out)}`); }
if (empty.length) { console.log('\n--- EMPTY ---'); for (const r of empty) console.log(`${r.token}`); }
console.log('\n--- RENDERED ---');
for (const r of ok) console.log(`${r.verdict.padEnd(18)} ${r.token.padEnd(46)} → ${JSON.stringify(r.out).slice(0, 66)}`);
require('fs').writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task217_token_audit.json', JSON.stringify(results, null, 2));
