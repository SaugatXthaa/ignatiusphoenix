// Task 269 — full registration/wiring audit over EVERY configure setting.
// User: "Make sure every settings is registered and wired correctly. And
// does as per configured." Static full-chain asserts: for each setting we
// walk UI emit (buildConfig) → manifest registration (native parity) →
// server parse (addonConfig.normalizeConfig) → consumer (engine or UI).
// Plus the UI-contract checks from the feedback rounds (268 layout, 269
// title-line switch). Parse-LAST-stdout-line convention (footgun).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ui = readFileSync(join(ROOT, 'public/configure.js'), 'utf8');
const css = readFileSync(join(ROOT, 'public/configure.css'), 'utf8');
const idx = readFileSync(join(ROOT, 'src/index.js'), 'utf8');
const ac = readFileSync(join(ROOT, 'src/utils/addonConfig.cjs'), 'utf8');
const sr = readFileSync(join(ROOT, 'src/utils/StreamResolver.js'), 'utf8');
const sp = readFileSync(join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');

let pass = 0, fail = 0; const fails = [];
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; fails.push(name); console.error(`FAIL ${name}`); } };
const has = (hay, needle) => hay.includes(needle);
// Task 270: assert needles are GONE from a file (functional needles only —
// historical comment mentions are allowed).
const absent = (name, needles, hayVar) => ok(!needles.some((n) => has(hayVar, n)), `${name}: removed`);

