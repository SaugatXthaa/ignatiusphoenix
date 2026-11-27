// src/utils/subtitleProviders.js — Task 266: official subtitle provider engine.
//
// Replaces the retired scraper layers (siteSubtitles.cjs: granite/natsuki/
// subtitlecat — 3rd-party subtitle websites; SubtitleFetcher.js: anonymous
// OpenSubtitles XML-RPC) with DIRECT integrations against FOUR OFFICIAL
// provider APIs, each with its own user-pasted API key (configure UI boxes).
// Task 270 (user): the OpenSubtitles REST integration was removed completely
// — engine, configure UI and manifest — leaving the four providers below:
//
//   subsource      — https://subsource.net                    (X-API-Key)
//   subdl          — https://subdl.com (api.subdl.com)        (?api_key=)
//   wyzie          — https://sub.wyzie.io                     (?key= free key)
//   jimaku         — https://jimaku.cc/api/docs               (Authorization)
//
// Architecture (mirrors the Task 49 universal-layer contract it replaces):
//   SEARCH (parallel with source resolves, bounded) → candidate lists per
//   language → track list (dual-paired when configured) → track URLs point
//   at THIS addon's /subtitle-file/<ref>.vtt → materialize-on-fetch (download,
//   unzip, decode, sanitize, fps/offset hygiene, merge) with a 6h cache.
//
// Keys NEVER appear in track URLs: refs carry the install's sync id and the
// endpoint resolves keys from the in-process vault (rememberKeys, seeded by
// every /stream + /subtitles request) with the durable sync-store as fallback.
//
// Sync doctrine (user requirement: subtitles must match the real speech, not
// just share a timeline): every track passes cue-level hygiene (monotonic
// timings, spam/empty drops — the measured Task 143/201b spam classes), and
// DUAL tracks get the strelingo auto-alignment (secondary warped onto the
// primary's timeline — constant offsets, fps drift, step offsets — gated by a
// before/after score). Single tracks additionally rank release-matched /
// fps-matched candidates first so the best-synced variant leads, and every
// language keeps 2 variants so a bad-sync track has an alternate one tap away.

import { gunzipSync } from 'node:zlib';
// r22 security-audit run-1: isPublicHttpUrl guards the lang-verify probe sink
// (refs are server-minted but the probe must never become an SSRF primitive
// even if a searcher upstream lies about file URLs).
import { isPublicHttpUrl } from './egress-guard.cjs';
import { TooManyRequestsError } from '../error/index.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  parseCues, sanitizeCues, cuesToVtt, normalizeToVtt, decodeSubtitleText,
  extractSubtitleFromZip, looksLikeSami,
} from './subtitleText.js';
// Task 285 (user): dual-subtitle engine swapped to the stremio-dual-subtitles
// repo's engine, vendored VERBATIM under src/vendor/dualsub/ — syncEngine
// (cross-correlation offset + affine drift + bipartite assignment), the
// repo's mergeSubtitles (primary <b> line, '› <i><font>' secondary line) and
// its pair policy (QUALITY_GATE_THRESHOLD 0.85, MAX_PAIR_ATTEMPTS 3).
import dualMerge from '../vendor/dualsub/dualMerge.cjs';
const { mergePhoenixCues, QUALITY_GATE_THRESHOLD, MAX_PAIR_ATTEMPTS } = dualMerge;
// Task 426: AI translation engine (StremioSubMaker feature port) — the
// xlat materialization arm + the install translation-config vault.
// Task 466: classifyTrVerdict rides the sub-key tests too (the configure
// UI's verdict chips get the same honest classes the AI tests carry).
import { materializeTranslatedTrack, rememberTrConfig, getTrConfigFor, classifyTrVerdict } from './subtitleTranslation.js';
// Task 427: the reference repo's extended language table merges into the
// known-language set below (owner order verbatim in the SUB_LANGUAGES note).
import { TR_EXT_LANGUAGES } from './trLanguages.js';
// Task 285 r18 (user): the FULL keyless layer — granite (r17) + natsuki +
// subtitlecat + anonymous OpenSubtitles ride EVERY install with zero keys.
// The OS quarter lives in its own module (the retired SubtitleFetcher.js
// XML-RPC client, revived + live-verified 2026-10-17).
const require_ = createRequire(import.meta.url);
const osub = require_('./opensubtitlesXmlRpc.cjs');

// ─── Provider metadata (drives the configure UI + manifest config) ───────

// Task 270 (user): Get key links target exactly these URLs.
export const SUB_PROVIDERS = Object.freeze([
  { id: 'subsource', name: 'SubSource', site: 'https://subsource.net', keyUrl: 'https://subsource.net/', keyLabel: 'SubSource API key', configKey: 'subsource_api_key' },
  { id: 'subdl', name: 'SubDL', site: 'https://subdl.com', keyUrl: 'https://subdl.com/', keyLabel: 'SubDL API key', configKey: 'subdl_api_key' },
  { id: 'wyzie', name: 'Wyzie Subs', site: 'https://sub.wyzie.io', keyUrl: 'https://store.wyzie.io/redeem', keyLabel: 'Wyzie API key (free — claim at store.wyzie.io/redeem; the API rejects keyless searches with HTTP 401 since 2026-11)', configKey: 'wyzie_api_key' },
  { id: 'jimaku', name: 'Jimaku', site: 'https://jimaku.cc', keyUrl: 'https://jimaku.cc/', keyLabel: 'Jimaku API key', configKey: 'jimaku_api_key' },
  // Task 426 (StremioSubMaker port): the fifth keyed provider — Subs.ro,
  // Romanian-focused inventory (ro/en/ita/fra/ger/ung/gre/por/spa).
  { id: 'subsro', name: 'Subs.ro', site: 'https://subs.ro', keyUrl: 'https://subs.ro/api', keyLabel: 'Subs.ro API key', configKey: 'subsro_api_key' },
]);

export const SUB_CONFIG_KEYS = Object.freeze(SUB_PROVIDERS.map((p) => p.configKey));

// ─── Subtitle preferences (Task 267 — subsource-reference control set) ───
// Same semantics as the reference addon (subsource.strem.top):
//   Subtitle Type       — Translated / Retail / Machine AI / Forced
//   Hearing Impairment  — INCLUDE / EXCLUDE / ONLY
//   Platform            — APP / WEBAPP (drives install links in the UI)
// Wiring: the two fetch-affecting groups filter candidates where a provider
// exposes the flag (SubDL rows, SubSource rows, wyzie rows). Retail/Translated stay RANKING preferences — no provider but
// SubSource labels "retail", and dropping every result lacking metadata
// would empty honest providers; machine/forced/HI are hard filters on known
// flags only (unknown flag → keep, so providers without metadata never lie).
export const SUB_TYPES = Object.freeze([
  { id: 'translated', label: 'Translated' },
  { id: 'retail', label: 'Retail' },
  { id: 'machine', label: 'Machine/AI' },
  { id: 'forced', label: 'Forced' },
]);
export const SUB_TYPE_IDS = Object.freeze(SUB_TYPES.map((t) => t.id));
export const SUB_HI_MODES = Object.freeze(['include', 'exclude', 'only']);
export const SUB_PLATFORMS = Object.freeze(['app', 'webapp']);

export function sanitizeSubTypes(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  const out = [...new Set(arr.map((s) => String(s).trim().toLowerCase()).filter((s) => SUB_TYPE_IDS.includes(s)))];
  return out.length ? out : [...SUB_TYPE_IDS]; // empty/invalid → all (subsource type:0 semantics)
}
export function sanitizeSubHi(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return SUB_HI_MODES.includes(s) ? s : 'include';
}
export function sanitizeSubPlatform(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return SUB_PLATFORMS.includes(s) ? s : 'app';
}

// Track URL base path (served in src/index.js).
export const SUBTITLE_FILE_PATH = '/subtitle-file';

// ─── Languages (configure UI multi-selects + provider formats) ───────────
// code = ISO 639-1 (the addon's canonical form), name = English display,
// native = endonym. Provider-specific request formats derive from these.

// Task 427: the literal below is OUR base table; the exported SUB_LANGUAGES
// is base + the reference repo's extended language list (src/utils/trLanguages.js,
// owner order: "use extended languages list from the repo … for the subtitles
// provider") — our entries keep their native names, the repo's extras ride as
// {code, name, native: ''}. SUB_LANG_BY_CODE therefore knows every extended
// code too, so AI targets AND primary/secondary subtitle selections accept them.
const SUB_LANGUAGES_BASE = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  // Task 285 bug-hunt: the repo's languageMap carries 'spl' = Spanish (Latin
  // America) — the one repo language this table lacked (user contract: every
  // language the stremio-dual-subtitles repo supports must be selectable).
  { code: 'es-419', name: 'Spanish (Latin America)', native: 'Español latino' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'it', name: 'Italian', native: 'Italiano' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
  { code: 'pt-br', name: 'Portuguese (Brazil)', native: 'Português (Brasil)' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'ja', name: 'Japanese', native: '日本語' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'zh', name: 'Chinese', native: '中文' },
  { code: 'ar', name: 'Arabic', native: 'العربية' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'sv', name: 'Swedish', native: 'Svenska' },
  { code: 'no', name: 'Norwegian', native: 'Norsk' },
  { code: 'da', name: 'Danish', native: 'Dansk' },
  { code: 'fi', name: 'Finnish', native: 'Suomi' },
  { code: 'cs', name: 'Czech', native: 'Čeština' },
  { code: 'el', name: 'Greek', native: 'Ελληνικά' },
  { code: 'he', name: 'Hebrew', native: 'עברית' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'sr', name: 'Serbian', native: 'Српски' },
  { code: 'sk', name: 'Slovak', native: 'Slovenčina' },
  { code: 'sl', name: 'Slovenian', native: 'Slovenščina' },
  { code: 'th', name: 'Thai', native: 'ไทย' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt' },
  { code: 'ro', name: 'Romanian', native: 'Română' },
  { code: 'bg', name: 'Bulgarian', native: 'Български' },
  { code: 'hr', name: 'Croatian', native: 'Hrvatski' },
  { code: 'fa', name: 'Persian', native: 'فارسی' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'mr', name: 'Marathi', native: 'मराठी' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { code: 'ur', name: 'Urdu', native: 'اردو' },
  { code: 'ne', name: 'Nepali', native: 'नेपाली' },
  { code: 'si', name: 'Sinhala', native: 'සිංහල' },
  { code: 'ms', name: 'Malay', native: 'Bahasa Melayu' },
  { code: 'tl', name: 'Filipino', native: 'Tagalog' },
  { code: 'km', name: 'Khmer', native: 'ភាសាខ្មែរ' },
  { code: 'my', name: 'Burmese', native: 'မြန်မာ' },
  { code: 'ka', name: 'Georgian', native: 'ქართული' },
  { code: 'hy', name: 'Armenian', native: 'Հայերեն' },
  { code: 'az', name: 'Azerbaijani', native: 'Azərbaycan' },
  { code: 'kk', name: 'Kazakh', native: 'Қазақша' },
  { code: 'uz', name: 'Uzbek', native: 'Oʻzbekcha' },
  { code: 'et', name: 'Estonian', native: 'Eesti' },
  { code: 'lv', name: 'Latvian', native: 'Latviešu' },
  { code: 'lt', name: 'Lithuanian', native: 'Lietuvių' },
  { code: 'is', name: 'Icelandic', native: 'Íslenska' },
  { code: 'mk', name: 'Macedonian', native: 'Македонски' },
  { code: 'sq', name: 'Albanian', native: 'Shqip' },
  { code: 'bs', name: 'Bosnian', native: 'Bosanski' },
  { code: 'ca', name: 'Catalan', native: 'Català' },
  { code: 'eu', name: 'Basque', native: 'Euskara' },
  { code: 'gl', name: 'Galician', native: 'Galego' },
  { code: 'af', name: 'Afrikaans', native: 'Afrikaans' },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ' },
  // Task 285: the 12 repo languages this table lacked (same-to-same with
  // stremio-dual-subtitles languages.js — full country list parity).
  { code: 'be', name: 'Belarusian', native: 'Беларуская' },
  { code: 'br', name: 'Breton', native: 'Brezhoneg' },
  { code: 'eo', name: 'Esperanto', native: 'Esperanto' },
  { code: 'ht', name: 'Haitian Creole', native: 'Kreyòl Ayisyen' },
  { code: 'ga', name: 'Irish', native: 'Gaeilge' },
  { code: 'ku', name: 'Kurdish', native: 'Kurdî' },
  { code: 'lb', name: 'Luxembourgish', native: 'Lëtzebuergesch' },
  { code: 'mt', name: 'Maltese', native: 'Malti' },
  { code: 'mn', name: 'Mongolian', native: 'Монгол' },
  { code: 'so', name: 'Somali', native: 'Soomaali' },
  { code: 'cy', name: 'Welsh', native: 'Cymraeg' },
  { code: 'zt', name: 'Chinese (Traditional)', native: '繁體中文' },
];

const SUB_LANG_BASE_BY_CODE = Object.fromEntries(SUB_LANGUAGES_BASE.map((l) => [l.code, l]));

// Task 599 (owner: "if not set or configured for subtitles languages, then
// return all the available subtitles languages it has"): an install that
// carries NO subtitle-language selection anywhere searches the WHOLE stocked
// table (the 81 base languages every provider answers in) instead of the
// old en-only default. The per-language best-picking + variant ceilings
// already bound the result, so the response shape stays safe.
const ALL_LANG_CODES = Object.freeze(SUB_LANGUAGES_BASE.map((l) => l.code));
export const SUB_LANGUAGES = Object.freeze([
  ...SUB_LANGUAGES_BASE,
  ...TR_EXT_LANGUAGES
    .filter((e) => !SUB_LANG_BASE_BY_CODE[e.code])
    .map((e) => ({ code: e.code, name: e.name, native: '' })),
]);

export const SUB_LANG_BY_CODE = Object.freeze(
  Object.fromEntries(SUB_LANGUAGES.map((l) => [l.code, l])),
);

// Task 285: the repo's language surface is ISO 639-3 (OpenSubtitles codes) —
// map this addon's 2-letter codes to the repo's 3-letter codes for the dual
// track title format ("Dual (ENG+TUR) - English + Turkish") and the repo
// engine's CJK-aware line joining (zh/ja/ko/zt join without spaces).
export const PHOENIX_LANG_TO_OSUB3 = Object.freeze({
  en: 'eng', es: 'spa', 'es-419': 'spl', fr: 'fre', de: 'ger', it: 'ita', pt: 'por', 'pt-br': 'pob',
  ru: 'rus', ja: 'jpn', ko: 'kor', zh: 'chi', zt: 'zht', ar: 'ara', hi: 'hin',
  tr: 'tur', nl: 'dut', pl: 'pol', sv: 'swe', no: 'nor', da: 'dan', fi: 'fin',
  cs: 'cze', el: 'ell', he: 'heb', hu: 'hun', id: 'ind', sr: 'scc', sk: 'slo',
  sl: 'slv', th: 'tha', uk: 'ukr', vi: 'vie', ro: 'rum', bg: 'bul', hr: 'hrv',
  fa: 'per', bn: 'ben', ta: 'tam', te: 'tel', ml: 'mal', kn: 'kan', mr: 'mar',
  gu: 'guj', pa: 'pan', ur: 'urd', ne: 'nep', si: 'sin', ms: 'may', tl: 'tgl',
  km: 'khm', my: 'bur', ka: 'geo', hy: 'arm', az: 'aze', kk: 'kaz', uz: 'uzb',
  et: 'est', lv: 'lav', lt: 'lit', is: 'ice', mk: 'mac', sq: 'alb', bs: 'bos',
  ca: 'cat', eu: 'baq', gl: 'glg', af: 'afr', sw: 'swa', am: 'amh',
  be: 'bel', br: 'bre', eo: 'epo', ht: 'hat', ga: 'gle', ku: 'kur', lb: 'ltz',
  mt: 'mlt', mn: 'mon', so: 'som', cy: 'wel',
});
const osub3 = (code) => PHOENIX_LANG_TO_OSUB3[code] || code;
// Task 285 r18: reverse map for the anonymous OpenSubtitles layer — the
// XML-RPC rows carry SubLanguageID (ISO 639-2/B); this restores the addon's
// 2-letter code without a second table to maintain.
const OSUB3_REVERSE = Object.freeze(
  Object.fromEntries(Object.entries(PHOENIX_LANG_TO_OSUB3).map(([k2, v3]) => [v3, k2])),
);

// Provider language request formats.
function subsourceLangName(code) {
  const l = SUB_LANG_BY_CODE[code];
  return l ? l.name.toLowerCase() : null;
}
function subsourceNameToCode(name) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return null;
  const direct = SUB_LANGUAGES.find((l) => l.name.toLowerCase() === s);
  if (direct) return direct.code;
  // Measured provider aliases (site conventions + Task 49 LANG_MAP heritage).
  const aliases = {
    'portuguese (brazil)': 'pt-br', brazilian: 'pt-br', 'brazilian portuguese': 'pt-br',
    // Task 277 — measured provider spellings that were silently DROPPED:
    // subdl rows carry "farsi_persian" (underscored) and "Brazillian
    // Portuguese" (their own double-L spelling); subsource rows carry
    // "chinese_bg_code" (OpenSubtitles-heritage name). All three appeared in
    // live censuses (RRR farsi×3, Inception farsi×3 + chinese_bg_code×5) and
    // returned code null → candidates discarded before the cap ever saw them.
    'farsi_persian': 'fa', 'chinese_bg_code': 'zh', 'brazillian portuguese': 'pt-br',
    'chinese (simplified)': 'zh', 'chinese (traditional)': 'zt',
    'chinese simplified': 'zh', 'chinese traditional': 'zt',
    // Task 285 bug-hunt: both spellings above previously mapped to 'zh-tw',
    // a code that exists NOWHERE in SUB_LANGUAGES (the table's Traditional
    // Chinese code is 'zt') — so every provider row named "Chinese
    // (Traditional)" was silently dropped for Traditional-Chinese users.
    // Also the repo's 'spl' language (Spanish Latin America):
    'spanish (latin america)': 'es-419', 'latin american spanish': 'es-419', 'latin spanish': 'es-419',
    farsi: 'fa', persian: 'fa', tagalog: 'tl', filipino: 'tl',
    'norwegian bokmål': 'no', bokmål: 'no', 'bokmal': 'no',
    'greek (modern)': 'el', ukrainian: 'uk',
  };
  return aliases[s] || (/^([a-z]{2})(-[a-z]{2})?$/.exec(s) ? s : null);
}
function subdlLangCode(code) {
  // Request format: uppercase 2-letter, region style PT-BR (community-verified).
  const c = String(code || '').toLowerCase();
  if (c === 'pt-br') return 'PT-BR';
  return c.toUpperCase();
}


// ─── Key vault (in-process; store fallback in the route) ─────────────────

const KEY_VAULT_MAX = 600;
const keyVault = new Map(); // syncId → {subsource_api_key, ...}

export function rememberSubKeys(syncId, rawConfig) {
  const sid = String(syncId || '').slice(0, 80);
  if (!sid || !rawConfig || typeof rawConfig !== 'object') return;
  const keys = {};
  for (const k of SUB_CONFIG_KEYS) {
    const v = rawConfig[k];
    if (typeof v === 'string' && v.trim()) keys[k] = v.trim().slice(0, 300);
  }
  // Task 426: the translation config rides the SAME cadence into its own
  // vault (provider/targets/keys) — materialization resolves it by sid
  // exactly like the sub keys, env rung last. An install whose substance is
  // TRANSLATION-ONLY (no sub keys — e.g. keyless googletranslate targets)
  // still mints a capability token here: its Make-entry refs resolve the tr
  // config through the same token→sid map, instead of falling into the anon
  // namespace where k='' can never name the install (measured live: the
  // first probe round answered "translation provider not configured" for
  // exactly that class).
  try {
    rememberTrConfig(sid, rawConfig);
    const tk = getTrConfigFor(sid);
    if (tk && (tk.provider || Object.keys(tk.keys || {}).length || tk.customUrl)) rememberInstallToken(sid);
  } catch { /* tr vault is best-effort */ }
  if (!Object.keys(keys).length) return;
  if (keyVault.size >= KEY_VAULT_MAX) {
    const oldest = keyVault.keys().next().value;
    keyVault.delete(oldest);
  }
  keyVault.set(sid, keys);
  rememberInstallToken(sid);
}

export function getSubKeysFor(syncId) {
  const sid = String(syncId || '').slice(0, 80);
  return sid ? (keyVault.get(sid) || null) : null;
}

// ─── Task 335 (run-8 owner decision ②): rotatable-sync_id cache partition ────
// The search-cache fingerprint's tail used to be the RAW syncId — a client
// can rotate ?sync_id per request, and every rotation minted a NEW cache
// partition, replaying the full upstream fan-out under the operator's
// inherited (env) keys. Normalization (the run-8 "anonymous fp namespace
// for search" option): an install whose materialization resolves NO keys
// from the vault OR the store — i.e. every ref resolves envProviderKeys()
// through exactly resolveKeysForRef's first two rungs — shares ONE 'anon'
// namespace, so rotations hit the existing cached row instead of replaying.
// Keyed installs keep the per-sid namespace: Task 275's measured cross-
// install key-resolution 404 class stays closed (a keyed install never
// shares a row with a keyless one), and the key-material component higher
// in the fp still separates distinct key sets. Callers also mint k='' refs
// for anon-namespace rows so materialization deterministically resolves the
// env keys — a first-search sid gaining keys mid-TTL can never leak into
// another install's materialization.
export function subtitleRefNamespace(syncId, storeLookup) {
  const sid = String(syncId || '');
  if (!sid) return '';
  try {
    const vk = getSubKeysFor(sid);
    if (vk && Object.keys(vk).length) return sid;
  } catch { /* fall through to the store rung */ }
  // Task 426: a translation-carrying install is NOT anon — its Make refs
  // need the capability token to reach the tr vault (see rememberSubKeys).
  try {
    const tk = getTrConfigFor(sid);
    if (tk && (tk.provider || Object.keys(tk.keys || {}).length || tk.customUrl)) return sid;
  } catch { /* fall through */ }
  if (typeof storeLookup === 'function') {
    try {
      const raw = storeLookup(sid);
      if (raw && typeof raw === 'object') {
        for (const k of SUB_CONFIG_KEYS) {
          const v = raw[k];
          if (typeof v === 'string' && v.trim()) return sid;
        }
      }
    } catch { /* store-less installs rely on the vault */ }
  }
  return 'anon';
}

// ─── Install capability tokens (user: "is there leakage then fix it") ────
// BEFORE: subtitle track refs embedded k=<sync id> in the /subtitle-file URL.
// The picker showed those URLs (entries carried no label → the client falls
// back to the URL), and a sync id is a LIVE capability: /api/config/:sid
// returns the whole stored config for raw segment sids and the config-
// segment middleware serves the account's config through /<sid>/stream
// with zero auth. Anyone who glanced at the subtitle picker (or a screen
// share) harvested the install's identity; raw segment sids also unlocked
// GET/POST /api/config/:sid (provider API keys + config overwrite).
// NOW: refs carry k = HMAC-SHA256(persisted secret, sid) — an install-scoped
// capability token that (a) cannot be reversed to the sid, (b) is useless
// against /api/config/:sid and the config-segment middleware, and (c) still
// resolves the vault/store keys server-side via the tok→sid map seeded by
// every /stream + /subtitles request. Legacy refs that still embed the raw
// sid keep materializing (resolveKeysForRef accepts both) so cards already
// cached in players survive the upgrade.

const TOK_SECRET_PATH = path.join(os.tmpdir(), 'phoenix-subtok-secret');
let tokSecret = null;
function getTokSecret() {
  if (tokSecret) return tokSecret;
  try { tokSecret = fs.readFileSync(TOK_SECRET_PATH, 'utf8').trim(); } catch { /* first boot */ }
  if (!tokSecret || tokSecret.length < 32) {
    tokSecret = crypto.randomBytes(32).toString('hex');
    try { fs.writeFileSync(TOK_SECRET_PATH, tokSecret, { mode: 0o600 }); } catch { /* read-only fs → process-lifetime secret */ }
  }
  return tokSecret;
}

// ─── Task 636: RESTART-PROOF capability tokens (prod-measured defect) ────
// Task 321's HMAC design kept the token→sid map IN-PROCESS ONLY and the
// secret in os.tmpdir(). Measured on production 2026-11-28 (this task): the
// process RESTARTED between a picker mint and the player's track fetch
// (/health uptime 545s mid-investigation) — the empty map made sidForToken
// null, resolveKeysForRef SKIPPED the store rung (gated on `sid`), and every
// key-gated track 404'd ("vault empty + store miss", X-Subtitle-Error).
// Multi-instance Render widens the class (per-instance tmpdir secret +
// per-instance map). Every restart/redeploy/deploy stranded every minted
// ref the player still held: rows rendered, clicks dead — the owner's "no
// subtitles work" report.
// NOW: the token IS the sid encrypted — AES-256-GCM under a key derived
// with HKDF from the deployment secret (ADDON_PASSWORD), identical across
// instances/restarts BY CONSTRUCTION. The ciphertext is opaque (no raw sid
// in any URL — the Task-321 law intact), the GCM tag rejects forged tokens
// (same integrity guarantee as the old HMAC recompute), and sidForToken
// needs NO process state: it decrypts. The vault (seeded per instance by
// every /stream + /subtitles request) and the shared Turso store rung now
// always get a real sid. Legacy 32-char HMAC tokens keep materializing
// through the retained in-process map (players re-mint on the next picker
// open — the standing deferred-truth doctrine). ADDON_PASSWORD unset (dev)
// → the key derives from the existing tmpdir random file (same shape as
// before, single-process).
const TOK_KDF_SALT = 'phoenix-subtok-v2-salt';
const TOK_KDF_INFO = 'phoenix-subtok-v2-capability';
let tokKeyCache = null;
function getTokKey() {
  if (tokKeyCache) return tokKeyCache;
  const pw = String(process.env.ADDON_PASSWORD || '').trim();
  if (pw.length >= 8) {
    try {
      tokKeyCache = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(pw, 'utf8'),
        Buffer.from(TOK_KDF_SALT, 'utf8'), Buffer.from(TOK_KDF_INFO, 'utf8'), 32));
      return tokKeyCache;
    } catch { /* hkdfSync unavailable → tmpdir fallback */ }
  }
  // Dev / no-password fallback: hash the legacy tmpdir secret to the key size.
  tokKeyCache = crypto.createHash('sha256').update(getTokSecret(), 'utf8').digest();
  return tokKeyCache;
}

export function installTokenForSid(sid) {
  const s = String(sid || '').trim();
  if (!s) return '';
  try {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', getTokKey(), iv);
    const enc = Buffer.concat([c.update(s, 'utf8'), c.final()]);
    const tag = c.getAuthTag();
    return Buffer.concat([iv, tag, enc]).toString('base64url');
  } catch { return legacyInstallTokenForSid(s); }
}
// The Task-321 HMAC mint, retained verbatim for the legacy-token map path.
function legacyInstallTokenForSid(sid) {
  return crypto.createHmac('sha256', getTokSecret()).update(sid).digest('base64url').replace(/[-_]/g, '').slice(0, 32);
}

const tokToSid = new Map();   // legacy capability token → sync id (in-process)
const TOK_MAP_MAX = 600;
function rememberInstallToken(sid) {
  const tok = legacyInstallTokenForSid(sid);
  if (!tok) return;
  if (tokToSid.size >= TOK_MAP_MAX) {
    const oldest = tokToSid.keys().next().value;
    tokToSid.delete(oldest);
  }
  tokToSid.set(tok, String(sid).slice(0, 80));
}

function sidForToken(tok) {
  const t = String(tok || '');
  // v2 token: AES-256-GCM(sid) — stateless, restart/instance-proof. The GCM
  // auth tag makes a forged or corrupted token fail closed (decrypt throws).
  if (t.length > 32 && /^[A-Za-z0-9_-]+$/.test(t)) {
    try {
      const raw = Buffer.from(t, 'base64url');
      if (raw.length < 12 + 16 + 1) return null;
      const d = crypto.createDecipheriv('aes-256-gcm', getTokKey(), raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      const sid = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
      // Shape guard: a sid is a short printable id (uuid / segment string).
      // The decrypt itself already proves authenticity — this only rejects
      // absurd payloads before they reach the store rung.
      return (sid && sid.length <= 80 && /^[A-Za-z0-9._:\-\/+=@ ]+$/.test(sid)) ? sid : null;
    } catch { return null; }
  }
  // Legacy Task-321 token (exactly 32 alnum chars): in-process map only.
  if (!/^[A-Za-z0-9]{32}$/.test(t)) return null;
  const sid = tokToSid.get(t);
  if (!sid) return null;
  // run-5 hardening (residual "tokToSid HMAC-recompute"): a map entry is only
  // trusted when the token is EXACTLY what the legacy mint derives —
  // recomputed and compared constant-time. A stale, evicted-and-reused, or
  // otherwise poisoned map row can never mint a capability sid.
  try {
    const expect = Buffer.from(legacyInstallTokenForSid(sid));
    const got = Buffer.from(t.slice(0, 32));
    if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) return null;
  } catch { return null; }
  return sid;
}

// ─── Caches (search + in-flight dedupe; same tiering as the old layer) ───

const SEARCH_TTL_RICH = 6 * 60 * 60 * 1000;   // 6h — subtitle sets are stable
const SEARCH_TTL_POOR = 10 * 60 * 1000;       // 10min — poverty sets re-fetch
const SEARCH_TTL_NEG = 5 * 60 * 1000;         // 5min — don't hammer flaky upstreams
const SEARCH_CACHE_MAX = 300;
const searchCache = new Map();   // fp → { ts, tracks, rich }
const searchInflight = new Map();

function cacheSweep() {
  const now = Date.now();
  for (const [k, v] of searchCache) {
    if (now - v.ts > (v.rich ? SEARCH_TTL_RICH : v.tracks.length ? SEARCH_TTL_POOR : SEARCH_TTL_NEG)) searchCache.delete(k);
  }
  if (searchCache.size > SEARCH_CACHE_MAX) {
    const entries = [...searchCache.entries()].sort((a, b) => a[1].ts - b[1].ts);
    for (let i = 0; i < 50; i++) searchCache.delete(entries[i][0]);
  }
}

