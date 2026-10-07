#!/usr/bin/env node
// Task 142 probe 2 — render the user's uploaded formatter (2).json through
// the REAL preview pipeline (formatter.formatStream with the built-in
// FORMATTER_SAMPLES from index.js) and assert zero fail-open fallbacks.
import { readFileSync } from 'fs';
import { execSync } from 'child_process';

// pull FORMATTER_SAMPLES straight out of src/index.js without booting the server
const src = readFileSync('/home/z/my-project/phoenix-analysis/src/index.js', 'utf8');
const m = src.match(/const FORMATTER_SAMPLES = (\[[\s\S]*?\n\]);/);
if (!m) { console.error('FORMATTER_SAMPLES not found'); process.exit(1); }
const samples = eval(m[1]);

const { formatStream } = await import('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs');
const cfg = JSON.parse(readFileSync('/home/z/my-project/upload/formatter (2).json', 'utf8'));

const MARK = /\{(?:stream|addon|source|service|metadata|user|config|debug|tools)\.|invalid_expression|unknown_variableType|unknown_propertyName|unknown_(?:string|number|array|boolean|object)_modifier|cannot_coerce_boolean|unrenderable_list|unable_to_compare/;

let fail = 0;
for (const sample of samples) {
  const native = { name: sample.stream.name, title: sample.stream.title };
  const out = formatStream({
    nameTemplate: cfg.name, descriptionTemplate: cfg.description,
    meta: sample.meta, stream: sample.stream, addonName: 'PhoeniX',
    url: sample.url, requestType: sample.requestType, requestId: sample.requestId,
    service: sample.service, metadata: { type: sample.requestType, title: sample.meta.title, year: Number(sample.meta.year) || 0 },
  });
  const nameFell = out.name === native.name;
  const descFell = out.description === native.title;
  console.log(`\n── ${sample.label} ──`);
  console.log('NAME (fallback?) ' + (nameFell ? 'YES ← FAIL' : 'no') + ':\n' + out.name);
  console.log('DESC (fallback?) ' + (descFell ? 'YES ← FAIL' : 'no') + ':\n' + out.description);
  if (MARK.test(out.name) || MARK.test(out.description)) { console.log('MARKERS PRESENT ← FAIL'); fail++; }
  if (nameFell || descFell) fail++;
}
console.log(`\n${fail === 0 ? 'ALL SAMPLES RENDER THE USER TEMPLATES' : fail + ' SAMPLE(S) FELL BACK'}`);
process.exit(fail ? 1 : 0);
