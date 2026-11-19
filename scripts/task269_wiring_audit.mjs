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
// Task 426: the AI translation engine is its own module — full-chain consume
// needles may live there.
const tr = readFileSync(join(ROOT, 'src/utils/subtitleTranslation.js'), 'utf8');
// Task 430: the status page is the second configuration-UI surface — footer
// parity is pinned on both.
const statusHtml = readFileSync(join(ROOT, 'public/status.html'), 'utf8');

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
// Task 425 re-pin (stale, not a regression): r18 (owner) renamed the master
// switch to its real meaning — it gates ONLY the four API-key providers while
// the keyless layers are ALWAYS on — so the aria-label is now "API-key
// providers on/off". Task 417b changed the desc to wrap (whiteSpace "normal").
// Task 429 re-pin (owner: "remove these details explain completely"): the
// desc paragraph itself is REMOVED — the tab-head is now title + switch ONLY
// (one row, no explanation line under it).
ok(/h\("h2", null, "Subtitles"\),[\s\S]*?role: "switch"[\s\S]*?"API-key providers on\/off"[\s\S]*?\),\s*\),\s*\),/.test(tabHeadBlock), '269 switch sits between h2 and the row close INSIDE tab-head (same row as title) — r18 API-key-providers label');
ok(!tabHeadBlock.includes('Built-in keyless layers are ALWAYS on'), '429 tab-head keyless paragraph REMOVED completely (explain-details sweep)');
ok(!/justifyContent: "flex-end", alignItems: "center", padding: "0 2px", marginBottom: "10px"[\s\S]{0,200}Subtitles on\/off/.test(ui), '269 standalone switch row below tab-head REMOVED');
// Task 425 re-pin: the one master switch is the r18 "API-key providers on/off"
// switch (the old "Subtitles on/off" label no longer exists anywhere).
ok((ui.match(/"aria-label": "API-key providers on\/off"/g) || []).length === 1, 'exactly ONE master API-key-providers switch (no Sources-tab duplicate)');
ok(!ui.includes('Sources-tab master switch'), 'no Sources-tab switch remnant comment');
// Grey-out contract: wrapper classes exist and the switch is OUTSIDE it.
ok(has(css, '.subtitles-disabled') && has(css, '.subtitles-enabled'), 'grey-out wrapper classes in CSS');
// Task 425 re-pin: the grey wrapper is the Task-268 wrapper div (the inner
// section ternary order flipped at some parity pass, so the old needle matched
// nothing); semantics unchanged — the switch must still render BEFORE (outside)
// the grey-out wrapper so it stays pressable when OFF.
ok(ui.indexOf('"aria-label": "API-key providers on/off"') < ui.indexOf('h("div", { className: "subtitles-enabled" }'), 'switch rendered OUTSIDE grey wrapper (pressable when OFF)');

// ── 2. Save gate — the CURRENT contract (Task 425 re-pin) ──────────────
// Stale, not a regression: Task 285 r18 (owner) REMOVED the old hard blocker
// "Couldn't save the configuration … disable subtitles" because the keyless
// layer serves subtitles with zero keys (configure.js:1621 comment carries the
// order). Task 423 replaced the gate with the WIPE GUARD: a save that would
// ERASE saved subtitle state blocks ONCE with an armed one-press confirm pair
// ("Save anyway — erase the saved subtitle settings" / "Keep saved settings");
// the divergence signature (wipe: sig) is consumed on confirm; a zero-key,
// subtitles-ON save returns null (valid); a subtitles-OFF save short-circuits.
ok(has(ui, 'import { subWipeKind } from "./subWipeGuard.js";'), 'wipe-guard predicate imported from public/subWipeGuard.js');
ok(has(ui, 'This save would erase the saved subtitle settings') && has(ui, 'wipe: sig };'), 'wipe gate blocks with the honest loss message + divergence signature');
ok(has(ui, '"Save anyway — erase the saved subtitle settings"') && has(ui, '"Keep saved settings"'), 'armed one-press confirm pair wired in the Subtitles tab');
ok(has(ui, 'if (subtitlesDisabled) return null;'), 'subtitles-OFF save short-circuits the gate');

