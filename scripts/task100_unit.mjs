#!/usr/bin/env node
// Task 382 — formatter ENGINE contract suite (the REAL AIOStreams engine
// ported to src/utils/aioformatter — differential-proven byte-identical to
// Viren070/AIOStreams by scripts/task382_differential.mjs, ambiguous-case
// parity-proven by scripts/task382_parity_probe.mjs). Covers the reference
// grammar: string/number/array/date modifiers, conditionals + chains,
// groups, tools/sentinels, parser robustness, the typed inline error-marker
// law, the adapter mapping (toParsedStream/toFormatterContext/toUserData)
// and validateTemplate. Every expectation below is a MEASURED output of the
// ported engine (task382_unit_probe.mjs + parity probe runs) — the same
// bytes the REAL reference engine renders.
// Run: node scripts/task100_unit.mjs
import { CustomFormatter, toParsedStream, toFormatterContext, toUserData, validateTemplate } from '../src/utils/aioformatter/index.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => a === b;

const BASE_CTX = {
  userData: { addonName: 'PhoeniX', preferredLanguages: [], preferredSubtitles: [], preferredResolutions: [], preferredQualities: [], preferredQualities: [] },
  addonName: 'PhoeniX', type: 'movie', queryType: 'movie', isAnime: false, title: 'Inception', year: 2010,
};
const PS = (parsedFile = {}, top = {}) => ({
  id: 'x', type: top.type ?? 'debrid', ...top,
  parsedFile: { ...parsedFile },
  torrent: { seeders: 0, private: false, ...(top.torrent || {}) },
  addon: { name: 'P', preset: { type: 'phoenix' } },
});
// render a template against a ParsedStream — the reference's exact surface
const render = (tpl, parsedFile = {}, top = {}, ctx = BASE_CTX) => {
  const f = new CustomFormatter(tpl, tpl, JSON.parse(JSON.stringify(ctx)));
  return f.format(PS(parsedFile, top)).name;
};
// the parsedFile-first convenience the old suite used (V(map))
const V = (fields) => [fields, {}];

console.log('── string modifiers ──');
ok('upper', eq(render('{stream.title::upper}', { title: 'abc' }), 'ABC'));
ok('lower', eq(render('{stream.title::lower}', { title: 'AbC' }), 'abc'));
ok('title', eq(render('{stream.title::title}', { title: 'hello WORLD again' }), 'Hello World Again'));
ok('trim', eq(render('{stream.title::trim}', { title: '  x  ' }), 'x'));
ok("trim(' -')", eq(render("{stream.title::trim(' -')}", { title: ' - x- ' }), 'x'));
ok('length', eq(render('{stream.title::length}', { title: 'abcd' }), '4'));
ok('reverse', eq(render('{stream.title::reverse}', { title: 'abc' }), 'cba'));
ok('base64', eq(render('{stream.title::base64}', { title: 'hi' }), Buffer.from('hi').toString('base64')));
ok('smallcaps', eq(render('{stream.title::smallcaps}', { title: 'Ready' }), 'ʀᴇᴀᴅʏ'));
ok('subscript', eq(render('{stream.title::subscript}', { title: 'S01' }), 'S₀₁'));
ok('superscript', eq(render('{stream.title::superscript}', { title: 'S01' }), 'S⁰¹'));
ok('translate', eq(render("{stream.title::translate('Bl','Яⅼ')}", { title: 'BluRay' }), 'ЯⅼuRay'));
ok('truncate ellipsis', eq(render('{stream.title::truncate(4)}', { title: 'abcdefgh' }), 'abcd…'));
ok('quoted literal operand', eq(render("{'n/a'::upper}", {}), 'N/A'));
// Task 382: the reference's marker law — a modifier absent from the string
// registry renders the invalid_expression marker INLINE (the old engine's
// whole-line fail-open is gone; the resolver try/catch owns card fail-open).
ok('unknown modifier → inline invalid_expression marker', eq(render('{stream.title::noSuchMod}', { title: 'x' }), '{invalid_expression(stream.title::noSuchMod)}'));
ok('wrong-type modifier → typed marker', eq(render('{stream.size::upper}', {}, { size: 100 }), '{unknown_number_modifier(upper)}'));

