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
//       GET /hls/movie/:id?ui=TOKEN    → HLS master + subtitles
//       GET /hls/tv/:id/:s/:e?ui=TOKEN → HLS master + subtitles
//       GET /info/:type/:id            → { tmdb, superstream } mapping (NO token)
//     where :id is the TMDB id and TOKEN is the user's febbox `ui` cookie
//     (exactly what aether.ist / cinecat onboarding ask their users to paste).
//   • Anonymous SuperStream modules verified live on mbpapi.shegu.net
//     (TripleDES moviebox protocol, from the @movie-web/providers febbox
//     embed): Movie_detail/TV_detail are open; download modules are
//     uid-gated — so streams/subs legitimately ride the token gateway.
//   • Mirrors: fembox.aether.mom (docs base) is DNS-dead today (measured);
//     kept in the rotation with health marking for auto-recovery.
//
// Token ladder: per-user config `febbox_ui_token` > env FEBBOX_COOKIES /
// FEBBOX_API_KEY / FEBBOX_JWT (same vars 2Peckle uses — the instance token
// that already delivers on prod). Without any token: honest zero + guidance
// log (the gateway answers 200 {sources:[],subtitles:[]} for junk tokens, so
// "empty" is ambiguous by design — we log which rung served the call).
//
// Cards: direct SuperStream CDN files (shegu.net family — the 2Peckle
// extractor class, plays without Referer, verified 200/206) and/or the fem
// HLS master. Metadata: height (up to 4K), bytes, codec, sourceType, hdr,
// bitDepth, audioCodec, dub/sub language tokens → countryCodes / audioTracks,
// and source-provided subtitle tracks (srt/vtt) on every card.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, TmdbId } from '../utils/index.js';
import { countryCodeTable as countryCodeMap } from '../utils/language.js';
import { Source } from './Source.js';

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
      const data = await res.json().catch(() => null);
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

