// Task 169 unit/contract tests — saved-formatter "Save modified" feature.
//
// The formatter editor is a preact component rendered from public/configure.js
// (no exports), so — following the Task 140/149/150 precedent — the contracts
// are asserted as byte-shape checks against the SHIPPED sources, plus an ESM
// syntax gate. Every check maps to a user-facing behavior:
//
//  1. Editing an APPLIED SAVED format shows the "Modified — Save to keep"
//     affordance (a real button), scoped to saved formats ONLY — preset
//     chips / Default / free-typing never offer an in-place overwrite.
//  2. Save modified writes the modified pair back into THAT actual saved
//     format (id + label kept, templates + savedAt refreshed) instead of
//     minting a new entry.
//  3. Value-based dirty: reverting the pair to the saved templates hides the
//     affordance again (same rule as the activated config version card), and
//     re-marks the format as applied.
//  4. Provenance (which saved format owns the editor pair) persists across
//     reloads and is re-pointed/cleared by EVERY apply path.
//  5. Version activation re-bases the editor baseline (an apply path Task 149
//     missed) and clears provenance + the applied marker.

import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const js = readFileSync(`${ROOT}public/configure.js`, 'utf8');
const css = readFileSync(`${ROOT}public/configure.css`, 'utf8');

let pass = 0, fail = 0;
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

console.log('== 1. syntax gate ==');
try {
  execFileSync('node', ['--input-type=module', '--check'], { input: js, stdio: 'pipe' });
  check('configure.js parses as ESM', true);
} catch (e) {
  check('configure.js parses as ESM', false, String(e.stderr || e.message).slice(0, 200));
}

console.log('== 2. provenance state + persistence ==');
check('LS.editingTemplate key exists', js.includes('editingTemplate: "phoenix-editing-template"'));
check('editingSavedId state declared', js.includes('const [editingSavedId, setEditingSavedId] = useState(null);'));
const resIdx = js.indexOf('function rememberEditingSaved(id) {');
const resBody = resIdx >= 0 ? js.slice(resIdx, js.indexOf('}', resIdx)) : '';
check('rememberEditingSaved is memory-only (Task 198: localStorage mirror gone)', resIdx >= 0 && resBody.includes('setEditingSavedId(id);') && !/localStorage\.(set|get|remove)Item/.test(resBody));
check('provenance NOT restored on mount (Task 198: no localStorage boot)', !js.includes('localStorage.getItem(LS.editingTemplate)'));
check('boot strips legacy formatter localStorage keys (Task 201 purge)', js.includes('localStorage.removeItem(LS.editingTemplate)') && js.includes('localStorage.removeItem(LS.savedTemplates)'));

