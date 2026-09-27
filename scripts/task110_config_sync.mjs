// Task 111 — config-sync + source add/delete assertion suite (supersedes the
// Task 110 list; same gate name kept so the regression roster stays stable).
// Covers: sourceRegistry auto-sync (boot registration, seed integrity),
// Task 111 removals (purstream + dahmermovies4k deleted everywhere, zero
// ghost references), the nxsha addition (registry presence, instance flags,
// wave-0, tags), SubtitleCat provider wiring, streamGate source-gated hosts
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
const legacyNuvio = ['cineby','hindmoviez','movies4u','playimdb','videasy','anikototv','animesalt','animesdigital','anichan','zinkmovies','oneembed','zxcstream','animezey','uhdmovies','moviesdrive','framextv','cinejoyaio','nikastream','animesuge','streamxtv','atlantic','cinebyrocks','stellar','raflix','raflixnuvio','raflixvidstorm','desiflix','hindmovie','hdhub4uv2','movieshuntv2','moviesdrivev2','vixsrc','persianstremio','videasyto','imdbplay','animotvslash'];
ok('NUVIO routed seed complete (36 legacy ids)', legacyNuvio.every(id => registry.isNuvioRouted(id)), `${registry.NUVIO_ROUTED_SOURCE_IDS.size} ids in set`);
const legacyAnime = ['animeflix','anikoto','anikage','anibd','2dhive','anidoor','animegg','hianime','animekai','animesdigital','itachi','anikototv','animezey','animotvslash','allwish','animesuge','reanime','nikastream','anichan'];
ok('anime-only seed complete (19 legacy ids)', legacyAnime.every(id => registry.isAnimeOnly(id)), `${registry.ANIME_ONLY_SOURCE_IDS.size} ids in set`);

console.log('── 2. Task 111 removals: purstream + dahmermovies4k gone everywhere ──');
const { createSources } = await import('/home/z/my-project/phoenix-analysis/src/source/index.js');
const sources = createSources({});
ok('69 sources boot (70 - 2 removals + 1 nxsha)', sources.length === 69, `got ${sources.length}`);
ok('purstream absent from registry', !registry.isNuvioRouted('purstream'));
ok('dahmermovies4k absent from registry', !registry.isNuvioRouted('dahmermovies4k'));
ok('purstream gated hosts unregistered', !registry.isGatedSourceHost('a.111477.xyz'));
ok('no purstream/dahmer instance in createSources', !sources.some(s => s.id === 'purstream' || s.id === 'dahmermovies4k'));

console.log('── 3. Task 111 addition: nxsha self-registers everywhere ──');
ok('nxsha registered → Nuvio-routed', registry.isNuvioRouted('nxsha'));
const nxshaSrc = sources.find(s => s.id === 'nxsha');
ok('nxsha instance exists', Boolean(nxshaSrc));
ok('nxsha declares tags (instance)', JSON.stringify(registry.instanceTagsFor('nxsha')) === JSON.stringify(nxshaSrc?.tags), JSON.stringify(registry.instanceTagsFor('nxsha')));
ok('castle still registered (Task 110 survivor)', registry.isNuvioRouted('castle'));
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

console.log('── 6. NxSHA codec known-answers (RE\x27d protocol) ──');
const nxsha = require_('/home/z/my-project/phoenix-analysis/src/nuvio/nxsha.cjs');
const rt = nxsha.decodeData(nxsha.encodeData({ provider: 'rive-citadel', tmdbId: '693134' }));
ok('AES encode→decode roundtrip preserves payload', rt?.provider === 'rive-citadel' && rt?.tmdbId === '693134');
ok('_req_ts/_req_salt stripped on decode', !('_req_ts' in (rt || {})) && !('_req_salt' in (rt || {})));
ok('URL-safe base64 (no +/= chars)', !/[+/=]/.test(nxsha.encodeData({ x: 1 })));
ok('label parse "720p | Hindi"', JSON.stringify(nxsha.parseLabel('720p | Hindi')) === JSON.stringify({ height: 720, lang: 'Hindi' }));

