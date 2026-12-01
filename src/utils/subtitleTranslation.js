// ─── Task 426: AI subtitle translation engine ────────────────────────────
// Feature port ordered by the owner ("integrate from all features, all
// subtitles sources, all ai translation providers … also add experimental
// mark for dual subtitles" — github.com/xtremexq/StremioSubMaker). Protocol
// knowledge (endpoints, request shapes, the XML-tags workflow, the
// loading-then-reselect flow) is credited to that repo (AGPL-3.0); the
// implementation is written for THIS addon's engine — cue pipeline, ref
// security model (allowlisted hosts, capability tokens, no keys in URLs),
// cache/sanitize layers and config plumbing are all PhoeniX-native.
//
// Task 427 additions (owner: "use extended languages list from the repo …
// add multiple providers for ai translation … add all other remaining
// features that we don't have from that repo for subtitles"):
//   • Smart caching (the repo's shared translation database, server-local):
//     the job key hashes the SOURCE IDENTITY with the capability token
//     stripped — two installs translating the same file share one job.
//
// Task 428 simplification (owner: "Remove these details completely … add a
// option for tick box with multiple providers … merge this source language
// and target language to our already primary and secondary languages"):
//   • The four-workflow selector, the model override, Learn Mode and bypass
//     cache are REMOVED — every job runs the xml default (best sync), the
//     registry model defaults, plain translated output, cached results.
//   • The fallback provider PAIR generalizes into an ordered provider CHAIN
//     (tr_multi tick + tr_providers): a failed batch walks the chain and
//     every provider's verdict rides the final error.
//   • The translation directions DERIVE from the install's own language
//     selections: targets = the secondary languages (or the primary when
//     none), the source gate = the primary languages while a secondary
//     exists. No standalone tr_target_langs / tr_source_langs keys.
//
// Task 429 re-add (owner: "Add learn mode below of the secondary language,
// after they enable ai translation then only show that settings to toggle on
// for learn mode and show the language choose option. Make sure learn mode
// works as well."):
//   • Learn Mode returns (the Task-427 port, same engine shape): learnLangs
//     mint "Learn {Language} (AI)" picker entries whose refs carry ln=1 and
//     whose output is dual-language cues — translation bold on top, the
//     original line beneath (mergeLearnCues, the dual merge's visual
//     contract; an untranslated/identical line never ships a duplicate).
//   • The job key hashes ln again — a learn track and its plain sibling are
//     DIFFERENT caches (the same source can serve both).
//   • Config: tr_learn_enabled + tr_learn_langs (UI toggle + language
//     chooser under the Secondary language, gated on AI translation being
//     enabled) + the TR_LEARN_* env rung. Combined minting stays capped
//     (targets + learn ≤ the picker cap — 36 since Task 433, the exact
//     6-targets × 6-source-tracks worst case; learnLangs ≤ 6).
//
// Task 430 (owner: "Check why is it showing 429 from render and try with
// different methods to make it work"):
//   • ROOT CAUSE (reproduced live on prod 2026-11-02): the keyless Google
//     Translate provider had exactly ONE method — translate_a/single
//     client=gtx GET — and Render's shared datacenter egress IP is
//     IP-throttled on it (the provider test answered HTTP 429 twice in 51s;
//     the Task-426/427/428 recorded throttle class).
//   • FIX — the keyless endpoint is METHOD-WALKED: four methods spanning
//     two hosts × two paths × two verbs (single GET, single POST-form,
//     translate_a/t GET, clients5.google.com dict-chrome-ex GET). A 429 on
//     one method walks to the next (sticky: the last method that answered
//     rides first); every method parses into the SAME segment-pair contract
//     and the ||| delimiter group-split (measured: ||| survives the t-shape
//     translation). Non-429 errors stay honest single-shot failures.
//   • Group calls are paced 300ms apart so a long job cannot burst its way
//     into the throttle window.
//
// Design contract (mirrors the engine's laws):
//   • The picker gains "Make {Language} (AI)" entries ONLY on the /subtitles
//     route (never on /stream cards) and ONLY when the install configured a
//     translation provider + target languages.
//   • Materialization NEVER blocks on the AI: the first request for a
//     not-yet-translated track starts a background job and serves a loading
//     VTT within the route's 12s wall; the player re-fetches (reselect) and
//     gets the finished translation from the job cache. A failed job serves
//     an honest error cue — never an endless loading loop.
//   • API keys NEVER ride track URLs: the xlat ref carries the capability
//     token (ref.k); keys resolve server-side from the install vault, the
//     config-store row, or the operator's env (same rung order as the sub
//     providers).
//   • The Custom provider endpoint is the user's own URL — private-network
//     targets are refused (SSRF guard, SubMaker's validateCustomBaseUrl
//     doctrine) and the scheme must be https.

import crypto from 'node:crypto';
import { parseCues, cuesToVtt } from './subtitleText.js';
// Task 426 egress-guard: the unofficial GT dial below is PINNED-origin
// checked with the addon's own egress policy helpers (the census counts
// this file guarded — no bare outbound dials).
import { isPublicHttpUrl, guardedDispatcher, isPrivateHost } from './egress-guard.cjs';

const UA_PHOENIX = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';

