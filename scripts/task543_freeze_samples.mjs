#!/usr/bin/env node
// Task 543 — freeze the chip regex tester's built-in sample streams BEFORE the
// vendored formatter engine is removed. The tester's fmtStreams() rendered
// ChipData.SAMPLES through ChipFormatter with the 'Detailed' preset (the
// chip:fmt localStorage key has NO setter anywhere in this addon — the upstream
// formatter page was never vendored — so the render is a deterministic constant
// for every user). This script runs the REAL engine+data one last time and
// prints the exact same output as a static JS table for regex.js.
import { readFileSync, writeFileSync } from 'node:fs';

const root = '/home/z/my-project/phoenix-analysis/chip/';
const engine = readFileSync(root + 'formatter-engine.js', 'utf8');
const data = readFileSync(root + 'formatter-data.js', 'utf8');

const window = {};
new Function('window', engine)(window);
new Function('window', data)(window);
const F = window.ChipFormatter, D = window.ChipData;
if (!F || !D) { console.error('engine/data failed to load'); process.exit(1); }

const d = D.PRESETS.filter((p) => p.id === 'detailed')[0];
const t = { n: d.name, d: d.desc };
const rows = D.SAMPLES.map((s) => ({
  label: s.label,
  addon: (s.data.addon && s.data.addon.name) || '',
  name: F.render(t.n, s.data, []),
  desc: F.render(t.d, s.data, []),
  playableDefault: !(s.data.service && s.data.service.cached === false),
}));

const lit = (v) => JSON.stringify(v);
let out = `/* Task 543 — the tester's built-in sample streams as a STATIC table. Produced by\n`;
out += `   the removed chip formatter engine (formatter-engine.js + formatter-data.js,\n`;
out += `   'Detailed' preset over its own samples) the moment before deletion — the\n`;
out += `   rendered text was a frozen constant for every user (chip:fmt had no setter in\n`;
out += `   this addon), so the tester's Sample streams source renders byte-identically\n`;
out += `   with zero engine dependency. */\n`;
out += `  var SAMPLE_STREAMS = [\n`;
for (const r of rows) {
  out += `    { label: ${lit(r.label)}, addon: ${lit(r.addon)}, name: ${lit(r.name)}, desc: ${lit(r.desc)}, playableDefault: ${r.playableDefault} },\n`;
}
out += `  ];\n`;
writeFileSync('/tmp/task543_sample_table.js', out);
console.log(out);
console.error(`rows=${rows.length} -> /tmp/task543_sample_table.js`);
