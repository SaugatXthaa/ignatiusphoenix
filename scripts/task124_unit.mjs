#!/usr/bin/env node
// Task 124/382 — card-shape + docs-parity unit battery, rewritten for the
// REAL AIOStreams engine (src/utils/aioformatter — differential-proven
// byte-identical to Viren070/AIOStreams). The old PhoeniX-vocabulary laws
// ({source.name} = provider label, {stream.source}, {stream.provider} =
// native pass-through) are DEAD: the reference registry has no such fields,
// and the same-to-same error law renders them as inline {invalid_expression}
// markers — which is exactly what these cases now pin. The surviving laws:
// {addon.name}/{config.addonName} = addon display name, {stream.title} =
// cleanReleaseTitle (Task 118 law, via the adapter), {stream.indexer} =
// the derived server identity, bytes/size/doc-example parity.
// Run: node scripts/task124_unit.mjs
import { formatCard, toParsedStream } from '../src/utils/aioformatter/index.js';
import helpers from '../src/utils/cardFormatHelpers.cjs';
const { cleanReleaseTitle } = helpers;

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

// ── A. addon identity tokens (formatCard — the endpoint/resolver path) ──
function fmtAddon(meta, addonName = 'PhoeniX') {
  return formatCard({
    nameTemplate: '{addon.name}',
    descriptionTemplate: '{config.addonName}',
    meta,
    addonName,
    requestType: 'movie',
    requestId: 'tt1375666',
    url: 'https://example.com/f.mkv',
  });
}
// Reference law (docs custom-formatter.mdx): "{addon.name} — Display name of
// the addon" = the addon that PROVIDED this stream, per card. Our sources are
// that provider, so meta.sourceLabel owns {addon.name}; the instance name
// (ADDON_NAME) renders only through {config.addonName} or as the fallback for
// cards with no source attribution.
t('A1 addon.name = the per-card source (provider)', fmtAddon({ sourceLabel: '4KHDHub' }).name, '4KHDHub');
t('A2 addon.name falls back to the instance name without a source label', fmtAddon({}, 'MyPhoeniX').name, 'MyPhoeniX');
t('A2b source beats the instance name even when both exist', fmtAddon({ sourceLabel: 'NxSHA' }, 'MyPhoeniX').name, 'NxSHA');
t('A3 config.addonName = addon display name', fmtAddon({}).description, 'PhoeniX');
t('A4 long addonName capped 120 (adapter)', toParsedStream({}, { addonName: 'X'.repeat(200) }).addon.name.length, 120);
// Task 382 same-to-same error law: the reference registry has NO source
// section — the old PhoeniX {source.name}/{stream.source} vocabulary renders
// the inline invalid_expression marker (byte-identical to AIOStreams).
t('A5 legacy {source.name} → inline marker', formatCard({
  nameTemplate: '{source.name}', descriptionTemplate: '', meta: { sourceLabel: '4KHDHub' },
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
}).name, '{invalid_expression(source.name)}');
t('A6 legacy {stream.source} → inline marker', formatCard({
  nameTemplate: '{stream.source}', descriptionTemplate: '', meta: { sourceLabel: '4KHDHub' },
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
}).name, '{invalid_expression(stream.source)}');
t('A7 {stream.indexer} = derived server identity', formatCard({
  nameTemplate: '{stream.indexer}', descriptionTemplate: '', meta: {},
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
  serverIdentity: 'FSL',
}).name, 'FSL');
t('A8 meta.indexer wins over serverIdentity', formatCard({
  nameTemplate: '{stream.indexer}', descriptionTemplate: '', meta: { indexer: 'RARBG' },
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
  serverIdentity: 'FSL',
}).name, 'RARBG');

// ── B. {stream.title} clean-title shapes (space-separated page titles) ──
// Task 118 law — cleanReleaseTitle is unchanged (native builders + adapter
// both run the same helper from cardFormatHelpers.cjs).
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
t('B-adapter {stream.title} = clean title', formatCard({
  nameTemplate: '{stream.title}', descriptionTemplate: '',
  meta: { title: 'Sample.Movie.2024.2160p.WEB-DL.DDP5.1.Atmos.H.264-HDG' },
  addonName: 'PhoeniX', requestType: 'movie', url: 'https://example.com/f.mkv',
}).name, 'Sample Movie');