// ─── Provider registry (all 11 SubMaker providers) ───────────────────────
// keyRequired=false → keyless (googletranslate unofficial endpoint; custom
// = the user's own OpenAI-compatible server, may be keyless too).
// defaultModel values: 'gemini-flash-latest'-style aliases are the upstream
// stable aliases (they auto-track the current generation, per SubMaker's
// config default). Task 428: the tr_model override is REMOVED — the
// registry default (or the custom provider's model) always rides.
// Task 437 default-model refresh (owner: "make sure AI TRANSLATE WORKS
// perfectly for all ai providers and their api keys") — every default was
// re-verified against the provider's OWN docs/catalog on 2026-11-02:
//   openai      gpt-4o-mini          → gpt-6-luna       (retires 2027-01-14;
//       OpenAI docs: "GPT-6 Luna ... cost-sensitive, high-volume workloads")
//   anthropic   claude-3-5-haiku-latest → claude-haiku-5-5 (current Haiku,
//       $0.10/$0.50 per MTok — the 3.5 generation is two behind)
//   deepseek    deepseek-chat        → deepseek-flash   (current pricing-page
//       id = DeepSeek-V4.1-Flash-1017; "deepseek-chat" no longer listed)
//   xai         grok-2-latest        → grok-4.7         (grok-2 family retired;
//       docs.x.ai quickstart: "call grok-4.7")
//   openrouter  openai/gpt-4o-mini   → openai/gpt-6-luna (live /api/v1/models)
//   cfworkers   @cf/meta/llama-3.1-8b-instruct → @cf/meta/llama-3.1-8b-instruct-fp8
//       (the non-fp8 id is REMOVED from the Workers AI catalog — the page
//       answers "Model not available" for it; fp8 is the live replacement)
//   mistral     mistral-small-latest stays (API verified live).
//   gemini      gemini-flash-latest  → gemini-3.8-flash (Task 453, owner:
//       "Gemini api key is showing invalid even if its valid and working" —
//       the key was NEVER invalid; MEASURED LIVE 2026-11-04 with the owner's
//       own new-format AQ. AI-Studio key: it authenticates cleanly, but
//       models/gemini-2.5-flash answers 404 "no longer available to new
//       users. Please update your code to use models/gemini-3.8-flash"
//       (Google's OWN error text) and the flash-latest alias is unreliable
//       for new projects — while gemini-3.8-flash passes auth and reports
//       the honest free-tier verdict (20 RPD). New-format keys get a green
//       Valid chip on a fresh day instead of a dead model error).
// Task 466 (owner: "there is no any option for any of the provider to choose
// the ai model where the real repo has an option to choose ai model for each
// of the ai providers"): per-provider MODEL SELECTION returns. Every keyed
// provider can carry a curated `models` fallback list (only entries MEASURED
// against the provider's own catalog/API this session — never guessed), a
// `modelListable` flag (the /api/subtitles/tr-models endpoint lists the
// provider's LIVE catalog through the user's own key), and the install's
// per-provider pick rides tr_model_<id> (trCfg.models — see
// rememberTrConfig/effectiveProvider). The registry default stays the
// single source of truth when the install never picked.
//   gemini — gemini-3.8-flash verified live (Task 453 prod verdict +
//     Google's own 'use models/gemini-3.8-flash' error text);
//   openrouter — openai/gpt-6-luna default rides; the live catalog
//     (openrouter.ai/api/v1/models, public) is the real list, the curated
//     entries are the free-tier models measured 200 OK this session.
export const TR_PROVIDERS = Object.freeze([
  // Task 468: the DEFAULT moved gemini-3.8-flash → gemini-3.1-flash-lite.
  // MEASURED on prod (owner key): lite = valid "Hallo Welt." in 570ms (fast
  // lane passes) while 3.8-flash — a Gemini-3 model whose thinking CANNOT be
  // disabled (thinkingBudget 0 accepted but the model still thinks) — never
  // finishes inside the fast cap (8.2s timeout ×3). The owner's own picker
  // screenshot had gemini-3.1-flash-lite selected. 3.8-flash + 3-flash-
  // preview stay curated (job lane uses them fine on the 90s budget).
  { id: 'gemini', label: 'Google Gemini', configKey: 'tr_gemini_api_key', keyRequired: true, defaultModel: 'gemini-3.1-flash-lite', models: ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3-flash-preview'], modelListable: true, keyHint: 'aistudio.google.com — free tier available' },
  { id: 'openai', label: 'OpenAI', configKey: 'tr_openai_api_key', keyRequired: true, defaultModel: 'gpt-6-luna', models: ['gpt-6-luna'], modelListable: true, keyHint: 'platform.openai.com' },
  { id: 'anthropic', label: 'Anthropic Claude', configKey: 'tr_anthropic_api_key', keyRequired: true, defaultModel: 'claude-haiku-5-5', models: ['claude-haiku-5-5'], modelListable: true, keyHint: 'console.anthropic.com' },
  { id: 'deepl', label: 'DeepL', configKey: 'tr_deepl_api_key', keyRequired: true, defaultModel: '', models: [], modelListable: false, keyHint: 'free keys end with :fx' },
  { id: 'deepseek', label: 'DeepSeek', configKey: 'tr_deepseek_api_key', keyRequired: true, defaultModel: 'deepseek-flash', models: ['deepseek-flash'], modelListable: true, keyHint: 'platform.deepseek.com' },
  { id: 'xai', label: 'xAI (Grok)', configKey: 'tr_xai_api_key', keyRequired: true, defaultModel: 'grok-4.7', models: ['grok-4.7'], modelListable: true, keyHint: 'console.x.ai' },
  { id: 'mistral', label: 'Mistral', configKey: 'tr_mistral_api_key', keyRequired: true, defaultModel: 'mistral-small-latest', models: ['mistral-small-latest'], modelListable: true, keyHint: 'console.mistral.ai' },
  { id: 'openrouter', label: 'OpenRouter', configKey: 'tr_openrouter_api_key', keyRequired: true, defaultModel: 'openai/gpt-6-luna', models: ['openai/gpt-6-luna', 'nvidia/nemotron-3.5-lightning:free', 'recursive/flint-v1.0:free'], modelListable: true, keyHint: 'openrouter.ai — one key, many models' },
  { id: 'cfworkers', label: 'Cloudflare Workers AI', configKey: 'tr_cloudflare_api_key', keyRequired: true, defaultModel: '@cf/meta/llama-3.1-8b-instruct-fp8', models: ['@cf/meta/llama-3.1-8b-instruct-fp8'], modelListable: true, keyHint: 'format: ACCOUNT_ID|API_TOKEN' },
  { id: 'googletranslate', label: 'Google Translate', configKey: '', keyRequired: false, defaultModel: '', models: [], modelListable: false, keyHint: 'no key needed — unofficial free endpoint (walks 4 request methods; Google still IP-throttles some datacenter hosts — a keyed provider is the most reliable path)' },
  // Task 468 (owner: "subtitlecat … has translate option in website where it
  // translates to real working exact translation for all countries languages
  // … make it add also for ai translation without needing for api keys. Do
  // proper scraping"): the owner asked for subtitlecat.com's translate engine
  // as a KEYLESS translation lane. MEASURED FIRST (their own js, fetched
  // 2026-11-05): https://www.subtitlecat.com/js/translate.js —
  // translate_one_line() dials
  // https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=
  // <lang>&dt=t&q=<line> line-by-line — exactly the free-GT walk this engine
  // already ships (GT_METHODS). So this provider rides the same measured
  // machinery under the owner's chosen name; ~all Google-supported languages
  // (incl. Nepali, Sinhala, Khmer, Lao, Burmese — Dzongkha is NOT a Google
  // language, AI lanes cover it), zero API spend, no key card.
  { id: 'subtitlecat', label: 'SubtitleCat Translate', configKey: '', keyRequired: false, defaultModel: '', models: [], modelListable: false, keyHint: 'no key — the subtitlecat.com translate engine (their own measured method: free Google web endpoint, line-by-line scraping)' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', configKey: 'tr_custom_api_key', keyRequired: false, needsUrl: true, defaultModel: '', models: [], modelListable: true, keyHint: 'Ollama / LM Studio / LocalAI — needs base URL + model' },
]);

const TR_BY_ID = new Map(TR_PROVIDERS.map((p) => [p.id, p]));

// The translation config keys (the export-exclusion regex /_api_?key$/ must
// match every secret here — it does: each ends with _api_key). Task 466: the
// per-provider model picks (tr_model_<id>) ride too — model NAMES are not
// secrets and MUST sync/export with the config.
export const TR_CONFIG_KEYS = Object.freeze(TR_PROVIDERS.map((p) => p.configKey).filter(Boolean)
  .concat(['tr_custom_url', 'tr_custom_model', ...TR_PROVIDERS.filter((p) => p.defaultModel || p.modelListable).map((p) => `tr_model_${p.id}`)]));

// Operator env rung (same doctrine as ENV_KEY_FIELDS — the owner can arm
// translation server-side for every keyless install).
const TR_ENV_FIELDS = Object.freeze({
  gemini: 'TR_GEMINI_API_KEY',
  openai: 'TR_OPENAI_API_KEY',
  anthropic: 'TR_ANTHROPIC_API_KEY',
  deepl: 'TR_DEEPL_API_KEY',
  deepseek: 'TR_DEEPSEEK_API_KEY',
  xai: 'TR_XAI_API_KEY',
  mistral: 'TR_MISTRAL_API_KEY',
  openrouter: 'TR_OPENROUTER_API_KEY',
  cfworkers: 'TR_CLOUDFLARE_API_KEY',
  custom: 'TR_CUSTOM_API_KEY',
});

const isLangCodeShape = (s) => /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/.test(String(s || '').trim().toLowerCase());
// Task 429: sanitizeTargets returns with Learn Mode (the Task-427 definition,
// verbatim — Task 428 removed it with the standalone target field). The
// learn-language csv rides it (lowercase, shape-checked, dedup, cap).
const sanitizeTargets = (raw, max = 6) => {
  const arr = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  const out = [];
  for (const c of arr) {
    const code = String(c || '').trim().toLowerCase();
    if (isLangCodeShape(code) && !out.includes(code)) out.push(code);
    if (out.length >= max) break;
  }
  return out;
};
const sanitizeProvider = (raw) => (TR_BY_ID.has(String(raw || '').trim().toLowerCase()) ? String(raw).trim().toLowerCase() : null);
// Task 428: the four-workflow selector is REMOVED — every job runs the xml
// default. The sanitizer keeps tolerating any input (old refs/envs) and
// lands everything on the xml path.
const sanitizeWorkflow = () => 'xml';
// ─── Install translation-config vault (parallel to the sub-keys vault) ───
// rememberTrConfig rides rememberSubKeys' call sites (same syncId cadence);
// getTrConfigFor is the FIRST resolution rung, the config-store row (read
// through the caller's storeLookup at materialization time) the second, and
// the operator env the last.
const trVault = new Map(); // sid → normalized tr config
const TR_VAULT_MAX = 400;

export function rememberTrConfig(syncId, rawConfig) {
  const sid = String(syncId || '').slice(0, 80);
  if (!sid || !rawConfig || typeof rawConfig !== 'object') return;
  const enabled = rawConfig.tr_enabled === 'on' || rawConfig.tr_enabled === '1' || rawConfig.tr_enabled === 'true' || rawConfig.tr_enabled === true;
  const provider = sanitizeProvider(rawConfig.tr_provider);
  // Task 428 (owner: "merge this source language and target language to our
  // already primary and secondary languages"): the translation directions
  // derive from the SAME raw config's language selections — targets = the
  // secondary languages (or the primary when none), the source gate = the
  // primary languages while a secondary exists. The standalone
  // tr_target_langs / tr_source_langs keys are gone.
  const langCodesOf = (v, max = 320) => {
    const arr = Array.isArray(v) ? v : String(v ?? '').split(',');
    const out = [];
    for (const c of arr) {
      const code = String(c || '').trim().toLowerCase();
      if (isLangCodeShape(code) && !out.includes(code)) out.push(code);
      if (out.length >= max) break;
    }
    return out;
  };
  const primLangs = langCodesOf(rawConfig.sub_langs_primary);
  const secLangs = langCodesOf(rawConfig.sub_langs_secondary);
  // Task 432: the explicit tr_target_langs picks override the
  // primary/secondary derivation when set — the Task-427 field back at the
  // owner's order; with no picks the Task-428 merge stays the fallback.
  // Task 433: the cap is 6 (owner: "Make target language upto 6 languages
  // for ai language translation") — semantics untouched, ceiling raised.
  const targetPicks = sanitizeTargets(rawConfig.tr_target_langs, 6);
  const targets = targetPicks.length ? targetPicks : (secLangs.length ? secLangs : (primLangs.length ? primLangs : []));
  const keys = {};
  for (const p of TR_PROVIDERS) {
    if (!p.configKey) continue;
    const v = rawConfig[p.configKey];
    if (typeof v === 'string' && v.trim()) keys[p.id] = v.trim().slice(0, 400);
  }
  // Task 466: per-provider model picks (tr_model_<id>) — registry-valid ids
  // only, trimmed to 120 (the same cap customModel rides). A pick for an id
  // with no registry default still rides (a custom-openai-compatible id may
  // name any model its endpoint serves).
  const models = {};
  for (const p of TR_PROVIDERS) {
    const v = rawConfig[`tr_model_${p.id}`];
    if (typeof v === 'string' && v.trim()) models[p.id] = v.trim().slice(0, 120);
  }
  // Task 428: the multi-provider tick (tr_multi) + extra providers csv
  // (tr_providers) replace the Task-427 fallback pair — shape-sanitized here
  // (registry-valid ids only, dedup, primary dropped); the chain is
  // re-validated for usability at job time.
  const multi = rawConfig.tr_multi === 'on' || rawConfig.tr_multi === '1' || rawConfig.tr_multi === 'true' || rawConfig.tr_multi === true;
  const providersRaw = Array.isArray(rawConfig.tr_providers) ? rawConfig.tr_providers : String(rawConfig.tr_providers ?? '').split(',');
  const providers = [...new Set(providersRaw.map((s) => sanitizeProvider(s)).filter((id) => id && id !== provider))];
  // Task 429: Learn Mode returns — tr_learn_enabled + tr_learn_langs (the
  // repo's learnMode/learnTargetLanguages shape; cap 6 like Task 427).
  const learnEnabled = rawConfig.tr_learn_enabled === 'on' || rawConfig.tr_learn_enabled === '1' || rawConfig.tr_learn_enabled === 'true' || rawConfig.tr_learn_enabled === true;
  const learnLangs = sanitizeTargets(rawConfig.tr_learn_langs, 6);
  const cfg = {
    enabled: Boolean(enabled && provider && targets.length),
    provider, targets,
    multi,
    providers: multi ? providers : [],
    sourceLangs: secLangs.length ? primLangs : [],
    learnEnabled,
    learnLangs: learnEnabled ? learnLangs : [],
    keys,
    models,
    customUrl: typeof rawConfig.tr_custom_url === 'string' ? rawConfig.tr_custom_url.trim().slice(0, 300) : '',
    customModel: typeof rawConfig.tr_custom_model === 'string' ? rawConfig.tr_custom_model.trim().slice(0, 120) : '',
  };
  if (!cfg.enabled && !Object.keys(keys).length && !cfg.customUrl && !Object.keys(models).length) return; // nothing to remember
  if (trVault.size >= TR_VAULT_MAX) trVault.delete(trVault.keys().next().value);
  trVault.set(sid, cfg);
}

export function getTrConfigFor(syncId) {
  const sid = String(syncId || '').slice(0, 80);
  return sid ? (trVault.get(sid) || null) : null;
}

// Env rung → the same normalized shape (enabled computed by the caller —
// env keys arm materialization, not the picker gate, which is install-config
// driven). Task 428: TR_MODEL / TR_WORKFLOW / TR_SECONDARY_* / TR_SOURCE_LANGS /
// TR_BYPASS_CACHE are GONE with their settings; the multi-provider tick rides
// TR_MULTI / TR_PROVIDERS; the language directions derive from the install
// config (the store/owner fallback row carries the languages for config-less
// installs) — Task 432: TR_TARGET_LANGS rides again as the EXPLICIT override
// rung (cap 3, picks only — no derivation at the env layer). Task 429:
// TR_LEARN_ENABLED / TR_LEARN_LANGS return with Learn Mode.
export function envTrConfig() {
  const keys = {};
  for (const [pid, env] of Object.entries(TR_ENV_FIELDS)) {
    const v = process.env[env];
    if (typeof v === 'string' && v.trim()) keys[pid] = v.trim().slice(0, 400);
  }
  // Task 466: the operator's per-provider model rung (TR_MODEL_<ID> upper-
  // snake: TR_MODEL_GEMINI, TR_MODEL_OPENROUTER, …) — same shape as the
  // config rung's models map.
  const models = {};
  for (const p of TR_PROVIDERS) {
    const v = process.env[`TR_MODEL_${p.id.toUpperCase()}`];
    if (typeof v === 'string' && v.trim()) models[p.id] = v.trim().slice(0, 120);
  }
  const multi = ['1', 'true', 'on'].includes(String(process.env.TR_MULTI || '').trim().toLowerCase());
  const providersRaw = String(process.env.TR_PROVIDERS || '').split(',');
  const providers = [...new Set(providersRaw.map((s) => sanitizeProvider(s)).filter((id) => id && id !== sanitizeProvider(process.env.TR_PROVIDER)))];
  return {
    provider: sanitizeProvider(process.env.TR_PROVIDER),
    // Task 432: the env target rung rides again (TR_TARGET_LANGS; cap 6
    // since Task 433) — explicit picks only (no derivation at the env layer;
    // the store/owner fallback row carries the derived languages for
    // config-less installs).
    targets: sanitizeTargets(process.env.TR_TARGET_LANGS, 6),
    multi,
    providers: multi ? providers : [],
    sourceLangs: [],
    // Task 429: the learn rung — env-armed learn targets mint Learn entries
    // for config-less installs the same way the store/vault rungs do.
    learnEnabled: ['1', 'true', 'on'].includes(String(process.env.TR_LEARN_ENABLED || '').trim().toLowerCase()),
    learnLangs: sanitizeTargets(process.env.TR_LEARN_LANGS, 6),
    keys,
    models,
    customUrl: String(process.env.TR_CUSTOM_URL || '').trim().slice(0, 300),
    customModel: String(process.env.TR_CUSTOM_MODEL || '').trim().slice(0, 120),
  };
}

// Resolve the ACTIVE translation settings for a materialization ref: the
// install's remembered config first, the store row second, env last.
export function resolveTrConfigFor(sid, storeLookup) {
  const merge = (base, over) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(over || {})) {
      if (v == null) continue;
      if (k === 'keys') out.keys = { ...(out.keys || {}), ...v };
      // Task 466: the model picks merge rung-over-runge exactly like keys.
      else if (k === 'models') out.models = { ...(out.models || {}), ...v };
      else if (typeof v === 'string' && v.trim()) out[k] = v.trim();
      else if (Array.isArray(v) && v.length) out[k] = v;
      else if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  };
  let cfg = merge({ provider: null, targets: [], multi: false, providers: [], sourceLangs: [], learnEnabled: false, learnLangs: [], keys: {}, models: {}, customUrl: '', customModel: '' }, envTrConfig());
  cfg = merge(cfg, getTrConfigFor(sid));
  if (typeof storeLookup === 'function' && sid) {
    try {
      const raw = storeLookup(sid);
      if (raw && typeof raw === 'object') cfg = merge(cfg, rememberTrConfigShape(raw));
    } catch { /* store-less installs ride the vault/env */ }
  }
  return cfg;
}

function rememberTrConfigShape(raw) {
  // Same shape as rememberTrConfig but non-mutating (store rows are live).
  // Task 428: the language directions derive from the row's own
  // sub_langs_* selections; the removed settings' keys are ignored.
  const enabled = raw.tr_enabled === 'on' || raw.tr_enabled === '1' || raw.tr_enabled === 'true' || raw.tr_enabled === true;
  const provider = sanitizeProvider(raw.tr_provider);
  const langCodesOf = (v, max = 320) => {
    const arr = Array.isArray(v) ? v : String(v ?? '').split(',');
    const out = [];
    for (const c of arr) {
      const code = String(c || '').trim().toLowerCase();
      if (isLangCodeShape(code) && !out.includes(code)) out.push(code);
      if (out.length >= max) break;
    }
    return out;
  };
  const primLangs = langCodesOf(raw.sub_langs_primary);
  const secLangs = langCodesOf(raw.sub_langs_secondary);
  // Task 432: explicit tr_target_langs picks (cap 6 since Task 433) override
  // the row's own derivation — same rule as the vault rung above.
  const targetPicks = sanitizeTargets(raw.tr_target_langs, 6);
  const targets = targetPicks.length ? targetPicks : (secLangs.length ? secLangs : (primLangs.length ? primLangs : []));
  const keys = {};
  for (const p of TR_PROVIDERS) {
    if (!p.configKey) continue;
    const v = raw[p.configKey];
    if (typeof v === 'string' && v.trim()) keys[p.id] = v.trim().slice(0, 400);
  }
  // Task 466: the store row's model picks — same admission as the vault rung.
  const models = {};
  for (const p of TR_PROVIDERS) {
    const v = raw[`tr_model_${p.id}`];
    if (typeof v === 'string' && v.trim()) models[p.id] = v.trim().slice(0, 120);
  }
  const multi = raw.tr_multi === 'on' || raw.tr_multi === '1' || raw.tr_multi === 'true' || raw.tr_multi === true;
  const providersRaw = Array.isArray(raw.tr_providers) ? raw.tr_providers : String(raw.tr_providers ?? '').split(',');
  const providers = [...new Set(providersRaw.map((s) => sanitizeProvider(s)).filter((id) => id && id !== provider))];
  // Task 429: the learn rung on the store row (same shape as the vault).
  const learnEnabled = raw.tr_learn_enabled === 'on' || raw.tr_learn_enabled === '1' || raw.tr_learn_enabled === 'true' || raw.tr_learn_enabled === true;
  const learnLangs = sanitizeTargets(raw.tr_learn_langs, 6);
  return {
    enabled: Boolean(enabled && provider && targets.length),
    provider,
    multi,
    providers: multi ? providers : [],
    targets,
    sourceLangs: secLangs.length ? primLangs : [],
    learnEnabled,
    learnLangs: learnEnabled ? learnLangs : [],
    keys,
    models,
    customUrl: typeof raw.tr_custom_url === 'string' ? raw.tr_custom_url.trim().slice(0, 300) : '',
    customModel: typeof raw.tr_custom_model === 'string' ? raw.tr_custom_model.trim().slice(0, 120) : '',
  };
}

// Effective provider settings for one job (per-provider model; Task 466: the
// install's tr_model_<id> pick rides FIRST, the registry default (or the
// custom provider's own model) stays the fallback).
export function effectiveProvider(trCfg, providerId) {
  const p = TR_BY_ID.get(String(providerId || trCfg.provider || '').toLowerCase());
  if (!p) return null;
  let key = trCfg.keys?.[p.id] || '';
  if (p.id === 'googletranslate' || p.id === 'subtitlecat') key = ''; // Task 468: the subtitlecat lane is keyless too
  if (p.keyRequired && !key) return null;
  if (p.needsUrl && !String(trCfg.customUrl || '').trim()) return null;
  // Task 466: the install's per-provider pick (trCfg.models[id], from the
  // tr_model_<id> config keys / the test endpoint's model override) rides
  // FIRST; the registry default (or the custom provider's own model) stays
  // the fallback — installs that never picked change nothing.
  const model = String(trCfg.models?.[p.id] || '').trim().slice(0, 120)
    || p.defaultModel
    || (p.id === 'custom' ? String(trCfg.customModel || '').trim() : '');
  if (p.id === 'custom' && !model) return null;
  return { ...p, key, model };
}

// Task 428: the auto rule ("the install never picked a provider but exactly
// one is keyed → that provider rides") lives INSIDE effectiveProviderChain
// (the no-ids branch) — the old effectiveProviderAuto export is gone.

// Task 428: the repo's multi-provider feature, generalized (owner: "add a
// option for tick box with multiple providers … when multiple providers is
// tick make it choose able multiple providers"). The failover CHAIN is the
// primary provider followed by the ticked extras in their picked order; the
// auto rule (exactly one keyed provider rides alone) covers installs that
// never picked one. Every candidate must be USABLE (valid id, key/URL
// present, deduped — the repo's disable rules generalized to N); unusable
// entries are dropped rather than sinking the chain. Returns the effective
// provider list; a single-provider install returns a one-element chain.
export function effectiveProviderChain(trCfg) {
  const ids = [];
  const push = (id) => { const s = String(id || '').trim().toLowerCase(); if (s && !ids.includes(s)) ids.push(s); };
  push(trCfg?.provider);
  // The multi TICK gates the extras at the chain too (defense in depth — the
  // shape layers already zero them when unticked): multi falsy → primary only.
  for (const id of (trCfg?.multi && Array.isArray(trCfg.providers)) ? trCfg.providers : []) push(id);
  if (!ids.length) {
    const keyed = TR_PROVIDERS.filter((p) => p.keyRequired && (trCfg?.keys?.[p.id] || '').trim());
    if (keyed.length === 1) push(keyed[0].id);
  }
  return ids.map((id) => effectiveProvider(trCfg, id)).filter(Boolean);
}

// ─── SSRF guard for the Custom provider's base URL ────────────────────────
// The user's own OpenAI-compatible server. Private/loopback/link-local
// targets are refused (the addon server would otherwise become a proxy into
// its own network); https is mandatory.
export function validateCustomBaseUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return { valid: false, error: 'not a URL' }; }
  if (u.protocol !== 'https:') return { valid: false, error: 'https required' };
  const h = u.hostname.toLowerCase();
  // Task 621 audit (run-16, F6): the hand-rolled prefix list missed the IPv4-
  // mapped/alternative IPv6 spellings (e.g. [::ffff:10.0.0.1]). Reuse the
  // canonical classifier the egress guard itself uses — ONE law, no drift.
  try {
    if (isPrivateHost(h)) return { valid: false, error: 'private address refused' };
  } catch { /* classifier unavailable — the hand-rolled arms below stay armed */ }
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return { valid: false, error: 'private host refused' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || a === 169 && b === 254 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) {
      return { valid: false, error: 'private address refused' };
    }
  }
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:') || h.startsWith('::ffff:')) return { valid: false, error: 'private address refused' };
  const base = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  return { valid: true, base };
}

