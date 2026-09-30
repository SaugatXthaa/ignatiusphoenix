// Task 124/125 — unit battery: {addon.name} = addon display name (official
// AIOStreams docs), {source.name} = provider source, {config.addonName}
// REMOVED, {stream.title} clean-title contract (strong-anchored mid-cut),
// orphan-paren cleanup, AIOStreams docs parity spot-checks.
// Run: node scripts/task124_unit.cjs
const {
  formatStream,
  cleanReleaseTitle,
  fieldsForStream,
} = require('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');

let pass = 0;
let fail = 0;
const failures = [];
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got, want }); }
}
function contains(name, got, needle) {
  if (String(got).includes(needle)) pass += 1;
  else { fail += 1; failures.push({ name, got, want: `contains ${JSON.stringify(needle)}` }); }
}
function notContains(name, got, needle) {
  if (!String(got).includes(needle)) pass += 1;
  else { fail += 1; failures.push({ name, got, want: `without ${JSON.stringify(needle)}` }); }
}

// ── A. {addon.name} = addon display name / {source.name} = provider ──
function fmtAddon(meta, addonName = 'PhoeniX') {
  return formatStream({
    nameTemplate: '{addon.name}|{source.name}',
    descriptionTemplate: '{stream.source}',
    meta,
    stream: { name: 'native', title: 'native title' },
    addonName,
    requestType: 'movie',
    requestId: 'tt1375666',
    url: 'https://example.com/f.mkv',
  });
}
t('A1 source.name = sourceLabel', fmtAddon({ sourceLabel: '4KHDHub' }).name, 'PhoeniX|4KHDHub');
t('A2 source.name = MoviesDrive', fmtAddon({ sourceLabel: 'MoviesDrive' }).name, 'PhoeniX|MoviesDrive');
t('A3 source.name = NxSHA', fmtAddon({ sourceLabel: 'NxSHA' }).name, 'PhoeniX|NxSHA');
t('A4 source.name = AniSnatch', fmtAddon({ sourceLabel: 'AniSnatch' }).name, 'PhoeniX|AniSnatch');
t('A5 addon.name = brand regardless of sourceLabel', fmtAddon({ sourceLabel: '4KHDHub' }).name.split('|')[0], 'PhoeniX');
t('A6 stream.source legacy extension = provider label', fmtAddon({ sourceLabel: '4KHDHub' }).description, '4KHDHub');
t('A7 long sourceLabel capped 60', fmtAddon({ sourceLabel: 'X'.repeat(100) }).name.split('|')[1], 'X'.repeat(60));
t('A8 source.name absent → empty (docs: fields degrade to "")', fmtAddon({}).name.split('|')[1], '');
// Task 143 integration: origin's docs-exact formatter (Task 142/143 remote)
// RE-ADDED {config.addonName} per the official docs ("name of the AIOStreams
// instance"); the old removal→fail-open contract no longer applies.
t('A9 config.addonName docs-exact → addon display name', formatStream({
  nameTemplate: '{config.addonName}',
  descriptionTemplate: '',
  meta: { sourceLabel: '4KHDHub' },
  stream: { name: 'NATIVE', title: 't' },
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
}).name, 'PhoeniX');

// ── B. {stream.title} clean-title shapes (space-separated page titles) ──
const TITLE_CASES = [
  ['Sample Movie (2024) Hindi Dubbed 1080p HDRip x264 AAC 700MB', 'Sample Movie (2024)'],
  ['Sample Movie (2024) Hindi (Cleaned) 1080p Web-DL HEVC x265 AAC ESub [MoviesDrive]', 'Sample Movie (2024)'],
  ['Sample Movie (2024) Dual Audio [Hindi-English] 1080p BluRay ESubs Download', 'Sample Movie (2024)'],
  ['Sample Movie (2024) Hindi ORG Dual Audio 1080p | 720p | 480p WEB-DL 1XBET', 'Sample Movie (2024)'],
  ['Sample Movie (2024) V2 Hindi HDRip 1080p 720p 480p x264 AAC 5.1 ESubs', 'Sample Movie (2024)'],
  ['Sample Movie (2024) 2160p 4K SDR HDR10+ x265 HEVC 10Bit DDP5.1 Atmos [Hindi+English] ESub x265 HDHub4u.mkv', 'Sample Movie (2024)'],
  ['Sample Movie 2024 Hindi Dubbed Movie 480p WebRip 400MB x264', 'Sample Movie 2024'],
  ['Sample Series S01 (2024) Hindi Complete 480p WEB-DL x264', 'Sample Series S01 (2024)'],
  ['Sample Movie 2160p', 'Sample Movie'],
  ['Sample Movie (2024) [1080p]', 'Sample Movie (2024)'],
  ['Movie Name 18.9GB', 'Movie Name'],
  ['Kaiju No. 8 (2024) 1080p WEB-DL HEVC', 'Kaiju No. 8 (2024)'],
  ['Movie.Name.2024).dv.hevc/hindi/english.mkv.hdhub4u', 'Movie Name'],
  // title-safety contracts (Task 118/119, must NOT regress)
  ['2012 (2009)', '2012 (2009)'],
  ['Up (2009)', 'Up (2009)'],
  ['Blade Runner 2049', 'Blade Runner 2049'],
  ['English Vinglish (2012) 1080p', 'English Vinglish (2012)'],
  ['Hindi Medium (2017)', 'Hindi Medium (2017)'],
  ['Kiss Kiss Kill Kill', 'Kiss Kiss Kill Kill'],
  ['The Grey 1080p', 'The Grey'],
  ['A Complete Unknown (2016) 1080p', 'A Complete Unknown (2016)'],
  ['Kaiju.No.8.S01E01.2160p', 'Kaiju No. 8'],
  ['Sample.Movie.2024.2160p.WEB-DL.DDP5.1.Atmos.H.264-HDG', 'Sample Movie'],
];
for (const [input, want] of TITLE_CASES) {
  t(`B ${JSON.stringify(input.slice(0, 44))}`, cleanReleaseTitle(input), want);
}