// ── C. end-to-end card shape with a real template (reference tokens only) ──
const userCard = formatCard({
  nameTemplate: '🔥 {stream.resolution::default("SD")} • {stream.quality::default("?")}\n🎬 {stream.title}\n📦 {stream.size::bytes2::default("?")}',
  descriptionTemplate: '📽️ {stream.quality::default("?")} 🎞️ {stream.encode::default("?")}',
  meta: { title: 'Sample Movie (2024).dv.hevc/hindi/english.mkv.hdhub4u', height: 2160, bytes: 62_492_327_936, sourceType: 'BluRay Remux', codec: 'HEVC' },
  addonName: 'PhoeniX',
  requestType: 'movie',
  url: 'https://example.com/f.mkv',
});
contains('C1 title line clean', userCard.name, '🎬 Sample Movie (2024)');
contains('C2 quality renders', userCard.name, '• BluRay Remux');
contains('C3 bytes2 renders', userCard.name, '📦 58.2 GiB');
notContains('C4 no junk in name', userCard.name, 'hevc');
notContains('C5 no junk in name 2', userCard.name, 'hdhub4u');

// ── D. docs parity spot-checks (the official docs' example shapes) ──
const meta = {
  title: 'Dune Part Two', year: '2024', height: 2160, bytes: 51_611_776_512,
  sourceLabel: '4KHDHub', hdr: 'DV,HDR10', codec: 'HEVC', audioCodec: 'TrueHD',
  audioChannels: '5.1', countryCodes: ['en', 'hi'], sourceType: 'BluRay Remux',
  subtitles: [{ lang: 'en' }, { lang: 'hi' }],
};
const f = (tpl) => formatCard({
  nameTemplate: tpl, descriptionTemplate: '', meta,
  addonName: 'PhoeniX',
  requestType: 'movie', requestId: 'tt15239678',
  url: 'https://example.com/Dune.Part.Two.2024.2160p.mkv',
}).name;
t('D1 {stream.title} = media title', f('{stream.title}'), 'Dune Part Two');
t('D2 default fallback chain', f('{stream.title::default("x")}|{stream.year}'), 'Dune Part Two|2024');
t('D3 ::bytes2', f('{stream.size::bytes2}'), '48.07 GiB');
t('D4 ::join', f('{stream.visualTags::join(" · ")}'), 'DV · HDR10');
t('D5 ::smallcaps letters only (docs: digits unchanged)', f('{stream.resolution::smallcaps}'), '2160ᴘ');
t('D5b ::subscript::smallcaps combo', f('{stream.resolution::subscript::smallcaps}'), '₂₁₆₀ᴘ');
t('D6 conditional exists', f('{stream.quality::exists["Q:{stream.quality}"||"none"]}'), 'Q:BluRay Remux');
t('D7 optional group drops when absent (docs: inner tail gap dies)', f('{?📅 {stream.seeders} ?}|{?📅 {stream.year} ?}'), '|📅 2024 ');
t('D8 languages names from countryCodes', f('{stream.languages::join(" / ")}'), 'English / Hindi');
t('D9 subtitles present → subbed', f('{stream.subtitles::exists["SUBS"||"NOSUB"]}'), 'SUBS');

// ── E. empty templates = the Default state (native rendering upstream) ──
// formatCard itself renders the pair verbatim — the Default (empty) pair
// never reaches the engine: the resolver/preview paths route it to the
// native card builders (pinned in the e2e suites). The engine contract here:
// an empty template renders an empty string, never an error.
t('E1 empty template renders empty', f(''), '');

console.log(`\n═══ UNIT: ${pass} PASS / ${fail} FAIL ═══`);
if (fail) {
  for (const x of failures) console.log(`FAIL ${x.name}\n  got:  ${JSON.stringify(x.got)}\n  want: ${JSON.stringify(x.want)}`);
}
process.exit(fail ? 1 : 0);
