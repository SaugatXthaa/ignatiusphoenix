#!/usr/bin/env node
// Task 382 — the SAVED-FORMATS CORRUPTION LOOP, pinned at the exact code
// sites. The user's report: import → edit → save → save config → refresh +
// re-login ⇒ templates auto-mangled + saved format unselected; re-selecting
// loaded the truncated copy; the loop repeated forever. Root cause:
// sanitizeLibraries() capped name templates at 400 / descriptions at 8000 —
// every REAL AIOStreams preset (TamTaro name = 829 chars, description 5582)
// was truncated on EVERY restore, the login exact-match (t.name === fmtName)
// then failed → deselection, and re-selecting loaded the truncated copy.
// This suite vm-loads the REAL configure.js functions and pins:
//   ① 829/5582-char library entries survive sanitizeLibraries intact
//   ② the login restore exact-match finds the entry (selection sticks)
//   ③ the legacy Default pair ({stream.provider}/{stream.fullTitle})
//     migrates to the empty Default everywhere (detect/normalise/compare)
//   ④ canonicalSettingsForCompare: live Default vs saved legacy pair never
//     phantom-diffs (the Modified pill would otherwise nag forever)
// Run: node scripts/task382_sanitize_unit.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js', 'utf8');

// extract the formatter-pair block (presets + constants + helpers) and sanitizeLibraries
const pStart2 = src.indexOf('const FORMATTER_PRESETS = {');
const pairStart = src.indexOf('const DEFAULT_FORMATTER_TEMPLATES = {');
const pairEnd = src.indexOf('function detectFormatterPreset');
const detectEnd = src.indexOf('// Reference formatter descriptions');
const fnStart = src.indexOf('function sanitizeLibraries(config) {');
// find the end of sanitizeLibraries (balanced braces from fnStart)
let depth = 0, i = fnStart, fnEnd = -1;
for (; i < src.length; i++) {
  if (src[i] === '{') depth++;
  else if (src[i] === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
}
const canStart = src.indexOf('function canonicalSettingsForCompare(cfg) {');
let d2 = 0, j = canStart, canEnd = -1;
for (; j < src.length; j++) {
  if (src[j] === '{') d2++;
  else if (src[j] === '}') { d2--; if (d2 === 0) { canEnd = j + 1; break; } }
}

// LIB caps + stripLibraries are needed by sanitizeLibraries
const capStart = src.indexOf('const LIB_KEYS = ');
const capBlock = src.slice(capStart, src.indexOf('\n', src.indexOf('const LIB_TEMPLATE_CAP = ')) + 1);
const stripStart = src.indexOf('function stripLibraries(config) {');
let d3 = 0, k = stripStart, stripEnd = -1;
for (; k < src.length; k++) {
  if (src[k] === '{') d3++;
  else if (src[k] === '}') { d3--; if (d3 === 0) { stripEnd = k + 1; break; } }
}

const code = `(function(){ ${capBlock}\n${src.slice(pStart2, detectEnd)}\n${src.slice(stripStart, stripEnd)}\n${src.slice(fnStart, fnEnd)}\n${src.slice(canStart, canEnd)}\nreturn { sanitizeLibraries, detectFormatterPreset, normaliseFormatterPair, isLegacyDefaultPair, canonicalSettingsForCompare, DEFAULT_FORMATTER_TEMPLATES, LEGACY_DEFAULT_FORMATTER_PAIR, stripLibraries }; })()`;
const SUB_CONFIG_KEYS = ["sub_languages", "sub_size", "sub_hearing_impaired", "sub_forced"]; const SUB_LANG_TABLE = []; const SOURCE_TAGS = {}; const sandbox = { Date, console, providers: () => [], qualities: [], SUB_CONFIG_KEYS, SUB_LANG_TABLE, SOURCE_TAGS }; // stubs — the compare tests only exercise formatter/source_ keys
vm.createContext(sandbox);
const { sanitizeLibraries, detectFormatterPreset, normaliseFormatterPair, isLegacyDefaultPair, canonicalSettingsForCompare, DEFAULT_FORMATTER_TEMPLATES, LEGACY_DEFAULT_FORMATTER_PAIR } = vm.runInContext(code, sandbox);

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

// the REAL TamTaro preset (829/5582) — pulled from the synced reference bytes
// in this same file's FORMATTER_PRESETS (no hand-typed stand-ins).
const pStart = src.indexOf('const FORMATTER_PRESETS = {');
const pEnd = src.indexOf('\n};', pStart);
const presets = new Function(`${src.slice(pStart, pEnd + 3)}; return FORMATTER_PRESETS;`)();
const tt = presets.tamtaro;

ok('probe sanity: TamTaro name > the OLD 400 cap', tt.name.length === 829, `len=${tt.name.length}`);
ok('probe sanity: TamTaro description > the OLD 8000 cap is false but > 400', tt.description.length === 5582, `len=${tt.description.length}`);

// ① library entries survive intact
{
  const config = {
    formatter_name: tt.name,
    formatter_description: tt.description,
    formatter_templates: [
      { id: 't1', label: 'TamTaro', name: tt.name, description: tt.description, savedAt: '2026-01-01T00:00:00.000Z' },
      { id: 't2', label: 'Prism', name: presets.prism.name, description: presets.prism.description },
    ],
  };
  const libs = sanitizeLibraries(config);
  ok('① TamTaro name survives sanitizeLibraries byte-intact', libs.templates[0].name === tt.name, `got ${libs.templates[0].name.length} chars`);
  ok('① TamTaro description survives byte-intact', libs.templates[0].description === tt.description, `got ${libs.templates[0].description.length} chars`);
  ok('① Prism name survives byte-intact', libs.templates[1].name === presets.prism.name);
  ok('① savedAt preserved', libs.templates[0].savedAt === '2026-01-01T00:00:00.000Z');
}

// ② the login restore exact-match finds the entry (selection sticks)
{
  const fmtName = tt.name, fmtDesc = tt.description;
  const libs = sanitizeLibraries({ formatter_templates: [{ id: 't1', label: 'T', name: tt.name, description: tt.description }] });
  const hit = libs.templates.find((t) => t.name === fmtName && t.description === fmtDesc);
  ok('② exact-match finds the saved format after sanitize (selected state sticks)', !!hit && hit.id === 't1');
}

// ③ legacy pair migration
ok('③ isLegacyDefaultPair matches the old pass-through pair', isLegacyDefaultPair('{stream.provider}', '{stream.fullTitle}'));
ok('③ isLegacyDefaultPair rejects user templates', !isLegacyDefaultPair('{stream.title}', '{stream.fullTitle}'));
ok('③ normaliseFormatterPair folds legacy → empty Default', JSON.stringify(normaliseFormatterPair('{stream.provider}', '{stream.fullTitle}')) === JSON.stringify({ name: '', description: '' }));
ok('③ normaliseFormatterPair folds both-empty → empty Default', normaliseFormatterPair('', '').name === '' && normaliseFormatterPair('  ', '').description === '');
ok('③ normaliseFormatterPair keeps user templates verbatim', normaliseFormatterPair(tt.name, tt.description).name === tt.name);
ok('③ detectFormatterPreset: legacy pair → default chip', detectFormatterPreset('{stream.provider}', '{stream.fullTitle}') === 'default');
ok('③ detectFormatterPreset: empty → default chip', detectFormatterPreset('', '') === 'default');
ok('③ detectFormatterPreset: TamTaro recognized', detectFormatterPreset(tt.name, tt.description) === 'tamtaro');
ok('③ Default constant is the empty pair', DEFAULT_FORMATTER_TEMPLATES.name === '' && DEFAULT_FORMATTER_TEMPLATES.description === '');

// ④ compare stability: a live Default (no formatter keys) vs a saved legacy
// pair must NOT phantom-diff (the Modified pill would nag forever otherwise)
{
  const live = canonicalSettingsForCompare({ source_4khdhub: 'on' });
  const saved = canonicalSettingsForCompare({ source_4khdhub: 'on', formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' });
  ok('④ live Default vs saved legacy pair: no phantom diff', JSON.stringify(live) === JSON.stringify(saved));
  const live2 = canonicalSettingsForCompare({ source_4khdhub: 'on', formatter_name: '', formatter_description: '' });
  ok('④ explicit empty pair vs absent keys: no phantom diff', JSON.stringify(live) === JSON.stringify(live2));
  const live3 = canonicalSettingsForCompare({ formatter_name: tt.name, formatter_description: tt.description });
  const saved3 = canonicalSettingsForCompare({ formatter_name: tt.name, formatter_description: tt.description });
  ok('④ real template roundtrip stable', JSON.stringify(live3) === JSON.stringify(saved3));
  const custom = canonicalSettingsForCompare({ formatter_name: '{stream.title}', formatter_description: '' });
  ok('④ custom template still diffs against Default', JSON.stringify(live) !== JSON.stringify(custom));
}

// ⑤ the old caps are gone (regression tripwire: re-introducing 400/8000 fails)
{
  const long = 'X'.repeat(9000);
  const libs = sanitizeLibraries({ formatter_templates: [{ id: 't', label: '', name: long, description: long }] });
  ok('⑤ 9000-char template survives (caps ≥ 15000, old 400/8000 dead)', libs.templates[0].name === long && libs.templates[0].description === long);
}

console.log(`\n═══ SANITIZE UNIT: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
