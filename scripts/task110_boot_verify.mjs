// Task 111 (supersedes Task 110 boot verify): boot + auto-sync verification
// for the REMOVALS (purstream + dahmermovies4k + nxsha — keep-or-remove rule).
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
console.log('boot sources:', sources.length, '(Task 150 — anipm added; roster-relative assert below)');

const ids = new Set(sources.map(s => s.id));
let bad = 0;
for (const id of ['castle']) {
  const present = ids.has(id);
  console.log(`${id}: ${present ? 'REGISTERED ✓' : 'MISSING ✗'}`);
  if (!present) bad++;
}
for (const id of ['purstream', 'dahmermovies4k']) {
  const gone = !ids.has(id);
  console.log(`${id}: ${gone ? 'REMOVED ✓' : 'STILL PRESENT ✗'}`);
  if (!gone) bad++;
}
// nxsha REMOVED 2026-10-26 (Task 360, user request) — was re-added Task 112
// after its Task 111 removal; now deleted permanently with the CF-wall class.
{
  const gone = !ids.has('nxsha');
  console.log(`nxsha: ${gone ? 'REMOVED ✓' : 'STILL PRESENT ✗'}`);
  if (!gone) bad++;
}
// movieshuntv2 REVIVED 2026-10-31 (Task 410) on new4.movieshunt.website per
// user request — upstream verified live BEFORE the code landed (lookup.php
// same JSON contract, abhilinks → hubcloud.ist → 206-verified R2 4K finals,
// anime season packs). Was removed Task 408 when new3 died (new3 still 302s
// every path to a Google search — re-measured the same day). Presence pins:
// roster entry, wave-0 4K-group placement, nuvio routing, 4K tags row.
{
  const back = ids.has('movieshuntv2');
  console.log(`movieshuntv2: ${back ? 'REVIVED ✓' : 'MISSING ✗'}`);
  if (!back) bad++;
  if (!registry.isNuvioRouted('movieshuntv2')) { console.log('movieshuntv2 nuvio-routing MISSING ✗'); bad++; }
}

// 1. Registry sync assertions
const castle = sources.find(s => s.id === 'castle');
console.log('\n── auto-sync flags ──');
console.log('castle usesNuvioExtractor:', castle.usesNuvioExtractor, '→ routed:', registry.isNuvioRouted('castle'));
console.log('instance tags castle:', registry.instanceTagsFor('castle'));
if (registry.isNuvioRouted('purstream') || registry.isNuvioRouted('dahmermovies4k')) bad++;
if (registry.isNuvioRouted('nxsha')) { console.log('nxsha nuvio-routing STILL PRESENT ✗'); bad++; }

// 2. Seed integrity: NUVIO routed set size + spot checks
console.log('\n── seed integrity ──');
console.log('NUVIO routed set size:', registry.NUVIO_ROUTED_SOURCE_IDS.size);
for (const id of ['hindmoviez', 'atlantic', 'streamxtv', 'imdbplay', 'animotvslash', 'vixsrc']) { // (persianstremio removed Task 598 — owner order) // raflix family removed Task 148; videasyto removed (user request); stellar removed 2026-10 (user request); cineby REMOVED Task 570 (hindmoviez took its seed slot)
  if (!registry.isNuvioRouted(id)) { console.log(`SEED MISSING nuvio: ${id} ✗`); bad++; }
}
console.log('anime-only set size:', registry.ANIME_ONLY_SOURCE_IDS.size);
for (const id of ['hianime', 'nikastream', 'anichan', 'allwish']) { // animezey removed Task 148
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
console.log('/sources.json count:', src.length, '(informational — registry grows per onboarding wave; assertion lives in the per-id checks below)');
const c = src.find(s => s.id === 'castle');
const p = src.find(s => s.id === 'purstream');
const d = src.find(s => s.id === 'dahmermovies4k');
const n = src.find(s => s.id === 'nxsha');
const ani = src.find(s => s.id === 'anisnatch');
console.log('castle:', JSON.stringify(c));
console.log('purstream (expect undefined):', JSON.stringify(p));
console.log('dahmer (expect undefined):', JSON.stringify(d));
console.log('nxsha (removed Task 360 — expect undefined):', JSON.stringify(n));
console.log('anisnatch (Task 120 — expect a row):', JSON.stringify(ani));
// Task 150: assert boot-registry ↔ server consistency instead of a stale
// hardcoded roster size (hardcoded counts drifted at Task 148 and again at
// Tasks 166/173).
if (src.length !== sources.length || p || d || n || !ani) bad++;

const atv = src.find(s => s.id === 'asiantv');
console.log('asiantv (Task 150-asiantv — expect a row):', JSON.stringify(atv));
if (!atv) bad++;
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
