// src/source/Aether.js
// Aether (aether.ist) / Cinecat (beta.cinecat.eu) family — the Fem API gateway
// (fembox.aether.cx) that powers both sites' flagship "Febbox/SuperStream" source.
//
// RE (2026-10-21, task 303):
//   • Both sites are P-Stream-family apps; their primary stream engine is
//     SuperStream (febbox.com / MovieBox). aether exposes it through its own
//     gateway — the self-documented Fem API (https://fembox.aether.cx/):
//       GET /movie/:id?ui=TOKEN        → { sources:[...], subtitles:[...] }
//       GET /tv/:id-:s-:e?ui=TOKEN     → { sources:[...], subtitles:[...] }
//       GET /info/:type/:id            → { tmdb, superstream } mapping (NO token)
//     where :id is the TMDB id and TOKEN is the user's febbox `ui` cookie
//     (exactly what aether.ist / cinecat onboarding ask their users to paste).
//   • PLAYABILITY MEASUREMENT (the decisive one): the fem stream URLs carry
//     the febbox player-internal anti-leech (KEY7=video_quality_list_v4 with
//     EMPTY KEY8). Fetching them answers a {"url":…} refresh-envelope LOOP on
//     the issuing egress and a hard 403 on other IPs — NOT directly playable
//     by Stremio players. The playable URL class is the sign-only one from
//     febbox.com/console/video_quality_list (2Peckle's URL class — prod-proven
//     200/206 for years). So: Leg A (cards) rides the 2Peckle chain —
//     fem /info (token-free) → superstream id → showbox.media/index/share_link
//     → febbox file_share_list (TV: season-folder walk + SxxExx match) →
//     console/video_quality_list with the febbox cookie → ORG direct MKV +
//     4K/1080/720/360 sign-only HLS tiers. Leg B (subtitles) rides the fem
//     JSON — 60+ srt tracks per title, truncated lang names ('engli'/'germa')
//     resolved to ISO codes, per-language dedup + priority order, /subfix-wrapped
//     (extension-less sub bodies), cap 16.
//   • Anonymous SuperStream modules verified live on mbpapi.shegu.net
//     (TripleDES moviebox protocol): Movie_detail/TV_detail open; download
//     modules uid-gated — the cookie-gated video_quality_list is the
//     legitimate playable path.
//   • Mirrors: fembox.aether.mom (docs base) is DNS-dead today (measured);
//     kept in the rotation with health marking for auto-recovery.
//
// Token ladder: per-user config `febbox_ui_token` > env FEBBOX_COOKIES /
// FEBBOX_COOKIE / FEBBOX_API_KEY / FEBBOX_JWT (the same four names 2Peckle's
// getCookie() reads — prod carries the singular). Without any token: honest
// zero + guidance log.
// Task 350: DUAL-RUNG FAILOVER — both rungs stay registered and every
// token-consuming leg walks the candidate list until one PRODUCES CONTENT
// (measured live: a dead token answers a SILENT empty on both upstreams —
// fem 200 {sources:[],subtitles:[]}, module code=0 "upgrade the app" — so
// content is the only honest auth discriminator). The shared memo
// (utils/febboxToken.cjs) reorders candidates good-first, so the steady state
// stays at exactly one dial per leg; a dead front rung costs one extra dial,
// once, then the memo flips (env expired → config serves; config expired or
// absent → env serves; symmetric, no conflicts).
//
// Cards (transport split, fix6 measured): v4 HLS tiers ship RAW — the
// cookie-authenticated resolve issues KEY8-filled URLs whose master/variant/
// segments all play direct from any IP, signs valid ~4h (verified 200/206
// cookie-less, fMP4 + ENG 5.1 audio groups); direct files (KEY1/KEY2 ORG mkv)
// stay cookie-gated and ride requestHeaders → /proxy cookie injection.
// Metadata: height (up to 4K), bytes, codec, sourceType, hdr, bitDepth,
// audioCodec, dub/sub language tokens → countryCodes, and the fem subtitle
// tracks (16, /subfix-wrapped srt) on every card.

import * as cheerio from 'cheerio';
import CryptoJS from 'crypto-js';
import { gotScraping } from 'got-scraping';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { countryCodeTable as countryCodeMap } from '../utils/language.js';
import { Source } from './Source.js';
// Task 337 (run-10, confirmed medium scraper-content-fetch-rungs-egress-policy-parity):
// validateShegu fetches UPSTREAM-RESOLVED URLs while carrying the febbox
// Cookie — a private/refused target must never receive the probe (nor the
// credential on it). The guarded probe enforces entry name+DNS policy,
// connect-time validation on every followed hop and a final-hop re-check;
// the catch below already drops refused probes (card dropped, no leak).
import { guardedProbeFetch, boundedProbeText } from '../utils/guardedProbe.cjs';
// r14 wave-2 (R14-11, run-10 leftover class): Aether was run-10's egress sweep
// target (validateShegu wired) but its BODY reads stayed uncapped — the fem
// gateway JSON leg (res.json()), the module-API fallback rung (r.text()) and
// the fem /info mapping leg (r.json()) all accumulated whole bodies with no
// cap. All three read bounded now (12MB FETCHER_BODY_CAP parity; over-cap
// destroyed in-flight → the legs' existing fail-honest paths answer).
// Task 350: the shared dual-rung febbox token resolver (config + env rungs,
// content-walked failover, good/empty memo). One source of truth for
// Aether/2Peckle/Cinecat/cinecat.cjs.
import { febboxTokenCandidates, markFebboxTokenGood, markFebboxTokenEmpty, febboxCookieAllowedHost } from '../utils/febboxToken.cjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Rotating gateway list — .cx is live + docs-served; .mom is the documented
// base currently DNS-dead (auto-recovers via health marking if it returns).
const FEM_HOSTS = [
  'https://fembox.aether.cx',
  'https://fembox.aether.mom',
];
const HOST_DEAD_MS = 30 * 60 * 1000; // health-mark window per host

