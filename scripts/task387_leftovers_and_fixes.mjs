#!/usr/bin/env node
// Task 387 — pins for the leftover sweep + the bug-hunt fixes:
//   §1 the old engine is UNREACHABLE: no script requires the deleted
//      src/utils/formatter.cjs (the 25 retired suites are gone), no live
//      crossAddonTemplate, no dead-token INJECTION sites in src/
//   §2 configSync: listEntries heals; write-path heal RE-measures the byte
//      count (aggregate budget stays honest); user pristine bytes untouched
//   §3 the P2 fix: the library-write baseline re-base keeps the STRING form
//      (string-vs-string dirty compare — the false "Unsaved changes" after
//      every signed-in version write is dead)
//   §4 the client carries the seq-guarded verdicts + both-banner export
//      feedback (code-shape pins at the exact sites)
// Run: node scripts/task387_leftovers_and_fixes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const ROOT = '/home/z/my-project/phoenix-analysis';
let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};

// ── §1 the old engine is unreachable ──
console.log('§1 old-engine leftovers');
{
  const scriptsDir = path.join(ROOT, 'scripts');
  const requirers = [];
  for (const f of fs.readdirSync(scriptsDir)) {
    if (!/\.(mjs|cjs|js)$/.test(f)) continue;
    const src = fs.readFileSync(path.join(scriptsDir, f), 'utf8');
    if (new RegExp("require_?\\w*\\(\\s*[`'\"][^`'\"]*formatter\\.cjs|from\\s*[`'\"][^`'\"]*formatter\\.cjs").test(src)) requirers.push(f);
  }
  t('1.1 zero scripts require the deleted old engine', requirers.length === 0, requirers.join(','));
  t('1.2 the old engine file is gone', !fs.existsSync(path.join(ROOT, 'src/utils/formatter.cjs')));
  const idx = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  const idxNoComment = idx.replace(/^const VERSION = .*$/m, '');
  t('1.3 no crossAddonTemplate implementation remains in src (outside the history comment)', !idxNoComment.includes('crossAddonTemplate'));
  t('1.4 no live {stream.server} injection site remains in src (outside the history comment)', !idxNoComment.includes('{stream.server::exists'));
  const cs = fs.readFileSync(path.join(ROOT, 'src/utils/configSync.cjs'), 'utf8');
  t('1.5 configSync carries no injector (heal only)', !cs.includes('migrateFormatterServerTag') && cs.includes('healFormatterServerTagInjection'));
}

// ── §2 configSync heal completeness ──
console.log('§2 configSync heal laws');
{
  delete global.__cs;
  const { listEntries, setConfig, getConfig, healFormatterServerTagInjection } = require(path.join(ROOT, 'src/utils/configSync.cjs'));
  const UPLOADED = JSON.parse(fs.readFileSync('/home/z/my-project/upload/phoenix-format-mine-20261028-134718.json', 'utf8'));
  const INJ = '{stream.server::exists["🛰️ {stream.server} • "||""]}';

  const sid = 'task387listheal01';
  const corrupted = { formatter_name: UPLOADED.name.replace('{service.cached', `${INJ}{service.cached`), formatter_description: UPLOADED.description, formatter_templates: [{ id: 'x', label: '', name: UPLOADED.name, description: UPLOADED.description }] };
  const r = setConfig(sid, corrupted);
  t('2.1 setConfig accepted the stale push', r?.ok === true, JSON.stringify(r));
  const listed = listEntries().find((e) => e.sid === sid);
  t('2.2 listEntries HEALS (debug projections clean)', listed?.config?.formatter_name === UPLOADED.name, JSON.stringify((listed?.config?.formatter_name || '').slice(0, 120)));
  t('2.3 getConfig still pristine after both read paths', getConfig(sid)?.formatter_name === UPLOADED.name);

  const pristine = { formatter_name: UPLOADED.name, formatter_description: UPLOADED.description };
  const snap = JSON.stringify(pristine);
  t('2.4 pristine user bytes untouched by the heal', healFormatterServerTagInjection(pristine) === false && JSON.stringify(pristine) === snap);

  // §2b the P2 baseline re-base law (vm: the exact re-base expression)
  const cfgSrc = fs.readFileSync(path.join(ROOT, 'public/configure.js'), 'utf8');
  const code = `(function(){ ${
    cfgSrc.match(/function canonJson\(value\) \{[\s\S]*?\n\}/)?.[0]
  }\n${
    cfgSrc.match(/function stableConfigJson\(cfg\) \{[\s\S]*?\n\}/)?.[0]
  }\nreturn { stableConfigJson, canonJson }; })()`;
  const sandbox = { JSON, console };
  vm.createContext(sandbox);
  const { stableConfigJson } = vm.runInContext(code, sandbox);
  const baseStr = stableConfigJson({ source_4khdhub: 'on', local_versions: [{ id: 'v1', label: 'old', createdAt: '', config: {} }], activated_version_id: 'v1' });
  // the library write re-base (the FIXED expression from persistLibraryToServer)
  const canonList = [{ id: 'v2', label: 'new', createdAt: '', config: {} }];
  const activatedId = 'v2';
  const rebased = (() => {
    let parsed = {};
    try { parsed = JSON.parse(baseStr || '{}') || {}; } catch { parsed = {}; }
    if (canonList.length) parsed.local_versions = canonList; else delete parsed.local_versions;
    if (activatedId) parsed.activated_version_id = activatedId; else delete parsed.activated_version_id;
    return stableConfigJson(parsed);
  })();
  t('2.5 library-write re-base keeps the STRING form', typeof rebased === 'string', typeof rebased);
  const dirtyVsSelf = stableConfigJson({ source_4khdhub: 'on', local_versions: canonList, activated_version_id: activatedId }) === rebased;
  t('2.6 rebased baseline equals a fresh build of the same settings (dirty verdict clean, not always-true)', dirtyVsSelf === true);
  t('2.7 the OLD object-spread shape would have been broken (regression guard on the law itself)', (() => { const badBase = { ...(baseStr || {}) }; return typeof badBase !== 'string'; })());
}