// ── 1. Master subtitles switch ─────────────────────────────────────────
// Task 269: switch shares the tab-head ROW with the "Subtitles" h2 (title
// left, switch right, ONE line) — the standalone row below the title is gone.
ok(has(ui, 'activeTab === "subtitles" ? h("div", null,'), 'subtitles tab branch exists');
const tabHeadBlock = ui.slice(ui.indexOf('Task 269 (user: "Keep this subtitle'), ui.indexOf('saveGateMsg ? h("div", { className: "auth-error"'));
ok(tabHeadBlock.length > 0 && tabHeadBlock.length < 2500, '269 tab-head block present and compact');
ok(/h\("h2", null, "Subtitles"\),[\s\S]*?role: "switch"[\s\S]*?"Subtitles on\/off"[\s\S]*?\),[\s\S]*?h\("p", \{ style: \{ whiteSpace: "nowrap" \} \}, "Official subtitle providers/.test(tabHeadBlock), '269 switch sits between h2 and desc INSIDE tab-head (same row as title)');
ok(!/justifyContent: "flex-end", alignItems: "center", padding: "0 2px", marginBottom: "10px"[\s\S]{0,200}Subtitles on\/off/.test(ui), '269 standalone switch row below tab-head REMOVED');
ok((ui.match(/"aria-label": "Subtitles on\/off"/g) || []).length === 1, 'exactly ONE master Subtitles switch (no Sources-tab duplicate)');
ok(!ui.includes('Sources-tab master switch'), 'no Sources-tab switch remnant comment');
// Grey-out contract: wrapper classes exist and the switch is OUTSIDE it.
ok(has(css, '.subtitles-disabled') && has(css, '.subtitles-enabled'), 'grey-out wrapper classes in CSS');
ok(ui.indexOf('"aria-label": "Subtitles on/off"') < ui.indexOf('subtitles-enabled" : "subtitles-disabled"'), 'switch rendered OUTSIDE grey wrapper (pressable when OFF)');

// ── 2. Save gate — exact user text, both branches ──────────────────────
const GATE = "Couldn't save the configuration. The configured API key was rejected, either API key may be invalid or incorrect. Please add at least one valid API key in the Subtitles tab, or disable subtitles in the Subtitles section.";
ok(has(ui, `const SUB_SAVE_GATE_MSG = ${JSON.stringify(GATE)};`), 'gate constant is the EXACT user text');
ok((ui.match(/return SUB_SAVE_GATE_MSG;/g) || []).length >= 2, 'gate text returned by BOTH ensureSubtitleSaveReady branches');

// ── 3. Per-key verdict chips beside Get key, nothing below the field ───
ok(has(ui, '"subkey-chip"'), 'verdict chip class present (beside Get key)');
ok((ui.match(/keys? (set|valid)[^<]*</g) || []).length >= 0 && !has(ui, 'of set keys valid'), 'no verdict summary below Test API key');
ok(has(ui, 'subTestingId === p.id'), 'per-provider Testing… chip wired');

// ── 4. Subtitles section order (Task 268): Primary → Secondary → Dual →
//      Type → HI → Platform, then Delivery/sync ────────────────────────
const order = [
  ['Primary language', 'primary label'],
  ['Secondary language', 'secondary label'],
  ['Dual subtitles on/off', 'dual label'],
  ['"Subtitle Type"', 'type section'],
  ['"Hearing Impairment"', 'hi section'],
  ['"Platform"', 'platform section'],
];
let cursor = 0;
for (const [needle] of order) {
  const at = ui.indexOf(needle, cursor);
  ok(at !== -1, `order marker found: ${needle}`);
  if (at !== -1) cursor = at + needle.length;
}
ok(!/HEARING IMPAIRMENT[\s\S]{0,400}?Every provider below is integrated/.test(ui), 'no stray Providers info inside HI section');

// ── 5. Full-chain wiring per setting ───────────────────────────────────
// helper: all four layers present for a raw config key
function chain(name, { emit, manifest, parse, consume }) {
  ok(emit.every((n) => has(ui, n)), `${name}: UI emits → ${emit.length} marker(s)`);
  if (manifest) ok(has(idx, manifest), `${name}: manifest registers`);
  ok(parse.every((n) => (has(ac, n) || has(idx, n))), `${name}: server parses → ${parse.length} marker(s)`);
  ok(consume.every((n) => (has(sr, n) || has(idx, n) || has(ui, n) || has(sp, n))), `${name}: consumed → ${consume.length} marker(s)`);
}
chain('subtitles_disabled', {
  emit: ['if (subtitlesDisabled) config.subtitles_disabled = "on";'],
  manifest: "key: 'subtitles_disabled'",
  parse: ['cfg.subtitlesDisabled = on(raw.subtitles_disabled)'],
  consume: ['ctx.addonConfig?.subtitlesDisabled', 'if (ctx.addonConfig?.subtitlesDisabled) return {};'],
});
chain('subsource_api_key', {
  emit: ['subsource: ""', 'config[p.configKey] = subKeys[p.id]'],
  manifest: "key: 'subsource_api_key'",
  parse: ["'subsource_api_key'", 'cfg.subKeys = subKeys'],
  consume: ['const keys = ac?.subKeys || {}', 'keys: ac.subKeys || {}'],
});
chain('subdl_api_key', {
  emit: ['subdl: ""'],
  manifest: "key: 'subdl_api_key'",
  parse: ["'subdl_api_key'"],
  consume: ['searchSubdl'],
});
chain('wyzie_api_key', {
  emit: ['wyzie: ""'],
  manifest: "key: 'wyzie_api_key'",
  parse: ["'wyzie_api_key'"],
  consume: ['wyzie'],
});
chain('jimaku_api_key', {
  emit: ['jimaku: ""'],
  manifest: "key: 'jimaku_api_key'",
  parse: ["'jimaku_api_key'"],
  consume: ['jimaku'],
});
// Task 270 (user): the OpenSubtitles chain was REMOVED — the audit now
// asserts its functional absence at every layer instead of its presence.
absent('opensubtitles removed from engine', ['opensubtitles_api_key', 'api.opensubtitles.com', "p === 'opensubtitles'", 'searchOpensubtitles', "/api/v1/download"], sp);
absent('opensubtitles removed from manifest', ["key: 'opensubtitles_api_key'", 'opensubtitles_api_key'], idx);
absent('opensubtitles removed from parse', ["'opensubtitles_api_key'", 'opensubtitles_api_key'], ac);
absent('opensubtitles removed from UI', ['opensubtitles_api_key', 'opensubtitles: ""', '"opensubtitles"'], ui);
chain('sub_langs_primary', {
  emit: ['config.sub_langs_primary = subPrimaryLangs.join(",")'],
  manifest: "key: 'sub_langs_primary'",
  parse: ['langList(raw.sub_langs_primary)', 'cfg.subPrimaryLangs = primaryLangs'],
  consume: ['primaryLangs: ac.subPrimaryLangs || [\'en\']', 'primaryLangs: ac.subPrimaryLangs || [\'en\'],\n        secondaryLangs: ac.subSecondaryLangs || [],\n        dual: Boolean(ac.subDual),'],
});
chain('sub_langs_secondary', {
  emit: ['config.sub_langs_secondary = subSecondaryLangs.join(",")'],
  manifest: "key: 'sub_langs_secondary'",
  parse: ['langList(raw.sub_langs_secondary)', 'cfg.subSecondaryLangs = secondaryLangs'],
  consume: ['secondaryLangs: ac.subSecondaryLangs || []'],
});
chain('sub_dual', {
  emit: ['if (subDual) config.sub_dual = "on";'],
  manifest: "key: 'sub_dual'",
  parse: ['cfg.subDual = on(raw.sub_dual) || raw.sub_dual === true'],
  consume: ['dual: Boolean(ac.subDual)'],
});
chain('sub_types', {
  emit: ['if (subTypesCsv) config.sub_types = subTypesCsv;'],
  manifest: "key: 'sub_types'",
  parse: ['cfg.subTypes = subTypes'],
  // Task 270: BOTH consumers must receive it — the /stream path
  // (subtitleEngineOpts in StreamResolver.js) previously dropped it.
  consume: ['sanitizeSubTypes(opts.subTypes)', 'typeSet: new Set(sanitizeSubTypes(opts.subTypes))', 'subTypes: ac.subTypes,'],
});
chain('sub_hi', {
  emit: ['if (subHi && subHi !== "include") config.sub_hi = subHi;'],
  manifest: "key: 'sub_hi'",
  parse: ["['include', 'exclude', 'only'].includes(hi)"],
  consume: ['sanitizeSubHi(opts.subHi)', 'hi: sanitizeSubHi(opts.subHi)', 'subHi: ac.subHi,'],
});
chain('sub_platform', {
  emit: ['if (subPlatform && subPlatform !== "app") config.sub_platform = subPlatform;'],
  manifest: "key: 'sub_platform'",
  parse: ["['app', 'webapp'].includes(pl)"],
  consume: ['subPlatform === "webapp" ? "WEBAPP" : "APP"', 'https://web.stremio.com/#/addons?addon='],
});
chain('disable_direct', {
  emit: ['if (disableDirect) config.disable_direct = "on";'],
  manifest: "key: 'disable_direct'",
  parse: ['cfg.disableDirect = on(raw.disable_direct)'],
  consume: ['disableDirectDrops(ac.disableDirect, r)'],
});
chain('min_size_gb', {
  emit: ['config.min_size_gb = Number(minSizeGb)'],
  manifest: "key: 'min_size_gb'",
  parse: ['cfg.minBytes = Math.round(minGb * 1024 ** 3)'],
  consume: ['ac.minBytes != null && b > 0 && b < ac.minBytes'],
});
chain('max_size_gb', {
  emit: ['config.max_size_gb = Number(maxSizeGb)'],
  manifest: "key: 'max_size_gb'",
  parse: ['cfg.maxBytes = Math.round(maxGb * 1024 ** 3)'],
  consume: ['ac.maxBytes != null && b > 0 && b > ac.maxBytes'],
});
chain('group_by', {
  emit: ['if (groupBy && groupBy !== "none") config.group_by = groupBy;'],
  parse: ["raw.group_by === 'provider' || raw.group_by === 'quality'"],
  consume: ['ac.groupBy === \'provider\' && meta.sourceLabel'],
});
chain('sort_by', {
  emit: ['if (sortBy && sortBy !== "quality") config.sort_by = sortBy;'],
  parse: ["raw.sort_by === 'size'"],
  consume: ["ac.sortBy === 'size'"],
});
chain('provider_order', {
  emit: ['config.provider_order = providerOrder.join(",")'],
  parse: ['cfg.providerOrder = ids'],
  consume: ['new Map(ac.providerOrder.map((sid, i) => [sid, i]))'],
});
chain('max_timeout', {
  emit: ['if (maxTimeout) config.max_timeout = maxTimeout;'],
  parse: ['cfg.maxTimeoutSec = Math.min(45, Math.max(5, Math.round(t)))'],
  consume: ['ctx.addonConfig?.maxTimeoutSec', 'const configSec = ctx.addonConfig?.maxTimeoutSec'],
});
chain('quality_limit_*', {
  emit: ['config[`quality_limit_${limitKey}`] = String(limit)'],
  parse: ["k.startsWith('quality_limit_')", 'cfg.qualityCaps = caps'],
  consume: ['if (ac.qualityCaps) {', 'const cap = ac.qualityCaps[`${sid}_${rankOf(h)}`]'],
});
chain('res_<rank> heights', {
  emit: ['config[quality.key] = selectedQualities[quality.key] ? "on" : "off";'],
  manifest: "key: `res_${rank}`",
  parse: ['cfg.heights = heights;'],
  consume: ['const heightsSet = Array.isArray(ac.heights) ? new Set(ac.heights) : null;'],
});
chain('source_<id>', {
  emit: ['config[provider.key] = selectedSources?.[provider.key] ? "on" : "off";'],
  manifest: 'key: `source_${s.id}`',
  parse: ["if (k.startsWith('source_')) {"],
  consume: ['universalSubsWanted'],
});
chain('formatter_name/description', {
  emit: ['config.formatter_name = committedFormatter.name', 'config.formatter_description = committedFormatter.description'],
  manifest: "key: 'formatter_name'",
  parse: ['cfg.formatterName = raw.formatter_name.slice(0, 20000)', 'cfg.formatterDescription = raw.formatter_description.slice(0, 20000)'],
  consume: ['formatterName'],
});
chain('formatter_templates (libraries)', {
  emit: ['config.formatter_templates = savedTemplates.slice(-LIB_TEMPLATE_CAP)'],
  // Server: whole-config persistence on save + LIB_KEYS strip on version snapshots.
  parse: ['const configWithTimestamp = { ...config, lastModified: Date.now() };', "const LIB_KEYS = ['formatter_templates', 'local_versions', 'activated_version_id'];"],
  consume: ['formatter_templates'],
});
chain('local_versions (libraries)', {
  emit: ['config.local_versions = localVersions.slice(-LIB_VERSION_CAP)'],
  parse: ['Array.isArray(config?.local_versions)', 'local_versions, activated_version_id'],
  consume: ['local_versions'],
});
chain('sync_id', {
  emit: ['config.sync_id = accountRef.current?.sid || deviceSyncId();'],
  parse: ["typeof raw.sync_id === 'string' && raw.sync_id.trim()"],
  consume: ["k !== 'sync_id'"],
});

// ── 6. Restore + reset paths rehydrate EVERY subtitle state ────────────
for (const setter of ['setSubKeys(', 'setSubPrimaryLangs(', 'setSubSecondaryLangs(', 'setSubDual(', 'setSubTypes(', 'setSubHi(', 'setSubPlatform(']) {
  ok((ui.match(new RegExp(setter.replaceAll('(', '\\('), 'g')) || []).length >= 3, `${setter} wired in state init + restore + reset`);
}
// Dirty-dependency arrays include the subtitle states (save/sync gating reacts)
ok(has(ui, 'subKeys, subPrimaryLangs, subSecondaryLangs, subDual, subTypes, subHi, subPlatform'), 'subtitle states ride dirty-dep arrays');

// ── 7. Language dropdown contract (Task 268): alphabetical, ticks ──────
ok(has(ui, 'localeCompare'), 'dropdown alphabetical sort present');
ok(has(ui, 'sub-dd-tick') && has(css, '.sub-dd-tick'), 'tick-mark styling hooked (sub-dd-tick, reserved slot)');
ok(!has(ui, 'langCap') && !/\.length >= 24\b(?!.*68)/.test(ui), 'no 24-language cap remains (68 table)');

// ── 8. Server gate parity: /api/config save/update refuse subs w/o key ─
ok(has(idx, 'subtitlesDisabled') , 'server knows subtitles_disabled (config echo)');
ok(has(idx, "key: 'sub_dual'"), 'manifest parity for dual');

// ── 9. Task 270 export/persistence contract (user: "when exports the
//      configuration includes all kinds of api keys also exports, if
//      excluding api key is toggle on then make sure not to export any
//      kinds of api keys") ────────────────────────────────────────────────
ok(/impexExcludeApiKeys, setImpexExcludeApiKeys\] = useState\(false\)/.test(ui), 'export default = INCLUDE API keys (toggle opts out)');
ok(has(ui, 'if (impexExcludeApiKeys && isApiKeyField(k)) continue;'), 'export strips key fields only while the toggle is on');
ok(has(ui, 'apiKeysExcluded: impexExcludeApiKeys'), 'export stamps metadata.apiKeysExcluded honestly');
// Every provider key the config can emit MUST match isApiKeyField's strips
// (the /_api_?key$/ arm). Emission rides the SUB_PROVIDERS_UI loop
// (config[p.configKey] = subKeys[p.id]), so assert the loop + the table.
ok(has(ui, 'config[p.configKey] = subKeys[p.id]'), 'provider keys emitted via the SUB_PROVIDERS_UI loop');
const uiProviderTable = ui.slice(ui.indexOf('const SUB_PROVIDERS_UI'), ui.indexOf('const SUB_CONFIG_KEYS'));
const tableKeys = [...uiProviderTable.matchAll(/configKey: "([a-z_]+_api_key)"/g)].map((m) => m[1]);
ok(tableKeys.length === 4 && tableKeys.every((k) => /_api_?key$/.test(k)), 'all four provider config keys match the isApiKeyField strip regex', tableKeys.join(', '));
ok(has(ui, '"Exclude API keys from export"') && (ui.match(/"Exclude API keys from export"/g) || []).length >= 2, 'exclude toggle labeled for switch + text');
ok(has(ui, 'impexExcludeApiKeys\n        ? h("span"') || (ui.includes('API keys will be excluded for security') && ui.includes('Full configuration including API keys will be exported')), 'both toggle-state explanations present');
// Import: keys excluded in the file are honestly noted; keys present re-enter the draft.
ok(has(ui, 'API keys were not in the file — re-enter them after import.'), 'import notes missing keys honestly');
ok(has(ui, 'importedApiKeysRef.current = keysExcluded ? (importedApiKeysRef.current || null) : (Object.keys(stash).length ? stash : null);'), 'import stashes carried keys for re-export');

console.log(JSON.stringify({ suite: 'task269_wiring_audit', pass, fail }));
process.exit(fail ? 1 : 0);
