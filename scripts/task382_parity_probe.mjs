#!/usr/bin/env node
// Task 382: ambiguous-case parity check — OUR engine vs the REAL reference
// engine, case by case. Any diff = a parity bug to fix before pinning suites.
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const REF_OUT = '/tmp/ref_engine.mjs';
if (!fs.existsSync(REF_OUT)) {
  execSync(
    `bun x esbuild /home/z/my-project/aiostreams-reference/packages/core/src/formatters/index.ts --bundle --platform=node --format=esm --outfile=${REF_OUT} --external:../db/schemas.js --log-level=error`,
    { cwd: '/home/z/my-project/aiostreams-reference', stdio: 'inherit' }
  );
  let refSrc = fs.readFileSync(REF_OUT, 'utf8');
  refSrc = refSrc.replace(/import\s*\{[^}]*\}\s*from\s*['"][^'"]*schemas(\.js)?['"];?/g, '');
  fs.writeFileSync(REF_OUT, refSrc);
}
const reference = await import(REF_OUT);
const ours = await import('/home/z/my-project/phoenix-analysis/src/utils/aioformatter/index.js');

const BASE_CTX = {
  userData: { addonName: 'PhoeniX', preferredLanguages: [], preferredSubtitles: [], preferredResolutions: [], preferredQualities: [] },
  addonName: 'PhoeniX', type: 'movie', queryType: 'movie', isAnime: false, title: 'Inception', year: 2010,
};
const PS = (parsedFile = {}, top = {}) => ({
  id: 'x', type: top.type ?? 'debrid', ...top,
  parsedFile: { ...parsedFile },
  torrent: { seeders: 0, private: false, ...(top.torrent || {}) },
  addon: { name: 'P', preset: { type: 'phoenix' } },
});

const CASES = [
  ['and-chain present', '{stream.subtitles::exists::and::stream.languages::exists[" "||""]}', { subtitles: ['en'], languages: ['en'] }, {}],
  ['and-chain absent', '{stream.subtitles::exists::and::stream.languages::exists[" "||""]}', { languages: ['en'] }, {}],
  ['case/ws tolerance', '{ Stream.RESOLUTION :: UPPER }', { resolution: 'abc' }, {}],
  ['3-branch absent', '{stream.proxied["Y"||"N"||"U"]}', {}, {}],
  ['3-branch absent no3rd', '{stream.proxied["Y"||"N"]}', {}, {}],
  ['type upper =p2p', '{stream.type::=p2p["[P2P] "||""]}', {}, { type: 'P2P' }],
  ['hex', '{stream.torrent.seeders::hex}', {}, { torrent: { seeders: 10, private: false } }],
  ['octal', '{stream.torrent.seeders::octal}', {}, { torrent: { seeders: 10, private: false } }],
  ['binary', '{stream.torrent.seeders::binary}', {}, { torrent: { seeders: 10, private: false } }],
  ['comma', '{stream.torrent.seeders::comma}', {}, { torrent: { seeders: 12345, private: false } }],
  ['star', '{stream.streamExpressionScore::star}', { streamExpressionScore: 80 }, {}],
  ['pstar', '{stream.streamExpressionScore::pstar}', { streamExpressionScore: 80 }, {}],
  ['group top age', '{?📅 {stream.age} ?}', {}, { age: 30 }],
  ['size top bytes', '{stream.size::bytes}', {}, { size: 2400000000 }],
  ['size parsedFile bytes', '{stream.size::bytes}', { size: 2400000000 }, {}],
  ['duration top time', '{stream.duration::time}', {}, { duration: 5025000 }],
  ['bitrate top sbitrate', '{stream.bitrate::sbitrate}', {}, { bitrate: 5200000 }],
  ['seadex chain', '{stream.seadex.isBest::or::stream.message::length::>0["X"||""]}', { message: 'm' }, { seadex: { isSeadex: false, isBest: false } }],
  ['xor chain', '{stream.proxied::istrue::xor::stream.private::istrue["X"||""]}', {}, { proxied: true, torrent: { seeders: 0, private: true } }],
  ['languageCodes raw', '{stream.languageCodes}', { languageCodes: ['JA'] }, {}],
  ['languageCodes smallcaps', '{stream.languageCodes::smallcaps}', { languageCodes: ['JA'] }, {}],
  ['smallLanguageCodes', '{stream.smallLanguageCodes::join("·")}', { languages: ['Japanese', 'English'] }, {}],
  ['uLanguages', '{stream.uLanguages::join(",")}', { languages: ['Japanese'] }, {}],
  ['mixed chain', '{stream.title::exists::and::stream.quality::exists::or::stream.encode::exists["T"||"F"]}', { title: 'x', encode: 'HEVC' }, {}],
  ['rse chain', '{stream.rseMatched::exists::and::stream.seadex::isfalse::and::stream.rseMatched::string::~T1::or::stream.rseMatched::string::~T2[" (M)"||""]}', { rseMatched: ['T2 x'] }, { seadex: { isSeadex: false, isBest: false } }],
  ['length cond', '{stream.message::length::>0["has"||"none"]}', { message: 'm' }, {}],
  ['exists empty str', '{stream.quality::exists["Q"||"N"]}', { quality: '' }, {}],
  ['non-bool coerce', '{stream.title["A"||"B"]}', { title: 'str not bool' }, {}],
  ['in() service', "{service.id::in('torbox','realdebrid')[\"🟩\"||\"⬜\"]}", {}, { service: { id: 'realdebrid', cached: true } }],
  ['stream.session? unknown section', '{session.foo}', {}, {}],
  ['metadata.title', '{metadata.title}', {}, {}],
  ['title meta ctx', '{metadata.title}', {}, {}],
];

let diffs = 0;
for (const [name, tpl, parsedFile, top] of CASES) {
  const ctx = name === 'metadata.title'
    ? { ...BASE_CTX, title: 'Inception' }
    : BASE_CTX;
  const run = async (mod) => {
    try {
      const f = new mod.CustomFormatter(tpl, tpl, JSON.parse(JSON.stringify(ctx)));
      const out = await f.format(PS(parsedFile, top));
      return JSON.stringify(out.name);
    } catch (e) { return `THROW:${String(e?.message || e).slice(0, 70)}`; }
  };
  const a = await run(reference);
  const b = await run(ours);
  const verdict = a === b ? 'SAME' : '***DIFF***';
  if (a !== b) diffs++;
  console.log(`${verdict} ${name}\n   ref: ${a}\n   our: ${b}`);
}
console.log(diffs ? `\n${diffs} DIFFS` : '\nALL SAME');
