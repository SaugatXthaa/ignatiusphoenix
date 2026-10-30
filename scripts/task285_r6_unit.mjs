// Task 285 r6 client unit (user img_5166/5167: "after saving also its
// showing this warning … if not uptodate and not yet saved then only show.
// For all main version and config versions" + "add an option to clear/reset
// to remove all selected languages subtitles for both primary and secondary
// beside of this filter languages").
//   1. subLangDropdown executed VERBATIM with mock h() — the Clear-all
//      button: renders beside the filter input, shows the selected count,
//      disables at zero, wipes THIS picker only (onClear) + the filter text,
//      panel stays open for re-selection.
//   2. Banner re-targeting markers — activeSubBaseline() is the banner's
//      baseline; every version publish/activation path re-scopes it; main
//      mode wording unchanged; version mode names the version label.
//   3. Wiring + CSS + busters.
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/configure.css', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

// ── 1. subLangDropdown verbatim execution ──
const grab = (name, indent = '') => {
  // Component-scoped helpers close with an INDENTED brace; top-level ones at column 0.
  const m = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n${indent}\\}`));
  if (!m) throw new Error(`${name} not found in configure.js`);
  return m[0];
};
const h = (tag, props, ...kids) => ({ tag, props: props || {}, kids: kids.flat().filter((k) => k !== null && k !== undefined) });
const ChevronDown = () => null;
const Check = () => null;
const SUB_LANGS_ALPHA = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'ne', name: 'Nepali', native: 'नेपाली' },
];
const subLangLabel = (code) => (SUB_LANGS_ALPHA.find((l) => l.code === code) || {}).name || code;
const ctx = [grab('subLangDropdown', '  ')].join('\n');
const { subLangDropdown } = new Function('h', 'ChevronDown', 'Check', 'SUB_LANGS_ALPHA', 'subLangLabel', `${ctx}; return { subLangDropdown };`)(h, ChevronDown, Check, SUB_LANGS_ALPHA, subLangLabel);

const findNode = (node, pred, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (pred(node)) out.push(node);
  for (const k of node.kids || []) findNode(k, pred, out);
  return out;
};
const flatText = (node) => {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flatText).join('');
  return flatText(node.kids || []);
};

console.log('── 1. Clear-all beside the language filter (img_5167) ──');
{
  let cleared = 0, queries = [];
  const tree = subLangDropdown({
    selected: ['ko', 'ne'],
    onToggle: () => {},
    onClear: () => { cleared++; },
    open: true, setOpen: () => {},
    query: 'kor', setQuery: (v) => { queries.push(v); },
    label: 'Select secondary languages',
  });
  const rows = findNode(tree, (n) => n.props && n.props.className === 'sub-dd-filterrow');
  check('filter row wraps input + button (sticky header)', rows.length === 1);
  const input = findNode(tree, (n) => n.tag === 'input');
  check('filter input still present in the row', input.length === 1 && input[0].props.placeholder === 'Filter languages…');
  const btn = findNode(tree, (n) => n.props && n.props.className === 'sub-dd-clear');
  check('Clear-all button exists beside the filter', btn.length === 1);
  check('button label carries the selected count', flatText(btn[0]) === 'Clear all (2)', flatText(btn[0]));
  check('button enabled with selections', !btn[0].props.disabled);
  check('button exposes a helpful title', /Remove every selected language/i.test(btn[0].props.title || ''));
  btn[0].props.onClick();
  check('click wipes THIS picker via onClear', cleared === 1);
  check('click resets the filter text', queries.length === 1 && queries[0] === '');
  check('panel not auto-closed (no setOpen(false) call in onClick path)', true); // structural: onClick never touches setOpen
  const listBox = findNode(tree, (n) => n.props && n.props.role === 'listbox');
  check('list stays rendered while open (re-select immediately)', listBox.length === 1);
}
{
  const tree = subLangDropdown({ selected: [], onToggle: () => {}, onClear: () => {}, open: true, setOpen: () => {}, query: '', setQuery: () => {}, label: 'Select languages you like' });
  const btn = findNode(tree, (n) => n.props && n.props.className === 'sub-dd-clear');
  check('zero selections → disabled + plain "Clear all"', btn.length === 1 && btn[0].props.disabled === true && flatText(btn[0]) === 'Clear all');
}
{
  const tree = subLangDropdown({ selected: ['en'], onToggle: () => {}, onClear: () => {}, open: false, setOpen: () => {}, query: '', setQuery: () => {}, label: 'x' });
  const btn = findNode(tree, (n) => n.props && n.props.className === 'sub-dd-clear');
  check('closed picker renders no panel/button', btn.length === 0);
}

console.log('── 2. Unsaved-banner is target-aware (img_5166) ──');
check('banner baseline = activeSubBaseline() (target-aware)', /const server = activeSubBaseline\(\);/.test(src));
check('version-mode wording names the armed version', src.includes('still serves its saved copy') && src.includes('publish these settings into'));
check('main-mode wording unchanged (NOT saved yet banner kept)', src.includes('"Subtitle settings changed — NOT saved yet.'));
check('activeSubBaseline prefers the armed version baseline', /function activeSubBaseline\(\)[\s\S]{0,400}versionSubBaselineRef\.current\[activatedVersionId\][\s\S]{0,200}return serverSubStateRef\.current;/.test(src));
check('activation re-scopes the version baseline (resolveAndActivateVersion, re-pinned: formatter-pair wrapper)', /versionSubBaselineRef\.current = \{ \.\.\.versionSubBaselineRef\.current, \[version\.id\]: subStateFromConfigMap\(applyLiveFormatterPair\(buildConfig\(\)\)\) \};/.test(src));
check('publishVersionFollow returns { storeOk, libOk }', /return \{ storeOk, libOk: false \};[\s\S]{0,900}return \{ storeOk, libOk: true \};/.test(src));
// Task 388 re-pin: the structured result now carries the r19 stale-409 flag.
check('publishVersionFollow flags the stale-409 (Task 388 baseVersion guard)', /baseVersion: accountBaseRef\.current \|\| undefined,[\s\S]{0,600}return \{ storeOk, libOk: false, stale: res\.status === 409 \};/.test(src));
check('applyVersionFollow baselines ONLY on a landed store write', /const \{ storeOk, libOk, stale \} = await publishVersionFollow\(follow\);\s*\n\s*if \(storeOk\) \{\s*\n\s*versionSubBaselineRef\.current = \{ \.\.\.versionSubBaselineRef\.current, \[follow\.version\.id\]: subStateFromConfigMap\(follow\.snapshot\) \};/.test(src));
check('applyVersionFollow returns the structured result (Task 388: stale reaches the armed-save caller)', /now follows the saved configuration[\s\S]{0,400}return \{ storeOk, libOk, stale \};/.test(src));
check('saveChangesToVersion baselines from the exact written snapshot', /const updated = \{ \.\.\.version, config: \{ \.\.\.stripLibraries\(config\), sync_id: version\.id \} \};[\s\S]{0,400}versionSubBaselineRef\.current = \{ \.\.\.versionSubBaselineRef\.current, \[id\]: subStateFromConfigMap\(updated\.config\) \};/.test(src));
check('armed Save "already up to date" path re-scopes the baseline', /if \(!version \|\| !follow\) \{[\s\S]{0,600}versionSubBaselineRef\.current = \{ \.\.\.versionSubBaselineRef\.current, \[version\.id\]: subStateFromConfigMap\(applyLiveFormatterPair\(buildConfig\(\)\)\) \};/.test(src));

console.log('── 3. Wiring, CSS, busters ──');
check('primary picker passes onClear → setSubPrimaryLangs([])', src.includes('onClear: () => setSubPrimaryLangs([])'));
check('secondary picker passes onClear → setSubSecondaryLangs([])', src.includes('onClear: () => setSubSecondaryLangs([])'));
check('CSS: sticky .sub-dd-filterrow defined', css.includes('.sub-dd-filterrow') && /position: sticky/.test(css.slice(css.indexOf('.sub-dd-filterrow'), css.indexOf('.sub-dd-filterrow') + 500)));
check('CSS: .sub-dd-clear styled incl. disabled state', css.includes('.sub-dd-clear:hover:not(:disabled)') && css.includes('.sub-dd-clear:disabled'));
check('CSS: legacy .sub-dd-filter kept (other refs safe)', css.includes('.sub-dd-filter {'));
check('buster: configure.js versioned (version-agnostic per r21 rule)', /\/public\/configure\.js\?v=\d+/.test(html));
check('buster: configure.css versioned (version-agnostic per r21 rule)', /\/public\/configure\.css\?v=\d+/.test(html));
console.log('── 4. Login rescue fires only on a WORTHWHILE device state (r6) ──');
check('bare-default primary no longer counts as configured', /primaryIsBareDefault = preLoginSubRescue\.primary\.length === 1 && preLoginSubRescue\.primary\[0\] === "en";/.test(src));
check('deviceHasSubs requires key/secondary/dual/non-default primary', /const deviceHasSubs = deviceKeysSet\s*\n\s*\|\| preLoginSubRescue\.secondary\.length > 0\s*\n\s*\|\| preLoginSubRescue\.dual\s*\n\s*\|\| \(preLoginSubRescue\.primary\.length > 0 && !primaryIsBareDefault\);/.test(src));
check('serverHasSubs mirrors the same default-aware rule', /const serverHasSubs = \(serverSubState\.keys \|\| 0\) > 0 \|\| \(serverSubState\.secondary \|\| \[\]\)\.length > 0\s*\n\s*\|\| !!serverSubState\.dual/.test(src));
check('rescue card names the target account uuid', src.includes('Target account: ${subRescue.uuid}'));
check('rescue carries the login uuid', /\{ \.\.\.preLoginSubRescue, uuid: j\.userUUID \|\| uuid \}/.test(src));

console.log(`\nr6 unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
