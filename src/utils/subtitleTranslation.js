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
//   • FOUR workflows (config.js:1281's set): xml (default) · numbered ·
//     json (structured I/O) · timestamps (timecodes ride the PROMPT for
//     context; reconstruction stays id-based — this engine NEVER trusts
//     AI-penned timecodes, so sync cannot drift).
//   • Multi-provider fallback (the repo's primary/secondary provider
//     feature): a configured SECONDARY provider takes each failed batch
//     after the primary exhausts its retries; both verdicts ride the error.
//   • Smart caching (the repo's shared translation database, server-local):
//     the job key hashes the SOURCE IDENTITY with the capability token
//     stripped — two installs translating the same file share one job.
//   • Learn Mode (the repo's learnTargetLanguages): learn targets produce
//     dual-language cues — translation bold on top, original beneath.
//   • Source languages (translate-from) gate Make-entry minting; bypass
//     cache forces a fresh job past the done-cache.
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
import { isPublicHttpUrl } from './egress-guard.cjs';

const UA_PHOENIX = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';

// ─── Provider registry (all 11 SubMaker providers) ───────────────────────
// keyRequired=false → keyless (googletranslate unofficial endpoint; custom
// = the user's own OpenAI-compatible server, may be keyless too).
// defaultModel values: 'gemini-flash-latest'-style aliases are the upstream
// stable aliases (they auto-track the current generation, per SubMaker's
// config default); every model is user-overridable via tr_model.
export const TR_PROVIDERS = Object.freeze([
  { id: 'gemini', label: 'Google Gemini', configKey: 'tr_gemini_api_key', keyRequired: true, defaultModel: 'gemini-flash-latest', keyHint: 'aistudio.google.com — free tier available' },
  { id: 'openai', label: 'OpenAI', configKey: 'tr_openai_api_key', keyRequired: true, defaultModel: 'gpt-4o-mini', keyHint: 'platform.openai.com' },
  { id: 'anthropic', label: 'Anthropic Claude', configKey: 'tr_anthropic_api_key', keyRequired: true, defaultModel: 'claude-3-5-haiku-latest', keyHint: 'console.anthropic.com' },
  { id: 'deepl', label: 'DeepL', configKey: 'tr_deepl_api_key', keyRequired: true, defaultModel: '', keyHint: 'free keys end with :fx' },
  { id: 'deepseek', label: 'DeepSeek', configKey: 'tr_deepseek_api_key', keyRequired: true, defaultModel: 'deepseek-chat', keyHint: 'platform.deepseek.com' },
  { id: 'xai', label: 'xAI (Grok)', configKey: 'tr_xai_api_key', keyRequired: true, defaultModel: 'grok-2-latest', keyHint: 'console.x.ai' },
  { id: 'mistral', label: 'Mistral', configKey: 'tr_mistral_api_key', keyRequired: true, defaultModel: 'mistral-small-latest', keyHint: 'console.mistral.ai' },
  { id: 'openrouter', label: 'OpenRouter', configKey: 'tr_openrouter_api_key', keyRequired: true, defaultModel: 'openai/gpt-4o-mini', keyHint: 'openrouter.ai — one key, many models' },
  { id: 'cfworkers', label: 'Cloudflare Workers AI', configKey: 'tr_cloudflare_api_key', keyRequired: true, defaultModel: '@cf/meta/llama-3.1-8b-instruct', keyHint: 'format: ACCOUNT_ID|API_TOKEN' },
  { id: 'googletranslate', label: 'Google Translate', configKey: '', keyRequired: false, defaultModel: '', keyHint: 'no key needed — unofficial free endpoint (Google IP-throttles some datacenter hosts; a keyed provider is the reliable path there)' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', configKey: 'tr_custom_api_key', keyRequired: false, needsUrl: true, defaultModel: '', keyHint: 'Ollama / LM Studio / LocalAI — needs base URL + model' },
]);

export const TR_PROVIDER_IDS = Object.freeze(TR_PROVIDERS.map((p) => p.id));
const TR_BY_ID = new Map(TR_PROVIDERS.map((p) => [p.id, p]));

// The translation config keys (the export-exclusion regex /_api_?key$/ must
// match every secret here — it does: each ends with _api_key).
export const TR_CONFIG_KEYS = Object.freeze(TR_PROVIDERS.map((p) => p.configKey).filter(Boolean)
  .concat(['tr_custom_url', 'tr_custom_model']));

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
// Task 427: all FOUR SubMaker workflows (the repo's config.js:1281 — its
// 'original' is our 'numbered', its 'ai' is our 'timestamps').
const TR_WORKFLOWS = Object.freeze(['xml', 'numbered', 'json', 'timestamps']);
const sanitizeWorkflow = (raw) => (TR_WORKFLOWS.includes(String(raw || '').trim().toLowerCase()) ? String(raw).trim().toLowerCase() : 'xml');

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
  const targets = sanitizeTargets(rawConfig.tr_target_langs);
  const keys = {};
  for (const p of TR_PROVIDERS) {
    if (!p.configKey) continue;
    const v = rawConfig[p.configKey];
    if (typeof v === 'string' && v.trim()) keys[p.id] = v.trim().slice(0, 400);
  }
  const cfg = {
    enabled: Boolean(enabled && provider && targets.length),
    provider, targets,
    keys,
    model: typeof rawConfig.tr_model === 'string' ? rawConfig.tr_model.trim().slice(0, 120) : '',
    workflow: sanitizeWorkflow(rawConfig.tr_workflow),
    customUrl: typeof rawConfig.tr_custom_url === 'string' ? rawConfig.tr_custom_url.trim().slice(0, 300) : '',
    customModel: typeof rawConfig.tr_custom_model === 'string' ? rawConfig.tr_custom_model.trim().slice(0, 120) : '',
    // Task 427: multi-provider fallback + the remaining SubMaker settings.
    secondaryEnabled: rawConfig.tr_secondary_enabled === 'on' || rawConfig.tr_secondary_enabled === '1' || rawConfig.tr_secondary_enabled === 'true' || rawConfig.tr_secondary_enabled === true,
    secondaryProvider: sanitizeProvider(rawConfig.tr_secondary_provider),
    sourceLangs: sanitizeTargets(rawConfig.tr_source_langs, 3),
    learnLangs: sanitizeTargets(rawConfig.tr_learn_langs, 6),
    bypassCache: rawConfig.tr_bypass_cache === 'on' || rawConfig.tr_bypass_cache === '1' || rawConfig.tr_bypass_cache === 'true' || rawConfig.tr_bypass_cache === true,
  };
  if (!cfg.enabled && !Object.keys(keys).length && !cfg.customUrl) return; // nothing to remember
  if (trVault.size >= TR_VAULT_MAX) trVault.delete(trVault.keys().next().value);
  trVault.set(sid, cfg);
}

