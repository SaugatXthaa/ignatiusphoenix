// Task 142: OUR engine twin harness — same CASES as the real-engine harness,
// fixture carrying the SAME field values (via our meta/stream shape).
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const formatter = require_('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');

const parsedFile = {
  filename: 'Inception.2010.2160p.BluRay.x265.HDR.DTS-HD.MA.5.1-GROUP',
  quality: 'BluRay/Remux',
  resolution: '2160p',
  subbed: true,
  dubbed: false,
  languages: ['English', 'Hindi'],
  subtitles: ['English'],
  audioTracks: [
    { lang: 'English', tag: 'DTS-HD MA', channels: '5.1' },
    { lang: 'Hindi', tag: 'AC3', channels: '5.1' },
  ],
  subtitleTracks: [{ lang: 'English', forced: false }],
  visualTags: ['HDR10', 'DV'],
  audioTags: ['Atmos'],
  audioChannels: ['5.1'],
  encode: 'x265',
  releaseGroup: 'GROUP',
  year: 2010,
  title: 'Inception',
  container: 'mkv',
  edition: 'Extended',
  remastered: true,
  upscaled: false,
};

const meta = {
  // our engine's meta surface — values chosen to EQUAL the real engine's
  // parsedFile-derived field values (Task 142 parity fixtures)
  filename: parsedFile.filename,
  bytes: 16_500_000_000,
  height: 2160,
  quality: '4K',
  sourceType: 'BluRay/Remux',
  countryCodes: ['multi', 'en', 'hi'],
  hdr: 'HDR10,DV',
  audioCodec: 'Atmos',
  audioChannels: '5.1',
  codec: 'x265',
  title: 'Inception',
  year: '2010',
  bandwidth: 15000,
  duration: 8_820_000,
  edition: 'Extended',
  remastered: true,
  upscaled: false,
  subbed: true,
  dubbed: false,
  streamType: 'debrid',
  seeders: 42,
  age: 100,
  indexer: 'testidx',
  releaseGroup: 'GROUP',
  folderName: 'Inception (2010) 2160p',
  message: 'hello message',
  audioTracks: [
    { lang: 'English', tag: 'DTS-HD MA', channels: '5.1' },
    { lang: 'Hindi', tag: 'AC3', channels: '5.1' },
  ],
  subtitles: [{ url: 'x', lang: 'English' }],
};
const stream = {
  filename: parsedFile.filename,
  folderName: 'Inception (2010) 2160p',
  size: 16_500_000_000,
  duration: 8_820_000,
  quality: parsedFile.quality,
  resolution: parsedFile.resolution,
  subbed: true,
  dubbed: false,
  languages: parsedFile.languages,
  subtitles: parsedFile.subtitles,
  audioTracks: parsedFile.audioTracks,
  subtitleTracks: parsedFile.subtitleTracks,
  visualTags: parsedFile.visualTags,
  audioTags: parsedFile.audioTags,
  audioChannels: parsedFile.audioChannels,
  encode: 'x265',
  releaseGroup: 'GROUP',
  year: 2010,
  title: 'Inception',
  indexer: 'testidx',
  message: 'hello message',
  proxied: false,
  seeders: 42,
  private: false,
  age: 100,
  container: 'mkv',
  edition: 'Extended',
  remastered: true,
  upscaled: false,
  bitrate: 15000,
  torrent: { seeders: 42, private: false, infoHash: 'abc123' },
  service: { id: 'realdebrid', cached: true },
};

const CASES = [
  ...JSON.parse((await import('fs')).readFileSync('/tmp/t142_community.json', 'utf8')),
  ['{stream.foo.bar}', '{stream.filename::noSuchModifier}'],
  ['{stream.filename::upper(', '{stream.title'],
  ['{{stream.title}}', '{stream.size::bytes::bytes::bytes}'],
  ['{?{stream.title', '{stream.private["\u{1F510} "||"\u{1F310} "]}{stream.proxied["P"||""]}'],
  ['{stream.message::truncate(5)}', "{stream.torrent?.seeders::comma}"],
  ['{stream.service.id::exists[["svc"||"nosvc"]}', "{stream.audioChannels::join('.')}"],
  ['{stream.resolution}', '{stream.size::bytes}'],
  ["{'abc'::upper}", "{'Hello World'::title}"],
  ['{stream.filename::truncate(20)}', "{stream.filename::replace('.','-')}"],
  ["{stream.languages::join(' | ')}", "{stream.languages::length}"],
  ['{stream.subbed::exists[\"SUB\"||\"\"]}', '{stream.dubbed::exists[\"DUB\"||\"NO-DUB\"]}'],
  ["{stream.resolution::=2160p[\"UHD\"||\"SD\"]}", "{stream.size::>15000000000[\"BIG\"||\"small\"]}"],
  ["{?{stream.visualTags::join(', ')}?}", "{?{stream.missing::exists[\"x\"||\"\"]}?}"],
  ["{stream.audioTracks::pluck('lang')::join('/')}", "{stream.audioTracks::each(\"{track.lang} {track.channels}\")::join(' & ')}"],
  ['{addon.name} · {stream.quality}', "{stream.year} {stream.title}"],
  ["{'x'::default('fallback')}", "{stream.missing::default('fb')}"],
  ["{stream.filename::$Inception[\"starts\"||\"not\"]}{stream.filename::^GROUP[\"ends\"||\"not\"]}", "{stream.filename::~HDR[\"hasHDR\"||\"noHDR\"]}"],
  ["{stream.resolution::exists::and::stream.subbed::exists[\"BOTH\"||\"NOT\"]}", "{stream.languages::unique::length}"],
  ["{'5'::slice(0,2)}", "{'abcdef'::remove('abc')}"],
  ["{stream.size::sbytes}", "{stream.bitrate::sbitrate}"],
  ["{tools.newLine}{stream.title}A{tools.removeLine}{stream.title}B", "{stream.duration::time}"],
  ["{stream.languages::translate('English','EN')::join(',')}", "{'languages'::lower::superscript}"],
];

const out = [];
for (const [nameT, descT] of CASES) {
  try {
    const r = formatter.formatStream({
      nameTemplate: nameT, descriptionTemplate: descT,
      meta, stream, addonName: 'PhoeniX', inlineErrors: true,
      // real engine reads stream.service (ParsedStream) — ours reads the
      // service extra (Task 142 parity fixture)
      service: { id: 'realdebrid', cached: true },
    });
    out.push({ nameT, descT, name: r.name, description: r.description, error: null });
  } catch (e) {
    out.push({ nameT, descT, name: null, description: null, error: String(e?.message || e).slice(0, 120) });
  }
}
console.log(JSON.stringify(out, null, 1));
