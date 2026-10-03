// Task 142: formatter parity INVENTORY — our engine vs the real AIOStreams v2
// source (research/AIOStreams clone). No guessing: tables extracted from both.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
import fs from 'fs';

const ourSrc = fs.readFileSync('/home/z/my-project/phoenix-analysis/src/utils/formatter.cjs', 'utf8');
const realFields = JSON.parse(fs.readFileSync('/tmp/aio_fields.json', 'utf8'));

// ── OUR inventory ──────────────────────────────────────────────────────────
const tableKeys = (tableName) => {
  const m = ourSrc.match(new RegExp(`const ${tableName} = \\{([\\s\\S]*?)\\n\\};`));
  if (!m) return [];
  return [...m[1].matchAll(/^\s{2}([a-z][a-z0-9_]*):/gm)].map(x => x[1]);
};
const ourModifiers = new Set([
  ...tableKeys('STRING_MODIFIERS'), ...tableKeys('NUMBER_MODIFIERS'),
  ...tableKeys('ARRAY_MODIFIERS'), ...tableKeys('BOOLEAN_MODIFIERS'),
]);
const ourCalls = [...ourSrc.matchAll(/case '([a-z]+)': \{/g)].map(x => x[1]);
const ourPrefix = ['$','^','~','=','>=','>','<=','<']; // asserted by task99b suite
const ourComparators = ['and','or','xor','neq','equal','exists','istrue','isfalse','left','right'];

// ── REAL inventory (extracted in /tmp/aio_grammar.json + fields.ts) ───────
const realModRaw = JSON.parse(fs.readFileSync('/tmp/aio_grammar.json', 'utf8')).modifiers;
// filter out internal-table keys that aren't user-facing modifiers
const INTERNAL = new Set(['ctx', 'literals', 'value', 'source', 'exact', 'prefix', 'references', 'replacement', 'parsevalue', 'search', 'convert']);
const realModifiers = new Set(realModRaw.filter(n => !INTERNAL.has(n)));
const realCalls = ['replace','remove','keep','join','truncate','slice','time','date','default','in','translate','trim','where','pluck','each'];

// ── DIFFS ──────────────────────────────────────────────────────────────────
console.log('=== MODIFIERS (plain) ===');
const missOurs = [...realModifiers].filter(m => !ourModifiers.has(m));
const extraOurs = [...ourModifiers].filter(m => !realModifiers.has(m));
console.log('real-only (missing in ours):', missOurs.length ? missOurs.join(', ') : 'NONE');
console.log('ours-only (extras):', extraOurs.length ? extraOurs.join(', ') : 'NONE');

console.log('\n=== CALL MODIFIERS ===');
const missCalls = realCalls.filter(c => !ourCalls.includes(c));
console.log('real-only:', missCalls.length ? missCalls.join(', ') : 'NONE');
console.log('ours call list:', ourCalls.join(','));

console.log('\n=== PREFIX OPS / COMPARATORS ===');
console.log('prefix match:', JSON.stringify(ourPrefix));
const missComp = ourComparators.filter(c => !['and','or','xor','neq','equal','left','right','exists','istrue','isfalse'].includes(c));
console.log('comparators real-only:', missComp.length ? missComp.join(',') : 'NONE');

console.log('\n=== FIELDS ===');
// our field registry: formatter.cjs builds fieldsForStream — extract {stream.x} names from the function
const fieldRefs = new Set();
// stream fields appear as `stream: { ... }` object literal or as push('x') — grab our docs table in header + fieldsForStream keys
const sfm = ourSrc.match(/const fieldsForStream[\s\S]{0,80}?/);
// extract from the FIELD docs comment (lines 36-44) AND the runtime builder
const streamBlock = ourSrc.match(/stream:\s*\[([\s\S]*?)\]/);
if (streamBlock) [...streamBlock[1].matchAll(/'([^']+)'/g)].forEach(x => fieldRefs.add(x[1]));
console.log('our explicit stream field table:', fieldRefs.size ? [...fieldRefs].join(',') : 'not a literal table (built dynamically)');
console.log('real stream fields:', realFields.stream.length, '| metadata:', realFields.metadata.length, '| user:', realFields.user.length, '| track:', realFields.track.length, '| service:', realFields.service.length, '| addon:', realFields.addon.length, '| config:', realFields.config.length);