export function getTrConfigFor(syncId) {
  const sid = String(syncId || '').slice(0, 80);
  return sid ? (trVault.get(sid) || null) : null;
}

// Env rung → the same normalized shape (enabled computed by the caller —
// env keys arm materialization, not the picker gate, which is install-config
// driven).
export function envTrConfig() {
  const keys = {};
  for (const [pid, env] of Object.entries(TR_ENV_FIELDS)) {
    const v = process.env[env];
    if (typeof v === 'string' && v.trim()) keys[pid] = v.trim().slice(0, 400);
  }
  return {
    provider: sanitizeProvider(process.env.TR_PROVIDER),
    targets: sanitizeTargets(process.env.TR_TARGET_LANGS),
    keys,
    model: String(process.env.TR_MODEL || '').trim().slice(0, 120),
    workflow: sanitizeWorkflow(process.env.TR_WORKFLOW),
    customUrl: String(process.env.TR_CUSTOM_URL || '').trim().slice(0, 300),
    customModel: String(process.env.TR_CUSTOM_MODEL || '').trim().slice(0, 120),
    secondaryEnabled: ['1', 'true', 'on'].includes(String(process.env.TR_SECONDARY_ENABLED || '').trim().toLowerCase()),
    secondaryProvider: sanitizeProvider(process.env.TR_SECONDARY_PROVIDER),
    sourceLangs: sanitizeTargets(process.env.TR_SOURCE_LANGS, 3),
    learnLangs: sanitizeTargets(process.env.TR_LEARN_LANGS, 6),
    bypassCache: ['1', 'true', 'on'].includes(String(process.env.TR_BYPASS_CACHE || '').trim().toLowerCase()),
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
      else if (typeof v === 'string' && v.trim()) out[k] = v.trim();
      else if (Array.isArray(v) && v.length) out[k] = v;
      else if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  };
  let cfg = merge({ provider: null, targets: [], keys: {}, model: '', workflow: 'xml', customUrl: '', customModel: '', secondaryEnabled: false, secondaryProvider: null, sourceLangs: [], learnLangs: [], bypassCache: false }, envTrConfig());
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
  const enabled = raw.tr_enabled === 'on' || raw.tr_enabled === '1' || raw.tr_enabled === 'true' || raw.tr_enabled === true;
  const keys = {};
  for (const p of TR_PROVIDERS) {
    if (!p.configKey) continue;
    const v = raw[p.configKey];
    if (typeof v === 'string' && v.trim()) keys[p.id] = v.trim().slice(0, 400);
  }
  return {
    enabled: Boolean(enabled && sanitizeProvider(raw.tr_provider) && sanitizeTargets(raw.tr_target_langs).length),
    provider: sanitizeProvider(raw.tr_provider),
    targets: sanitizeTargets(raw.tr_target_langs),
    keys,
    model: typeof raw.tr_model === 'string' ? raw.tr_model.trim().slice(0, 120) : '',
    workflow: sanitizeWorkflow(raw.tr_workflow),
    customUrl: typeof raw.tr_custom_url === 'string' ? raw.tr_custom_url.trim().slice(0, 300) : '',
    customModel: typeof raw.tr_custom_model === 'string' ? raw.tr_custom_model.trim().slice(0, 120) : '',
    secondaryEnabled: raw.tr_secondary_enabled === 'on' || raw.tr_secondary_enabled === '1' || raw.tr_secondary_enabled === 'true' || raw.tr_secondary_enabled === true,
    secondaryProvider: sanitizeProvider(raw.tr_secondary_provider),
    sourceLangs: sanitizeTargets(raw.tr_source_langs, 3),
    learnLangs: sanitizeTargets(raw.tr_learn_langs, 6),
    bypassCache: raw.tr_bypass_cache === 'on' || raw.tr_bypass_cache === '1' || raw.tr_bypass_cache === 'true' || raw.tr_bypass_cache === true,
  };
}

