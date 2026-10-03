// Task 143 — AIOStreams v2 Custom Formatter docs conformance.
// Source of truth: https://docs.aiostreams.viren070.me/reference/custom-formatter
// (fetched 2026-09-30). EVERY example on that page is asserted here with the
// documented output, on the documented input. Plus: inline engine-error
// markers (docs: "shown inline"), {config.addonName}, track[] materialisation,
// {user.*} lists + the u* filtering contract.
//
// Run: node scripts/task143_docs_conformance.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { formatStream } = require('../src/utils/formatter.cjs');

let pass = 0;
const failures = [];
function check(label, actual, expected) {
  if (actual === expected) { pass += 1; return; }
  failures.push(`${label}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`);
}

// ── base fixtures — every docs example gets the data it assumes ────────────
const BASE_META = {
  height: 2160,
  bytes: 62500000000,
  bandwidth: 20000000,
  sourceType: 'BluRay',          // {stream.quality}
  filename: 'Movie (2024) 1080p WEB-DL.mkv - www.UIndex.org',
  title: 'Movie (2024) 1080p WEB-DL.mkv - www.UIndex.org',
  site: 'www.UIndex.org',
  date: '2023-07-04',
  duration: 5025000,             // 1h 23m 45s (reference engine ms semantics)
  age: '30d',
  streamType: 'debrid',
  countryCodes: ['en', 'fr', 'de'],
  subtitles: [{ lang: 'en' }, { lang: 'fr' }],
};
const FULL_USER = {
  languages: ['English'],
  subtitles: ['English'],
  audioTags: ['Atmos'],
  resolutions: ['2160p'],
};
const BASE = {
  meta: BASE_META,
  stream: { name: 'Native name', title: 'Native title' },
  addonName: 'My AIOStreams',
  url: 'https://cdn.example.com/Movie.2023.2160p.mkv',
  requestType: 'movie',
  requestId: 'tt0000001',
  service: { id: 'realdebrid', cached: true },
  addon: { presetId: 'custom', manifestUrl: 'https://example.com/manifest.json' },
  metadata: { type: 'movie', title: 'Sample Movie', year: 2024 },
  user: FULL_USER,
  inlineErrors: true,
};
const run = (template, over = {}) => {
  const { name } = formatStream({ ...BASE, ...over, nameTemplate: template, descriptionTemplate: '' });
  return name;
};

// track fixtures — the docs' Tracks section values
const TRACKS_META = {
  ...BASE_META,
  audioTracks: [
    { lang: 'English', tag: 'TrueHD', channels: '7.1', default: true },
    { lang: 'English', tag: 'DD', channels: '2.0', commentary: true },
    { lang: 'French', tag: 'DD+', channels: '5.1', dub: true },
  ],
  subtitleTracks: [
    { lang: 'English', title: 'SDH Subtitles', hearingImpaired: true },
    { lang: 'English', title: 'Forced', forced: true },
  ],
};
const runTracks = (template, over = {}) =>
  run(template, { meta: TRACKS_META, ...over });

// ═══ 1. Variables ═══
check('config.addonName (docs: ADDON_NAME)', run('{config.addonName}'), 'My AIOStreams');
check('addon.name', run('{addon.name}'), 'My AIOStreams');
check('stream.type', run('{stream.type}'), 'debrid');
check('service.id', run('{service.id}'), 'realdebrid');
check('service.name', run('{service.name}'), 'Real-Debrid');
check('service.shortName', run('{service.shortName}'), 'RD');
check('service.cached renders', run('{service.cached}'), 'true');
check('addon.manifestUrl', run('{addon.manifestUrl}'), 'https://example.com/manifest.json');
check('addon.presetId', run('{addon.presetId}'), 'custom');
check('debug.json renders JSON', run('{debug.json}').includes('"quality":"BluRay"'), true);

// ═══ 2. Modifiers — Any type ═══
check("default('Unknown') present", run('{stream.quality::default(\'Unknown\')}'), 'BluRay');
check("default('Unknown') absent", run('{stream.releaseGroup::default(\'Unknown\')}', { meta: BASE_META }), 'Unknown');
check('library::string → true', run('{stream.library::string}', { meta: { ...BASE_META, library: true } }), 'true');
check("{'n/a'::upper}", run("{'n/a'::upper}"), 'N/A');
check("{'ready'::smallcaps}", run("{'ready'::smallcaps}"), 'ʀᴇᴀᴅʏ');

