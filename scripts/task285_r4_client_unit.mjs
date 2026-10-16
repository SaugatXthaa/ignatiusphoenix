// Task 285 r4 client helper unit — extracts subStateFromConfigMap and
// subStatesEqual VERBATIM from public/configure.js so the test always runs
// against shipped code.
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const grab = (name) => {
  const m = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`));
  if (!m) throw new Error(`${name} not found in configure.js`);
  return m[0];
};

const ctx = [
  'const SUB_CONFIG_KEYS=["subsource_api_key","subdl_api_key","wyzie_api_key","jimaku_api_key"];',
  grab('subStateFromConfigMap'),
  grab('subStatesEqual'),
].join('\n');
const { subStateFromConfigMap, subStatesEqual } = new Function(`${ctx}; return { subStateFromConfigMap, subStatesEqual };`)();

let failures = 0;
const check = (cond, label) => {
  if (cond) console.log(`PASS: ${label}`);
  else { failures++; console.error(`FAIL: ${label}`); }
};

const s = subStateFromConfigMap({ subsource_api_key: 'x', sub_langs_primary: 'EN', sub_langs_secondary: 'KO', sub_dual: 'on' });
check(s.keys === 1 && s.primary[0] === 'en' && s.secondary[0] === 'ko' && s.dual === true, 'map: keys/langs/dual parsed (langs normalized lowercase)');
check(subStatesEqual(s, { keys: 1, primary: ['en'], secondary: ['ko'], dual: true }), 'equal: identical states match');
check(!subStatesEqual(s, { keys: 0, primary: [], secondary: [], dual: true }), 'differs on key count');
check(!subStatesEqual(s, { keys: 1, primary: ['en'], secondary: ['ko'], dual: false }), 'differs on dual');
check(!subStatesEqual(s, { keys: 1, primary: ['en'], secondary: ['ja'], dual: true }), 'differs on secondary list');
check(!subStatesEqual(null, s) && !subStatesEqual(s, null), 'null-safe');
const empty = subStateFromConfigMap({});
check(empty.keys === 0 && empty.primary.length === 0 && empty.secondary.length === 0 && empty.dual === false, 'map: empty config → all-zero state');

process.exit(failures ? 1 : 0);