// Token ladder: per-user config first, instance env second (2Peckle parity —
// the same four env names Peckle's getCookie() reads; prod carries the
// singular FEBBOX_COOKIE).
function resolveToken(ctx) {
  const cfgTok = typeof ctx?.addonConfig?.febboxUiToken === 'string' ? ctx.addonConfig.febboxUiToken.trim() : '';
  if (cfgTok) return { token: cfgTok.replace(/^ui=/, ''), rung: 'config' };
  const raw = process.env.FEBBOX_COOKIES || process.env.FEBBOX_COOKIE ||
              process.env.FEBBOX_API_KEY || process.env.FEBBOX_JWT || '';
  const envTok = raw.split(',').map((c) => c.trim()).filter(Boolean)[0];
  if (envTok) return { token: envTok.replace(/^ui=/, ''), rung: 'env' };
  return null;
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

    // 1) Anonymous mapping leg — proves the gateway sees the title and gives
    //    us the SuperStream id for the log trail (no token needed).
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const info = await fetch(`https://fembox.aether.cx/info/${isTv ? 'tv' : 'movie'}/${tmdbId.id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (info?.superstream?.id) {
        log(`mapping tmdb:${tmdbId.id} → superstream ${info.superstream.id} "${info.superstream.title ?? ''}"`);
      }
    } catch { /* mapping is best-effort enrichment */ }

    // 2) Token ladder.
    const tok = resolveToken(ctx);
    if (!tok) {
      log('no febbox token (set per-user febbox_ui_token config or FEBBOX_COOKIES env) — the Fem API (fembox.aether.cx) needs the febbox ui token aether.ist/cinecat onboarding asks for');
      return [];
    }

    // 3) Streams leg: JSON routes first, HLS master as fallback rung.
    const path = isTv
      ? `/tv/${tmdbId.id}-${tmdbId.season}-${tmdbId.episode || 1}`
      : `/movie/${tmdbId.id}`;
    const hlsPath = isTv
      ? `/hls/tv/${tmdbId.id}/${tmdbId.season}/${tmdbId.episode || 1}`
      : `/hls/movie/${tmdbId.id}`;

    let fem = await femJson(path, tok.token, log);
    if (!fem || fem.data?.error) {
      log(`json leg ${fem?.data?.error ? `error: ${fem.data.error}` : 'unreachable'} — trying HLS rung`);
      fem = null;
    }
    let hls = null;
    const sources = fem?.data?.sources;
    const shaped = Array.isArray(sources) && sources.length > 0;
    if (!shaped) {
      if (fem) log(`json leg returned ${Array.isArray(sources) ? 'empty sources' : `shape keys [${Object.keys(fem.data || {}).join(',')}]`} (token invalid or no streams) — trying HLS rung`);
      hls = await femJson(hlsPath, tok.token, log);
      if (!hls || hls.data?.error) {
        log(`hls rung ${hls?.data?.error ? `error: ${hls.data.error}` : 'unreachable'} — honest zero`);
        return [];
      }
    }

    // 4) Parse into cards.
    const titleBase = isTv ? `S${String(tmdbId.season).padStart(2, '0')}E${String(tmdbId.episode || 1).padStart(2, '0')}` : '';
    const results = [];
    const seen = new Set();
    // Subtitle tracks from whichever leg answered — truncated lang names →
    // ISO codes, per-language dedup (priority order), /subfix-wrapped (srt
    // sanitization + proper Content-Type; some febbox sub files have no
    // extension — measured on prod). Cap 16.
    const subList = (shaped ? fem?.data?.subtitles : hls?.data?.subtitles) ?? [];
    let subs = [];
    try {
      const hostUrl = ctx?.hostUrl ? new URL(ctx.hostUrl) : null;
      const byLang = new Map();
      for (const s of (Array.isArray(subList) ? subList : [])) {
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
    } catch { /* no hostUrl — subs ship direct */ }

    const pushCard = (urlStr, fmt, qToken, sizeTok, fileName, langTok) => {
      let u;
      try { u = new URL(urlStr); } catch { return; }
      if (!/^https?:$/.test(u.protocol)) return;
      if (seen.has(u.href)) return;
      seen.add(u.href);
      const { meta: parsed, codes } = parseStreamMeta(fileName, qToken, langTok);
      const bytes = parseSizeBytes(sizeTok);
      const countryCodes = new Set([CountryCode.multi, ...codes]);
      if (!codes.length) countryCodes.add('en');
      const isOriginal = !parsed.height
        && (/org(inal)?/i.test(String(qToken || '')) || /\.original\./i.test(String(fileName || '')));
      const hLabel = parsed.height === 2160 ? '4K' : parsed.height ? `${parsed.height}p` : isOriginal ? 'Original' : 'Auto';
      results.push({
        url: u,
        format: fmt,
        meta: {
          countryCodes: [...countryCodes],
          title: `Aether • FemBox • ${hLabel}${titleBase ? ` • ${titleBase}` : ''}`,
          sourceId: this.id,
          sourceLabel: this.label,
          ...(subs.length ? { subtitles: subs } : {}),
          ...parsed,
          ...(isFinite(bytes) && bytes > 0 ? { bytes } : {}),
        },
      });
    };

    if (shaped) {
      // Defensive shape walk: entries may be URL strings or objects whose
      // url/path/link carries the stream and quality/size fields ride beside.
      for (const s of sources) {
        if (typeof s === 'string') { pushCard(s, /\.m3u8(\?|$)/i.test(s) ? Format.hls : Format.mp4); continue; }
        if (!s || typeof s !== 'object') continue;
        const urlStr = s.url || s.path || s.link || s.file_path || s.play_url;
        if (!urlStr) continue;
        const fmt = /\.m3u8(\?|$)/i.test(String(urlStr)) ? Format.hls : Format.mp4;
        pushCard(urlStr, fmt, s.quality ?? s.real_quality ?? s.label, s.size ?? s.size_str ?? s.bytes, s.file_name ?? s.name ?? '', s.lang ?? s.language ?? s.audio);
      }
      // Shape discovery: entries arrived but none parsed → dump a sample so
      // the first prod round teaches us the real vocabulary.
      if (results.length === 0 && sources.length > 0) {
        log(`sources arrived but 0 parsed — sample: ${JSON.stringify(sources.slice(0, 2)).slice(0, 1200)}`);
      }
    } else if (hls) {
      // HLS rung: { url | m3u8 | playlist } master.
      const master = hls.data?.url || hls.data?.m3u8 || hls.data?.playlist || hls.data?.stream_url;
      if (master) {
        pushCard(master, Format.hls, hls.data?.quality, hls.data?.size, '', '');
      } else if (hls.data) {
        log(`hls rung shape keys [${Object.keys(hls.data).join(',')}] — sample: ${JSON.stringify(hls.data).slice(0, 600)}`);
      }
    }

    // Cap: the gateway returns a handful of quality tiers; 12 is generous.
    const QUALITY_RANK = { 2160: 0, 1440: 1, 1080: 2, 720: 3, 480: 4, 360: 5 };
    results.sort((a, b) => (QUALITY_RANK[a.meta.height ?? 9] ?? 9) - (QUALITY_RANK[b.meta.height ?? 9] ?? 9));
    return results.slice(0, 12);
  }
}