console.log('── number / byte modifiers (size/bitrate/duration are TOP-LEVEL ParsedStream) ──');
ok('bytes (base-10)', eq(render('{stream.size::bytes}', {}, { size: 2400000000 }), '2.4 GB'));
ok('bytes2 (base-2)', eq(render('{stream.size::bytes2}', {}, { size: 2400000000 }), '2.24 GiB'));
ok('sbytes smart', eq(render('{stream.size::sbytes}', {}, { size: 69700000000 }), '69.7 GB'));
ok('sbytes2', eq(render('{stream.size::sbytes2}', {}, { size: 69700000000 }), '64.9 GiB'));
ok('rbytes rounded', eq(render('{stream.size::rbytes}', {}, { size: 2400000000 }), '2 GB'));
ok('sbitrate', eq(render('{stream.bitrate::sbitrate}', {}, { bitrate: 5200000 }), '5.2 Mbps'));
ok('hex', eq(render('{stream.seeders::hex}', {}, { torrent: { seeders: 10, private: false } }), 'a'));
ok('comma', eq(render('{stream.seeders::comma}', {}, { torrent: { seeders: 12345, private: false } }), '12,345'));
ok('time default', eq(render('{stream.duration::time}', {}, { duration: 5025000 }), '1h:23m:45s'));
ok("time('pattern')", eq(render("{stream.duration::time('[%-Hh ]%-Mm')}", {}, { duration: 5025000 }), '1h 23m'));
ok('time overflow to minutes', eq(render("{stream.duration::time('%-M min')}", {}, { duration: 5025000 }), '83 min'));

console.log('── date modifier ──');
ok("date('%Y-%m-%d')", eq(render("{stream.date::date('%Y-%m-%d')}", { date: '2023-07-04' }), '2023-07-04'));
ok("date('%-d %b %Y')", eq(render("{stream.date::date('%-d %b %Y')}", { date: '2023-07-04' }), '4 Jul 2023'));
ok("date('%B %o, %Y')::upper", eq(render("{stream.date::date('%B %o, %Y')::upper}", { date: '2023-07-04' }), 'JULY 4TH, 2023'));
ok('bad date passes through', eq(render("{stream.date::date('%Y')}", { date: 'not-a-date' }), 'not-a-date'));

console.log('── array modifiers ──');
ok('join default', eq(render('{stream.visualTags}', { visualTags: ['HDR', 'DV'] }), 'HDR,DV'));
ok("join(' | ')", eq(render("{stream.visualTags::join(' | ')}", { visualTags: ['HDR', 'DV'] }), 'HDR | DV'));
ok('unique', eq(render("{stream.visualTags::unique::join('|')}", { visualTags: ['HDR', 'hdr', 'DV'] }), 'HDR|DV'));
ok('sort/rsort', eq(render('{stream.visualTags::sort::join(",")} {stream.visualTags::rsort::join(",")}', { visualTags: ['b', 'c', 'a'] }), 'a,b,c c,b,a'));
ok('first/last', eq(render('{stream.visualTags::first} {stream.visualTags::last}', { visualTags: ['HDR', 'DV'] }), 'HDR DV'));
ok('slice', eq(render("{stream.visualTags::slice(1)::join(',')}", { visualTags: ['a', 'b', 'c'] }), 'b,c'));
ok('keep', eq(render("{stream.visualTags::keep('HDR')::join(',')}", { visualTags: ['HDR', 'DV'] }), 'HDR'));
ok('remove', eq(render("{stream.visualTags::remove('DV')::join(',')}", { visualTags: ['HDR', 'DV'] }), 'HDR'));
ok('replace on array', eq(render("{stream.visualTags::replace('HDR10+','HDR')::unique::join(' | ')}", { visualTags: ['HDR10+', 'DV', 'HDR'] }), 'HDR | DV'));
ok('languageEmoji (en→🇬🇧 reference parity)', eq(render('{stream.languages::languageEmoji::join("")}', { languages: ['Japanese', 'English'] }), '🇯🇵🇬🇧'));
ok('languageCode', eq(render('{stream.languages::languageCode::join(",")}', { languages: ['Japanese', 'English'] }), 'JA,EN'));
ok('smallLanguageCodes derived', eq(render('{stream.smallLanguageCodes::join("·")}', { languages: ['Japanese', 'English'] }), 'ᴊᴀ·ᴇɴ'));
ok('languageCodes is not a registry property → empty', eq(render('{stream.languageCodes}', { languageCodes: ['JA'] }), ''));