console.log('== 3. every apply path re-points or clears provenance ==');
const countAll = (re) => (js.match(re) || []).length;
check('loadTemplate sets provenance', /function loadTemplate\(id\) \{[\s\S]*?rememberEditingSaved\(id\);/.test(js));
check('save-new dialog hands provenance to the new entry', /persistTemplates\(\[\.\.\.savedTemplates, entry\]\);\s*\n\s*setActiveTemplateId\(entry\.id\);\s*\n\s*rememberEditingSaved\(entry\.id\);/.test(js));
check('editor import is APPLY-ONLY: clears selection + provenance (Task 203)', /setActiveTemplateId\(null\); \/\/ Task 203: not a saved-library row[^\n]*\n\s*rememberEditingSaved\(null\);/.test(js));
check('Default reset clears provenance', /function handleUseDefaultFormatter\(\) \{[\s\S]*?rememberEditingSaved\(null\);/.test(js));
check('preset chips clear provenance', /function applyFormatterPreset\(presetKey\) \{[\s\S]*?rememberEditingSaved\(null\);/.test(js));
check('deleting the owned format clears provenance', /if \(editingSavedId === id\) rememberEditingSaved\(null\);/.test(js));
check('version activation clears provenance (applyServerConfig)', /rememberEditingSaved\(null\);\s*\n\s*setEditorBaseline\(\{ name: fmtName, description: fmtDesc \}\);/.test(js));
check('exactly 9 rememberEditingSaved call sites (10 = decl + 9; Task 201 recount + the Task 237 Reset apply path)', countAll(/rememberEditingSaved\(/g) === 10, String(countAll(/rememberEditingSaved\(/g)));

console.log('== 4. dirty affordance scoped to saved formats, value-based ==');
check('savedEditDirty = provenance AND value-compare vs the OWNED entry\'s pair', /const savedEditDirty = Boolean\(editingSaved\) && \(formatterName !== \(editingSaved\.name \|\| ""\) \|\| formatterDescription !== \(editingSaved\.description \|\| ""\)\);/.test(js));
check('pill does NOT key off editorBaseline (reload-with-unsaved-edit immune)', !/savedEditDirty[^\n]*editorBaseline/.test(js) && !js.includes('editorDirty'));
check('editorBaseline retained as apply-path record only (documented)', js.includes('the Modified pill NO LONGER READS it'));
check('pill driven by savedEditDirty', js.includes('savedEditDirty ? h("div", { className: "editor-toolbar-status" }'));
check('re-mark effect: pair returning to the saved templates re-marks applied', /if \(formatterName === \(entry\.name \|\| ""\) && formatterDescription === \(entry\.description \|\| ""\)\) \{\s*\n\s*setActiveTemplateId\(editingSavedId\);/.test(js));

console.log('== 5. Save modified writes into the ACTUAL saved format ==');
check('primary action conditional: in-place vs dialog', js.includes('onClick: savedEditDirty ? updateSavedTemplateInPlace : openSaveDialog'));
check('button label morphs (Save modified / Save)', js.includes('savedEditDirty ? "Save modified" : "Save"'));
check('updateSavedTemplateInPlace keeps id + label, replaces templates', /persistTemplates\(savedTemplates\.map\(\(t\) => \(t\.id === entry\.id \? \{ \.\.\.t, name: formatterName, description: formatterDescription, savedAt: new Date\(\)\.toISOString\(\) \} : t\)\)\);/.test(js));
check('in-place save re-applies + re-bases (pill hides after save)', /setActiveTemplateId\(entry\.id\);\s*\n\s*setEditorBaseline\(\{ name: formatterName, description: formatterDescription \}\);/.test(js));
check('in-place save does NOT POST (reaches server only via Save Configuration, Task 196; r25 added the logChange line between)', /function updateSavedTemplateInPlace[\s\S]*?setTemplateLibraryMsg\(`Updated "\$\{entry\.label\}" with your modified templates\.`\);[\s\S]{0,200}?\/\/ Task 196: no store POST here/.test(js));
check('empty-pair guard mirrors openSaveDialog', /function updateSavedTemplateInPlace\(\) \{[\s\S]*?"Nothing to save — both templates are empty\."/.test(js));

console.log('== 6. pill is a real interactive button ==');
check('pill renders a <button> (was a passive span)', js.includes('"button", className: "dirty-pill", onClick: updateSavedTemplateInPlace'));
check('pill explains the in-place action in its title', js.includes('tap to save your changes into that saved format'));
check('Save-button title explains the overwrite honestly', js.includes('the saved format itself is kept, only its templates are replaced'));

console.log('== 7. version activation re-bases the editor (Task 149 gap) ==');
check('applyServerConfig re-bases editorBaseline from the snapshot', /setFormatterPreset\(detectFormatterPreset\(config\.formatter_name \|\| "", config\.formatter_description \|\| ""\)\);\s*\n\s*setActiveTemplateId\(null\);\s*\n\s*rememberEditingSaved\(null\);\s*\n\s*setEditorBaseline\(\{ name: fmtName, description: fmtDesc \}\);/.test(js));

console.log('== 8. CSS contracts ==');
check('pill is pointer + inherits the page font (button reset)', css.includes('cursor: pointer;') && css.includes('font-family: inherit;'));
check('pill hover feedback exists', css.includes('.dirty-pill:hover'));
check('toolbar never wraps (Task 150 contract intact)', css.includes('.editor-toolbar-actions') && css.includes('flex-wrap: nowrap'));
check('toolbar scrolls instead of clipping "Save modified" on tiny phones', css.includes('overflow-x: auto;') && css.includes('scrollbar-width: none;'));
check('actions no longer shrink under their labels (text stays whole)', /\.editor-toolbar-actions \.tool-button \{[^}]*flex: 0 0 auto;/s.test(css));

console.log('== 9. Task 170: edits go live ONLY on an explicit press (committed pair) ==');
check('LS.formatterDraft key exists', js.includes('formatterDraft: "phoenix-formatter-draft"'));
check('committedFormatter state declared', js.includes('const [committedFormatter, setCommittedFormatter] = useState('));
check('buildConfig emits the COMMITTED pair, never the live editor pair', /if \(committedFormatter\.name && committedFormatter\.name\.trim\(\)\) config\.formatter_name = committedFormatter\.name;/.test(js) && /if \(committedFormatter\.description && committedFormatter\.description\.trim\(\)\) config\.formatter_description = committedFormatter\.description;/.test(js));
check('NO localStorage config/draft persistence (Task 201: server-only sync)', !js.includes('function saveToLocalStorage') && !js.includes('localStorage.setItem(LS.formatterDraft') && !js.includes('localStorage.setItem(LS.config'));
check('boot does NOT restore drafts (unsaved edits are session-ephemeral, Task 201)', !/bootDraft/.test(js));
check('commit sites: exactly 10 apply paths (Task 201 recount + Reset + the Task 241 save-gesture commit via applyLiveFormatterPair)', countAll(/setCommittedFormatter\(/g) === 10, String(countAll(/setCommittedFormatter\(/g)));
check('Default reset commits', /function handleUseDefaultFormatter\(\) \{[\s\S]*?setCommittedFormatter\(\{ name: DEFAULT_FORMATTER_TEMPLATES\.name/.test(js));
check('preset chip commits', /function applyFormatterPreset\(presetKey\) \{[\s\S]*?setCommittedFormatter\(\{ name: preset\.name/.test(js));
check('import-apply commits', /setFormatterDescription\(applied\.description\);\s*\n\s*setCommittedFormatter\(\{ name: applied\.name/.test(js));
check('saved load commits', /function loadTemplate\(id\) \{[\s\S]*?setCommittedFormatter\(\{ name: entry\.name/.test(js));
check('save-new dialog commits', /setEditorBaseline\(\{ name: formatterName, description: formatterDescription \}\);\s*\n\s*setCommittedFormatter\(\{ name: formatterName, description: formatterDescription \}\); \/\/ Task 170: Save-new/.test(js));
check('Save modified commits (THE press that makes the edit live)', /setEditorBaseline\(\{ name: formatterName, description: formatterDescription \}\);\s*\n\s*setCommittedFormatter\(\{ name: formatterName, description: formatterDescription \}\); \/\/ Task 170: THE press/.test(js));
check('version activation commits the snapshot pair', /setFormatterDescription\(fmtDesc\);\s*\n\s*setCommittedFormatter\(\{ name: fmtName, description: fmtDesc \}\);/.test(js));
check('install-URL effect watches committedFormatter (Task 124: live pair reflected, no store push)', /formatterName, formatterDescription, committedFormatter, sourcesReady, accountTick\]\);/.test(js));
check('version dirty compare keys off committedFormatter (drafts never mark versions dirty)', /maxSizeGb, committedFormatter, sourcesReady\]\);/.test(js) && !/maxSizeGb, formatterName, formatterDescription, sourcesReady\]\);/.test(js));
check('no stale "keystrokes autosync" claim survives in comments', !js.includes('already autosynced to the store'));

console.log(`\n=== RESULT: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
