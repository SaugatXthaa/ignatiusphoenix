// Task 180 v2: source-registration completeness audit (set-based registry aware)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const R = '/home/z/my-project/phoenix-analysis';
let issues = 0;
const bad = (m) => { console.log('ISSUE:', m); issues++; };

// (a) instantiated source ids from src/source/index.js + each class file
const srcIdx = readFileSync(join(R, 'src/source/index.js'), 'utf8');
const instFiles = [...srcIdx.matchAll(/import\s*\{\s*([A-Z][A-Za-z0-9]+)\s*\}\s*from\s*'\.\/([^']+)'/g)];
const instIds = [];
for (const m of instFiles) {
  const file = join(R, 'src/source', m[2]);
  const cls = readFileSync(file, 'utf8');
  const idm = cls.match(/this\.id\s*=\s*'([^']+)'/);
  instIds.push({ cls: m[1], file: m[2], id: idm?.[1] });
}
const dupes = instIds.filter((s, i) => instIds.findIndex(x => x.id === s.id) !== i);
if (dupes.length) bad(`duplicate instantiated ids: ${[...new Set(dupes.map(d => d.id))].join(',')}`);
console.log(`instantiated sources: ${instIds.length} (unique ids: ${new Set(instIds.map(s => s.id)).size})`);

// (b) SOURCE_ADDED_AT rows (id: 'ISO')
const reg = readFileSync(join(R, 'src/utils/sourceRegistry.cjs'), 'utf8');
const addedAtBlock = reg.match(/const SOURCE_ADDED_AT = \{([\s\S]*?)\n\};/);
const addedAtIds = addedAtBlock ? [...addedAtBlock[1].matchAll(/^\s*([a-z0-9_]+)\s*:\s*'/gm)].map(m => m[1]) : [];
console.log(`SOURCE_ADDED_AT rows: ${addedAtIds.length} → ${addedAtIds.join(', ')}`);
// Contract (Task 168): only sources onboarded AFTER the snapshot feature need
// ADDED_AT rows (pre-existing sources live inside every existing snapshot).
// Post-168 onboardings: dexter, multishows, movix — every FUTURE onboarding
// must add a row here; this audit flags instantiations absent from the map
// only when they are newer than the oldest row's date cannot be determined,
// so we assert the known set and warn on anything else not yet documented.
const KNOWN_PRE_SNAPSHOT_SOURCES = new Set([
  'cinewave', 'animeflix', 'acermovies', 'framextv', 'cinejoyaio', 'nikastream',
  'cinebyrocks', 'atlantic', 'stellar', 'hdhub4uv2', 'movieshuntv2',
  'moviesdrivev2', '4khdhub', 'cinefreak', 'moviebox', 'necro', 'primeshows',
  'verhdlink', 'vidsrcsbs', 'watchseries', 'vidfast', 'vidlink2', 'vegamovies',
  'vegamovies2', 'streamxtv', 'anikoto', 'anikage', 'animo', 'anibd', '2dhive',
  'anidoor', 'pantyflix', 'animegg', 'peckle', 'hianime', 'animekai',
  'anichan', 'animesuge', 'animotvslash', 'bollyflix', 'fourkhdhubone',
  'cineby', 'hindmoviez', 'playimdb', 'movieblast', 'zxcstream', 'uhdmovies',
  'videasy', 'anikototv', 'animesdigital', 'itachi', 'imdbplay', 'hindmovie',
  'rivestream', 'reanime', 'desiflix', 'persianstremio', 'videasyto',
  'movielinkbd', 'cinehdplus', 'vidzee', 'vixsrc', 'allwish', 'castle',
  'nxsha', 'anisnatch', 'devideosrc',
]);
for (const { id } of instIds) {
  if (!id) continue;
  if (addedAtIds.includes(id)) continue;
  if (KNOWN_PRE_SNAPSHOT_SOURCES.has(id)) continue;
  bad(`SOURCE_ADDED_AT missing for '${id}' — new source must register its onboarding timestamp`);
}
for (const id of addedAtIds) {
  if (!instIds.some(s => s.id === id)) bad(`SOURCE_ADDED_AT has stale row '${id}' — no instantiated source with that id`);
}

// (c) extractor classes on disk vs imports in extractor/index.js
const exIdx = readFileSync(join(R, 'src/extractor/index.js'), 'utf8');
const exDisk = readdirSync(join(R, 'src/extractor')).filter(f => /^[A-Z].*\.js$/.test(f)).map(f => f.replace(/\.js$/, ''));
// Dormant-by-design classes (Task 177 audit): reference/duplicated superseded
// classes with zero importers, kept deliberately. Also same-dir internal
// imports (HubExtractor imports HubCloud) are live even though the index
// never imports them directly.
const DORMANT_EXTRACTORS = new Set(['ExtractorRegistry', 'HubCloud', 'VidSrc', 'ZXCStream']);
for (const f of exDisk) {
  if (DORMANT_EXTRACTORS.has(f)) continue;
  if (!exIdx.includes(`from './${f}.js'`)) {
    // same-dir internal import?
    const internalUse = readdirSync(join(R, 'src/extractor'))
      .filter(o => o !== `${f}.js` && o.endsWith('.js'))
      .some(o => readFileSync(join(R, 'src/extractor', o), 'utf8').includes(`from './${f}.js'`));
    if (!internalUse) bad(`extractor ${f}.js on disk but neither indexed, internally imported, nor dormant-classified`);
  }
}
// every imported extractor class also instantiated
for (const m of exIdx.matchAll(/import\s*\{\s*([A-Z][A-Za-z0-9]+)\s*\}\s*from/g)) {
  const cls = m[1];
  if (cls === 'Extractor' || cls === 'ExtractorRegistry') continue;
  if (!exIdx.includes(`new ${cls}(`)) bad(`extractor class ${cls} imported but never instantiated`);
}
console.log(`extractor classes on disk: ${exDisk.length}`);

// (d) configure UI is registry-driven — no per-source list to check (Task 149 verified).
//     Sanity: /sources.json served from instances; SOURCE_TAGS seeds exist for
//     tagged sources. Verify every instantiated source either declares this.tags
//     or is in the addonConfig SOURCE_TAGS block (either path is fine).
const cfg = readFileSync(join(R, 'src/utils/addonConfig.cjs'), 'utf8');
const tagBlock = cfg.match(/SOURCE_TAGS[\s\S]{0,40000}?(\{[\s\S]*?\n\s*\})/);
let untagged = 0;
for (const { cls, file, id } of instIds) {
  const clsSrc = readFileSync(join(R, 'src/source', file), 'utf8');
  const declares = /this\.tags\s*=/.test(clsSrc);
  const inCfg = tagBlock ? tagBlock[1].includes(`'${id}'`) || tagBlock[1].includes(`"${id}"`) : false;
  if (!declares && !inCfg) { console.log(`note: '${id}' (${cls}) declares no tags — shows untagged in configure UI`); untagged++; }
}

console.log(issues ? `\nAUDIT: ${issues} issue(s), ${untagged} untagged notes` : `\nAUDIT: clean (${untagged} untagged notes)`);
process.exit(issues ? 1 : 0);
