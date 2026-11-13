#!/usr/bin/env node
// Task 549 — the badge-channel REMOVAL law (owner: "Remove that Your badge pack
// url option from stream badge section of configuration ui. And also remove
// {stream.badge} formatter token from our addon. Only make our addon optimized
// and implement faster and quicker faster without latency.").
//
// Task 548 re-aim history: this suite was born as the Task-548 no-hardcode law
// (per-user badge_pack_url + env singleton + vendor-open compile). Task 549
// removed the WHOLE addon-side badge-rendering channel — the Nuvio app's own
// engine (the user's imported pack, matched in-app over the Task-525
// behaviorHints.filename candidates) is the single badge renderer. The suite
// now pins the REMOVAL: nothing in src/ can render, fetch, compile or match a
// badge pack, while the candidates channel stays alive.
//
// Covers:
//   §1 the file law — src/utils/badgeEngine.cjs does not exist
//   §2 the zero-functional-reference law across src/ (comments may narrate)
//   §3 the normalize law — legacy badge_pack_url configs tolerated-and-dropped
//   §4 the enrichMeta law — single-arg, legacy two-arg harmless, NO badge keys
//   §5 the formatter law — {stream.badges}/{stream.badgeList} render no badge text
//   §6 the candidates channel STILL alive (the app matches its own pack there)
//
// Run: node scripts/task549_badge_removal_unit.mjs
import { createRequire } from 'module';
import { readFileSync, existsSync } from 'fs';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { toParsedStream, toUserData, toFormatterContext, CustomFormatter } from '../src/utils/aioformatter/index.js';

const req = createRequire(import.meta.url);
const ROOT = new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (name, cond, got) => {
  if (cond) { pass++; console.log('ok    ' + name); }
  else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got)?.slice(0, 240) + ')' : '')); }
};
const section = (s) => console.log(`\n${s}`);
const src = (p) => readFileSync(ROOT + p, 'utf8');

section('§1 the file law — the engine is gone');
ok('src/utils/badgeEngine.cjs does not exist', !existsSync(ROOT + 'src/utils/badgeEngine.cjs'));

