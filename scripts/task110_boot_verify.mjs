// Task 111 (supersedes Task 110 boot verify): boot + auto-sync verification
// for the REMOVALS (purstream + dahmermovies4k) and the ADDITION (nxsha).
process.env.PORT = '7155';
process.env.STREAM_CLIENT_BUDGET_MS = '40000';
process.env.DISABLED_SOURCES = process.env.DISABLED_SOURCES || '';

import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const registry = require_('/home/z/my-project/phoenix-analysis/src/utils/sourceRegistry.cjs');
const { createSources } = await import('/home/z/my-project/phoenix-analysis/src/source/index.js');

// Minimal fetcher stand-in (sources don't fetch at boot)
const fetcher = {};
const sources = createSources(fetcher);
console.log('boot sources:', sources.length, '(expect 69)');

const ids = new Set(sources.map(s => s.id));
let bad = 0;
for (const id of ['castle', 'nxsha']) {
  const present = ids.has(id);
  console.log(`${id}: ${present ? 'REGISTERED ✓' : 'MISSING ✗'}`);
  if (!present) bad++;
}
for (const id of ['purstream', 'dahmermovies4k']) {
  const gone = !ids.has(id);
  console.log(`${id}: ${gone ? 'REMOVED ✓' : 'STILL PRESENT ✗'}`);
  if (!gone) bad++;
}

// 1. Registry sync assertions
const castle = sources.find(s => s.id === 'castle');
const nxsha = sources.find(s => s.id === 'nxsha');
console.log('\n── auto-sync flags ──');
console.log('castle usesNuvioExtractor:', castle.usesNuvioExtractor, '→ routed:', registry.isNuvioRouted('castle'));
console.log('nxsha usesNuvioExtractor:', nxsha.usesNuvioExtractor, '→ routed:', registry.isNuvioRouted('nxsha'));
console.log('instance tags castle:', registry.instanceTagsFor('castle'));
console.log('instance tags nxsha:', registry.instanceTagsFor('nxsha'));
if (!registry.isNuvioRouted('nxsha') || registry.isNuvioRouted('purstream')) bad++;

// 2. Seed integrity: NUVIO routed set size + spot checks
console.log('\n── seed integrity ──');
console.log('NUVIO routed set size:', registry.NUVIO_ROUTED_SOURCE_IDS.size);
for (const id of ['cineby', 'atlantic', 'stellar', 'streamxtv', 'raflixnuvio', 'imdbplay', 'animotvslash', 'vixsrc', 'persianstremio', 'videasyto']) {
  if (!registry.isNuvioRouted(id)) { console.log(`SEED MISSING nuvio: ${id} ✗`); bad++; }
}
console.log('anime-only set size:', registry.ANIME_ONLY_SOURCE_IDS.size);
for (const id of ['animezey', 'hianime', 'nikastream', 'anichan', 'allwish']) {
  if (!registry.isAnimeOnly(id)) { console.log(`SEED MISSING anime-only: ${id} ✗`); bad++; }
}

// 3. Gated host check via streamGate (legacy RE + negative)
const gate = require_('/home/z/my-project/phoenix-analysis/src/utils/streamGate.cjs');
console.log('\n── gated hosts ──');
console.log('pixeldrain gated (regression):', gate.isGatedHost('pixeldrain.com'));
console.log('example.com gated (negative):', gate.isGatedHost('example.com'));
console.log('a.111477.xyz source-gated (dahmer gone → expect false):', gate.isSourceGatedHost('a.111477.xyz'));

// 4. Boot the real server and hit /sources.json + /manifest.json
console.log('\n── live server probes ──');
process.env.PORT = '7155';
await import('/home/z/my-project/phoenix-analysis/src/index.js');
await new Promise(r => setTimeout(r, 3500));

const src = await (await fetch('http://127.0.0.1:7155/sources.json')).json();
console.log('/sources.json count:', src.length, '(expect 69)');
const c = src.find(s => s.id === 'castle');
const n = src.find(s => s.id === 'nxsha');
const p = src.find(s => s.id === 'purstream');
const d = src.find(s => s.id === 'dahmermovies4k');
console.log('castle:', JSON.stringify(c));
console.log('nxsha:', JSON.stringify(n));
console.log('purstream (expect undefined):', JSON.stringify(p));
console.log('dahmer (expect undefined):', JSON.stringify(d));
if (src.length !== 69 || p || d || !n) bad++;
const man = await (await fetch('http://127.0.0.1:7155/manifest.json')).json();
console.log('manifest:', man.name, '| resources:', (man.resources || []).map(r => r.name).join(','));

// 5. Derived-tags fallback proof: a fake source class without curated tags
console.log('\n── derived tags fallback ──');
const { Source } = await import('/home/z/my-project/phoenix-analysis/src/source/Source.js');
class FakeSource extends Source {
  constructor() { super(); this.id = 'zz_fake_movie_only'; this.label = 'Fake'; this.contentTypes = ['movie']; }
}
const fake = new FakeSource();
registry.registerSourceCapabilities(fake);
console.log('derived tags (movie-only):', JSON.stringify(registry.deriveTagsFor(fake)));
console.log(bad === 0 ? 'ALL BOOT CHECKS DONE — OK' : `BOOT CHECKS DONE — ${bad} FAILURES`);
process.exit(bad === 0 ? 0 : 1);