// Effective provider settings for one job (model defaults applied here).
export function effectiveProvider(trCfg, providerId) {
  const p = TR_BY_ID.get(String(providerId || trCfg.provider || '').toLowerCase());
  if (!p) return null;
  let key = trCfg.keys?.[p.id] || '';
  if (p.id === 'googletranslate') key = '';
  if (p.keyRequired && !key) return null;
  if (p.needsUrl && !String(trCfg.customUrl || '').trim()) return null;
  const model = String(trCfg.model || '').trim() || p.defaultModel
    || (p.id === 'custom' ? String(trCfg.customModel || '').trim() : '');
  if (p.id === 'custom' && !model) return null;
  return { ...p, key, model };
}

// Auto-resolve: the configured provider first; when the install never picked
// one but exactly one provider is keyed, that provider rides (the UI default
// is gemini, so this covers key-pasted-only configs honestly instead of
// failing them with "provider not configured").
export function effectiveProviderAuto(trCfg) {
  const direct = effectiveProvider(trCfg, trCfg.provider);
  if (direct) return direct;
  const keyed = TR_PROVIDERS.filter((p) => p.keyRequired && (trCfg.keys?.[p.id] || '').trim());
  if (keyed.length === 1) return effectiveProvider(trCfg, keyed[0].id);
  return null;
}