// ═══ 3. String modifiers ═══
check('resolution::smallcaps → 2160ᴘ', run('{stream.resolution::smallcaps}', { meta: { ...BASE_META } }), '2160ᴘ');
check('resolution::subscript::smallcaps', run('{stream.resolution::subscript::smallcaps}'), '₂₁₆₀ᴘ');
check("quality::translate('Bl','Яⅼ')", run("{stream.quality::translate('Bl','Яⅼ')}"), 'ЯⅼuRay');
check('filename::replace(site)::trim', run("{stream.filename::replace('{stream.site}','')::trim(' -')}"), 'Movie (2024) 1080p WEB-DL.mkv');
check('filename::lower::truncate(20)', run('{stream.filename::lower::truncate(20)}'), 'movie (2024) 1080p w…');
check("site direct + trim", run('{stream.site::trim}'), 'www.UIndex.org');

// ═══ 4. Duration patterns (docs table, engine ms semantics per reference) ═══
const DUR = { duration: 5025000 };   // 1h 23m 45s
const DUR45 = { duration: 45000 };   // 45s
check("'%H:%M:%S' @1h23m45s", run("{stream.duration::time('%H:%M:%S')}", { meta: DUR }), '01:23:45');
check("'%H:%M:%S' @45s", run("{stream.duration::time('%H:%M:%S')}", { meta: DUR45 }), '00:00:45');
check("'%-Hh %-Mm' @1h23m45s", run("{stream.duration::time('%-Hh %-Mm')}", { meta: DUR }), '1h 23m');
check("'%-Hh %-Mm' @45s", run("{stream.duration::time('%-Hh %-Mm')}", { meta: DUR45 }), '0h 0m');
check("'[%-Hh ]%-Mm' @1h23m45s", run("{stream.duration::time('[%-Hh ]%-Mm')}", { meta: DUR }), '1h 23m');
check("'[%-Hh ]%-Mm' @45s", run("{stream.duration::time('[%-Hh ]%-Mm')}", { meta: DUR45 }), '0m');
check("'[%-Hh ]%-Mm[ %-Ss]' @1h23m45s", run("{stream.duration::time('[%-Hh ]%-Mm[ %-Ss]')}", { meta: DUR }), '1h 23m 45s');
check("'[%-Hh ]%-Mm[ %-Ss]' @45s", run("{stream.duration::time('[%-Hh ]%-Mm[ %-Ss]')}", { meta: DUR45 }), '0m 45s');
check("'%-M min' @1h23m45s", run("{stream.duration::time('%-M min')}", { meta: DUR }), '83 min');
check("'%-M min' @45s", run("{stream.duration::time('%-M min')}", { meta: DUR45 }), '0 min');
check('::time default 1h:23m:45s', run('{stream.duration::time}', { meta: DUR }), '1h:23m:45s');

// ═══ 5. Date patterns (docs table on 2023-07-04) ═══
const DATE_META = { date: '2023-07-04' };
check("'%Y-%m-%d'", run("{stream.date::date('%Y-%m-%d')}", { meta: DATE_META }), '2023-07-04');
check("'%-d %b %Y'", run("{stream.date::date('%-d %b %Y')}", { meta: DATE_META }), '4 Jul 2023');
check("'%B %o, %Y'", run("{stream.date::date('%B %o, %Y')}", { meta: DATE_META }), 'July 4th, 2023');
check("'%d/%m/%y'", run("{stream.date::date('%d/%m/%y')}", { meta: DATE_META }), '04/07/23');
check("'%b %Y'", run("{stream.date::date('%b %Y')}", { meta: DATE_META }), 'Jul 2023');
check("'%A'", run("{stream.date::date('%A')}", { meta: DATE_META }), 'Tuesday');
check('date chained with upper', run("{stream.date::date('%B %o, %Y')::upper}", { meta: DATE_META }), 'JULY 4TH, 2023');

// ═══ 6. Array modifiers + user-list references ═══
const ARR_META = {
  ...BASE_META,
  hdr: 'HDR10+,DV',              // visualTags → ['HDR10+','DV']
  countryCodes: ['en', 'fr', 'de'],
  audioCodec: 'Atmos',
};
check('audioTags::keep({user.audioTags})', run('{stream.audioTags::keep({user.audioTags})::join(\', \')}', { meta: ARR_META }), 'Atmos');
check('languages::remove({user.languages})', run('{stream.languages::remove({user.languages})::join(\', \')}', { meta: ARR_META }), 'French, German');
check('visualTags::replace::unique::join', run("{stream.visualTags::replace('HDR10+', 'HDR')::unique::join(' | ')}", { meta: ARR_META }), 'HDR | DV');