console.log('── conditionals ──');
ok('exists true/false/empty-string', eq(render('{stream.quality::exists["Q"||"N"]}', { quality: 'BluRay' }), 'Q')
  && eq(render('{stream.quality::exists["Q"||"N"]}', {}), 'N')
  && eq(render('{stream.quality::exists["Q"||"N"]}', { quality: '' }), 'N'));
ok('istrue/isfalse', eq(render('{stream.proxied::istrue["Y"||"N"]}{stream.proxied::isfalse["f"||"t"]}', {}, { proxied: true }), 'Yt'));
ok('absent boolean → false branch (reference law; the old 3rd-branch law is gone)', eq(render('{stream.proxied["Y"||"N"||"U"]}', {}), 'N') && eq(render('{stream.proxied["Y"||"N"]}', {}), 'N'));
ok('boolean direct branch', eq(render('{stream.proxied["Y"||"N"]}', {}, { proxied: true }), 'Y'));
ok('=X case-insensitive', eq(render('{stream.type::=p2p["[P2P] "||""]}', {}, { type: 'P2P' }), '[P2P] '));
ok('in() scalar', eq(render("{service.id::in('torbox','realdebrid')[\"🟩\"||\"⬜\"]}", {}, { service: { id: 'realdebrid', cached: true } }), '🟩'));
ok('in() on array', eq(render("{stream.languages::in('english')[\"🇬🇧\"||\"\"]}", { languages: ['English'] }), '🇬🇧'));
ok('>0 numeric', eq(render('{stream.seeders::>0["S"||""]}', {}, { torrent: { seeders: 5, private: false } }), 'S')
  && eq(render('{stream.seeders::>0["S"||""]}', {}), ''));
ok('>=0 on zero', eq(render('{stream.seeders::>=0["S"||"N"]}', {}, { torrent: { seeders: 0, private: false } }), 'S'));
ok('$ starts-with', eq(render('{stream.title::$Dup["D"||"n"]}', { title: 'Duplex' }), 'D'));
ok('^ ends-with', eq(render('{stream.title::^mkv["M"||"n"]}', { title: 'movie.mkv' }), 'M'));
ok('~ contains', eq(render('{stream.title::~GB["G"||"n"]}', { title: '17.5 GB' }), 'G'));
ok('~= case-insensitive string compare', eq(render('{stream.quality::=bluray["B"||"n"]}', { quality: 'BluRay' }), 'B'));
ok('default modifier', eq(render('{stream.quality::default("SD")}', {}), 'SD'));

console.log('── condition chains ──');
ok('and chain (non-space branch)', eq(render('{stream.subtitles::exists::and::stream.languages::exists["BOTH"||""]}', { subtitles: ['en'], languages: ['en'] }), 'BOTH'));
ok('and chain false', eq(render('{stream.subtitles::exists::and::stream.languages::exists["BOTH"||""]}', { languages: ['en'] }), ''));
ok('mixed chain (left-to-right)', eq(render('{stream.title::exists::and::stream.quality::exists::or::stream.encode::exists["T"||"F"]}', { title: 'x', encode: 'HEVC' }), 'T'));
ok('deep path chain → inline marker (reference chains are section.property)', eq(render('{stream.seadex.isBest::or::stream.message::length::>0["X"||""]}', { message: 'm' }, { seadex: { isSeadex: false, isBest: false } }), '{invalid_expression(stream.seadex.isBest::or::stream.message::length::>0["X"||""])}'));
ok('seadex/seadexBest flat properties', eq(render('{stream.seadex["S"||"N"]}', {}, { seadex: { isSeadex: true, isBest: false } }), 'S') && eq(render('{stream.seadexBest["B"||"n"]}', {}, { seadex: { isSeadex: true, isBest: true } }), 'B'));