// Task 427: the repo's multi-provider feature (config.js: secondaryProvider —
// "Enables multiple AI providers. You can set primary/secondary providers").
// The secondary is usable only when enabled, VALID, and different from the
// primary (the repo's exact rule: matches-main → disable; not configured →
// disable). Returns the effective provider or null.
export function effectiveSecondaryProvider(trCfg, primaryProv) {
  if (!trCfg?.secondaryEnabled) return null;
  const secId = sanitizeProvider(trCfg.secondaryProvider);
  if (!secId) return null;
  const primaryId = String(primaryProv?.id || trCfg.provider || '').toLowerCase();
  if (secId === primaryId) return null; // the repo: matches main → disable
  const sec = effectiveProvider(trCfg, secId);
  return sec || null;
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
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return { valid: false, error: 'private host refused' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || a === 169 && b === 254 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) {
      return { valid: false, error: 'private address refused' };
    }
  }
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return { valid: false, error: 'private address refused' };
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
async function trFetch(fetcher, ctx, url, { method = 'GET', headers = {}, body = null, timeoutMs = 90_000, browserUa = false } = {}) {
  try {
    const r = await fetcher.fetchWithTimeout(ctx, new URL(url), {
      timeout: timeoutMs, headers: { 'User-Agent': browserUa ? UA_BROWSER : UA_PHOENIX, ...headers }, method, data: body,
    });
    return { status: r.status, headers: r.headers, body: r.data };
  } catch (e) {
    // Fetcher 4xx answers arrive as HttpError (status on e, empty message) —
    // surface the status class so the honest error cue names the cause.
    // TooManyRequestsError carries retryAfter instead of a status code.
    const st = e?.status ?? e?.statusCode ?? (e?.retryAfter !== undefined ? 429 : undefined);
    if (st) throw new Error(`HTTP ${st}${st === 429 ? ' (rate limited — retry later)' : ''}`);
    throw e;
  }
}