// Quality token → height (SuperStream real_quality vocabulary)
function parseHeight(q) {
  const ql = String(q ?? '').toLowerCase();
  if (!ql) return undefined;
  if (ql.includes('4k') || ql === '2160' || ql.includes('2160')) return 2160;
  if (ql.includes('1440')) return 1440;
  if (ql.includes('1080')) return 1080;
  if (ql.includes('720')) return 720;
  if (ql.includes('480')) return 480;
  if (ql.includes('360')) return 360;
  return undefined;
}

function parseSizeBytes(s) {
  if (s == null) return undefined;
  if (typeof s === 'number' && isFinite(s) && s > 0) return s;
  const str = String(s);
  const m = str.match(/([\d.]+)\s*(GB|MB|KB|TB)/i);
  if (m) {
    const val = parseFloat(m[1]);
    const unit = m[2].toUpperCase();
    if (unit === 'TB') return val * 1024 ** 4;
    if (unit === 'GB') return val * 1024 ** 3;
    if (unit === 'MB') return val * 1024 ** 2;
    if (unit === 'KB') return val * 1024;
  }
  const raw = parseFloat(str);
  return isFinite(raw) && raw > 1024 ? raw : undefined;
}

// Cheap fetch with per-host health marking and bounded timeout.
const hostDeadUntil = new Map();