// ═══ 7. Track[] modifiers (docs Tracks + Object list sections) ═══
check('subtitleTracks::where(hearingImpaired)::exists', runTracks('{stream.subtitleTracks::where(\'hearingImpaired\')::exists["CC"||""]}'), 'CC');
check('subtitleTracks::where(forced)::pluck::languageEmoji', runTracks("{stream.subtitleTracks::where('forced')::pluck('lang')::languageEmoji::join(' ')}"), '🇬🇧');
check('audioTracks::where(commentary)::exists', runTracks('{stream.audioTracks::where(\'commentary\')::exists["🎙️"||""]}'), '🎙️');
check('subtitleTracks::where(title~ubtitle)::length', runTracks("{stream.subtitleTracks::where('title~ubtitle')::length}"), '1');
check('audioTracks::each docs example', runTracks('{stream.audioTracks::each("{track.lang::languageCode} {track.tag} {track.channels}")::join(\' | \')}'), 'EN TrueHD 7.1 | EN DD 2.0 | FR DD+ 5.1');
check("audioTracks::where('lang={user.languages}')", runTracks("{stream.audioTracks::where('lang={user.languages}')::pluck('lang')::languageEmoji::join('')}"), '🇬🇧'); // pluck dedupes
check('each + in({user.languages}) star', runTracks('{stream.audioTracks::each("{track.lang::languageCode}{track.lang::in({user.languages})["⭐"||""]}")::join(\' \')}'), 'EN⭐ EN⭐ FR');
check("subtitleTracks::where('lang={user.subtitles}', '!forced')::exists", runTracks("{stream.subtitleTracks::where('lang={user.subtitles}', '!forced')::exists[\"💬\"||\"\"]}"), '💬');
check('audioTracks::exists on non-empty', runTracks('{stream.audioTracks::exists["has"||"none"]}'), 'has');
check('pluck dedupes', runTracks('{stream.audioTracks::pluck(\'lang\')::join(\',\')}'), 'English,French');

// ═══ 8. Conditional modifiers ═══
check("service.id::in('torbox','realdebrid')", run("{service.id::in('torbox','realdebrid')[\"🟩\"||\"⬜\"]}"), '🟩');
check("languages::in('english')", run("{stream.languages::in('english')[\"🇬🇧\"||\"\"]}", { meta: ARR_META }), '🇬🇧');
check('languages::in({user.languages})', run('{stream.languages::in({user.languages})["⭐"||""]}', { meta: ARR_META }), '⭐');
check('seeders::>1 branch', run('{stream.seeders::>1["Seeders: {stream.seeders}"||""]}', { meta: { ...BASE_META, seeders: 5 } }), 'Seeders: 5');
check('seeders::>1 else branch', run('{stream.seeders::>1["Seeders: {stream.seeders}"||""]}', { meta: { ...BASE_META, seeders: 0 } }), '');
check('escaped \\" in branch', run('{stream.title::exists["say \\"hi\\""||""]}'), 'say "hi"');
check('boolean 3-branch cached', run('{service.cached["Cached"||"Uncached"||"Unknown"]}'), 'Cached');
check('boolean 3-branch uncached', run('{service.cached["Cached"||"Uncached"||"Unknown"]}', { service: { id: 'realdebrid', cached: false } }), 'Uncached');
check('boolean 3-branch unknown', run('{service.cached["Cached"||"Uncached"||"Unknown"]}', { service: null }), 'Unknown');
check('nested conditional both', run('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}'), '2160p BluRay');
check('nested conditional absent quality', run('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', { meta: { ...BASE_META, sourceType: null } }), '2160p');
check('nested conditional neither', run('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', { meta: { ...BASE_META, sourceType: null, height: 0 } }), 'Unknown');
check('conditional chain or/and (docs example)', run('{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0["Seeders: {stream.seeders}"||""]}', { meta: { ...BASE_META, streamType: 'p2p', seeders: 5 }, service: { id: 'realdebrid', cached: false } }), 'Seeders: 5');
check('conditional chain or/and false side', run('{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0["Seeders: {stream.seeders}"||""]}', { service: { id: 'realdebrid', cached: true } }), '');

// ═══ 9. Optional groups ═══
check('{?📅 {stream.age} ?}', run('{?📅 {stream.age} ?}'), '📅 30d');
check('{?📅 {stream.age} ?} absent age', run('{?📅 {stream.age} ?}', { meta: { ...BASE_META, age: null } }), '');
check('nested optional groups both', run('{?[{stream.resolution}{? · {stream.quality}?}]?}'), '[2160p · BluRay]');
check('nested optional groups one', run('{?[{stream.resolution}{? · {stream.quality}?}]?}', { meta: { ...BASE_META, sourceType: null } }), '[2160p]');
check('nested optional groups none', run('{?[{stream.resolution}{? · {stream.quality}?}]?}', { meta: { ...BASE_META, sourceType: null, height: 0 } }), '');
check('optional group tests FIELD presence', run('{?{stream.type::replace(\'debrid\',\'\')}?}'), '');