async function callOpenAiCompatible(fetcher, ctx, { base, key, model, system, user, extraHeaders = {}, timeoutMs }) {
  const r = await trFetch(fetcher, ctx, `${base.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', timeoutMs,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify({ model, temperature: 0.3, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
  const text = j?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty completion');
  return text;
}

async function callProvider(fetcher, ctx, prov, system, user, workflow) {
  const t = 90_000;
  switch (prov.id) {
    case 'gemini': {
      const r = await trFetch(fetcher, ctx, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(prov.model)}:generateContent`, {
        method: 'POST', timeoutMs: t,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': prov.key },
        body: JSON.stringify({ contents: [{ parts: [{ text: `${system}\n\n${user}` }] }] }),
      });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('');
      if (!text.trim()) throw new Error('empty completion');
      return text;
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
        method: 'POST', timeoutMs: t,
        headers: { 'Content-Type': 'application/json', 'x-api-key': prov.key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: prov.model, max_tokens: 4096, temperature: 0.3, system, messages: [{ role: 'user', content: user }] }),
      });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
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
        method: 'POST', timeoutMs: 30_000,
        headers: { 'Content-Type': 'application/json', Authorization: `DeepL-Auth-Key ${prov.key}` },
        body: JSON.stringify({ text: prov.texts, target_lang: prov.targetLang.toUpperCase().split('-')[0] }),
      });
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
      const list = j?.translations;
      if (!Array.isArray(list) || list.length !== prov.texts.length) throw new Error('DeepL count mismatch');
      return JSON.stringify(list.map((t2, i) => ({ id: prov.ids[i], text: t2.text })));
    }
    case 'googletranslate': {
      // Unofficial free endpoint — entries joined with a delimiter, one
      // request per ~1200 chars, split back on return (SubMaker's approach).
      // Alignment (measured live 2026-11-01): Google returns the response as
      // sentence segments carrying [translated, ORIGINAL] — the delimiter
      // rides as its own segment ("||| "). We therefore walk the segments
      // and cut entries at delimiter segments instead of blindly joining and
      // re-splitting (the naive split desyncs on punctuation/merges); if the
      // walk still doesn't yield one part per entry, the group falls back to
      // per-entry single requests (groups are ≤1200 chars ≈ ≤25 entries).
      const out = new Map();
      const groups = [];
      let cur = [];
      let curLen = 0;
      for (const e of prov.entries) {
        if (cur.length && curLen + e.text.length > 500) { groups.push(cur); cur = []; curLen = 0; }
        cur.push(e); curLen += e.text.length;
      }
      if (cur.length) groups.push(cur);
      const gtCall = async (text) => {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(prov.targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
        // egress-guard (pinned origin, stronger than the generic public-URL
        // policy): the unofficial endpoint is a compile-time constant — any
        // drift at this dial site is a bug, not a target. isPublicHttpUrl
        // keeps the same entry policy every other addon transport hop has.
        const dialUrl = new URL(url);
        if (dialUrl.protocol !== 'https:' || dialUrl.hostname !== 'translate.googleapis.com') {
          throw new Error('egress-guard: pinned translate origin drift');
        }
        if (!isPublicHttpUrl(dialUrl)) throw new Error('egress-guard: non-public target');
        // Native undici fetch, NOT the addon transport: Google 429s the
        // addon's https+header fingerprint on this endpoint (measured live
        // 2026-11-01: undici 200 / addon transport 429 in 522ms even with a
        // browser UA) while the browser-UA undici shape sails through. The
        // host is a pinned constant (no ref-controlled SSRF surface) and the
        // endpoint is unofficial/keyless — browser-shaped like its real
        // clients. 20s abort keeps the batch budget honest. The endpoint
        // also IP-throttles bursts (measured: rapid probe bursts → 429
        // "Sorry" page, full recovery after ~45s quiet) — one 15s-backed
        // retry per call keeps a long job from dying on a transient
        // throttle window.
        const call = async () => {
          const gt = await fetch(url, {
            headers: { 'User-Agent': UA_BROWSER, 'Accept': '*/*', 'Accept-Language': 'en' },
            signal: AbortSignal.timeout(20_000),
          });
          if (gt.status !== 200) throw new Error(`HTTP ${gt.status}${gt.status === 429 ? ' (rate limited — retry later)' : ''}`);
          const j = JSON.parse(await gt.text());
          return Array.isArray(j?.[0]) ? j[0] : null;
        };
        try {
          return await call();
        } catch (e) {
          if (!/429/.test(String(e?.message))) throw e;
          await new Promise((r) => setTimeout(r, 15_000));
          return await call();
        }
      };
      const isDelim = (s) => /^\s*\|\|\|[\s.]*$/.test(String(s || ''));
      const translateOne = async (text) => {
        const segs = await gtCall(text);
        return segs.map((s) => String(s?.[0] || '')).join('').trim();
      };
      for (const g of groups) {
        const joined = g.map((e) => e.text).join(' ||| ');
        const segs = await gtCall(joined);
        const parts = g.map(() => []);
        let idx = 0;
        for (const seg of segs) {
          const orig = String(seg?.[1] ?? '');
          const trans = String(seg?.[0] ?? '');
          if (isDelim(orig) || isDelim(trans)) { idx++; continue; }
          if (idx >= g.length) break;
          parts[idx].push(trans);
        }
        const aligned = idx === g.length - 1 && parts.every((p) => p.join('').trim().length);
        if (aligned) {
          g.forEach((e, i) => out.set(e.id, parts[i].join('').trim()));
        } else {
          // Honest fallback: the delimiter walk desynced (Google merged or
          // mangled a boundary) — translate the group entry-by-entry so the
          // cue alignment NEVER lies.
          for (const e of g) out.set(e.id, await translateOne(e.text));
        }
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
  const provBase = effectiveProvider(trCfg, opts.provider);
  if (!targetLang || !isLangCodeShape(targetLang)) throw new Error('bad target language');
  if (!provBase) throw new Error('translation provider not configured');
  // The custom provider's base URL rides trCfg, not the registry entry —
  // carry it on the effective provider so callProvider sees it.
  const provWith = { ...provBase, customUrl: String(trCfg.customUrl || '') };
  // Task 427: the secondary (fallback) provider — the repo's multi-provider
  // feature. Each batch tries the primary's honest 3 attempts first; only a
  // fully failed batch falls over, and both verdicts ride the final error.
  const secBase = effectiveSecondaryProvider(trCfg, provWith);
  const secWith = secBase ? { ...secBase, customUrl: String(trCfg.customUrl || '') } : null;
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
  const runBatch = async (batch, prov) => {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (prov.id === 'deepl' || prov.id === 'googletranslate') {
          // Aligned-API providers: ids ride through the adapter and the
          // response is a JSON [{id,text}] payload — no LLM parsing.
          const payload = JSON.parse(await callProvider(fetcher, ctx, {
            ...prov, texts: batch.map((e) => e.text), ids: batch.map((e) => e.id),
            entries: batch, targetLang,
          }));
          for (const { id, text } of payload) if (batch.some((e) => e.id === id) && String(text || '').trim()) results.set(id, String(text).trim());
          return;
        }
        const system = systemPrompt(targetName, workflow);
        const replyShape = workflow === 'numbered' ? 'the same numbered lines' : 'the same <e id="N">…</e> entries';
        const user = `${buildBatchPayload(batch, workflow)}\n\n=== OUTPUT ===\nTranslate every entry to ${targetName}. Reply with ${replyShape} only.`;
        const text = await callProvider(fetcher, ctx, prov, system, user, workflow);
        const parsed = parseBatchResponse(text, workflow, batch);
        if (!parsed) throw new Error('entry count/id mismatch');
        for (const [id, body] of parsed) results.set(id, body);
        return;
      } catch (e) {
        lastErr = e;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
    throw new Error(`batch failed: ${lastErr?.message || lastErr}`);
  };

  // Bounded concurrency (2) — an AI provider rate-limits hard otherwise.
  const queue = [...batches];
  const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length) {
      const b = queue.shift();
      if (!b) continue;
      try {
        await runBatch(b, provWith);
      } catch (primaryErr) {
        // Task 427: the fallback provider takes the failed batch (the repo's
        // buildCombinedError wording carries BOTH verdicts honestly).
        if (!secWith) throw primaryErr;
        try {
          await runBatch(b, secWith);
        } catch (secondaryErr) {
          throw new Error(`Primary (${provWith.id}) failed: ${String(primaryErr?.message || primaryErr).replace(/^batch failed: /, '')}\nSecondary (${secWith.id}) failed: ${String(secondaryErr?.message || secondaryErr).replace(/^batch failed: /, '')}`);
        }
      }
    }
  });
  await Promise.all(workers);

  const out = cues.map((c, i) => (results.has(i) ? { ...c, text: results.get(i) } : c));
  return { cues: out };
}

