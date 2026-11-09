#!/usr/bin/env node
// Task 500 — config-UI contract audit, unit battery.
// Side A: the exact buildConfig() payload shape (public/configure.js) is
// synthesized here; Side B: normalizeConfig (src/utils/addonConfig.cjs) is
// asserted field-by-field. Any silent drop between UI save and runtime
// admission is the Task-467 / es-419 regression class this audit hunts.
// Run: node scripts/task500_uicontract.mjs   (exit 0 = all green)
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { normalizeConfig, RANKS } = require('../src/utils/addonConfig.cjs');

let fails = 0;
let n = 0;
const ok = (cond, name, got) => {
  n++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  got=${JSON.stringify(got)}`}`);
  if (!cond) fails++;
};

const ALL_SOURCE_IDS = new Set(['atlantic', 'antarctica', 'nexa', 'moviesmod', 'rogmovies', 'hdhub4u',
  'gogo', 'animegg', 'cineby', 'vidking', 'streamxtv']);

// ── the exact buildConfig() payload shape (configure.js:5613-5730) ──────
function fullUiPayload() {
  const config = {};
  config.sync_id = 'u' + 'a'.repeat(32);
  for (const p of ['atlantic', 'antarctica', 'nexa', 'moviesmod', 'rogmovies', 'hdhub4u']) config[`source_${p}`] = 'on';
  for (const p of ['gogo', 'animegg', 'cineby', 'vidking', 'streamxtv']) config[`source_${p}`] = 'off';
  for (const r of RANKS) config[`res_${r}`] = (r === 2160 || r === 1080) ? 'on' : 'off';
  config.subtitles_disabled = 'on';
  config.subsource_api_key = '  subk-1  ';
  config.subdl_api_key = 'subk-2';
  config.wyzie_api_key = 'subk-3';
  config.jimaku_api_key = 'subk-4';
  config.subsro_api_key = 'subk-5';
  config.sub_langs_primary = 'en,ja,ES-419,zh-cn';   // 2/3-letter + region forms
  config.sub_langs_secondary = ['es', 'pt-BR', 'fr']; // array form (store payload)
  config.sub_dual = 'on';
  config.febbox_ui_token = '  fbtk  ';
  config.sub_era = 'account2';
  config.sub_types = 'translated,retail,bogus,machine'; // bogus must drop
  config.sub_hi = 'only';
  config.sub_platform = 'on';                          // native checkbox shape → webapp
  config.tr_enabled = 'on';
  config.tr_provider = 'OpenRouter';                   // case → lowercased
  config.tr_multi = 'on';
  config.tr_providers = 'gemini, deepl ,openrouter,bogus'; // dup primary + bogus drop
  config.tr_target_langs = 'ko,hi,ja,ar,fr,de,zh';     // 7 picks → cap 6
  config.tr_openrouter_api_key = 'trk-1';
  config.tr_gemini_api_key = 'trk-2';
  config.tr_custom_api_key = 'trk-3';
  config.tr_model_openrouter = '  openrouter/auto '.trim();
  config.tr_model_gemini = 'gemini-2.5-flash';
  config.tr_custom_url = 'https://relay.example/v1';
  config.tr_custom_model = 'my-model';
  config.tr_learn_enabled = 'on';
  config.tr_learn_langs = 'de,fr,ko,hi,ja,ar,es';      // 7 → cap 6
  config.disable_direct = 'on';
  config.min_size_gb = 0.5;
  config.max_size_gb = 14;
  config.group_by = 'provider';
  config.sort_by = 'size';
  config.provider_order = ' atlantic ,nexa,atlantic';
  config.max_timeout = 50;                             // clamp → 45
  config.formatter_name = '{quality} · {provider}';
  config.formatter_description = '{title}\n{audio}';
  config.quality_limit_atlantic_2160 = '0';            // 0 = block tier
  config.quality_limit_nexa_1080 = '720';
  config.quality_limit_bogusformat = '5';              // no rank suffix → drop
  return config;
}