// ─── Prompts (XML-tags workflow default — SubMaker's best-sync default) ──
// Task 427: the json + timestamps shapes join (the repo's 'json' and 'ai'
// workflows). The timestamps prompt carries timecodes as CONTEXT; the reply
// is still id-tagged — original timings are re-attached verbatim, so an AI
// that mangles timecodes can never desync a track (this engine's honest-sync
// law; the repo trusts AI timecodes, we do not).
function systemPrompt(targetName, workflow) {
  const shape = workflow === 'numbered'
    ? 'a numbered list "N. translated text" with the SAME numbers and count'
    : workflow === 'json'
      ? 'a JSON array of objects {"id":N,"text":"translated text"} with the SAME ids and count'
      : 'XML entries <e id="N">translated text</e> with the SAME ids and count';
  const timing = workflow === 'timestamps'
    ? ' Each entry is prefixed with its subtitle timecode — use it only as context for tone and pacing; never echo timecodes back.'
    : '';
  return `You are a professional subtitle translator. Translate each entry into ${targetName}. Preserve meaning, tone, and any HTML-ish tags (<i>, <b>) inside an entry. Keep proper nouns and names unchanged. Never merge, split, add, or drop entries.${timing} Reply ONLY with the translations in ${shape} — no commentary, no code fences.`;
}