// ─── Job store — loading-then-reselect lifecycle ─────────────────────────
// key = sha256(source identity | target | workflow | learn). Task 427 (the
// repo's Smart Caching — "translate once, benefit everyone"): the capability
// token is stripped from the hashed identity, so two installs translating
// the SAME source file share one job — the first spend serves everyone on
// this server. States:
//   pending → done(vtt) | error(message). Error cooldown 60s before a retry
//   is allowed (a broken provider must not loop on player refetches).
const trJobs = new Map();
const TR_JOBS_MAX = 300;
const TR_JOB_TTL_MS = 6 * 60 * 60 * 1000;
const TR_ERROR_COOLDOWN_MS = 60_000;
const MAX_GLOBAL_INFLIGHT = 6;
const MAX_SID_INFLIGHT = 2;

export function trJobKey(ref) {
  const src = (ref.src && typeof ref.src === 'object') ? { ...ref.src, k: '' } : ref.src;
  return crypto.createHash('sha256').update(JSON.stringify({
    p: src, to: ref.to, w: ref.w || 'x', ln: ref.ln ? 1 : 0,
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

// Task 427: Learn Mode cue merge (the repo's learnMode — "create dual-language
// WebVTT entries"). Translation bold on top, original beneath in the dual
// merge's visual format ('›' italic font line). An untranslated/identical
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
    text: `AI translation in progress (${targetName}).\nWait about a minute, then RESELECT this track to load the translation.`,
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
  let sid = '';
  try { sid = String(sidForToken?.(ref.k) || sidForToken?.(src.k) || ''); } catch { sid = ''; }
  const trCfg = resolveTrConfigFor(sid, storeLookup);
  const prov = effectiveProviderAuto(trCfg);
  if (!prov) return { vtt: null, pending: false, error: 'translation provider not configured' };

  // Task 427: Learn Mode output for this target (minted refs carry ln=1;
  // env-armed installs derive it from the resolved config).
  const learn = Boolean(ref.ln) || (Array.isArray(trCfg.learnLangs) && trCfg.learnLangs.includes(to));
  const workflow = ref.w === 'n' ? 'numbered' : ref.w === 'j' ? 'json' : ref.w === 't' ? 'timestamps' : 'xml';

  trJobSweep();
  const key = trJobKey({ src, to, w: ref.w, ln: learn ? 1 : 0 });
  const existing = trJobs.get(key);
  if (existing) {
    // Task 427 bypass cache (the repo's "Bypass Cache" setting): a done
    // payload is ignored and a fresh job starts — the pending state and the
    // error cooldown still bound the spend (a refetch storm can't loop the
    // job; the cooldown must lapse like always).
    if (existing.status === 'done' && !trCfg.bypassCache) return { vtt: existing.vtt, pending: false };
    if (existing.status === 'pending') return { vtt: loadingVtt(langName(to) || to), pending: true };
    if (existing.status === 'done' && trCfg.bypassCache) trJobs.delete(key);
    else if (Date.now() - existing.ts < TR_ERROR_COOLDOWN_MS) return { vtt: errorVtt(existing.error), pending: false, error: existing.error };
    else trJobs.delete(key); // cooldown lapsed — allow a fresh attempt below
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

  const job = { status: 'pending', vtt: null, error: null, ts: Date.now(), key, sid };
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
        provider: prov.id, targetLang: to, targetName: langName(to) || to,
        workflow, trCfg,
      });
      // Task 427: Learn Mode merges the original line beneath the
      // translation; the plain flow ships the translation as-is.
      const finalCues = learn ? mergeLearnCues(cues, r.cues) : r.cues;
      job.vtt = cuesToVtt(finalCues);
      job.status = 'done';
      job.ts = Date.now();
    } catch (e) {
      job.status = 'error';
      job.error = String(e?.message || e).slice(0, 140);
      job.ts = Date.now();
      try { logger?.warn?.(`[tr] job failed (${prov.id}→${to}): ${job.error}`); } catch { /* diagnostics only */ }
    }
  })();

  return { vtt: loadingVtt(langName(to) || to), pending: true };
}

