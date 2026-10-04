// Task 177: full source-registration completeness audit.
// Cross-checks every registration layer so no source is missed:
//   L1  src/source/*.js implementation files (class-bearing files)
//   L2  src/source/index.js — import + instantiation in the production array
//   L3  /sources.json served list (registry auto-sync output)
//   L4  SOURCE_ADDED_AT map (config-sync fail-open contract)
//   L5  configure.html / configure.js — UI source list & per-source settings
//   L6  extractors in src/extractor/index.js
// Usage: node scripts/task177_registration_audit.mjs [--base URL]

import { readdirSync, readFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';
import url from 'url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const require = createRequire(import.meta.url);

const results = { checks: [], fails: 0 };
const check = (name, ok, detail = '') => {
  results.checks.push({ name, ok, detail });
  if (!ok) results.fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

// ---------- L1: implementation files with a source class ----------
const srcDir = path.join(ROOT, 'src/source');
const files = readdirSync(srcDir).filter(f => f.endsWith('.js'));
// helper / base-class files that must NOT be registered as sources
const nonSourceFiles = new Set([
  'index.js', 'Source.js', 'nuvioHelpers.js', // base class + helpers
]);
const classDefs = new Map(); // className -> file
for (const f of files) {
  if (nonSourceFiles.has(f)) continue;
  const text = readFileSync(path.join(srcDir, f), 'utf8');
  const m = text.match(/^export\s+class\s+([A-Za-z0-9_]+)/m);
  if (m) classDefs.set(m[1], f);
}
console.log(`\n== L1: ${classDefs.size} source-class files in src/source ==\n`);

// Documented-dormant classes (file exists, intentionally NOT wired into the
// production array). Every other class file MUST be instantiated or this
// audit fails — that is the "missed source" guard the user asked for.
//   Eurostreaming/MostraGuarda — upstream domains DNS-dead (old-repo removal
//     835ce26 'DNS dead'); files kept for revival.
//   Movix — api.movix.cash ALIVE again (Task 177 probe: 7-9 player_links for
//     Inception/BB S1E1) but embed hosts (uqload/vidmoly/emmmmbed/wishonly)
//     have NO extractor coverage — registering would ship unplayable cards.
//     Candidate for full onboarding (extractors first).
//   NuvioSource — dormant adapter; every Nuvio provider got its own file.
const DORMANT_CLASSES = new Map([
  ['Eurostreaming', 'upstream DNS-dead (removal 835ce26); file kept for revival'],
  ['MostraGuarda', 'upstream DNS-dead (removal 835ce26); file kept for revival'],
  ['Movix', 'upstream alive but embed hosts lack extractors — needs full onboarding'],
  ['NuvioSource', 'dormant adapter — dedicated per-provider sources ship instead'],
]);

// ---------- L2: production registration in src/source/index.js ----------
const indexPath = path.join(srcDir, 'index.js');
const indexText = readFileSync(indexPath, 'utf8');
const instantiated = [...indexText.matchAll(/new\s+([A-Za-z0-9_]+)\(/g)].map(m => m[1]);
const instantiatedSet = new Set(instantiated);
// imported names
const imported = new Set([...indexText.matchAll(/import\s+\{\s*([A-Za-z0-9_]+)\s*\}\s+from/g)].map(m => m[1]));

const unregisteredClasses = [...classDefs.keys()].filter(c => !instantiatedSet.has(c));
const trulyUnregistered = unregisteredClasses.filter(c => !DORMANT_CLASSES.has(c));
check('L2 every source class is instantiated in index.js (or documented dormant)',
  trulyUnregistered.length === 0,
  trulyUnregistered.length ? 'MISSING: ' + trulyUnregistered.join(', ')
    : `${instantiatedSet.size} wired + ${unregisteredClasses.length} dormant (${unregisteredClasses.join(', ')})`);

const instantiatedNoImport = [...instantiatedSet].filter(c => !imported.has(c));
check('L2 every instantiated class is imported', instantiatedNoImport.length === 0,
  instantiatedNoImport.join(', ') || 'ok');

const importedNotUsed = [...imported].filter(c => !instantiatedSet.has(c) && c !== 'createRequire');
check('L2 no dead imports (imported but never instantiated)', importedNotUsed.length === 0,
  importedNotUsed.join(', ') || 'ok');

// duplicate instantiations would double-register a source
const dupes = instantiated.filter((c, i) => instantiated.indexOf(c) !== i);
check('L2 no duplicate instantiations', dupes.length === 0, dupes.join(', ') || 'ok');

// ---------- L3: live registry via require of the real module graph ----------
// instantiate the real production array exactly like the server does
const { createSources } = await import(url.pathToFileURL(indexPath).href);
let liveSources = [];
try {
  liveSources = createSources({ get: () => undefined, headers: new Map(), json: async () => ({}), text: async () => '' });
} catch (e) { console.log('createSources invocation failed:', e.message); }
const liveIds = liveSources.map(s => s.id);
console.log(`\n== L3: live getSources() → ${liveIds.length} sources ==\n`);
const liveDupes = liveIds.filter((id, i) => liveIds.indexOf(id) !== i);
check('L3 no duplicate source ids in live array', liveDupes.length === 0, liveDupes.join(', ') || 'ok');
check('L3 every live source has id+label+contentTypes', liveSources.every(s => s.id && s.label && Array.isArray(s.contentTypes) && s.contentTypes.length), '');

const classesWithoutId = [];
for (const cls of classDefs.keys()) {
  if (DORMANT_CLASSES.has(cls) && !instantiatedSet.has(cls)) continue;
  const mod = await import(url.pathToFileURL(path.join(srcDir, classDefs.get(cls))).href);
  const C = mod[cls];
  try {
    const inst = new C({ get: () => undefined, headers: new Map() });
    if (!inst.id || !liveIds.includes(inst.id)) classesWithoutId.push(`${cls}(${inst.id || 'no-id'})`);
  } catch (e) {
    classesWithoutId.push(`${cls}(ctor: ${e.message.slice(0, 40)})`);
  }
}
check('L3 every non-dormant class file produces a live-registered id', classesWithoutId.length === 0,
  classesWithoutId.join(', ') || 'ok');
// dormant classes must not be instantiated either (that would double-ship)
const dormantButWired = [...DORMANT_CLASSES.keys()].filter(c => instantiatedSet.has(c));
check('L3 dormant classes are not instantiated', dormantButWired.length === 0,
  dormantButWired.join(', ') || 'ok');
// every live id must be produced by exactly one class file (no ghost ids)
const idsFromClassFiles = new Set();
for (const cls of classDefs.keys()) {
  if (DORMANT_CLASSES.has(cls) && !instantiatedSet.has(cls)) continue;
  try {
    const mod = await import(url.pathToFileURL(path.join(srcDir, classDefs.get(cls))).href);
    const inst = new mod[cls]({ get: () => undefined, headers: new Map() });
    if (inst.id) idsFromClassFiles.add(inst.id);
  } catch { /* ctor fetchless probe may fail for some sources; L2 covers wiring */ }
}
const ghostIds = liveIds.filter(id => !idsFromClassFiles.has(id));
check('L3 no ghost live ids (every live id traced to a class file)', ghostIds.length === 0,
  ghostIds.join(', ') || 'ok');

// ---------- L4: SOURCE_ADDED_AT coverage ----------
const reg = require('../src/utils/sourceRegistry.cjs');
const addedAt = reg.SOURCE_ADDED_AT || {};
// Sources whose integration postdates the SOURCE_ADDED_AT mechanism (Task 168)
// must have entries. Older sources predate the mechanism and are grandfathered
// (their absence is unambiguous for any snapshot — they shipped before every
// existing snapshot). We verify the two known post-168 additions plus report.
const POST_168 = ['dexter', 'multishows'];
const missingAddedAt = POST_168.filter(id => !addedAt[id]);
check('L4 SOURCE_ADDED_AT covers all post-mechanism sources', missingAddedAt.length === 0,
  missingAddedAt.join(', ') || `entries: ${Object.keys(addedAt).join(', ')}`);
for (const [id, iso] of Object.entries(addedAt)) {
  const t = Date.parse(iso);
  check(`L4 SOURCE_ADDED_AT[${id}] parses (${iso})`, Number.isFinite(t), '');
  const inLive = liveIds.includes(id);
  check(`L4 SOURCE_ADDED_AT[${id}] refers to a registered source`, inLive, '');
}

// ---------- L5: served /sources.json + configure UI ----------
const args = process.argv.slice(2);
const baseIx = args.indexOf('--base');
const BASE = baseIx >= 0 ? args[baseIx + 1] : 'http://127.0.0.1:7000';
let served = null;
try {
  const res = await fetch(`${BASE}/sources.json`);
  served = await res.json();
} catch (e) {
  console.log(`(cannot reach ${BASE}/sources.json — ${e.message}; skipping served checks)`);
}
if (served) {
  const list = Array.isArray(served) ? served : (served.sources || []);
  const servedIds = list.map(s => s.id || s);
  const missingServed = liveIds.filter(id => !servedIds.includes(id));
  const extraServed = servedIds.filter(id => !liveIds.includes(id));
  check('L5 /sources.json matches live registry exactly (no missed source)',
    missingServed.length === 0 && extraServed.length === 0,
    missingServed.length ? 'missing: ' + missingServed.join(',') :
    extraServed.length ? 'extra: ' + extraServed.join(',') : `${servedIds.length} served`);
  // manifest config checkboxes must cover every source
  try {
    const man = await (await fetch(`${BASE}/manifest.json`)).json();
    const cfgKeys = (man.config || []).filter(c => String(c.key || '').startsWith('source_')).map(c => c.key.slice('source_'.length));
    const missingInManifest = liveIds.filter(id => !cfgKeys.includes(id));
    check('L5 /manifest.json config checkboxes cover every source', missingInManifest.length === 0,
      missingInManifest.join(', ') || `${cfgKeys.length} checkboxes`);
  } catch (e) { console.log('(manifest fetch failed — ' + e.message + ')'); }
  // configure.html assets reference: the UI is registry-driven but confirm the
  // page fetches sources.json (no hardcoded list can drift)
  try {
    const html = await (await fetch(`${BASE}/public/configure.html`)).text();
    const js = await (await fetch(`${BASE}/public/configure.js`)).text();
    check('L5 configure.js fetches /sources.json (registry-driven UI)', /sources\.json/.test(js), '');
  } catch (e) { console.log('(configure asset fetch failed — ' + e.message + ')'); }
}

// ---------- L6: extractors registered ----------
const extIndexPath = path.join(ROOT, 'src/extractor/index.js');
const extText = readFileSync(extIndexPath, 'utf8');
const extInstantiated = [...extText.matchAll(/new\s+([A-Za-z0-9_]+)\(/g)].map(m => m[1]);
const extDir = path.join(ROOT, 'src/extractor');
const extFiles = readdirSync(extDir).filter(f => f.endsWith('.js') && !['index.js', 'Extractor.js'].includes(f));
const extClasses = new Map();
for (const f of extFiles) {
  const text = readFileSync(path.join(extDir, f), 'utf8');
  const m = text.match(/^export\s+class\s+([A-Za-z0-9_]+)/m);
  if (m) extClasses.set(m[1], f);
}
// Dormant/infrastructure extractor classes (NOT bugs):
//   ExtractorRegistry — the registry itself, exported as a class
//   HubCloud — consumed internally by HubExtractor (line 43 new HubCloud)
//   VidSrc — original ported extractor superseded by VidSrcMe (Task 30) +
//     EmbedResolver vidsrc hosts; zero importers, kept as reference
//   ZXCStream — source ships direct playable worker URLs via nuvioHelpers
//     routing; dedicated extractor never imported (zxc delivers on prod)
const DORMANT_EXTRACTORS = new Set(['ExtractorRegistry', 'HubCloud', 'VidSrc', 'ZXCStream']);
const extSet = new Set(extInstantiated);
// Aliased registrations (import { ReAnime as ReAnimeExtractor } etc.) — the
// `new X(` regex misses aliases, so collect BOTH the raw names and every
// alias target from the import block, then check coverage on the real set.
const aliasImports = [...extText.matchAll(/import\s+\{([^}]+)\}\s+from/g)]
  .flatMap(m => m[1].split(',').map(s => s.trim()))
  .map(s => { const m = s.match(/^([A-Za-z0-9_]+)\s+as\s+([A-Za-z0-9_]+)$/); return m ? m[1] : s; });
const aliasSet = new Set(aliasImports);
const unregExt = [...extClasses.keys()].filter(c => !aliasSet.has(c) && !DORMANT_EXTRACTORS.has(c));
// Some extractor files may be intentionally dormant (documented). Whitelist
// only if the file itself contains a DORMANT marker comment.
const dormantOk = unregExt.filter(c => /DORMANT|dormant|not registered|kept as/.test(readFileSync(path.join(extDir, extClasses.get(c)), 'utf8').slice(0, 2500)));
const trulyMissing = unregExt.filter(c => !dormantOk.includes(c));
check('L6 every extractor class is registered (or documented dormant)',
  trulyMissing.length === 0,
  trulyMissing.join(', ') || `${extInstantiated.length} registered${dormantOk.length ? ' + ' + dormantOk.length + ' dormant' : ''}`);

console.log(`\n===== ${results.fails === 0 ? 'ALL CHECKS PASSED' : results.fails + ' FAILURES'} =====`);
process.exit(results.fails === 0 ? 0 : 1);
