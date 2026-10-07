#!/usr/bin/env node
// Task 142 — formatter grammar: AIOStreams community-template compatibility.
// Root cause (user-reported): imported formatter JSON rendered the name but
// silently fell back to the built-in description — three condition shapes
// emitted invalid_expression:
//   ① hyphens in unquoted check values      {stream.quality::=WEB-DL[…]}
//   ② spaces in unquoted check values       {stream.quality::=HC HD-Rip[…]}
//   ③ whitespace between value and [check]  {stream.quality::=BluRay […]}
// The fail-open guard then discarded the WHOLE template (unrendered-token
// contract), so the editor preview showed the built-in format instead of
// the user's imported one.
import { readFileSync } from 'fs';
import { renderTemplate, formatStream } from '/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const eq = (a, b) => a === b;
const V = (fields) => ({ stream: fields });

console.log('── ① hyphen values (old parser: =WEB-DL read as WEB) ──');
ok('=WEB-DL matches', eq(renderTemplate('{stream.quality::=WEB-DL["Y"||"N"]}', V({ quality: 'WEB-DL' })), 'Y'));
ok('=WEB-DL non-match', eq(renderTemplate('{stream.quality::=WEB-DL["Y"||"N"]}', V({ quality: 'Remux' })), 'N'));
ok('=BluRay-RM matches', eq(renderTemplate('{stream.quality::=BluRay-RM["Y"||"N"]}', V({ quality: 'BluRay-RM' })), 'Y'));

console.log('── ② space values (old parser: =HC HD-Rip read as HC) ──');
ok('=HC HD-Rip matches', eq(renderTemplate('{stream.quality::=HC HD-Rip["Y"||"N"]}', V({ quality: 'HC HD-Rip' })), 'Y'));
ok('=HC HD-Rip non-match', eq(renderTemplate('{stream.quality::=HC HD-Rip["Y"||"N"]}', V({ quality: 'WEB-DL' })), 'N'));

console.log('── ③ whitespace before the [check] bracket ──');
ok('=BluRay [ … ] parses', eq(renderTemplate('{stream.quality::=BluRay ["Y"||"N"]}', V({ quality: 'BluRay' })), 'Y'));
ok('=WEB-DL [ … ] parses', eq(renderTemplate('{stream.quality::=WEB-DL ["Y"||"N"]}', V({ quality: 'WEB-DL' })), 'Y'));
ok('spaces everywhere', eq(renderTemplate('{stream.quality::=HC HD-Rip ["Y"||"N"]}', V({ quality: 'HC HD-Rip' })), 'Y'));

console.log('── boundary integrity (chained comparators still terminate values) ──');
ok('=Debrid::and::… chain intact', eq(
  renderTemplate('{stream.type::=Debrid::and::service.cached::istrue["⚡"||"-"]}', { stream: { type: 'Debrid' }, service: { cached: true } }), '⚡'));
ok('=Debrid::and::… false branch', eq(
  renderTemplate('{stream.type::=Debrid::and::service.cached::istrue["⚡"||"-"]}', { stream: { type: 'Debrid' }, service: { cached: false } }), '-'));
ok('=p2p then numeric >0 chain', eq(
  renderTemplate('{stream.type::=p2p::and::stream.seeders::>0["S"||"N"]}', { stream: { type: 'p2p', seeders: 5 } }), 'S'));
ok('value without check still closes on }', eq(renderTemplate('{stream.quality::=BluRay}', V({ quality: 'BluRay' })), 'true'));
ok('numeric >=0 unchanged', eq(renderTemplate('{stream.seeders::>=0["Y"||"N"]}', V({ seeders: 3 })), 'Y'));
ok('regex ~ unchanged', eq(renderTemplate('{stream.regexMatched::~T2["👑"||""]}', V({ regexMatched: 'T2' })), '👑'));
ok('plain exists unchanged', eq(renderTemplate('{stream.encode::exists["Y"||"N"]}', V({ encode: 'HEVC' })), 'Y'));
ok('call modifier with ws+hyphen args unchanged', eq(
  renderTemplate("{stream.quality::replace('Bluray Remux','Remux')}", V({ quality: 'Bluray Remux' })), 'Remux'));

console.log('── the user\'s uploaded file renders end-to-end (no fail-open) ──');
const cfg = JSON.parse(readFileSync('/home/z/my-project/upload/formatter (2).json', 'utf8'));
const MARK = /\{(?:stream|addon|source|service|metadata|user|config|debug|tools)\.|invalid_expression|unknown_variableType|unknown_propertyName|unknown_[a-z]+_modifier|cannot_coerce_boolean|unrenderable_list|unable_to_compare/;
const meta = { height: 2160, bytes: 51_611_776_512, folderSize: 51_611_776_512, sourceLabel: '4KHDHub', countryCodes: ['en', 'hi'], title: 'Dune Part Two', year: '2024', sourceType: 'BluRay Remux', codec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '5.1', hdr: 'DV,HDR10', releaseGroup: 'FRAM', filename: 'Dune.Part.Two.2024.2160p.BluRay.Remux.HEVC.TrueHD.5.1-FRAM.mkv', duration: 9_120_000 };
const stream = { name: 'native name', title: 'native title' };
const out = formatStream({
  nameTemplate: cfg.name, descriptionTemplate: cfg.description,
  meta, stream, addonName: 'PhoeniX', requestType: 'movie', requestId: 'tt15239678',
  service: { id: 'realdebrid', cached: true },
  metadata: { type: 'movie', title: 'Dune Part Two', year: 2024 },
});
ok('name renders (not native fallback)', out.name !== 'native name');
ok('description renders (not native fallback)', out.description !== 'native title');
ok('name free of engine markers', !MARK.test(out.name), JSON.stringify((out.name.match(MARK) || [])[0] || ''));
ok('description free of engine markers', !MARK.test(out.description), JSON.stringify((out.description.match(MARK) || [])[0] || ''));
ok('name carries type icon + 4K badge + addon', /💻 Web Link /.test(out.name) && /4K🔥UHD/.test(out.name) && /\[PhoeniX\]/.test(out.name));
ok('description carries small-caps remux + quality rows', /ʀᴇᴍᴜx/.test(out.description) && /🎬 Dune Part Two \(2024\)/.test(out.description));
ok('description duration renders', /⏱️/.test(out.description));
ok('filename small-caps row renders', /◀️$/.test(out.description.trimEnd()));

console.log(`\ntask142_unit: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