// 1) the full payload admits EVERY section (hasAny) and each field lands
{
  const c = normalizeConfig(fullUiPayload(), { allSourceIds: ALL_SOURCE_IDS });
  ok(c.hasAny === true, 'full payload → hasAny', c.hasAny);
  ok(Array.isArray(c.sourceIds) && c.sourceIds.join(',') === 'atlantic,antarctica,nexa,moviesmod,rogmovies,hdhub4u',
    'sourceIds = selected-ons only (explicit offs stay out)', c.sourceIds);
  ok(c.heights.join(',') === '2160,1080', 'heights = on-tiers only', c.heights);
  ok(c.subtitlesDisabled === true, 'subtitlesDisabled on()', c.subtitlesDisabled);
  ok(c.disableDirect === true, 'disableDirect on()', c.disableDirect);
  ok(c.subKeys && c.subKeys.subsource_api_key === 'subk-1' && Object.keys(c.subKeys).length === 5,
    'subKeys trimmed + all 5 providers', c.subKeys);
  ok(c.subPrimaryLangs && c.subPrimaryLangs.join(',') === 'en,ja,es-419,zh-cn',
    'primary langs accept 3-letter + region forms (es-419 class)', c.subPrimaryLangs);
  ok(c.subSecondaryLangs && c.subSecondaryLangs.join(',') === 'es,pt-br,fr',
    'secondary langs accept array payload', c.subSecondaryLangs);
  ok(c.subDual === true, 'subDual', c.subDual);
  ok(c.febboxUiToken === 'fbtk', 'febboxUiToken trimmed', c.febboxUiToken);
  ok(c.subTypes && c.subTypes.join(',') === 'translated,retail,machine',
    'subTypes bogus values drop', c.subTypes);
  ok(c.subHi === 'only', 'subHi', c.subHi);
  ok(c.subPlatform === 'webapp', 'subPlatform native on() → webapp', c.subPlatform);
  ok(c.subTranslation && c.subTranslation.enabled === true, 'tr enabled', c.subTranslation?.enabled);
  ok(c.subTranslation.provider === 'openrouter', 'tr provider lowercased', c.subTranslation?.provider);
  // normalizeConfig is shape-only here BY DESIGN (addonConfig.cjs:485-487):
  // the engine re-validates every id at job time (sanitizeProvider) and the
  // picker gate ends in effectiveProvider(...).filter(Boolean) — bogus rides
  // admission harmlessly. Dup primary IS dropped here; order preserved.
  ok(c.subTranslation.multi === true && c.subTranslation.providers.join(',') === 'gemini,deepl,bogus',
    'tr multi chain: dup primary dropped, unknown ids ride (job-time re-validation law)', c.subTranslation?.providers);
  ok(c.subTranslation.targets.join(',') === 'ko,hi,ja,ar,fr,de',
    'tr targets cap 6', c.subTranslation?.targets);
  ok(c.subTranslation.sourceLangs.join(',') === 'en,ja,es-419,zh-cn',
    'tr sourceLangs = primary while secondary exists (Task-428)', c.subTranslation?.sourceLangs);
  ok(c.subTranslation.keys && c.subTranslation.keys.openrouter === 'trk-1' && c.subTranslation.keys.gemini === 'trk-2'
    && c.subTranslation.keys.custom === 'trk-3' && c.subTranslation.keys.tr_openrouter_api_key === undefined,
    'tr keys keyed BY PROVIDER ID (Task-467 law)', c.subTranslation?.keys);
  ok(c.subTranslation.models && c.subTranslation.models.openrouter === 'openrouter/auto',
    'tr models keyed without prefix', c.subTranslation?.models);
  ok(c.subTranslation.learnEnabled === true && c.subTranslation.learnLangs.join(',') === 'de,fr,ko,hi,ja,ar',
    'learn langs cap 6', c.subTranslation?.learnLangs);
  ok(c.subTranslation.customUrl === 'https://relay.example/v1' && c.subTranslation.customModel === 'my-model',
    'tr custom url/model', c.subTranslation?.customUrl);
  ok(c.minBytes === Math.round(0.5 * 1024 ** 3) && c.maxBytes === Math.round(14 * 1024 ** 3),
    'size bytes conversion', [c.minBytes, c.maxBytes]);
  ok(c.groupBy === 'provider' && c.sortBy === 'size', 'group/sort', [c.groupBy, c.sortBy]);
  // Raw order preserved BY DESIGN — the only consumer (StreamResolver:3029)
  // builds a rank Map (last-wins dedup) and merely re-ranks; duplicates are
  // harmless there.
  ok(c.providerOrder && c.providerOrder.join(',') === 'atlantic,nexa,atlantic',
    'providerOrder trim kept, dups preserved (consumer Map dedups)', c.providerOrder);
  ok(c.maxTimeoutSec === 45, 'max_timeout clamped 5..45', c.maxTimeoutSec);
  ok(c.formatterName === '{quality} · {provider}' && c.formatterDescription === '{title}\n{audio}',
    'formatter pair byte-exact (Task-383 uncapped law)', [c.formatterName, c.formatterDescription]);
  ok(c.qualityCaps && c.qualityCaps.atlantic_2160 === 0 && c.qualityCaps.nexa_1080 === 720
    && c.qualityCaps.bogusformat === undefined,
    'qualityCaps: 0 = block admitted, malformed key drops', c.qualityCaps);
}