// ═══ 10. Tools ═══
check('tools.newLine splits', run('A{tools.newLine}B').includes('\n'), true);
check('tools.removeLine drops its line', run('{stream.quality}{tools.removeLine}\n{stream.resolution}'), '2160p');

// ═══ 11. Inline engine errors (docs: "shown inline") ═══
check('wrong-type modifier marker inline', run('{stream.filename::bytes}'), '{unknown_string_modifier(bytes)}');
check('good tokens around a bad one still render', run('Q{stream.filename::bytes}R'), 'Q{unknown_string_modifier(bytes)}R');
check('unbraced/empty-prop span renders literal prose (Task 142 real-engine parity)', run('{stream.}'), '{stream.}');
// real-card mode keeps the fail-open contract (junk never reaches Stremio)
const safe = formatStream({ ...BASE, inlineErrors: false, nameTemplate: 'Q{stream.filename::bytes}R', descriptionTemplate: '' });
check('real cards fail open to the native text', safe.name, 'Native name');

// ═══ 12. Newly materialised docs fields ═══
check('stream.site', run('{stream.site}'), 'www.UIndex.org');
check('stream.date renders', run('{stream.date}'), '2023-07-04');
check('stream.proper absent renders nothing (3-branch contract)', run('{stream.proper}'), '');
check('stream.proper present → true', run('{stream.proper["PROPER"||""]}', { meta: { ...BASE_META, proper: true } }), 'PROPER');
check('stream.seasonPack false branch', run('{stream.seasonPack["❖ "||"◈ "||""]}', { meta: { ...BASE_META, seasonPack: false } }), '◈'); // trailing space dies at line end (mid-line survives)
check('stream.seasonPack ABSENT renders nothing (tamtaro contract)', run('{stream.seasonPack["❖ "||"◈ "||""]}X'), 'X');
check('stream.seasons number[]', run('{stream.seasons::join(\',\')}', { meta: { ...BASE_META, seasons: [1, 2] } }), '1,2');
check('stream.formattedSeasons', run('{stream.formattedSeasons}', { meta: { ...BASE_META, formattedSeasons: 'S01-05' } }), 'S01-05');
check('stream.episodes number[]', run('{stream.episodes::first}', { meta: { ...BASE_META, episodes: [3, 4] } }), '3');
check('stream.seasonEpisode', run('{stream.seasonEpisode::join(\' \')}', { meta: { ...BASE_META, seasonEpisode: ['S01', 'E05'] } }), 'S01 E05');
check('stream.editions', run('{stream.editions::join(\', \')}', { meta: { ...BASE_META, editions: ["Director's Cut"] } }), "Director's Cut");
check('stream.hasChapters flag', run('{stream.hasChapters["◈"||""]}', { meta: { ...BASE_META, hasChapters: true } }), '◈');
check('stream.idMatched flag', run('{stream.idMatched["ID"||"TXT"]}', { meta: { ...BASE_META, idMatched: true } }), 'ID');

// ═══ 13. u* filtering contract (docs: "filtered to those you have configured") ═══
check('uLanguages filters by user.languages', run('{stream.uLanguages::join(\', \')}', { meta: ARR_META }), 'English');
check('languages unfiltered', run('{stream.languages::join(\', \')}', { meta: ARR_META }), 'English, French, German');
check('uLanguages absent when nothing matches', run('{stream.uLanguages::exists["Y"||"N"]}', { meta: ARR_META, user: { languages: ['Japanese'] } }), 'N');
check('uSubtitles falls back to user.languages', run('{stream.uSubtitles::join(\', \')}', { meta: ARR_META }), 'English');
check('uSmallLanguageCodes small-caps', run('{stream.uSmallLanguageCodes::join(\',\')}', { meta: ARR_META }), 'ᴇɴ');

// ═══ 14. Preview-shaped end-to-end (the user's imported-style format) ═══
const communityTemplate = [
  '🎬 {stream.title}',
  '{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}',
  "{stream.audioTracks::each(\"{track.lang::languageCode} {track.tag} {track.channels}\")::join(' | ')}",
  '{stream.size::bytes}',
  "{?📅 {stream.age} ?}",
].join('\n');
const communityOut = run(communityTemplate, { meta: TRACKS_META });
check('community template line 1', communityOut.split('\n')[0], '🎬 Movie (2024)');
check('community template line 2', communityOut.split('\n')[1], '2160p BluRay');
check('community template line 3', communityOut.split('\n')[2], 'EN TrueHD 7.1 | EN DD 2.0 | FR DD+ 5.1');
check('community template line 4', communityOut.split('\n')[3], '62.5 GB');
check('community template line 5', communityOut.split('\n')[4], '📅 30d');

console.log(`\ntask143 docs conformance: ${pass} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