// ── C. end-to-end card shapes with the user's example template ──
const userCard = formatStream({
  nameTemplate: '🔥 {stream.resolution::default("SD")} • {source.name}\n🎬 {stream.title}\n📦 {stream.size::bytes2::default("?")}',
  descriptionTemplate: '📽️ {stream.quality::default("?")} 🎞️ {stream.encode::default("?")}',
  meta: { title: 'Sample Movie (2024).dv.hevc/hindi/english.mkv.hdhub4u', height: 2160, bytes: 62_492_327_936, sourceLabel: '4KHDHub' },
  stream: { name: 'x', title: 'y' },
  addonName: 'PhoeniX',
  requestType: 'movie',
  url: 'https://example.com/f.mkv',
});
contains('C1 title line clean', userCard.name, '🎬 Sample Movie (2024)');
contains('C2 source.name = provider', userCard.name, '• 4KHDHub');
notContains('C3 no junk in name', userCard.name, 'hevc');
notContains('C4 no junk in name 2', userCard.name, 'hdhub4u');

// ── D. docs parity spot-checks (format-code purposes) ──
const meta = {
  title: 'Dune Part Two', year: '2024', height: 2160, bytes: 51_611_776_512,
  sourceLabel: '4KHDHub', hdr: 'DV,HDR10', codec: 'HEVC', audioCodec: 'TrueHD',
  audioChannels: '5.1', countryCodes: ['en', 'hi'], sourceType: 'BluRay Remux',
  subtitles: [{ lang: 'en' }, { lang: 'hi' }],
};
const f = (tpl) => formatStream({
  nameTemplate: tpl, descriptionTemplate: '', meta,
  stream: { name: 'n', title: 't' }, addonName: 'PhoeniX',
  requestType: 'movie', requestId: 'tt15239678',
  url: 'https://example.com/Dune.Part.Two.2024.2160p.mkv',
}).name;
t('D1 {stream.title} = media title', f('{stream.title}'), 'Dune Part Two');
t('D2 {stream.year} string + default fallback', f('{stream.title::default("x")}|{stream.year}'), 'Dune Part Two|2024');
t('D3 ::bytes2', f('{stream.size::bytes2}'), '48.07 GiB');
t('D4 ::join', f('{stream.visualTags::join(" · ")}' ), 'DV · HDR10');
t('D5 ::smallcaps letters only (docs: digits unchanged)', f('{stream.resolution::smallcaps}'), '2160ᴘ');
t('D5b ::subscript::smallcaps combo', f('{stream.resolution::subscript::smallcaps}'), '₂₁₆₀ᴘ');
t('D6 conditional exists', f('{stream.quality::exists["Q:{stream.quality}"||"none"]}'), 'Q:BluRay Remux');
// Task 143 integration: docs' optional-group example drops the inner tail gap
// ("{?📅 {stream.age} ?}" renders "📅 30d" — no trailing space) — origin's
// tidyRenderedText implements exactly that; assert the shipped behavior.
t('D7 optional group drops when absent (docs: inner tail gap dies)', f('{?📅 {stream.seeders} ?}|{?📅 {stream.year} ?}'), '|📅 2024');
t('D8 boolean 2-branch (library=false)', f('{stream.library["In library"||"Not in library"]}'), 'Not in library');
t('D9 {tools.newLine}', f('A{tools.newLine}B'), 'A\nB');
t('D10 {tools.removeLine} kills the WHOLE line (docs)', f('Keep{tools.removeLine}\nDrop me{tools.removeLine}\nKept'), 'Kept');
t('D11 unknown token → fail-open to native (our contract)', f('X{stream.nosuchfield}Y'), 'n');
t('D12 nested conditional', f('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}              "]}"||"Unknown"]}'), '2160p BluRay Remux');
t('D13 array ::first/::length', f('{stream.audioTags::first}/{stream.audioTags::length}'), 'TrueHD/1');
t('D14 {metadata.title} via extras', formatStream({
  nameTemplate: '{metadata.title}', descriptionTemplate: '', meta,
  stream: { name: 'n', title: 't' }, addonName: 'PhoeniX',
  requestType: 'movie', requestId: 'tt15239678',
  url: 'https://example.com/x.mkv',
  metadata: { type: 'movie', title: 'Dune Part Two', year: 2024 },
}).name, 'Dune Part Two');

// ── E. fail-open intact ──
const broken = formatStream({
  nameTemplate: '{stream.resolution::exists["unterminated',
  descriptionTemplate: '',
  meta, stream: { name: 'NATIVE NAME', title: 't' }, addonName: 'PhoeniX',
  requestType: 'movie', url: 'https://example.com/f.mkv',
});
t('E1 broken template fail-opens to native', broken.name, 'NATIVE NAME');

console.log(`task124_unit: ${pass} pass / ${fail} fail`);
for (const f2 of failures) console.log('  FAIL', f2.name, '→', JSON.stringify(f2.got), 'want', JSON.stringify(f2.want));
process.exit(fail ? 1 : 0);
