#!/usr/bin/env node
// Task 101 (updated by Task 103): unit-check the client scenario model
// (module-level code extracted from configure.js) and its roundtrip through
// /api/formatter-preview. Task 103: the model is the reference-shaped
// PreviewInput (4 scenarios, usenet excluded) + used-field collection.
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:7100';
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label} ${extra}`); }
};

const src = fs.readFileSync('public/configure.js', 'utf8');
const start = src.indexOf('const PREVIEW_METADATA_DEFAULTS');
const end = src.indexOf('const initialSelectedQualities');
if (start < 0 || end < 0) { console.error('scenario block not found'); process.exit(1); }
const mod = new Function(`${src.slice(start, end)}\nreturn { PREVIEW_SCENARIOS, PREVIEW_METADATA_DEFAULTS, PREVIEW_PARSED_DEFAULTS, DEFAULT_PREVIEW_INPUT, applyScenarioInput, buildScenarioSample, collectUsedFields, tabHasUsedField, PREVIEW_TAB_FIELDS };`)();

const { PREVIEW_SCENARIOS, applyScenarioInput, buildScenarioSample, collectUsedFields, tabHasUsedField } = mod;

console.log('== scenario model (reference parity) ==');
ok(PREVIEW_SCENARIOS.length === 4, '4 scenarios (usenet excluded)', `got ${PREVIEW_SCENARIOS.length}`);
ok(JSON.stringify(PREVIEW_SCENARIOS.map(s => s.id)) === JSON.stringify(['movie', 'series', 'anime', 'season-pack']), 'scenario ids same-to-same');
ok(JSON.stringify(PREVIEW_SCENARIOS.map(s => s.label)) === JSON.stringify(['Movie', 'Series episode', 'Anime episode', 'Season pack']), 'scenario labels same-to-same', JSON.stringify(PREVIEW_SCENARIOS.map(s => s.label)));
ok(!PREVIEW_SCENARIOS.some(s => /usenet/i.test(s.id + s.label)), 'no usenet scenario');
const movie = applyScenarioInput('movie');
ok(movie.addonName === 'Torrentio' && movie.indexer === 'RARBG' && movie.seeders === 125, 'movie defaults same-to-same (addon/indexer/seeders)');
ok(movie.filename === 'Movie.Title.2023.2160p.BluRay.HEVC.DV.TrueHD.Atmos.7.1.iTA.ENG-GROUP.mkv', 'movie filename same-to-same');
ok(movie.metadata.titles === 'Sample Movie, Sample Movie Alt Title' && movie.metadata.daysSinceRelease === 30, 'movie metadata same-to-same');
for (const s of PREVIEW_SCENARIOS) {
  const input = applyScenarioInput(s.id);
  const wire = buildScenarioSample(input, s.label);
  ok(wire && Array.isArray(wire.meta.countryCodes) && typeof wire.meta.height === 'number', `scenario "${s.id}" builds a valid wire sample`);
  ok(wire.metadata && typeof wire.metadata === 'object' && 'hasSeaDex' in wire.metadata, `scenario "${s.id}" carries the metadata surface`);
}
const anime = applyScenarioInput('anime');
ok(anime.seadex === true && anime.metadata.isAnime === true && anime.metadata.absoluteEpisode === 13, 'anime scenario same-to-same (seadex/anime/absolute)');
const sp = applyScenarioInput('season-pack');
ok(sp.metadata.season === 2 && sp.metadata.episode === '' && sp.type === 'p2p', 'season-pack same-to-same (s2, no ep, p2p)');

console.log('== used-field collection ==');
{
  const used = collectUsedFields('{stream.resolution} {metadata.season}{addon.name}', '{stream.size::sbytes} {service.cached}');
  ok(used.has('stream.resolution') && used.has('metadata.season') && used.has('addon.name') && used.has('stream.size') && used.has('service.cached'), 'collects all token fields', [...used].join(','));
  ok(used.size === 5, 'no duplicates', String(used.size));
  ok(tabHasUsedField('stream', used) && tabHasUsedField('metadata', used), 'tabs with used fields visible');
  ok(!tabHasUsedField('source', used) && !tabHasUsedField('parsed', used) && !tabHasUsedField('scoring', used), 'unused tabs hidden under the filter');
}

console.log('== season-pack roundtrip through the real engine ==');
{
  const sample = buildScenarioSample(sp, 'Season pack');
  const r = await fetch(`${BASE}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '{stream.resolution}{metadata.season::exists[" s{metadata.season}"||""]}{metadata.episode::exists["e{metadata.episode}"||" no-ep"]}',
      description: '{stream.size::sbytes} · {stream.year}',
      samples: [sample],
    }),
  });
  const j = await r.json();
  const s = j.samples?.[0];
  ok(j.ok === true, 'endpoint ok');
  ok(s?.name === '2160p s2 no-ep', 'season filled, episode null → " no-ep" branch', JSON.stringify(s?.name));
  ok(s?.description?.includes('84 GB') === true, '84 GB (base-10 bytes, reference value) → "84 GB" smart', JSON.stringify(s?.description));
  ok(s?.description?.includes('2019') === true, 'parsed year flows through as string', JSON.stringify(s?.description));
}

console.log(`\nRESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