// ─── Track refs (URL-safe JSON, keys never embedded) ─────────────────────

export function encodeTrackRef(ref) {
  return Buffer.from(JSON.stringify(ref), 'utf8').toString('base64url');
}
export function decodeTrackRef(b64) {
  try {
    const parsed = JSON.parse(Buffer.from(String(b64), 'base64url').toString('utf8'));
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch { return null; }
}

export function trackUrlFor(hostUrl, ref) {
  if (!hostUrl) return null;
  const base = String(hostUrl).replace(/\/+$/, '');
  return `${base}${SUBTITLE_FILE_PATH}/${encodeTrackRef(ref)}.vtt`;
}
// Task 426: exported for the /subtitles route's "Make {Language} (AI)" entry
// builder — the xlat refs ride the exact same URL shape as every track.

// ─── Candidate scoring (sync-first) ──────────────────────────────────────
// Higher = better expected sync. Release matches lead; NTSC-film fps rates
// lead; reported fps 25/29.97 drifts on modern video; machine-translated and
// hearing-impaired tracks rank lower. Provider download popularity tiebreaks.

function scoreCandidate(c) {
  let s = 0;
  const rel = String(c.release || '').toLowerCase();
  if (c.releaseMatch) s += 100;
  else if (rel && /\b(bluray|web[- ]?dl|webrip|hdrip|bdrip|remux)\b/.test(rel)) s += 20;
  const fps = Number(c.fps);
  if (Number.isFinite(fps) && fps > 0) {
    if (Math.abs(fps - 23.976) < 0.01 || Math.abs(fps - 24) < 0.01) s += 40;
    else if (Math.abs(fps - 25) < 0.01 || Math.abs(fps - 29.97) < 0.01) s -= 40;
  }
  if (c.trusted) s += 15;
  if (Number.isFinite(c.rating) && c.rating >= 7) s += 12;
  else if (Number.isFinite(c.rating) && c.rating > 0 && c.rating < 3) s -= 10;
  if (c.machineTranslated) s -= 30;
  if (c.hi) s -= 8;
  if (c.foreignOnly) s -= 20;
  // Task 267: user subtitle-type preferences ride the ranking (retail and
  // human-translated candidates lead when those types are picked).
  if (c.prefTranslated && !c.machineTranslated) s += 6;
  if (c.prefRetail && !c.machineTranslated && (c.trusted || Number.isFinite(c.rating) && c.rating >= 7)) s += 4;
  if (Number.isFinite(c.downloads)) s += Math.min(10, Math.log10(Math.max(1, c.downloads)) * 4);
  return s;
}

// Task 267: hard preference filter — HI mode + machine/forced type gates.
// Only KNOWN flags ever drop a candidate (metadata-absent results survive),
// so a provider that does not expose a flag can never be falsely emptied.
function filterBySubPrefs(cands, prefs) {
  if (!prefs) return cands;
  const { typeSet, hi } = prefs;
  return cands.filter((c) => {
    if (hi === 'exclude' && c.hi) return false;
    if (hi === 'only' && !c.hi) return false;
    if (!typeSet.has('machine') && c.machineTranslated) return false;
    if (!typeSet.has('forced') && (c.foreignOnly || c.forced)) return false;
    return true;
  });
}

function bestCandidatesPerLang(cands, { maxPerLang = MAX_PER_LANG } = {}) {
  const byLang = new Map();
  for (const c of cands) {
    if (!c.langCode) continue;
    const arr = byLang.get(c.langCode) || [];
    arr.push(c);
    byLang.set(c.langCode, arr);
  }
  const out = new Map();
  for (const [code, arr] of byLang) {
    arr.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
    // Task 278: maxPerLang defaults to Infinity (unlimited per user order);
    // a finite value still slices for callers that opt into a budget.
    out.set(code, Number.isFinite(maxPerLang) ? arr.slice(0, maxPerLang) : arr);
  }
  return out;
}

// ─── Transport (the addon's battle-tested Fetcher everywhere) ────────────

const SEARCH_TIMEOUT_MS = 4500;   // settle during the source resolves (Task 201 window)
// Task 631: 9000 -> 6000 — this timeout bounds the PLAYER-FACING cold
// /subtitle-file materialization (dual = max(side downloads) + parse + merge
// against the route's 12s serve race). Prod measured cold dual picks at
// 13-16s -> the honest race 404'd ("subtitle unavailable") — a file the
// player needs after ~10s anyway is never served by a 9s-per-side download
// window. 6s per side keeps the worst cold dual inside the race.
const DOWNLOAD_TIMEOUT_MS = 6000;

async function fget(fetcher, ctx, url, { headers = {}, timeoutMs = SEARCH_TIMEOUT_MS, rawBuffer = false } = {}) {
  const r = await fetcher.fetchWithTimeout(ctx, new URL(url), { timeout: timeoutMs, headers, rawBuffer });
  return { status: r.status, headers: r.headers, body: r.data };
}

async function fpost(fetcher, ctx, url, body, { headers = {}, timeoutMs = SEARCH_TIMEOUT_MS } = {}) {
  const r = await fetcher.fetchWithTimeout(ctx, new URL(url), {
    timeout: timeoutMs, headers, method: 'POST', data: body,
  });
  return { status: r.status, headers: r.headers, body: r.data };
}

// ─── Provider adapters — search: title → candidates[] ────────────────────
// Candidate shape: { provider, langCode, langName, release, fps, hi,
// machineTranslated, foreignOnly, trusted, rating, downloads, releaseMatch,
// ref: {…provider-specific download pointer…} } — refs contain NO keys.

const UA_PHOENIX = 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)';

// 1) SubSource — 2-step: /movies/search (imdb) → movieId → /subtitles list.
async function searchSubsource(fetcher, ctx, q, log) {
  const key = q.keys.subsource_api_key;
  if (!key || !q.imdbId) return [];
  // Task 286: skip while an auth-class failure (401/403) has this key cooled
  // down — the honest log replaces a guaranteed-401 upstream round.
  const cool = authBlocked('subsource', key);
  if (cool) { log(`subsource: auth-fail cooldown ${Math.ceil(cool / 60000)}m left (${authCooldown.get('subsource')?.reason || 'auth'})`); return []; }
  const headers = { 'X-API-Key': key, 'User-Agent': UA_PHOENIX, Accept: 'application/json' };
  const sUrl = `https://api.subsource.net/api/v1/movies/search?searchType=imdb&imdb=${encodeURIComponent(q.imdbId)}`;
  let movieId = null;
  try {
    const r = await fget(fetcher, ctx, sUrl, { headers });
    if (r.status !== 200) {
      if (r.status === 401 || r.status === 403) {
        authFail('subsource', key, `HTTP ${r.status}`);
        log(`subsource auth rejected (HTTP ${r.status}) — cooldown 20m`);
      } else log(`subsource search HTTP ${r.status}`);
      return [];
    }
    authClear('subsource');
    const j = JSON.parse(r.body);
    const rows = Array.isArray(j?.data) ? j.data : [];
    const exact = rows.find((m) => String(m?.imdbId || '').toLowerCase() === String(q.imdbId).toLowerCase());
    const chosen = exact || rows[0];
    if (!chosen?.movieId) { log('subsource: no movie match'); return []; }
    movieId = chosen.movieId;
  } catch (e) {
    // Task 286: the Fetcher REJECTS 4xx with HttpError (no message) — the
    // old catch printed a bare "Error" and the 401/403 never surfaced.
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) {
      authFail('subsource', key, `HTTP ${st}`);
      log(`subsource auth rejected (HTTP ${st}) — cooldown 20m`);
    } else log(`subsource search fail: ${st ? `HTTP ${st}` : e?.message || e?.code || e}`);
    return [];
  }

  const listUrl = `https://api.subsource.net/api/v1/subtitles?movieId=${encodeURIComponent(movieId)}&sort=rating&limit=100`;
  try {
    const r = await fget(fetcher, ctx, listUrl, { headers });
    if (r.status !== 200) {
      if (r.status === 401 || r.status === 403) { authFail('subsource', key, `HTTP ${r.status}`); log(`subsource auth rejected (HTTP ${r.status}) — cooldown 20m`); }
      else log(`subsource list HTTP ${r.status}`);
      return [];
    }
    const j = JSON.parse(r.body);
    const rows = Array.isArray(j?.data) ? j.data : [];
    const out = [];
    for (const row of rows) {
      if (!row?.subtitleId) continue;
      const code = subsourceNameToCode(row.language);
      if (!code || !q.langSet.has(code)) continue;
      out.push({
        provider: 'subsource',
        langCode: code,
        langName: row.language,
        release: Array.isArray(row.releaseInfo) ? row.releaseInfo.join('.') : '',
        fps: Number(row.framerate) || undefined,
        hi: Boolean(row.hearingImpaired),
        machineTranslated: Boolean(row.machineTranslated || row.aiTranslated || row.machine_translated || row.ai_translated),
        foreignOnly: Boolean(row.foreignParts || row.foreign_parts),
        rating: Number(row.rating?.total > 0 ? (row.rating.good || 0) / row.rating.total * 10 : NaN) || undefined,
        downloads: Number(row.downloads) || undefined,
        ref: { p: 'subsource', sid: String(row.subtitleId), l: code },
      });
    }
    return out;
  } catch (e) {
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) { authFail('subsource', key, `HTTP ${st}`); log(`subsource auth rejected (HTTP ${st}) — cooldown 20m`); }
    else log(`subsource list fail: ${st ? `HTTP ${st}` : e?.message || e?.code || e}`);
    return [];
  }
}

// 2) SubDL — 1-call: /subtitles?imdb_id=tt… (community-verified shape).
// Task 277: the default response is a 30-row slice that BURIES small
// languages for big titles (measured: Inception's default 30 rows carry ZERO
// Indian languages; languages=bengali pulls 4 rows from beyond that slice).
// The languages= filter takes comma-separated full names, case-insensitive
// (measured: indonesian/Indonesian identical, telugu/bengali proven). A
// zero-scoped answer falls back to the paramless default slice so a name
// subdl spells differently can never lose the old coverage.
const SUBDL_LANG_ALIASES = {
  // our table name (lowercased) → subdl's own measured spelling
  persian: 'farsi_persian',
  'portuguese (brazil)': 'brazillian portuguese',
};
function subdlWantedName(code) {
  const base = subsourceLangName(code);
  if (!base) return null;
  return SUBDL_LANG_ALIASES[base] || base;
}
async function searchSubdl(fetcher, ctx, q, log) {
  const key = q.keys.subdl_api_key;
  if (!key || !q.imdbId) return [];
  // Task 286: auth-fail cooldown — a 403 "not_authorized" (the measured
  // free-tier-quota-exhausted shape, identical to a revoked key) skips the
  // upstream round for 20m instead of burning a search per request.
  const cool = authBlocked('subdl', key);
  if (cool) { log(`subdl: auth-fail cooldown ${Math.ceil(cool / 60000)}m left (${authCooldown.get('subdl')?.reason || 'auth'})`); return []; }
  const params = new URLSearchParams({
    api_key: key,
    imdb_id: q.imdbId,
    type: q.type === 'tv' ? 'tv' : 'movie',
    subs_per_page: '30',
  });
  if (q.type === 'tv') {
    // Both parameter spellings exist in community clients; send the
    // documented-looking one first — the response rows carry season/episode
    // numbers we filter on locally anyway.
    params.set('season_number', String(q.season || 1));
    params.set('episode_number', String(q.episode || 1));
  }
  const wantedNames = [...(q.langSet || [])].map((c) => subdlWantedName(c)).filter(Boolean);
  if (wantedNames.length) params.set('languages', wantedNames.join(','));
  const url = `https://api.subdl.com/api/v1/subtitles?${params.toString()}`;
  try {
    let r = await fget(fetcher, ctx, url, { headers: { 'User-Agent': UA_PHOENIX, Accept: 'application/json' } });
    if (r.status !== 200) {
      if (r.status === 401 || r.status === 403) {
        authFail('subdl', key, `HTTP ${r.status} not_authorized`);
        log(`subdl auth rejected (HTTP ${r.status} — key rejected or free-tier quota: 2000 searches / 50 downloads per day) — cooldown 20m`);
      } else log(`subdl HTTP ${r.status}`);
      return [];
    }
    authClear('subdl');
    let j = JSON.parse(r.body);
    if (wantedNames.length && j?.status === true && Array.isArray(j?.subtitles) && !j.subtitles.length) {
      // Task 277 zero-fallback: the scoped filter matched nothing subdl
      // recognizes under our spellings — retry paramless so the default 30
      // slice (local-filtered as before) still applies.
      const plain = new URLSearchParams(params);
      plain.delete('languages');
      r = await fget(fetcher, ctx, `https://api.subdl.com/api/v1/subtitles?${plain.toString()}`, { headers: { 'User-Agent': UA_PHOENIX, Accept: 'application/json' } });
      if (r.status !== 200) {
        if (r.status === 401 || r.status === 403) { authFail('subdl', key, `HTTP ${r.status} not_authorized`); log(`subdl auth rejected (HTTP ${r.status}) — cooldown 20m`); }
        else log(`subdl fallback HTTP ${r.status}`);
        return [];
      }
      j = JSON.parse(r.body);
      log('subdl: languages-scoped empty → paramless fallback');
    }
    if (j?.status !== true || !Array.isArray(j?.subtitles)) {
      // Task 286: SubDL answers 200 + status:false for some rejections —
      // name the not_authorized class honestly instead of "not authorized or empty".
      if (String(j?.error || '') === 'not_authorized') {
        authFail('subdl', key, 'HTTP not_authorized');
        log(`subdl auth rejected (not_authorized — key rejected or free-tier quota: 2000 searches / 50 downloads per day) — cooldown 20m`);
      } else log(`subdl: empty/unauthorized (error=${String(j?.error || 'none').slice(0, 40)})`);
      return [];
    }
    const out = [];
    for (const row of j.subtitles) {
      const code = subsourceNameToCode(row.lang) || String(row.lang || '').toLowerCase();
      if (!code || !q.langSet.has(code)) continue;
      if (q.type === 'tv' && row.season != null && row.episode != null) {
        if (Number(row.season) !== Number(q.season) || Number(row.episode) !== Number(q.episode)) continue;
      }
      out.push({
        provider: 'subdl',
        langCode: code,
        langName: String(row.lang || code),
        release: String(row.release_name || ''),
        hi: Boolean(row.hearing_impaired),
        machineTranslated: Boolean(row.machine_translation || row.ai_translated || row.machine_translated),
        foreignOnly: Boolean(row.foreign_part || row.foreign_parts_only || row.forced),
        downloads: Number(row.sub_download_count) || undefined,
        rating: Number(row.sub_rating) > 0 ? Number(row.sub_rating) : undefined,
        // Task 270: measured live — dl.subdl.com serves the zip WITHOUT the
        // api_key query param (200 with and without). Strip it so the ref
        // (and therefore the track URL) never carries the user's key.
        ref: { p: 'subdl', u: String(row.url || row.full_url || '').split('?')[0], l: code },
      });
    }
    return out;
  } catch (e) {
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) {
      authFail('subdl', key, `HTTP ${st} not_authorized`);
      log(`subdl auth rejected (HTTP ${st} — key rejected or free-tier quota: 2000 searches / 50 downloads per day) — cooldown 20m`);
    } else log(`subdl fail: ${st ? `HTTP ${st}` : e?.message || e?.code || e}`);
    return [];
  }
}

// 3) Wyzie — 1-call /search (id=tt… or tmdb numeric; language=ISO codes).
async function searchWyzie(fetcher, ctx, q, log) {
  const key = q.keys.wyzie_api_key;
  if (!key) return [];
  // Task 286: auth-fail cooldown (measured prod answer for a bad key: JSON
  // 403 {"code":403,"message":"Invalid API key"}).
  const cool = authBlocked('wyzie', key);
  if (cool) { log(`wyzie: auth-fail cooldown ${Math.ceil(cool / 60000)}m left (${authCooldown.get('wyzie')?.reason || 'auth'})`); return []; }
  const params = new URLSearchParams({ id: q.imdbId || String(q.tmdbId || ''), key });
  if (!q.imdbId && q.tmdbId) params.set('id', String(q.tmdbId));
  if (!params.get('id')) return [];
  if (q.type === 'tv') { params.set('season', String(q.season || 1)); params.set('episode', String(q.episode || 1)); }
  const langs = [...q.langSet].map((c) => c.split('-')[0]);
  if (langs.length) params.set('language', langs.join(','));
  const url = `https://sub.wyzie.io/search?${params.toString()}`;
  try {
    const r = await fget(fetcher, ctx, url, { headers: { 'User-Agent': UA_PHOENIX, Accept: 'application/json' } });
    if (r.status !== 200) {
      if (r.status === 401 || r.status === 403) {
        authFail('wyzie', key, `HTTP ${r.status} invalid-key`);
        log(`wyzie auth rejected (HTTP ${r.status} — invalid or expired key) — cooldown 20m`);
      } else log(`wyzie HTTP ${r.status}`);
      return [];
    }
    authClear('wyzie');
    const j = JSON.parse(r.body);
    const rows = Array.isArray(j) ? j : (Array.isArray(j?.results) ? j.results : []);
    const out = [];
    for (const row of rows) {
      if (!row?.url) continue;
      const code = String(row.language || '').toLowerCase();
      const full = q.langSet.has(code) ? code
        : (code === 'pt' && q.langSet.has('pt-br') ? 'pt-br' : null)
        || (code === 'es' && q.langSet.has('es-419') ? 'es-419' : null);
      if (!full) continue;
      const releaseMatch = q.releaseName
        && String(row.release || row.matchedRelease || '').toLowerCase().includes(String(q.releaseName).toLowerCase().slice(0, 12));
      out.push({
        provider: 'wyzie',
        langCode: full,
        langName: String(row.display || SUB_LANG_BY_CODE[full]?.name || full),
        release: String(row.release || ''),
        releaseMatch: Boolean(releaseMatch),
        hi: Boolean(row.isHearingImpaired || row.hi),
        machineTranslated: Boolean(row.machineTranslated || row.aiTranslated),
        foreignOnly: Boolean(row.isForced || row.forced || row.foreignParts),
        downloads: Number(row.downloadCount) || undefined,
        ref: { p: 'wyzie', u: String(row.url), l: full },
      });
    }
    return out;
  } catch (e) {
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) {
      authFail('wyzie', key, `HTTP ${st} invalid-key`);
      log(`wyzie auth rejected (HTTP ${st} — invalid or expired key) — cooldown 20m`);
    } else log(`wyzie fail: ${st ? `HTTP ${st}` : e?.message || e?.code || e}`);
    return [];
  }
}

// 4) Jimaku — anime-focused; tmdb:tv/movie search first, then anilist_id,
// then title query. Task 270 (user, measured): Jimaku entries are keyed by
// AniList/tmdb ids and titles — Frieren's entry carries anilist_id 154587 but
// NO tmdb_id, so the old TMDB-only search returned ZERO for exactly the anime
// the addon serves. Jimaku matches romaji, english and japanese titles, so
// the title ladder uses every name TMDB gives us.

// AniList season-aware resolution (AnimeKai Task 64/92 pattern): search by
// TMDB's name, score entries by title match + "Nth season" alignment, return
// the winning anilist id for the requested season.
const ANILIST_SUB_QUERY = 'query ($search: String) { Page(perPage: 10) { media(search: $search, type: ANIME) { id startDate { year } title { romaji english native } } } }';

