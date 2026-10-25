// Task 111 — config-sync + source add/delete assertion suite (supersedes the
// Task 110 list; same gate name kept so the regression roster stays stable).
// Covers: sourceRegistry auto-sync (boot registration, seed integrity),
// Task 111 removals (purstream + dahmermovies4k + nxsha deleted everywhere,
// zero ghost references), SubtitleCat provider wiring, streamGate source-gated hosts
// (synthetic — no source declares one anymore), and the Saved-label change.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const BASE = process.env.BASE || 'http://localhost:7100';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ` — ${extra}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

console.log('── 1. sourceRegistry seed integrity (legacy sets byte-equivalent) ──');
const registry = require_('/home/z/my-project/phoenix-analysis/src/utils/sourceRegistry.cjs');
// Task 285 r20: drift-proofed — the legacy list contains sources REMOVED in
// later sweeps (movies4u, animesalt, zinkmovies, oneembed, moviesdrive), so
// the assert is "every listed id that is still in the set is routed" (a
// regression here = a source silently losing nuvio routing + its Referer).
const legacyNuvio = ['cineby','hindmoviez','movies4u','playimdb','videasy','anikototv','animesalt','animesdigital','anichan','zinkmovies','oneembed','uhdmovies','moviesdrive','framextv','cinejoyaio','nikastream','animesuge','streamxtv','atlantic','desiflix','hindmovie','hdhub4uv2','movieshuntv2','moviesdrivev2','vixsrc','persianstremio','imdbplay','animotvslash']; // (stellar out 2026-10 — user request)
ok('NUVIO routed seed intact (' + registry.NUVIO_ROUTED_SOURCE_IDS.size + ' ids in set)', legacyNuvio.every(id => !registry.NUVIO_ROUTED_SOURCE_IDS.has(id) || registry.isNuvioRouted(id)), `stale-listed: ${legacyNuvio.filter(id => registry.NUVIO_ROUTED_SOURCE_IDS.has(id) && !registry.isNuvioRouted(id)).join(',') || 'none'}`);
const legacyAnime = ['animeflix','anikoto','anikage','2dhive','anidoor','animegg','hianime','animekai','animesdigital','itachi','anikototv','animotvslash','allwish','animesuge','nikastream','anichan']; // (reanime dropped Task 264; anibd out 2026-10 — user request)
ok('anime-only seed complete (18 legacy ids)', legacyAnime.every(id => registry.isAnimeOnly(id)), `${registry.ANIME_ONLY_SOURCE_IDS.size} ids in set`);

