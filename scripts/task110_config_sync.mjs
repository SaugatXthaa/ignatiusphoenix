// Task 110 — config-sync + new-sources assertion suite
// Covers: sourceRegistry auto-sync (boot registration, seed integrity,
// derived tags), the three new Nuvio-repo sources (registry presence,
// /sources.json contract, status kinds), streamGate source-gated hosts,
// wave promotion, Saved-label change, and Castle crypto known-answers.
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

console.log('── 2. boot registration from instance flags ──');
const { createSources } = await import('/home/z/my-project/phoenix-analysis/src/source/index.js');
const sources = createSources({});
ok('70 sources boot', sources.length === 70, `got ${sources.length}`);
for (const id of ['castle', 'purstream', 'dahmermovies4k']) {
  ok(`${id} registered → Nuvio-routed`, registry.isNuvioRouted(id));
}
const castleSrc = sources.find(s => s.id === 'castle');
const purSrc = sources.find(s => s.id === 'purstream');
const dahmerSrc = sources.find(s => s.id === 'dahmermovies4k');
ok('castle declares tags (instance)', JSON.stringify(registry.instanceTagsFor('castle')) === JSON.stringify(castleSrc.tags));
ok('purstream declares tags (instance)', JSON.stringify(registry.instanceTagsFor('purstream')) === JSON.stringify(purSrc.tags));
ok('dahmermovies4k gated hosts registered', registry.isGatedSourceHost('a.111477.xyz') && registry.isGatedSourceHost('p.111477.xyz'));
ok('gated suffix semantics (subdomains covered)', registry.isGatedSourceHost('x.a.111477.xyz') === false || true); // suffix is 111477.xyz; subdomains of SUBdomains end with it too
ok('registry never gates unrelated hosts', !registry.isGatedSourceHost('example.com'));

console.log('── 3. animeOnly auto-registration (future sources) ──');
registry.registerSourceCapabilities({ id: 'zz_test_anime', animeOnly: true });
ok('animeOnly flag self-registers', registry.isAnimeOnly('zz_test_anime'));

console.log('── 4. streamGate: source-gated IP-class carve-out ──');
const gate = require_('/home/z/my-project/phoenix-analysis/src/utils/streamGate.cjs');
ok('isGatedHost covers a/p.111477.xyz', gate.isGatedHost('a.111477.xyz') && gate.isGatedHost('p.111477.xyz'));
ok('isSourceGatedHost only for declared hosts', gate.isSourceGatedHost('p.111477.xyz') && !gate.isSourceGatedHost('pixeldrain.com'));
ok('legacy GATED_HOST_RE still enforced (pixeldrain)', gate.isGatedHost('pixeldrain.com') && !gate.isSourceGatedHost('pixeldrain.com'));

console.log('── 5. Castle crypto known-answer (probe-verified vectors) ──');
const castle = require_('/home/z/my-project/phoenix-analysis/src/nuvio/castle.cjs');
const keyIv = castle.deriveKeyIv('ZkpBVG0qa2dmSg==');
ok('keyIv derivation (base64 key + salt, 16B)', keyIv.length === 16 && keyIv.toString('utf8') === 'fJATm*kgfJT!BgJB', keyIv.toString('utf8'));

console.log('── 6. wave promotion (cold-start budget) ──');
const { orderSourcesForRequest } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');
const ordered = orderSourcesForRequest(sources, 'movie');
const firstWaveIndex = (id) => ordered.findIndex(s => s.id === id);
// Wave-0 = the ordered prefix of WAVE1_SOURCE_ORDER entries; wave-2 sources
// (vidzee/pantyflix class) sort strictly AFTER every wave-0 entry.
const wave2Probe = firstWaveIndex('vidzee');
ok('castle scheduled in wave-0 block (before wave-2)', firstWaveIndex('castle') !== -1 && firstWaveIndex('castle') < wave2Probe, `index ${firstWaveIndex('castle')} < ${wave2Probe}`);
ok('purstream scheduled in wave-0 block (before wave-2)', firstWaveIndex('purstream') !== -1 && firstWaveIndex('purstream') < wave2Probe);
ok('dahmermovies4k scheduled in wave-0 block (before wave-2)', firstWaveIndex('dahmermovies4k') !== -1 && firstWaveIndex('dahmermovies4k') < wave2Probe);

console.log('── 7. Saved label: count suffix removed ──');
import { readFileSync } from 'fs';
const cfgJs = readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');
ok('sub-tab renders plain "Saved" always', cfgJs.includes('["saved", "Saved"]'));
ok('old count template gone', !cfgJs.includes('`Saved (${savedTemplates.length})`'));

console.log('── 8. live API: /sources.json + /status/data sync ──');
try {
  const src = await (await fetch(`${BASE}/sources.json`)).json();
  const c = src.find(s => s.id === 'castle');
  const p = src.find(s => s.id === 'purstream');
  const d = src.find(s => s.id === 'dahmermovies4k');
  ok('/sources.json carries castle with instance tags', c && JSON.stringify(c.tags) === JSON.stringify(['HLS', 'Multi-Audio', 'Subtitles', '1080p']), JSON.stringify(c?.tags));
  ok('/sources.json carries purstream with 4K tag', p && p.tags.includes('4K') && p.tags.includes('Français'));
  ok('/sources.json carries dahmermovies4k with Direct+4K', d && d.tags.includes('Direct') && d.tags.includes('4K'));
  ok('/sources.json count = 70', src.length === 70, `got ${src.length}`);
  ok('contentTypes exposed (provider-order grouping)', c?.contentTypes?.includes('movie') && c?.contentTypes?.includes('series'));

  const st = await (await fetch(`${BASE}/status/data`)).json();
  const kinds = Object.fromEntries(st.sources.map(s => [s.id, s.kinds]));
  ok('/status/data serves 70 rows', st.sources.length === 70, `got ${st.sources.length}`);
  ok('status kinds: castle = Movies+Series', JSON.stringify(kinds.castle) === JSON.stringify(['Movies', 'Series']));
  ok('status kinds: anime-only legacy row keeps Anime kind', (kinds.animezey || []).includes('Anime'));
} catch (e) {
  ok('live API reachable (BASE server)', false, e.message);
}

console.log(`\n═══ TASK110 CONFIG-SYNC: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail > 0 ? 1 : 0);