function anilistNorm(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function pickAnilistEntry(media, name, season) {
  const nameNorm = anilistNorm(name);
  const seasonNum = Number(season) || 1;
  let best = null;
  let bestScore = 0;
  for (const m of media) {
    for (const t of [m.title?.romaji, m.title?.english, m.title?.native]) {
      const tNorm = anilistNorm(t);
      if (!tNorm) continue;
      let score = 0;
      if (tNorm === nameNorm) score = 100;
      else if (tNorm.includes(nameNorm) || nameNorm.includes(tNorm)) {
        score = Math.min(tNorm.length, nameNorm.length) / Math.max(tNorm.length, nameNorm.length) * 90;
      }
      if (score === 0) continue;
      const mNth = tNorm.match(/(\d+)(?:nd|rd|th|st) season/) || tNorm.match(/season (\d+)/);
      const entrySeason = mNth ? Number(mNth[1]) : 1;
      if (entrySeason === seasonNum) score += 25;
      else if (seasonNum > 1) score -= 20;
      if (score > bestScore) { bestScore = score; best = m; }
    }
  }
  return bestScore >= 60 ? best : null;
}

async function anilistSearchMedia(fetcher, ctx, search, log) {
  try {
    const r = await fpost(fetcher, ctx, 'https://graphql.anilist.co',
      JSON.stringify({ query: ANILIST_SUB_QUERY, variables: { search } }),
      { headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
    if (r.status !== 200) { log(`jimaku anilist HTTP ${r.status}`); return []; }
    const j = JSON.parse(r.body);
    return Array.isArray(j?.data?.Page?.media) ? j.data.Page.media : [];
  } catch (e) { log(`jimaku anilist fail: ${e?.message || e}`); return []; }
}

// Jimaku file-name language classification (measured name shapes: plain
// dialogue .srt/.ass are Japanese; "_ja-en" / "[CHS, JPN]" bilinguals keep a
// Japanese line; ".eng."/"(English)"/"_en" marks English-only files). Token
// boundaries matter — "Frieren" must NOT read as an "en" marker.
// Task 402 (user: "tune the en-only jimaku behavior — its anime ladder
// currently answers 0 candidates without ja selected"): bilingual ja+en
// files carry FULL English dialogue, so they ship an `alts: ['en']` code —
// the candidate filter accepts a file when the user's langSet contains the
// PRIMARY code OR any alt. En-only users now receive bilingual tracks
// (labeled honestly "Japanese + English" — perfect input for dual-subtitle
// rendering) instead of a zero-candidate ladder; ja-only users keep them via
// the primary code. Pure-Japanese files (no en marker) still exclude for
// en-only, exactly as before.
// Exported for the unit suite (Task 270): the "Frieren"-must-not-match-"en"
// token-boundary rule is subtle enough to deserve direct asserts.
export function jimakuFileLang(name) {
  const raw = String(name || '');
  const n = raw.toLowerCase();
  const hasEn = /(^|[^a-z])(en|eng|english)([^a-z]|$)/.test(n);
  const hasJa = /(^|[^a-z])(ja|jpn|jp)([^a-z]|$)/.test(n) || n.includes('japanese') || /[\u3040-\u30ff\u4e00-\u9fff]/.test(raw);
  if (hasEn && hasJa) return { code: 'ja', name: 'Japanese + English', alts: ['en'] };
  if (hasEn) return { code: 'en', name: 'English' };
  // Task 402 wave 2: files with NO en/ja evidence at all (no marker token, no
  // CJK chars — the DOMINANT naming shape for anime fansub packs on jimaku:
  // "[Netflix] ONE PIECE S01[1-61].zip", "[HorribleSubs] … Retimed subs",
  // "[AMZN] … 001-220.zip") carry unmarked:true so the searcher can re-claim
  // them per SELECTION. Files with ja evidence (kana name, .ja-jp marker,
  // "Japanese"/JPN tokens) fall through here too but stay marked — they are
  // definitively Japanese and never re-claim.
  return hasJa ? { code: 'ja', name: 'Japanese' } : { code: 'ja', name: 'Japanese', unmarked: true };
}

async function searchJimaku(fetcher, ctx, q, log) {
  const key = q.keys.jimaku_api_key;
  if (!key || !q.tmdbId) return [];
  // Task 286: auth-fail cooldown (measured prod answer for a bad key: JSON
  // 401 {"error":"unauthorized","code":7}).
  const cool = authBlocked('jimaku', key);
  if (cool) { log(`jimaku: auth-fail cooldown ${Math.ceil(cool / 60000)}m left (${authCooldown.get('jimaku')?.reason || 'auth'})`); return []; }
  const headers = { Authorization: key, 'User-Agent': UA_PHOENIX, Accept: 'application/json' };
  const wantMovie = q.type !== 'tv';

  const entryOk = (e) => e && e.id != null && (Boolean(e.flags?.movie) === wantMovie || e.flags?.movie == null);
  const pickEntry = (rows) => rows.find(entryOk) || rows[0] || null;
  // Task 286: an AUTH-CLASS answer (401/403) kills the whole ladder — every
  // rung re-sends the same rejected key, and the old behavior fell through
  // to the misleading "no entry for tmdb/anilist/title" summary log.

  // Ladder rung 1 — tmdb_id (documented key; works for entries that carry one).
  const tmdbArg = wantMovie ? `movie:${q.tmdbId}` : `tv:${q.tmdbId}`;
  let entry = null;
  try {
    const r = await fget(fetcher, ctx, `https://jimaku.cc/api/entries/search?tmdb_id=${encodeURIComponent(tmdbArg)}`, { headers });
    if (r.status === 200) {
      authClear('jimaku');
      const rows = JSON.parse(r.body);
      if (Array.isArray(rows) && rows.length) entry = pickEntry(rows);
    } else if (r.status === 401 || r.status === 403) {
      authFail('jimaku', key, `HTTP ${r.status}`);
      log(`jimaku auth rejected (HTTP ${r.status} — invalid or expired key) — cooldown 20m, ladder skipped`);
      return [];
    } else {
      log(`jimaku search HTTP ${r.status}`);
    }
  } catch (e) {
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) {
      authFail('jimaku', key, `HTTP ${st}`);
      log(`jimaku auth rejected (HTTP ${st} — invalid or expired key) — cooldown 20m, ladder skipped`);
      return [];
    }
    log(`jimaku search fail: ${st ? `HTTP ${st}` : e?.message || e?.code || e}`);
  }

  // Ladder rungs 2+3 (only when tmdb missed — measured the common case for
  // anime): resolve the title's AniList media and query Jimaku by anilist_id;
  // if that still misses, fall back to direct title queries over EVERY name
  // TMDB gives us PLUS every name AniList matched (Task 282). name = english,
  // original = japanese/romaji for anime; rung 2's picked media adds its own
  // romaji/english/native spellings to the title-query rung.
  if (!entry) {
    const names = [];
    try {
      const { getTmdbNameAndYear } = await import('./tmdb.js');
      const [name, , original] = await getTmdbNameAndYear(fetcher, ctx, { id: q.tmdbId, season: wantMovie ? undefined : (q.season || undefined) });
      for (const n of [original, name]) if (n && !names.includes(n)) names.push(n);
    } catch { /* name resolution optional — ladder degrades */ }

    // Task 282: names AniList teaches us during rung 2 (romaji / english /
    // native). Some Jimaku entries are keyed by TITLE only — when the
    // anilist_id rung misses, rung 3 now queries these too instead of only
    // TMDB's original+english pair (TMDB's original_name is often the kanji
    // native title, whose romaji spelling only AniList carries).
    const anilistNames = [];
    const pushAnilistName = (n) => {
      const s = String(n || '').trim();
      if (s && !names.includes(s) && !anilistNames.includes(s)) anilistNames.push(s);
    };

    for (const n of names) {
      const media = await anilistSearchMedia(fetcher, ctx, n, log);
      const picked = pickAnilistEntry(media, n, q.season);
      if (!picked?.id) continue;
      for (const t of [picked.title?.romaji, picked.title?.english, picked.title?.native]) pushAnilistName(t);
      try {
        const r = await fget(fetcher, ctx, `https://jimaku.cc/api/entries/search?anilist_id=${encodeURIComponent(picked.id)}`, { headers });
        if (r.status !== 200) continue;
        const rows = JSON.parse(r.body);
        if (Array.isArray(rows) && rows.length) { entry = pickEntry(rows); log(`jimaku: anilist_id ${picked.id} → entry ${entry?.id}`); break; }
      } catch { /* next name */ }
      if (entry) break;
    }

    if (!entry) {
      for (const n of [...names, ...anilistNames]) {
        try {
          const r = await fget(fetcher, ctx, `https://jimaku.cc/api/entries/search?query=${encodeURIComponent(n)}&anime=${wantMovie ? 'false' : 'true'}`, { headers });
          if (r.status !== 200) continue;
          const rows = JSON.parse(r.body);
          if (Array.isArray(rows) && rows.length) { entry = pickEntry(rows); log(`jimaku: title query matched entry ${entry?.id}`); break; }
        } catch { /* next name */ }
      }
    }
  }

  if (!entry?.id) { log('jimaku: no entry for tmdb/anilist/title (auth-class failures above skip the ladder)'); return []; }

  try {
    const epQ = q.type === 'tv' ? `?episode=${encodeURIComponent(q.episode || 1)}` : '';
    const r = await fget(fetcher, ctx, `https://jimaku.cc/api/entries/${encodeURIComponent(entry.id)}/files${epQ}`, { headers });
    if (r.status !== 200) {
      if (r.status === 401 || r.status === 403) { authFail('jimaku', key, `HTTP ${r.status}`); log(`jimaku auth rejected (HTTP ${r.status}) — cooldown 20m`); }
      else log(`jimaku files HTTP ${r.status}`);
      return [];
    }
    const files = JSON.parse(r.body);
    if (!Array.isArray(files)) return [];
    const out = [];
    for (const f of files) {
      if (!f?.url) continue;
      const name = String(f.name || '');
      if (!/\.(srt|ass|ssa|zip|vtt)$/i.test(name)) continue;
      // Task 402 wave 2: UNKNOWN-language files re-claim 'en' when the user
      // wants English but NOT Japanese — the verify wall then arbitrates the
      // CONTENT (English → keep under the claim; Japanese → honest relabel to
      // 'ja' which still ships under its true name per the Task-315 doctrine),
      // so en-only rounds stop answering ZERO on unmarked-dominant entries.
      // 'ja'-selected rounds keep the neutral 'ja' claim byte-identically.
      let lang = jimakuFileLang(name);
      if (lang.unmarked && !q.langSet.has('ja') && q.langSet.has('en')) lang = { code: 'en', name: 'English' };
      // Task 402: primary code OR any alt code in the user's langSet —
      // bilingual ja+en files serve en-only selections (see jimakuFileLang).
      if (!q.langSet.has(lang.code) && !(Array.isArray(lang.alts) && lang.alts.some((c) => q.langSet.has(c)))) continue;
      out.push({
        provider: 'jimaku',
        langCode: lang.code,
        langName: lang.name,
        // Task 402: the bilingual alts (['en']) ride the candidate — the
        // track assembly's alt-pull reads THIS field, not the lang object.
        alts: Array.isArray(lang.alts) ? lang.alts : undefined,
        release: name,
        trusted: Boolean(entry.flags?.anime && !entry.flags?.unverified),
        downloads: Number(f.size) > 0 ? Math.round(Number(f.size) / 10000) : undefined,
        ref: { p: 'jimaku', u: String(f.url), l: lang.code, n: name.slice(0, 120) },
      });
    }
    return out;
  } catch (e) { log(`jimaku files fail: ${e?.message || e}`); return []; }
}

// 5) Granite — KEYLESS universal layer (Task 285 r17). The four official
// providers above are all key-gated, and Task 266 retired the previous
// keyless scrapers — the measured consequence (user img_5173, 2026-10-17):
// an install with zero API keys resolves ONLY source-embedded English tracks
// while a configured secondary language (ko) and the dual toggle render
// NOTHING ("secondary subtitles are not showing no matter what, and dual
// subtitles are also not showing"). Granite (sub.vdrk.site, the Task
// 49/143-era universal source — verified LIVE 2026-10-17: 97 languages for
// Inception incl. Korean, TV path per-episode) is tmdb-id keyed, header-free
// and needs NO key, so it rides the engine as an always-on candidate source:
// every install — keyed or not — gets secondary-language singles and dual
// pairs built through the exact same candidate → pair → merge pipeline.
// Known upstream quirk (Task 143, measured again today): file bodies carry
// ad-spam cue blocks ("Visit hoofoot.ru …") + &nbsp; padding cues — the
// materialization pipeline (parseCues → sanitizeCues → cuesToVtt) strips
// both classes; verified in task285r17_unit.
const GRANITE_API = 'https://sub.vdrk.site/v1';
const GRANITE_FILE_HOST_RE = /^cache\.vdrk\.site$/;
// Label → ISO code (atlantic.st site bundle table from the Task-49 era +
// the labels measured live 2026-10-17: "Portuguese (BR)", "Chinese
// (simplified/traditional)", "Catalan", "Albanian"). Lowercased keys.
const GRANITE_LANG_MAP = {
  english: 'en', french: 'fr', spanish: 'es', german: 'de', italian: 'it',
  portuguese: 'pt', 'portuguese (br)': 'pt-br', 'portuguese (brazil)': 'pt-br',
  brazilian: 'pt-br', dutch: 'nl', russian: 'ru', japanese: 'ja', korean: 'ko',
  chinese: 'zh', 'chinese (simplified)': 'zh-cn', 'chinese (traditional)': 'zh-tw',
  arabic: 'ar', hindi: 'hi', turkish: 'tr', polish: 'pl', swedish: 'sv',
  norwegian: 'no', danish: 'da', finnish: 'fi', greek: 'el', hebrew: 'he',
  thai: 'th', vietnamese: 'vi', indonesian: 'id', czech: 'cs', hungarian: 'hu',
  romanian: 'ro', ukrainian: 'uk', bulgarian: 'bg', croatian: 'hr', serbian: 'sr',
  slovak: 'sk', slovenian: 'sl', estonian: 'et', latvian: 'lv', lithuanian: 'lt',
  farsi: 'fa', persian: 'fa', bengali: 'bn', tamil: 'ta', telugu: 'te',
  malay: 'ms', filipino: 'tl', tagalog: 'tl', catalan: 'ca', albanian: 'sq',
  icelandic: 'is', bosnian: 'bs', galician: 'gl', basque: 'eu', afrikaans: 'af',
  nepali: 'ne', sinhala: 'si', urdu: 'ur', georgian: 'ka',
};

// "Arabic Hi5" → { code: 'ar', hi: true, variant: '5' } · "English3" →
// { code: 'en', variant: '3' } · "Hindi" → { code: 'hi' } (the HI suffix
// MUST require whitespace — "Hindi" ends in "hi" without one).
export function graniteLabelParts(label) {
  const s = String(label || '').trim();
  if (!s) return null;
  const hi = /\s+hi\d*$/i.test(s);
  let base = s.replace(/\s+hi\d*$/i, '').trim();
  if (!base) return null;
  const variant = (base.match(/(\d+)$/) || [])[1] || '';
  base = base.replace(/\d+$/, '').trim() || base;
  const code = GRANITE_LANG_MAP[base.toLowerCase()] || '';
  // Unmapped label → null (the searcher drops the row; unknown granite
  // languages must never render as a raw-code track).
  if (!code) return null;
  return { code, hi, variant, base };
}

// r17.1 dead-file probe bounds — Task 315: the per-searcher probe (top-2 per
// language, cap 6, SERIAL) was superseded by the orchestrator-level
// verifyCandidatesDetailed pass (concurrent, wall-clock-budgeted, ALL
// providers — see fetchProviderSubtitles). The stale top-2 doctrine comment
// and its constants are retired with the call site.

// ─── Task 285 r20: CONTENT-language verification (script-based) ──────────
// User report (Mutiny): granite/natsuki files whose CLAIMED language was
// 'English' carried Arabic/Korean/Portuguese content ("even it said english
// it was showing korean"). Claimed labels can lie at the source; the TEXT
// inside the file cannot. A script census of the cue text detects the true
// language for uniquely-identified scripts (Hangul→ko, Kana→ja, Greek→el,
// Hebrew→he, Thai→th, Georgian→ka, Armenian→hy, …) and detects a wrong
// script family for the multi-language scripts (Cyrillic, Arabic, Han,
// Devanagari, Latin) — mislabeled candidates are RELABELED when the script
// is unique and DROPPED when the claimed script is definitively wrong but
// the true language is ambiguous. Latin content can never disprove a
// Latin-script claim (en/es/fr/… all look alike), so those survive.
const SCRIPT_RANGES = [
  ['ko', /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/],
  ['ja', /[\u3040-\u30ff\u31f0-\u31ff]/],                       // Kana wins over Han below
  ['el', /[\u0370-\u03ff\u1f00-\u1fff]/],
  ['he', /[\u0590-\u05ff]/],
  ['hy', /[\u0530-\u058f]/],
  ['ar', /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/],
  ['th', /[\u0e00-\u0e7f]/],
  ['lo', /[\u0e80-\u0eff]/],
  ['my', /[\u1000-\u109f]/],
  ['ka', /[\u10a0-\u10ff\u2d00-\u2d2f]/],
  ['am', /[\u1200-\u137f]/],
  ['km', /[\u1780-\u17ff]/],
  ['si', /[\u0d80-\u0dff]/],
  ['ta', /[\u0b80-\u0bff]/],
  ['te', /[\u0c00-\u0c7f]/],
  ['kn', /[\u0c80-\u0cff]/],
  ['ml', /[\u0d00-\u0d7f]/],
  ['bn', /[\u0980-\u09ff]/],
  ['gu', /[\u0a80-\u0aff]/],
  ['pa', /[\u0a00-\u0a7f]/],
];
const SCRIPT_FAMILY_CODES = Object.freeze({
  cyrillic: ['ru', 'uk', 'bg', 'sr', 'mk', 'be', 'kk', 'mn'],
  arabic: ['ar', 'fa', 'ur', 'ps', 'sd'],
  han: ['zh', 'ja', 'ko'],
  devanagari: ['hi', 'mr', 'ne'],
});
// Claimed-language → scripts that are LEGITIMATE for it (Serbian is Latin OR
// Cyrillic; Korean text often embeds Hanja; Japanese = Kana+Han).
const LANG_SCRIPT_OK = Object.freeze({
  sr: ['latin', 'cyrillic'], 'pt-br': ['latin'], mn: ['latin', 'cyrillic'],
  uz: ['latin', 'cyrillic'], kk: ['latin', 'cyrillic'],
  ja: ['ja', 'han'], ko: ['ko', 'han'], zh: ['han'],
  yi: ['hebrew', 'latin'], en: ['latin'], la: ['latin'], eo: ['latin'],
});
function scriptFamilyOfClaimed(code) {
  const c = String(code || '').toLowerCase();
  if (LANG_SCRIPT_OK[c]) return LANG_SCRIPT_OK[c];
  if (SCRIPT_FAMILY_CODES.arabic.includes(c)) return ['arabic'];
  if (SCRIPT_FAMILY_CODES.cyrillic.includes(c)) return ['cyrillic'];
  if (SCRIPT_FAMILY_CODES.devanagari.includes(c)) return ['devanagari'];
  if (['ru', 'uk', 'bg', 'mk', 'be'].includes(c)) return ['cyrillic'];
  if (['es', 'fr', 'de', 'it', 'pt', 'nl', 'tr', 'id', 'ms', 'vi', 'pl', 'sv', 'no', 'da', 'fi',
    'cs', 'hu', 'ro', 'sq', 'et', 'lv', 'lt', 'is', 'ga', 'cy', 'eu', 'gl', 'ca', 'bs', 'mt',
    'lb', 'fo', 'af', 'sw', 'sl', 'sk', 'tl', 'fil'].includes(c)) return ['latin'];
  if (['ar', 'fa', 'ur', 'ps'].includes(c)) return ['arabic'];
  if (['he', 'yi'].includes(c)) return ['hebrew'];
  if (c === 'el') return ['greek'];
  if (['hi', 'mr', 'ne'].includes(c)) return ['devanagari'];
  if (c === 'th') return ['thai'];
  if (c === 'lo') return ['lao'];
  if (c === 'my') return ['myanmar'];
  if (c === 'ka') return ['georgian'];
  if (c === 'hy') return ['armenian'];
  if (c === 'am') return ['ethiopic'];
  if (c === 'km') return ['khmer'];
  if (c === 'si') return ['sinhala'];
  if (['ta', 'te', 'kn', 'ml'].includes(c)) return [c === 'ta' ? 'tamil' : c === 'te' ? 'telugu' : c === 'kn' ? 'kannada' : 'malayalam'];
  if (c === 'bn') return ['bengali'];
  if (c === 'gu') return ['gujarati'];
  if (c === 'pa') return ['gurmukhi'];
  return null; // unknown claim → never drop on its behalf
}
// Returns { code } for a uniquely-identified script, { family } for a script
// shared by several languages, { latin: true } for pure-Latin content, or
// null when the sample carries no decisive script evidence.
export function detectSubLanguage(text) {
  const s = String(text || '');
  if (!s) return null;
  for (const [code, re] of SCRIPT_RANGES) {
    const m = s.match(new RegExp(re.source, 'g'));
    if (m && m.length >= 12) {
      if (code === 'ja') return { code: 'ja' };                 // Kana always decisive
      if (code === 'ko') {
        // Hangul with Kana present → Japanese romaji mixed? Kana wins (checked first).
        return { code: 'ko' };
      }
      if (code === 'ar') return { family: 'arabic' };
      if (code === 'he') return { code: 'he' };
      return { code };
    }
  }
  const han = s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  if (han && han.length >= 12) return { family: 'han' };
  const cyr = s.match(/[\u0400-\u04ff]/g);
  if (cyr && cyr.length >= 12) return { family: 'cyrillic' };
  const deva = s.match(/[\u0900-\u097f]/g);
  if (deva && deva.length >= 12) return { family: 'devanagari' };
  const latin = s.match(/[A-Za-zÀ-ÿĀ-žĂ-ș]/g);
  if (latin && latin.length >= 40) return { latin: true };
  return null;
}

// ─── Task 317: Latin-vs-Latin content language discrimination ────────────
// The script census above can never disprove a Latin-script claim — en/es/
// fr/pt/… share the alphabet, so a Portuguese file claimed "English" passed
// verification and rendered foreign cues under an English label (the user's
// img_5241/5242 report: "English (PhoeniX)" tracks playing Portuguese;
// probe t317_detail_probe: granite Shawshank rows labeled English). What
// DOES distinguish Latin-script languages is function words — pronouns,
// articles, auxiliaries, negations — which are topic-independent and fill
// dialogue. Weighted profiles (3 = distinctive, 2 = strong, 1 = shared)
// per language we ship; a language without a profile can never WIN a
// relabel (conservative — unknown content keeps its claimed label).
// Matched as whole lowercase tokens (apostrophes included — contractions
// are themselves strong signals: don't / c'est / j'ai / it's).
const LATIN_PROFILES = Object.freeze({
  en: Object.freeze(Object.fromEntries([
    'the', "don't", "it's", "i'm", "can't", "didn't", "wasn't", "isn't", "doesn't", "aren't",
    "we're", "you're", "they're", "i've", "we've", "let's", "won't", "wouldn't", "couldn't",
    "that's", "what's", "there's", "he's", "she's", "ain't", "y'know", "gonna", "wanna", "gotta",
  ].map((w) => [w, 3]).concat([
    'you', 'what', 'right', 'okay', 'know', 'think', 'yeah', 'would', 'could', 'should', 'their',
    'them', 'they', 'about', 'there', 'here', 'when', 'then', 'than', 'been', 'because', 'which',
    'why', 'how', 'just', 'like', 'get', 'got', 'well', 'want', 'even', 'back', 'thanks', 'sorry',
    'hello', 'please', 'who', 'your', 'from', 'have', 'this', 'with', 'not', 'are',
  ].map((w) => [w, 1])))),
  es: Object.freeze(Object.fromEntries([
    'gracias', 'hola', 'usted', 'ustedes', 'nosotros', 'entonces', 'porque', 'dónde', 'cómo',
    'quién', 'ahora', 'oye', 'mira', 'vale', 'tienes', 'puedo', 'quiero', 'vamos', 'también',
    'señor', 'señora', 'niño', 'niña', 'año', 'mañana', 'días', 'estás', 'eres', 'soy', 'somos',
    'tengo', 'tiene', 'hacer', 'hace', 'dijo', 'dice', 'verdad', 'nada', 'bien', 'aquí', 'ahí',
    'sí', 'muy', 'ya', 'pero', 'por', 'para', 'qué', 'más', 'dios', 'oyega',
  ].map((w) => [w, 3]).concat([
    'que', 'de', 'no', 'la', 'el', 'los', 'las', 'un', 'una', 'es', 'está', 'son', 'fue', 'yo',
    'tu', 'él', 'ella', 'mi', 'su', 'del', 'al', 'se', 'lo', 'le', 'les', 'hay', 'va', 'voy',
    'era', 'ser', 'todo', 'todos', 'cuando', 'donde', 'como', 'este', 'esta', 'esto', 'eso',
    'puedes', 'quieres', 'solo', 'sólo', 'dos', 'desde', 'hasta', 'entre', 'sobre', 'estaba',
  ].map((w) => [w, 1])))),
  pt: Object.freeze(Object.fromEntries([
    'não', 'você', 'vocês', 'estão', 'meu', 'minha', 'isso', 'acho', 'gente', 'tá', 'né', 'tô',
    'obrigado', 'obrigada', 'pessoal', 'pra', 'pro', 'muito', 'muita', 'também', 'dela', 'dele',
    'cadê', 'aí', 'então', 'coisa', 'tudo', 'cara', 'cê', 'brigado', 'valeu', 'oi',
  ].map((w) => [w, 3]).concat([
    'que', 'de', 'não', 'para', 'com', 'uma', 'um', 'está', 'em', 'os', 'as', 'mas', 'se', 'eu',
    'ele', 'ela', 'nós', 'eles', 'meu', 'seu', 'pelo', 'pela', 'por', 'dos', 'das', 'ser', 'tem',
    'foi', 'era', 'estava', 'será', 'aqui', 'lá', 'já', 'bem', 'porque', 'quando', 'onde', 'como',
    'este', 'esta', 'esse', 'essa', 'aquele', 'aquela', 'você', 'me', 'te', 'lhe', 'nos', 'vem',
    'vou', 'vamos', 'pode', 'posso', 'quero', 'quer', 'diz', 'disse', 'fazer', 'coisa', 'vida',
  ].map((w) => [w, 1])))),
  fr: Object.freeze(Object.fromEntries([
    "c'est", "j'ai", "j'étais", "c'était", "qu'il", "s'il", "n'est", "d'accord", "quelqu'un",
    'je', 'tu', 'elle', 'nous', 'vous', 'ils', 'elles', 'merci', 'bonjour', 'oui', 'très',
    'avec', 'dans', 'pourquoi', 'être', 'alors', 'mais', 'pas', 'tout', 'toute', 'tous', 'rien',
    'quelque', 'chose', 'personne', 'jamais', 'toujours', 'voilà', 'voici', 'bon', 'bien',
    'veux', 'peux', 'faut', 'savoir', 'aller', 'fait', 'faire', 'dit', 'viens', 'allez', 'ouais',
  ].map((w) => [w, 3]).concat([
    'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'est', 'que', 'qui', 'que', 'sur',
    'pas', 'pour', 'parce', 'moi', 'toi', 'lui', 'leur', 'mon', 'ma', 'mes', 'ton', 'tes', 'son',
    'sa', 'ses', 'notre', 'votre', 'ce', 'cet', 'cette', 'ces', 'il', 'ils', 'on', 'se', 'ne',
    'plus', 'ici', 'là', 'quand', 'comment', 'où', 'pourquoi', 'aussi', 'encore', 'peut', 'être',
  ].map((w) => [w, 1])))),
  de: Object.freeze(Object.fromEntries([
    'ich', 'nicht', 'und', 'danke', 'weiß', 'nein', 'jetzt', 'auch', 'schon', 'sehr', 'warum',
    'mich', 'dich', 'mir', 'dir', 'können', 'muss', 'doch', 'leute', 'quatsch', 'scheiße',
    'habe', 'bin', 'ist', 'war', 'wieder', 'alle', 'keine', 'nichts', 'etwas', 'vielleicht',
    'bitte', 'aber', 'mit', 'für', 'mein', 'meine', 'dein', 'deine', 'sein', 'ihre', 'uns',
    'wirklich', 'natürlich', 'vielen', 'halt', 'mal', 'gut', 'hey', 'sag', 'sagt', 'kommt',
  ].map((w) => [w, 3]).concat([
    'das', 'die', 'der', 'den', 'dem', 'ein', 'eine', 'einen', 'du', 'sie', 'er', 'wir', 'es',
    'ist', 'nicht', 'und', 'aber', 'auch', 'noch', 'nur', 'schon', 'wenn', 'dann', 'so', 'hier',
    'da', 'dort', 'was', 'wer', 'wie', 'wo', 'warum', 'was', 'alles', 'etwas', 'mann', 'frau',
    'ja', 'nein', 'haben', 'ist', 'war', 'werden', 'wird', 'kann', 'will', 'soll', 'machen',
  ].map((w) => [w, 1])))),
  it: Object.freeze(Object.fromEntries([
    'non', 'sono', 'anche', 'perché', 'cosa', 'questo', 'questa', 'quello', 'quella', 'andiamo',
    'grazie', 'ciao', 'subito', 'adesso', 'bene', 'molto', 'niente', 'qualcosa', 'qualcuno',
    'nostro', 'siamo', 'essere', 'posso', 'vuoi', 'vuole', 'devi', 'dai', 'sto', 'stai', 'hai',
    'ho', 'gli', 'nel', 'nella', 'dove', 'quando', 'come', 'che', 'per', 'con', 'una', 'il',
    'lo', 'la', 'le', 'un', 'uno', 'ma', 'se', 'ci', 'vi', 'si', 'mi', 'ti', 'suo', 'sua',
    'tutto', 'tutta', 'tutti', 'ora', 'qui', 'lì', 'uomo', 'donna', 'va', 'oh', 'ehi',
  ].map((w) => [w, 3]).concat([]))),
  nl: Object.freeze(Object.fromEntries([
    'het', 'een', 'niet', 'van', 'ik', 'jij', 'hij', 'wij', 'jullie', 'zijn', 'heb', 'heeft',
    'waren', 'maar', 'dit', 'nog', 'wel', 'goed', 'leuk', 'zou', 'moet', 'zeg', 'iets', 'niets',
    'daar', 'dus', 'toch', 'hoor', 'joh', 'hè', 'allemaal', 'werkelijk', 'natuurlijk', 'even',
    'weten', 'weet', 'kom', 'komt', 'gaan', 'ga', 'doen', 'doe', 'kijk', 'kijk', 'luister',
    'hallo', 'hoi', 'dank', 'alsjeblieft', 'sorry', 'prima', 'stil', 'snappen', 'snap',
  ].map((w) => [w, 3]).concat([
    'de', 'en', 'dat', 'die', 'wat', 'hoe', 'waar', 'waarom', 'nu', 'dan', 'al', 'heel', 'voor',
    'met', 'op', 'in', 'er', 'ze', 'we', 'je', 'mijn', 'jouw', 'zijn', 'haar', 'ons', 'hun',
    'deze', 'dit', 'zo', 'maar', 'omdat', 'want', 'maar', 'heel', 'veel', 'weinig', 'alles',
  ].map((w) => [w, 1])))),
  pl: Object.freeze(Object.fromEntries([
    'się', 'że', 'cię', 'ciebie', 'mnie', 'sobie', 'był', 'była', 'jestem', 'jesteś', 'gdzie',
    'dlaczego', 'teraz', 'już', 'jeszcze', 'tylko', 'bardzo', 'dobrze', 'źle', 'wszystko',
    'coś', 'ktoś', 'powiedział', 'powiedz', 'chodź', 'idź', 'spokojnie', 'uważaj', 'masz',
    'może', 'musisz', 'chcę', 'wiesz', 'wiem', 'dobrze', 'nic', 'niczego', 'człowieku',
    'przepraszam', 'dziękuję', 'proszę', 'wszystko', 'muszę', 'mogę', 'chcesz', 'chce',
  ].map((w) => [w, 3]).concat([
    'nie', 'jest', 'to', 'na', 'do', 'ja', 'ty', 'on', 'ona', 'my', 'wy', 'oni', 'mi', 'ci',
    'co', 'jak', 'kiedy', 'ale', 'lub', 'albo', 'tak', 'nie', 'dobra', 'okej', 'hej', 'pa',
  ].map((w) => [w, 1])))),
  tr: Object.freeze(Object.fromEntries([
    'sen', 'için', 'değil', 'evet', 'hayır', 'teşekkür', 'ederim', 'çok', 'şey', 'nasıl',
    'şimdi', 'neden', 'tamam', 'benim', 'senin', 'bizim', 'yok', 'olacak', 'oldu', 'kötü',
    'gerçekten', 'belki', 'tabii', 'peki', 'hadi', 'abla', 'kardeşim', 'annem', 'babam',
    'seni', 'bana', 'sana', 'onu', 'bunu', 'gidiyorum', 'geliyorum', 'bir şey', 'her şey',
    'affedersin', 'özür', 'dilerim', 'iyi', 'günler', 'hoş', 'geldin', 'nerede', 'niye',
  ].map((w) => [w, 3]).concat([
    'bir', 'ben', 'ama', 'mi', 'mı', 'var', 'iyi', 'gel', 'git', 'bak', 'kim', 'ne', 'de',
    'da', 'ki', 'ise', 'gibi', 'kadar', 'daha', 'en', 'böyle', 'şöyle', 'öyle', 'bunu', 'şunu',
  ].map((w) => [w, 1])))),
  vi: Object.freeze(Object.fromEntries([
    'không', 'của', 'được', 'tôi', 'bạn', 'chúng', 'gì', 'rồi', 'ừ', 'vâng', 'cảm', 'ơn',
    'đây', 'kia', 'vậy', 'về', 'nhưng', 'hoặc', 'nếu', 'cần', 'muốn', 'biết', 'nói', 'làm',
    'lấy', 'vào', 'xuống', 'người', 'nhà', 'cái', 'mày', 'tao', 'đâu', 'nhỉ', 'nhé', 'đấy',
    'này', 'những', 'các', 'điều', 'khi', 'đang', 'đã', 'sẽ', 'phải', 'thế', 'thôi', 'à',
  ].map((w) => [w, 3]).concat([
    'là', 'có', 'nó', 'và', 'cho', 'đi', 'tại', 'ra', 'the', 'một', 'hai', 'ba', 'gặp', 'đến',
  ].map((w) => [w, 1])))),
  id: Object.freeze(Object.fromEntries([
    'yang', 'tidak', 'dengan', 'untuk', 'saya', 'kamu', 'apa', 'ini', 'itu', 'sudah', 'juga',
    'bisa', 'akan', 'dari', 'kita', 'mereka', 'banget', 'sih', 'deh', 'dong', 'nggak', 'gak',
    'udah', 'aja', 'saja', 'gimana', 'kenapa', 'nih', 'tuh', 'punya', 'mau', 'pergi', 'pulang',
    'sekarang', 'nanti', 'tadi', 'harus', 'jangan', 'boleh', 'pasti', 'mungkin', 'terima',
    'kasih', 'maaf', 'tolong', 'baik', 'memang', 'begitu', 'seperti', 'kalau', 'sudah',
  ].map((w) => [w, 3]).concat([
    'ada', 'dan', 'dia', 'oke', 'baik', 'ya', 'sama', 'ke', 'di', 'kali', 'nak', 'kau', 'aku',
  ].map((w) => [w, 1])))),
  ro: Object.freeze(Object.fromEntries([
    'și', 'în', 'mai', 'sunt', 'foarte', 'bine', 'rău', 'noi', 'acum', 'atunci', 'că', 'cum',
    'unde', 'când', 'pentru', 'prin', 'doar', 'toate', 'ceva', 'cineva', 'nimic', 'mulțumesc',
    'scuze', 'stai', 'vino', 'domnule', 'dragă', 'mamă', 'tată', 'frate', 'vorbești', 'știu',
    'vreau', 'pot', 'trebuie', 'mergem', 'haideti', 'haidem', 'lasă', 'uita', 'uitați', 'băiat',
  ].map((w) => [w, 3]).concat([
    'nu', 'este', 'un', 'o', 'ce', 'de', 'cu', 'pe', 'am', 'ai', 'e', 'la', 'tu', 'el', 'ea',
    'voi', 'ei', 'dar', 'da', 'hai', 'tot', 'toate', 'face', 'sunt', 'prin', 'dinspre',
  ].map((w) => [w, 1])))),
  hu: Object.freeze(Object.fromEntries([
    'hogy', 'van', 'ez', 'ők', 'csak', 'még', 'már', 'nagyon', 'jó', 'rossz', 'nincs', 'kell',
    'lehet', 'tudom', 'szeretlek', 'kösz', 'köszönöm', 'nekem', 'neki', 'akkor', 'most', 'itt',
    'ott', 'miért', 'hogyan', 'kinek', 'engem', 'téged', 'magad', 'magam', 'vagyok', 'vagy',
    'volt', 'lesz', 'szíves', 'bocsánat', 'rendben', 'gyere', 'menj', 'állj', 'figyelj',
    'hagyj', 'anya', 'isten', 'istenem', 'seggfej', 'bazdmeg', 'semmi', 'minden', 'ember',
  ].map((w) => [w, 3]).concat([
    'egy', 'az', 'nem', 'mi', 'te', 'ő', 'de', 'ha', 'mit', 'nincs', 'nincs', 'apa', 'csak',
  ].map((w) => [w, 1])))),
  cs: Object.freeze(Object.fromEntries([
    'že', 'jsem', 'jsi', 'jsme', 'ano', 'dobře', 'díky', 'prosím', 'proč', 'teď', 'už', 'ještě',
    'jen', 'jenom', 'hodně', 'všechno', 'něco', 'někdo', 'říkal', 'povídej', 'pojď', 'pozor',
    'mám', 'máš', 'musíš', 'chci', 'vím', 'víš', 'mě', 'sobě', 'tobě', 'mně', 'všichni',
    'tady', 'cloveče', 'člověče', 'bože', 'dovol', 'nemusíš', 'nemůžu', 'nemusim', 'prosím',
  ].map((w) => [w, 3]).concat([
    'je', 'to', 'ne', 'na', 'se', 'ale', 'co', 'jak', 'kde', 'kdy', 'nic', 'moc', 'tam', 'tak',
    'ano', 'mě', 'tě', 'byl', 'byla',
  ].map((w) => [w, 1])))),
  sv: Object.freeze(Object.fromEntries([
    'och', 'det', 'är', 'jag', 'han', 'hon', 'inte', 'ett', 'som', 'då', 'nej', 'tack', 'hej',
    'dålig', 'vad', 'hur', 'vart', 'varför', 'när', 'här', 'bara', 'också', 'alltid', 'aldrig',
    'kanske', 'säga', 'gör', 'gick', 'ska', 'tycker', 'dig', 'mig', 'sig', 'oss', 'jätte',
    'ingen', 'inget', 'något', 'någon', 'allt', 'ingenting', 'förlåt', 'ursäkta', 'snälla',
    'kommer', 'går', 'ser', 'tror', 'vet', 'tar', 'tar',
  ].map((w) => [w, 3]).concat([
    'att', 'du', 'vi', 'ni', 'de', 'en', 'på', 'för', 'med', 'av', 'till', 'men', 'om', 'så',
    'nu', 'ja', 'bra', 'var', 'kan', 'vill', 'vet', 'min', 'din', 'mitt', 'ditt', 'denna',
  ].map((w) => [w, 1])))),
  no: Object.freeze(Object.fromEntries([
    'og', 'jeg', 'ikke', 'nei', 'takk', 'hei', 'dårlig', 'hva', 'hvordan', 'hvorfor', 'også',
    'alltid', 'aldri', 'kanskje', 'gjøre', 'gjør', 'deg', 'seg', 'dere', 'dette', 'hadde',
    'blitt', 'fikk', 'noe', 'noen', 'ingenting', 'forsvinn', 'unnskyld', 'snill', 'hvem',
    'helt', 'skjer', 'tror', 'ser', 'vet', 'tar', 'gikk', 'gjort', 'vært', 'skal',
  ].map((w) => [w, 3]).concat([
    'er', 'det', 'en', 'et', 'som', 'på', 'for', 'med', 'til', 'men', 'om', 'så', 'nå', 'ja',
    'bra', 'hvor', 'når', 'her', 'der', 'bare', 'si', 'gå', 'kommer', 'skal', 'vil', 'kan',
    'vet', 'meg', 'min', 'din', 'den', 'var', 'har', 'får',
  ].map((w) => [w, 1])))),
  da: Object.freeze(Object.fromEntries([
    'jeg', 'ikke', 'nej', 'tak', 'hej', 'dårlig', 'hvad', 'hvordan', 'hvorfor', 'også',
    'altid', 'aldrig', 'måske', 'sige', 'gøre', 'gør', 'jer', 'denne', 'havde', 'bliver',
    'fik', 'noget', 'nogen', 'intet', 'undskyld', 'venligst', 'hvem', 'sker', 'tror', 'ser',
    'ved', 'gik', 'gjort', 'været', 'skal', 'får', 'farvel', 'hej hej',
  ].map((w) => [w, 3]).concat([
    'og', 'er', 'det', 'en', 'et', 'som', 'på', 'for', 'med', 'til', 'men', 'om', 'så', 'nu',
    'ja', 'god', 'hvor', 'når', 'her', 'der', 'bare', 'kommer', 'vil', 'kan', 'mig', 'dig',
    'min', 'din', 'den', 'var', 'har',
  ].map((w) => [w, 1])))),
  fi: Object.freeze(Object.fromEntries([
    'ei', 'ole', 'minä', 'sinä', 'hän', 'mutta', 'että', 'koska', 'nyt', 'sitten', 'vielä',
    'vain', 'myös', 'hyvin', 'huono', 'mikä', 'mitä', 'missä', 'milloin', 'miksi', 'tässä',
    'tuolla', 'täältä', 'kyllä', 'kiitos', 'anteeksi', 'puhu', 'katso', 'kuule', 'tiedän',
    'osaan', 'voin', 'minun', 'sinun', 'hänen', 'meidän', 'tämä', 'nämä', 'ollut', 'menee',
    'mitään', 'ei mitään', 'antaa', 'mennään', 'heti', 'no', 'joo', 'eiku', 'kuule',
  ].map((w) => [w, 3]).concat([
    'on', 'me', 'te', 'he', 'se', 'ne', 'ja', 'tai', 'kun', 'jo', 'hyvä', 'tuo', 'nuo', 'oli',
    'tuli', 'tulla', 'mene', 'tule', 'on',
  ].map((w) => [w, 1])))),
});
// Diacritic jackpot rules — a run of these glyphs is near-proof of its
// language regardless of words (loanwords never carry them): ąęłśżźć (pl),
// őű (hu — unique in Europe), ğşı (tr), đơưă (vi), ñ (es), ãõç (pt),
// äöüß (de), åøæ (da/no), řěů (cs), āēģīņļšžč (lv), ąčęėšųūž (lt), õ (et).
const LATIN_DIACRITICS = Object.freeze({
  pl: /[ąćęłńśźż]/g, hu: /[őű]/g, tr: /[ğşı]/g, vi: /[ơưăđ]/g, es: /ñ/g,
  pt: /[ãõ]/g, de: /[äöüß]/g, cs: /[řěůťďň]/g, da: /[æø]/g, no: /[æø]/g,
  ro: /[ășțâ]/g, lv: /[ģīņļšžč]/g, lt: /[ąčęėšųūž]/g, et: /õ/g, sk: /[ĺľŕťž]/g,
  sl: /[čšž]/g, hr: /[čćžđš]/g, bs: /[čćžđš]/g, sq: /[ëç]/g, tl: /[ñ]/g, is: /[þðæö]/g,
  sv: /å/g, fi: /å/g, ca: /ç/g, fr: /ç/g, eu: /[ñ]/g, tr2: null,
});
// Token census → per-language scores. Returns null when the sample carries
// too little conversational text to judge (short files, music cues, credits).
const LATIN_TOKEN_RE = /[a-zà-öø-ÿā-žă-șą-žğışőűþðæ]+(?:'[a-zà-öø-ÿā-žă-șą-žğışőűþðæ]+)?/g;
export function detectLatinLanguage(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  const counts = new Map();
  let tokens = 0;
  for (const m of s.matchAll(LATIN_TOKEN_RE)) {
    const w = m[0];
    tokens++;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  if (tokens < 60) return null;            // not enough dialogue to judge
  const scores = {};
  for (const [lang, prof] of Object.entries(LATIN_PROFILES)) {
    let score = 0, hits = 0;
    for (const [w, wt] of Object.entries(prof)) {
      const c = counts.get(w);
      if (c) { score += Math.min(c, 10) * wt; hits++; }
    }
    if (hits >= 4) scores[lang] = score;   // ≥4 distinct profile words fired
  }
  // Diacritic boosters: every 3 occurrences ≈ one distinctive word (×3).
  for (const [lang, re] of Object.entries(LATIN_DIACRITICS)) {
    if (!re) continue;
    const m = s.match(re);
    if (m && m.length >= 3) scores[lang] = (scores[lang] || 0) + Math.min(m.length, 40);
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || !ranked[0][1]) return null;
  return { best: ranked[0][0], score: ranked[0][1], scores, tokens };
}
// Family mapping: detection lands on the BASE code; claims in the same
// family never flip (es-419↔es, pt-br↔pt — regional variants of one
// language are not mislabels).
const LATIN_FAMILY_BASE = Object.freeze({ es: 'es', 'es-419': 'es', pt: 'pt', 'pt-br': 'pt' });
// pt-family refinement: BR markers (você/tá/né/gente class — measured in the
// profile above) vs the tu-form of European Portuguese in the sample.
const PT_BR_MARKERS = /\b(vocês?|tá|tô|né|gente|cadê|brigado|valeu|obrigad[oa]|a gente|tá bom)\b/gi;
function ptFamilyTarget(sample) {
  const br = (String(sample || '').match(PT_BR_MARKERS) || []).length;
  return br >= 2 ? 'pt-br' : 'pt';
}
// Verdict overlay for Latin-script claims: run the word census, relabel to
// the winner ONLY when it is decisive — winner ≥ minScore AND ≥2.2× the
// claimed language's score AND ≥14 points clear of it. Never drops (the
// owner doctrine from Task 315 stands: relabeled tracks keep shipping under
// their true name). Languages without profiles cannot win.
const LATIN_FLIP_MIN_SCORE = 24;
function latinVerdictFor(claimed, sampleText) {
  const det = detectLatinLanguage(sampleText);
  if (!det) return null;
  const claimedBase = LATIN_FAMILY_BASE[String(claimed || '').toLowerCase()] || String(claimed || '').toLowerCase();
  const claimedScore = det.scores[claimedBase] || 0;
  let best = det.best, bestScore = det.score;
  if (!best || bestScore < LATIN_FLIP_MIN_SCORE) return null;
  if (best === claimedBase) return null;                       // claim confirmed
  if (claimedScore > 0 && !(bestScore >= claimedScore * 2.2 && bestScore >= claimedScore + 14)) return null;
  // pt-family refinement: the winner code lands on pt or pt-br by markers.
  if (best === 'pt') best = ptFamilyTarget(sampleText);
  if (LATIN_FAMILY_BASE[best] === claimedBase) return null;    // same family (es-419/es, pt-br/pt)
  return { relabel: best };
}
// Verdict for ONE candidate against its claimed language:
//   { keep: true, relabel?: code } | { keep: false, why }
// langSet (wanted languages) steers FAMILY relabels to a selected member
// (e.g. secondary=ar) and the family head is the fallback: Task 315 measured
// natsuki shipping 9 Arabic-script + 1 Devanagari + 2 Han files inside its
// 'en' bucket (Obsession tt37287335 — the user's screenshots: track labeled
// English rendering Arabic). Arabic script is shared by ar/fa/ur/ps — not
// uniquely decodable — and the old r20 drop starved the dual engine of its
// secondary candidates ("still no dual subtitles"): an honest label always
// beats both the lie and the silent removal.
function verdictForCandidate(claimed, sampleText, langSet = null) {
  const det = detectSubLanguage(sampleText);
  if (!det) return { keep: true };                       // no evidence → keep
  const okScripts = scriptFamilyOfClaimed(claimed) || [];
  if (det.code) {
    if (det.code === String(claimed || '').toLowerCase()) return { keep: true };
    // unique-script content — the claim is provable either way
    const detFam = det.code === 'ja' ? 'ja' : det.code;
    if (okScripts.includes(detFam) || (det.code === 'ja' && okScripts.includes('han'))) return { keep: true };
    return { keep: true, relabel: det.code };            // RELABEL to the detected truth
  }
  if (det.family) {
    if (okScripts.includes(det.family)) return { keep: true };
    // Task 315: family detections RELABEL — to the wanted family member when
    // one is selected (feeds the dual engine its real secondary candidates),
    // else to the family head. Never drop: these files already shipped under
    // a false "English" claim, so honest relabeling must not silently remove
    // a track the user was watching (the user ask: "showing english label but
    // showing arabic subtitle language — fix it to show real name"). The head
    // is a documented approximation (ar for the arabic family, ru for
    // cyrillic, zh for Han, hi for Devanagari) — strictly more honest than
    // the claim it corrects.
    const members = SCRIPT_FAMILY_CODES[det.family] || [];
    const target = (langSet && members.find((m) => langSet.has(m))) || members[0];
    if (target) return { keep: true, relabel: target };
    return { keep: false, why: `claimed ${claimed} but content is ${det.family}-script` };
  }
  if (det.latin) {
    // Task 317: Latin-vs-Latin discrimination FIRST — the script census can
    // never disprove a Latin claim (en/es/pt/… share the alphabet), but the
    // user's picker was full of exactly that class (Portuguese/Spanish cues
    // under "English" labels, img_5241/5242). The word census relabels only
    // on a decisive margin; conservative by construction (see
    // latinVerdictFor) and never drops.
    const lv = latinVerdictFor(claimed, sampleText);
    if (lv?.relabel && SUB_LANG_BY_CODE[lv.relabel]) return { keep: true, relabel: lv.relabel };
    if (!okScripts.length || okScripts.includes('latin')) return { keep: true };
    return { keep: false, why: `claimed ${claimed} but content is Latin script` };
  }
  return { keep: true };
}
// Task 320: content-clone fingerprint — normalize the cue text (strip SRT/VTT
// timing lines, cue indices, markup, whitespace, punctuation) and hash what
// remains together with the file size bucket. Two release copies of the SAME
// subtitle hash identically even when their timestamps/cue-splitting differ;
// genuinely different translations/syncs never collide (different words).
function contentFingerprint(sampleText, byteLen) {
  try {
    const text = String(sampleText || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((line) => {
        const t = line.trim();
        if (!t) return false;
        if (/^\d+$/.test(t)) return false;                       // SRT cue index
        if (/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}(:\d{2})?[.,]\d{1,3}$/.test(t)) return false; // timing
        if (/^(WEBVTT|NOTE|STYLE)\b/i.test(t)) return false;     // VTT headers
        return true;
      })
      .join('\n')
      .toLowerCase()
      .replace(/<[^>]+>/g, '')                                   // markup
      .replace(/\{[^}]*\}/g, '')                                 // ASS/SSA tags
      .replace(/[\s\p{P}\p{S}]+/gu, ' ')                          // punct/space jitter
      .trim();
    return `f:${byteLen}:${crypto.createHash('sha1').update(text).digest('hex').slice(0, 20)}`;
  } catch { return null; }
}

// Bounded probe-and-verify pass for a searcher's candidate list. Probes the
// leading candidates per SELECTED language (top N each, overall cap), reads
// a text sample, relabels unique-script detections into their true language
// (when that language is wanted) and drops definitively-wrong claims. The
// verdicts ride the caller's search cache (6h) so probes never repeat.
const LANG_VERIFY_PROBE_TIMEOUT_MS = 6000;
// Task 315 budget + coverage shape. The r20 pass probed perLang=2/max=6
// SERIALLY — with natsuki returning 100+ rows per title, 97% of candidates
// shipped unverified and 12 Arabic/Devanagari/Han files reached the picker
// labeled "English" (the user's img_5237/5238 report). The pass is now
// concurrent with a hard wall-clock budget: the inline call keeps the
// /stream card path fast, and the orchestrator re-runs it fire-and-forget
// over whoever the wall left behind, upgrading the cached set in place.
const SUB_VERIFY_INLINE_BUDGET_MS = 4500;
const SUB_VERIFY_BACKGROUND_BUDGET_MS = 30000;
// Task 320: the drain loop's pass cap — 3 × 30s ≈ 90s worst case (plus 4s
// pauses when a whole pass reads nothing). Prod-measured bucket sizes:
// Barbie 326 candidates / Inception 142 / Shawshank 142 — a single 30s pass
// at concurrency 10 with 6s timeouts reads ~40-60, leaving a permanent
// claimed-forever tail; three passes read ~120-180, which covers every
// measured bucket. The route serves max-age=75 while unverified remain, so
// the picker refetches INSIDE the drain window and picks up each pass's
// upgraded set.
const SUB_VERIFY_DRAIN_MAX_PASSES = 3;
const SUB_VERIFY_CONCURRENCY = 10;
const SUB_VERIFY_PER_LANG = 200;  // Task 315 fix6: the 60 cap amputated the inline pass at 60/lang — the mislabels lived at positions 61-107 and shipped claimed in the first response; the wall-clock budget is the real bound
const SUB_VERIFY_MAX = 200;
// Full-capability pass: { verified, unprobed, relabeledCodes }.
async function verifyCandidatesDetailed(fetcher, ctx, cands, langSet, log, { perLang = SUB_VERIFY_PER_LANG, max = SUB_VERIFY_MAX, headers = {}, headersFor = null, budgetMs = SUB_VERIFY_INLINE_BUDGET_MS, concurrency = SUB_VERIFY_CONCURRENCY, probeTimeoutMs = LANG_VERIFY_PROBE_TIMEOUT_MS } = {}) {
  if (!cands.length) return { verified: [], unprobed: [], relabeledCodes: new Set() };
  const perLangCount = {};
  const toProbe = [];
  for (const c of cands) {
    perLangCount[c.langCode] = (perLangCount[c.langCode] || 0) + 1;
    if (perLangCount[c.langCode] <= perLang && toProbe.length < max) toProbe.push(c);
  }
  const verdicts = new Map();
  const relabeledCodes = new Set();
  const throttledSet = new Set();
  // Task 320: content fingerprints — hash of each probed file's decoded
  // head+mid sample, keyed by candidate. Upstream en buckets carry the SAME
  // file re-listed per release (prod-measured: Barbie 253 en-claimed tracks
  // collapsing to a handful of distinct contents — the picker rendered a
  // 150+-row wall of identical "English (PhoeniX)" entries that buried every
  // other language, the user's img_5241/5242/5244/5245 report). The probe
  // already downloads the sample, so the fingerprint is free here.
  const fingerprints = new Map();
  let probed = 0;
  const t0 = Date.now();
  const runOne = async (c) => {
    try {
      // r22 security-audit run-1 (ssrf-unguarded-lang-verify, sink guard):
      // never probe a URL that is not a public http(s) target. Refs are
      // server-minted, but the probe must not become an SSRF primitive even
      // if a searcher upstream lies; non-public refs keep (no drop on a
      // guard miss — the downloader's own allowlist still gates delivery).
      let probeUrl;
      try { probeUrl = new URL(c.ref.u); } catch { verdicts.set(c, { keep: true }); return; }
      if (!isPublicHttpUrl(probeUrl)) { verdicts.set(c, { keep: true }); return; }
      // Task 635e — RANGE PROBE (64KB). The probe only ever reads the head 16KB
      // + mid 16KB samples (decodeSubtitleText slices below), but the fetch
      // downloaded the FULL file — for a 300-candidate background drain that
      // was tens of MB per pass flowing through the loop (concat + decode +
      // alloc), and the drain of round N overlapped round N+1: the 1.9.448
      // phase telemetry measured 10-23s engine walls with activeProbes=0-1
      // and only the round's own routes in flight — the drain WAS the churn.
      // bytes=0-65535 cuts the per-probe bytes ~20-50x on every server that
      // honors Range; servers that answer 200+full body are no worse than
      // before. 416 (Range Not Satisfiable) on a 0-start range = the file
      // declares itself empty → honest stub drop, same class as <512B.
      const probeHeaders = { 'User-Agent': UA_PHOENIX, Accept: 'text/vtt,text/plain,*/*', ...(headersFor ? (headersFor(c) || {}) : {}), ...headers, Range: 'bytes=0-65535' };
      let r = await fetcher.fetchWithTimeout(ctx, probeUrl, {
        timeout: probeTimeoutMs,
        headers: probeHeaders,
      });
      // Task 315 prod finding: probing a 100+-row bucket at concurrency 10
      // trips the provider's own throttle on SOME files (natsuki 403s a few
      // mid-burst) — a throttle is NOT content evidence, but the old
      // keep-on-error verdict pinned the false claim in the 6h cache. Retry
      // once past the throttle window; if it still refuses, mark the verdict
      // `throttled` so the candidate rides the background re-probe instead
      // of being treated as verified-keep.
      // Task 631: the retry is BUDGET-AWARE — the old unconditional
      // 700ms pause + full-length second probe overran the wave's wall by
      // up to ~12s (the "first wave" shipped at 19s). When the wall has no
      // room for the retry, skip it: the candidate stays inconclusive and
      // the background drain re-probes it exactly as before.
      if ([403, 429, 500, 502, 503, 504].includes(r.status) && Date.now() - t0 < budgetMs) {
        await new Promise((res) => setTimeout(res, 700));
        try { r = await fetcher.fetchWithTimeout(ctx, probeUrl, { timeout: probeTimeoutMs, headers: probeHeaders }); } catch { /* retry flake → fall through with the first status */ }
      }
      if (r.status !== 200 && r.status !== 206) {
        // 404/410 = definitive file-gone evidence (unlike throttles) — the
        // track can never materialize, so shipping it only renders a dead
        // picker row (Task 315 fix7: prod measured a 404 file shipping as a
        // claimed track and dying at every materialization).
        // Task 635e: 416 on a bytes=0- range = the file declares itself
        // empty — the honest stub class (same as the <512B check below).
        if (r.status === 404 || r.status === 410) { verdicts.set(c, { keep: false, why: 'file gone ' + r.status }); return; }
        if (r.status === 416) { verdicts.set(c, { keep: false, why: 'empty range 416' }); return; }
        verdicts.set(c, [403, 429, 500, 502, 503, 504].includes(r.status) ? { keep: true, throttled: true, why: 'probe http ' + r.status } : { keep: true, why: 'probe http ' + r.status });
        return;
      }
      const buf = Buffer.isBuffer(r.data) ? r.data : Buffer.from(String(r.data || ''), 'utf8');
      if (buf.length < 512) { verdicts.set(c, { keep: false, why: `stub file ${buf.length}B` }); return; }
      // Task 317: an HTML payload is definitive not-a-subtitle evidence —
      // CDNs soft-error (200 + "502" @font-face page), and that natsuki page
      // SHIPPED to the player as a live track (measured on prod, 216KB of
      // CSS). Real VTT/SRT cue text never contains these markers.
      // Task 636: SAMI exemption — a SAMI file legitimately carries
      // <HEAD>/<BODY> markup (natsuki serves SAMI on .srt URLs); without the
      // exemption a SAMI header shorter than this window would be rejected
      // as an error page and its row 404 at materialization.
      const head1024 = buf.slice(0, 1024).toString('utf8').replace(/^\uFEFF/, '');
      if (!looksLikeSami(head1024) && /(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|@font-face|window\.location\s*=)/i.test(head1024)) {
        verdicts.set(c, { keep: false, why: 'html error page' });
        return;
      }
      // Head + mid samples: headers are Latin in every format; the mid slice
      // guards against anything front-loaded that the head could miss.
      // Task 317: samples decode through decodeSubtitleText (BOM/UTF-16/
      // latin1-aware) — a CP1252 Spanish file probed as raw utf8 loses ñ/á
      // and the word census cannot see them.
      const head = decodeSubtitleText(buf.slice(0, 16384));
      const midStart = Math.min(buf.length, Math.floor(buf.length * 0.3));
      const mid = decodeSubtitleText(buf.slice(midStart, midStart + 16384));
      verdicts.set(c, verdictForCandidate(c.langCode, `${head}\n${mid}`, langSet));
      // Task 320: content fingerprint from the SAME samples the census read
      // (cue-text normalized: timestamps/formatting jitter between release
      // copies must not split clones into "distinct variants").
      fingerprints.set(c, contentFingerprint(`${head}\n${mid}`, buf.length));
    } catch { verdicts.set(c, { keep: true, throttled: true, why: 'probe error' }); }  // timeout/abort/flake = inconclusive, not content evidence → ship claimed + ride the bg re-probe (Task 315 fix4: the old keep pinned 4s-timeout files' false claims in the 6h cache — measured 6-7 mislabeled survivors on prod)
  };
  const queue = [...toProbe];
  const worker = async () => {
    while (queue.length) {
      if (Date.now() - t0 > budgetMs) return;              // budget wall — the rest stay unprobed
      const c = queue.shift();
      probed++;
      await runOne(c);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker));
  const out = [];
  let relabeled = 0, dropped = 0;
  for (const c of cands) {
    const v = verdicts.get(c);
    if (!v) { out.push(c); continue; }                     // unprobed tail — unchanged
    if (!v.keep) { dropped++; continue; }
    if (v.relabel && v.relabel !== c.langCode) {
      const next = SUB_LANG_BY_CODE[v.relabel];
      if (next) {
        relabeled++;
        relabeledCodes.add(v.relabel);
        // Task 315 owner-doctrine: relabeled candidates KEEP SHIPPING under
        // their true label even when the true language was never selected —
        // the file already shipped under a false claim, so honest relabeling
        // must not silently remove a track the user was watching (the
        // Obsession Arabic track lived inside the 'en' bucket exactly so).
        out.push({ ...c, langCode: v.relabel, langName: next.name, ref: { ...c.ref, l: v.relabel } });
        continue;
      }
    }
    out.push(c);
  }
  if (relabeled || dropped) log(`lang-verify: ${probed} probed → ${relabeled} relabeled, ${dropped} dropped${cands.length - probed > 0 ? `, ${cands.length - probed} unprobed` : ''}`);
  // Unprobed + THROTTLED candidates both ride the background re-probe: an
  // inconclusive probe is not evidence, and the rebuild's leftSet semantics
  // replace them with the bg verdicts (the inline response still ships them
  // under their claimed label — never a silent loss, only a deferred truth).
  const unprobed = cands.filter((c) => !verdicts.has(c) || verdicts.get(c)?.throttled);
  for (const c of unprobed) if (verdicts.get(c)?.throttled) throttledSet.add(c);
  return { verified: out, unprobed, relabeledCodes, throttledSet, fingerprints };
}
// Bounded verify pass returning just the verified list (test hook contract).
async function verifyCandidateLanguages(fetcher, ctx, cands, langSet, log, opts = {}) {
  const r = await verifyCandidatesDetailed(fetcher, ctx, cands, langSet, log, opts);
  return r.verified;
}
// Test hooks (task285r20_unit / task285r22_unit): the verify pass is
// exercised directly and must keep returning the candidate ARRAY.
export const __verifyForTest = verifyCandidateLanguages;
export const __verifyDetailedForTest = verifyCandidatesDetailed;
// Task 632: parse-worker test hooks — the worker path, the sync fallback and
// the worker handle itself (for loop-lag measurement + lifecycle tests).
export const __bytesToVttForTest = bytesToVtt;
export const __bytesToVttSyncForTest = bytesToVttSync;
export const __parseWorkerStateForTest = () => ({ broken: parseWorkerBroken, alive: !!parseWorker, pending: parseWorkerPending.size });
// Task 317 test hooks: the Latin-vs-Latin discriminator + HTML sniff contract.
export const __latinForTest = { detectLatinLanguage, latinVerdictFor, verdictForCandidate };
// (graniteFileHealthy retired in Task 285 r20 — the verify pass covers the
// stub-file class (512B admission) AND content-language verification in the
// same bounded probe pass; Task 315 moved the call to the orchestrator so
// EVERY provider's candidates get it, not just granite/natsuki.)

async function searchGranite(fetcher, ctx, q, log) {
  const tmdbId = Number(q.tmdbId);
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return []; // granite is tmdb-keyed
  const path = q.type === 'tv'
    ? `${GRANITE_API}/tv/${tmdbId}/${Number(q.season) || 1}/${Number(q.episode) || 1}`
    : `${GRANITE_API}/movie/${tmdbId}`;
  try {
    const r = await fget(fetcher, ctx, path, { headers: { 'User-Agent': UA_PHOENIX, Accept: 'application/json' } });
    if (r.status !== 200) { log(`granite HTTP ${r.status}`); return []; }
    let j;
    try { j = JSON.parse(r.body); } catch { log('granite: bad JSON'); return []; }
    if (!Array.isArray(j)) { log('granite: non-array payload'); return []; }
    const out = [];
    const seen = new Set();
    for (const item of j) {
      if (!item || typeof item.label !== 'string' || typeof item.file !== 'string' || !item.file) continue;
      const parts = graniteLabelParts(item.label);
      if (!parts || !parts.code) continue;
      if (!q.langSet.has(parts.code)) continue; // selected languages only
      // A label maps to ONE language code; distinct site variants ("Arabic2")
      // legitimately coexist (Task 278 doctrine: alternates one tap away) —
      // dedupe only exact repeats (same code+variant+file).
      const dedupeKey = `${parts.code}|${parts.variant}|${item.file}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      try {
        const u = new URL(item.file);
        if (u.protocol !== 'https:' || !GRANITE_FILE_HOST_RE.test(u.hostname)) continue;
      } catch { continue; }
      out.push({
        provider: 'granite',
        langCode: parts.code,
        langName: SUB_LANG_BY_CODE[parts.code]?.name || parts.base,
        release: '',
        hi: parts.hi,
        machineTranslated: false,
        foreignOnly: false,
        ref: { p: 'granite', u: String(item.file), l: parts.code },
      });
    }
    if (!out.length) { log('granite: 0 candidates for selected languages'); return []; }
    // r17.1 DEAD-FILE PROBE + r20 CONTENT-LANGUAGE VERIFY — Task 315: both
    // concerns moved to the ORCHESTRATOR-level verify pass (verifyCandidates
    // Detailed in fetchProviderSubtitles) so granite, natsuki, subtitlecat
    // AND osub candidates all get the same bounded probe (stub-file drop +
    // content-language relabel/drop) in ONE concurrent pass with a wall-clock
    // budget. Verdicts still ride the search cache (6h rich / 10min poor).
    return out;
  } catch (e) { log(`granite fail: ${e?.message || e}`); return []; }
}

// ─── Task 285 r18: the FULL keyless layer ────────────────────────────────
// User order: "include this the keyless layers (granite/natsuki/subtitlecat
// scrapers + anonymous OpenSubtitles … set unlimited subtitles per languages
// for all languages for this keyless subtitles as well". All four ride EVERY
// search (keyed or not); each is live-verified 2026-10-17:
//   granite       sub.vdrk.site   (r17)  — tmdb-keyed, VTT, cache.vdrk.site
//   natsuki       natsuki.hls.lol — imdb-keyed, SRT, Origin/Referer gated
//                 (atlantic.st), per-episode TV path, wrong-content guard
//   subtitlecat   subtitlecat.com — title-keyed SRT, machine-translation
//                 pages demoted, episode-matched TV queries
//   opensubtitles api.opensubtitles.org/xml-rpc — anonymous LogIn
//                 ('PhoeniXStremio v1.0' UA), imdb+language search,
//                 DownloadSubtitles materialization (base64+gzip decoded
//                 server-side; the dl.opensubtitles.org direct URLs are
//                 CF-challenged for players — Task 201 measurement).

const NATSUKI_API = 'https://natsuki.hls.lol/subs';
const ATLANTIC_ORIGIN = 'https://atlantic.st';
const SUBTITLECAT_BASE = 'https://subtitlecat.com';
const KEYLESS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const KEYLESS_TIMEOUT_MS = 5000;

// natsuki name→code — the retired layer's LANG_MAP heritage (site rows carry
// English names / short codes). Unmapped → null (dropped, never a raw-code
// track — the graniteLabelParts doctrine).
const NATSUKI_LANG_MAP = {
  english: 'en', french: 'fr', spanish: 'es', 'spanish (latin america)': 'es-419',
  german: 'de', italian: 'it', portuguese: 'pt', 'portuguese (brazil)': 'pt-br',
  brazilian: 'pt-br', dutch: 'nl', russian: 'ru', japanese: 'ja', korean: 'ko',
  chinese: 'zh', arabic: 'ar', hindi: 'hi', turkish: 'tr', polish: 'pl',
  swedish: 'sv', norwegian: 'no', danish: 'da', finnish: 'fi', greek: 'el',
  hebrew: 'he', thai: 'th', vietnamese: 'vi', indonesian: 'id', czech: 'cs',
  hungarian: 'hu', romanian: 'ro', ukrainian: 'uk', bulgarian: 'bg',
  croatian: 'hr', serbian: 'sr', slovak: 'sk', slovenian: 'sl', farsi: 'fa',
  persian: 'fa', bengali: 'bn', tamil: 'ta', telugu: 'te', malayalam: 'ml',
  kannada: 'kn', marathi: 'mr', punjabi: 'pa', urdu: 'ur', nepali: 'ne',
  sinhala: 'si', malay: 'ms', tagalog: 'tl', filipino: 'tl', khmer: 'km',
  burmese: 'my', georgian: 'ka', armenian: 'hy', azerbaijani: 'az',
  kazakh: 'kk', uzbek: 'uz', estonian: 'et', latvian: 'lv', lithuanian: 'lt',
  icelandic: 'is', macedonian: 'mk', albanian: 'sq', bosnian: 'bs',
  catalan: 'ca', basque: 'eu', galician: 'gl', afrikaans: 'af', swahili: 'sw',
  amharic: 'am', belarusian: 'be', mongolian: 'mn', welsh: 'cy', irish: 'ga',
};
function natsukiLangCode(name) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return null;
  if (NATSUKI_LANG_MAP[s]) return NATSUKI_LANG_MAP[s];
  if (SUB_LANG_BY_CODE[s]) return s;
  const base = s.replace(/\s*\(hi\)$/i, '').trim();
  return NATSUKI_LANG_MAP[base] || (SUB_LANG_BY_CODE[base] ? base : null);
}

async function searchNatsuki(fetcher, ctx, q, log) {
  const imdbId = q.imdbId;
  if (!imdbId) return []; // the live site answers imdb-keyed queries (tmdb-keyed measured empty 2026-10-17)
  const qs = new URLSearchParams({ imdbId });
  if (q.type === 'tv') { qs.set('season', String(q.season || 1)); qs.set('episode', String(q.episode || 1)); }
  try {
    const r = await fget(fetcher, ctx, `${NATSUKI_API}?${qs.toString()}`, {
      headers: {
        'User-Agent': KEYLESS_UA,
        'Origin': ATLANTIC_ORIGIN,
        'Referer': `${ATLANTIC_ORIGIN}/`,
        'Accept': 'application/json',
      },
      timeoutMs: KEYLESS_TIMEOUT_MS,
    });
    if (r.status !== 200) { log(`natsuki HTTP ${r.status}`); return []; }
    let j;
    try { j = JSON.parse(r.body); } catch { log('natsuki: bad JSON'); return []; }
    // Task 62 wrong-content guard (retired layer, kept): the SERIES path once
    // answered with an arbitrary cached title echoing a DIFFERENT imdbId —
    // shipping it would put another show's timing on every card.
    if (j?.imdbId && String(j.imdbId).toLowerCase() !== String(imdbId).toLowerCase()) {
      log(`natsuki wrong-content (asked ${imdbId}, got ${j.imdbId}) — dropped`);
      return [];
    }
    const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
    const out = [];
    const seen = new Set();
    for (const s of rows) {
      if (!s || typeof s.url !== 'string' || !s.url) continue;
      // Task 285 r20 (user: "arabic, korean subtitles but labeled as english"):
      // MEASURED live on Mutiny (tt32338669) — the site's `langCode` field is
      // DIRTY: rows carry langCode 'en' with an honest `language` NAME of
      // Arabic/Korean/Portuguese/Spanish/Slovenian/Vietnamese (6 of the 11
      // 'en' rows). Trusting langCode first mislabeled every such file
      // "English (natsuki)" — the exact all-English picker the user screenshotted
      // — and starved the dual engine of real secondary-language candidates
      // (byLang.get('ko') stayed empty → "still no dual subtitles").
      // The `language` NAME field is honest on the same rows → try it FIRST;
      // fall back to langCode for rows with a dirty/absent name ('He' → langCode 'he').
      const code = natsukiLangCode(s.language) || natsukiLangCode(s.langCode);
      if (!code || !q.langSet.has(code)) continue;
      // Task 57: the API still returns file URLs on the DEAD
      // natsuki.maybeoneday.ch domain; same files live on natsuki.hls.lol.
      const fileUrl = s.url.replace(/^https?:\/\/natsuki\.maybeoneday\.ch/i, 'https://natsuki.hls.lol');
      // r22 security-audit run-1 (needs_validation → fixed regardless:
      // ssrf-unguarded-lang-verify): the lang-verify probe fetched s.url with
      // NO validation of any kind — the upstream response could point probes
      // at loopback/RFC1918/metadata (Fetcher checks redirect hops only).
      // Granite validates at ref creation (https + host regex) — natsuki now
      // does too, with the SAME host family the downloader's assertAllowedUrl
      // enforces (non-conforming rows would 404 at download anyway).
      let fu;
      try { fu = new URL(fileUrl); } catch { continue; }
      if (fu.protocol !== 'https:' || !ALLOWED_HOSTS.natsuki.test(fu.hostname)) continue;
      const dedupeKey = `${code}|${fileUrl}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        provider: 'natsuki',
        langCode: code,
        langName: SUB_LANG_BY_CODE[code]?.name || String(s.language || code),
        release: '',
        hi: Boolean(s.hearingImpaired),
        machineTranslated: false,
        foreignOnly: false,
        ref: { p: 'natsuki', u: fileUrl, l: code },
      });
    }
    if (!out.length) log(`natsuki: 0 candidates for selected languages (${rows.length} rows)`);
    // Task 285 r20: content-language verify — Task 315 moved the probe to the
    // orchestrator-level pass (covers subtitlecat/osub too). The probe rides
    // per-provider headers (PROBE_HEADERS_BY_PROVIDER carries the atlantic.st
    // Origin/Referer this file's downloads are gated on).
    return out;
  } catch (e) { log(`natsuki fail: ${e?.message || e}`); return []; }
}

// ─── subtitlecat.com (the retired Task 111 layer) ─────────────────────────
// Title-keyed SRT site with per-language direct downloads. Needs a clean
// TITLE (not an id) — resolved from TMDB (cached in tmdb.js) then searched
// with the same normalization the retired layer measured.

const SUBCAT_LANG_NAMES = {
  en: 'English', fr: 'French', es: 'Spanish', de: 'German', it: 'Italian',
  pt: 'Portuguese', nl: 'Dutch', ru: 'Russian', ja: 'Japanese', ko: 'Korean',
  zh: 'Chinese', ar: 'Arabic', hi: 'Hindi', tr: 'Turkish', pl: 'Polish',
  sv: 'Swedish', no: 'Norwegian', da: 'Danish', fi: 'Finnish', el: 'Greek',
  he: 'Hebrew', iw: 'Hebrew', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian',
  cs: 'Czech', hu: 'Hungarian', ro: 'Romanian', uk: 'Ukrainian', bg: 'Bulgarian',
  hr: 'Croatian', sr: 'Serbian', sk: 'Slovak', sl: 'Slovenian', et: 'Estonian',
  lv: 'Latvian', lt: 'Lithuanian', fa: 'Farsi', bn: 'Bengali', ta: 'Tamil',
  te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', mr: 'Marathi', pa: 'Punjabi',
  ms: 'Malay', tl: 'Tagalog', ur: 'Urdu', ka: 'Georgian', hy: 'Armenian',
  az: 'Azerbaijani', kk: 'Kazakh', uz: 'Uzbek', ne: 'Nepali', si: 'Sinhala',
  my: 'Burmese', km: 'Khmer', lo: 'Lao', sw: 'Swahili', af: 'Afrikaans',
  sq: 'Albanian', be: 'Belarusian', mk: 'Macedonian', mt: 'Maltese',
  is: 'Icelandic', ga: 'Irish', cy: 'Welsh', eu: 'Basque', gl: 'Galician',
  ca: 'Catalan', bs: 'Bosnian', am: 'Amharic', so: 'Somali', ps: 'Pashto',
  sd: 'Sindhi', as: 'Assamese', or: 'Odia', gu: 'Gujarati', mn: 'Mongolian',
  la: 'Latin', eo: 'Esperanto', lb: 'Luxembourgish', fo: 'Faroese', yi: 'Yiddish',
  'pt-br': 'Portuguese (Brazil)', 'zh-cn': 'Chinese (Simplified)',
  'zh-tw': 'Chinese (Traditional)', 'pt-pt': 'Portuguese', 'es-mx': 'Spanish (Latin America)',
  'fr-ca': 'French (Canada)', 'en-us': 'English', 'en-gb': 'English',
};
const subcatNormTitle = (s) => String(s || '')
  .replace(/\.(srt|html?)$/i, '')
  .toLowerCase()
  // Dots fold to spaces: subtitlecat names releases "Game.of.Thrones.S01E01"
  // while the TMDB title (the search query side) carries spaces — without
  // the fold the title-similarity gate silently empties every multi-word hit.
  .replace(/[_\-+()\[\].]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const pad2 = (n) => String(n || 1).padStart(2, '0');

const subcatTitleCache = new Map(); // tmdbKey → { name, year }
async function subcatTitleFor(fetcher, ctx, q, log) {
  const tmdbId = Number(q.tmdbId);
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) return null;
  const isTv = q.type === 'tv';
  const ck = `${isTv ? 'tv' : 'movie'}:${tmdbId}`;
  const hit = subcatTitleCache.get(ck);
  if (hit) return hit;
  try {
    const { getTmdbNameAndYear } = await import('./tmdb.js');
    const [name, year] = await getTmdbNameAndYear(fetcher, ctx, isTv ? { id: tmdbId, season: Number(q.season) || 1 } : { id: tmdbId }, 'en');
    const value = name ? { name: String(name), year: Number(year) || 0 } : null;
    if (subcatTitleCache.size > 300) subcatTitleCache.clear();
    subcatTitleCache.set(ck, value);
    return value;
  } catch (e) { log(`subcat title fail: ${e?.message || e}`); return null; }
}

async function searchSubtitleCat(fetcher, ctx, q, log) {
  const t = await subcatTitleFor(fetcher, ctx, q, log);
  if (!t?.name) return [];
  const isTv = q.type === 'tv';
  const name = t.name.trim().replace(/[:'’!,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) return [];
  const queries = isTv
    ? [`${name} S${pad2(q.season)}E${pad2(q.episode)}`, name]
    : [`${name}${t.year ? ` ${t.year}` : ''}`];
  const normName = subcatNormTitle(name);
  const epTag = `s${pad2(q.season)}e${pad2(q.episode)}`;

  for (const query of queries.slice(0, 2)) {
    try {
      const searchUrl = `${SUBTITLECAT_BASE}/index.php?search=${encodeURIComponent(query.slice(0, 60))}`;
      const r = await fget(fetcher, ctx, searchUrl, { headers: { 'User-Agent': KEYLESS_UA, Accept: 'text/html' }, timeoutMs: KEYLESS_TIMEOUT_MS });
      if (r.status !== 200 || typeof r.body !== 'string' || r.body.length < 500) continue;

      // Result rows: href="subs/<id>/<name>.html" — RELATIVE without a
      // leading slash (retired-layer measurement; absolute forms tolerated).
      const rows = [];
      const seenHref = new Set();
      const re = /href="([^"]*subs\/[^"]+\.html)"/g;
      let m;
      while ((m = re.exec(r.body)) !== null) {
        let href = m[1].replace(/&amp;/g, '&');
        // run-8 security-audit fix (informational subtitlecat-crawl-unpinned-hrefs):
        // absolute hrefs were fetched off-host as-is during the detail-page
        // crawl — the only provider layer without a host pin (granite/natsuki
        // pin at ref creation). A poisoned subtitlecat page could force up to
        // 2 off-host public fetches per round through our egress. Pin the
        // crawl stage to the provider's own host like every sibling layer;
        // non-subtitlecat absolute hrefs are ignored.
        if (href.startsWith('http')) {
          try { if (new URL(href).hostname.replace(/^www\./, '') !== 'subtitlecat.com') continue; } catch { continue; }
        }
        else if (href.startsWith('/')) href = SUBTITLECAT_BASE + href;
        else href = `${SUBTITLECAT_BASE}/${href}`;
        if (seenHref.has(href)) continue;
        seenHref.add(href);
        const pageName = decodeURIComponent(href.split('/').pop().replace(/\.html$/i, ''));
        rows.push({ href, pageName });
      }

      // Title-similarity gate (wrong-content protection) + machine-translation
      // demotion (Task 143): "translate…" pages rank LAST when real pages exist
      // (applied whenever ANY human page exists — a lone real page next to MT
      // noise must still win).
      // Task 285 r20: measured leak on Mutiny (tt32338669) — the page
      // "The.Bus.A.French.Football.Mutiny.2026.FRENCH.NF.WEB-DL…" passed the
      // bare `.includes(normName)` gate (its tail contains "mutiny 2026") and
      // shipped ANOTHER MOVIE's French subs as "English (subtitlecat)". A
      // substring hit now also bounds the page-name length: a real release
      // page STARTS with the title; other films merely CONTAIN it deep inside
      // a longer name (allowed slack: 8 tokens of release metadata).
      let pool = rows.filter((x) => {
        const pn = subcatNormTitle(x.pageName);
        if (!pn) return false;
        if (pn === normName || pn.startsWith(normName)) return true;
        return pn.includes(normName) && pn.split(' ').length <= normName.split(' ').length + 8;
      });
      {
        const human = pool.filter((x) => !/^translate/i.test(x.pageName));
        if (human.length > 0) pool = human;
      }
      if (!pool.length) continue; // never fall through to unmatched rows
      if (isTv) {
        const epMatched = pool.filter((x) => subcatNormTitle(x.pageName).replace(/\s+/g, '').includes(epTag));
        if (query !== queries[0]) pool = pool.slice(0, 8);
        else if (epMatched.length > 0) pool = epMatched;
        else if (rows.some((x) => subcatNormTitle(x.pageName).replace(/\s+/g, '').includes(epTag))) continue;
        else pool = pool.slice(0, 6);
      }
      pool = pool.slice(0, 2);

      // Detail pages in PARALLEL → per-language SRT links. One dead/CF-gated
      // detail page must not kill the whole query (per-page catch).
      const pages = await Promise.all(pool.map(async (p) => {
        try {
        const pr = await fget(fetcher, ctx, p.href, { headers: { 'User-Agent': KEYLESS_UA, Accept: 'text/html' }, timeoutMs: KEYLESS_TIMEOUT_MS });
        if (pr.status !== 200 || typeof pr.body !== 'string') return { items: [], mtPage: /^translate/i.test(p.pageName) };
        const items = [];
        const sre = /href="([^"]+?-[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?(?:\.orig)?\.srt)"/g;
        let sm;
        while ((sm = sre.exec(pr.body)) !== null) {
          let href = sm[1].replace(/&amp;/g, '&');
          // run-8 fix (subtitlecat-crawl-unpinned-hrefs): same host pin for
          // the SRT-link stage — off-host absolute hrefs are ignored.
          if (href.startsWith('http')) {
            try { if (new URL(href).hostname.replace(/^www\./, '') !== 'subtitlecat.com') continue; } catch { continue; }
          }
          else if (href.startsWith('/')) href = SUBTITLECAT_BASE + href;
          else if (!href.startsWith('http')) href = `${SUBTITLECAT_BASE}/${href}`;
          const raw = (href.match(/-([A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?)(?:\.orig)?\.srt/i) || [])[1] || '';
          const codeRaw = raw.toLowerCase();
          // Site codes → this addon's codes (pt-br/zh-tw pass through when
          // the table knows them; bare 2-letter codes go through as-is).
          const code = SUB_LANG_BY_CODE[codeRaw] ? codeRaw
            : (SUB_LANG_BY_CODE[codeRaw.split('-')[0]] ? codeRaw.split('-')[0] : null);
          if (!code) continue;
          items.push({ url: href, code, mtPage: /^translate/i.test(p.pageName) });
        }
        return { items, mtPage: /^translate/i.test(p.pageName) };
        } catch { return { items: [], mtPage: /^translate/i.test(p.pageName) }; }
      }));

      const out = [];
      const seen = new Set();
      for (const pg of pages) {
        for (const item of pg.items) {
          const dedupeKey = `${item.code}|${item.url}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          if (!q.langSet.has(item.code)) continue;
          out.push({
            provider: 'subtitlecat',
            langCode: item.code,
            langName: SUBCAT_LANG_NAMES[item.code] || SUB_LANG_BY_CODE[item.code]?.name || item.code,
            release: '',
            machineTranslated: Boolean(item.mtPage),
            hi: false,
            foreignOnly: false,
            ref: { p: 'subtitlecat', u: item.url, l: item.code },
          });
        }
      }
      if (!out.length) continue;
      log(`subcat: ${out.length} candidate(s) via "${query}"`);
      return out;
    } catch (e) {
      log(`subcat fail: ${e?.message || e}`);
    }
  }
  return [];
}

// opensubtitles: the module's searcher + the 3-letter request-code prep.
async function searchOpenSubtitlesWrapper(fetcher, ctx, q, log) {
  const wanted = [...q.langSet].map((c) => PHOENIX_LANG_TO_OSUB3[c] || null).filter(Boolean);
  return osub.searchOpenSubtitles(fetcher, ctx, { ...q, osubLangs: [...new Set(wanted)], osubReverse: OSUB3_REVERSE }, log);
}

// ─── Task 426: four more sources (StremioSubMaker feature port) ──────────
// Owner order: "integrate … all subtitles sources … without breaking
// anything". Protocol knowledge credited to github.com/xtremexq/StremioSubMaker
// (AGPL-3.0); the adapters below are written for THIS engine's candidate/ref
// contract. Live-verified shapes 2026-11-01:
//   tsdb  api.thesubtitledb.org — keyless, by-imdb/by-tmdb, /get/{id} files
//   scs   stremio-community-subtitles.top — keyless (community token),
//         stremio-native path API, slow upstream (10-20s) → own 10s budget
//   osv3  opensubtitles-v3.strem.io — Stremio's public OpenSubtitles mirror,
//         keyless; files live on subsN.strem.io (measured live: Inception
//         tt1375666 → subtitles[] with abs urls + 639-2b lang codes)
//   subsro subs.ro/api/v1.0 — keyed (X-Subs-Api-Key), Romanian-focused

// The Subtitle Database — keyless. Search ladder: imdb → tmdb(movie/tv).
async function searchTsdb(fetcher, ctx, q, log) {
  const langs = [...q.langSet].map((c) => PHOENIX_LANG_TO_OSUB3[c] || c.split('-')[0]).filter(Boolean);
  let path = null;
  if (q.imdbId) path = `/v1/by-imdb/${q.imdbId.toLowerCase()}`;
  else if (q.tmdbId) path = `/v1/by-tmdb/${q.type === 'tv' ? 'tv' : 'movie'}/${q.tmdbId}`;
  if (!path) return [];
  if (q.type === 'tv' && q.season) {
    path += `/season/${q.season}`;
    if (q.episode) path += `/episode/${q.episode}`;
  }
  // Task 599 (measured): tsdb's `lang` filter silently answers ZERO items
  // when the list is long (81 stocked codes → items:0, 10 codes → items:60,
  // NO param → the full inventory: en=28, id=10, ar=8 …). The all-languages
  // fallback (unconfigured installs) hit exactly that wall. When the wanted
  // set exceeds the param's usable width, DROP the param — tsdb then returns
  // its whole inventory and the engine's own langSet filter scopes it
  // client-side (already in the row loop below). Small configured sets keep
  // the upstream-side filter byte-identically.
  const langParam = langs.length > 12 ? null : langs.join(',');
  const url = `https://api.thesubtitledb.org${path}?${langParam ? `lang=${encodeURIComponent(langParam)}&` : ''}limit=100`;
  try {
    const r = await fget(fetcher, ctx, url, { headers: { Accept: 'application/json' } });
    if (r.status !== 200) { log(`tsdb HTTP ${r.status}`); return []; }
    const j = JSON.parse(r.body);
    const items = Array.isArray(j?.subtitles?.items) ? j.subtitles.items : [];
    const out = [];
    for (const row of items) {
      const id = String(row?.id ?? '').trim();
      if (!/^\d+$/.test(id)) continue;
      // Result codes ride 639-2b family (pob/zt/…) — map back through the
      // OSUB3 reverse table, then accept bare 2-letter rows as-is.
      const rawCode = String(row?.language || '').trim().toLowerCase();
      const code = OSUB3_REVERSE[rawCode] || (/^[a-z]{2}$/.test(rawCode) ? rawCode
        : (rawCode === 'pob' ? 'pt-br' : rawCode === 'zht' ? 'zt' : rawCode === 'spa' || rawCode === 'spn' ? 'es' : null));
      const full = code && q.langSet.has(code) ? code
        : (code === 'pt' && q.langSet.has('pt-br') ? 'pt-br' : null)
        || (code === 'es' && q.langSet.has('es-419') ? 'es-419' : null)
        // zt (traditional Chinese) joins the zh bucket the same way the
        // dual-merge repo's languageMap does.
        || (code === 'zt' && q.langSet.has('zh') ? 'zh' : null);
      if (!full) continue;
      const releaseMatch = q.releaseName
        && String(row?.release_name || '').toLowerCase().includes(String(q.releaseName).toLowerCase().slice(0, 12));
      out.push({
        provider: 'tsdb',
        langCode: full,
        langName: SUB_LANG_BY_CODE[full]?.name || full,
        release: String(row?.release_name || ''),
        releaseMatch: Boolean(releaseMatch),
        hi: row?.hearing_impaired === true,
        machineTranslated: row?.ai_transcribed === true,
        foreignOnly: false,
        downloads: Number(row?.downloads) || undefined,
        rating: Number(row?.rating) || undefined,
        ref: { p: 'tsdb', u: `https://api.thesubtitledb.org/get/${id}`, l: full },
      });
    }
    return out;
  } catch (e) {
    log(`tsdb fail: ${e?.status ?? e?.message ?? e}`);
    return [];
  }
}

// Stremio Community Subtitles — keyless (community token; SCS_MANIFEST_TOKEN
// env override). Stremio-native path API; needs an imdb id (tmdb-only titles
// already convert upstream in fetchProviderSubtitles). Upstream is slow
// (measured 10-20s by the reference port) — the searcher budget below is 10s
// and a timeout degrades to an honest empty like any provider.
const SCS_API_BASE = 'https://stremio-community-subtitles.top';
const SCS_COMMUNITY_TOKEN = 'yNejf3661w9R1Agdh7ARxE8MzhSVpL2TzMn5jueHFzw';
async function searchScs(fetcher, ctx, q, log) {
  if (!q.imdbId) return [];
  const token = String(process.env.SCS_MANIFEST_TOKEN || '').trim() || SCS_COMMUNITY_TOKEN;
  // Stremio id path: movie/tt… or series/tt…:s:e — bare movie/series roots
  // return the whole title's inventory; only episodes pin s:e.
  const isEp = q.type === 'tv' && q.season && q.episode;
  const contentId = isEp ? `${q.imdbId}:${q.season}:${q.episode}` : q.imdbId;
  const params = [];
  if (q.releaseName) params.push(`filename=${encodeURIComponent(String(q.releaseName).slice(0, 200))}`);
  const url = `${SCS_API_BASE}/${token}/subtitles/${q.type === 'tv' ? 'series' : 'movie'}/${contentId}/${params.length ? `${params.join('&')}.json` : '.json'}`;
  try {
    const r = await fget(fetcher, ctx, url, { headers: { Accept: 'application/json' }, timeoutMs: 10_000 });
    if (r.status !== 200) { log(`scs HTTP ${r.status}`); return []; }
    const j = JSON.parse(r.body);
    const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
    const out = [];
    for (const row of rows) {
      const dlUrl = String(row?.url || '');
      const m = /\/download\/([^/]+)\.(?:vtt|srt|ass|ssa|sub)(?:[?#]|$)/i.exec(dlUrl);
      if (!m?.[1]) continue;
      const rawCode = String(row?.lang || '').trim().toLowerCase();
      const code = OSUB3_REVERSE[rawCode] || (/^[a-z]{2}(-[a-z0-9]{2,4})?$/.test(rawCode) ? rawCode : null);
      const full = code && q.langSet.has(code) ? code
        : (code === 'pt' && q.langSet.has('pt-br') ? 'pt-br' : null)
        || (code === 'es' && q.langSet.has('es-419') ? 'es-419' : null);
      if (!full) continue;
      let ident = decodeURIComponent(m[1]);
      if (!/^[A-Za-z0-9_-]+$/.test(ident)) ident = Buffer.from(ident, 'utf8').toString('base64url');
      out.push({
        provider: 'scs',
        langCode: full,
        langName: SUB_LANG_BY_CODE[full]?.name || full,
        release: '',
        releaseMatch: false,
        hi: false,
        machineTranslated: false,
        foreignOnly: false,
        ref: { p: 'scs', u: `${SCS_API_BASE}/${token}/download/${encodeURIComponent(ident)}.vtt`, l: full },
      });
    }
    return out;
  } catch (e) {
    log(`scs fail: ${e?.status ?? e?.message ?? e}`);
    return [];
  }
}

// OpenSubtitles V3 via Stremio's public mirror — keyless. Same 639-2b
// language map as the XML-RPC layer; files ride abs urls on subsN.strem.io
// and answer in SRT/VTT (zip-wrapped variants go through the same extractor
// every provider uses at materialization).
async function searchOpenSubtitlesV3(fetcher, ctx, q, log) {
  if (!q.imdbId) return [];
  const wanted = [...q.langSet].map((c) => PHOENIX_LANG_TO_OSUB3[c] || null).filter(Boolean);
  if (!wanted.length) return [];
  const isEp = q.type === 'tv' && q.season && q.episode;
  const path = q.type === 'tv'
    ? `series/${q.imdbId.toLowerCase()}${isEp ? `:${q.season}:${q.episode}` : ''}.json`
    : `movie/${q.imdbId.toLowerCase()}.json`;
  try {
    const r = await fget(fetcher, ctx, `https://opensubtitles-v3.strem.io/subtitles/${path}`, { headers: { Accept: 'application/json' } });
    if (r.status !== 200) { log(`osv3 HTTP ${r.status}`); return []; }
    const j = JSON.parse(r.body);
    const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
    const wantedSet = new Set(wanted);
    const out = [];
    for (const row of rows) {
      const dlUrl = String(row?.url || '');
      if (!/^https:\/\//i.test(dlUrl)) continue;
      const raw = String(row?.lang || '').trim().toLowerCase();
      if (!wantedSet.has(raw)) continue;
      const full = OSUB3_REVERSE[raw] || raw;
      if (!q.langSet.has(full)) continue;
      const fileName = String(row?.subtitleFileName || row?.movieReleaseName || '');
      const releaseMatch = q.releaseName && fileName.toLowerCase().includes(String(q.releaseName).toLowerCase().slice(0, 12));
      out.push({
        provider: 'osv3',
        langCode: full,
        langName: SUB_LANG_BY_CODE[full]?.name || full,
        release: fileName,
        releaseMatch: Boolean(releaseMatch),
        hi: false,
        machineTranslated: false,
        foreignOnly: false,
        downloads: undefined,
        ref: { p: 'osv3', u: dlUrl, l: full },
      });
    }
    return out;
  } catch (e) {
    log(`osv3 fail: ${e?.status ?? e?.message ?? e}`);
    return [];
  }
}

// Subs.ro — keyed (X-Subs-Api-Key header). Romanian-first inventory with a
// fixed language set (ro,en,ita,fra,ger,ung,gre,por,spa); searches run only
// when at least one selected language maps onto it.
const SUBSRO_LANG_MAP = Object.freeze({
  ro: 'ro', en: 'en', it: 'ita', fr: 'fra', de: 'ger', hu: 'ung', el: 'gre', pt: 'por', 'pt-br': 'por', es: 'spa', 'es-419': 'spa',
});
const SUBSRO_REVERSE = Object.freeze({
  ro: 'ro', en: 'en', ita: 'it', fra: 'fr', ger: 'de', ung: 'hu', gre: 'el', por: 'pt', spa: 'es',
});
async function searchSubsRo(fetcher, ctx, q, log) {
  const key = q.keys.subsro_api_key;
  if (!key) return [];
  const cool = authBlocked('subsro', key);
  if (cool) { log(`subsro: auth-fail cooldown ${Math.ceil(cool / 60000)}m left`); return []; }
  const langs = [...new Set([...q.langSet].map((c) => SUBSRO_LANG_MAP[c]).filter(Boolean))];
  if (!langs.length) return []; // honest skip — nothing selected maps
  const field = q.imdbId ? 'imdbid' : 'tmdbid';
  const value = q.imdbId ? String(q.imdbId).replace(/^tt/i, '') : String(q.tmdbId || '');
  if (!value) return [];
  const url = `https://subs.ro/api/v1.0/search/${field}/${value}?language=${encodeURIComponent(langs.join(','))}`;
  try {
    const r = await fget(fetcher, ctx, url, { headers: { Accept: 'application/json', 'X-Subs-Api-Key': key } });
    if (r.status === 401 || r.status === 403) {
      authFail('subsro', key, `HTTP ${r.status} invalid-key`);
      log(`subsro auth rejected (HTTP ${r.status}) — cooldown 20m`);
      return [];
    }
    if (r.status !== 200) { log(`subsro HTTP ${r.status}`); return []; }
    authClear('subsro');
    const j = JSON.parse(r.body);
    if (j?.status !== 200 || !Array.isArray(j?.items)) return [];
    const out = [];
    for (const row of j.items) {
      const id = String(row?.id ?? '').trim();
      if (!/^\d+$/.test(id)) continue;
      const raw = String(row?.language || '').trim().toLowerCase();
      const code = SUBSRO_REVERSE[raw] || (raw === 'en' ? 'en' : raw === 'ro' ? 'ro' : null);
      const full = code && q.langSet.has(code) ? code
        : (code === 'pt' && q.langSet.has('pt-br') ? 'pt-br' : null)
        || (code === 'es' && q.langSet.has('es-419') ? 'es-419' : null);
      if (!full) continue;
      const name = String(row?.description || row?.title || '').trim();
      const releaseMatch = q.releaseName && name.toLowerCase().includes(String(q.releaseName).toLowerCase().slice(0, 12));
      out.push({
        provider: 'subsro',
        langCode: full,
        langName: SUB_LANG_BY_CODE[full]?.name || full,
        release: name,
        releaseMatch: Boolean(releaseMatch),
        hi: /hearing|hi\b|sdh/i.test(name),
        machineTranslated: /machine|auto-translat/i.test(String(row?.translator || '')),
        foreignOnly: /forced/i.test(name),
        downloads: undefined,
        ref: { p: 'subsro', u: `https://subs.ro/api/v1.0/subtitle/${id}/download`, l: full },
      });
    }
    return out;
  } catch (e) {
    const st = e?.status ?? e?.statusCode;
    if (st === 401 || st === 403) {
      authFail('subsro', key, `HTTP ${st} invalid-key`);
      log(`subsro auth rejected (HTTP ${st}) — cooldown 20m`);
    } else log(`subsro fail: ${st ? `HTTP ${st}` : e?.message ?? e}`);
    return [];
  }
}

const SEARCHERS = {
  subsource: searchSubsource,
  subdl: searchSubdl,
  wyzie: searchWyzie,
  jimaku: searchJimaku,
  subsro: searchSubsRo,
};
// Keyless providers ride EVERY install (r17: granite; r18: the full layer —
// user order "include this the keyless layers (granite/natsuki/subtitlecat
// scrapers + anonymous OpenSubtitles"; Task 426: + The Subtitle Database,
// Stremio Community Subtitles, and the OpenSubtitles V3 public mirror).
const KEYLESS_SEARCHERS = [searchGranite, searchNatsuki, searchSubtitleCat, searchOpenSubtitlesWrapper, searchTsdb, searchScs, searchOpenSubtitlesV3];
// Task 599: per-index id map for the keyless instrumentation — settled[active.length + i]
// is the i-th keyless run; its outcome rides perProvider under this id (the
// same id space KEYLESS_PROVIDER_IDS uses, so refs + ship counts line up).
const KEYLESS_IDS = ['granite', 'natsuki', 'subtitlecat', 'osub', 'tsdb', 'scs', 'osv3'];
// The /subtitle-file route validates ref.p against this set too — keyless
// refs materialize exactly like the keyed providers' refs.
export const KEYLESS_PROVIDER_IDS = Object.freeze(['granite', 'natsuki', 'subtitlecat', 'osub', 'tsdb', 'scs', 'osv3']);
// Task 426: the AI-translation ref kind (p:'xlat') is validated + served
// through materializeTrack's own arm (see below) — it carries the SOURCE
// ref inside and materializes through the same allowlisted paths.

// ─── Materialization — ref → normalized VTT text ─────────────────────────
// Host allowlist per provider (defense-in-depth against reforged refs; the
// Fetcher already enforces per-hop egress guards). Keys come from the vault
// (rememberSubKeys) or the caller-provided store fallback.

const ALLOWED_HOSTS = {
  subsource: /^api\.subsource\.net$/,
  subdl: /^dl\.subdl\.com$/,
  wyzie: /^sub\.wyzie\.io$/,
  jimaku: /^(jimaku\.cc|[a-z0-9-]+\.jimaku\.cc)$/,
  // r17: granite files live on cache.vdrk.site (search API host sub.vdrk.site
  // never appears in refs — only file URLs do).
  granite: /^cache\.vdrk\.site$/,
  // r18 keyless layers: natsuki files (post Task-57 host rewrite) + the
  // subtitlecat SRT downloads. 'osub' has NO URL host — its materialization
  // goes through the module's XML-RPC DownloadSubtitles (api.opensubtitles.org
  // is pinned inside opensubtitlesXmlRpc.cjs, never ref-controlled).
  natsuki: /^natsuki\.hls\.lol$/,
  subtitlecat: /^(www\.)?subtitlecat\.com$/,
  // Task 426: tsdb files live on the search host itself (/get/{id}) which
  // 302s to files.thesubtitledb.org (same-org redirect, measured live) —
  // both hosts allowlisted; scs serves /download/{id}.vtt from its API host;
  // the OS V3 mirror's files ride subsN.strem.io (measured live:
  // subs5.strem.io for Inception).
  tsdb: /^(api|files)\.thesubtitledb\.org$/,
  scs: /^stremio-community-subtitles\.top$/,
  osv3: /^([a-z0-9-]{1,20}\.)?strem\.io$/,
  subsro: /^subs\.ro$/,
};

// r18: cue-level sanitize ran on every keyless provider's payload (the
// granite spam class measured on Task 143/201b generalizes).
// r19: hygiene is UNIVERSAL now (every materialized track is cue-sanitized
// + OS-watermark-stripped), so this set is retired — kept as a doc marker
// only. (No runtime reads remain.)
const KEYLESS_SANITIZE_PROVIDERS = new Set(['granite', 'natsuki', 'subtitlecat', 'osub']);
void KEYLESS_SANITIZE_PROVIDERS;

// ─── Task 285 r18 (user: "adding a free SubDL/Wyzie key in the Subtitles
// tab layers on top of this"): the OWNER's free keys ride as SERVER-SIDE env
// fallbacks — every install gets SubDL/Wyzie (and any other provider the
// owner arms) coverage even with zero pasted keys. Install-pasted keys always
// win. Keys NEVER appear in track URLs: refs carry the capability token and
// downloads resolve keys server-side (resolveKeysForRef) — the env fallback
// is the last rung of that same resolution, so an env-keyed candidate
// materializes on ANY install.
const ENV_KEY_FIELDS = Object.freeze({
  subsource: 'SUBSOURCE_API_KEY',
  subdl: 'SUBDL_API_KEY',
  wyzie: 'WYZIE_API_KEY',
  jimaku: 'JIMAKU_API_KEY',
  subsro: 'SUBSRO_API_KEY',
});

// ─── Task 286: keyed-provider auth-failure cooldown ──────────────────────
// MEASURED (prod + sandbox, 2026-10-18): a SubDL key whose UI Test verdict
// was "Valid" answered `403 {"error":"not_authorized"}` (SubDL's own JSON,
// every TLS fingerprint) hours later — the free tier is 2,000 searches /
// 50 downloads PER DAY (subdl.com/developers) and the engine fires a keyed
// search on EVERY /stream + /subtitles request. Re-hammering a rejected key
// burns any remaining quota and adds dead latency to every round, and the
// HttpError catch logged only "subdl fail: Error" (HttpError carries no
// message) so the real cause was invisible. Auth-class answers (401/403)
// now put the PROVIDER on a short cooldown: searches skip it with an honest
// log until the cooldown lapses. The cooldown is KEY-SCOPED (sha256 of the
// full key — run-5 hardening) — pasting a different key re-arms instantly,
// and a successful Test verdict clears it.
const AUTH_COOLDOWN_MS = 20 * 60 * 1000;
const authCooldown = new Map(); // providerId → { kt, until, reason }
// run-5 hardening (residual "cooldown full-key fingerprint"): the old
// `length:last-6` fingerprint collided across distinct keys (same length +
// same tail) and exposed key tails in process memory. A sha256 over the FULL
// key is collision-proof, still never logs, and keeps the key-changed →
// re-arm semantics byte-identical.
function keyFingerprint(key) { return crypto.createHash('sha256').update(String(key || ''), 'utf8').digest('hex'); }
function authBlocked(providerId, key) {
  const e = authCooldown.get(providerId);
  if (!e) return null;
  if (e.kt !== keyFingerprint(key)) { authCooldown.delete(providerId); return null; } // key changed → re-arm
  const left = e.until - Date.now();
  if (left <= 0) { authCooldown.delete(providerId); return null; }
  return left;
}
function authFail(providerId, key, reason) {
  authCooldown.set(providerId, { kt: keyFingerprint(key), until: Date.now() + AUTH_COOLDOWN_MS, reason: String(reason || '').slice(0, 60) });
}
function authClear(providerId) { authCooldown.delete(providerId); }
export function _resetAuthCooldownForTest() { authCooldown.clear(); }
// Status hook for the /subtitles debug header + tests: per-provider cooldown
// state (booleans + minutes, never key material).
export function authCooldownState(keys) {
  const out = {};
  for (const p of SUB_PROVIDERS) {
    const key = keys?.[p.configKey];
    if (!key) continue;
    const left = authBlocked(p.id, key);
    if (left) out[p.id] = { cooldownMin: Math.ceil(left / 60000), reason: authCooldown.get(p.id)?.reason || '' };
  }
  return out;
}
let _envKeysCache = null;
let _envKeysCacheAt = 0;
function envProviderKeys() {
  // Short cache — env vars are set at boot in practice, but tests (and the
  // odd runtime arm) may set them mid-process: re-read at most every 30s.
  const now = Date.now();
  if (_envKeysCache && now - _envKeysCacheAt < 30_000) return _envKeysCache;
  const out = {};
  for (const [pid, envName] of Object.entries(ENV_KEY_FIELDS)) {
    const v = String(process.env[envName] || '').trim();
    if (v) out[`${pid}_api_key`] = v.slice(0, 300);
  }
  _envKeysCache = out;
  _envKeysCacheAt = now;
  return out;
}
// Task 285b: /api/status surfaces WHETHER the owner's env fallback keys are
// armed (boolean presence per provider — never the material). Exported so the
// status route reads the same 30s-cached view the search path uses.
export function envProviderKeysArmed() {
  const env = envProviderKeys();
  const out = {};
  for (const pid of Object.keys(ENV_KEY_FIELDS)) out[pid] = Boolean(env[`${pid}_api_key`]);
  return out;
}

function assertAllowedUrl(provider, url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS[provider]?.test(u.hostname)) return null;
  return u;
}

const fileCache = new Map();   // refKey → { ts, vtt }
const fileInflight = new Map();
const FILE_TTL = 6 * 60 * 60 * 1000;
const FILE_CACHE_MAX = 400;
const FILE_CACHE_BYTES = 64 * 1024 * 1024;
let fileCacheBytes = 0;

function fileCacheSweep() {
  const now = Date.now();
  for (const [k, v] of fileCache) {
    if (now - v.ts > FILE_TTL) { fileCacheBytes -= v.size; fileCache.delete(k); }
  }
  while (fileCache.size > FILE_CACHE_MAX || fileCacheBytes > FILE_CACHE_BYTES) {
    const oldest = fileCache.keys().next().value;
    if (oldest === undefined) break;
    fileCacheBytes -= fileCache.get(oldest).size;
    fileCache.delete(oldest);
  }
}

async function downloadBytes(fetcher, ctx, provider, url, extraHeaders = {}) {
  const u = assertAllowedUrl(provider, url);
  if (!u) throw new Error(`blocked subtitle host for ${provider}`);
  const r = await fget(fetcher, ctx, u.href, { rawBuffer: true, timeoutMs: DOWNLOAD_TIMEOUT_MS, headers: { 'User-Agent': UA_PHOENIX, ...extraHeaders } });
  if (r.status !== 200) throw new Error(`download HTTP ${r.status}`);
  // Task 632: the RAW payload now flows to bytesToVtt — the gzip/zip/parse
  // decompression moved to the parse worker (subParseWorker.cjs). The old
  // inline gunzipSync here blocked the event loop for up to 8MB of inflate
  // per download (measured in the 20.8s loop-storm). Bombs stay bounded by
  // the same maxOutputLength law INSIDE the worker.
  return Buffer.isBuffer(r.body) ? r.body : Buffer.from(String(r.body));
}

// ─── Task 632: the parse worker ──────────────────────────────────────────
// One reusable worker_threads worker runs the heavy materialize pipeline
// (gzip gunzip ≤8MB → fflate zip inflate ≤16MB → full-text regex normalize)
// OFF the event loop. Production-measured motivation: four sequential
// /subtitles rounds on 1.9.439 stalled the loop up to 20.8s (loopLag x15
// spikes) from back-to-back warmTracks materializations, stretching the
// engine's own deadlines past the player windows → race-expiry empty
// pickers. Fail-open law: spawn failure / worker fatal / per-request error
// → the legacy in-process sync path (bytesToVttSync below, byte-identical
// semantics); a wedged worker (no response inside the hard wall) is
// terminated + respawned and the REQUEST fails honest-null (never a sync
// re-parse of a monster on the loop).
import { Worker } from 'node:worker_threads';
const SUB_PARSE_HARD_WALL_MS = Math.max(4000, parseInt(process.env.SUBS_PARSE_WALL_MS, 10) || 15_000);
let parseWorker = null;          // the live Worker
let parseWorkerBroken = false;   // spawn/import failed permanently → sync path only
let parseWorkerSeq = 0;          // request id
const parseWorkerPending = new Map(); // id → {resolve, reject, timer}

function killParseWorker(pendingReason) {
  if (parseWorker) {
    try { parseWorker.terminate(); } catch { /* already dead */ }
    parseWorker = null;
  }
  for (const [id, p] of parseWorkerPending) {
    clearTimeout(p.timer);
    p.reject(new Error(pendingReason || 'parse worker recycled'));
  }
  parseWorkerPending.clear();
}

function spawnParseWorker() {
  parseWorker = new Worker(new URL('./subParseWorker.cjs', import.meta.url));
  parseWorker.unref?.();
  parseWorker.on('message', (msg) => {
    const p = parseWorkerPending.get(msg?.id);
    if (!p) return;
    parseWorkerPending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.err) p.reject(new Error(`parse worker: ${msg.err}`));
    else p.resolve(msg.vtt);
  });
  parseWorker.on('error', () => killParseWorker('parse worker crashed'));
  parseWorker.on('exit', () => { if (parseWorker) { parseWorker = null; killParseWorker('parse worker exited'); } });
}

async function parseViaWorker(bytes) {
  const id = ++parseWorkerSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      // The worker never answered — recycle (terminate + respawn lazily on
      // the next call) and fail THIS request honest-null. Never fall back to
      // a sync re-parse: the request that wedged it was likely a monster
      // input and the sync path would stall the loop with the same bytes.
      killParseWorker('parse worker wall expired');
      reject(new Error('parse worker wall expired'));
    }, SUB_PARSE_HARD_WALL_MS);
    parseWorkerPending.set(id, { resolve, reject, timer });
    try {
      parseWorker.postMessage({ id, buf: bytes });
    } catch (e) {
      clearTimeout(timer);
      parseWorkerPending.delete(id);
      reject(e);
    }
  });
}

// The legacy in-process parse (the pre-worker bytesToVtt body, kept as the
// fail-open path — byte-identical semantics, still bounded by the same caps).
async function bytesToVttSync(provider, bytes) {
  let payload = bytes;
  // gzip payload (some provider downloads serve gzipped subtitles — the
  // measured Task 201 class). r19 audit fix: maxOutputLength bounds the
  // decompression — a gzip bomb from a keyless third-party upstream must
  // throw (→ honest null) instead of OOM-ing the 512MB tier (the same
  // Task-252/253 bound subSanitize.cjs already carries).
  if (payload.length > 2 && payload[0] === 0x1f && payload[1] === 0x8b) {
    try { payload = gunzipSync(payload, { maxOutputLength: 8 * 1024 * 1024 }); } catch { /* fall through */ }
  }
  // ZIP payloads (SubSource/SubDL downloads, Jimaku packs).
  if (payload.length > 4 && payload[0] === 0x50 && payload[1] === 0x4b) {
    const inner = await extractSubtitleFromZip(payload);
    if (!inner) return null;
    payload = Buffer.from(inner);
  }
  // Task 317: materialization-side HTML guard — the verify probe and the
  // downloader see DIFFERENT moments of the upstream (a CDN can answer the
  // probe with the real file and the download minutes later with a 200-wrapped
  // 502 @font-face page; that page SHIPPED to the player as a live track,
  // measured on prod). Fail honestly → no cache write, no dead picker row.
  // Task 636: SAMI exemption (same law as the verify census — a SAMI file's
  // own <HEAD>/<BODY> markup must never read as an HTML error page).
  if (payload.length >= 64) {
    const sniff = payload.slice(0, 1024).toString('utf8').replace(/^\uFEFF/, '');
    if (!looksLikeSami(sniff) && /(<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|@font-face|window\.location\s*=)/i.test(sniff)) return null;
  }
  const norm = normalizeToVtt(payload);
  return norm ? norm.vtt : null;
}

async function bytesToVtt(provider, bytes) {
  // Worker path (the default): any worker-layer failure (crash, wall expiry,
  // message error, honest-empty) resolves/rejects THROUGH parseViaWorker —
  // errors are honest misses (never a sync re-parse of the same bytes on the
  // loop). The in-process sync path runs ONLY when the worker can never
  // exist (worker_threads unavailable / spawn failure), preserving the
  // pre-worker behavior exactly for degraded environments.
  if (!parseWorkerBroken) {
    if (!parseWorker) {
      try { spawnParseWorker(); } catch { parseWorkerBroken = true; }
    }
    if (parseWorker) {
      try {
        return await parseViaWorker(bytes);
      } catch {
        return null; // honest miss — the short cache TTL + drain re-probe retry
      }
    }
  }
  return await bytesToVttSync(provider, bytes);
}

// Resolve the API keys for a ref's install token: vault first, store
// fallback. ref.k is the HMAC capability token — Task 321 (security audit
// run-1, confirmed-low subtitle-legacy-raw-sid-ref-cross-install-key-use):
// the legacy RAW-SID fallback was removed. A forged ref carrying another
// install's raw sync id used to materialize with that install's stored
// provider keys (quota theft). Backward-safe: the only mint site emits
// HMAC tokens exclusively (refOf), sidForToken accepts only recomputed-
// valid tokens, and players re-mint refs on every subtitle-picker open —
// so pre-upgrade player-cached refs simply re-resolve through the normal
// picker refresh.
export function resolveKeysForRef(ref, storeLookup) {
  const sid = sidForToken(ref?.k);
  const keys = sid ? getSubKeysFor(sid) : null;
  if (keys && Object.keys(keys).length) return keys;
  if (typeof storeLookup === 'function' && sid) {
    try {
      const raw = storeLookup(sid);
      if (raw && typeof raw === 'object') {
        const out = {};
        for (const k of SUB_CONFIG_KEYS) {
          const v = raw[k];
          if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 300);
        }
        if (Object.keys(out).length) return out;
      }
    } catch { /* store-less installs rely on the vault */ }
  }
  // r18: last rung — the owner's env fallback keys (free SubDL/Wyzie layer).
  // An env-keyed candidate must materialize on a keyless install too.
  return { ...envProviderKeys() };
}

// Materialize one track ref → VTT text (cached, in-flight deduped).
// opts.logger (optional) receives ONE warn line per failed materialization
// with the concrete reason (provider HTTP status, empty payload, zero cues,
// dual quality-gate miss) — the 2026-10-15 user report ("secondary selected
// subtitles are not showing up") was a silent null → 404 chain that left
// zero diagnostic trail on prod.
// Last failure per ref (bounded) is exported so the /subtitle-file route can
// surface the reason class on the 404 via X-Subtitle-Error — prod probes of
// a failing track become diagnosable without server access.
const failReasons = new Map();
const FAIL_REASONS_MAX = 400;
export const subtitleFailReasons = failReasons;
export async function materializeTrack(fetcher, ctx, ref, { storeLookup, logger } = {}) {
  if (!ref || typeof ref !== 'object') return null;
  const refDesc = `${ref.p || '?'}${ref.sid ? ` sid=${ref.sid}` : ''}${ref.l ? ` l=${ref.l}` : ''}${ref.u ? ` u=${String(ref.u).slice(0, 60)}` : ''}`;
  const mlog = (msg) => {
    try {
      (logger || console).warn(`[subtitle-file] ${msg}`);
      failReasons.set(encodeTrackRef(ref), String(msg));
      if (failReasons.size > FAIL_REASONS_MAX) failReasons.delete(failReasons.keys().next().value);
    } catch { /* logging never throws */ }
  };

  // r19 audit fix: the dual ref now rides the SAME fileCache + fileInflight
  // machinery as singles. Before, every cache-miss player fetch of a dual
  // track re-downloaded BOTH 100KB+ sides and re-ran the CPU-heavy
  // cross-correlation merge (up to 6000×6000 pair enumeration) with ZERO
  // dedupe under concurrent fetches — the exact hot-path class the single
  // cache was built for. The encoded dual ref carries a+b+alts verbatim, so
  // the cache key is as specific as the pair list itself.
  const key = encodeTrackRef(ref);
  const cached = fileCache.get(key);
  if (cached) return cached.vtt;
  if (fileInflight.has(key)) return fileInflight.get(key);

  const job = (async () => {
    try {
      // Task 426: AI-translation refs (p:'xlat') — never block on the AI.
      // The job starts in the background and THIS call returns the loading
      // VTT (or the cached/error payload) within the route's 12s wall; the
      // player's reselect then picks up the finished translation. The source
      // ref inside materializes through the SAME single-ref path below
      // (allowlist + sanitizer + cache all apply). A nested xlat inside
      // ref.src is attacker-forged — the same one-level rule as duals above.
      if (ref.p === 'xlat') {
        const src = ref.src;
        if (!src || typeof src !== 'object' || src.p === 'dual' || src.p === 'xlat'
          || (!SUB_PROVIDERS.some((p) => p.id === src.p) && !KEYLESS_PROVIDER_IDS.includes(src.p))) {
          mlog(`xlat ref: source ref rejected (${src?.p || 'missing'}) — ref ${refDesc}`);
          return null;
        }
        const r = await materializeTranslatedTrack(ref, {
          fetcher, ctx,
          materializeRef: (inner) => materializeTrack(fetcher, ctx, inner, { storeLookup, logger }),
          storeLookup,
          sidForToken,
          langOk: (c) => !!SUB_LANG_BY_CODE[c],
          langName: (c) => SUB_LANG_BY_CODE[c]?.name || c,
          logger: { warn: (msg) => mlog(String(msg).replace(/^\[tr\] /, `xlat: `)) },
        });
        if (!r?.vtt) { mlog(`xlat: ${r?.error || 'no payload'} — ref ${refDesc}`); return null; }
        // Pending payloads must not pin in the 6h file cache NOR the CDN —
        // the player's reselect needs the fresh result. Only DONE payloads
        // ride the normal cache (the route also distinguishes via
        // trJobPending for its Cache-Control header).
        if (!r.pending && r.vtt.length < 2 * 1024 * 1024) {
          const b = Buffer.byteLength(r.vtt, 'utf8');
          fileCache.set(key, { ts: Date.now(), vtt: r.vtt, size: b });
          fileCacheBytes += b;
          fileCacheSweep();
        }
        return r.vtt;
      }

      // Dual refs: materialize both sides, run the vendored
      // stremio-dual-subtitles engine (auto-align via cross-correlation + drift
      // correction, repo merge format), applying the repo's pair policy: try up
      // to MAX_PAIR_ATTEMPTS ranked pairs; first matchRate >= 0.85 wins, else
      // the best matchRate seen ships.
      if (ref.p === 'dual') {
        // r22 security-audit run-1 (confirmed medium: nested-dual-ref-exponential-fanout):
        // a/b are SERVER-MINTED single refs — a nested dual inside a/b is
        // attacker-forged and fanned out 2^depth materializations per request
        // (measured: depth-6 → 64 leaf fetches; the 12s route race never
        // cancels the job tree). Exactly one dual level, by construction.
        const isNestedDual = (x) => x && typeof x === 'object' && x.p === 'dual';
        const rawPairs = [[ref.a, ref.b], ...(Array.isArray(ref.alts) ? ref.alts : [])].slice(0, MAX_PAIR_ATTEMPTS);
        const pairs = rawPairs.filter(([a, b]) => !isNestedDual(a) && !isNestedDual(b));
        if (!pairs.length) {
          mlog(`dual ref: no single-level pair (nested dual rejected) — ref ${refDesc}`);
          return null;
        }
        const attempted = [];
        // /subtitle-file races materialization against 12s — bound the extra
        // gate-retry downloads so a slow provider can't blow the response window.
        const deadline = Date.now() + 8_500;
        let sideFail = null;
        for (const [a, b] of pairs) {
          if (attempted.length && Date.now() > deadline) break;
          const [aVtt, bVtt] = await Promise.all([
            materializeTrack(fetcher, ctx, a, { storeLookup, logger }),
            materializeTrack(fetcher, ctx, b, { storeLookup, logger }),
          ]);
          if (!aVtt || !bVtt) { sideFail = `${!aVtt ? 'main' : 'secondary'} side materialized empty`; continue; }
          const aCues = sanitizeCues(parseCues(aVtt));
          const bCues = sanitizeCues(parseCues(bVtt));
          if (!aCues.length || !bCues.length) { sideFail = `${!aCues.length ? 'main' : 'secondary'} side parsed to zero cues`; continue; }
          const { cues, matchRate } = mergePhoenixCues(aCues, bCues, { mainLang: ref.m || null, transLang: ref.t || null });
          if (!cues.length) { sideFail = `pair merged to zero cues`; continue; }
          attempted.push({ cues, matchRate });
          if (matchRate >= QUALITY_GATE_THRESHOLD) break; // repo: passed quality gate, stopping
        }
        if (!attempted.length) {
          mlog(`dual pair FAILED after ${pairs.length} pair attempt(s): ${sideFail || 'no pair produced cues'} (ref ${refDesc})`);
          return null;
        }
        attempted.sort((x, y) => y.matchRate - x.matchRate);
        const dualVtt = cuesToVtt(sanitizeCues(attempted[0].cues));
        // r19: cache the merged dual payload under the same 64MB budget
        // (measured 72-177KB per dual file — hundreds fit).
        if (dualVtt.length < 2 * 1024 * 1024) {
          const dualBytes = Buffer.byteLength(dualVtt, 'utf8');
          fileCache.set(key, { ts: Date.now(), vtt: dualVtt, size: dualBytes });
          fileCacheBytes += dualBytes;
          fileCacheSweep();
        }
        return dualVtt;
      }

      const keys = resolveKeysForRef(ref, storeLookup);
      if (!keys.subsource_api_key && ref.p === 'subsource') {
        // SubSource downloads are key-gated — an empty key is a guaranteed
        // 401. Name the real cause instead of a generic HTTP failure.
        mlog(`no ${ref.p} key resolved for install token (vault empty + store miss) — ref ${refDesc}`);
        return null;
      }
      let bytes = null;
      if (ref.p === 'wyzie') {
        const u = assertAllowedUrl('wyzie', ref.u);
        if (!u) { mlog(`wyzie url rejected by host allowlist: ${String(ref.u).slice(0, 80)} — ref ${refDesc}`); return null; }
        // The tok-URL already carries the key-encrypted token — fetch as-is.
        bytes = await downloadBytes(fetcher, ctx, 'wyzie', ref.u);
      } else if (ref.p === 'subdl') {
        if (!ref.u) { mlog(`subdl ref has no download path — ref ${refDesc}`); return null; }
        const url = String(ref.u).startsWith('http') ? ref.u : `https://dl.subdl.com${ref.u.startsWith('/') ? '' : '/'}${ref.u}`;
        bytes = await downloadBytes(fetcher, ctx, 'subdl', url);
      } else if (ref.p === 'subsource') {
        if (!ref.sid) { mlog(`subsource ref has no sid — ref ${refDesc}`); return null; }
        const r = await fget(fetcher, ctx,
          `https://api.subsource.net/api/v1/subtitles/${encodeURIComponent(ref.sid)}/download`,
          { rawBuffer: true, timeoutMs: DOWNLOAD_TIMEOUT_MS, headers: { 'X-API-Key': keys.subsource_api_key || '', 'User-Agent': UA_PHOENIX } });
        if (r.status !== 200) throw new Error(`subsource download HTTP ${r.status}${r.status === 401 ? ' (key rejected/expired)' : r.status === 404 ? ' (subtitle removed upstream)' : ''}`);
        bytes = Buffer.isBuffer(r.body) ? r.body : Buffer.from(String(r.body));
      } else if (ref.p === 'jimaku') {
        bytes = await downloadBytes(fetcher, ctx, 'jimaku', ref.u);
      } else if (ref.p === 'granite') {
        bytes = await downloadBytes(fetcher, ctx, 'granite', ref.u);
      } else if (ref.p === 'natsuki') {
        // r18: natsuki files are Origin/Referer gated (403 UA-only — the
        // retired layer's measurement, re-verified 2026-10-17): the download
        // must present the atlantic.st origin or every track dead-ends.
        bytes = await downloadBytes(fetcher, ctx, 'natsuki', ref.u, {
          'Origin': ATLANTIC_ORIGIN,
          'Referer': `${ATLANTIC_ORIGIN}/`,
        });
      } else if (ref.p === 'subtitlecat') {
        bytes = await downloadBytes(fetcher, ctx, 'subtitlecat', ref.u);
      } else if (ref.p === 'osub') {
        // r18: the XML-RPC DownloadSubtitles path — server-side base64+gzip
        // decode of IDSubtitleFile ref.u (the dl.opensubtitles.org direct
        // URLs are session-signed AND CF-challenged for players — Task 201).
        const text = await osub.downloadOpenSubtitles(fetcher, ctx, ref.u, mlog);
        if (typeof text !== 'string' || !text.length) {
          mlog(`osub download returned empty payload — ref ${refDesc}`);
          return null;
        }
        bytes = Buffer.from(text, 'utf8');
      } else if (ref.p === 'tsdb' || ref.p === 'scs' || ref.p === 'osv3' || ref.p === 'subsro') {
        // Task 426: the four new sources download straight from their
        // allowlisted ref.u (tsdb 302s to files.thesubtitledb.org — same-org
        // redirect, the Fetcher follows it; scs serves VTT; osv3 serves the
        // file or a zip; subsro serves the subtitle file directly).
        bytes = await downloadBytes(fetcher, ctx, ref.p, ref.u);
      } else {
        mlog(`unknown provider '${ref.p}' — ref ${refDesc}`);
        return null;
      }
      const vtt = await bytesToVtt(ref.p, bytes);
      if (!vtt) {
        mlog(`payload converted to zero VTT (${Buffer.isBuffer(bytes) ? bytes.length : '?'} bytes, starts ${Buffer.isBuffer(bytes) ? bytes.slice(0, 4).toString('hex') : '?'}) — ref ${refDesc}`);
        return null;
      }
      // r17: granite files carry the measured ad-spam cue blocks ("Visit
      // hoofoot.ru …") + &nbsp; padding — strip at cue level before the VTT
      // is cached/served (the /subfix equivalent inside the engine pipeline).
      // r18: the SAME cue-level hygiene covers every keyless layer
      // (natsuki/subtitlecat) plus the OpenSubtitles ad-line classes the
      // reference repo filters in parseSrt ('OpenSubtitles.org', 'osdb.link',
      // 'Advertise your') — a poisoned upstream must never reach the player.
      // r19 audit fix: the cue-level hygiene now runs on EVERY provider
      // (keyed too — subsource/subdl/wyzie/jimaku files carrying the same
      // watermark/spam classes used to pass through untouched), and the
      // cache byte accounting uses Buffer.byteLength (a .length char count
      // undercounted CJK payloads up to ~3× against the 64MB budget).
      let shipVtt = vtt;
      {
        const parsed = parseCues(vtt);
        let cues = sanitizeCues(parsed);
        cues = cues.filter((c) => !osub.OS_AD_RE.test(c.text || ''));
        if (!cues.length) {
          mlog(`${ref.p} payload sanitized to zero cues (${Buffer.isBuffer(bytes) ? bytes.length : '?'} bytes) — ref ${refDesc}`);
          return null;
        }
        shipVtt = cuesToVtt(cues);
      }
      if (shipVtt.length < 2 * 1024 * 1024) {
        const shipBytes = Buffer.byteLength(shipVtt, 'utf8');
        fileCache.set(key, { ts: Date.now(), vtt: shipVtt, size: shipBytes });
        fileCacheBytes += shipBytes;
        fileCacheSweep();
      }
      return shipVtt;
    } catch (e) {
      mlog(`materialize FAILED: ${e?.message || e} — ref ${refDesc}`);
      return null;
    } finally {
      fileInflight.delete(key);
    }
  })();
  // r22 security-audit run-1 (subtitles-surfaces-missing-rate-tiers): the
  // in-flight map was unbounded — every distinct forged ref minted a job
  // entry. FIFO cap (the fileCache sibling is capped 400/64MB); evicting an
  // IN-FLIGHT entry's dedupe key is harmless — the promise still completes.
  if (fileInflight.size >= 200) fileInflight.delete(fileInflight.keys().next().value);
  fileInflight.set(key, job);
  return job;
}

// Fire-and-forget warm of the tracks a listing just returned (the player's
// first fetch then serves from cache with zero upstream latency).
export function warmTracks(fetcher, ctx, tracks, { storeLookup } = {}) {
  for (const t of (tracks || []).slice(0, 12)) {
    const ref = decodeTrackRef(String(t?.url || '').split('/subtitle-file/')[1]?.replace(/\.vtt.*$/, ''));
    if (!ref) continue;
    materializeTrack(fetcher, ctx, ref, { storeLookup }).catch(() => {});
  }
}

// ─── Unified search entry — the shape both /stream and /subtitles use ────
// opts: { imdbId, tmdbId, type, season, episode, releaseName, hostUrl,
//         syncId, primaryLangs[], secondaryLangs[], dual, keys, storeLookup }
// Returns { tracks: [{id, url, lang, langName, label, dual}], logs[] }.

// Task 278 (user order: "Set max per languages to unlimited to any languages
// that are selected"): the per-language budget is GONE — every candidate the
// providers return for every selected language ships, best-ranked first.
// (Task 277 had raised 2 → 6; the live probe measured 10 en candidates → 6
// shipped, i.e. the cap was still visibly cutting.) What remains are overall
// safety ceilings, not per-language cuts: MAX_SINGLE_TRACKS bounds the total
// single list well above any realistic provider census (subsource tops out
// at 100 rows, subdl's scoped slices add tens, wyzie/jimaku tens more) and
// MAX_DUAL_TRACKS bounds the primary×secondary pair list. Upstream search
// pagination is unchanged by design (top-by-rating is the quality contract).
const MAX_PER_LANG = Infinity;
const MAX_SINGLE_TRACKS = 250;
const MAX_DUAL_TRACKS = 24;
// Task 315: per-provider probe headers for the content-language verify pass.
// natsuki's files are gated on the atlantic.st Origin/Referer (the same
// contract the downloader enforces) — a probe without them reads 403 and
// would keep (never drop) every natsuki row, i.e. verify nothing. Providers
// not listed probe with the default UA/Accept only.
const PROBE_HEADERS_BY_PROVIDER = Object.freeze({
  natsuki: Object.freeze({ Origin: ATLANTIC_ORIGIN, Referer: `${ATLANTIC_ORIGIN}/` }),
});
const probeHeadersForCandidate = (c) => PROBE_HEADERS_BY_PROVIDER[c?.ref?.p] || {};

export async function fetchProviderSubtitles(fetcher, ctx, opts = {}) {
  const logs = [];
  const log = (m) => logs.push(String(m).slice(0, 200));
  // r18: the owner's env fallback keys underlay the install's own keys —
  // a zero-key install still searches SubDL/Wyzie/SubSource/Jimaku when the
  // owner armed their free keys on the server (search-side of the same
  // fallback resolveKeysForRef applies at materialization).
  // r19 (user): the Subtitles toggle is the API-key-providers switch ONLY.
  // keysDisabled=true zeroes BOTH layers (pasted + env) so the four keyed
  // providers contribute nothing, while KEYLESS_SEARCHERS below always run —
  // granite/natsuki/subtitlecat/anonymous OpenSubtitles answer on every
  // install regardless of the toggle.
  const keys = opts.keysDisabled ? {} : { ...envProviderKeys(), ...(opts.keys || {}) };
  // Task 599: BOTH lists ABSENT (null/undefined — the unconfigured install;
  // callers no longer pre-fill ['en']) → ALL stocked languages. Explicitly
  // EMPTY arrays keep meaning "no languages" → the en floor (debug probes).
  const primary = (opts.primaryLangs == null ? [] : (Array.isArray(opts.primaryLangs) ? opts.primaryLangs : [])).filter((c) => SUB_LANG_BY_CODE[c]);
  const secondary = (opts.secondaryLangs == null ? [] : (Array.isArray(opts.secondaryLangs) ? opts.secondaryLangs : [])).filter((c) => SUB_LANG_BY_CODE[c]);
  const wanted = [...new Set([...primary, ...secondary])];
  if (!wanted.length) {
    if (opts.primaryLangs == null && opts.secondaryLangs == null) wanted.push(...ALL_LANG_CODES);
    else wanted.push('en');
  }
  const langSet = new Set(wanted);
  // Task 267: subtitle preferences — Subtitle Type gates (machine/forced are
  // hard filters, translated/retail rank) + Hearing Impairment mode.
  const subPrefs = {
    typeSet: new Set(sanitizeSubTypes(opts.subTypes)),
    hi: sanitizeSubHi(opts.subHi),
  };

  // Task 335 (run-8 owner decision ②): the ref namespace replaces the raw
  // rotatable syncId as the fp tail — keyless installs (no vault/store keys
  // → env-key materialization) share one 'anon' partition instead of every
  // ?sync_id rotation minting its own. Keyed installs are byte-identical to
  // the old behavior (namespace = the sid itself).
  const refNamespace = subtitleRefNamespace(opts.syncId, opts.storeLookup);
  const fp = [opts.imdbId || opts.tmdbId || '', opts.type || 'movie', opts.season || 0, opts.episode || 0,
    wanted.join(','), opts.dual ? 'd1' : 'd0', subPrefs.hi, [...subPrefs.typeSet].sort().join('+'),
    // Task 286: the fingerprint includes a key-derived component (still no
    // key material in track URLs — this fp only lives in the in-memory
    // search cache) — the old first-char+length pair collided when a dead
    // key was replaced by a same-length fix, pinning the failed provider set
    // in the cache for up to 6h after the user corrected the key.
    // run-6 security-audit fix (informational): the tail component carried
    // the last 4 chars of each key in process memory — the exact class
    // run-5 removed from authCooldown (keyFingerprint below). Same cache
    // semantics: a changed key changes the hash, which changes the fp.
    Object.keys(keys).sort().map((k) => `${k[0]}:${keys[k].length}:${keyFingerprint(keys[k]).slice(0, 12)}`).join('|'),
    // r19: the toggle (keyed on/off) and the serving HOST now namespace the
    // fingerprint too — the toggle changes the provider set (audit finding),
    // and track URLs are absolute (trackUrlFor), so an install reached via
    // two hosts must not be handed the other host's /subtitle-file URLs.
    opts.keysDisabled ? 'kd1' : 'kd0',
    (() => { try { return new URL(opts.hostUrl || '').origin; } catch { return ''; } })(),
    // Task 275: refs embed ref.k = syncId (materialization resolves keys from
    // the vault/store BY sid). Two installs sharing a title+langs fingerprint
    // must NOT share cached refs — a keyless install's cached tracks carried
    // k:'' and materialized 404 on a keyed install (measured live), and the
    // inverse would resolve ANOTHER install's keys. Namespace by syncId.
    // Task 335: the anon namespace (keyless installs, env-key materialization
    // for every ref) collapses rotatable syncIds into one partition; its refs
    // mint k='' so the shared row always materializes through the env rung —
    // no install can inherit a later-added first-sid key.
    refNamespace].join('~');

  cacheSweep();
  const cached = searchCache.get(fp);
  if (cached) return { tracks: cached.tracks, logs: cached.logs, perProvider: cached.perProvider || {}, keyedAuthIssue: false, unverified: Number(cached.unverified) || 0, shipByProvider: cached.shipByProvider || {} };

  if (searchInflight.has(fp)) {
    try { return await searchInflight.get(fp); } catch { return { tracks: [], logs }; }
  }

  const job = (async () => {
    const q = {
      imdbId: opts.imdbId && /^tt\d+$/i.test(String(opts.imdbId)) ? String(opts.imdbId) : null,
      tmdbId: Number.isFinite(Number(opts.tmdbId)) && Number(opts.tmdbId) > 0 ? Number(opts.tmdbId) : null,
      type: opts.type === 'tv' || opts.type === 'series' ? 'tv' : 'movie',
      season: Number(opts.season) || undefined,
      episode: Number(opts.episode) || undefined,
      releaseName: String(opts.releaseName || ''),
      langSet,
      keys,
    };

    // Task 327 (subtitle fix 3 — user: "Fix it properly now"; the
    // any-language class): natsuki AND anonymous osub are IMDB-KEYED, but
    // tmdb-only requests (the standard addon flow — Stremio/Nuvio address
    // this addon by tmdb ids) never carried an imdb id and the engine never
    // converted. Measured on prod: Inception (tmdb:27205) primary=de/fi →
    // "0 candidates from 4 provider(s)" while the SAME minute granite had
    // 97 rows (no German/Finnish inventory), natsuki's API held German +
    // 2×Finnish rows for tt1375666, and anonymous osub held 4 German rows —
    // both imdb-keyed layers were skipped on an imdbId=null technicality,
    // not an availability truth. One cached conversion (tmdb.js external_ids
    // — map + inflight-deduped, so ONE call per title per boot feeds every
    // later search) heals both layers for every tmdb request: movie, series
    // and the /stream card path alike. A conversion miss degrades to today's
    // behavior (imdb-keyed layers honestly skip; granite/subtitlecat cover).
    if (!q.imdbId && q.tmdbId) {
      try {
        const { getImdbIdFromTmdbId } = await import('./tmdb.js');
        const imdb = await getImdbIdFromTmdbId(fetcher, ctx, { id: q.tmdbId, season: q.season, episode: q.episode });
        const tt = imdb && typeof imdb === 'object' ? imdb.id : imdb;
        if (tt && /^tt\d+$/i.test(String(tt))) {
          q.imdbId = String(tt);
          log(`tmdb→imdb: ${q.tmdbId} → ${q.imdbId}`);
        }
      } catch { /* conversion miss → imdb-keyed layers skip honestly */ }
    }

    // Fire every key-carrying provider in parallel; each bounded by the
    // search timeout inside its adapter. Failures degrade to empty lists.
    // r17: the KEYLESS layer (granite) rides EVERY search — keyed or not —
    // so secondary-language singles + dual pairs exist for users who never
    // pasted an API key (img_5173 class).
    // Task 401: per-provider search wall time (ship-stage instrumentation) —
    // the adapter's own latency is invisible inside the allSettled fan; the
    // finally-hook records it per provider id (jimaku.ms etc.) so prod can
    // tell "searched slow" from "never searched" from "searched fast, 0 hits".
    const pMs = {};
    const active = SUB_PROVIDERS.filter((p) => keys[p.configKey] && SEARCHERS[p.id]);
    // Task 599: keyless layers get the SAME per-provider instrumentation the
    // keyed providers have had since Task 401 — candidates/ms/error ride
    // perProvider so the /subtitles debug header and /debug/subs can say WHY
    // a keyless layer contributed nothing (timeout / upstream rot / honest
    // zero inventory). Counts only — never any secret.
    const kMs = {};
    // Task 624 (the user's "not a single subtitle for all movies and
    // series"): production measured a HEALTHY cold /subtitles round answering
    // at ~19s — past every real player's subtitle-query window — so each new
    // title's first picker open showed ONLY the stream's embedded tracks
    // ("English (2)" in the owner's screenshot) and the addon read as "zero
    // subtitles everywhere". The searcher fan is now tracked individually and
    // the engine resolves a FIRST WAVE: whoever settled inside
    // SUBS_FIRST_WAVE_MS ships its VERIFIED subset (Task 315 doctrine intact —
    // only probe-verified labels ship), the cache entry is
    // forced non-rich (never a 6h pin of a partial set), and the full fan
    // continues: the SAME processing re-runs on the complete candidate list
    // with the caller's inline budget and upgrades the cache in place (the
    // drain's "labels only get more correct" law, now covering the late
    // providers too). SUBS_FIRST_WAVE_MS=0 restores the old
    // wait-for-everything behavior exactly.
    // Task 631 (the user's "still no single subtitle for any movie/series/
    // anime" — production re-measured): the wave STILL shipped at 16.4-19.8s
    // in prod. The 7s wave fired, but the verify probes were NOT deadline-
    // aware — each probe rides a 6s fetch timeout, the worker budget is only
    // checked BETWEEN probes, and a throttled probe retried (+700ms + another
    // 6s) — so the verify wall overran 3500ms by up to ~13s and the "first
    // wave" shipped at 7s + 12s = 19s. The wave is now sized to actually
    // answer inside the player's window: the fan cut drops 7000 → 4500ms and
    // the wave verify wall gets a HARD probe timeout (2.5s) + a budget-aware
    // retry gate, bounding the wave at ~4.5s fan + ≤5s verify ≈ 7-9.5s worst,
    // typically ~5-6s (was 16-21s). The probe-timeout files ride the
    // background re-probe exactly as before (deferred truth, never a loss).
    // Task 635e: 4500 -> 3000 — the 1.9.450 fresh-boot rounds measured the engine
// phase at 9.9-16.8s (wave 4.5s + wave-verify 2.5s + build) — still above the
// player's ~10s window. The wave ships CLAIMED rows (the Task 631 doctrine:
// a timed-out probe is not evidence of a wrong label; confirmed-wrong/dead
// never ship) and the drain + max-age=75 refetch upgrade labels, so an
// earlier cut is safe: nominal first-open ~3s fan + ~1.5s wave-verify +
// build ≈ 5.5-6.5s, inside the window even with mild loop contention.
const FIRST_WAVE_MS = Math.max(0, parseInt(process.env.SUBS_FIRST_WAVE_MS, 10) || 3000);
    // Wave verify budget: the wave must ship INSIDE the player's query
    // window, so it verifies with its own tighter wall (default 2500ms,
    // concurrency 10 → ~20-30 probes) and leaves the rest to the full round.
    // Task 631: 3500 → 2500 with the HARD probe timeout below (the budget
    // alone couldn't hold the wall — in-flight probes overran it by up to
    // 2×6s + retry).
    // Task 635e: 2500 -> 1500 (floor unchanged) — pairs with the 3s wave cut for
// the ~5.5-6.5s nominal first-open; the drain re-probes what the shorter
// window leaves inconclusive (deferred truth, never a loss).
const WAVE_VERIFY_BUDGET_MS = Math.max(1500, parseInt(process.env.SUBS_WAVE_VERIFY_MS, 10) || 1500);
    // Task 625 (the owner's "still not returning any single subtitles"): the
    // wave only fires when the FAN is slow — but the Shawshank cold round
    // measured the fan settling at ~4s and the answer STILL landing at 20.7s,
    // because the route's 9s inline verify wall + build ran AFTER the fan. The
    // response-bearing round now carries a SHIP DEADLINE (opts.shipDeadlineMs,
    // the /subtitles route passes SUBS_SHIP_DEADLINE_MS default 8500): the
    // verify budget shrinks to fit fanMs + verify inside the deadline (floor
    // 1500ms), so a fast-fan round ships inside the player window too; the
    // background drain + the route's max-age=75 refetch upgrade the rest
    // exactly as before. SUBS_SHIP_DEADLINE_MS=0 restores the old
    // wait-for-verify behavior. The continuation round keeps the caller's
    // FULL budget (it is background cache-upgrade work, no player waiting).
    const SHIP_DEADLINE_MS = Math.max(0, parseInt(process.env.SUBS_SHIP_DEADLINE_MS, 10) || 8500);
    // Task 631: SECOND WAVE — prod re-measured the cold first-open class
    // (Pulp Fiction 23.3s -> raceTimeout=1 -> EMPTY picker, Matrix 22.3s,
    // Office 23.6s): under Render load the 4.5s wave cut can land BEFORE any
    // provider has settled, and the fall-through to the full fan ran past the
    // route's 22s race. When the first cut finds no candidates, the wave
    // window holds ONE more cut (default +4.5s = 9s total): every provider
    // that settled by then ships claimed rows (~9s fan + 2.5s verify ≈ 11.5s
    // answer) instead of the 22s race-expired empty. SUBS_SECOND_WAVE_MS=0
    // restores the single-cut behavior.
    const SECOND_WAVE_MS = Math.max(0, parseInt(process.env.SUBS_SECOND_WAVE_MS, 10) || 4500);
    const fanT0 = Date.now();
    const searcherPs = [
      ...active.map((p) => { const t0 = Date.now(); return SEARCHERS[p.id](fetcher, ctx, q, log).finally(() => { pMs[p.id] = Date.now() - t0; }); }),
      ...KEYLESS_SEARCHERS.map((run, i) => { const t0 = Date.now(); return run(fetcher, ctx, q, log).finally(() => { kMs[KEYLESS_IDS[i]] = Date.now() - t0; }); }),
    ];
    const settledState = searcherPs.map(() => ({ done: false, s: null }));
    searcherPs.forEach((pr, i) => {
      pr.then((v) => { settledState[i] = { done: true, s: { status: 'fulfilled', value: v } }; })
        .catch((e) => { settledState[i] = { done: true, s: { status: 'rejected', reason: e } }; });
    });
    const allSettledP = Promise.allSettled(searcherPs);
    let settled = null;
    let earlyWave = false;
    if (FIRST_WAVE_MS > 0) {
      let fanWon = await Promise.race([
        allSettledP.then(() => true),
        new Promise((r) => setTimeout(() => r(false), FIRST_WAVE_MS)),
      ]);
      let waveAt = FIRST_WAVE_MS;
      if (!fanWon) {
        // Task 631 crash fix (prod-measured: GoT S1E1 round-A -> route-catch
        // "Cannot read properties of undefined (reading 'status')" -> EMPTY
        // picker): the old wave list COMPACTED settledState
        // (filter(done).map(s)) — finalize's per-provider loops index
        // settledArr[i] against active.length + keyless count, so ANY
        // unsettled provider at the wave cut shifted every later index AND
        // truncated the tail: settledArr[i] went undefined and s.status
        // threw inside the forEach, rejecting the whole engine job (the
        // route's observed catch then shipped an honest-looking empty). The
        // wave list is now INDEX-ALIGNED with settledState: not-yet-settled
        // providers ride an empty-fulfilled sentinel (candidates 0 — the
        // honest wave snapshot for that provider) instead of being removed.
        // Storm counting (rejCount) is untouched — sentinels are fulfilled.
        const alignedList = () => settledState.map((x) => (x.done && x.s ? x.s : { status: 'fulfilled', value: [] }));
        let doneList = alignedList();
        let hasCands = doneList.some((s) => s.status === 'fulfilled' && Array.isArray(s.value) && s.value.length > 0);
        // Task 631 second wave: when the first cut finds NO settled
        // candidates (the measured Pulp-Fiction class — fan still spinning
        // under load at 4.5s), hold ONE more window before falling through.
        if (!hasCands && SECOND_WAVE_MS > 0) {
          fanWon = await Promise.race([
            allSettledP.then(() => true),
            new Promise((r) => setTimeout(() => r(false), SECOND_WAVE_MS)),
          ]);
          waveAt = FIRST_WAVE_MS + SECOND_WAVE_MS;
          if (!fanWon) {
            doneList = alignedList();
            hasCands = doneList.some((s) => s.status === 'fulfilled' && Array.isArray(s.value) && s.value.length > 0);
          }
        }
        if (!fanWon && hasCands) {
          settled = doneList;
          earlyWave = true;
          log(`first-wave: ${settledState.filter((x) => x.done).length}/${settledState.length} provider(s) settled at ${waveAt}ms — shipping the verified subset now, the full fan continues`);
        }
      }
    }
    if (!settled) settled = await allSettledP;
    const fanMs = Date.now() - fanT0;
    // finalize(settledArr, phase) — the shared processing (per-provider
    // summary → candidates → verify → build → cache → drain). phase:
    //   'wave'         — first-wave early ship (verified subset, non-rich cache)
    //   'primary'      — the response-bearing full round (ship-deadline capped)
    //   'continuation' — background full-fan upgrade (caller's full budget)
    // A non-wave round runs ONLY primary; a wave round runs wave + continuation.
    const finalize = async (settledArr, phase) => {
      // Task 286: per-provider outcome summary — rides the result so the
      // /subtitles debug header can show WHY a keyed provider contributed
      // nothing (auth cooldown / upstream error / zero candidates) instead of
      // only the last engine log. Counts only — never key material.
      // Task 401: the summary also carries the ship-stage instrumentation —
      // ms (the adapter's measured wall time) fills in below; shipped /
      // shippedDual fill in AFTER the track set is built.
      const perProvider = {};
      let keyedAuthIssue = false;
      active.forEach((p, i) => {
        const s = settledArr[i];
        const cands = s.status === 'fulfilled' && Array.isArray(s.value) ? s.value.length : 0;
        const cool = authBlocked(p.id, keys[p.configKey]);
        if (cool) { keyedAuthIssue = true; perProvider[p.id] = { candidates: cands, authCooldownMin: Math.ceil(cool / 60000), note: authCooldown.get(p.id)?.reason || 'auth' }; }
        else if (s.status === 'rejected') { perProvider[p.id] = { candidates: 0, error: String(s.reason?.status ?? s.reason?.message ?? 'error').slice(0, 40) }; }
        else perProvider[p.id] = { candidates: cands };
        if (Number.isFinite(pMs[p.id])) perProvider[p.id].ms = pMs[p.id];
      });
      // Task 599: the keyless outcome rows (same shape; keyedAuthIssue stays a
      // keyed-only concept — a keyless failure never cools the cache TTL).
      KEYLESS_IDS.forEach((pid, j) => {
        const s = settledArr[active.length + j];
        const cands = s?.status === 'fulfilled' && Array.isArray(s.value) ? s.value.length : 0;
        const e = perProvider[pid] = { candidates: cands };
        if (Number.isFinite(kMs[pid])) e.ms = kMs[pid];
        if (s?.status === 'rejected') e.error = String(s.reason?.status ?? s.reason?.message ?? 'error').slice(0, 40);
      });
      const candidates = [];
      for (const s of settledArr) {
        if (s.status === 'fulfilled' && Array.isArray(s.value)) candidates.push(...s.value);
        else if (s.status === 'rejected') log(`provider rejected: ${s.reason?.message || s.reason}`);
      }
      // r19 audit fix: search-time host validation (the granite doctrine, now
      // everywhere) — a candidate whose download URL points outside its own
      // provider's allowlist can only die at materialization (assertAllowedUrl
      // 404s it AFTER the picker already offered it). Drop it here instead:
      // dead UX never reaches the player. Path-shaped refs (subdl's
      // '/subtitle/…' → dl.subdl.com) have no host at search time — they pass.
      const hostValid = (c) => {
        const u = c?.ref?.u;
        if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return true;
        try { return !!assertAllowedUrl(c.ref.p, u); } catch { return false; }
      };
      const hostChecked = candidates.filter((c) => hostValid(c));
      if (hostChecked.length !== candidates.length) log(`hosts: ${candidates.length} → ${hostChecked.length} after search-time allowlist`);
      // Task 267: preference filter runs BEFORE per-language best-picking so a
      // filtered-out candidate can never consume one of the per-lang slots.
      const filtered = filterBySubPrefs(hostChecked, subPrefs);
      if (filtered.length !== hostChecked.length) log(`prefs: ${hostChecked.length} → ${filtered.length} after type/HI filter`);

      // Task 315: ORCHESTRATOR-LEVEL content-language verification — ONE
      // concurrent bounded pass over EVERY provider's candidates (granite,
      // natsuki, subtitlecat, osub + keyed). The r20 per-searcher pass probed
      // perLang=2/max=6 and left 97% of a 107-candidate set unverified — 12
      // Arabic/Devanagari/Han files reached the picker labeled "English"
      // (img_5237/5238: track labeled English rendering Arabic). Whatever this
      // wall-clock budget leaves behind is verified fire-and-forget below and
      // the cached set is upgraded in place. The inline budget adapts to the
      // caller: the /subtitles route (no card deadline attached) passes a
      // larger window so a direct picker-open verifies nearly everything
      // inline; the /stream card path keeps the tight default.
      // Task 636: the response-bearing phase must HOLD the ship deadline too.
      // Prod-measured 2026-11-28 (this task): fan settled 2.9s, verify wall
      // capped 3.1s — but the phase's probes rode the 6s LANG wall (the
      // Task-631 hard-probe law never reached 'primary'), and one in-flight
      // probe + its throttle retry overran the wall → engine 9.5s, response
      // 10.2s, past the player's subtitle-query window (the owner's "no any
      // single subtitles" report on a round whose TRACKS WERE CORRECT). The
      // same wave law now bounds the primary phase: the probe timeout can
      // never exceed (deadline − fan − verify floor), so fan + verify budget
      // + ONE in-flight probe still lands inside the deadline; the budget
      // reserves the same overrun room. The continuation phase (background
      // cache upgrade) keeps the full LANG wall — no player is waiting on it.
      const primaryProbeTimeoutMs = (phase !== 'wave' && SHIP_DEADLINE_MS > 0)
        ? Math.max(2000, Math.min(LANG_VERIFY_PROBE_TIMEOUT_MS, SHIP_DEADLINE_MS - fanMs - 1500))
        : LANG_VERIFY_PROBE_TIMEOUT_MS;
      const vr = await verifyCandidatesDetailed(fetcher, ctx, filtered, langSet, log, { headersFor: probeHeadersForCandidate,
        // Task 631: the wave passes its own HARD probe timeout — the 6s
        // default is what overran the wave's wall by ~12s in prod (budget
        // checks only happen BETWEEN probes; an in-flight 6s probe + its
        // 700ms+6s throttle retry blew straight past 3500ms). 2500ms bounds
        // the worst-case overrun at one in-flight probe per worker; the
        // budget-aware retry gate in verifyCandidatesDetailed keeps the
        // throttle-retry inside the wall too. Files the shorter timeout
        // could not read stay inconclusive → they ride the background
        // re-probe exactly as before (deferred truth, never a loss).
        probeTimeoutMs: phase === 'wave' ? Math.min(2500, WAVE_VERIFY_BUDGET_MS) : primaryProbeTimeoutMs,
        budgetMs: (() => {
          const callerBudget = Number(opts.verifyInlineBudgetMs) > 0 ? Number(opts.verifyInlineBudgetMs) : SUB_VERIFY_INLINE_BUDGET_MS;
          if (phase === 'wave') return WAVE_VERIFY_BUDGET_MS;
          if (phase === 'continuation' || !(SHIP_DEADLINE_MS > 0)) return callerBudget;
          // Task 636: reserve the probe-overrun room (one in-flight probe at
          // primaryProbeTimeoutMs) INSIDE the deadline so fan + budget +
          // overrun ≤ deadline instead of deadline + overrun.
          const capped = Math.max(1500, Math.min(callerBudget, SHIP_DEADLINE_MS - fanMs - primaryProbeTimeoutMs));
          if (capped < callerBudget) log(`ship-deadline: fan settled +${fanMs}ms → verify wall capped ${callerBudget}→${capped}ms (probe wall ${primaryProbeTimeoutMs}ms reserved, answers inside ~${SHIP_DEADLINE_MS}ms)`);
          return capped;
        })() });
      const verified = vr.verified;

      const langLabel = (code) => SUB_LANG_BY_CODE[code]?.name || code;
      // k = capability token, NOT the raw sync id — the token resolves keys
      // server-side (tok→sid map + vault) while leaking nothing if the URL
      // is exposed (subtitle picker URL fallback, copy-url, logs).
      // Task 335: anon-namespace rows mint k='' refs — every shared-row
      // materialization deterministically resolves envProviderKeys().
      const installTok = refNamespace === 'anon' ? '' : installTokenForSid(opts.syncId);
      if (installTok) rememberInstallToken(opts.syncId);
      const refOf = (cand) => ({ ...cand.ref, k: installTok });

      // Task 315: track building extracted into buildTrackSet(cands) so the
      // background verification upgrade can rebuild the FULL set (duals +
      // singles + honest relabels) from the merged candidate list and replace
      // the cached entry — labels only ever get MORE correct between rounds.
      // Task 315: the 3rd arg excludes candidates whose probes stayed
      // INCONCLUSIVE (throttled/timeout even after the bg pass): a picker must
      // never show a label nobody has verified — those tracks reappear the
      // moment a probe reads them (deferred truth, never a permanent loss).
      // Task 320: per-language VARIANT ceiling (after clone dedup). Task 278's
      // unlimited-per-language order was about never CUTTING a selected
      // language's tracks — but the live result (Barbie: 253 en-claimed rows,
      // most token-identical release copies) is itself the user's new report
      // (img_5241/5242/5244/5245: a 150+-row wall of identical "English
      // (PhoeniX)" entries burying every other language AND the dual tracks).
      // Content-clone dedup collapses identical files first; the ceiling then
      // bounds genuinely distinct sync variants per language at 16 — far above
      // any useful sync-choice count, far below the wall.
      const MAX_VARIANTS_PER_LANG = 16;
      const buildTrackSet = (cands, relabeledCodes, throttledSet, fingerprints) => {
        const skipSet = throttledSet || null;
        const bl = bestCandidatesPerLang(cands);
        const tracks = [];
        const push = (ref, lang, langName, label, dual = false) => {
          const url = trackUrlFor(opts.hostUrl, ref);
          if (!url) return;
          tracks.push({ id: `phoenix-${tracks.length + 1}`, url, lang, langName, label, dual });
        };
        const ship = (cand) => !(skipSet && skipSet.has(cand));
        // Task 320: per-language clone dedup + variant ceiling iterator.
        // fingerprints = Map candidate → contentFingerprint (probed files only;
        // unprobed candidates keep shipping — no evidence, no dedup). Returns
        // the deduped, capped candidate list for one language.
        const dedupedPerLang = (arr, fps) => {
          const seenFp = new Set();
          const outArr = [];
          let clones = 0;
          for (const c of arr) {
            const fp = fps ? fps.get(c) : null;
            if (fp) {
              if (seenFp.has(fp)) { clones++; continue; }
              seenFp.add(fp);
            }
            outArr.push(c);
            if (outArr.length >= MAX_VARIANTS_PER_LANG) break;
          }
          if (clones) log(`dedup: ${clones} content-clone(s) collapsed`);
          return outArr;
        };

      // DUAL mode: ONE merged track per primary×secondary pair with candidates
      // (user order respected). Task 278 measured the old shape dropping pairs
      // twice over: secondary list [en, es] with primary en produced ZERO duals
      // (the same-language guard did `break`, killing the whole inner loop —
      // any primary/secondary overlap silently disabled dual) and multiple
      // secondaries shipped only the FIRST pair (en+es; en+fr never listed).
      // Both are real "dual subtitles are not working" reports. Single tracks
      // for BOTH lists follow as fallbacks — turning the toggle off or picking
      // a single track in the player both behave as expected.
      // Task 316 (user: "Make dual subtitles work for any language for both
      // dual subtitles language"): the pair list must not depend on which box
      // the user put the languages in. Measured live: any primary×secondary
      // pair materializes (ar+fr, zh+ko, es+pt-br all verified end-to-end on
      // prod), but selecting BOTH languages in the PRIMARY list (secondary
      // empty) silently produced ZERO duals — `primary.length &&
      // secondary.length` gated the whole loop on the second list. That is
      // the configure UI's most natural gesture for "dual X+Y" and it shipped
      // nothing. Now: when the secondary list is empty and ≥2 primaries are
      // selected, the pair list IS the primary set (first-listed = primary
      // side of each pair, both orders bounded by MAX_DUAL_TRACKS). The
      // explicit primary×secondary contract is unchanged.
      const dualPrimaries = opts.dual && primary.length
        ? (secondary.length ? primary : (primary.length >= 2 ? primary : []))
        : [];
      const dualSecondaries = opts.dual && secondary.length ? secondary : (opts.dual && !secondary.length ? primary : []);
      if (dualPrimaries.length && dualSecondaries.length) {
        dualLoop:
        for (const pl of dualPrimaries) {
          const pCands = (bl.get(pl) || []).filter(ship);
          if (!pCands.length) { log(`dual: no candidates for primary ${pl}`); continue; }
          for (const sl of dualSecondaries) {
            if (pl === sl) continue; // same-language dual is meaningless (strelingo guard) — skip, don't stop
            const sCands = (bl.get(sl) || []).filter(ship);
            if (!sCands.length) continue;
            // Task 285 (repo same-to-same): the dual ref carries up to
            // MAX_PAIR_ATTEMPTS ranked (main, trans) pairs. Materialization
            // merges the first pair whose matchRate clears the repo's 0.85
            // QUALITY_GATE_THRESHOLD, else serves the best pair seen — the
            // repo's selectAndMergeBestPair policy applied to our providers'
            // ranked candidate lists.
            const alts = [];
            for (let i = 0; i < pCands.length && alts.length < MAX_PAIR_ATTEMPTS - 1; i++) {
              for (let j = 0; j < sCands.length && alts.length < MAX_PAIR_ATTEMPTS - 1; j++) {
                if (i === 0 && j === 0) continue;
                alts.push([refOf(pCands[i]), refOf(sCands[j])]);
              }
            }
            push(
              { p: 'dual', a: refOf(pCands[0]), b: refOf(sCands[0]), k: installTok, m: osub3(pl), t: osub3(sl), alts },
              // Task 320 (user: "still no dual subtitles languages"): the lang
              // code MUST stay a single primary-side ISO code ('en'), not the
              // 'en+ko' pair — Nuvio's picker renders ONLY "lang (addonName)"
              // through its own language table (memory §pickers: the label
              // field never reaches it), and 'en+ko' has no table entry, so
              // every dual track rendered unmappable/hidden and the user's
              // picker showed zero duals even when the engine shipped them
              // (prod-measured: 4 duals on every rich round). Under the
              // primary code the dual renders inside the primary language's
              // group — where the engine already ranks it FIRST (duals push
              // before singles) — and Stremio additionally shows the
              // "Dual (ENG+KOR) - …" label. The PAIR text stays in
              // langName/label for every player that can show it.
              pl,
              `Dual: ${langLabel(pl)} + ${langLabel(sl)}`,
              // Repo's SubtitlesName format, verbatim: "Dual (ENG+TUR) - English + Turkish"
              `Dual (${osub3(pl).toUpperCase()}+${osub3(sl).toUpperCase()}) - ${langLabel(pl)} + ${langLabel(sl)}`,
              true,
            );
            if (tracks.filter((t) => t.dual).length >= MAX_DUAL_TRACKS) {
              log(`dual: MAX_DUAL_TRACKS (${MAX_DUAL_TRACKS}) reached — remaining pairs bounded`);
              break dualLoop;
            }
          }
        }
      }

      // Single tracks: both language lists (primary first), ALL ranked
      // candidates per lang (Task 278 unlimited), bounded only by the overall
      // MAX_SINGLE_TRACKS ceiling.
      // Task 285 r16 (img_5161 — user: "no random subtitle strings in
      // players"): the label used to embed a 26-character fragment of the
      // scene-release name (frieren.s01e01.1080p.W…) that rendered in the
      // player's subtitle picker as random noise after the language name.
      // Labels are now clean "English (SubDL)"; same-language alternates get
      // a plain ordinal ("English (SubDL) #2") so the Task 278 multi-
      // candidate sync doctrine (a bad-sync track has an alternate one tap
      // away) stays usable without leaking release-name garbage.
      // Task 599: the singles ship order — explicit selections first (their
      // order preserved), then the REST of the wanted set (the all-languages
      // fallback fills the unselected codes; ALL_LANG_CODES starts with en so
      // the unconfigured face still leads with English).
      for (const code of [...new Set([...primary, ...secondary, ...wanted])]) {
        // Task 402 (user: "tune the en-only jimaku behavior — its anime ladder
        // currently answers 0 candidates without ja selected"): candidates with
        // ALT codes (jimaku bilingual "Japanese + English" files claim their
        // truthful primary 'ja' — kana content keeps the verify wall at
        // keep:true — but carry alts:['en']) ALSO join the bucket of a SELECTED
        // language they serve, while their own primary is NOT selected (a
        // selected primary already pushes them from its own bucket — never a
        // double row). The pushed track rides the SELECTED code so the picker
        // groups it where the user is looking, with the honest bilingual
        // langName intact.
        const altArr = cands.filter((c) => c && Array.isArray(c.alts) && c.alts.includes(code)
          && c.langCode !== code && !langSet.has(c.langCode));
        if (altArr.length) log(`alts: ${altArr.length} bilingual candidate(s) also serve ${code}`);
        const arr = dedupedPerLang([...(bl.get(code) || []), ...altArr].filter(ship), fingerprints);
        const labelCount = {};
        for (const c of arr) {
          const base = `${langLabel(code)}${c.provider ? ` (${c.provider})` : ''}`;
          labelCount[base] = (labelCount[base] || 0) + 1;
          push(refOf(c), langSet.has(c.langCode) ? c.langCode : code, c.langName, labelCount[base] > 1 ? `${base} #${labelCount[base]}` : base);
          if (tracks.length >= MAX_SINGLE_TRACKS + MAX_DUAL_TRACKS) break;
        }
      }
        // Task 315: relabel-introduced languages ship under their TRUE name
        // even when the user never selected them — these files already shipped
        // under a false claim (Arabic inside the 'en' bucket), so honest
        // relabeling must not silently remove a track the user was watching.
        // Dual pairing for them rides byLang above when they are selected as
        // secondary; here they surface as honest singles.
        for (const code of relabeledCodes || []) {
          if (primary.includes(code) || secondary.includes(code)) continue; // already pushed above
          const arr = dedupedPerLang((bl.get(code) || []).filter(ship), fingerprints);
          const labelCount = {};
          for (const c of arr) {
            const base = `${langLabel(code)}${c.provider ? ` (${c.provider})` : ''}`;
            labelCount[base] = (labelCount[base] || 0) + 1;
            push(refOf(c), c.langCode, c.langName, labelCount[base] > 1 ? `${base} #${labelCount[base]}` : base);
            if (tracks.length >= MAX_SINGLE_TRACKS + MAX_DUAL_TRACKS) break;
          }
        }
        return tracks;
      };
      // Task 315 (user doctrine): the /subtitles route runs with
      // excludeThrottled — a picker never shows a label nobody verified. The
      // /stream card path keeps them (subs chips ride content, and the bg
      // upgrade heals the shared cache within the minute either way).
      // Task 631 — the WAVE is the exception, and prod proved it must be:
      // the wave's probes read with a hard 2.5s timeout under Render load,
      // so on slow rounds the wave verified NOTHING, dropped everything,
      // fell through to the full fan and the route's 22s race shipped an
      // EMPTY picker (measured: Breaking Bad S1E1 32.7s → 0 tracks, AoT S1E1
      // 24.1s → 0 tracks — while round-2 after the drain answered 101/92
      // tracks). An inconclusive probe is NOT evidence of a wrong label —
      // the claimed language is the provider's own declaration, the same
      // contract every other subtitle addon ships — so the wave now ships
      // verified rows first and CLAIMED rows underneath them. Confirmed-
      // wrong/dead files (404/410/html/stub/wrong-language verdicts) still
      // never ship anywhere. The full round keeps the route's
      // excludeThrottled doctrine and the drain's relabels upgrade the set
      // through max-age=75 exactly as before.
      const waveShipsClaimed = phase === 'wave';
      const tracks = buildTrackSet(
        waveShipsClaimed ? verified : (opts.excludeThrottled ? verified.filter((c) => !(vr.throttledSet && vr.throttledSet.has(c))) : verified),
        vr.relabeledCodes,
        waveShipsClaimed ? null : (opts.excludeThrottled ? vr.throttledSet : null),
        vr.fingerprints,
      );
      log(`${candidates.length} candidates → ${tracks.length} tracks from ${active.length + KEYLESS_SEARCHERS.length} provider(s)`);

      // Task 401: SHIP-STAGE instrumentation — count what actually SHIPPED per
      // provider. The search-stage perProvider.candidates counts raw rows; the
      // ship stage is everything AFTER (verify-wall verdicts, preference
      // filter, clone dedup, variant ceilings, track ceilings, picker
      // excludeThrottled) and until now its per-provider outcome was
      // invisible: a jimaku round returning 12 candidates that shipped 0
      // tracks was indistinguishable from one that shipped 12. The final track
      // URLs are decoded back to their refs (the same decode the /subtitles
      // route already uses for labels) — singles count by ref.p; dual pairs
      // count BOTH side refs (a jimaku file inside Dual(en+ja) is a jimaku
      // ship). Keyless layers included — the map is the honest whole.
      const shipCountsFor = (list) => {
        const out = {};
        for (const t of Array.isArray(list) ? list : []) {
          try {
            const m = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(t?.url || ''));
            const ref = m ? decodeTrackRef(m[1]) : null;
            if (!ref?.p) continue;
            if (ref.p === 'dual') {
              for (const side of [ref.a, ref.b]) {
                if (side?.p) { const e = out[side.p] = out[side.p] || { singles: 0, duals: 0 }; e.duals++; }
              }
            } else { const e = out[ref.p] = out[ref.p] || { singles: 0, duals: 0 }; e.singles++; }
          } catch { /* ship counting is best-effort — never breaks the result */ }
        }
        return out;
      };
      const shipByProvider = shipCountsFor(tracks);
      for (const [pid, sc] of Object.entries(shipByProvider)) {
        if (perProvider[pid]) { perProvider[pid].shipped = sc.singles; perProvider[pid].shippedDual = sc.duals; }
      }
      // The ship summary rides as the LAST engine log line — StreamResolver's
      // /stream path already logger.info's the last log (auto-prints on prod)
      // and the /subtitles route mirrors it into the debug header's last=.
      // ALWAYS present (even on empty sets) — the 0-shipped round is exactly
      // the diagnostic case the instrumentation exists for.
      const shipLine = Object.entries(shipByProvider)
        .map(([pid, sc]) => `${pid}=${sc.singles}s${sc.duals ? `+${sc.duals}d` : ''}`)
        .join(' ') || '(none)';
      log(`ship${phase === "wave" ? " [first-wave]" : phase === "continuation" ? " [upgrade]" : ""}: ${tracks.length} tracks → ${shipLine}`);

      // Task 286: the result carries the per-provider outcome summary for the
      // /subtitles debug header. A round where any keyed provider was auth-
      // cooled or rejected caps the cache at the POOR ttl (10min) — a 6h rich
      // pin would outlive both the cooldown AND a same-length key fix, serving
      // keyless-only sets long after the real cause healed.
      const result = { tracks: tracks.slice(0, MAX_SINGLE_TRACKS + MAX_DUAL_TRACKS), logs, perProvider, keyedAuthIssue, unverified: vr.unprobed.length, shipByProvider };
      // Task 624: distinguish an honest zero-inventory round (all providers
      // answered, nobody stocked this title) from a STORM round (most of the
      // fan errored — CPU starvation, upstream outage). A storm's empty set is
      // never cached: the next picker open retries instead of serving a sticky
      // 5-min empty (the user's "zero subtitles everywhere" persistence).
      const rejCount = settledArr.filter((s) => s.status === 'rejected').length;
      const stormHit = rejCount > 0 && rejCount * 2 >= settledArr.length;
      const richOk = tracks.length >= 8 && !keyedAuthIssue;
      if (tracks.length) searchCache.set(fp, { ts: Date.now(), tracks: result.tracks, logs, rich: (phase === 'wave' ? false : richOk), unverified: vr.unprobed.length, shipByProvider, perProvider });
      else if (!stormHit) searchCache.set(fp, { ts: Date.now(), tracks: [], logs, rich: false, unverified: 0, shipByProvider: {}, perProvider });
      else log(`neg-skip: ${rejCount}/${settledArr.length} provider(s) errored — the empty set is NOT cached, the next picker open retries`);
      // Task 320: background verification DRAIN — the Task 315 one-shot pass
      // (30s budget) left a permanent unprobed tail on big buckets: a
      // 326-candidate round probes ~15-25 inline + ~40-60 in the one bg pass,
      // and the remaining ~70-100 shipped their CLAIMED label for the full 6h
      // cache window — the exact mechanism behind "English label, Portuguese
      // content" and "no Korean" (the Korean/Portuguese files sat mislabeled
      // inside the en bucket, never probed, never relabeled, never eligible
      // for dual pairing). The drain now loops up to DRAIN_MAX_PASSES passes:
      // each pass re-probes whoever is still unread (unprobed ∪ throttled),
      // merges verdicts + fingerprints cumulatively, and rebuilds/re-caches
      // the FULL set after every pass — labels only ever get more correct and
      // the picker picks the upgraded set up on its next fetch (the route
      // serves max-age=75 while unverified remain, so Nuvio refetches inside
      // the drain window instead of pinning the pre-drain set for 10 min).
      if (phase !== 'wave' && vr.unprobed.length && tracks.length) {
        const excludeThrottled = Boolean(opts.excludeThrottled);
        (async () => {
          let currentCands = verified;         // cumulative verified candidate list
          let currentFps = vr.fingerprints;    // cumulative fingerprint map
          let mergedCodes = new Set(vr.relabeledCodes);
          let pending = [...vr.unprobed];      // still-unread candidates
          for (let pass = 1; pass <= SUB_VERIFY_DRAIN_MAX_PASSES && pending.length; pass++) {
            const bg = await verifyCandidatesDetailed(fetcher, ctx, pending, langSet, log, { headersFor: probeHeadersForCandidate, budgetMs: SUB_VERIFY_BACKGROUND_BUDGET_MS });
            if (bg.fingerprints && bg.fingerprints.size) {
              currentFps = new Map([...currentFps, ...bg.fingerprints]);
            }
            const leftSet = new Set(pending);
            // Task 315 double-count doctrine per drain pass: the bg copies
            // REPLACE the pending candidates they re-probed (bg.verified covers
            // exactly the readable ones; bg.unprobed models the rest for the
            // next pass). Still-unread candidates drop from the rebuilt set —
            // the Task 315 rebuild already shipped that semantics (deferred
            // truth, never a permanent loss: the drain keeps re-probing them).
            currentCands = [
              ...currentCands.filter((c) => !leftSet.has(c)),
              ...bg.verified,
            ];
            // Deduplicate by candidate identity (belt-and-braces across passes).
            const seen = new Set();
            currentCands = currentCands.filter((c) => (seen.has(c) ? false : (seen.add(c), true)));
            mergedCodes = new Set([...mergedCodes, ...bg.relabeledCodes]);
            pending = bg.unprobed;
            // Picker doctrine: candidates NO pass could read stay out of the
            // cached set for route rounds (deferred truth — they return once
            // a probe can read them).
            const stillUnread = excludeThrottled ? new Set([...(bg.throttledSet || [])]) : null;
            const rebuilt = buildTrackSet(
              currentCands.filter((c) => !(stillUnread && stillUnread.has(c))),
              mergedCodes,
              stillUnread,
              currentFps,
            );
            if (rebuilt.length) {
              const upLogs = [...logs, `lang-verify bg drain p${pass}: +${bg.verified.length} verified, ${pending.length} still unread → cache upgraded (${rebuilt.length} tracks)`];
              // Task 401: the rebuilt set re-derives its ship counts — the
              // cached entry must describe the set it actually holds.
              const upShip = shipCountsFor(rebuilt);
              for (const [pid, sc] of Object.entries(upShip)) {
                if (perProvider[pid]) { perProvider[pid].shipped = sc.singles; perProvider[pid].shippedDual = sc.duals; }
              }
              searchCache.set(fp, { ts: Date.now(), tracks: rebuilt.slice(0, MAX_SINGLE_TRACKS + MAX_DUAL_TRACKS), logs: upLogs, rich: richOk, unverified: pending.length, shipByProvider: upShip, perProvider });
            }
            if (!bg.verified.length && pending.length) {
              // Nothing readable this pass (provider-side throttle window) —
              // one short pause then keep draining, bounded by the pass cap.
              await new Promise((r) => setTimeout(r, 4000));
            }
          }
        })().catch(() => { });
      }
      return result;
    };

    if (earlyWave) {
      const earlyResult = await finalize(settled, 'wave');
      if (earlyResult.tracks.length) {
        // Continuation: the full fan keeps running and the SAME processing
        // upgrades the cache with the complete, fully-verified set. The
        // route's max-age=75 (while unverified remain) makes the player
        // refetch and pick the upgraded set up inside the minute.
        (async () => {
          try {
            const fullSettled = await allSettledP;
            await finalize(fullSettled, 'continuation');
          } catch { /* cache upgrade is best-effort */ }
        })();
        return earlyResult;
      }
      // The wave shipped nothing (zero candidates from every provider that
      // settled inside the fan window — genuinely empty, not an
      // inconclusive-probe class since Task 631 ships claimed) — undo the
      // wave's cache write and fall through to the full fan (the route race
      // still bounds the wait; NEG semantics stay with the full round).
      searchCache.delete(fp);
      settled = await allSettledP;
    }
    return await finalize(settled, 'primary');
  })();

  searchInflight.set(fp, job);
  try {
    return await job;
  } finally {
    searchInflight.delete(fp);
  }
}

// ─── Real-time API key validation (configure UI Test button) ─────────────
// Hits each provider with the pasted key and reports the LIVE verdict.

export async function testSubKey(fetcher, ctx, providerId, key) {
  const t0 = Date.now();
  // Task 466: every verdict carries its honest class (valid/auth/quota/
  // restricted/capacity/error) — the UI chip reads the CLASS, not a message
  // guess, so "Wyzie rejected the key" headlines Invalid (red) rather than
  // Error, a 429 headlines Quota (amber), and a 5xx headlines Busy. The
  // hint argument is authoritative where the branch KNOWS the status (the
  // message text alone can't carry it).
  const finish = (valid, message, classHint) => {
    const msg = String(message || '').slice(0, 140);
    return { provider: providerId, valid: Boolean(valid), message: msg, verdictClass: classHint || classifyTrVerdict(valid, msg), latencyMs: Date.now() - t0 };
  };
  if (!key || typeof key !== 'string' || !key.trim()) {
    // Task 534 (owner: "fix wyzie subs showing invalid not even configured …
    // until then show optional like other 4 providers"): the Task-476 wyzie
    // empty-box probe is RETIRED — an empty box is the same honest
    // 'No key provided' verdict for ALL five providers (the UI renders it as
    // the grey Optional chip). A key must be PRESENT before any provider is
    // probed: Valid/Invalid appear only after the user adds one, exactly like
    // SubSource / SubDL / Jimaku / Subs.ro.
    return finish(false, 'No key provided');
  }
  const k = key.trim();
  const pn = (SUB_PROVIDERS.find((p) => p.id === providerId)?.name) || providerId;
  const headers = { 'User-Agent': UA_PHOENIX, Accept: 'application/json' };
  try {
    switch (providerId) {
      case 'subsource': {
        const r = await fget(fetcher, ctx, 'https://api.subsource.net/api/v1/movies/search?searchType=text&q=inception',
          { headers: { ...headers, 'X-API-Key': k } });
        if (r.status === 200) { authClear('subsource'); return finish(true, 'Key accepted by SubSource'); }
        if (r.status === 401 || r.status === 403) { authFail('subsource', k, `HTTP ${r.status} (test)`); return finish(false, `SubSource rejected the key (HTTP ${r.status})`, 'auth'); }
        return finish(false, `SubSource responded HTTP ${r.status}`, r.status === 429 ? 'quota' : (r.status >= 500 ? 'capacity' : undefined));
      }
      case 'subdl': {
        const r = await fget(fetcher, ctx, 'https://api.subdl.com/api/v1/subtitles?api_key=' + encodeURIComponent(k) + '&imdb_id=tt0111161&type=movie',
          { headers });
        const body = (() => { try { return JSON.parse(r.body); } catch { return {}; } })();
        if (r.status === 200 && body?.status === true) { authClear('subdl'); return finish(true, 'Key accepted by SubDL'); }
        // Task 286: name the measured not_authorized class + the daily quota
        // (subdl.com/developers: free = 2,000 searches / 50 downloads per
        // day) — a key that tested Valid hours earlier can exhaust it and
        // answer exactly this, which read as "the addon lost my key".
        if (body?.error === 'not_authorized' || r.status === 403) {
          authFail('subdl', k, `HTTP ${r.status} not_authorized (test)`);
          return finish(false, 'SubDL rejected the key (not authorized) — key invalid or the free tier is out (2,000 searches / 50 downloads per day, resets daily)', 'auth');
        }
        return finish(false, `SubDL responded HTTP ${r.status}`, r.status === 429 ? 'quota' : (r.status >= 500 ? 'capacity' : undefined));
      }
      case 'wyzie': {
        const r = await fget(fetcher, ctx, 'https://sub.wyzie.io/search?id=tt0111161&key=' + encodeURIComponent(k), { headers });
        if (r.status === 200) { authClear('wyzie'); return finish(true, 'Key accepted by Wyzie'); }
        if (r.status === 401 || r.status === 403) { authFail('wyzie', k, `HTTP ${r.status} (test)`); return finish(false, 'Wyzie rejected the key (invalid or expired — get a free key at sub.wyzie.io)', 'auth'); }
        return finish(false, `Wyzie responded HTTP ${r.status}`, r.status === 429 ? 'quota' : (r.status >= 500 ? 'capacity' : undefined));
      }
      case 'jimaku': {
        const r = await fget(fetcher, ctx, 'https://jimaku.cc/api/entries/search?query=naruto', { headers: { ...headers, Authorization: k } });
        if (r.status === 200) { authClear('jimaku'); return finish(true, 'Key accepted by Jimaku'); }
        if (r.status === 401 || r.status === 403) { authFail('jimaku', k, `HTTP ${r.status} (test)`); return finish(false, `Jimaku rejected the key (HTTP ${r.status})`, 'auth'); }
        return finish(false, `Jimaku responded HTTP ${r.status}`, r.status === 429 ? 'quota' : (r.status >= 500 ? 'capacity' : undefined));
      }
      case 'subsro': {
        // Task 426: Subs.ro speaks the key through the X-Subs-Api-Key header;
        // a known-good public lookup (Inception by imdb) is the ping.
        const r = await fget(fetcher, ctx, 'https://subs.ro/api/v1.0/search/imdbid/1375666?language=en', { headers: { ...headers, 'X-Subs-Api-Key': k } });
        const body = (() => { try { return JSON.parse(r.body); } catch { return {}; } })();
        if (r.status === 200 && body?.status === 200) { authClear('subsro'); return finish(true, 'Key accepted by Subs.ro'); }
        if (r.status === 401 || r.status === 403 || body?.status === 401 || body?.status === 403) { authFail('subsro', k, `HTTP ${r.status} (test)`); return finish(false, 'Subs.ro rejected the key (invalid or expired)', 'auth'); }
        return finish(false, `Subs.ro responded HTTP ${r.status}`, r.status === 429 ? 'quota' : (r.status >= 500 ? 'capacity' : undefined));
      }
      default:
        return finish(false, 'Unknown provider');
    }
  } catch (e) {
    // Fetcher 4xx answers arrive as HttpError (status on e, empty message) —
    // a 401/403 IS the provider's live "invalid key" verdict, not a network
    // failure. Map it honestly (and arm the engine's auth cooldown so the
    // rejected key stops burning upstream rounds until re-armed).
    // Task 474 (owner: "show real time valid/invalid without any mistakes"):
    // TooManyRequestsError (the shared transport's 429 shape) carries url +
    // retryAfter but NO status — the status-based branch below never saw it,
    // so a provider's honest daily/rate cap (measured live: wyzie's free
    // 1,000/day exhausted on 2026-11-06) landed as "Network error: Error"
    // and the chip blamed the KEY with a red Error. Name it: amber Quota —
    // the key is NOT the problem.
    if (e instanceof TooManyRequestsError) return finish(false, `${pn} rate-limited the test (HTTP 429) — the key is fine; the provider's daily/rate cap is reached, try again later`, 'quota');
    const status = e?.status ?? e?.statusCode;
    if (status === 401 || status === 403) {
      authFail(providerId, k, `HTTP ${status} (test)`);
      return finish(false, `${pn} rejected the key (HTTP ${status})`, 'auth');
    }
    if (status === 429) return finish(false, `${pn} rate-limited the test (HTTP 429) — try again shortly`, 'quota');
    if (status >= 500) return finish(false, `${pn} upstream error (HTTP ${status}) — try again shortly`, 'capacity');
    return finish(false, `Network error: ${e?.message || e?.code || (status ? `HTTP ${status}` : String(e?.name || e))}`);
  }
}

// ─── Task 466: keyless-layer live check (configure UI) ────────────────────
// The built-in keyless providers (The Subtitle Database, Stremio Community
// Subtitles, OpenSubtitles V3 mirror, anonymous OS XML-RPC, granite,
// natsuki, subtitlecat) ride every install with zero keys — the UI now
// SHOWS them with honest real-time status instead of hiding the layer.
// Probe title: The Shawshank Redemption (tt0111161 / tmdb 278) in en —
// dense inventory on every layer. tsdb/scs/osv3 are probed DIRECTLY (their
// searchers swallow non-200 into honest empties, which would read "Ready · 0"
// during an outage — the direct probe reads the real status); the scraper
// rungs (granite/natsuki/subtitlecat) and the XML-RPC osub run through their
// exact searchers, where ok = the search completed (a throw = layer down).
const KEYLESS_PROBE_Q = Object.freeze({
  imdbId: 'tt0111161', tmdbId: 278, type: 'movie',
  season: undefined, episode: undefined,
  releaseName: 'The Shawshank Redemption 1994',
  langSet: new Set(['en']), keys: {},
});
export const KEYLESS_CHECK_IDS = Object.freeze(['tsdb', 'scs', 'osv3', 'osub', 'granite', 'natsuki', 'subtitlecat']);
export async function testKeylessProviders(fetcher, ctx) {
  const log = () => {};
  const probe = async (id) => {
    const t0 = Date.now();
    const fail = (message) => ({ id, ok: false, candidates: 0, latencyMs: Date.now() - t0, message: String(message).slice(0, 80) });
    try {
      if (id === 'tsdb') {
        // DIRECT: the searcher maps non-200 → [], so the probe reads status.
        const r = await fget(fetcher, ctx, 'https://api.thesubtitledb.org/v1/by-imdb/tt0111161?lang=eng&limit=100', { headers: { Accept: 'application/json' }, timeoutMs: 12_000 });
        if (r.status !== 200) return fail(`HTTP ${r.status}`);
        const j = JSON.parse(r.body);
        const items = Array.isArray(j?.subtitles?.items) ? j.subtitles.items : [];
        return { id, ok: true, candidates: items.length, latencyMs: Date.now() - t0, message: '' };
      }
      if (id === 'scs') {
        const token = String(process.env.SCS_MANIFEST_TOKEN || '').trim() || SCS_COMMUNITY_TOKEN;
        const r = await fget(fetcher, ctx, `${SCS_API_BASE}/${token}/subtitles/movie/tt0111161/.json`, { headers: { Accept: 'application/json' }, timeoutMs: 14_000 });
        if (r.status !== 200) return fail(`HTTP ${r.status}`);
        const j = JSON.parse(r.body);
        const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
        return { id, ok: true, candidates: rows.length, latencyMs: Date.now() - t0, message: '' };
      }
      if (id === 'osv3') {
        const r = await fget(fetcher, ctx, 'https://opensubtitles-v3.strem.io/subtitles/movie/tt0111161.json', { headers: { Accept: 'application/json' }, timeoutMs: 12_000 });
        if (r.status !== 200) return fail(`HTTP ${r.status}`);
        const j = JSON.parse(r.body);
        const rows = Array.isArray(j?.subtitles) ? j.subtitles : [];
        return { id, ok: true, candidates: rows.length, latencyMs: Date.now() - t0, message: '' };
      }
      const idx = KEYLESS_PROVIDER_IDS.indexOf(id);
      const run = idx >= 0 ? KEYLESS_SEARCHERS[idx] : null;
      if (!run) return fail('searcher missing');
      const rows = await Promise.race([
        run(fetcher, ctx, { ...KEYLESS_PROBE_Q, langSet: new Set(KEYLESS_PROBE_Q.langSet) }, log),
        new Promise((resolve) => setTimeout(() => resolve(null), 15_000)),
      ]);
      if (rows === null) return fail('probe timed out (15s)');
      return { id, ok: true, candidates: Array.isArray(rows) ? rows.length : 0, latencyMs: Date.now() - t0, message: '' };
    } catch (e) {
      const st = e?.status ?? e?.statusCode;
      return fail(st ? `HTTP ${st}` : String(e?.code || e?.message || e));
    }
  };
  const settled = await Promise.all(KEYLESS_CHECK_IDS.map(probe));
  const out = {};
  for (const r of settled) out[r.id] = r;
  return out;
}

// Validate every configured language list against SUB_LANGUAGES (config
// normalizer helper).
export function sanitizeLangList(raw, max = 68) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((c) => String(c).trim().toLowerCase()).filter((c) => SUB_LANG_BY_CODE[c]))].slice(0, max);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return [...new Set(raw.split(',').map((c) => c.trim().toLowerCase()).filter((c) => SUB_LANG_BY_CODE[c]))].slice(0, max);
  }
  return [];
}


