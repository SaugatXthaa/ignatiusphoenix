#!/usr/bin/env node
// Task 510 phase 1c — chip's formatter token registry vs OUR aioformatter
// registry. Answers the owner's question: "check if any of the formatter
// token is missing to our formatter tokens". Read-only measurement.
import fs from 'fs';
import { FIELD_REGISTRY } from '/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/fields.js';
import { stringModifierNames, numberModifierNames, arrayModifierNames, booleanModifierNames, allModifierNames, prefixOperators } from '/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/modifiers.js';
import { comparatorFunctions } from '/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/comparators.js';

// chip's formatter-engine.js sets window.ChipFormatter — shim and eval
const chipSrc = fs.readFileSync('/tmp/chip/formatter-engine.js', 'utf8');
const window = {};
new Function('window', chipSrc)(window);
const chip = window.ChipFormatter;

console.log('== FIELDS (chip vs ours, per section) ==');
let missingTotal = 0;
for (const section of Object.keys(chip.FIELDS)) {
  const chipSet = new Set(chip.FIELDS[section]);
  const ourSet = new Set(FIELD_REGISTRY[section] || []);
  const missingInOurs = [...chipSet].filter((p) => !ourSet.has(p));
  const onlyOurs = [...ourSet].filter((p) => !chipSet.has(p));
  missingTotal += missingInOurs.length;
  console.log(`${section}: chip=${chipSet.size} ours=${ourSet.size} | missing in ours: ${missingInOurs.join(', ') || 'NONE'} | only ours: ${onlyOurs.length ? onlyOurs.join(', ') : '-'}`);
}
console.log('TOTAL chip fields missing in our registry:', missingTotal);

console.log('\n== MODIFIERS (chip interpreter vs our engine) ==');
// chip's tables — extract from its source text (it exposes only FIELDS/render/parse/fieldsUsed/exists)
const chipStr = [...chipSrc.matchAll(/var STR = \{([\s\S]*?)\};/g)][0][1];
const chipArr = [...chipSrc.matchAll(/var ARR = \{([\s\S]*?)\};/g)][0][1];
const chipNum = [...chipSrc.matchAll(/var NUM = \{([\s\S]*?)\};/g)][0][1];
const chipBool = [...chipSrc.matchAll(/var BOOL = \{([\s\S]*?)\};/g)][0][1];
const names = (src) => [...src.matchAll(/^\s*([a-zA-Z10]+):/gm)].map((m) => m[1].toLowerCase());
const chipMods = {
  string: names(chipStr), array: names(chipArr), number: names(chipNum), boolean: names(chipBool),
};
const ourMods = {
  string: stringModifierNames.map((s) => s.toLowerCase()),
  array: arrayModifierNames.map((s) => s.toLowerCase()),
  number: numberModifierNames.map((s) => s.toLowerCase()),
  boolean: booleanModifierNames.map((s) => s.toLowerCase()),
};
for (const kind of ['string', 'array', 'number', 'boolean']) {
  const c = new Set(chipMods[kind]);
  const o = new Set(ourMods[kind]);
  const missing = [...c].filter((x) => !o.has(x));
  console.log(`${kind}: chip=[${[...c].join(',')}] | missing in ours: ${missing.join(', ') || 'NONE'}`);
}
// chip's named argument modifiers + flags + tools
const chipNamed = ['exists', 'istrue', 'isfalse', 'default', 'in', 'replace', 'remove', 'keep', 'join', 'truncate', 'slice', 'trim', 'translate', 'time'];
const ourAll = allModifierNames.map((s) => s.toLowerCase());
const ourPrefix = prefixOperators.map((s) => s.toLowerCase());
const chipPrefix = ['>=', '<=', '$', '^', '~', '=', '>', '<'];
// our parameterised switch (compileParameterised) + exact conditionals:
const ourParamSrc = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/modifiers.js', 'utf8');
const ourParam = [...ourParamSrc.matchAll(/case '([a-z]+)':/g)].map((m) => m[1]);
console.log('named (chip): covered by our parameterised switch:', chipNamed.filter((m) => ourParam.includes(m)).join(', ') || '(none)');
console.log('named (chip): MISSING in our engine:', chipNamed.filter((m) => !ourParam.includes(m) && !ourAll.includes(m)).join(', ') || 'NONE');
console.log('prefix (chip): missing in ours:', chipPrefix.filter((p) => !ourPrefix.includes(p.toLowerCase())).join(', ') || 'NONE');
const chipComps = ['and', 'or', 'xor', 'neq', 'equal', 'left', 'right'];
const ourCompKeys = Object.keys(comparatorFunctions || {}).map((s) => s.toLowerCase());
console.log('comparators (chip): missing in ours:', chipComps.filter((c) => !ourCompKeys.includes(c)).join(', ') || 'NONE');
console.log('tools: chip={tools.newLine, tools.removeLine} | ours handles:', /newLine/.test(fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/parser.js', 'utf8')) && /removeLine/.test(fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/aioformatter/engine/parser.js', 'utf8')) ? 'both' : 'CHECK');
console.log('\n(our engine is the VERBATIM AIOStreams port — it must also carry where/pluck/each/date which chip itself skips)');
console.log('our extra modifiers not in chip:', ourAll.filter((m) => !chipNamed.includes(m) && !chipMods.string.includes(m) && !chipMods.array.includes(m) && !chipMods.number.includes(m) && !chipMods.boolean.includes(m)).join(', ') || 'NONE');