console.log('── 7. SubtitleCat wiring (Task 111 unified subs) ──');
const siteSubs = require_('/home/z/my-project/phoenix-analysis/src/utils/siteSubtitles.cjs');
ok('fetchSubtitleCatSubs exported', typeof siteSubs.fetchSubtitleCatSubs === 'function');
// fail-open + wrong-content: an unmatched title must return [] (no rows ship)
const wrong = await siteSubs.fetchSubtitleCatSubs({ title: 'Zq9x7 No Such Title Ever Qq3', year: 1888, tv: false, season: 0, episode: 0 });
ok('subtitlecat fail-open on unmatched title', Array.isArray(wrong) && wrong.length === 0);
const { orderSourcesForRequest } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
const ordered = orderSourcesForRequest(sources, 'movie');
const firstWaveIndex = (id) => ordered.findIndex(s => s.id === id);
const wave2Probe = firstWaveIndex('vidzee');
ok('castle scheduled in wave-0 block (before wave-2)', firstWaveIndex('castle') !== -1 && firstWaveIndex('castle') < wave2Probe, `index ${firstWaveIndex('castle')} < ${wave2Probe}`);
ok('nxsha scheduled in wave-0 block (before wave-2)', firstWaveIndex('nxsha') !== -1 && firstWaveIndex('nxsha') < wave2Probe);

console.log('── 8. Saved label: count suffix removed (Task 109 contract) ──');
import { readFileSync } from 'fs';
const cfgJs = readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
ok('sub-tab renders plain "Saved" always', cfgJs.includes('["saved", "Saved"]'));
ok('old count template gone', !cfgJs.includes('`Saved (${savedTemplates.length})`'));

console.log('── 9. live API: /sources.json + /status/data sync (auto-sync proof) ──');
try {
  const src = await (await fetch(`${BASE}/sources.json`)).json();
  const c = src.find(s => s.id === 'castle');
  const n = src.find(s => s.id === 'nxsha');
  ok('/sources.json carries castle with instance tags', c && JSON.stringify(c.tags) === JSON.stringify(['HLS', 'Multi-Audio', 'Subtitles', '1080p']), JSON.stringify(c?.tags));
  ok('/sources.json carries nxsha with Anime Sub+Dub tag', n && n.tags.includes('Anime Sub+Dub') && n.tags.includes('Multi-Audio'), JSON.stringify(n?.tags));
  ok('/sources.json has NO purstream row (deletion synced)', !src.some(s => s.id === 'purstream'));
  ok('/sources.json has NO dahmermovies4k row (deletion synced)', !src.some(s => s.id === 'dahmermovies4k'));
  ok('/sources.json count = 69', src.length === 69, `got ${src.length}`);
  ok('contentTypes exposed (provider-order grouping)', c?.contentTypes?.includes('movie') && c?.contentTypes?.includes('series'));

  const st = await (await fetch(`${BASE}/status/data`)).json();
  const kinds = Object.fromEntries(st.sources.map(s => [s.id, s.kinds]));
  ok('/status/data serves 69 rows', st.sources.length === 69, `got ${st.sources.length}`);
  ok('status kinds: castle = Movies+Series', JSON.stringify(kinds.castle) === JSON.stringify(['Movies', 'Series']));
  ok('status kinds: nxsha = Movies+Series (anime rides series)', JSON.stringify(kinds.nxsha) === JSON.stringify(['Movies', 'Series']));
  ok('status has NO purstream row (deletion synced)', !(st.sources.some(s => s.id === 'purstream')));
  ok('status kinds: anime-only legacy row keeps Anime kind', (kinds.animezey || []).includes('Anime'));
} catch (e) {
  ok('live API reachable (BASE server)', false, e.message);
}

console.log(`\n═══ TASK111 CONFIG-SYNC: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail > 0 ? 1 : 0);