section('§2 the zero-FUNCTIONAL-reference law across src/ (narrating comments allowed)');
ok('StreamResolver: no engine require', !/require\(import\.meta\.url\)\('\.\/badgeEngine\.cjs'\)/.test(src('src/utils/StreamResolver.js')));
ok('StreamResolver: no matchBadges/warmUserPack call', !/matchBadges|warmUserPack/.test(src('src/utils/StreamResolver.js')));
ok('StreamResolver: no §8e stamp', !/meta\.badgeList\s*=|meta\.badges\s*=/.test(src('src/utils/StreamResolver.js')));
ok('StreamResolver: no opts.badgePackUrl thread', !/opts\.badgePackUrl|badgePackUrl/.test(src('src/utils/StreamResolver.js')));
ok('index.js: no engine import', !/import\.\/utils\/badgeEngine\.cjs|from ['"].*badgeEngine\.cjs/.test(src('src/index.js')));
ok('index.js: the envs are read NOWHERE', !/process\.env\.BADGE_CONFIG_URL|process\.env\.BADGES\b/.test(src('src/index.js')));
ok('addonConfig: no badgePackUrl default', !/badgePackUrl:\s*null|cfg\.badgePackUrl/.test(src('src/utils/addonConfig.cjs')));
ok('fields.js registry: no badges/badgeList entries', !/'badges',\s*$|'badgeList',\s*$/m.test(src('src/utils/aioformatter/engine/fields.js')));
ok('adapter.js: no badge mapping', !/meta\?\.badgeList|meta\?\.badges/.test(src('src/utils/aioformatter/adapter.js')));
ok('base.js: no badge parse value', !/parsedFile\?\.badges|parsedFile\?\.badgeList/.test(src('src/utils/aioformatter/base.js')));
ok('formatterPreviewShared: no badge feeds', !/metaIn\.badgeList|metaIn\.badges/.test(src('src/utils/formatterPreviewShared.cjs')));
ok('nativeCardBuilders: no badgeList append', !/Array\.isArray\(meta\.badgeList\)|for \(const b of meta\.badgeList\)/.test(src('src/utils/nativeCardBuilders.js')));

section('§2b the configure UI law — the option and the palette rows are gone');
const conf = src('public/configure.js');
ok('configure.js: no save line', !/config\.badge_pack_url\s*=/.test(conf));
ok('configure.js: no restore line', !/setBadgePackUrl|config\.badge_pack_url ===/.test(conf));
ok('configure.js: no URL input', !/badge-pack-url/.test(conf));
ok('configure.js: no palette rows', !/\["stream\.badges"\]|\["stream\.badgeList"\]/.test(conf));
ok('configure.js: no owner label', !/Your badge pack URL \(the same/.test(conf));

section('§3 the normalize law — legacy badge_pack_url configs tolerated-and-dropped');
const norm = req('../src/utils/addonConfig.cjs');
const n1 = norm.normalizeConfig({ badge_pack_url: '  https://gist.githubusercontent.com/x/y/raw/Pack.json  ' });
ok('legacy badge_pack_url normalizes WITHOUT error', !!n1 && typeof n1 === 'object');
ok('the key lands NOWHERE in the normalized config (dropped)', !('badgePackUrl' in n1), n1 && n1.badgePackUrl);
ok('its presence alone does NOT mark hasAny', n1.hasAny === false, n1.hasAny);
const n2 = norm.normalizeConfig({});
ok('absent key → clean normalize, no badgePackUrl', !('badgePackUrl' in n2));

section('§4 the enrichMeta law — single-arg, legacy two-arg harmless, NO badge keys');
const mk = (title) => ({ url: new URL('https://x.example/f.mkv'), format: 1, meta: { title, releaseName: title } });
const m1 = enrichMeta(mk('Movie.2026.2160p.UHD.BluRay.Remux.PROPER.REPACK.HDR.HEVC.TrueHD.7.1.Atmos.Hybrid.Directors.Cut-GROUP')).meta;
ok('single-arg enrichMeta works', !!m1 && typeof m1 === 'object');
ok('NO badgeList key on any card', m1.badgeList == null, m1.badgeList);
ok('NO badges key on any card', m1.badges == null, m1.badges);
ok('the §8c tag battery still parses (specialTags alive)', typeof m1.specialTags === 'string' && /PROPER/.test(m1.specialTags), m1.specialTags);
const m2 = enrichMeta(mk('Movie.2026.1080p.PROPER.WEB-DL'), { badgePackUrl: 'https://gist.githubusercontent.com/x/y/raw/Pack.json' }).meta;
ok('a LEGACY two-arg call is harmless (extra arg ignored)', !!m2 && m2.badgeList == null && m2.badges == null, m2.badgeList);

section('§5 the formatter law — the tokens render no badge text, no throw');
const ud = toUserData({ config: {}, addonName: 'PhoeniX' });
const fctx = toFormatterContext({ name: 'Moana', year: '2026' }, { userData: ud, addonName: 'PhoeniX', requestType: 'movie', requestId: 'tt27419466' });
const parsed = toParsedStream(m1, {
  url: 'https://x.example/f.mkv',
  addonName: 'PhoeniX',
  addon: { name: 'PhoeniX', presetId: 'phoenix', manifestUrl: 'https://x/manifest.json' },
  config: {},
  serverIdentity: null,
});
let out5 = null;
try {
  out5 = new CustomFormatter('{stream.title} ({stream.year})', 'B=[{stream.badges}] BL=[{stream.badgeList::join(\',\')}] | {stream.specialTags}', fctx).format(parsed);
} catch (e) {
  out5 = { name: 'THREW: ' + e.message, description: '' };
}
ok('a badge-token template does not throw', !/THREW/.test(out5.name), out5.name);
ok('no badge text renders from the removed channel', !/\bPROPER\b|\bRemux\b|\bHYBRID\b/.test(out5.description.split('|')[0] || ''), out5.description);
ok('the OTHER channels on the same template still render', /\bPROPER\b|\bREPACK\b/.test(out5.description.split('|').pop() || ''), out5.description);

section('§6 the candidates channel STILL alive — the app matches its own pack there');
const rs = src('src/utils/StreamResolver.js');
ok('the Task-525/526 wire FILENAME stamp is intact', /\.\.\.\(wireFilename && \{ filename: wireFilename \}\)/.test(rs));
ok('the Task-526 reference chain comment lives', /Task 526 — the reference's full filename chain/.test(rs));

console.log(`\n${pass} ok, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