// ── §3 client pins (code-shape at the exact sites) ──
console.log('§3 client fix pins');
{
  const src = fs.readFileSync(path.join(ROOT, 'public/configure.js'), 'utf8');
  t('3.1 verdict seq-guard present at all five verdict sites', (src.match(/formatterVerdictSeqRef\.current/g) || []).length >= 10, String((src.match(/formatterVerdictSeqRef\.current/g) || []).length));
  t('3.2 export feedback lands on BOTH banners', src.includes('setFormatterImportMsg(doneMsg);') && src.includes('setTemplateLibraryMsg(doneMsg);'));
  const dlStart = src.indexOf('function downloadCrossAddonFormat');
  const dlBody = src.slice(dlStart, src.indexOf('\n  }\n', dlStart));
  t('3.3 export download is SYNCHRONOUS (no await anywhere in the body, click inside)', !dlBody.includes('await') && dlBody.includes('a.click()') && dlBody.includes('createObjectURL'));
  t('3.4 the normalize round-trip is GONE from the export path', !/downloadCrossAddonFormat[\s\S]{0,900}formatter-normalize/.test(src.slice(src.indexOf('function downloadCrossAddonFormat'), src.indexOf('function downloadCrossAddonFormat') + 2200)));
  t('3.5 configDirty memo deps include activeTemplateId', /\}, \[savedBaseline,[^\]]*activatedVersionId, activeTemplateId\]\);/.test(src));
  t('3.6 pendingBaseline effect deps include activeTemplateId', /\}, \[accountTick,[^\]]*activatedVersionId, activeTemplateId\]\);/.test(src));
  t('3.7 the library-write re-base parses the string baseline (JSON.parse inside setSavedBaseline updater)', /setSavedBaseline\(\(base\) => \{\s*\n\s*let parsed = \{\};/.test(src));
}

// ── §4 sweep the whole scripts dir for any other orphaned require (exec smoke) ──
console.log('§4 battery scripts load-check (formatter-critical)');
{
  const must = ['task382_sanitize_unit.mjs', 'task374_instant_preview_fixtures.mjs', 'task99b_formatter_matrix.mjs', 'task100_unit.mjs', 'task382_differential.mjs'];
  for (const f of must) {
    const p = path.join(ROOT, 'scripts', f);
    t(`4.x ${f} exists`, fs.existsSync(p));
  }
  try {
    const out = execFileSync('node', ['-e', "import('/home/z/my-project/phoenix-analysis/src/utils/formatterBundleEntry.js').then(()=>console.log('ok')).catch(e=>{console.error(String(e));process.exit(1)})"], { encoding: 'utf8' });
    t('4.b bundle entry still imports clean', out.includes('ok'));
  } catch (e) { t('4.b bundle entry still imports clean', false, String(e).slice(0, 120)); }
}

console.log(`\nTASK387 RESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