console.log('── groups (presence semantics) ──');
ok('group dropped when field absent', eq(render('{?📅 {stream.age} ?}', {}), ''));
ok('group renders (age hours → 5h)', eq(render('{?📅 {stream.age} ?}', {}, { age: 5 }), '📅 5h '));
ok('group renders (age 240h → 10d)', eq(render('{?📅 {stream.age} ?}', {}, { age: 240 }), '📅 10d '));
ok('group renders even when text empties', eq(render("{?{stream.type::replace('debrid','')}?}", {}), ''));
ok('nested group separators', eq(render('{?[{stream.resolution}{? · {stream.quality}?}]?}', { resolution: '2160p' }), '[2160p]'));
ok('nested group both present', eq(render('{?[{stream.resolution}{? · {stream.quality}?}]?}', { resolution: '2160p', quality: 'BluRay' }), '[2160p · BluRay]'));

console.log('── tools / sentinels ──');
ok('tools.newLine', eq(render('A{tools.newLine}B', {}), 'A\nB'));
ok('tools.removeLine drops its line', eq(render('keep\n{tools.removeLine}\ndrop-me{tools.removeLine}\nend', {}), 'keep\nend'));
ok('data cannot forge sentinels', eq(render('{stream.title}', { title: 'a\u0012b' }), 'ab'));

console.log('── parser robustness (reference laws) ──');
ok('unknown field → inline marker', eq(render('{stream.nope}', { resolution: 'x' }), '{invalid_expression(stream.nope)}'));
ok('unknown section → inline marker', eq(render('{session.foo}', {}), '{invalid_expression(session.foo)}'));
ok('PhoeniX-legacy {source.name} → inline marker (Task 382: the reference registry has no source section)', eq(render('{source.name}', { resolution: 'x' }), '{invalid_expression(source.name)}'));
ok('PhoeniX-legacy {stream.provider}/{stream.fullTitle} → inline markers', eq(render('{stream.provider}', {}), '{invalid_expression(stream.provider)}') && eq(render('{stream.fullTitle}', {}), '{invalid_expression(stream.fullTitle)}'));
ok('case/space tolerance is the reference law (strict)', eq(render('{ Stream.RESOLUTION :: UPPER }', { resolution: 'abc' }), '{invalid_expression(Stream.RESOLUTION :: UPPER)}'));
ok('nested conditional quotes (docs example)', eq(render('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', { resolution: '2160p' }), '2160p'));
ok('nested both present', eq(render('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', { resolution: '2160p', quality: 'BluRay' }), '2160p BluRay'));
ok('escaped quote in branch', eq(render('{stream.title::exists["say \\"hi\\""||""]}', { title: 'x' }), 'say "hi"'));
ok('non-boolean check → typed inline marker', eq(render('{stream.title["A"||"B"]}', { title: 'str not bool' }), '{cannot_coerce_boolean_for_check_from(str not bool)}'));
ok('unparseable template renders literal', eq(render('{a::or::b}', {}), '{a::or::b}'));
{
  const deep = '{stream.a::exists["'.repeat(4) + 'deep' + '"||""]}'.repeat(4);
  ok('depth limit does not hang', eq(typeof render(deep, { a: 'x' }), 'string'));
}