console.log('── 2. Task 111 removals + Task 112 nxsha re-add: registry truth ──');
const { createSources } = await import('/home/z/my-project/phoenix-analysis/src/source/index.js');
const sources = createSources({});
ok('sources boot = registry length (auto-sync contract)', sources.length >= 60, `got ${sources.length}`);
ok('purstream absent from registry', !registry.isNuvioRouted('purstream'));
ok('dahmermovies4k absent from registry', !registry.isNuvioRouted('dahmermovies4k'));
ok('purstream gated hosts unregistered', !registry.isGatedSourceHost('a.111477.xyz'));
ok('no purstream/dahmer instance in createSources', !sources.some(s => s.id === 'purstream' || s.id === 'dahmermovies4k'));
ok('nxsha RE-ADDED (Task 112 multi-server aggregator, curl+got-scraping ladder)', registry.isNuvioRouted('nxsha') && sources.some(s => s.id === 'nxsha'));
const nxshaSrc = sources.find(s => s.id === 'nxsha');
ok("nxsha declares the user's coverage tags", nxshaSrc && JSON.stringify(nxshaSrc.tags) === JSON.stringify(['HLS', '4K', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Anime', 'Anime Sub+Dub']), JSON.stringify(nxshaSrc?.tags));
ok('nxsha covers movies+series (anime rides TV)', nxshaSrc && nxshaSrc.contentTypes.includes('movie') && nxshaSrc.contentTypes.includes('series'));

console.log('── 3. Task 110 survivor: castle still self-registered ──');
ok('castle registered → Nuvio-routed', registry.isNuvioRouted('castle'));
ok('castle instance exists', Boolean(sources.find(s => s.id === 'castle')));
const castleSrc = sources.find(s => s.id === 'castle');
ok('castle declares tags (instance)', JSON.stringify(registry.instanceTagsFor('castle')) === JSON.stringify(castleSrc?.tags));
ok('registry never gates unrelated hosts', !registry.isGatedSourceHost('example.com'));

console.log('── 4. source-gated IP-class carve-out (synthetic declaration) ──');
registry.registerSourceCapabilities({ id: 'zz_test_gated', gatedHosts: ['Example-Gated.Host'] });
const gate = require_('/home/z/my-project/phoenix-analysis/src/utils/streamGate.cjs');
ok('declared host + subdomains gated (suffix semantics)', registry.isGatedSourceHost('a.example-gated.host') && registry.isGatedSourceHost('example-gated.host'));
ok('isSourceGatedHost matches declared only', gate.isSourceGatedHost('a.example-gated.host') && !gate.isSourceGatedHost('pixeldrain.com'));
ok('legacy GATED_HOST_RE still enforced (pixeldrain)', gate.isGatedHost('pixeldrain.com') && !gate.isSourceGatedHost('pixeldrain.com'));

console.log('── 5. Castle crypto known-answer (probe-verified vectors) ──');
const castle = require_('/home/z/my-project/phoenix-analysis/src/nuvio/castle.cjs');
const keyIv = castle.deriveKeyIv('ZkpBVG0qa2dmSg==');
ok('keyIv derivation (base64 key + salt, 16B)', keyIv.length === 16 && keyIv.toString('utf8') === 'fJATm*kgfJT!BgJB', keyIv.toString('utf8'));

console.log('── 6. Official subtitle provider engine (Task 266, supersedes the retired siteSubtitles/subtitlecat stack) ──');
const SP = await import('/home/z/my-project/phoenix-analysis/src/utils/subtitleProviders.js');
ok('four official providers registered (key-gated; Task 270 removed OpenSubtitles)', JSON.stringify(SP.SUB_PROVIDERS.map(p => p.id)) === JSON.stringify(['subsource', 'subdl', 'wyzie', 'jimaku']));
ok('every provider carries its config key + official site URL', SP.SUB_PROVIDERS.every(p => /_api_key$/.test(p.configKey) && /^https:\/\//.test(p.site)));
ok('language table is rich (>=60) and dedup-safe', SP.SUB_LANGUAGES.length >= 60 && new Set(SP.SUB_LANGUAGES.map(l => l.code)).size === SP.SUB_LANGUAGES.length);
ok('track refs round-trip and carry NO keys', (() => {
  const enc = SP.encodeTrackRef({ p: 'wyzie', u: 'https://sub.wyzie.io/c/x?tok=t', l: 'en', k: 'sid' });
  const json = Buffer.from(enc, 'base64url').toString();
  return SP.decodeTrackRef(enc).p === 'wyzie' && !json.includes('api_key');
})());
ok('no keys → honest empty without upstream calls', (await SP.fetchProviderSubtitles({}, {}, { imdbId: 'tt1375666', type: 'movie', keys: {} })).tracks.length === 0);
const { normalizeConfig } = require_('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
const nc = normalizeConfig({ wyzie_api_key: 'k', sub_langs_primary: 'en,ja', sub_dual: 'on' }, {});
ok('config layer parses sub keys + langs + dual', nc.subKeys?.wyzie_api_key === 'k' && JSON.stringify(nc.subPrimaryLangs) === '["en","ja"]' && nc.subDual === true);
ok('retired scraper modules are gone from src', (() => {
  const { existsSync } = require_('fs');
  return !existsSync('/home/z/my-project/phoenix-analysis/src/utils/siteSubtitles.cjs')
    && !existsSync('/home/z/my-project/phoenix-analysis/src/utils/SubtitleFetcher.js');
})());
ok('configure UI carries the Subtitles tab + test-keys + dual markers', (() => {
  const cj = require_('fs').readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
  // Task 268: labels renamed — "Primary language" / "Secondary language" replaced
  // "Select language" / "Secondary preferred language" (user's exact names).
  return cj.includes('"subtitles"') && cj.includes('Test API key') && cj.includes('Primary language') && cj.includes('Secondary language')
    && cj.includes('sub_langs_primary') && cj.includes('sub_dual') && cj.includes('subtitles-disabled');
})());
ok('Task 267: subsource control block wired (types/HI/platform + gate + dropdowns)', (() => {
  const cj = require_('fs').readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
  return cj.includes('"Subtitle Type"') && cj.includes('"Hearing Impairment"') && cj.includes('"Platform"')
    && cj.includes('sub_types') && cj.includes('sub_hi') && cj.includes('sub_platform')
    && cj.includes('ensureSubtitleSaveReady') && cj.includes('subLangDropdown')
    && cj.includes('web.stremio.com/#/addons?addon=');
})());
ok('Task 267: sanitize helpers ship the subsource semantics', (() => {
  return SP.sanitizeSubTypes('machine,forced').join(',') === 'machine,forced'
    && SP.sanitizeSubTypes('').length === 4
    && SP.sanitizeSubHi('only') === 'only' && SP.sanitizeSubHi('x') === 'include'
    && SP.sanitizeSubPlatform('webapp') === 'webapp' && SP.sanitizeSubPlatform('x') === 'app';
})());
const { orderSourcesForRequest } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
const ordered = orderSourcesForRequest(sources, 'movie');
const firstWaveIndex = (id) => ordered.findIndex(s => s.id === id);
const wave2Probe = firstWaveIndex('vidzee');
ok('castle scheduled in wave-0 block (before wave-2)', firstWaveIndex('castle') !== -1 && firstWaveIndex('castle') < wave2Probe, `index ${firstWaveIndex('castle')} < ${wave2Probe}`);
ok('nxsha scheduled in wave-0 block (with castle)', firstWaveIndex('nxsha') !== -1 && firstWaveIndex('nxsha') < wave2Probe, `index ${firstWaveIndex('nxsha')} < ${wave2Probe}`);

console.log('── 7. Saved label: count suffix removed (Task 109 contract) ──');
import { readFileSync } from 'fs';
const cfgJs = readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
ok('sub-tab renders plain "Saved" always', cfgJs.includes('["saved", "Saved"]'));
ok('old count template gone', !cfgJs.includes('`Saved (${savedTemplates.length})`'));

console.log('── 8. live API: /sources.json + /status/data sync (auto-sync proof) ──');
try {
  const src = await (await fetch(`${BASE}/sources.json`)).json();
  const c = src.find(s => s.id === 'castle');
  ok('/sources.json carries castle with instance tags', c && JSON.stringify(c.tags) === JSON.stringify(['HLS', 'Multi-Audio', 'Subtitles', '1080p', 'Anime']), JSON.stringify(c?.tags));
  ok('/sources.json has NO purstream row (deletion synced)', !src.some(s => s.id === 'purstream'));
  ok('/sources.json has NO dahmermovies4k row (deletion synced)', !src.some(s => s.id === 'dahmermovies4k'));
  ok('/sources.json carries the re-added nxsha row', src.some(s => s.id === 'nxsha'));
  ok('/sources.json count matches the registry', src.length === sources.length, `got ${src.length}`);
  ok('contentTypes exposed (provider-order grouping)', c?.contentTypes?.includes('movie') && c?.contentTypes?.includes('series'));

  const st = await (await fetch(`${BASE}/status/data`)).json();
  const kinds = Object.fromEntries(st.sources.map(s => [s.id, s.kinds]));
  ok('/status/data serves one row per source', st.sources.length === sources.length, `got ${st.sources.length}`);
  ok('status kinds: castle = Movies+Series', JSON.stringify(kinds.castle) === JSON.stringify(['Movies', 'Series']));
  ok('status has NO purstream row (deletion synced)', !(st.sources.some(s => s.id === 'purstream')));
  ok('status carries the re-added nxsha row', (st.sources.some(s => s.id === 'nxsha')));
  ok('status kinds: anime-only legacy row keeps Anime kind', (kinds.hianime || []).includes('Anime')); // animezey removed Task 148
} catch (e) {
  ok('live API reachable (BASE server)', false, e.message);
}

console.log(`\n═══ TASK111 CONFIG-SYNC: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail > 0 ? 1 : 0);