const fmtTs = (ms) => {
  const v = Math.max(0, Math.floor(Number(ms) || 0));
  const h = Math.floor(v / 3600000);
  const m = Math.floor((v % 3600000) / 60000);
  const s = Math.floor((v % 60000) / 1000);
  const mmm = v % 1000;
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)}.${String(mmm).padStart(3, '0')}`;
};

function buildBatchPayload(entries, workflow) {
  if (workflow === 'numbered') {
    return entries.map((e, i) => `${e.id}. ${e.text}`).join('\n');
  }
  if (workflow === 'json') {
    return JSON.stringify(entries.map((e) => ({ id: e.id, text: e.text })));
  }
  if (workflow === 'timestamps') {
    return entries.map((e) => `${e.id} | ${e.t || ''} | ${e.text}`).join('\n');
  }
  return entries.map((e) => `<e id="${e.id}">${e.text}</e>`).join('\n');
}

function parseBatchResponse(text, workflow, expectedIds) {
  const src = String(text || '').replace(/```[a-z]*\n?/gi, '').trim();
  const out = new Map();
  if (workflow === 'json') {
    // Structured I/O first; if the model answered prose/JSON-in-prose, fall
    // back to the XML scan (the repo's json→xml fallback, same doctrine).
    try {
      const j = JSON.parse(src);
      if (Array.isArray(j)) {
        for (const row of j) {
          const id = Number(row?.id);
          const body = String(row?.text ?? '').trim();
          if (Number.isFinite(id) && body) out.set(id, body);
        }
      }
    } catch { /* fall through to the XML scan */ }
    if (!out.size) {
      for (const m of src.matchAll(/<e\s+id\s*=\s*["']?(\d{1,4})["']?\s*>([\s\S]*?)<\/e>/gi)) {
        const body = m[2].replace(/<\/?[a-z][^>]*>/gi, (tag) => (/^<\/?(i|b|u|font|ruby|rt)\b/i.test(tag) ? tag : '')).trim();
        if (body) out.set(Number(m[1]), body);
      }
    }
  } else if (workflow === 'numbered') {
    for (const m of src.matchAll(/(?:^|\n)\s*(\d{1,4})\.\s*/g)) {
      const at = m.index + m[0].length;
      const next = src.slice(at).search(/(?:\n\s*\d{1,4}\.\s|$)/);
      const body = (next === -1 ? src.slice(at) : src.slice(at, at + next)).trim();
      if (body) out.set(Number(m[1]), body);
    }
  } else {
    // xml AND timestamps share the id-tagged reply (timestamps entries ride
    // the payload; only the id matters for reconstruction).
    for (const m of src.matchAll(/<e\s+id\s*=\s*["']?(\d{1,4})["']?\s*>([\s\S]*?)<\/e>/gi)) {
      const body = m[2].replace(/<\/?[a-z][^>]*>/gi, (tag) => (/^<\/?(i|b|u|font|ruby|rt)\b/i.test(tag) ? tag : '')).trim();
      if (body) out.set(Number(m[1]), body);
    }
  }
  const ids = expectedIds.map((e) => e.id);
  if (!ids.length || ids.some((id) => !out.has(id))) return null; // count/id mismatch → retry
  return out;
}

// ─── Provider HTTP adapters (one translation call per batch) ─────────────
// Browser UA for the unofficial web endpoint: Google's translate_a/single
// throttles non-browser clients hard (measured live 2026-11-01: plain node
// fetch 200, curl UA 429, the addon's API UA → fetcher HttpError with no
// message). API providers keep the addon UA.
const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
// Task 444: the verdict the dashboard chip shows must name the upstream's OWN
// reason (the owner: "make it show real time verification results not random")
// — a bare `HTTP 429` hid whether the key was dead, quota-exhausted or
// geo-blocked (measured on prod: the owner's fresh Gemini key rode 3×429 with
// the body discarded). Parse the provider's error JSON best-effort, keep the
// status prefix (runBatch's /429/ throttle regex depends on it), sanitize
// key-shaped tokens, truncate. Works on every adapter's non-200 body.
function upstreamReason(status, body) {
  let detail = '';
  let retryIn = '';
  try {
    const j = typeof body === 'string' ? JSON.parse(body) : body;
    // No pre-slice here: the Gemini quota verdict rides ~400 chars into the
    // message — an early slice cut the actionable description mid-word
    // (measured on prod v1.9.235: "…description: Generate c"). The final
    // .slice(0, 120) below caps the composed detail.
    detail = String(j?.error?.message || j?.error?.status || j?.message || (typeof j?.error === 'string' ? j.error : ''));
    // Gemini packs a generic first line ("You exceeded your current quota…")
    // with the ACTIONABLE verdict in a later line + a RetryInfo detail —
    // measured live: "…\n* Quota exceeded for metric: …, description: Generate
    // content requests per day limit exceeded on Free Tier …\nPlease retry in
    // 5h21m". The chip needs the specific line and the reset time.
    if (detail.includes('\n')) {
      const segs = detail.split('\n').map((s) => s.trim()).filter(Boolean);
      const specific = segs.slice(1).find((s) => /quota|retry|limit|exceeded|billing/i.test(s));
      if (specific) {
        const dm = specific.match(/description:\s*([^.]+)/);
        detail = dm ? dm[1].trim() : specific;
      }
    }
    const ri = (Array.isArray(j?.error?.details) ? j.error.details : []).find((d) => d?.retryDelay);
    if (ri?.retryDelay) {
      const secs = parseFloat(String(ri.retryDelay));
      if (Number.isFinite(secs) && secs > 0) {
        const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
        retryIn = h > 0 ? `${h}h${m}m` : `${Math.max(1, m)}m`;
      }
    }
  } catch { detail = String(body || '').replace(/\s+/g, ' ').slice(0, 120); }
  detail = detail
    .replace(/\bsk(?:-or-v1)?-[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bAIza[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bAQ\.[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\b[0-9a-f]{32}(?::fx)?\b/gi, '***') // Task 621 audit (run-16, F13): the DeepL key shape (32 hex + optional :fx)
    .slice(0, 120);
  return `HTTP ${status}${detail ? `: ${detail}` : ''}${retryIn ? ` — retry in ${retryIn}` : ''}`.slice(0, 200);
}

// Task 444: native undici fetch (the GT walk's documented transport below —
// the addon fetcher's non-2xx path rejects with a status-only HttpError, so
// the upstream's own error body never reached the verdict; the owner's fresh
// Gemini key rode 3×429 on prod with the reason invisible). Native fetch
// resolves every status, so adapters parse `r.body` for the real reason
// (upstreamReason). Same return shape {status, headers, body}, same explicit
// UA selection, AbortSignal.timeout for the per-call cap.
// Test seam: the unit suite pins adapter contracts (headers/retries/parsing)
// against its mkFetcher route tables — __setTrTransportForTests bridges trFetch
// back onto that fetcher contract; production never sets it and rides native
// fetch (the live surface every prod verification exercises).
let trTransport = null;
export function __setTrTransportForTests(fn) { trTransport = typeof fn === 'function' ? fn : null; }
async function trFetch(fetcher, ctx, url, { method = 'GET', headers = {}, body = null, timeoutMs = 90_000, browserUa = false } = {}) {
  const uaHeaders = { 'User-Agent': browserUa ? UA_BROWSER : UA_PHOENIX, ...headers };
  if (trTransport) {
    try {
      const r = await trTransport(fetcher, ctx, url, { timeout: timeoutMs, headers: uaHeaders, method, data: body });
      return { status: r.status, headers: r.headers || {}, body: r.data };
    } catch (e) {
      // Task 462: the plain-fetch RESCUE rung — MEASURED on production
      // 2026-11-05: api.deepseek.com answers 401 in 197ms from the sandbox
      // (undici) but the addon-Fetcher rung (node https) HANGS to timeout
      // from Render egress — the exact MoviesDrive-bridge tarpit class
      // (node-https family:4 dial vs undici). Only NETWORK-level failures
      // rescue: HTTP-error verdicts (401/403/429/5xx statuses) are honest
      // answers and ride through unchanged (the chip classes stay true).
      const m = String(e?.message || e);
      const network = e && (e.name === 'AbortError' || e.name === 'TimeoutError'
        || /fetch failed|network|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|EPROTO|socket hang up|aborted/i.test(m));
      if (!network) throw e;
    }
  }
  const init = { method, headers: uaHeaders, signal: AbortSignal.timeout(timeoutMs) };
  if (body !== null && body !== undefined) { init.body = body; }
  // Task 462: the TR calls ride a DEDICATED guarded dispatcher, not undici's
  // shared global agent — MEASURED on production 2026-11-05: the SAME host
  // answered 401 in 366ms through the guarded Agent (rawfetch rung) while
  // the process-long-lived global pool hung api.deepseek.com to the 8s test
  // timeout (sandbox undici: 197ms — this is Render-process pool rot, not
  // upstream weather). A dedicated Agent isolates the AI lane from whatever
  // the rest of the process does to the shared pool, and rides the same
  // guarded DNS lookup every guarded rung uses (connect-time private-target
  // guard). Falls back to plain fetch when the guard is disabled or undici
  // is unavailable — boot and playback never depend on it.
  try {
    const dispatcher = await trGuardedDispatcher();
    if (dispatcher) {
      const { fetch: undiciFetch } = await import('undici');
      const res = await undiciFetch(url, { ...init, dispatcher });
      const text = await res.text().catch(() => '');
      return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: text };
    }
  } catch (e) {
    // dispatcher build failure → plain fetch below (the honest verdict path)
    if (e && e.name !== 'AbortError' && e.name !== 'TimeoutError') { /* fall through */ }
  }
  // A network-level failure (timeout/DNS/TLS) rethrows as-is — that verdict
  // is what it is, no synthetic status.
  const res = await fetch(url, init);
  const text = await res.text().catch(() => '');
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: text };
}

let TR_DISPATCHER_PROMISE = null;
function trGuardedDispatcher() {
  if (!TR_DISPATCHER_PROMISE) TR_DISPATCHER_PROMISE = guardedDispatcher();
  return TR_DISPATCHER_PROMISE;
}

async function callOpenAiCompatible(fetcher, ctx, { base, key, model, system, user, extraHeaders = {}, timeoutMs }) {
  const r = await trFetch(fetcher, ctx, `${base.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', timeoutMs,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...extraHeaders,
    },
    // Task 466: an EXPLICIT max_tokens rides every OpenAI-compatible request.
    // When the field is absent, OpenRouter defaults it to the model's FULL
    // output ceiling (65536 on the big models) and PRE-RESERVES the credits
    // for it — a low-credit account 402s on a translation that actually costs
    // a few dozen tokens (measured live 2026-11-05: the owner's key answered
    // 402 'You requested up to 65536 tokens'). 8192 is far above any real cue
    // batch (the xml workflow's largest measured completion is <2k tokens)
    // and inside every current model's output cap (verified live on the
    // OpenRouter free tier: 200 OK with max_tokens 8192).
    body: JSON.stringify({ model, max_tokens: 8192, temperature: 0.3, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
  const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
  const text = j?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty completion');
  return text;
}

// ─── Task 430: the keyless Google Translate METHOD WALK (module-wide) ────
// Four methods span two hosts × two paths × two verbs. A 429 (or a response-
// shape miss) walks to the next method; the last method that ANSWERED rides
// first — PROCESS-WIDE (the egress is shared by every job on this server, so
// the working door is remembered across batches and jobs), and a door that
// just 429'd is skipped for a cooldown window unless every door is cooling
// (measured prod stall: per-batch sticky resets re-walked dead doors, and a
// tarpitted 429 costs its full 20s abort, 15+ min per track).
const GT_HOSTS = new Set(['translate.googleapis.com', 'clients5.google.com']);
// t-shape parse: translate_a/t answers [["trans", srcLang], …] (the second
// slot is the DETECTED SOURCE LANG, not the original line) or a bare
// ["trans", srcLang] for single-sentence input — both normalize to segment
// pairs with an empty original slot. STRICT: string elements under j[0] are
// the t-shape itself (the single parser would otherwise map CHARACTERS) — a
// shape miss walks to the next method instead.
const gtParseT = (j) => {
  if (!Array.isArray(j)) return null;
  if (Array.isArray(j[0])) return j.map((s) => [String(s?.[0] ?? ''), String(s?.[1] ?? '')]);
  if (typeof j[0] === 'string') return [[String(j[0] ?? ''), '']];
  return null;
};
// single-shape STRICT: j[0] must be an array of segment ARRAYS ([trans, orig,
// …]) — a t-shape body (strings under j[0]) must NOT parse here as character
// pairs; it walks to the next method.
const gtParseSingle = (j) => {
  if (!Array.isArray(j?.[0]) || !j[0].every((s) => Array.isArray(s))) return null;
  return j[0].map((s) => [String(s?.[0] ?? ''), String(s?.[1] ?? '')]);
};
const GT_METHODS = [
  {
    id: 'single', verb: 'GET',
    path: (q, tl) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`,
    parse: gtParseSingle,
  },
  {
    id: 'single-post', verb: 'POST',
    path: (_q, tl) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t`,
    form: (q) => `q=${encodeURIComponent(q)}`,
    parse: gtParseSingle,
  },
  {
    id: 't', verb: 'GET',
    path: (q, tl) => `https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`,
    parse: gtParseT,
  },
  {
    id: 'chrome', verb: 'GET',
    path: (q, tl) => `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(q)}`,
    parse: gtParseT,
  },
];
let gtSticky = 0; // GT_METHODS index of the last method that ANSWERED
const GT_429_COOLDOWN_MS = 60_000;
const gt429At = new Map(); // method id → last 429 epoch ms
// Test seam: the walk state is process-wide, so the unit battery resets it
// between GT blocks to pin each scenario from a cold start.
export function _gtResetWalkStateForTests() { gtSticky = 0; gt429At.clear(); }
// Task 437: was ANY door 429'd inside the pacing window? The walk's sticky
// door hides a struggling egress from the CALL level — a group loop that
// paces 300ms between calls keeps hammering an IP that just told us it is
// throttling. The pacing window is wider than the door cooldown so a burst
// of 429s keeps the whole job gentle for its remainder.
const GT_PACE_WINDOW_MS = 90_000;
const gtThrottledRecently = () => {
  const now = Date.now();
  for (const at of gt429At.values()) if (now - at < GT_PACE_WINDOW_MS) return true;
  return false;
};
const gtCandidateOrder = () => {
  const ids = GT_METHODS.map((m) => m.id);
  const order = [ids[gtSticky], ...ids.filter((id) => id !== ids[gtSticky])];
  const now = Date.now();
  const fresh = order.filter((id) => now - (gt429At.get(id) || 0) >= GT_429_COOLDOWN_MS);
  return fresh.length ? fresh : order; // every door cooling → walk anyway
};
const gtRaw = async (m, q, tl) => {
  const dialUrl = new URL(m.path(q, tl));
  // egress-guard (pinned origins, stronger than the generic public-URL
  // policy): every method's dial site is a compile-time constant — any drift
  // is a bug, not a target. isPublicHttpUrl keeps the same entry policy every
  // other addon transport hop has.
  if (dialUrl.protocol !== 'https:' || !GT_HOSTS.has(dialUrl.hostname)) {
    throw new Error('egress-guard: pinned translate origin drift');
  }
  if (!isPublicHttpUrl(dialUrl)) throw new Error('egress-guard: non-public target');
  // Native undici fetch, NOT the addon transport: Google 429s the addon's
  // https+header fingerprint on this endpoint (measured live 2026-11-01:
  // undici 200 / addon transport 429 in 522ms even with a browser UA) while
  // the browser-UA undici shape sails through. The hosts are pinned constants
  // (no ref-controlled SSRF surface) and the endpoint is unofficial/keyless —
  // browser-shaped like its real clients. 20s abort keeps the batch budget
  // honest.
  const headers = { 'User-Agent': UA_BROWSER, 'Accept': '*/*', 'Accept-Language': 'en' };
  const init = { headers, signal: AbortSignal.timeout(20_000) };
  if (m.verb === 'POST') {
    init.method = 'POST';
    init.body = m.form(q);
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }
  let gt;
  try {
    gt = await fetch(dialUrl, init);
  } catch (e) {
    // Task 437: a NETWORK-level door failure (connect reset, DNS blip, TLS
    // handshake refusal — measured live on a fresh Render boot: 3× 'fetch
    // failed', then 72ms healthy rounds on the SAME instance) is a DOOR
    // verdict too: walk to the next method instead of killing the whole
    // call. No gtMethod → the 429 pacing map is not poisoned.
    const err = new Error(`door unreachable (${e?.message || 'fetch failed'})`);
    err.walkOn = true;
    throw err;
  }
  if (gt.status === 429) {
    const e = new Error('HTTP 429 (rate limited — retry later)');
    e.walkOn = true; // the throttle class — walk to the next method
    e.gtMethod = m.id;
    throw e;
  }
  if (gt.status !== 200) throw new Error(`HTTP ${gt.status}`);
  let body = null;
  try {
    body = JSON.parse(await gt.text());
  } catch {
    // Task 437: a throttle wall can answer 200 with an HTML page (the
    // /sorry consent flow lands there after its 302 — measured live
    // 2026-11-02 from a dirty egress IP). A non-JSON body is a DOOR
    // verdict, not a job crash: walk to the next method like any other
    // shape miss instead of throwing an unparseable SyntaxError.
    const e = new Error('unexpected translation response shape (non-JSON body)');
    e.walkOn = true;
    throw e;
  }
  const segs = m.parse(body);
  if (!segs) {
    // 200 with an unexpected body — try the next method's shape before
    // failing honestly (the walk reports the last verdict).
    const e = new Error('unexpected translation response shape');
    e.walkOn = true;
    throw e;
  }
  return segs;
};
const gtCall = async (q, tl) => {
  let lastErr = null;
  const order = gtCandidateOrder();
  for (const id of order) {
    const mi = GT_METHODS.findIndex((m) => m.id === id);
    try {
      const segs = await gtRaw(GT_METHODS[mi], q, tl);
      gtSticky = mi;
      return segs;
    } catch (e) {
      if (!e?.walkOn) throw e; // non-walkable verdicts are honest failures
      if (e.gtMethod) gt429At.set(e.gtMethod, Date.now());
      lastErr = e; // 429 / shape miss → walk to the next method
    }
  }
  throw lastErr || new Error('HTTP 429 (rate limited — retry later)');
};

async function callProvider(fetcher, ctx, prov, system, user, workflow, timeoutMs = 90_000) {
  // Task 444: the timeout is threaded (real jobs keep the measured 90s
  // budget; the dashboard's fast test lane passes 8s so a verdict lands in
  // seconds instead of riding the batch retry ladder).
  const t = timeoutMs;
  switch (prov.id) {
    case 'gemini': {
      // Task 620 (owner: subtitles' AI-translation tracks answered "AI translation
      // failed: Provider (gemini) failed: HTTP 503: This model is currently
      // experiencing high demand" — MEASURED on prod 1.9.422 by refetching the
      // minted track ref after the async window: the 503 is Google-side CAPACITY
      // for the pinned model id, not a key problem (Task 450's class). The old
      // single-model call could only fail honestly. CAPACITY WALK (the gtCall
      // walk-on doctrine): on a 5xx/high-demand verdict the call walks the
      // registry's own models list (user-pinned model FIRST, then the rest in
      // registry order — never a fabricated id), one attempt per model, bounded
      // by the SAME t budget per attempt; auth/quota/restricted classes do NOT
      // walk (a 401 on model B is the same 401). The walk keeps the LAST error
      // so the honest message survives when every model is capacity-dead.
      const fast = Number(t) <= TR_TEST_TIMEOUT_MS;
      const genCfg = fast ? { thinkingConfig: { thinkingBudget: 0 } } : undefined;
      const attemptModels = [prov.model, ...((prov.models || []).filter((m) => m && m !== prov.model))];
      let lastErr = null;
      for (const modelId of attemptModels) {
        try {
          const r = await trFetch(fetcher, ctx, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`, {
            method: 'POST', timeoutMs: t,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': prov.key },
            body: JSON.stringify({
              contents: [{ parts: [{ text: `${system}\n\n${user}` }] }],
              ...(genCfg ? { generationConfig: genCfg } : {}),
            }),
          });
          if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
          const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
          const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('');
          if (!text.trim()) throw new Error('empty completion');
          return text;
        } catch (e) {
          lastErr = e;
          const m = String(e?.message || '');
          const capacity = /HTTP 5\d\d\b|high demand|aborted due to timeout|timed out/i.test(m);
          if (!capacity) throw e; // auth/quota/restricted/shape — honest failure, never a walk
          // capacity: try the next registry model (bounded by attemptModels.length)
        }
      }
      throw lastErr || new Error('gemini capacity walk exhausted');
    }
    case 'openai':
      return callOpenAiCompatible(fetcher, ctx, { base: 'https://api.openai.com/v1', key: prov.key, model: prov.model, system, user, timeoutMs: t });
    case 'xai':
      return callOpenAiCompatible(fetcher, ctx, { base: 'https://api.x.ai/v1', key: prov.key, model: prov.model, system, user, timeoutMs: t });
    case 'deepseek':
      return callOpenAiCompatible(fetcher, ctx, { base: 'https://api.deepseek.com/v1', key: prov.key, model: prov.model, system, user, timeoutMs: t });
    case 'mistral':
      return callOpenAiCompatible(fetcher, ctx, { base: 'https://api.mistral.ai/v1', key: prov.key, model: prov.model, system, user, timeoutMs: t });
    case 'openrouter':
      return callOpenAiCompatible(fetcher, ctx, {
        base: 'https://openrouter.ai/api/v1', key: prov.key, model: prov.model, system, user, timeoutMs: t,
        extraHeaders: { 'HTTP-Referer': 'https://github.com/SaugatXthaa/ignatiusphoenix', 'X-Title': 'PhoeniX' },
      });
    case 'cfworkers': {
      const sep = prov.key.indexOf('|');
      if (sep <= 0) throw new Error('key must be ACCOUNT_ID|TOKEN');
      const accountId = prov.key.slice(0, sep).trim();
      const token = prov.key.slice(sep + 1).trim();
      return callOpenAiCompatible(fetcher, ctx, {
        base: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`,
        key: token, model: prov.model, system, user, timeoutMs: t,
      });
    }
    case 'custom': {
      const v = validateCustomBaseUrl(prov.customUrl || '');
      if (!v.valid) throw new Error(`custom URL refused: ${v.error}`);
      return callOpenAiCompatible(fetcher, ctx, { base: v.base, key: prov.key, model: prov.model, system, user, timeoutMs: t });
    }
    case 'anthropic': {
      const r = await trFetch(fetcher, ctx, 'https://api.anthropic.com/v1/messages', {
        method: 'POST', timeoutMs: Math.min(30_000, t),
        headers: { 'Content-Type': 'application/json', 'x-api-key': prov.key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: prov.model, max_tokens: 4096, temperature: 0.3, system, messages: [{ role: 'user', content: user }] }),
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const text = (j?.content || []).map((b) => b?.text || '').join('');
      if (!text.trim()) throw new Error('empty completion');
      return text;
    }
    case 'deepl': {
      // DeepL translates the entries as an ALIGNED text[] array — the
      // response translations[] map 1:1 back onto the cues (no LLM parsing).
      const host = prov.key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
      const r = await trFetch(fetcher, ctx, `${host}/v2/translate`, {
        method: 'POST', timeoutMs: Math.min(30_000, t),
        headers: { 'Content-Type': 'application/json', Authorization: `DeepL-Auth-Key ${prov.key}` },
        body: JSON.stringify({ text: prov.texts, target_lang: prov.targetLang.toUpperCase().split('-')[0] }),
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const list = j?.translations;
      if (!Array.isArray(list) || list.length !== prov.texts.length) throw new Error('DeepL count mismatch');
      return JSON.stringify(list.map((t2, i) => ({ id: prov.ids[i], text: t2.text })));
    }
    case 'googletranslate':
    case 'subtitlecat': { // Task 468: the same measured free-GT walk, under the owner's subtitlecat.com banner
      // Unofficial free endpoint — entries joined with a delimiter, one
      // request per ~1200 chars, split back on return (SubMaker's approach).
      // Task 430: the endpoint is METHOD-WALKED (owner: "Check why is it
      // showing 429 from render and try with different methods to make it
      // work") — Google IP-throttles datacenter egresses (Render's shared IP
      // measured 429 twice in 51s on the single-GET method, 2026-11-02) and
      // that single method was the whole story. Four methods now span two
      // hosts × two paths × two verbs; a 429 walks to the next; the last
      // method that ANSWERED rides first (sticky). All parsers share ONE
      // contract — an array of segment pairs whose FIRST slot is translated
      // text — so the delimiter walk and the per-entry fallback are
      // method-agnostic.
      const out = new Map();
      const groups = [];
      let cur = [];
      let curLen = 0;
      for (const e of prov.entries) {
        if (cur.length && curLen + e.text.length > 500) { groups.push(cur); cur = []; curLen = 0; }
        cur.push(e); curLen += e.text.length;
      }
      if (cur.length) groups.push(cur);
      const isDelim = (s) => /^\s*\|\|\|[\s.]*$/.test(String(s || ''));
      // ONE splitter for every method shape: the segment walk cuts at
      // delimiter SEGMENTS (single-family: the ||| rides as its own segment
      // on the original side); the flat cut splits the joined translated
      // text on ||| (t/chrome: measured ||| survives translation). Whichever
      // cut aligns wins; a miss keeps the honest per-entry fallback so the
      // cue alignment NEVER lies.
      const splitSegs = (segs, count) => {
        const walk = (() => {
          const parts = Array.from({ length: count }, () => []);
          let idx = 0;
          for (const seg of segs) {
            const orig = String(seg?.[1] ?? '');
            const trans = String(seg?.[0] ?? '');
            if (isDelim(orig) || isDelim(trans)) { idx++; continue; }
            if (idx >= count) break;
            parts[idx].push(trans);
          }
          const okWalk = idx === count - 1 && parts.every((p) => p.join('').trim().length);
          return okWalk ? parts.map((p) => p.join('').trim()) : null;
        })();
        if (walk) return walk;
        const flat = segs.map((s) => String(s?.[0] ?? '')).join('');
        const parts = flat.split(/\s*\|\|\|\s*/);
        return parts.length === count ? parts.map((p) => p.trim()) : null;
      };
      for (const g of groups) {
        const joined = g.map((e) => e.text).join(' ||| ');
        let aligned = null;
        let groupErr = null;
        try {
          aligned = splitSegs(await gtCall(joined, prov.targetLang), g.length);
        } catch (e) { groupErr = e; }
        if (aligned) {
          g.forEach((e, i) => out.set(e.id, aligned[i]));
        } else if (groupErr) {
          // A thrown group verdict (429 after the full method walk, a 5xx, a
          // shape miss) fails the batch honestly — the batch retry and the
          // provider chain decide what happens next. Per-entry here would
          // only multiply doomed calls.
          throw groupErr;
        } else {
          // Honest fallback: the group cut desynced (Google merged or
          // mangled a boundary) — translate the group entry-by-entry so the
          // cue alignment NEVER lies.
          for (const e of g) out.set(e.id, (splitSegs(await gtCall(e.text, prov.targetLang), 1) || ['']).join('').trim());
        }
        // Task 430 pacing: a 1389-cue track is ~28 group calls — small gaps
        // keep the job from bursting into Google's IP throttle window.
        // Task 437: adaptive — after any door 429'd inside the last 90s the
        // egress IP is already in Google's throttle window, so the rest of
        // the job paces 1200ms/group instead of re-bursting into the wall.
        if (groups.length > 1) await new Promise((r) => setTimeout(r, gtThrottledRecently() ? 1200 : 300));
      }
      return JSON.stringify([...out.entries()].map(([id, text]) => ({ id, text })));
    }
    default:
      throw new Error(`unknown provider ${prov.id}`);
  }
}

// ─── translateCues — cue[] → cue[] (aligned), batched + retried ──────────
// cues: [{ startMs, endMs, text }] (subtitleText.js shape). Returns
// { cues } on success or throws { message } after honest retries.
export async function translateCues(fetcher, ctx, cues, opts = {}) {
  const targetLang = String(opts.targetLang || '').toLowerCase();
  const targetName = String(opts.targetName || targetLang);
  const workflow = sanitizeWorkflow(opts.workflow);
  const trCfg = opts.trCfg || {};
  if (!targetLang || !isLangCodeShape(targetLang)) throw new Error('bad target language');
  // Task 428: the WHOLE provider chain rides (primary + the multi-provider
  // tick's extras, in picked order). opts.provider scopes the chain to ONE
  // provider (the Test button's one-provider round-trip); without it the
  // full configured chain — usable entries only — is the failover lane.
  const scoped = opts.provider ? { ...trCfg, provider: opts.provider, providers: [] } : trCfg;
  const chain = effectiveProviderChain(scoped).map((p) => ({ ...p, customUrl: String(trCfg.customUrl || '') }));
  if (!chain.length) throw new Error('translation provider not configured');
  // json/timestamps payloads are more verbose — the smaller floor keeps the
  // token budget honest (the repo caps JSON batches the same way).
  const batchSize = workflow === 'numbered' || workflow === 'json' || workflow === 'timestamps' ? 30 : 40;
  const charCap = 4500;

  // Split cue multi-lines? No — entries are cues verbatim; newlines inside a
  // cue survive inside the XML entry body.
  const batches = [];
  let cur = [];
  let curChars = 0;
  cues.forEach((c, i) => {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return; // empty cues pass through untranslated
    if (cur.length && (cur.length >= batchSize || curChars + text.length > charCap)) {
      batches.push(cur); cur = []; curChars = 0;
    }
    cur.push({ id: i, text, t: `${fmtTs(c.startMs)} --> ${fmtTs(c.endMs)}` }); curChars += text.length;
  });
  if (cur.length) batches.push(cur);
  if (!batches.length) return { cues };

  const results = new Map(); // cue index → translated text
  // Task 462: checkpointed resume (the never-finishes class, measured on
  // production 2026-11-05: a 1583-cue Inception job stayed "AI translation
  // in progress" past 12 minutes — Render egress latency + Google throttle
  // pacing put the full-file grind past TR_PENDING_STALE_MS, whose sweep
  // then DELETED the pending entry so the next reselect restarted FROM CUE
  // ZERO, forever). Batching is deterministic for a given cue list, so the
  // previous run's landed batches resume verbatim: opts.resumeMap (cue id →
  // translated text) short-circuits fully-covered batches without an API
  // call, and opts.onProgress hands each landed batch's texts back to the
  // job wrapper so progress survives even a stale-restart. Both default to
  // off — every existing call site (Test lane, learn merges) is unchanged.
  const resumeMap = (opts.resumeMap instanceof Map) ? opts.resumeMap : null;
  const resumedCount = { n: 0 };
  if (resumeMap && resumeMap.size) {
    for (const b of batches) {
      if (b.length && b.every((e) => resumeMap.has(e.id))) {
        for (const e of b) results.set(e.id, String(resumeMap.get(e.id) || ''));
        resumedCount.n++;
      }
    }
  }
  // Task 444: the fast test lane threads attempts=1 + a short timeoutMs (a
  // deterministic key verdict must not ride the 3-attempt/90s batch ladder —
  // measured on prod: a 429 test verdict took 12–13s of pure backoff). Real
  // jobs pass neither option and keep the shipped 3-attempt/90s behavior.
  const laneTimeoutMs = Number(opts.timeoutMs) || 90_000;
  const laneAttempts = Math.max(1, Math.min(3, Number(opts.attempts) || 3));
  // Task 599 (measured on prod): the owner's free-tier Gemini key runs the
  // whole-file job at full batch cadence and hits "HTTP 429: Generate content
  // requests per minute limit exceeded" — 3 attempts (4s/8s spacing) burn
  // inside ONE saturated rolling window and the job errors, so the keyed
  // lane never delivers a single subtitle. FIX: REACTIVE RPM LIMITER — the
  // first 429 on a provider ARMS a client-side rolling window for that
  // provider (≤10 calls per 60s, the free-tier wall measured on prod); while
  // armed, a call that would exceed the window waits for the oldest call to
  // age out (≤60s once — the burst must drain) and later calls space out to
  // stay under the wall. Users whose keys are NOT per-minute limited never
  // see the marker — full speed, byte-identical behavior. A 1,578-cue job
  // lands in ~4-5 min (inside the 12-min stale-sweep window); the shared
  // per-provider history means both workers count against ONE window.
  const pace429 = new Map();      // provider id → epoch ms of the last 429
  const rpmCalls = new Map();     // provider id → rolling call history while armed
  const RPM_WINDOW_MS = 60_000;
  const RPM_MAX_CALLS = 10;
  const RPM_ARM_HOLD_MS = 150_000;
  const runBatch = async (batch, prov) => {
    let lastErr = null;
    for (let attempt = 0; attempt < laneAttempts; attempt++) {
      // Task 599: the reactive rolling-window gate — armed ONLY by a measured
      // 429 on THIS provider; a no-marker provider passes straight through.
      // The call history records EVERY call (armed or not) so the moment the
      // limiter arms it sees the TRUE recent window (the full-speed burst
      // that caused the 429) and waits for it to drain instead of racing a
      // wall it cannot count.
      {
        const hist = rpmCalls.get(prov.id) || [];
        const now2 = Date.now();
        while (hist.length && now2 - hist[0] > RPM_WINDOW_MS) hist.shift();
        const armed = now2 - (pace429.get(prov.id) || 0) < RPM_ARM_HOLD_MS;
        if (armed && hist.length >= RPM_MAX_CALLS) {
          const waitMs = hist[0] + RPM_WINDOW_MS - now2 + 250;
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
        }
        hist.push(Date.now());
        rpmCalls.set(prov.id, hist);
      }
      try {
        if (prov.id === 'deepl' || prov.id === 'googletranslate' || prov.id === 'subtitlecat') {
          // Aligned-API providers: ids ride through the adapter and the
          // response is a JSON [{id,text}] payload — no LLM parsing.
          const payload = JSON.parse(await callProvider(fetcher, ctx, {
            ...prov, texts: batch.map((e) => e.text), ids: batch.map((e) => e.id),
            entries: batch, targetLang,
          }, '', '', workflow, laneTimeoutMs));
          for (const { id, text } of payload) if (batch.some((e) => e.id === id) && String(text || '').trim()) results.set(id, String(text).trim());
          return;
        }
        const system = systemPrompt(targetName, workflow);
        const replyShape = workflow === 'numbered' ? 'the same numbered lines' : 'the same <e id="N">…</e> entries';
        const user = `${buildBatchPayload(batch, workflow)}\n\n=== OUTPUT ===\nTranslate every entry to ${targetName}. Reply with ${replyShape} only.`;
        const text = await callProvider(fetcher, ctx, prov, system, user, workflow, laneTimeoutMs);
        const parsed = parseBatchResponse(text, workflow, batch);
        if (!parsed) throw new Error('entry count/id mismatch');
        for (const [id, body] of parsed) results.set(id, body);
        return;
      } catch (e) {
        lastErr = e;
        // Task 437: a 429 verdict is a RATE WINDOW, not a dead provider —
        // the flat 1.2s/2.4s retries burned all three attempts inside the
        // same throttle window and failed batches the next window would
        // have served (the owner's "again 429" reports). 4s/8s gives the
        // window a chance to clear; non-429 verdicts keep the snappy path.
        // Task 599: a 429 ALSO arms the reactive rolling-window limiter
        // (above) so the remaining batches of this job run under the
        // provider's per-minute wall instead of failing the whole file.
        const throttled = /429/.test(String(e?.message || e));
        if (throttled) pace429.set(prov.id, Date.now());
        if (attempt < laneAttempts - 1) await new Promise((r) => setTimeout(r, (throttled ? 4000 : 1200) * (attempt + 1)));
      }
    }
    throw new Error(`batch failed: ${lastErr?.message || lastErr}`);
  };

  // Bounded concurrency (2) — an AI provider rate-limits hard otherwise.
  const queue = [...batches].filter((b) => !(resumeMap && b.length && b.every((e) => resumeMap.has(e.id))));
  const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length) {
      const b = queue.shift();
      if (!b) continue;
      // Task 428: the failed batch walks the chain — the primary's honest 3
      // attempts first, then each ticked extra provider in order; every
      // provider's verdict rides the final error (the repo's
      // buildCombinedError wording, generalized to N entries).
      // Task 470: multi-primary refs scope the chain to ONE provider (opts
      // .provider set by the materializer) — this walk then has a single
      // entry, so a failed batch NEVER substitutes another provider's work.
      // The multi-provider walk remains only for legacy pr-less refs.
      let lastErrs = null;
      for (const prov of chain) {
        try { await runBatch(b, prov); lastErrs = null; break; }
        catch (e) {
          lastErrs = lastErrs || [];
          lastErrs.push({ id: prov.id, message: String(e?.message || e).replace(/^batch failed: /, '') });
        }
      }
      if (lastErrs) {
        throw new Error(lastErrs.map((f) => `Provider (${f.id}) failed: ${f.message}`).join('\n'));
      }
      // Task 462: the batch landed — hand its texts to the checkpoint (the
      // job wrapper persists + timestamps progress so a stale-restart
      // resumes instead of re-spending from cue zero).
      if (typeof opts.onProgress === 'function' && b.length) {
        try {
          opts.onProgress(b.map((e) => ({ id: e.id, text: results.has(e.id) ? String(results.get(e.id)) : e.text })));
        } catch { /* checkpointing never breaks translation */ }
      }
    }
  });
  await Promise.all(workers);

  // Task 462: any cue id the checkpoint carried but this run's fresh calls
  // did not cover (fully-skipped batches never entered results above —
  // restore them here so the final VTT is complete).
  if (resumeMap && resumeMap.size) {
    for (const [id, text] of resumeMap) {
      if (!results.has(id) && typeof text === 'string' && text.trim()) results.set(id, text);
    }
  }

  const out = cues.map((c, i) => (results.has(i) ? { ...c, text: results.get(i) } : c));
  return { cues: out };
}

// ─── Job store — loading-then-reselect lifecycle ─────────────────────────
// key = sha256(source identity | target | workflow). Task 427 (the repo's
// Smart Caching — "translate once, benefit everyone"): the capability
// token is stripped from the hashed identity, so two installs translating
// the SAME source file share one job — the first spend serves everyone on
// this server. Task 428: workflow is always the xml default (the four-
// workflow selector is removed); old refs may still carry w — kept in the
// key so pre-existing cached jobs stay stable. States:
//   pending → done(vtt) | error(message). Error cooldown 60s before a retry
//   is allowed (a broken provider must not loop on player refetches).
const trJobs = new Map();
const TR_JOBS_MAX = 300;
const TR_JOB_TTL_MS = 6 * 60 * 60 * 1000;
const TR_ERROR_COOLDOWN_MS = 60_000;
// Task 430 hardening: a pending job is bounded per call, but a tarpitted
// egress can stack many slow calls — a pending entry that outlives this
// window releases the key so the next reselect starts a FRESH attempt
// instead of loading forever (the old async fn, if still alive, writes to
// its own captured object and can no longer touch the map).
// Task 462: the stale marker is PROGRESS-keyed now, not elapsed-keyed — a
// grinding-but-alive job (each batch lands < TR_PENDING_STALE_MS apart)
// is never abandoned mid-flight; only a truly silent one is. The released
// job's checkpoint (trPartials below) seeds the fresh attempt so a restart
// never re-spends from cue zero.
const TR_PENDING_STALE_MS = 10 * 60_000;
// Task 462: the checkpoint store — jobKey → Map(cueId → translated text).
// Survives job deletion (the stale sweep and the error path) so the next
// attempt RESUMES. FIFO-capped; each entry rides the 6h job TTL semantics
// (swept with the same clock, capped harder — partials are a few hundred KB
// worst case).
const trPartials = new Map();
const TR_PARTIALS_MAX = 200;
function trPartialsSweep() {
  while (trPartials.size > TR_PARTIALS_MAX) trPartials.delete(trPartials.keys().next().value);
}
const MAX_GLOBAL_INFLIGHT = 6;
const MAX_SID_INFLIGHT = 2;

export function trJobKey(ref) {
  const src = (ref.src && typeof ref.src === 'object') ? { ...ref.src, k: '' } : ref.src;
  // Task 429: ln rides the hash again — a learn track (dual-language output)
  // and its plain translated sibling are DIFFERENT caches for the same source.
  // Task 470: pr rides the hash — multi-primary (owner: "make it return
  // subtitles from all providers that are chosen") gives every chosen provider
  // its OWN cache/job: Gemini's Nepali and OpenRouter's Nepali are different
  // tracks, never shared. Legacy pr-less refs hash pr:'' and stay stable.
  return crypto.createHash('sha256').update(JSON.stringify({
    p: src, to: ref.to, w: ref.w || 'x', ln: ref.ln ? 1 : 0, pr: String(ref.pr || '').trim().toLowerCase(),
  })).digest('hex');
}

function trJobSweep() {
  const now = Date.now();
  for (const [k, j] of trJobs) {
    if (now - j.ts > TR_JOB_TTL_MS) trJobs.delete(k);
  }
}

export function trJobPending(ref) {
  const j = trJobs.get(trJobKey(ref));
  return !!j && j.status === 'pending';
}

// Full state for the serving route's Cache-Control: pending AND error
// payloads must never pin (the reselect needs the fresh result / the retry
// to land) — only 'done' rides the long TTL.
export function trJobState(ref) {
  const j = trJobs.get(trJobKey(ref));
  return j ? j.status : null;
}

// Task 429 (owner: "Add learn mode below of the secondary language … Make
// sure learn mode works as well."): Learn Mode is BACK (the Task-427 port,
// exact same contract). Learn refs carry ln=1 and their output is
// dual-language cues — translation bold on top, original beneath in the dual
// merge's visual format ('›' italic font line). An untranslated or identical
// entry never ships a duplicated line.
export function mergeLearnCues(originalCues, translatedCues) {
  return originalCues.map((c, i) => {
    const base = translatedCues[i] || c;
    const tr = String(base.text ?? '').replace(/\s+/g, ' ').trim();
    const orig = String(c.text ?? '').replace(/\s+/g, ' ').trim();
    if (!orig) return base;
    if (!tr || tr === orig) return { ...c, text: c.text }; // passthrough — no dup line
    return { ...c, text: `<b>${tr}</b> › <i><font>${orig}</font></i>` };
  });
}

function loadingVtt(targetName) {
  return cuesToVtt([{
    startMs: 0, endMs: 12_000,
    // Task 462: honest timing — measured on production, a full file can
    // take several minutes on the free endpoint (Render egress + Google
    // throttle pacing); the checkpoint makes the wait bounded, and the
    // cue now says so instead of promising "about a minute".
    text: `AI translation in progress (${targetName}).\nWait a minute or two — large files take several minutes.\nThen RESELECT this track to load the translation.`,
  }]);
}

function errorVtt(reason) {
  return cuesToVtt([{
    startMs: 0, endMs: 12_000,
    text: `AI translation failed: ${reason}\nCheck the provider key in the dashboard, or reselect to retry.`,
  }]);
}

// materializeTranslatedTrack — the p:'xlat' arm of materializeTrack.
// helpers: { fetcher, ctx, materializeRef(ref) → vtt|null, storeLookup,
//            sidForToken(tok) → sid, langOk(code) → bool,
//            langName(code) → string, logger }
export async function materializeTranslatedTrack(ref, helpers = {}) {
  const { fetcher, ctx, materializeRef, storeLookup, sidForToken, langOk, langName, logger } = helpers;
  const to = String(ref?.to || '').toLowerCase();
  if (!to || !langOk(to)) return { vtt: null, pending: false, error: 'bad target language' };
  const src = ref?.src;
  if (!src || typeof src !== 'object' || typeof src.p !== 'string') return { vtt: null, pending: false, error: 'bad source ref' };

  // ref.k / src.k are capability TOKENS (never the raw sid) — resolve the
  // sid exactly like resolveKeysForRef does, then read the tr config from
  // the same rungs (vault → store row → env).
  // Task 652: try ref.k first, then src.k (the old `a || b` preserved) and
  // DISTINGUISH the two failure classes below — a non-empty k that decrypts
  // to no sid is a stale row from an earlier boot (the tokKey rotated across
  // a deploy), not a missing provider setup; the serve boundaries re-stamp
  // such rows (Task 652) so the picker's next open heals the URL.
  let sid = '';
  let tokA = null;
  try { tokA = sidForToken?.(ref.k) || null; } catch { tokA = null; }
  if (!tokA) { try { tokA = sidForToken?.(src.k) || null; } catch { tokA = null; } }
  sid = String(tokA || '');
  const trCfg = resolveTrConfigFor(sid, storeLookup);
  // Task 428: the FULL provider chain gates the job (primary + the
  // multi-provider extras) — configured-but-unusable primaries no longer
  // sink a job when a ticked extra is usable.
  const chain = effectiveProviderChain(trCfg);
  if (!chain.length) {
    const hadTok = String(ref?.k || '').length > 0 || String(src?.k || '').length > 0;
    if (hadTok && !sid) return { vtt: null, pending: false, error: 'capability token stale — reopen the subtitles picker to re-mint it' };
    return { vtt: null, pending: false, error: 'translation provider not configured' };
  }
  // Task 470: refs minted by the multi-primary picker carry pr — the job rides
  // THAT provider ONLY (no chain substitution; owner: "don't keep fall over").
  // An unknown/unusable pr is an HONEST error, never a silent fallback to
  // another provider's translation.
  let prov = chain[0];
  const prId = String(ref.pr || '').trim().toLowerCase().slice(0, 32);
  if (prId) {
    const scoped = effectiveProvider(trCfg, prId);
    if (!scoped) return { vtt: null, pending: false, error: `translation provider (${prId}) not configured or unusable` };
    prov = scoped;
  }

  // Task 428: the workflow selector is REMOVED — every job runs the xml
  // default (the best-sync workflow; old refs carrying w keep their job-key
  // stability but translate through the same xml path).
  // Task 429: Learn Mode output for this target (minted refs carry ln=1;
  // env-armed installs derive it from the resolved config — the Task-427
  // rule, kept verbatim).
  const learn = Boolean(ref.ln) || (Array.isArray(trCfg.learnLangs) && trCfg.learnLangs.includes(to));

  trJobSweep();
  // Task 470: pr rides the job key (per-provider caches) — the materializer
  // MUST hash the SAME pr the serving route's trJobState(ref) hashes, or the
  // player's reselect would never see the job's terminal state.
  const key = trJobKey({ src, to, w: ref.w, ln: learn ? 1 : 0, pr: prId });
  const existing = trJobs.get(key);
  if (existing) {
    if (existing.status === 'done') return { vtt: existing.vtt, pending: false };
    if (existing.status === 'pending') {
      // Task 430: a pending entry past the stale window releases the key —
      // the next fetch below starts a fresh attempt instead of loading
      // forever (a hung grind on a tarpitted egress self-heals here).
      // Task 462: PROGRESS-keyed — lastProgressAt advances on every landed
      // batch, so a grinding-but-alive job is never abandoned mid-flight.
      if (Date.now() - (existing.lastProgressAt || existing.ts) > TR_PENDING_STALE_MS) trJobs.delete(key);
      else return { vtt: loadingVtt(langName(to) || to), pending: true };
    }
    if (existing.status === 'error') {
      if (Date.now() - existing.ts < TR_ERROR_COOLDOWN_MS) return { vtt: errorVtt(existing.error), pending: false, error: existing.error };
      trJobs.delete(key); // cooldown lapsed — allow a fresh attempt below
    }
  }

  // Inflight bounds: a burst of crafted refs must not run away with AI spend.
  let inflightGlobal = 0;
  const sidInflight = new Set();
  for (const j of trJobs.values()) {
    if (j.status === 'pending') {
      inflightGlobal++;
      if (j.sid && j.sid === sid) sidInflight.add(j.key);
    }
  }
  if (inflightGlobal >= MAX_GLOBAL_INFLIGHT || sidInflight.size >= MAX_SID_INFLIGHT) {
    return { vtt: loadingVtt(langName(to) || to), pending: true };
  }

  // Task 462: the fresh attempt RESUMES the previous run's checkpoint (a
  // stale-swept or errored grind continues where it stopped — never from
  // cue zero). onProgress persists every landed batch + refreshes
  // lastProgressAt, so the stale marker (progress-keyed) only fires on a
  // job that has truly gone silent.
  const partial = trPartials.get(key) || new Map();
  const job = { status: 'pending', vtt: null, error: null, ts: Date.now(), key, sid, partial, lastProgressAt: Date.now() };
  trJobs.set(key, job);
  if (trJobs.size > TR_JOBS_MAX) {
    const oldest = [...trJobs.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) trJobs.delete(oldest[0]);
  }

  (async () => {
    try {
      const srcVtt = await materializeRef(src);
      if (!srcVtt) throw new Error('source subtitle unavailable');
      const cues = parseCues(srcVtt).filter((c) => c && typeof c.text === 'string');
      if (!cues.length) throw new Error('source subtitle has no cues');
      const r = await translateCues(fetcher, ctx, cues, {
        // Task 470: minted refs carry pr → the job is scoped to THAT provider
        // (multi-primary: every chosen provider translates its own track, no
        // failover). Legacy pr-less refs keep the full-chain lane below.
        ...(prId ? { provider: prId } : {}),
        targetLang: to, targetName: langName(to) || to,
        workflow: 'xml', trCfg,
        // Task 462: checkpoint in / checkpoint out.
        resumeMap: partial.size ? partial : null,
        onProgress: (entries) => {
          for (const en of entries || []) partial.set(en.id, en.text);
          trPartials.set(key, partial);
          trPartialsSweep();
          job.lastProgressAt = Date.now();
        },
      });
      // Task 429: Learn Mode merges the original line beneath the
      // translation; the plain flow ships the translation as-is.
      const finalCues = learn ? mergeLearnCues(cues, r.cues) : r.cues;
      job.vtt = cuesToVtt(finalCues);
      job.status = 'done';
      job.ts = Date.now();
      trPartials.delete(key); // the full VTT now lives in the job + file cache
    } catch (e) {
      job.status = 'error';
      job.error = String(e?.message || e).slice(0, 140);
      job.ts = Date.now();
      // Task 462: the checkpoint SURVIVES the error (partial progress is
      // real spend) — the post-cooldown retry resumes instead of re-buying
      // every landed batch. Only a finished job clears it.
      trPartials.set(key, partial);
      trPartialsSweep();
      try { logger?.warn?.(`[tr] job failed (${prov.id}→${to}): ${job.error}`); } catch { /* diagnostics only */ }
    }
  })();

  return { vtt: loadingVtt(langName(to) || to), pending: true };
}

// Test a translation provider with a real one-cue round-trip (the configure
// UI's Test button + the Task-444 debounced auto-verify). Rides the FULL
// translateCues pipeline — aligned-API providers (deepl/googletranslate)
// included, so the verdict is exactly what a real job would see. The lane is
// FAST (owner: "quickly and faster with real time valid and invalid
// verification"): ONE attempt (a deterministic key verdict — auth/quota/
// shape — gains nothing from the batch retry ladder; measured on prod, a 429
// test burned 12–13s of pure backoff) and an 8s per-call timeout (keyed LLM
// APIs answer in 1–3s; a hang is itself an honest verdict). Real jobs keep
// the 90s/3-attempt ladder — only this lane is fast.
const TR_TEST_TIMEOUT_MS = 15_000; // Task 468: 8s → 15s — a Gemini-3 thinking pick (3.8-flash) needs ~10-14s for the one-cue verdict; the lite default answers <2s. Still 2× under the old 30s race.
// Task 450: verdict classes for the dashboard chips — the old binary shape
// headlined EVERY failure "Invalid" (measured on prod v1.9.239: the owner's
// VALID Gemini key rode a Google-side 503 'This model is currently
// experiencing high demand' and the chip blamed the key; the real reason
// only lived in the hover title, invisible on mobile). Measured control this
// session: Google authenticates the key BEFORE its location/demand gates —
// a corrupted key answered 401 UNAUTHENTICATED 'API key not valid' while the
// owner's valid key answered 400 FAILED_PRECONDITION (geo) and 503 (demand) —
// so every non-401 class means the key itself PASSED authentication. "Invalid" is reserved for REAL key
// rejections; everything else gets an honest class:
//   auth       — 401 / API_KEY_INVALID / "API key not valid" (the only Invalid)
//   quota      — 429 / quota exceeded (key valid, free-tier cap)
//   restricted — 403 / PERMISSION_DENIED / API not enabled (key valid, needs setup)
//   capacity   — 5xx / high demand / timeout (key accepted, upstream struggling)
//   error      — anything else (no translation, cause unclear)
export function classifyTrVerdict(valid, message) {
  if (valid) return 'valid';
  const m = String(message || '');
  if (/HTTP 401\b|API_KEY_INVALID|API key not valid/i.test(m)) return 'auth';
  // Task 466: HTTP 402 is OpenRouter's own "insufficient credits" verdict —
  // the KEY is authenticated and fine; the account just cannot fund the
  // request (measured live 2026-11-05: a zero-credit OpenRouter key answered
  // 402 'requires more credits, or fewer max_tokens'). Quota class, not
  // error — the chip must never blame the key for an empty balance.
  if (/HTTP 429\b|\bquota\b|HTTP 402\b|insufficient credits|more credits/i.test(m)) return 'quota';
  if (/HTTP 403\b|PERMISSION_DENIED|has not been used in project|is disabled|location is not supported|not available in your region/i.test(m)) return 'restricted';
  if (/HTTP 5\d\d\b|high demand|aborted due to timeout|timed out|timeout/i.test(m)) return 'capacity';
  return 'error';
}

export async function testTrProvider(fetcher, ctx, providerId, trCfg) {
  const t0 = Date.now();
  const finish = (valid, message) => {
    const msg = String(message || '').slice(0, 140);
    return { provider: providerId, valid: Boolean(valid), message: msg, verdictClass: classifyTrVerdict(valid, msg), latencyMs: Date.now() - t0 };
  };
  const prov = effectiveProvider(trCfg, providerId);
  if (!prov) return finish(false, 'provider not configured (key/URL missing)');
  // Task 583 (owner: "ai translation is not working"): the keyless Google lane
  // (googletranslate/subtitlecat) rides burst-429 windows on Render's shared
  // egress — measured live: the same keyless verdict answered invalid at 79ms
  // (all four methods 429'd inside one walk) and valid 3/3 minutes later. A
  // single walk makes the configure-UI chip blame the KEY for an IP-burst
  // window. ONE bounded retry after a short spacing gives the burst a fair
  // shake while staying fast (worst case ≈ two walks ≈ 2-4s, well inside the
  // 15s lane budget); REAL jobs keep their own 3-attempt ladder untouched.
  const run = () => translateCues(fetcher, ctx, [{ startMs: 0, endMs: 1000, text: 'Hello world.' }], {
    provider: prov.id, targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg,
    timeoutMs: TR_TEST_TIMEOUT_MS, attempts: 1,
  });
  let r = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      r = await run();
      break;
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || e);
      // Retry ONLY the egress-burst classes (429 / door / throttle walk
      // exhaustion). Auth/quota/restricted verdicts are deterministic — a
      // retry would just double the spend.
      if (!/HTTP 429|rate limit|door unreachable|unexpected translation response shape/i.test(msg)) break;
      if (attempt === 0) await new Promise((res) => setTimeout(res, 900));
    }
  }
  if (!r) {
    const msg = String(lastErr?.message || lastErr || 'translation failed');
    return finish(false, msg.replace(/DeepL-Auth-Key [^\s]+/g, 'DeepL-Auth-Key ***').replace(/x-goog-api-key: [^\s]+/gi, '***').replace(/\bAQ\.[A-Za-z0-9_-]{8,}/g, '***'));
  }
  const out = String(r.cues?.[0]?.text || '').trim();
  if (!out || out === 'Hello world.') return finish(false, 'provider returned no translation');
  return finish(true, `translated: "${out.slice(0, 60)}"`);
}

// ─── Task 466: LIVE per-provider model catalog (the "choose ai model" UI) ─
// One catalog read per call, through the USER'S OWN key exactly like the
// reference repo's fetchProviderModels — the list the provider would really
// serve this account (region/plan differences are real: the owner's Gemini
// key authenticates on Render while a datacenter egress elsewhere rides
// Google's location gate). Every adapter shares ONE contract: an array of
// model-id strings, deduped + sorted, capped at 400; a listing failure
// throws the honest upstream reason (the UI shows it in the select's error
// option). Not-listable providers (deepl/googletranslate) never reach here —
// the endpoint answers { models: [] } straight from the registry flag.
const TR_MODEL_LIST_TIMEOUT_MS = 12_000;
// ── Task 468 (owner: "Remove this image/video generator ai models from ai
// model selections options for all ai providers … keep the working ai models
// … keep titles to those models that has preview (eg. like Gemini 3.2
// Flash(preview)) in organized way") ─────────────────────────────────────
// The catalogs are now {id,label} rows and TEXT-CAPABLE ONLY: image/video
// generators (imagen/dall-e/flux/sora/veo/…), TTS/speech (tts/whisper/…),
// embeddings and specialized agents (antigravity/deep-research/computer-use)
// can never carry a subtitle translation, so they must not appear in the
// picker. Labels are the provider's own title where it exists (Gemini
// displayName, OpenRouter/Anthropic name fields) and a humanized id
// otherwise ("gemini-3-flash-preview" → "Gemini 3 Flash (preview)").
const TR_MODEL_CUT_RE = /imagen|image|dall[-_ ]?e|flux|stable[-_ ]?diffusion|sdxl|sd3|sora|veo|kling|runway|luma|pixverse|hailuo|wan[-_ ]?(?:video|2\.)|midjourney|ideogram|recraft|photon|grok-\d[-_ ]?image|gpt-image|dall-e-\d|tts|voice|speech|audio|whisper|transcribe|diarize|music|lyria|elevenlabs|realtime|embedding|embed-|rerank|bge|clip|moderation|guard|antigravity|deep-research|computer-use|robotics|aqa$|learnlm|-vl-|vl-\d|ocr|vision-gen|multimod/i;
const TR_MODEL_HUMAN_EDGE = (w) => {
  if (/^[\d.]+$/.test(w)) return w;
  const brand = { openai: 'OpenAI', xai: 'xAI', deepseek: 'DeepSeek', gemini: 'Gemini' }[w.toLowerCase()];
  if (brand) return brand;
  if (/^(it|ai|gpt|hl|bge|sdxl|sd3|x0)$/i.test(w)) return w.toUpperCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};
export function humanizeModelLabel(id) {
  const s = String(id || '').trim();
  if (!s) return '';
  let label = s.replace(/:free$/i, '');
  label = label.replace(/\.(v\d+)/i, ' $1');
  label = label.split('/').map((seg) => seg.replace(/[-_]+/g, ' ').trim().split(/\s+/).map(TR_MODEL_HUMAN_EDGE).join(' ')).join(' — ');
  if (/preview/i.test(s)) label = `${label.replace(/\s*preview\s*$/i, '')} (preview)`;
  if (/:free$/i.test(s)) label = `${label} (free)`;
  return label || s;
}
export async function listProviderModels(fetcher, ctx, providerId, { key = '', customUrl = '' } = {}) {
  const p = TR_BY_ID.get(String(providerId || '').toLowerCase());
  if (!p || !p.modelListable) return [];
  // One dedupe+sort contract: text-only rows, alphabetical by label, cap 400.
  const list = (rows) => {
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const id = String(r?.id || '').trim();
      if (!id || seen.has(id) || TR_MODEL_CUT_RE.test(id)) continue;
      seen.add(id);
      out.push({ id, label: String(r?.label || '').trim() || humanizeModelLabel(id) });
    }
    out.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    return out.slice(0, 400);
  };
  const parseOpenAi = (body) => {
    const j = typeof body === 'string' ? JSON.parse(body) : body;
    const rows = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.models) ? j.models : []);
    return rows.map((m) => ({ id: (typeof m === 'string' ? m : m?.id || m?.name || ''), label: (typeof m === 'string' ? '' : m?.display_name || '') }));
  };
  switch (p.id) {
    case 'gemini': {
      // v1beta/models with the caller's key; only generateContent-capable
      // models are translation candidates. The 'models/' prefix is stripped
      // (the generateContent URL form our adapter calls). Google's own
      // displayName is the label ("Gemini 3 Flash Preview"); the text-only
      // cut drops image/tts/robotics rows even where they claim
      // generateContent support.
      const r = await trFetch(fetcher, ctx, 'https://generativelanguage.googleapis.com/v1beta/models', {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        headers: { 'x-goog-api-key': key },
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const rows = Array.isArray(j?.models) ? j.models : [];
      return list(rows
        .filter((m) => (Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods.includes('generateContent') : true))
        .map((m) => ({ id: String(m?.name || '').replace(/^models\//, ''), label: String(m?.displayName || '') })));
    }
    case 'openai':
    case 'xai':
    case 'deepseek':
    case 'mistral': {
      const base = { openai: 'https://api.openai.com/v1', xai: 'https://api.x.ai/v1', deepseek: 'https://api.deepseek.com/v1', mistral: 'https://api.mistral.ai/v1' }[p.id];
      const r = await trFetch(fetcher, ctx, `${base}/models`, {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      return list(parseOpenAi(r.body));
    }
    case 'openrouter': {
      // The catalog endpoint is public — it answers for a zero-credit key
      // too (measured live 2026-11-05), so the picker works even when the
      // account cannot yet fund a completion. Text-output rows only
      // (architecture.output_modality); the '~variant' alias slugs are
      // dropped — they duplicate the canonical ids and the owner's
      // screenshot shows how confusing they are.
      const r = await trFetch(fetcher, ctx, 'https://openrouter.ai/api/v1/models', {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        ...(key ? { headers: { Authorization: `Bearer ${key}` } } : {}),
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const rows = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.models) ? j.models : []);
      return list(rows
        .filter((m) => !String(m?.id || '').startsWith('~'))
        .filter((m) => {
          const outMod = String(m?.architecture?.output_modality || m?.output_modality || '').toLowerCase();
          if (!outMod) return true; // fail-open to the id-pattern cut only
          return outMod.split('+').every((x) => x === 'text');
        })
        .map((m) => {
          const name = String(m?.name || '').trim();
          const free = /:free$/i.test(String(m?.id || ''));
          return { id: m?.id, label: free && name && !/free/i.test(name) ? `${name} (free)` : name };
        }));
    }
    case 'anthropic': {
      const r = await trFetch(fetcher, ctx, 'https://api.anthropic.com/v1/models?limit=200', {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      return list(parseOpenAi(r.body));
    }
    case 'cfworkers': {
      const sep = String(key || '').indexOf('|');
      if (sep <= 0) throw new Error('key must be ACCOUNT_ID|TOKEN');
      const accountId = key.slice(0, sep).trim();
      const token = key.slice(sep + 1).trim();
      const r = await trFetch(fetcher, ctx, `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/models`, {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      return list(parseOpenAi(r.body));
    }
    case 'custom': {
      const v = validateCustomBaseUrl(customUrl || '');
      if (!v.valid) throw new Error(`custom URL refused: ${v.error}`);
      const r = await trFetch(fetcher, ctx, `${v.base.replace(/\/+$/, '')}/models`, {
        method: 'GET', timeoutMs: TR_MODEL_LIST_TIMEOUT_MS,
        ...(key ? { headers: { Authorization: `Bearer ${key}` } } : {}),
      });
      if (r.status !== 200) throw new Error(upstreamReason(r.status, r.body));
      return list(parseOpenAi(r.body));
    }
    default:
      return [];
  }
}