console.log('── adapter mapping (toParsedStream — the PhoeniX meta → ParsedStream contract) ──');
{
  const meta = { height: 2160, bytes: 2.4e9, sourceLabel: '4KHDHub', sourceType: 'BluRay Remux', hdr: 'DV,HDR10', codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '7.1', countryCodes: ['ja', 'en'], format: 'hls', bandwidth: 20000000, title: 'Inception', releaseGroup: 'FRAM' };
  const v = toParsedStream(meta, { url: 'https://host/path/movie.mkv', requestType: 'series', requestId: 'tt0903747:2:5', addonName: 'P' });
  ok('resolution AIOStreams form', eq(v.parsedFile.resolution, '2160p'));
  ok('size numeric bytes (top-level)', eq(v.size, 2.4e9));
  ok('quality from sourceType', eq(v.parsedFile.quality, 'BluRay Remux'));
  ok('visualTags split', JSON.stringify(v.parsedFile.visualTags) === '["DV","HDR10"]');
  ok('encode', eq(v.parsedFile.encode, 'HEVC'));
  ok('audioTags/channels', v.parsedFile.audioTags?.[0] === 'TrueHD' && v.parsedFile.audioChannels?.[0] === '7.1');
  ok('languages names', JSON.stringify(v.parsedFile.languages) === '["Japanese","English"]');
  ok('container from format', eq(v.parsedFile.container, 'hls'));
  ok('bitrate (top-level)', eq(v.bitrate, 20000000));
  ok('type http + proxied unset', eq(v.type, 'http') && v.proxied === undefined);
  // reference law: {addon.name} = the provider that returned the stream —
  // meta.sourceLabel owns it; the instance name is the no-source fallback.
  ok('addon name (per-card source) + presetId', eq(v.addon.name, '4KHDHub') && eq(v.addon.preset.type, 'phoenix'));
  ok('addon name fallback without sourceLabel', eq(toParsedStream({ height: 2160 }, { addonName: 'P' }).addon.name, 'P'));
  ok('season/episode from requestId (context)', (() => { const c = toFormatterContext({}, { requestType: 'series', requestId: 'tt0903747:2:5' }); return c.season === 2 && c.episode === 5; })());
  const v2 = toParsedStream({ height: 1080 }, { url: 'https://addon.example/proxy?url=https%3A%2F%2Fx' });
  ok('proxied detection from /proxy url', eq(v2.proxied, true));
  const v3 = toParsedStream({ height: 1080, countryCodes: ['multi', 'hi'] }, {});
  ok('multi language filtered from names', v3.parsedFile.languages.join(',') === 'Hindi');
  const v4 = toParsedStream({ height: 1080, bytes: 1, format: 'mp4' }, {});
  ok('mp4 container from format', eq(v4.parsedFile.container, 'mp4'));
  // Task 118 law survives through the adapter: {stream.title} = the cleaned
  // release name (cleanReleaseTitle) — the SAME helper the native builders run.
  ok('clean title via adapter', eq(toParsedStream({ title: 'Sample.Movie.2024.2160p.WEB-DL.DDP5.1.Atmos.H.264-HDG' }, {}).parsedFile.title, 'Sample Movie'));
  ok('long addonName capped 120', eq(toParsedStream({}, { addonName: 'X'.repeat(200) }).addon.name.length, 120));
  ok('serverIdentity → indexer channel', eq(toParsedStream({}, { serverIdentity: 'FSL' }).indexer, 'FSL'));
}

console.log('── userData mapping ──');
{
  ok('user.resolutions from normalized heights', eq(JSON.stringify(toUserData({ config: { heights: [2160, 1080] } }).preferredResolutions), '["2160p","1080p"]'));
  ok('user.resolutions from legacy res_* keys', eq(JSON.stringify(toUserData({ config: { res_2160: 'on', res_1080: 'on' } }).preferredResolutions), '["2160p","1080p"]'));
  ok('user.languages from scenario lists', eq(JSON.stringify(toUserData({ user: { languages: ['English'] } }).preferredLanguages), '["English"]'));
  ok('addonName default', eq(toUserData({}).addonName, 'PhoeniX'));
}

console.log('── validateTemplate (the export/normalize diagnostics channel) ──');
{
  ok('clean template → no diagnostics', eq(validateTemplate('{stream.title::upper}').length, 0));
  const diags = validateTemplate('{stream.nope}');
  ok('unknown field diagnostic', diags.length === 1 && diags[0].category === 'unknown-field' && /unknown field/.test(diags[0].message));
}

console.log(`\n═══ UNIT: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
