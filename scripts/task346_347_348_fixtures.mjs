// Tasks 346/347/348 — offline source-contract fixtures (task339 V③ style).
// 346 (img 5257): the Account import file picker must be a DOM-MOUNTED
//   input (detached input dropped the FIRST selection on iOS Safari — the
//   user had to pick the file twice).
// 347 (img 5258): the provider wall gets a search box + scoped
//   Select/Deselect-shown actions acting ONLY on the filtered list.
// 348 (img 5259): the per-user febbox_ui_token reaches ALL THREE claimed
//   consumers (Aether, 2Peckle, Cinecat — 2Peckle read env ONLY before) and
//   the export include/exclude-api-keys switch couples the febbox token on
//   BOTH export paths (client file export + server manifest-config strip).
// No external network; source assertions + tiny behavioral units only.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') throw new Error('async test leaked into sync t()'); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};
const tA = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${String(e?.message || e).slice(0, 300)}`); }
};

const ui = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const peckle = readFileSync(new URL('../src/source/Peckle.js', import.meta.url), 'utf8');
const aether = readFileSync(new URL('../src/source/Aether.js', import.meta.url), 'utf8');
const cinecat = readFileSync(new URL('../src/source/Cinecat.js', import.meta.url), 'utf8');
const addonCfg = readFileSync(new URL('../src/utils/addonConfig.cjs', import.meta.url), 'utf8');
const indexJs = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// ── Task 346: one-shot import file ──
t('346: impexImportFileRef declared (useRef) with the detached-input rationale', () => {
  assert.match(ui, /const impexImportFileRef = useRef\(null\);/);
  assert.match(ui, /Task 346: the import file input must LIVE IN THE DOM/);
});
t('346: importConfigurationFile is an opener only — no detached createElement input inside it', () => {
  const body = ui.slice(ui.indexOf('function importConfigurationFile'), ui.indexOf('async function handleImpexImportFileChange'));
  assert.ok(body.includes('impexImportFileRef.current?.click()'), 'opener must click the mounted input');
  assert.ok(!body.includes('document.createElement'), 'detached-input build must be gone');
  assert.ok(!body.includes('input.onchange'), 'no onchange on a detached node');
});
t('346: handler resets target.value synchronously BEFORE any await (same-file re-pick re-fires)', () => {
  const body = ui.slice(ui.indexOf('async function handleImpexImportFileChange'), ui.indexOf('async function readJsonTarget'));
  const resetAt = body.indexOf('event.target.value = ""');
  const awaitAt = body.indexOf('await');
  assert.ok(resetAt >= 0 && awaitAt > resetAt, `value reset (at ${resetAt}) must precede first await (at ${awaitAt})`);
});
t('346: the mounted input is rendered in the impex card (type=file, json accept, hidden)', () => {
  assert.match(ui, /h\("input", \{ ref: impexImportFileRef, type: "file", accept: "\.json,application\/json", style: \{ display: "none" \}, "aria-hidden": "true", onChange: handleImpexImportFileChange \}\)/);
});
t('346: Import File button still opens via importConfigurationFile (task237_unit pin intact)', () => {
  assert.match(ui, /onClick: importConfigurationFile, disabled: impexImporting/);
});
t('346: import handler preserves the import core contract (importConfigurationData + honest JSON error)', () => {
  const body = ui.slice(ui.indexOf('async function handleImpexImportFileChange'), ui.indexOf('async function readJsonTarget'));
  assert.ok(body.includes('importConfigurationData(parsed,'), 'must feed the import core');
  assert.ok(body.includes('Not a PhoeniX configuration file') && body.includes('not valid JSON'), 'error vocabulary preserved');
});

// ── Task 347: provider search + scoped select/deselect ──
t('347: providerSearch state + filteredProviders computed from name/id/tags', () => {
  assert.match(ui, /const \[providerSearch, setProviderSearch\] = useState\(""\);/);
  assert.match(ui, /String\(p\.name \|\| ""\)\.toLowerCase\(\)\.includes\(providerSearchQ\)/);
  assert.match(ui, /String\(p\.id \|\| ""\)\.toLowerCase\(\)\.includes\(providerSearchQ\)/);
  assert.match(ui, /p\.tags\.join\(" "\) : String\(p\.tags \|\| ""\)\)\.toLowerCase\(\)\.includes\(providerSearchQ\)/);
});
t('347: the provider GRID renders the FILTERED list (not the raw registry)', () => {
  const grid = ui.slice(ui.indexOf('Task 347 (img 5258): search + scoped'), ui.indexOf('"No providers match'));
  assert.ok(grid.includes('filteredProviders.map((provider) => h(ProviderCard'), 'grid must map filteredProviders');
});
t('347: Select/Deselect-shown act ONLY on filteredProviders, guarded per card (idempotent)', () => {
  const sel = ui.match(/onClick: \(\) => filteredProviders\.forEach\(\(p\) => \{ if \(!selectedSources\[p\.key\]\) toggleSource\(p\.key\); \}\)/);
  const desel = ui.match(/onClick: \(\) => filteredProviders\.forEach\(\(p\) => \{ if \(selectedSources\[p\.key\]\) toggleSource\(p\.key\); \}\)/);
  assert.ok(sel && desel, 'both scoped actions must be present and guarded');
});
t('347: search input is labelled + actions appear only when a query is active + empty-state note', () => {
  assert.match(ui, /"aria-label": "Search providers"/);
  assert.match(ui, /providerSearchQ \? h\(React\.Fragment, null,/);
  assert.match(ui, /No providers match /);
});
t('347: filter is a pure client predicate — behaves on a synthetic registry slice', () => {
  const q = 'hindi';
  const rows = [
    { id: 'vegamovies', name: 'VegaMovies', tags: ['1080p', 'Regional', 'Hindi', 'Series'] },
    { id: 'necro', name: 'Necro', tags: ['1080p', 'HLS', 'Multi-Source', 'Anime'] },
    { id: 'hindimovie', name: 'HindiMovie', tags: [] },
  ];
  const hit = rows.filter((p) => String(p.name || '').toLowerCase().includes(q)
    || String(p.id || '').toLowerCase().includes(q)
    || (Array.isArray(p.tags) ? p.tags.join(' ') : String(p.tags || '')).toLowerCase().includes(q));
  assert.deepEqual(hit.map((p) => p.id), ['vegamovies', 'hindimovie']);
});

// ── Task 348: per-user febbox token everywhere + export coupling ──
// Task 350 supersession: the per-consumer ladders the original pins asserted
// became ONE shared dual-rung resolver (src/utils/febboxToken.cjs) with
// content-walked failover — the config rung still reads FIRST (ladder order),
// the env ladder still backs it, and the consumers now walk BOTH rungs. The
// pins below assert the superseded shape.
t('348 (Task 350 superseded): Peckle rides the shared resolver — config rung still the ladder head', () => {
  assert.match(peckle, /import \{ febboxTokenCandidates, markFebboxTokenGood, markFebboxTokenEmpty \} from '\.\.\/utils\/febboxToken\.cjs';/);
  assert.match(peckle, /function getCookieCandidates\(ctx\)/);
  const helper = readFileSync(new URL('../src/utils/febboxToken.cjs', import.meta.url), 'utf8');
  const cfgAt = helper.indexOf('addonConfig?.febboxUiToken');
  const envAt = helper.indexOf('process.env.FEBBOX_COOKIES');
  assert.ok(cfgAt >= 0, 'config rung missing from the shared resolver');
  assert.ok(envAt > cfgAt, 'env rung must be declared after the config rung (ladder order)');
});
t('348 (Task 350 superseded): Peckle call site walks the candidates + guidance log names the per-user setting', () => {
  assert.match(peckle, /const cookieCands = getCookieCandidates\(ctx\);/);
  assert.match(peckle, /no febbox token \(set per-user febbox_ui_token/);
  assert.equal(peckle.match(/getCookieCandidates\(/g).length, 2, 'exactly one definition + one call site');
});
t('348 (Task 350 superseded): Aether + Cinecat ride the shared resolver — config rung still first', () => {
  assert.match(aether, /from '\.\.\/utils\/febboxToken\.cjs'/);
  assert.match(cinecat, /from '\.\.\/utils\/febboxToken\.cjs'/);
  const helper = readFileSync(new URL('../src/utils/febboxToken.cjs', import.meta.url), 'utf8');
  assert.match(helper, /if \(cfg\) ladder\.push\(\{ rung: 'config', token: cfg \}\);/);
});
tA('348: addonConfig admits febbox_ui_token → febboxUiToken (behavioral, task318 parity)', async () => {
  const { normalizeConfig } = await import('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
  const cfg = normalizeConfig({ febbox_ui_token: 'eyJ-behavioral' }, { allSourceIds: new Set(['aether']) });
  assert.equal(cfg.febboxUiToken, 'eyJ-behavioral');
});
t('348: server manifest-config strip vocabulary covers febbox_ui_token (share path ALWAYS strips)', () => {
  assert.match(indexJs, /'febbox_ui_token',/);
  assert.match(indexJs, /\(_token\(_id\)\?\$\)\|\(\^\(auth\|access\|refresh\)token\$\)/);
});
t('348: client export couples the token to the switch — buildConfig emits it, isApiKeyField matches it', () => {
  assert.match(ui, /config\.febbox_ui_token = String\(febboxToken\)\.trim\(\);/);
  assert.match(ui, /function isApiKeyField\(key\)/);
  // behavioral: the same regex the client uses must match the febbox key
  assert.ok(/_token(_id)?$/.test('febbox_ui_token'), 'client _token$ regex must match febbox_ui_token');
  assert.match(ui, /if \(impexExcludeApiKeys && isApiKeyField\(k\)\) continue;/, 'exclude loop uses isApiKeyField');
  assert.match(ui, /if \(isApiKeyField\(k\)\) delete v\.config\[k\];/, 'local_versions snapshot strip uses isApiKeyField');
});
t('348: import restores the token into the draft (applyServerConfig febbox restore present)', () => {
  assert.match(ui, /setFebboxToken\(typeof config\.febbox_ui_token === "string" \? config\.febbox_ui_token : ""\)/);
});

console.log(`\ntask346_347_348 fixtures: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