async function femJson(path, token, log) {
  const now = Date.now();
  const hosts = FEM_HOSTS.filter((h) => (hostDeadUntil.get(h) ?? 0) < now);
  const candidates = hosts.length ? hosts : FEM_HOSTS; // all dead → try anyway (recovery probe)
  for (const host of candidates) {
    try {
      const url = `${host}${path}${path.includes('?') ? '&' : '?'}ui=${encodeURIComponent(token)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (!res.ok) {
        log(`fem ${host}${path.split('?')[0]} → HTTP ${res.status}`);
        // 404 on a title = honest not-found on THIS host; don't kill the host.
        if (res.status >= 500 || res.status === 403 || res.status === 429) {
          hostDeadUntil.set(host, Date.now() + HOST_DEAD_MS);
        }
        continue;
      }
      // R14-11: bounded body read (was uncapped res.json())
      const _txt = await boundedProbeText(res, 12 * 1024 * 1024);
      const data = _txt === null ? null : (() => { try { return JSON.parse(_txt); } catch { return null; } })();
      if (!data) { log(`fem ${host} → non-JSON body`); continue; }
      return { data, host };
    } catch (e) {
      const msg = e?.name === 'AbortError' ? 'timeout 12s' : (e?.cause?.code || e?.message || String(e));
      log(`fem ${host}${path.split('?')[0]} failed: ${msg}`);
      hostDeadUntil.set(host, Date.now() + HOST_DEAD_MS);
    }
  }
  return null;
}

// Task 350: the static config>env ladder became the shared candidate walker —
// febboxTokenCandidates(ctx) (memo-ordered config + env rungs) plus this
// content-walked failover wrapper for the fem legs. `want` decides what counts
// as content for the calling leg (streams leg wants sources, subs leg accepts
// either list — a response with sources but zero subs proves the TOKEN, not
// the title's subtitles). A rung that produced content gets the good mark and
// wins; every walked rung that answered empty gets the empty mark (a live
// good mark is never downgraded — see the memo).
async function femJsonWalk(path, cands, log, want) {
  let lastData = null;
  let lastTok = null;
  for (const cand of cands) {
    const data = await femJson(path, cand.token, log);
    if (data) lastData = data;
    if (data && (!want || want(data))) {
      markFebboxTokenGood(cand.token);
      return { data, tok: cand };
    }
    markFebboxTokenEmpty(cand.token);
    lastTok = cand;
  }
  return lastData ? { data: lastData, tok: lastTok } : null;
}

// Task 319: title verification for the fem mapping (word-exact ≥2 chars, or
// ≥3-char containment — same spirit as cinecat's mintTitleMatches, but it must
// not honest-skip short-word titles like "It"/"Up"). Guards the real measured
// class: the same numeric TMDB id can be BOTH a TV show and a movie (1396 =
// Breaking Bad on /info/tv, Mirror 1975 on /info/movie — measured), so a
// series request parsed without its season resolves the MOVIE mapping and the
// upstream mapping itself can drift. An unverified title ships nothing
// (honest zero) instead of another title's streams/subs under this card.
function femTitleMatches(upstreamTitle, requested) {
  const tok = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const up = tok(upstreamTitle);
  const req = tok(requested);
  if (!up.length || !req.length) return false;
  const reqSet = new Set(req);
  for (const w of up) {
    if (w.length >= 2 && reqSet.has(w)) return true;
    if (w.length >= 3 && req.some((r) => r.length >= 3 && (r.includes(w) || w.includes(r)))) return true;
  }
  return false;
}

// Language tokens found in file names / quality labels → country codes.
const LANG_TOKENS = [
  [/\bhindi\b|\bhin\b/i, 'hi'], [/\benglish\b|\beng\b|\bdub(?!s)\b/i, 'en'],
  [/\bjapanese\b|\bjpn\b|\bjap\b/i, 'ja'], [/\bkorean\b|\bkor\b/i, 'ko'],
  [/\bchinese\b|\bzho\b|\bmandarin\b/i, 'zh'], [/\bspanish\b|\besp\b|\blatino\b/i, 'es'],
  [/\btamil\b|\btam\b/i, 'ta'], [/\btelugu\b|\btel\b/i, 'te'],
  [/\bmalayalam\b|\bmal\b/i, 'ml'], [/\bfrench\b|\bfre\b|\bfra\b/i, 'fr'],
  [/\bgerman\b|\bger\b|\bdeu\b/i, 'de'], [/\bportuguese\b|\bpor\b/i, 'pt'],
  [/\barabic\b|\bara\b/i, 'ar'], [/\brussian\b|\brus\b/i, 'ru'],
];

function langCodesFrom(text) {
  const out = [];
  if (!text) return out;
  for (const [re, code] of LANG_TOKENS) {
    if (re.test(text) && !out.includes(code)) out.push(code);
  }
  return out;
}

// ─── fem subtitle lang resolution ───
// The gateway truncates language NAMES to 5 chars ('engli', 'germa', 'spani',
// 'russi', measured on prod 2026-10-21). Resolve truncated names (and ISO
// shapes) to our country-code table via alias prefix matching; unknown values
// pass through as their own lang token (players render them verbatim).
const FEM_LANG_ALIASES = [
  ['en', ['english']], ['de', ['german', 'deutsch']], ['fr', ['french', 'francais']],
  ['es', ['spanish', 'castilian', 'espanol', 'latin']], ['mx', ['latino']],
  ['ru', ['russian']], ['ar', ['arabic']], ['it', ['italian']],
  ['pt', ['portuguese']], ['ja', ['japanese', 'japan']], ['ko', ['korean']],
  ['zh', ['chinese', 'mandarin']], ['hi', ['hindi']], ['ta', ['tamil']],
  ['te', ['telugu']], ['ml', ['malayalam']], ['mr', ['marathi']], ['bl', ['bengali', 'bangla']],
  ['gu', ['gujarati']], ['pa', ['punjabi']], ['kn', ['kannada']],
  ['nl', ['dutch']], ['pl', ['polish']], ['tr', ['turkish']], ['th', ['thai']],
  ['vi', ['vietnamese']], ['id', ['indonesian']], ['hu', ['hungarian']],
  ['cs', ['czech']], ['ro', ['romanian']], ['el', ['greek']], ['fa', ['persian', 'farsi']],
  ['he', ['hebrew']], ['uk', ['ukrainian']], ['sv', ['swedish']], ['da', ['danish']],
  ['fi', ['finnish']], ['no', ['norwegian']], ['bg', ['bulgarian']], ['hr', ['croatian']],
  ['sk', ['slovak']], ['sl', ['slovenian']], ['sr', ['serbian']], ['et', ['estonian']],
  ['lv', ['latvian']], ['lt', ['lithuanian']], ['al', ['albanian']],
];
// extend with language.js names ('Castilian Spanish' → 'casti', etc.) — the
// canonical table stays the single source of truth for display names.
for (const [cc, info] of Object.entries(countryCodeMap)) {
  const key = String(info.language || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 5);
  if (key.length >= 4 && !FEM_LANG_ALIASES.some(([, aliases]) => aliases.includes(key))) {
    FEM_LANG_ALIASES.push([cc, [key]]);
  }
}

function resolveFemLang(rawLang) {
  const v = String(rawLang ?? '').toLowerCase().trim();
  if (!v) return null;
  if (/^[a-z]{2}(?:[-_][a-z]{2,4})?$/.test(v)) return v.slice(0, 2);
  for (const [cc, aliases] of FEM_LANG_ALIASES) {
    for (const a of aliases) {
      if (v === a || (a.length > v.length ? a.startsWith(v) : v.startsWith(a))) return cc;
    }
  }
  return v.slice(0, 5);
}

function femLangLabel(cc) {
  const known = countryCodeMap[cc];
  if (known) return known.language;
  return cc.toUpperCase();
}

// Priority order for the per-language dedup (blockbuster-first), then rest.
const SUB_LANG_PRIORITY = ['en', 'hi', 'es', 'mx', 'fr', 'de', 'ar', 'ru', 'ja', 'ko', 'zh', 'pt', 'it', 'tr'];

function parseStreamMeta(fileName, qualityToken, langToken) {
  const name = String(fileName || '');
  const meta = {};
  if (/hevc|x265|h\.?265/i.test(name)) meta.codec = 'HEVC';
  else if (/x264|h264|avc/i.test(name)) meta.codec = 'AVC';
  if (/remux/i.test(name)) meta.sourceType = 'BluRay Remux';
  else if (/blu ?ray|bdrip/i.test(name)) meta.sourceType = 'BluRay';
  else if (/web[ ._-]?dl/i.test(name)) meta.sourceType = 'WebDL';
  else if (/web[ ._-]?rip/i.test(name)) meta.sourceType = 'WebRip';
  else if (/hd ?rip|hdrip/i.test(name)) meta.sourceType = 'HDRip';
  if (/dolby ?vision|\bdv\b/i.test(name)) meta.hdr = 'Dolby Vision';
  else if (/hdr10\+/i.test(name)) meta.hdr = 'HDR10+';
  else if (/\bhdr\b/i.test(name)) meta.hdr = 'HDR';
  if (/10 ?bit|10-bit/i.test(name)) meta.bitDepth = '10-bit';
  if (/truehd/i.test(name)) meta.audioCodec = 'TrueHD';
  else if (/atmos/i.test(name)) meta.audioCodec = 'Atmos';
  else if (/dd\+|ddp|eac3/i.test(name)) meta.audioCodec = 'DD+';
  else if (/\bdd\b|\bac3\b|\bac-3\b/i.test(name)) meta.audioCodec = 'DD';
  else if (/\bdts(-hd)?\b/i.test(name)) meta.audioCodec = 'DTS';
  // Quality: trust the API token first; fall back to the file name.
  const h = parseHeight(qualityToken)
    || (name.match(/(2160|1440|1080|720|480|360)p\b/i)?.[1] ? parseInt(name.match(/(2160|1440|1080|720|480|360)p\b/i)[1], 10) : undefined)
    || (/org(inal)?$/i.test(String(qualityToken || '').toLowerCase()) && /2160|4k/i.test(name) ? 2160 : undefined);
  if (h) meta.height = h;
  // Languages: file name tokens + the API-provided language token.
  const codes = [...new Set([...langCodesFrom(name), ...langCodesFrom(langToken)])];
  return { meta, codes };
}

// ─── Leg A: the PLAYABLE chain (2Peckle-proven, prod-verified for years) ───
// The fem gateway's stream URLs are player-internal (KEY7/KEY8 anti-leech —
// the shegu CDN answers them with a {url:…} refresh envelope loop, measured
// 2026-10-21; end-user IPs get hard 403). The playable URL class is the
// sign-only one from febbox.com/console/video_quality_list — exactly what
// 2Peckle ships. Chain: fem /info (token-free) → superstream id →
// showbox.media share_link → febbox file_share_list → (TV: season folder)
// → console/video_quality_list with the febbox cookie.
// The chain rides one injectable transport (unit battery swaps it; prod =
// got-scraping).
const FEBBOX_BASE = 'https://www.febbox.com';
const SHOWBOX_BASE = 'https://showbox.media';
const VIDEO_EXT = /\.(mkv|mp4|m4v|mov|avi|ts|webm)$/i;

export const __aetherTestHooks = {
  chainTransport: {
    async get(url, headers = {}, timeoutMs = 12000) {
      const res = await gotScraping.get(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
        timeout: { request: timeoutMs }, throwHttpErrors: false,
      });
      return { status: res.statusCode, text: String(res.body ?? '') };
    },
  },
};

async function chainGet(url, headers = {}, timeoutMs = 12000) {
  try {
    const r = await __aetherTestHooks.chainTransport.get(url, headers, timeoutMs);
    if (r.status !== 200) return { status: r.status };
    return JSON.parse(r.text);
  } catch (e) {
    return { error: e?.cause?.code || e?.message || String(e) };
  }
}

async function getShareCode(superstreamId, type) {
  const url = new URL(`${SHOWBOX_BASE}/index/share_link`);
  url.searchParams.set('id', String(superstreamId));
  url.searchParams.set('type', String(type));
  const data = await chainGet(url.href, {
    'X-Requested-With': 'XMLHttpRequest', Referer: `${SHOWBOX_BASE}/`,
  }, 9000);
  if (data.code !== 1 || !data.data?.link) return null;
  const link = String(data.data.link).replace(/\/$/, '');
  const code = link.split('/').pop();
  return code ? { code, link } : null;
}

async function listShareFiles(shareCode, parentId) {
  const url = new URL(`${FEBBOX_BASE}/file/file_share_list`);
  url.searchParams.set('share_key', shareCode);
  if (parentId) url.searchParams.set('parent_id', String(parentId));
  const data = await chainGet(url.href, { Referer: `${FEBBOX_BASE}/share/${shareCode}` });
  if (data.code !== 1) return [];
  return Array.isArray(data.data?.file_list) ? data.data.file_list : [];
}

function matchEpisodeFile(name, season, episode) {
  const s = String(season);
  const e = String(episode);
  const re = new RegExp(`[._\\s-]?[Ss]0*${s}[Ee]0*${e}[._\\s-]`);
  if (re.test(name)) return true;
  // season-folder layouts name files bare ("E01.mkv", "1.mkv") — accept an
  // episode-only match when the caller already walked the season folder.
  const bare = new RegExp(`(?:^|[._\\s-])E?0*${e}(?:[._\\s-]|$)`);
  return bare.test(name);
}

async function pickEpisodeFile(shareCode, files, season, episode, log) {
  const dirs = files.filter((f) => f.is_dir === 1 || f.is_dir === '1');
  const seasonFolder = dirs.find((d) => String(d.file_name || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(`season${season}`))
    ?? dirs[0];
  if (seasonFolder) {
    const episodes = await listShareFiles(shareCode, seasonFolder.fid);
    const videos = episodes.filter((f) => !(f.is_dir === 1 || f.is_dir === '1') && VIDEO_EXT.test(f.file_name || ''));
    const hit = videos.find((f) => matchEpisodeFile(f.file_name || '', season, episode));
    if (hit) return hit;
    log(`episode file not matched in "${seasonFolder.file_name}" (${videos.length} videos)`);
  }
  // fallback: top-level video files with an episode marker
  const topVideos = files.filter((f) => !(f.is_dir === 1 || f.is_dir === '1') && VIDEO_EXT.test(f.file_name || ''));
  return topVideos.find((f) => matchEpisodeFile(f.file_name || '', season, episode)) || null;
}

async function getQualityRows(shareCode, fid, cookieHeader, log) {
  const url = new URL(`${FEBBOX_BASE}/console/video_quality_list`);
  url.searchParams.set('fid', String(fid));
  url.searchParams.set('share_key', shareCode);
  try {
    const res = await __aetherTestHooks.chainTransport.get(url.href, {
      'User-Agent': UA, Accept: 'application/json',
      Cookie: cookieHeader, Referer: `${FEBBOX_BASE}/share/${shareCode}`,
    }, 10000);
    if (res.status !== 200) { log(`video_quality_list HTTP ${res.status}`); return []; }
    const data = JSON.parse(res.text);
    if (data.code !== 1 || !data.html) return [];
    const $ = cheerio.load(data.html);
    const rows = [];
    $('div.file_quality').each((_, el) => {
      rows.push({
        url: $(el).attr('data-url'),
        quality: $(el).attr('data-quality'),
        size: $(el).find('.size').text().trim(),
      });
    });
    return rows;
  } catch (e) {
    log(`video_quality_list failed: ${e?.message || e}`);
    return [];
  }
}

// Pure helpers exported for the unit battery (shape/parse pins).
export const __aetherInternals = { parseHeight, parseSizeBytes, parseStreamMeta, matchEpisodeFile, resolveFemLang };

// ─── Leg 0: the APP-CLASS module API (ShowBox/SuperStream moviebox protocol) ───
// Contract extracted from the @movie-web/providers febbox embed and verified
// live: mbpapi.shegu.net answers anonymous detail modules (Movie_detail code=1
// measured) and gates the download modules on uid — the febbox ui token IS
// that uid (fem gateway passes it the same way). This is how the febbox/
// ShowBox APPS play: the API issues the CDN URLs signed for the session.
// The share-chain URLs (Leg 3) went leech-locked on 2026-10-21 (KEY7/KEY8 v4
// + 403 on fresh ORG, both egresses, cookie-less) — measured; Leg 0 first.
const MODULE_API_URLS = [
  'https://showbox.shegu.net/api/api_client/index/',
  'https://mbpapi.shegu.net/api/api_client/index/',
];
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
const SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');

function ssEncrypt(str) {
  return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), {
    iv: CryptoJS.enc.Utf8.parse(SS_IV),
  }).toString();
}
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

export const __aetherTestHooks2 = { moduleTransport: null }; // unit override

async function ssSend(data, uid, apiIdx = 0) {
  // Task 318: HOST FALLBACK — the old single-host call pinned
  // MODULE_API_URLS[0] (showbox.shegu.net), which CF-challenges from DC
  // egresses (403 HTML measured on Render + sandbox) while
  // mbpapi.shegu.net answered JSON on the same egresses — the whole Leg 0
  // answered "non-JSON" forever without the fallback. Walk the list: a
  // non-JSON (CF-challenge/HTML/transport) response moves to the next host;
  // the first JSON answer WINS (its code is the leg's honest verdict).
  const doFetch = __aetherTestHooks2.moduleTransport;
  let last = null;
  for (let i = apiIdx; i < MODULE_API_URLS.length; i++) {
    const payload = {
      childmode: '0', app_version: '11.5', appid: SS_APP_ID, lang: 'en',
      expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`,
      platform: 'android', channel: 'Website', uid: uid || '',
      ...data,
    };
    const encryptedData = ssEncrypt(JSON.stringify(payload));
    const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
    const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
    const form = new URLSearchParams();
    form.append('data', Buffer.from(body).toString('base64'));
    form.append('appid', '27');
    form.append('platform', 'android');
    form.append('version', '129');
    form.append('medium', 'Website');
    form.append('token', ssRandomId());
    try {
      const res = doFetch
        ? await doFetch(MODULE_API_URLS[i], {
            method: 'POST',
            headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' },
            body: form.toString(),
          })
        : await (async () => {
            const r = await fetch(MODULE_API_URLS[i], {
              method: 'POST',
              headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' },
              body: form.toString(),
              // Task 621 audit (run-16, M8): per-dial ceiling — one tarpit module
              // host used to consume the whole sequential leg budget.
              signal: AbortSignal.timeout(12000),
            });
            // R14-11: bounded body read (was uncapped r.text()); over-cap →
            // empty text → the existing JSON.parse failure moves to the next
            // host honestly.
            const _t = await boundedProbeText(r, 12 * 1024 * 1024);
            return { status: r.status, text: _t === null ? '' : _t };
          })();
      try { return { status: res.status, ...JSON.parse(res.text) }; } catch { last = { status: res.status, parseError: String(res.text || '').slice(0, 100) }; }
    } catch (e) {
      last = { status: 0, error: e?.message || String(e) };
    }
    // non-JSON / transport error → next host
  }
  return last;
}