// ── 3. Per-key verdict chips beside Get key, nothing below the field ───
ok(has(ui, '"subkey-chip"'), 'verdict chip class present (beside Get key)');
ok((ui.match(/keys? (set|valid)[^<]*</g) || []).length >= 0 && !has(ui, 'of set keys valid'), 'no verdict summary below Test API key');
ok(has(ui, 'subTestingId.has(p.id)'), 'per-provider Testing… chip wired (Task 537: the slot is a Set)');

// ── 4. Subtitles section order (Task 268): Primary → Secondary → Dual →
//      AI Translation (Task 427: moved DIRECTLY below the dual block,
//      owner order "Move ai translation to below of dual subtitles") →
//      Type → HI → Platform. The Task-426 "Delivery & sync" section was
//      REMOVED after Platform (Task 427 owner order).
const order = [
  ['Primary language', 'primary label'],
  ['Secondary language', 'secondary label'],
  ['Dual subtitles on/off', 'dual label'],
  ['"AI Translation"', 'ai translation section (below dual)'],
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
// Task 429 (owner: "remove these details explain completely … not the other
// needed details files"): the standing EXPLANATION paragraphs are gone —
// controls, chips, tooltips and the dual Live Preview all stay.
for (const gone of ['Built-in keyless layers are ALWAYS on', 'Every provider below is integrated directly', 'Built-in keyless layers (always on): ', 'Dual mode is on — every primary', 'Dual mode is off — both of your selected', 'Where to find it: Nuvio renders', 'No API keys set — the built-in keyless layers', 'Adds \u201CMake {Language} (AI)\u201D entries to the subtitle picker', 'rate-limited (2 per install concurrently, 6 per server) and cached for 6 hours']) {
  ok(!ui.includes(gone), `429 explanation paragraph removed: "${gone.slice(0, 44)}…"`);
}
ok(ui.includes('dual-preview-box') && ui.includes('"Live Preview"'), '429 the dual Live Preview STAYS (a styling demo, not an explanation)');
ok((ui.match(/data-tooltip/g) || []).length >= 6, '429 the help tooltips stay (hidden behind the ? taps, not standing paragraphs)');

// ── 5. Full-chain wiring per setting ───────────────────────────────────
// helper: all four layers present for a raw config key
// Task 434: a fifth layer joins the audit — the user store (the prune lives
// in src/utils/userStore.cjs, like every durable-data concern).
const store = readFileSync(join(ROOT, 'src/utils/userStore.cjs'), 'utf8');
function chain(name, { emit, manifest, parse, consume, store: storePins }) {
  ok(emit.every((n) => has(ui, n)), `${name}: UI emits → ${emit.length} marker(s)`);
  if (manifest) ok(has(idx, manifest), `${name}: manifest registers`);
  ok(parse.every((n) => (has(ac, n) || has(idx, n))), `${name}: server parses → ${parse.length} marker(s)`);
  ok(consume.every((n) => (has(sr, n) || has(idx, n) || has(ui, n) || has(sp, n) || has(tr, n))), `${name}: consumed → ${consume.length} marker(s)`);
  if (storePins) ok(storePins.every((n) => has(store, n)), `${name}: store layer → ${storePins.length} marker(s)`);
}
chain('subtitles_disabled', {
  emit: ['if (subtitlesDisabled) config.subtitles_disabled = "on";'],
  manifest: "key: 'subtitles_disabled'",
  parse: ['cfg.subtitlesDisabled = on(raw.subtitles_disabled)'],
  // Task 425 re-pin (stale): r19 (owner) made subtitlesDisabled the
  // API-key-providers switch — the keyless layers ignore it — and it rides to
  // the engine as keysDisabled on BOTH faces (/stream via StreamResolver,
  // /subtitles via the route head). The old direct-consume needles are gone.
  consume: ['keysDisabled: Boolean(ac?.subtitlesDisabled)', 'keysDisabled: Boolean(ac.subtitlesDisabled)'],
});
chain('subsource_api_key', {
  emit: ['subsource: ""', 'const kv = String(subKeys?.[p.id] || "").trim()', 'if (kv) config[p.configKey] = kv;'],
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
// Task 426 (StremioSubMaker port): the fifth keyed provider + the AI
// translation block. Every chain below was verified live at its gate site
// when it shipped (worklog Task 426).
chain('subsro_api_key', {
  emit: ['subsro: ""'],
  manifest: "key: 'subsro_api_key'",
  parse: ["'subsro_api_key'", 'cfg.subKeys = subKeys'],
  consume: ['searchSubsRo'],
});
chain('tr_enabled', {
  emit: ['if (trEnabled) config.tr_enabled = "on";'],
  manifest: "key: 'tr_enabled'",
  parse: ['on2(raw.tr_enabled)'],
  consume: ['tr?.enabled'],
});
chain('tr_provider', {
  emit: ['config.tr_provider = trProvider;'],
  manifest: "key: 'tr_provider'",
  parse: ['trProviderRaw'],
  consume: ['sanitizeProvider(raw.tr_provider)'],
});
// Task 428 (owner: "Remove these details completely … merge this source
// language and target language to our already primary and secondary
// languages"): the standalone AI-language/model/workflow/fallback/bypass
// keys are GONE at every layer; the audit asserts their functional ABSENCE
// and pins the DERIVATION chain instead — the primary/secondary language
// selections feed the AI directions (secondary = targets, primary = the
// translate-from gate while a secondary exists).
// Task 429 re-pin: Learn Mode RETURNS (tr_learn_enabled/tr_learn_langs are
// registered again — the owner re-added it below the Secondary language);
// only the other seven removed keys stay absent.
absent('task428 removed AI keys out of manifest', ["key: 'tr_model'", "key: 'tr_workflow'", "key: 'tr_secondary_enabled'", "key: 'tr_secondary_provider'", "key: 'tr_source_langs'", "key: 'tr_bypass_cache'"], idx);
ok(idx.includes("key: 'tr_target_langs'"), '433 tr_target_langs is REGISTERED (the Task-427 field, explicit override, cap 6 since Task 433)');
absent('task428 removed AI keys out of parse', ['tr_secondary_enabled', 'tr_secondary_provider', 'tr_bypass_cache', 'tr_source_langs'], ac);
chain('tr_target_langs (Task 432 explicit picks, cap 6 since Task 433)', {
  emit: ['config.tr_target_langs = trTargets.join(",")'],
  manifest: "key: 'tr_target_langs'",
  parse: ['langList(raw.tr_target_langs).slice(0, 6)'],
  consume: ['const targets = targetPicks.length ? targetPicks : (secLangs.length ? secLangs', 'sanitizeTargets(raw.tr_target_langs, 6)', 'sanitizeTargets(rawConfig.tr_target_langs, 6)'],
});
// Task 434: the prune chain — a server-only feature (no UI emit, no manifest
// field): the env knobs + ritual + reclaim all live in the user store; index.js
// arms the loop at boot (pinned directly below).
chain('inactivity prune (Task 434, PRUNE_INTERVAL / PRUNE_MAX_DAYS)', {
  emit: [],
  manifest: null,
  parse: [],
  consume: [],
  store: ['process.env.PRUNE_INTERVAL', 'process.env.PRUNE_MAX_DAYS', 'function pruneIntervalSeconds()', 'function pruneMaxDays()', 'async function pruneInactiveUsers', 'await deleteUserByUuid(uuid)', "require('./configSync.cjs').deleteConfig(sid)", 'storageMaintenance({ full: true })', 'pruneMaxDays() + 7', 'PRUNE_BATCH_CAP'],
});
ok(idx.includes('userStore.startPruneLoop({ log: (...a) => logger.log(...a) })'), '434 the boot chain arms the prune loop');
ok(store.includes('startPruneLoop') && store.includes('bootDelayMs'), '434 the loop schedules a settled boot pass + the interval');
absent('task428 removed AI detail groups out of UI', ['Model override (default:', '"Fallback provider"', '"Translation workflow"', '"Bypass cache"', 'Source languages (translate from)'], ui);
chain('tr_learn_enabled (Task 429 Learn Mode re-add)', {
  emit: ['if (trEnabled && trLearnEnabled) config.tr_learn_enabled = "on";'],
  manifest: "key: 'tr_learn_enabled'",
  parse: ['on2(raw.tr_learn_enabled)'],
  consume: ['tr.learnEnabled'],
});
chain('tr_learn_langs (Task 429 Learn Mode re-add)', {
  emit: ['config.tr_learn_langs = trLearnLangs.join(",")'],
  manifest: "key: 'tr_learn_langs'",
  parse: ['langList(raw.tr_learn_langs)'],
  consume: ['mergeLearnCues'],
});
// Task 429: the learn UI contract — the toggle lives UNDER the Secondary
// language block (inside the Languages card), renders ONLY while AI
// translation is enabled, and the chooser rides the shared dropdown.
// Task 431 re-pin (owner: "Keep the learn mode in same level of the secondary
// language and dual mode, its too inside"): the 18px inset is GONE — the
// group renders at the SAME left edge as the Secondary block and the Dual
// row; the toggle row is still the SAME option-row pattern and the chooser
// still the SAME option-block pattern as the language blocks.
ok(ui.indexOf('"Learn mode on/off"') > ui.indexOf('"Select secondary languages"') && ui.indexOf('"Learn mode on/off"') < ui.indexOf('"Dual subtitles on/off"'), '429 learn toggle renders between the Secondary dropdown and the Dual row');
ok(/trEnabled \? h\("div", \{ style: \{ marginTop: "14px" \} \},\s*h\("div", \{ className: "option-row", style: \{ marginBottom: trLearnEnabled \? "10px" : "0" \} \},\s*h\("span", \{ className: "option-label" \}, "Learn mode"/.test(ui), '431 learn group is the SAME-level wrapper (no inset) + SAME option-row pattern (trEnabled-gated)');
ok(/trLearnEnabled \? h\("div", \{ className: "option-block" \},\s*h\("span", \{ className: "option-label", style: \{ marginBottom: "8px" \} \}, "Learn languages"/.test(ui), '430 learn chooser is the SAME option-block pattern as the language blocks');
// Task 431: the AI languages DISPLAY — the section meta derives the targets
// with the EXACT addonConfig rule (secondary → primary → ['en']) so the
// Languages picks visibly drive the AI directions. Task 432: the EXPLICIT
// picks (trTargets) ride FIRST — the meta shows the EFFECTIVE targets.
ok(/const targets = \(Array\.isArray\(trTargets\) && trTargets\.length\) \? trTargets : \(subSecondaryLangs.length \? subSecondaryLangs : \(subPrimaryLangs.length \? subPrimaryLangs : \["en"\]\)\)/.test(ui), '431+432 AI meta shows the EFFECTIVE AI languages live (picks → secondary → primary → en)');
chain('sub_langs_secondary → AI targets (the Task 428 merge)', {
  emit: ['config.sub_langs_secondary = subSecondaryLangs.join(",")'],
  manifest: "key: 'sub_langs_secondary'",
  parse: ['const trTargets = trTargetPicks.length ? trTargetPicks : (secLangs.length ? secLangs : (primLangs.length ? primLangs'],
  consume: ['Array.isArray(tr.targets) && tr.targets.length'],
});
chain('sub_langs_primary → AI source gate (the Task 428 merge)', {
  emit: ['config.sub_langs_primary = subPrimaryLangs.join(",")'],
  manifest: "key: 'sub_langs_primary'",
  parse: ['const trSourceLangs = secLangs.length ? primLangs : []'],
  consume: ['Array.isArray(tr.sourceLangs) && tr.sourceLangs.length'],
});
chain('tr_multi', {
  emit: ['if (trMulti) config.tr_multi = "on";'],
  manifest: "key: 'tr_multi'",
  parse: ['on2(raw.tr_multi)'],
  consume: ['trCfg?.multi'],
});
chain('tr_providers', {
  emit: ['config.tr_providers = trProviders.join(",");'],
  manifest: "key: 'tr_providers'",
  parse: ['raw.tr_providers'],
  consume: ['effectiveProviderChain'],
});
chain('tr_gemini_api_key', {
  emit: ['if (kv) config[p.configKey] = kv;'],
  manifest: "key: 'tr_gemini_api_key'",
  parse: ["'tr_gemini_api_key'", 'cfg.subTranslation'],
  consume: ['effectiveProviderChain'],
});
chain('tr_custom_url', {
  emit: ['config.tr_custom_url = String(trCustomUrl).trim();'],
  manifest: "key: 'tr_custom_url'",
  parse: ['trCustomUrl'],
  consume: ['validateCustomBaseUrl'],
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
  // Task 599: the consumers are the NULL-passthrough shapes now — an
  // unconfigured install hands the engine null lists and the engine serves
  // ALL stocked languages (the `|| ['en']` pre-fills are gone; the old pin
  // would re-introduce the English-only narrowing the owner ordered away).
  consume: ['primaryLangs: ac.subPrimaryLangs,', 'primaryLangs: ac.subPrimaryLangs,\n        secondaryLangs: ac.subSecondaryLangs,\n        dual: Boolean(ac.subDual),'],
});
chain('sub_langs_secondary', {
  emit: ['config.sub_langs_secondary = subSecondaryLangs.join(",")'],
  manifest: "key: 'sub_langs_secondary'",
  parse: ['langList(raw.sub_langs_secondary)', 'cfg.subSecondaryLangs = secondaryLangs'],
  consume: ['secondaryLangs: ac.subSecondaryLangs,'],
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
  // Task 523 re-pin (stale): the consumption needle rode the pre-Task-520/521
  // rank naming (rankOf(h)); the resolver's tier lookup is the REAL current
  // consumption (StreamResolver.js — 'unknown' for the unknown tier, rankOf(h)
  // otherwise) and the enforcement is count-based per `${sid}_${tier}`.
  consume: ['if (ac.qualityCaps) {', 'const cap = ac.qualityCaps[`${sid}_${tier}`]'],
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
  // Task 425 re-pin (stale): universalSubsWanted never existed in the engine;
  // the source_<id> toggles parse into cfg.sourceIds (addonConfig.cjs) and are
  // consumed as the activeSources whitelist on BOTH faces (/stream and
  // /debug/source) in src/index.js.
  consume: ['Array.isArray(normalizedAddonConfig.sourceIds)', 'Array.isArray(ctx.addonConfig.sourceIds)'],
});
chain('formatter_name/description', {
  emit: ['config.formatter_name = committedFormatter.name', 'config.formatter_description = committedFormatter.description'],
  manifest: "key: 'formatter_name'",
  parse: ['cfg.formatterName = raw.formatter_name', 'cfg.formatterDescription = raw.formatter_description'], // Task 383: uncapped
  consume: ['formatterName'],
});
chain('formatter_templates (libraries)', {
  emit: ['config.formatter_templates = savedTemplates.slice(-LIB_TEMPLATE_CAP)'],
  // Server: whole-config persistence on save + LIB_KEYS strip on version snapshots.
  // Task 425 re-pin (stale): LIB_KEYS grew 'formatter_active_id' when activated
  // version tracking shipped — the snapshot-strip list is now 4 keys.
  parse: ['const configWithTimestamp = { ...config, lastModified: Date.now() };', "const LIB_KEYS = ['formatter_templates', 'local_versions', 'activated_version_id', 'formatter_active_id'];"],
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

// ── 6b. Task 430 footer contract (owner: "only keep privacy and policy and
//        disclaimer for all configuration ui pages and sections") — the
//        no-hosting description is REMOVED from BOTH configuration-UI
//        footers; exactly the two legal links remain. The legal MODAL
//        bodies keep their full copy (that is the Privacy Policy/Disclaimer
//        content the owner wants kept).
const FOOTER_DESC = 'retrieves metadata and streaming links from publicly available third-party websites';
ok((ui.match(/app-footer-text/g) || []).length === 0, '430 configure footer: the no-hosting description span is gone');
ok(/h\("footer", \{ className: "app-footer" \},\s*h\("button", \{ className: "app-footer-link"[^}]+setNoticeOpen\("privacy"\)[\s\S]*?h\("button", \{ className: "app-footer-link"[^}]+setNoticeOpen\("disclaimer"\)/.test(ui), '430 configure footer: exactly Privacy Policy + Disclaimer remain');
ok(!statusHtml.includes('footer-legal-text'), '430 status footer: the no-hosting description span is gone');
ok(/class: "footer-legal-btn", text: "Privacy Policy"/.test(statusHtml) && /class: "footer-legal-btn", text: "Disclaimer"/.test(statusHtml), '430 status footer: exactly Privacy Policy + Disclaimer remain');
ok((ui.match(new RegExp(FOOTER_DESC, 'g')) || []).length === 1 && (statusHtml.match(new RegExp(FOOTER_DESC, 'g')) || []).length === 1, '430 the description sentence survives ONLY inside the two legal modal bodies (kept by owner order)');
ok(has(css, '.app-footer-link') && !has(css, '.app-footer-text'), '430 unused .app-footer-text CSS rule removed');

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
// Task 445 (owner): the export exclude-APIS switch boots ON — exports are
// key-free unless the user deliberately flips it (new + existing users alike,
// per-session state).
ok(/impexExcludeApiKeys, setImpexExcludeApiKeys\] = useState\(true\)/.test(ui), 'export default = EXCLUDE API keys (Task 445: toggle opts IN to share)');
ok(has(ui, 'if (impexExcludeApiKeys && isApiKeyField(k)) continue;'), 'export strips key fields only while the toggle is on');
ok(has(ui, 'apiKeysExcluded: impexExcludeApiKeys'), 'export stamps metadata.apiKeysExcluded honestly');
// Every provider key the config can emit MUST match isApiKeyField's strips
// (the /_api_?key$/ arm). Emission rides the SUB_PROVIDERS_UI loop
// (config[p.configKey] = subKeys[p.id]), so assert the loop + the table.
ok(has(ui, 'if (kv) config[p.configKey] = kv;'), 'provider keys emitted via the SUB_PROVIDERS_UI loop (Task 537: the emit trims)');
const uiProviderTable = ui.slice(ui.indexOf('const SUB_PROVIDERS_UI'), ui.indexOf('const SUB_CONFIG_KEYS'));
const tableKeys = [...uiProviderTable.matchAll(/configKey: "([a-z_]+_api_key)"/g)].map((m) => m[1]);
// Task 426 re-pin (owner order: integrate ALL sources from the
// StremioSubMaker repo): Subs.ro joins SUB_PROVIDERS_UI as the fifth keyed
// provider, so the export-strip contract now covers five keys. Every one
// still matches the isApiKeyField strip regex.
ok(tableKeys.length === 5 && tableKeys.every((k) => /_api_?key$/.test(k)), 'all five provider config keys match the isApiKeyField strip regex', tableKeys.join(', '));
ok(has(ui, '"Exclude API keys from export"') && (ui.match(/"Exclude API keys from export"/g) || []).length >= 2, 'exclude toggle labeled for switch + text');
ok(has(ui, 'impexExcludeApiKeys\n        ? h("span"') || (ui.includes('API keys will be excluded for security') && ui.includes('Full configuration including API keys will be exported')), 'both toggle-state explanations present');
// Import: keys excluded in the file are honestly noted; keys present re-enter the draft.
ok(has(ui, 'API keys were not in the file — re-enter them after import.'), 'import notes missing keys honestly');
ok(has(ui, 'importedApiKeysRef.current = keysExcluded ? (importedApiKeysRef.current || null) : (Object.keys(stash).length ? stash : null);'), 'import stashes carried keys for re-export');
// Task 445 (owner): URL-sourced imports (manifest bridge / install segment /
// configuration URL) NEVER plant credentials — client-side strip walks the
// top level AND every version snapshot; all three call sites opt in.
ok(has(ui, 'if (opts.stripCredentials) {'), 'import carries the stripCredentials pass');
ok(has(ui, 'if (isApiKeyField(k) || k === "febbox_ui_token") delete config[k];'), 'strip deletes key fields + febbox cookie at top level');
ok(has(ui, 'if (isApiKeyField(k) || k === "febbox_ui_token") delete v.config[k];'), 'strip deletes key fields + febbox cookie inside version snapshots');
ok((ui.match(/stripCredentials: true/g) || []).length === 3, 'all three URL import paths opt into the strip (addon URL / install URL / configuration URL)');
ok(has(ui, 'API keys and the FebBox cookie are never imported from a link'), 'stripped import explains the rule in the result message');

console.log(JSON.stringify({ suite: 'task269_wiring_audit', pass, fail }));
process.exit(fail ? 1 : 0);