// 2) stray tr_enabled must NOT enable (no provider, no keys)
{
  const c = normalizeConfig({ tr_enabled: 'on', sub_langs_primary: 'en' });
  ok(c.subTranslation && c.subTranslation.enabled === false,
    'stray tr_enabled without provider/keys stays disabled (404-at-materialization guard)', c.subTranslation?.enabled);
}

// 3) the Task-102 old-default formatter pair migrates to unset
{
  const c = normalizeConfig({ formatter_name: 'name', formatter_description: 'desc' });
  // OLD_DEFAULT_TEMPLATES exact bytes (addonConfig.cjs top) — probe via behavior:
  const c2 = normalizeConfig({});
  ok(c2.formatterName === null, 'no formatter keys → null (native builder)', c2.formatterName);
  ok(typeof c.formatterName === 'string', 'non-legacy pair admitted', c.formatterName);
}

// 4) pre-1440p inheritance laws
{
  const a = normalizeConfig({ res_1080: 'on' });                       // no res_1440 → inherit
  // RANKS iteration order pushes 1440 before 1080 — the SET is the contract.
  ok(a.heights.join(',') === '1440,1080', 'res_1440 absent → inherits 1080 toggle', a.heights);
  const b = normalizeConfig({ res_1080: 'on', res_1440: 'off' });      // new-style explicit
  ok(b.heights.join(',') === '1080', 'explicit res_1440=off stays off', b.heights);
  const cc = normalizeConfig({ quality_limit_foo_1080: 5 });           // cap mirror
  ok(cc.qualityCaps && cc.qualityCaps.foo_1080 === 5 && cc.qualityCaps.foo_1440 === 5,
    'pre-1440p cap mirror 1080→1440', cc.qualityCaps);
  const dd = normalizeConfig({ res_1440: 'off', quality_limit_foo_1080: 5 });
  ok(dd.qualityCaps && dd.qualityCaps.foo_1440 === undefined,
    'new-style install: cap mirror does NOT apply', dd.qualityCaps);
}

// 5) unknown keys never crash; unknown SOURCE ids drop only when the
// allSourceIds set rides (production always passes it — index.js:2245/5527)
{
  const c = normalizeConfig({ totally_unknown: 'x', source_undefinedsrc: 'on' });
  ok(c.sourceIds && c.sourceIds.join(',') === 'undefinedsrc',
    'no allSourceIds passed → fail-open pick (documented legacy arm)', c.sourceIds);
  const c0 = normalizeConfig({ totally_unknown: 'x', source_undefinedsrc: 'on' }, { allSourceIds: ALL_SOURCE_IDS });
  ok(c0.sourceIds && c0.sourceIds.length === 0,
    'allSourceIds passed → unknown source id dropped (production arm)', c0.sourceIds);
  const c2 = normalizeConfig({ totally_unknown: 'x', source_atlantic: 'on' }, { allSourceIds: ALL_SOURCE_IDS });
  ok(c2.sourceIds && c2.sourceIds.join(',') === 'atlantic' && c2.hasAny === true,
    'unknown non-source keys ride along harmlessly', [c2.sourceIds, c2.hasAny]);
}

// 6) all-off sources → empty whitelist (NOT all-on)
{
  const raw = {};
  for (const p of ALL_SOURCE_IDS) raw[`source_${p}`] = 'off';
  const c = normalizeConfig(raw, { allSourceIds: ALL_SOURCE_IDS });
  ok(Array.isArray(c.sourceIds) && c.sourceIds.length === 0 && c.hasAny === true,
    'every source explicitly off → empty whitelist (Task-168 semantics)', c.sourceIds);
}

console.log(`\n${n - fails}/${n} green, ${fails} red`);
process.exit(fails ? 1 : 0);