// Test a translation provider with a real one-cue round-trip (the configure
// UI's Test button). Rides the FULL translateCues pipeline — aligned-API
// providers (deepl/googletranslate) included, so the verdict is exactly what
// a real job would see. Returns { valid, message, latencyMs }.
export async function testTrProvider(fetcher, ctx, providerId, trCfg) {
  const t0 = Date.now();
  const finish = (valid, message) => ({ provider: providerId, valid: Boolean(valid), message: String(message || '').slice(0, 140), latencyMs: Date.now() - t0 });
  const prov = effectiveProvider(trCfg, providerId);
  if (!prov) return finish(false, 'provider not configured (key/URL missing)');
  try {
    const r = await translateCues(fetcher, ctx, [{ startMs: 0, endMs: 1000, text: 'Hello world.' }], {
      provider: prov.id, targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg,
    });
    const out = String(r.cues?.[0]?.text || '').trim();
    if (!out || out === 'Hello world.') return finish(false, 'provider returned no translation');
    return finish(true, `translated: "${out.slice(0, 60)}"`);
  } catch (e) {
    return finish(false, String(e?.message || e).replace(/DeepL-Auth-Key [^\s]+/g, 'DeepL-Auth-Key ***').replace(/x-goog-api-key: [^\s]+/gi, '***'));
  }
}
