#!/usr/bin/env node
// Task 150 — Task 142 closure: render the OFFICIAL AIOStreams v2 docs' own
// examples through OUR engine (spec vectors, verbatim from the fetched
// reference page). If the implementation is exact-spec, every vector matches.
import { renderTemplate } from '/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs';

let pass = 0, fail = 0;
const ok = (label, got, want) => {
  const hit = got === want;
  if (hit) pass++; else fail++;
  console.log(`  ${hit ? 'PASS' : 'FAIL'} ${label}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
};
const S = (fields) => ({ stream: fields });

// duration patterns table (docs: 1h 23m 45s = 5025000ms, 45s = 45000ms)
ok('duration %H:%M:%S @1h23m45s', renderTemplate('{stream.duration::time(\'%H:%M:%S\')}', S({ duration: 5025000 })), '01:23:45');
ok('duration %-Hh %-Mm @1h23m45s', renderTemplate('{stream.duration::time(\'%-Hh %-Mm\')}', S({ duration: 5025000 })), '1h 23m');
ok('duration [%-Hh ]%-Mm @45s', renderTemplate('{stream.duration::time(\'[%-Hh ]%-Mm\')}', S({ duration: 45000 })), '0m');
ok('duration [%-Hh ]%-Mm[ %-Ss] @45s', renderTemplate('{stream.duration::time(\'[%-Hh ]%-Mm[ %-Ss]\')}', S({ duration: 45000 })), '0m 45s');
ok('duration %-M min @83min-quirk', renderTemplate('{stream.duration::time(\'%-M min\')}', S({ duration: 83 })), '83 min');

// date patterns table (docs: 2023-07-04)
const D = { date: '2023-07-04' };
ok('date %Y-%m-%d', renderTemplate('{stream.date::date(\'%Y-%m-%d\')}', S(D)), '2023-07-04');
ok('date %-d %b %Y', renderTemplate('{stream.date::date(\'%-d %b %Y\')}', S(D)), '4 Jul 2023');
ok('date %B %o, %Y', renderTemplate('{stream.date::date(\'%B %o, %Y\')}', S(D)), 'July 4th, 2023');
ok('date %d/%m/%y', renderTemplate('{stream.date::date(\'%d/%m/%y\')}', S(D)), '04/07/23');
ok('date %A', renderTemplate('{stream.date::date(\'%A\')}', S(D)), 'Tuesday');
ok('date chained ::upper', renderTemplate('{stream.date::date(\'%B %o, %Y\')::upper}', S(D)), 'JULY 4TH, 2023');

// conditionals / nesting (docs examples)
ok('nested exists', renderTemplate('{stream.title::exists["say \\"hi\\""||""]}', S({ title: 'x' })), 'say "hi"');
ok('nested resolution/quality', renderTemplate('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', S({ resolution: '1080p', quality: 'BluRay' })), '1080p BluRay');
ok('nested resolution fallback Unknown', renderTemplate('{stream.resolution::exists["{stream.quality::exists["{stream.resolution} {stream.quality}"||"{stream.resolution}"]}"||"Unknown"]}', { stream: { resolution: null, quality: null } }), 'Unknown');
ok('service.cached expression chain', renderTemplate('{service.cached::isfalse::or::stream.type::=p2p::and::stream.seeders::>0["Seeders: {stream.seeders}"||""]}', { stream: { type: 'p2p', seeders: 12 }, service: { cached: false } }), 'Seeders: 12');
ok('hyphen value in check (Task 142 fix)', renderTemplate('{stream.quality::=WEB-DL["Y"||"N"]}', S({ quality: 'WEB-DL' })), 'Y');
ok('spaced value in check (Task 142 fix)', renderTemplate('{stream.quality::=HC HD-Rip["Y"||"N"]}', S({ quality: 'HC HD-Rip' })), 'Y');

// object-list modifiers (docs examples)
const tracks = { stream: { subtitleTracks: [{ lang: 'en', forced: false, hearingImpaired: true }], audioTracks: [{ channels: 6, commentary: false }] } };
ok('where(hearingImpaired) CC', renderTemplate('{stream.subtitleTracks::where(\'hearingImpaired\')::exists["CC"||""]}', tracks), 'CC');
ok('where(commentary) empty', renderTemplate('{stream.audioTracks::where(\'commentary\')::exists["🎙️"||""]}', tracks), '');

// tools (docs: newline / removeLine)
ok('tools.newLine', renderTemplate('A{tools.newLine}B', S({})), 'A\nB');
ok('tools.removeLine', renderTemplate('A\nX{tools.removeLine}\nB', S({})), 'A\nB');

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