// Ship-time validation (gate 1, liveness) + ALWAYS-ON cookie transport:
//   Gate 1: the shegu CDN leech-locked on 2026-10-21 — only ship URLs that
//   answer 200/206 WITH the session cookie (the probe uses the exact fetch
//   the player's proxy will make; what fails here is dead, period).
//   Transport: EVERY surviving card ships requestHeaders {UA, Cookie} →
//   behaviorHints.proxyHeaders → the player injects the cookie at play.
//   Why not a cookie-less "direct" probe from this egress? MEASURED
//   2026-10-21 (1.9.99 regression): the resolved URLs answer 200 cookie-less
//   FROM THE ISSUING EGRESS (Render) but 403 ('KEY7 and KEY8 are required')
//   from a foreign IP seconds later — the sign is egress-bound, so an
//   issuing-egress probe can NEVER prove end-user direct-playability and a
//   gate-2 pass ships dead cards. The cookie-unlock, by contrast, was
//   measured cross-IP (fix4: both egresses + cookie = 200/206 on all tiers),
//   so cookie-carrying cards play from ANY vantage regardless of whether the
//   CDN is in its cookie-bound or any-IP mode — correctness in both worlds.
//   (Relay-load note: if the CDN returns to any-IP signs, a measured
//   foreign-IP probe could re-enable raw shipping — only with a probe that
//   does NOT run on the issuing egress.)
async function validateShegu(results, cookieHeader, log) {
  const kept = [];
  await Promise.all(results.map(async (r) => {
    try {
      // Task 390 (audit-cf-run1: febbox-cookie-transport-unbound): the probe
      // carries the febbox `ui=` session credential — a card whose URL names
      // a host OUTSIDE the febbox/shegu/fem families is a steered/untrusted
      // target and is DROPPED here (fail-closed), never probed with the
      // credential and never shipped with it.
      if (!febboxCookieAllowedHost(r.url?.hostname)) {
        log(`validation: ${r.meta.title} → off-host card (${String(r.url?.hostname || '?').slice(0, 60)}) dropped (cookie host allowlist)`);
        return;
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      // Task 337: guarded probe (was plain fetch) — refusal drops the card.
      const res = await guardedProbeFetch(r.url.href, {
        headers: { 'User-Agent': UA, Cookie: cookieHeader, Range: 'bytes=0-64' },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (res.status === 200 || res.status === 206) kept.push(r);
      else log(`validation: ${r.meta.title} → HTTP ${res.status} (dropped)`);
    } catch (e) {
      log(`validation: ${r.meta.title} → ${e?.name === 'AbortError' ? 'timeout' : (e?.message || e)} (dropped)`);
    }
  }));
  const rank = (r) => ({ 2160: 0, 1440: 1, 1080: 2, 720: 3, 480: 4, 360: 5 }[r.meta.height] ?? 9);
  kept.sort((a, b) => rank(a) - rank(b));
  return kept;
}

export class Aether extends Source {
  constructor(fetcher) {
    super();
    this.id = 'aether';
    this.label = 'Aether';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://aether.ist';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000; // signed CDN URLs — short TTL like 2Peckle's family
  }

  async handleInternal(ctx, _type, id) {
    const log = (m) => console.log(`[aether] ${m}`);
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const isTv = Boolean(tmdbId.season);

    // Task 308: card titles = the REQUESTED title + year (what the user asked
    // for — "showing femboy instead of obsession"), never provider branding.
    // Cached + inflight-deduped in utils (same call Mapple/CineJoy use).
    const [metaName, metaYear] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const safeName = String(metaName || '').trim() || 'Aether'; // never-empty guard
    const safeYear = metaYear ? String(metaYear) : '';

    // 1) Anonymous mapping leg — the fem /info route (token-free) gives the
    //    SuperStream id that anchors the playable share chain. The mapping
    //    title is ALSO the trust oracle for every fem-sourced card/sub below
    //    (femTitleMatches guard — Task 319: same numeric id can be a TV show
    //    AND a movie across /info/tv vs /info/movie — tmdb 1396 measured —
    //    so a type-confused or drifted mapping must not ship its content).
    let ssid = null;
    let femTitleOk = false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const info = await fetch(`https://fembox.aether.cx/info/${isTv ? 'tv' : 'movie'}/${tmdbId.id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer))
        // R14-11: bounded body read (was uncapped r.json())
        .then(async (r) => {
          if (!r.ok) return null;
          const t = await boundedProbeText(r, 12 * 1024 * 1024);
          if (t === null) return null;
          try { return JSON.parse(t); } catch { return null; }
        })
        .catch(() => null);
      if (info?.superstream?.id) {
        const upTitle = String(info.superstream.title ?? '');
        if (femTitleMatches(upTitle, safeName)) {
          ssid = info.superstream.id;
          femTitleOk = true;
          log(`mapping tmdb:${tmdbId.id} → superstream ${ssid} "${upTitle}"`);
        } else {
          log(`mapping tmdb:${tmdbId.id} → "${upTitle}" is NOT "${safeName}" — corrupt mapping window, fem legs skipped`);
        }
      }
    } catch { /* mapping is best-effort enrichment */ }

    // 2) Token ladder (cookie powers video_quality_list; ui token powers the
    //    fem subtitle leg). Task 350: BOTH rungs ride — candidates are
    //    memo-ordered (good-first); every consuming leg walks them and the
    //    rung that produced the stream cards also supplies the ship cookie.
    const cands = febboxTokenCandidates(ctx);
    if (!cands.length) {
      log('no febbox token (set per-user febbox_ui_token config or FEBBOX_COOKIES env) — the Fem API (fembox.aether.cx) needs the febbox ui token aether.ist/cinecat onboarding asks for');
      return [];
    }
    let activeTok = cands[0];
    let cookieHeader = `ui=${activeTok.token}`;

    const titleBase = isTv ? `S${String(tmdbId.season).padStart(2, '0')}E${String(tmdbId.episode || 1).padStart(2, '0')}` : '';
    const results = [];
    const seen = new Set();

    const buildCard = (urlStr, fmt, qToken, sizeTok, fileName, langTok) => {
      let u;
      try { u = new URL(urlStr); } catch { return null; }
      if (!/^https?:$/.test(u.protocol) || seen.has(u.href)) return null;
      seen.add(u.href);
      const { meta: parsed, codes } = parseStreamMeta(fileName, qToken, langTok);
      const bytes = parseSizeBytes(sizeTok);
      const countryCodes = new Set([CountryCode.multi, ...codes]);
      if (!codes.length) countryCodes.add('en');
      const isOriginal = !parsed.height
        && (/org/i.test(String(qToken || '')) || /\.original\./i.test(String(fileName || '')));
      const hLabel = parsed.height === 2160 ? '4K' : parsed.height ? `${parsed.height}p` : isOriginal ? 'Original' : 'Auto';
      return {
        url: u,
        format: fmt,
        meta: {
          countryCodes: [...countryCodes],
          title: `${safeName}${safeYear ? ` (${safeYear})` : ''}${titleBase ? ` • ${titleBase}` : ''} • ${hLabel}`,
          sourceId: this.id,
          sourceLabel: this.label,
          ...parsed,
          // Task 505: the febbox file_name rides the parse-only releaseName
          // channel — enrichMeta/PTT/badges fill every tag it carries
          // (parseStreamMeta keeps its discrete fields; the raw string was
          // dropped before this attach).
          ...(typeof fileName === 'string' && fileName && { releaseName: String(fileName).slice(0, 200) }),
          ...(isFinite(bytes) && bytes > 0 ? { bytes } : {}),
        },
      };
    };

    // 3) Leg 0 — the app-class module API (uid = the febbox token): this is
    //    how the febbox/ShowBox apps themselves play. downloadurl_v3 issues
    //    session-signed CDN paths + real sizes; srt lists ride the same API.
    if (ssid) {
      // Task 350: walk the rungs — first token whose module list comes back
      // non-empty wins (and supplies the ship cookie); the measured dead-uid
      // shape (code=0) is indistinguishable from an empty title, so the walk
      // is the failover, and the memo keeps repeat resolves single-dial.
      let modWon = false;
      let lastMod = null;
      for (const cand of cands) {
        const mod = isTv
          ? await ssSend({ module: 'TV_downloadurl_v3', tid: ssid, season: tmdbId.season, episode: tmdbId.episode || 1, oss: '1', group: '' }, cand.token)
          : await ssSend({ module: 'Movie_downloadurl_v3', mid: ssid, oss: '1', group: '' }, cand.token);
        lastMod = mod;
        if (mod?.code === 1 && Array.isArray(mod.data?.list) && mod.data.list.length) {
          markFebboxTokenGood(cand.token);
          activeTok = cand;
          cookieHeader = `ui=${cand.token}`;
          for (const q of mod.data.list) {
            if (!q?.path) continue;
            const card = buildCard(q.path, /\.m3u8(\?|$)/i.test(String(q.path)) ? Format.hls : Format.mp4,
              q.real_quality, q.size_str ?? q.size, q.file_name ?? '', q.lang ?? '');
            if (card) results.push(card);
          }
          log(`module API: ${mod.data.list.length} qualities → ${results.length} cards (rung ${cand.rung})`);
          modWon = true;
          break;
        }
        markFebboxTokenEmpty(cand.token);
      }
      if (!modWon) {
        log(`module API: ${lastMod?.code === 0 ? JSON.stringify(lastMod?.msg) : `code=${lastMod?.code} status=${lastMod?.status}`}${lastMod?.parseError ? ' (non-JSON)' : ''} on every rung — falling to the share chain`);
      }
    }

    // 4) Leg 3 — febbox share chain (2Peckle URL class). Run only when Leg 0
    //    came up empty; all shegu cards validated + cookie-header'd at ship.
    if (results.length === 0 && ssid) {
      const sc = await getShareCode(ssid, isTv ? 2 : 1) ?? await getShareCode(ssid, 1);
      if (sc) {
        const files = await listShareFiles(sc.code);
        let target = null;
        if (isTv) target = await pickEpisodeFile(sc.code, files, tmdbId.season, tmdbId.episode || 1, log);
        else {
          const videos = files.filter((f) => !(f.is_dir === 1 || f.is_dir === '1') && VIDEO_EXT.test(f.file_name || ''));
          // prefer the largest file (the real rip; samples/thumbs are tiny)
          target = videos.sort((a, b) => (b.file_size || b.size || 0) - (a.file_size || a.size || 0))[0] || null;
        }
        if (target) {
          log(`share file: "${target.file_name}" (fid ${target.fid})`);
          // Task 350: quality rows walk the rungs too — the winning rung
          // becomes the ship cookie for these cards.
          let rows = [];
          for (const cand of cands) {
            rows = await getQualityRows(sc.code, target.fid, `ui=${cand.token}`, log);
            if (rows.length) {
              markFebboxTokenGood(cand.token);
              activeTok = cand;
              cookieHeader = `ui=${cand.token}`;
              break;
            }
            markFebboxTokenEmpty(cand.token);
          }
          for (const row of rows) {
            if (!row.url) continue;
            const card = buildCard(row.url, /\.m3u8(\?|$)/i.test(String(row.url)) ? Format.hls : Format.mp4,
              row.quality, row.size, target.file_name, '');
            if (card) results.push(card);
          }
          log(`quality rows: ${rows.length} → ${results.length} cards`);
        } else {
          log(isTv ? 'no episode file matched in the share' : 'no video file in the share');
        }
      } else {
        log('share_link returned no code (no share for this title)');
      }
    } else if (results.length === 0) {
      log('no superstream mapping — share chain skipped');
    }

    // 5) Leg 4 — the fem gateway's OWN stream list (Task 319: measured live —
    //    the gateway now mints uid-signed v4 HLS tiers + ORG mp4 whose URLs
    //    answer 200/206 cookie-less (KEY8 embeds the token's uid, so the sign
    //    is token-bound, not IP-bound). Runs LAST and only when Leg 0/3 came
    //    up empty: same-content tiers, so shipping both would duplicate cards;
    //    this covers the windows where the console/share chain HTML-challenges
    //    but the gateway serves. The gateway flaps between live and
    //    {sources:[],subtitles:[]} windows (measured) — an empty window is a
    //    no-op, never a fake card.
    if (results.length === 0 && femTitleOk) {
      const femSrcPath = isTv ? `/tv/${tmdbId.id}/${tmdbId.season}/${tmdbId.episode || 1}` : `/movie/${tmdbId.id}`;
      const walked = await femJsonWalk(femSrcPath, cands, log,
        (d) => Array.isArray(d?.data?.sources) && d.data.sources.length > 0);
      const femSrc = walked?.data ?? null;
      if (walked?.tok && Array.isArray(femSrc?.data?.sources) && femSrc.data.sources.length) {
        activeTok = walked.tok;
        cookieHeader = `ui=${walked.tok.token}`;
      }
      const srcList = femSrc?.data?.sources;
      if (Array.isArray(srcList) && srcList.length) {
        for (const s of srcList) {
          if (!s?.url) continue;
          const card = buildCard(s.url, /\.m3u8(\?|$)/i.test(String(s.url)) ? Format.hls : Format.mp4,
            s.quality, s.size, '', '');
          if (card) results.push(card);
        }
        log(`fem sources: ${srcList.length} tiers → ${results.length} cards`);
      } else if (femSrc) {
        log(`fem sources: gateway window closed (${Array.isArray(srcList) ? '0 tiers' : 'shape ' + JSON.stringify(femSrc.data ?? {}).slice(0, 80)})`);
      }
    }

    // 6) Ship-time validation + ALWAYS-ON cookie transport (see validateShegu):
    //    gate 1 kills dead URLs (cookie probe); EVERY survivor ships
    //    requestHeaders (Cookie) → behaviorHints.proxyHeaders → the player
    //    injects the session cookie at play. No issuing-egress "direct"
    //    classification — that probe measured 200-from-Render/403-from-user
    //    and shipped dead cards in 1.9.99.
    let finalCards = results;
    if (results.length) {
      finalCards = await validateShegu(results, cookieHeader, log);
      for (const c of finalCards) {
        // Task 390: the cookie ship is host-bound too (defense-in-depth —
        // every survivor already passed the allowlist in validateShegu).
        c.requestHeaders = febboxCookieAllowedHost(c.url?.hostname)
          ? { 'User-Agent': UA, Cookie: cookieHeader }
          : { 'User-Agent': UA };
      }
      log(`validation: ${results.length} → ${finalCards.length} playable cards (cookie rides every card via proxyHeaders)`);
    }

    // 7) SUBTITLE leg — fem /movie|/tv JSON (token; subtitle tracks are the
    //    real deal — truncated lang names → ISO codes, per-lang dedup,
    //    /subfix-wrapped, cap 16; the stream half of this response is Leg 4's
    //    input when the console legs are closed).
    let subs = [];
    // Task 319: subs ride the same fem paths as Leg 4 — they carry the same
    // wrong-show exposure on a corrupt mapping window, so the same title
    // oracle gates them (unverified mapping = no subs, honest zero).
    const femPaths = isTv
      ? [`/tv/${tmdbId.id}/${tmdbId.season}/${tmdbId.episode || 1}`, `/tv/${tmdbId.id}-${tmdbId.season}-${tmdbId.episode || 1}`]
      : [`/movie/${tmdbId.id}`];
    let fem = null;
    if (femTitleOk) {
      for (const fp of femPaths) {
        // Task 350: the subs walk accepts EITHER list as content — a response
        // carrying sources but zero subs proves the token healthy (no re-dial
        // of the second rung for a genuinely sub-less title).
        const walked = await femJsonWalk(fp, cands, log,
          (d) => (Array.isArray(d?.data?.subtitles) && d.data.subtitles.length > 0)
              || (Array.isArray(d?.data?.sources) && d.data.sources.length > 0));
        if (walked) { fem = walked.data; break; }
      }
    }
    const subList = fem?.data?.subtitles;
    if (Array.isArray(subList) && subList.length) {
      try {
        const hostUrl = ctx?.hostUrl ? new URL(ctx.hostUrl) : null;
        const byLang = new Map();
        for (const s of subList) {
          const rawUrl = s?.url || s?.file_path || s?.link;
          const rawLang = s?.lang || s?.language || s?.lang_code;
          const cc = resolveFemLang(rawLang);
          if (!rawUrl || !cc || byLang.has(cc)) continue;
          byLang.set(cc, String(rawUrl));
        }
        const ordered = [...byLang.entries()].sort((a, b) => {
          const ia = SUB_LANG_PRIORITY.indexOf(a[0]); const ib = SUB_LANG_PRIORITY.indexOf(b[0]);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        subs = ordered.slice(0, 16).map(([cc, url], i) => {
          let finalUrl = url;
          if (hostUrl) {
            const sf = new URL('/subfix', hostUrl);
            sf.searchParams.set('url', url);
            finalUrl = sf.href;
          }
          return { id: `aether-sub-${cc}-${i}`, url: finalUrl, lang: cc, label: femLangLabel(cc) };
        });
        log(`fem subtitles: ${subList.length} → ${subs.length} tracks`);
      } catch { /* no hostUrl — subs ship direct */ }
    } else if (fem) {
      log(`fem subtitles: ${Array.isArray(subList) ? 0 : 'shape ' + JSON.stringify(fem.data ?? {}).slice(0, 200)}`);
    }
    if (subs.length) for (const r of finalCards) r.meta.subtitles = subs;

    // Cap: the gateway returns a handful of quality tiers; 12 is generous.
    return finalCards.slice(0, 12);
  }
}
