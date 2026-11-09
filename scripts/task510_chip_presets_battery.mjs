#!/usr/bin/env node
// Task 510 phase 1c-verify — run CHIP's six formatter presets (verbatim from
// formatter-data.js) through OUR REAL AIOStreams engine (the same engine the
// resolver, the preview endpoint and the browser bundle run). Proves every
// token chip's templates use renders in our engine — the owner's "check how
// does it works in preview and in productions and templates and custom
// formats" for the token set.
import { CustomFormatter } from '../src/utils/aioformatter/index.js';
import { validateTemplate } from '../src/utils/aioformatter/index.js';
import { FIELD_REGISTRY } from '../src/utils/aioformatter/engine/fields.js';
import fs from 'fs';

// chip's samples + presets, verbatim (formatter-data.js sets window.ChipData)
const chipSrc = fs.readFileSync('/tmp/chip/formatter-data.js', 'utf8');
const window = {};
new Function('window', chipSrc)(window);
const chip = window.ChipData;

console.log('chip presets:', chip.PRESETS.length, '| chip samples:', chip.SAMPLES.length);

// collect every field+modifier chip's presets reference (for the proof table)
const fieldRe = /\b(config|stream|metadata|user|track|service|addon|debug)\.([A-Za-z_]\w*)/g;
const used = new Set();
for (const p of chip.PRESETS) for (const t of [p.name, p.desc]) for (const m of t.matchAll(fieldRe)) used.add(`${m[1]}.${m[2]}`);
const unknownFields = [...used].filter((f) => {
  const [s, p] = f.split('.');
  return !(FIELD_REGISTRY[s] || []).includes(p);
});
console.log('fields referenced by chip presets:', used.size, '| unknown in our registry:', unknownFields.join(', ') || 'NONE');

// validate each preset through OUR parser first (the compile gate)
let vFail = 0;
for (const p of chip.PRESETS) {
  for (const [lane, tpl] of [['name', p.name], ['desc', p.desc]]) {
    const errs = validateTemplate(tpl);
    if (errs && errs.length) { vFail++; console.log(`  VALIDATE FAIL ${p.id}/${lane}: ${JSON.stringify(errs).slice(0, 300)}`); }
  }
}
console.log('validateTemplate: ' + (vFail === 0 ? 'all 12 templates clean' : vFail + ' failures'));

// render each preset against each chip sample through OUR engine
// (NOTE: the constructor compiles; updateTemplate does NOT — a fresh
// CustomFormatter per preset is the honest compile lane)
// Parse-value contract: the adapter (convertStreamToParseValue) MATERIALIZES
// every registered field (null when absent) — chip's hand-invented sample
// JSON omits keys, so a faithful battery materializes the registered fields
// first and overlays chip's values. This is exactly what production data
// looks like after the adapter.
let bad = 0;
const materialize = (section) => {
  const out = {};
  for (const p of FIELD_REGISTRY[section] || []) out[p] = null;
  return out;
};
for (const preset of chip.PRESETS) {
  const f = new CustomFormatter(preset.name, preset.desc, { userData: {} });
  const nf = f.precompiledNameFunction, df = f.precompiledDescriptionFunction;
  for (const sample of chip.SAMPLES) {
    const parseValue = {
      config: { ...materialize('config'), ...sample.data.config },
      stream: { ...materialize('stream'), ...sample.data.stream },
      service: { ...materialize('service'), ...sample.data.service },
      addon: { ...materialize('addon'), ...sample.data.addon },
      metadata: { ...materialize('metadata'), ...sample.data.metadata },
      user: { ...materialize('user'), ...sample.data.user },
      debug: {},
    };
    let name = '', desc = '';
    try { name = nf(parseValue); } catch (e) { bad++; console.log(`  RENDER THROW ${preset.id}/${sample.label}/name: ${e.message}`); continue; }
    try { desc = df(parseValue); } catch (e) { bad++; console.log(`  RENDER THROW ${preset.id}/${sample.label}/desc: ${e.message}`); continue; }
    const invalid = /\{invalid_expression\}|\{error\}/.test(name + desc);
    if (invalid) { bad++; console.log(`  INVALID MARKER ${preset.id}/${sample.label}`); }
    if (sample.label === 'Movie 4K') {
      console.log(`  -- ${preset.id} [Movie 4K] name=${JSON.stringify(name.slice(0, 110))}`);
      console.log(`     desc=${JSON.stringify(desc.slice(0, 160))}`);
    }
  }
}
console.log(bad === 0 ? 'RENDER: all ' + chip.PRESETS.length * chip.SAMPLES.length + ' preset×sample pairs clean through OUR engine' : bad + ' failures');
