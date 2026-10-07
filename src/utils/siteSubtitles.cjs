// src/utils/siteSubtitles.cjs — Task 49: unified subtitle provider stack.
//
// User requirement: "Use same subtitles providers for all of our sources for
// movies/series/kdramas and animes." The atlantic.st integration (Task 48)
// shipped a far richer subtitle stack than anything else in the addon
// (27-48 languages per title vs OpenSubtitles' 15): the site's two providers
//
//   granite  — GET https://sub.vdrk.site/v1/movie/<tmdb> | /v1/tv/<tmdb>/<s>/<e>
//              → [{label:"Arabic Hi5"|..., file:"https://cache.vdrk.site/...vtt"}]
//              VTT, header-free (UA-only verified 200). "Hi"/"HiN" label
//              suffix = hearing-impaired (site convention). Trailing digits
//              are distinct site variants ("Arabic2" ≠ "Arabic").
//   natsuki  — GET https://natsuki.hls.lol/subs?tmdbId=&[season&episode]
//              → {subtitles:[{sid,language,langCode,url,fileName,hearingImpaired}]}
//              SRT files — Origin/Referer GATED (403 UA-only) → sub URLs are
//              wrapped through the addon's own /proxy (referer+origin params)
//              so any player can fetch them. The proxy params are part of the
//              URL, so the SAME wrapped URL works on ANY source's card.
//   subtitlecat — subtitlecat.com (Task 111): title-keyed SRT site with
//              MACHINE-TRANSLATED versions in ~60 languages per release.
//              GET /index.php?search=<title> → subs/<id>/<name>.html detail
//              pages → per-language /subs/<id>/<name>-<lang>.srt direct
//              downloads (200 UA-only, verified). Fills the languages
//              granite/natsuki miss (exotic langs, 4K-release variants).
//              TV: search "<name> SxxEyy" first — only episode-matched rows
//              ship when present (wrong-episode timing is worse than fewer
//              languages); movies: "<title> <year>".
//
// This module is the SHARED copy of that stack (atlantic.cjs keeps its own
// inline copy — untouched for zero-breakage; both were verified identical in
// Task 48). StreamResolver fires it ONCE per title IN PARALLEL with the
// source resolves and merges the result into EVERY card from EVERY source,
// so movies, series, kdramas and animes all carry the same providers.
//
// Caching: per-title result cached 6h (subtitle sets are stable), failures
// cached 5min so a flaky upstream isn't hammered per request; in-flight
// dedupe so a user request + prewarm for the same title share one fetch.

'use strict';

const GRANITE_API = 'https://sub.vdrk.site/v1';
// Task 57 (2026-09-19): natsuki migrated natsuki.maybeoneday.ch → natsuki.hls.lol
// (the maybeoneday.ch infra died site-wide; the live atlantic.st bundle points
// at natsuki.hls.lol/subs). Same API shape.
const NATSUKI_API = 'https://natsuki.hls.lol/subs';
const ATLANTIC_ORIGIN = 'https://atlantic.st';
// Task 111: subtitlecat.com — third unified provider (multi-language SRT).
const SUBTITLECAT_BASE = 'https://subtitlecat.com';
const MAX_SUBTITLECAT_SUBS = 18;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HEADERS = {
  'User-Agent': UA,
  'Origin': ATLANTIC_ORIGIN,
  'Referer': `${ATLANTIC_ORIGIN}/`,
};

const SUBS_TIMEOUT_MS = 4500; // Task 201: 6s→4.5s — the unified fetch must settle DURING the source resolves (~20-40s) so round-1 cards carry tracks; a slower window starves them
const MAX_SUBS = 48;
const MAX_GRANITE_SUBS = 32;

// Task 49 production finding: bare undici fetch() (this module's original
// transport) HANGS on Render during/after resolve storms — DNS lookups stall
// past the AbortSignal deadline (undici does not cancel in-flight lookups on
// abort; the instance's IPv6/AAAA path makes it worse). The addon's own
// Fetcher (https.request, family:4 forced, node-level timeout, got-scraping
// CF fallback) is battle-tested on exactly this environment — every source
// uses it. When the caller provides a Fetcher instance + ctx we route all
// upstream calls through it; bare fetch remains as the no-fetcher fallback
// (local tooling).

const CACHE_TTL = 6 * 60 * 60 * 1000;   // 6h — subtitle sets are stable
const NEG_CACHE_TTL = 5 * 60 * 1000;    // 5min — don't hammer a flaky upstream
// Task 178: POVERTY-SET FREEZE ROOT CAUSE (user report: "only 2 or 3 max
// subtitles for movies/series and animes"). The unified fetch is single-shot
// per provider per title; when granite+subtitlecat flap in the same ~12s
// computation window (measured live: both healthy from sandbox, both empty
// from the resolver instance minutes apart) the surviving 2-6 natsuki tracks
// were cached for the FULL 6h — every card on every request then showed a
// handful of languages for hours. Fixes: (a) each provider gets ONE retry on
// an empty result — a single flapped window no longer defines the set;
// (b) tiered TTL — rich sets (≥8 tracks) still cache 6h, POVERTY sets (1-7)
// only 10min so the next request re-computes, empty stays at the 5min neg TTL.
const POOR_CACHE_TTL = 10 * 60 * 1000;  // 10min — poverty sets re-fetch soon
const RICH_TRACK_COUNT = 8;             // ≥ this many tracks = rich set
const RETRY_ON_EMPTY_DELAY_MS = 1200;   // gap between provider attempts

// Task 143: route universal-subtitle track files through the addon's own
// /subfix sanitizer — the upstream files carry AD-SPAM cue blocks (measured:
// granite/cache.vdrk.site injects "Visit hoofoot.ru …" into every language of
// every title; the direct cause of the user's "subtitles show random words"
// report) and empty cue blocks. /subfix strips them once, caches 6h and serves
// clean text/vtt|srt. hostUrl comes from the resolver's ctx (same channel the
// natsuki /proxy wrap already uses). Absent hostUrl → original URL (never
// break a track).
const { toSubfixUrl } = require('./subSanitize.cjs');

const subsCache = new Map();   // key → { ts, value }
const subsInflight = new Map(); // key → Promise

// ─── Language table — verbatim from the atlantic.st site bundle ───
const LANG_MAP = {
  english: 'en', french: 'fr', spanish: 'es', 'spanish (latin america)': 'es',
  german: 'de', italian: 'it', portuguese: 'pt', 'portuguese (brazil)': 'pt-br',
  brazilian: 'pt-br', dutch: 'nl', russian: 'ru', japanese: 'ja', korean: 'ko',
  'chinese (simplified)': 'zh-cn', 'chinese (traditional)': 'zh-tw', chinese: 'zh',
  arabic: 'ar', hindi: 'hi', turkish: 'tr', polish: 'pl', swedish: 'sv',
  norwegian: 'no', danish: 'da', finnish: 'fi', greek: 'el', hebrew: 'he',
  thai: 'th', vietnamese: 'vi', indonesian: 'id', czech: 'cs', hungarian: 'hu',
  romanian: 'ro', ukrainian: 'uk', bulgarian: 'bg', croatian: 'hr', serbian: 'sr',
  slovak: 'sk', slovenian: 'sl', estonian: 'et', latvian: 'lv', lithuanian: 'lt',
  farsi: 'fa', persian: 'fa', bengali: 'bn', tamil: 'ta', telugu: 'te',
  malay: 'ms', filipino: 'tl', tagalog: 'tl',
};
function langCodeOf(name) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return '';
  if (LANG_MAP[s]) return LANG_MAP[s];
  if (/^[a-z]{2}(-[a-z]{2})?$/.test(s)) return s;
  return '';
}

// Unified transport: Fetcher (production) or bare fetch with one fast retry
// (fallback). Returns { ok, status, data } — callers keep their semantics.
async function transportGet(url, { headers, timeoutMs, tag, fetcher, ctx }) {
  if (fetcher && ctx) {
    try {
      const r = await fetcher.fetchWithTimeout(ctx, new URL(url), {
        timeout: timeoutMs,
        headers,
      });
      return { ok: r.status >= 200 && r.status < 300, status: r.status, data: r.data };
    } catch (e) {
      console.log(`[UnifiedSubs] fetcher fail${tag ? ` (${tag})` : ''}: ${e?.message || e} (${url.slice(0, 70)})`);
      return { ok: false, status: 0, data: '' };
    }
  }
  // Fallback: bare fetch, one fast retry on NETWORK-level errors only.
  let lastErr;
  for (let i = 0; i < 2; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, 400));
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      const data = await res.text();
      return { ok: res.ok, status: res.status, data };
    } catch (e) {
      lastErr = e;
      console.log(`[UnifiedSubs] fetch fail${tag ? ` (${tag})` : ''} attempt ${i + 1}/2: ${e?.message || e} (${url.slice(0, 70)})`);
    }
  }
  void lastErr;
  return { ok: false, status: 0, data: '' };
}

async function fetchGraniteSubs(tmdbId, type, season, episode, fetcher, ctx, hostUrl) {
  const path = type === 'tv'
    ? `${GRANITE_API}/tv/${tmdbId}/${season || 1}/${episode || 1}`
    : `${GRANITE_API}/movie/${tmdbId}`;
  try {
    const r = await transportGet(path, { headers: { 'User-Agent': UA }, timeoutMs: SUBS_TIMEOUT_MS, tag: 'granite', fetcher, ctx });
    if (!r.ok) return [];
    let arr;
    try { arr = JSON.parse(r.data); } catch { return []; }
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const item of arr) {
      if (!item || typeof item.file !== 'string' || typeof item.label !== 'string') continue;
      const hi = /\shi\d*$/i.test(item.label);
      const base = item.label.replace(/\s*hi\d*$/i, '').trim();
      const variant = base.match(/(\d+)$/);
      const langName = (base.replace(/(\d+)$/, '').trim() || base);
      const display = langName + (variant ? ` ${variant[1]}` : '');
      out.push({
        id: `gr-${langCodeOf(langName) || display.slice(0, 4)}-${out.length}`,
        // Task 143: sanitized via /subfix — strips the upstream ad-spam cues
        url: toSubfixUrl(item.file, hostUrl),
        lang: display + (hi ? ' (HI)' : ''),
      });
      if (out.length >= MAX_GRANITE_SUBS) break;
    }
    return out;
  } catch {
    return [];
  }
}

// natsuki sub files are Origin-gated → wrap in the addon's own /proxy so any
// player can fetch them (hostUrl passed in from the resolver's ctx).
// Both queries (tmdbId + imdbId) fire in PARALLEL with a 5s cap.
// Preference: tmdbId result, then imdbId result (site order).
async function fetchNatsukiSubs(tmdbId, imdbId, type, season, episode, hostUrl, fetcher, ctx) {
  if (!hostUrl) return []; // cannot proxy-wrap → raw URLs would 403 in players
  const buildQuery = (params) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) q.set(k, String(v));
    if (type === 'tv') { q.set('season', String(season || 1)); q.set('episode', String(episode || 1)); }
    return q;
  };
  const queries = [];
  if (tmdbId) queries.push(buildQuery({ tmdbId }));
  if (imdbId) queries.push(buildQuery({ imdbId }));
  if (queries.length === 0) return [];

  const attempt = async (q) => {
    try {
      const r = await transportGet(`${NATSUKI_API}?${q.toString()}`, { headers: HEADERS, timeoutMs: 5000, tag: 'natsuki', fetcher, ctx });
      if (!r.ok) return [];
      let j;
      try { j = JSON.parse(r.data); } catch { return []; }
      // Task 62 wrong-content guard: natsuki's SERIES path now answers with an
      // arbitrary cached title (measured live: GoT S1E1 (tmdb 1396) → Breaking
      // Bad S1E1 files echoing imdbId tt0959621; movies still match). When we
      // know the requested imdb id and the response echoes a DIFFERENT one,
      // the whole set is WRONG-CONTENT — shipping it would put another show's
      // subtitles on the card. Drop the set (granite still covers languages).
      if (imdbId && j?.imdbId && String(j.imdbId).toLowerCase() !== String(imdbId).toLowerCase()) {
        console.log(`[UnifiedSubs] natsuki wrong-content (asked ${imdbId}, got ${j.imdbId}) — dropped`);
        return [];
      }
      const subs = Array.isArray(j?.subtitles) ? j.subtitles : [];
      const out = [];
      const seenLangs = new Set();
      for (const s of subs) {
        if (!s || typeof s.url !== 'string' || !s.url) continue;
        const code = langCodeOf(s.langCode) || langCodeOf(s.language);
        if (!code || seenLangs.has(code)) continue;
        seenLangs.add(code);
        const display = (s.language && String(s.language).trim()) || code;
        // Task 57: the natsuki API still returns file URLs on the DEAD
        // natsuki.maybeoneday.ch domain (connection refused site-wide) while
        // the same files are served on the migrated host natsuki.hls.lol
        // (verified live: /s/467444.srt → 200 on hls.lol, refused on
        // maybeoneday). Rewrite the host so the proxy-wrapped tracks resolve.
        const fileUrl = String(s.url).replace(/^https?:\/\/natsuki\.maybeoneday\.ch/i, 'https://natsuki.hls.lol');
        // Task 143: /subfix instead of /proxy — natsuki files are Origin-gated
        // (needs referer+origin forwarded, supported) AND get spam-stripped
        const proxy = new URL('/subfix', hostUrl);
        proxy.searchParams.set('url', fileUrl);
        proxy.searchParams.set('referer', `${ATLANTIC_ORIGIN}/`);
        proxy.searchParams.set('origin', ATLANTIC_ORIGIN);
        out.push({
          id: `nk-${code}-${out.length}`,
          url: proxy.href,
          lang: display + (s.hearingImpaired ? ' (HI)' : ''),
        });
        if (out.length >= MAX_SUBS) break;
      }
      // Sample-validate the first file — natsuki's SRT host flaps 502 per-file
      // (verified live in Task 48). If even the first file fails, drop the
      // whole natsuki set rather than ship dead subtitle tracks; granite
      // (stable, direct VTT) still covers the common languages.
      if (out.length > 0) {
        // Task 57: same host rewrite as the tracks above — validate the file
        // on the LIVE host, not the dead returned domain.
        const sampleUrl = subs.find(s => s && typeof s.url === 'string' && s.url)?.url;
        const sampleUrlFixed = sampleUrl
          ? String(sampleUrl).replace(/^https?:\/\/natsuki\.maybeoneday\.ch/i, 'https://natsuki.hls.lol')
          : '';
        const ok = sampleUrlFixed ? await probeSubFile(sampleUrlFixed, fetcher, ctx) : false;
        if (!ok) return [];
      }
      return out;
    } catch { return []; }
  };

  const results = await Promise.all(queries.map(attempt));
  return results.find(r => r.length > 0) || [];
}

// Status-only probe of a subtitle file (3s cap) — 200/206 is enough, the
// bytes are text by construction.
async function probeSubFile(url, fetcher, ctx) {
  try {
    const r = await transportGet(url, { headers: HEADERS, timeoutMs: 3000, tag: 'subprobe', fetcher, ctx });
    return r.ok;
  } catch { return false; }
}

// ─── SubtitleCat (Task 111) ───────────────────────────────────────────────────

// ISO-639-1 code → display name for the ~60 languages subtitlecat emits.
// Unknown codes display as the raw code (still selectable in players).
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
  // regional variants subtitlecat emits ("-pt-BR.srt" style suffixes)
  'pt-br': 'Portuguese (Brazil)', 'zh-cn': 'Chinese (Simplified)',
  'zh-tw': 'Chinese (Traditional)', 'pt-pt': 'Portuguese', 'es-mx': 'Spanish (Latin America)',
  'fr-ca': 'French (Canada)', 'en-us': 'English', 'en-gb': 'English',
};

// "Dune.Part.Two.2024.720p" → "dune part two 2024 720p"
const normTitle = (s) => String(s || '')
  .replace(/\.(srt|html?)$/i, '')
  .toLowerCase()
  .replace(/[_\-+()\[\]]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const pad2 = (n) => String(n || 1).padStart(2, '0');

async function fetchSubtitleCatSubs({ title, year, tv, season, episode, fetcher, ctx, hostUrl }) {
  try {
    if (!title) return [];
    // SubtitleCat normalizes titles to dot-separated names — colons/apostrophes
    // confuse its search (verified live: "Dune: Part Two" → 0 rows) — strip them.
    const name = String(title).trim().replace(/[:'’!,]/g, ' ').replace(/\s+/g, ' ').trim();
    // Movies: "<title> <year>" sharpens the match; TV: episode-pattern first.
    const queries = tv
      ? [`${name} S${pad2(season)}E${pad2(episode)}`, name]
      : [`${name}${year ? ` ${year}` : ''}`];
    const normName = normTitle(name);
    const epTag = `s${pad2(season)}e${pad2(episode)}`;

    for (const q of queries.slice(0, 2)) {
      const searchUrl = `${SUBTITLECAT_BASE}/index.php?search=${encodeURIComponent(q.slice(0, 60))}`;
      const r = await transportGet(searchUrl, { headers: { 'User-Agent': UA }, timeoutMs: SUBS_TIMEOUT_MS, tag: 'subcat', fetcher, ctx });
      if (!r.ok || typeof r.data !== 'string' || r.data.length < 500) continue;

      // Result rows: href="subs/<id>/<name>.html" — RELATIVE without a
      // leading slash (verified live; absolute forms tolerated too).
      const rows = [];
      const seenHref = new Set();
      const re = /href="([^"]*subs\/[^"]+\.html)"/g;
      let m;
      while ((m = re.exec(r.data)) !== null) {
        let href = m[1].replace(/&amp;/g, '&');
        if (href.startsWith('http')) { /* absolute as-is */ }
        else if (href.startsWith('/')) href = SUBTITLECAT_BASE + href;
        else href = `${SUBTITLECAT_BASE}/${href}`;
        if (seenHref.has(href)) continue;
        seenHref.add(href);
        const pageName = decodeURIComponent(href.split('/').pop().replace(/\.html$/i, ''));
        rows.push({ href, pageName });
      }
      if (rows.length === 0) continue;

      // Title-similarity gate — wrong-content protection (a natsuki-poisoning
      // class here would put another show's timing on every card).
      // Task 143: EXCLUDE machine-translation pages (pageName prefix
      // "translate…") from the candidate pool when real pages exist — their
      // auto-translated text is the second "random words" complaint driver.
      // Pure-MT pages still serve when they are ALL the site has.
      let pool = rows.filter(x => normTitle(x.pageName).includes(normName));
      if (pool.length > 2) {
        const human = pool.filter(x => !/^translate/i.test(x.pageName));
        if (human.length > 0) pool = human;
      }
      if (pool.length === 0) continue; // never fall through to unmatched rows
      if (tv) {
        // Only episode-matched pages when the search exposed any (correct
        // timing beats coverage); the bare-name retry gives plain matches.
        const epMatched = pool.filter(x => {
          const t = normTitle(x.pageName).replace(/\s+/g, '');
          return t.includes(`s${pad2(season)}e${pad2(episode)}`);
        });
        if (q !== queries[0]) pool = pool.slice(0, 8);
        else if (epMatched.length > 0) pool = epMatched;
        else if (rows.some(x => normTitle(x.pageName).replace(/\s+/g, '').includes(epTag))) continue; // episode rows existed elsewhere → these are wrong-episode
        else pool = pool.slice(0, 6); // no episode-tagged rows anywhere: best-effort title matches
      }
      pool = pool.slice(0, 2);

      // Fetch detail pages in PARALLEL, harvest per-language SRT links.
      const pages = await Promise.all(pool.map(async (p) => {
        const pr = await transportGet(p.href, { headers: { 'User-Agent': UA }, timeoutMs: SUBS_TIMEOUT_MS, tag: 'subcat', fetcher, ctx });
        if (!pr.ok || typeof pr.data !== 'string') return [];
        const out = [];
        const sre = /href="([^"]+?-[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?(?:\.orig)?\.srt)"/g;
        let sm;
        while ((sm = sre.exec(pr.data)) !== null) {
          let href = sm[1].replace(/&amp;/g, '&');
          if (href.startsWith('/')) href = SUBTITLECAT_BASE + href;
          else if (!href.startsWith('http')) href = `${SUBTITLECAT_BASE}/${href}`;
          // "-pt-BR.srt" → "pt-br"; "-en.orig.srt" → "en"
          const raw = (href.match(/-([A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?)(?:\.orig)?\.srt/i) || [])[1] || '';
          const langCode = raw.toLowerCase();
          if (!langCode) continue;
          const display = SUBCAT_LANG_NAMES[langCode]
            || SUBCAT_LANG_NAMES[langCode.split('-')[0]]
            || raw.toUpperCase();
          out.push({ url: href, code: langCode, display });
        }
        return out;
      }));

      // Dedupe by language across pages (first page's link wins per lang).
      const perLang = new Map();
      for (const list of pages) {
        for (const item of list) {
          if (!perLang.has(item.code)) perLang.set(item.code, item);
        }
      }
      if (perLang.size === 0) continue;

      const tracks = [...perLang.values()].slice(0, MAX_SUBTITLECAT_SUBS).map((item, i) => ({
        id: `sc-${item.code}-${i}`,
        // Task 143: sanitized via /subfix
        url: toSubfixUrl(item.url, hostUrl),
        lang: item.display,
      }));
      // Sample-validate one file — a dead/CF-gated subtitlecat window must
      // not ship 18 dead tracks (natsuki probe precedent).
      const ok = await probeSubFile(tracks[0].url, fetcher, ctx);
      if (!ok) { console.log('[UnifiedSubs] subtitlecat sample probe failed — dropped'); continue; }
      return tracks;
    }
    return [];
  } catch { return []; }
}

function mergeSubs(granite, natsuki, subtitlecat) {
  const out = [...granite];
  const seen = new Set(granite.map(s => s.lang.toLowerCase()));
  for (const s of [...natsuki, ...subtitlecat]) {
    if (out.length >= MAX_SUBS) break;
    const key = String(s.lang || '').toLowerCase().replace(/\s*\(hi\)$/i, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out.slice(0, MAX_SUBS);
}

// ─── Task 146: content guard — wrong-movie/wrong-episode/spam tracks ─────────
// MEASURED (prod, Infinity Castle movie): granite's pool for one title mixes
// real 154-min movie subs with a 45-MIN wrong-content file shipped as plain
// "Arabic" (sorted FIRST, so users pick it first) and spam watermarks inside
// cue text ("Visit hoofoot.ru to watch all sports livestream…"). Users saw
// "random words / different movies' subtitles / not synced".
//
// Guard (all inside the 6h-cached unified fetch, so zero per-request cost):
//   1. DURATION — fetch each track once (bounded read, 8s cap, ≤6 parallel),
//      parse the LAST timestamp, compare against the title's runtime:
//        movie: |dur − runtime| ≤ max(8min, 18% runtime)
//        tv:    |dur − epRuntime| ≤ max(5min, 25% epRuntime), else 15–70min
//   2. SPAM — ≥2 cue-text lines carrying URLs → reject (watermark class).
//   3. VARIANT CAP — keep ≤2 tracks per base language ("Arabic 10" ≡
//      "Arabic"), preferring the duration-closest; granite emitted 12
//      same-language variants and the wrong ones sorted first.
const TRACK_TIMEOUT_MS = 6000; // Task 201: 8s→6s
const TRACK_MAX_BYTES = 262144; // 256KB — subtitle files are far smaller
const TRACK_PARALLEL = 8; // Task 201: 6→8 — Render's 0.1 CPU still fine for text reads

let _runtimeCache = new Map(); // `${type}:${tmdbId}:${s}:${e}` → minutes
async function getRuntimeMinutes(fetcher, ctx, tmdbId, tv, season, episode) {
  const key = `${tv ? 'tv' : 'movie'}:${tmdbId}:${season || 0}:${episode || 0}`;
  const cached = _runtimeCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const apiKey = process.env.TMDB_API_KEY || '439c478a771f35c05022f9feabcca01c';
    const path = tv && season
      ? `https://api.themoviedb.org/3/tv/${tmdbId}/season/${season}/episode/${episode}?api_key=${apiKey}`
      : `https://api.themoviedb.org/3/${tv ? 'tv' : 'movie'}/${tmdbId}?api_key=${apiKey}`;
    const r = await transportGet(path, { headers: { 'User-Agent': UA }, timeoutMs: 6000, tag: 'runtime', fetcher, ctx });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = JSON.parse(r.data);
    const mins = Number(j.runtime || j.episode_run_time || 0) || null;
    if (_runtimeCache.size > 500) _runtimeCache.clear();
    _runtimeCache.set(key, mins);
    return mins;
  } catch { return null; }
}

function parseLastTimestampSec(text) {
  let last = 0;
  for (const m of text.matchAll(/(\d{1,3}):(\d{2}):(\d{2})[.,]\d{1,3}/g)) {
    const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (sec > last) last = sec;
  }
  return last;
}

// Cue text = SRT/VTT lines minus indices, timecodes and VTT headers.
function isSpamSubtitle(text) {
  let urlLines = 0;
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || /^\d+$/.test(l) || l.startsWith('WEBVTT') || l.startsWith('NOTE') || l.includes('-->') || l.startsWith('STYLE') || l.startsWith('REGION')) continue;
    if (/https?:\/\//i.test(l)) urlLines++;
    if (urlLines >= 2) return true;
  }
  return false;
}

function durationVerdict(durSec, runtimeMin, tv) {
  if (durSec <= 0) return false; // unparseable → can't trust → drop
  const mins = durSec / 60;
  if (runtimeMin) {
    const tol = tv ? Math.max(5, runtimeMin * 0.25) : Math.max(8, runtimeMin * 0.18);
    return Math.abs(mins - runtimeMin) <= tol;
  }
  // no runtime known — coarse window
  return tv ? (mins >= 15 && mins <= 70) : (mins >= 60 && mins <= 200);
}

async function validateTrackFile(url, fetcher, ctx) {
  try {
    const r = await transportGet(url, { headers: { 'User-Agent': UA }, timeoutMs: TRACK_TIMEOUT_MS, tag: 'trackval', fetcher, ctx });
    if (!r.ok || typeof r.data !== 'string' || r.data.length < 32) return { ok: false };
    const text = r.data.length > TRACK_MAX_BYTES ? r.data.slice(0, TRACK_MAX_BYTES) : r.data;
    return { ok: true, text, durSec: parseLastTimestampSec(text), spam: isSpamSubtitle(text) };
  } catch { return { ok: false }; }
}

// Returns { tracks, allFetchFailed, anyFetched }:
//   tracks         — the validated, de-spammed, language-capped subset
//   anyFetched     — at least one validation fetch ANSWERED (ok or content-verdict)
//   allFetchFailed — every validation fetch failed at the NETWORK level
//                    (transient egress/proxy window) — no content verdicts
//                    were possible at all.
async function guardSubtitleTracks(tracks, { fetcher, ctx, tmdbId, tv, season, episode }) {
  if (!Array.isArray(tracks) || tracks.length === 0) return { tracks, anyFetched: true, allFetchFailed: false };
  const runtimeMin = await getRuntimeMinutes(fetcher, ctx, tmdbId, tv, season, episode);

  // Task 201: ONE validation retry round when every fetch failed at the
  // network level — a flapped window (measured: entire validation pass
  // EPROTO against the self-hosted /subfix wrap) must not zero out a
  // healthy merged set. A single bounded re-probe costs ≤6s in the worst
  // case and runs only in the all-fail case.
  const judgeAll = async () => {
    const judged = [];
    let idx = 0;
    const workers = Array.from({ length: Math.min(TRACK_PARALLEL, tracks.length) }, async () => {
      while (idx < tracks.length) {
        const i = idx++;
        const t = tracks[i];
        if (!t || typeof t.url !== 'string') continue;
        const v = await validateTrackFile(t.url, fetcher, ctx);
        judged[i] = { t, v };
      }
    });
    const deadline = new Promise(r => setTimeout(r, 14000)); // Task 201: 20s→14s — the guard must not dominate the unified fetch window
    await Promise.race([Promise.all(workers), deadline]);
    return judged;
  };

  let judged = await judgeAll();
  let anyFetched = judged.some(j => j && j.v && j.v.ok);
  if (!anyFetched && judged.length > 0) {
    await new Promise(r => setTimeout(r, 1200));
    judged = await judgeAll();
    anyFetched = judged.some(j => j && j.v && j.v.ok);
  }

  const baseLang = (l) => String(l || '').toLowerCase().replace(/\s*\(hi\)$/i, '').replace(/\s+\d+$/, '').trim();
  const passed = [];
  for (const entry of judged) {
    if (!entry) continue;
    const { t, v } = entry;
    if (!v || !v.ok) continue;                    // dead file → drop
    if (v.spam) { console.log(`[UnifiedSubs] spam track dropped: ${t.lang}`); continue; }
    if (!durationVerdict(v.durSec, runtimeMin, tv)) {
      console.log(`[UnifiedSubs] wrong-duration track dropped: ${t.lang} (${Math.round(v.durSec / 60)}min vs runtime ${runtimeMin || '?'}min, ${tv ? 'tv' : 'movie'})`);
      continue;
    }
    passed.push({ t, durSec: v.durSec });
  }

  // Variant cap: ≤2 per base language, duration-closest first.
  const byLang = new Map();
  for (const p of passed) {
    const k = baseLang(p.t.lang);
    if (!byLang.has(k)) byLang.set(k, []);
    byLang.get(k).push(p);
  }
  // expected duration for closeness ranking
  const expectedSec = runtimeMin ? runtimeMin * 60 : (tv ? 24 * 60 : 110 * 60);
  const out = [];
  for (const [, list] of byLang) {
    list.sort((a, b) => Math.abs(a.durSec - expectedSec) - Math.abs(b.durSec - expectedSec));
    out.push(...list.slice(0, 2).map(p => p.t));
  }
  // preserve original language-priority ordering of the input
  const order = new Map(tracks.map((t, i) => [t, i]));
  out.sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  if (out.length < tracks.length) {
    console.log(`[UnifiedSubs] content guard: ${tracks.length} → ${out.length} tracks (runtime ${runtimeMin || 'unknown'}min)`);
  }
  return { tracks: out, anyFetched, allFetchFailed: !anyFetched && out.length === 0 };
}

// Task 178: run a provider fetch; on an EMPTY result give it one more attempt
// after a short gap (transient-window class: measured granite 16 tracks vs 0
// on the same instance minutes apart). Never retries on non-empty results —
// the 6h cache stays the single upstream cost in the healthy path.
async function withRetryOnEmpty(fn) {
  const first = await fn();
  if (Array.isArray(first) && first.length > 0) return first;
  await new Promise(r => setTimeout(r, RETRY_ON_EMPTY_DELAY_MS));
  const second = await fn();
  return Array.isArray(second) && second.length > 0 ? second : (first || []);
}

// Task 201: background refresh bookkeeping — a POVERTY/EMPTY cached set is
// refreshed at most once per BG_REFRESH_MIN_MS per title (bounded upstream
// cost), so a fail window self-heals in seconds instead of poisoning the
// title for the full 5/10min TTL while the user is literally staring at the
// subtitle picker.
const BG_REFRESH_MIN_MS = 2 * 60 * 1000;
const lastBgRefresh = new Map(); // key → ts
function maybeBackgroundRefresh(key, args, tv, s, e) {
  if (!args.imdbId) return; // Task 62: only GUARDED fetches may write the cache
  if (subsInflight.has(key)) return; // a live fetch already refreshes it
  const now = Date.now();
  if (now - (lastBgRefresh.get(key) || 0) < BG_REFRESH_MIN_MS) return;
  if (lastBgRefresh.size > 600) lastBgRefresh.clear();
  lastBgRefresh.set(key, now);
  const p = computeUnifiedSubs(args, tv, s, e, key)
    .catch(() => { /* background — nothing to propagate */ })
    .finally(() => { subsInflight.delete(key); });
  subsInflight.set(key, p);
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Fetch the unified subtitle set for a title (granite first, natsuki fills
 * remaining slots). Results are cached 6h; the fetch runs once per title even
 * under concurrent requests (in-flight dedupe).
 *
 * @param {object} p
 * @param {string|number} p.tmdbId  TMDB id (granite + natsuki are TMDB-keyed —
 *                                   same ids work for movies, series, kdramas, animes)
 * @param {string} [p.imdbId]       IMDb id ("tt...") — enables the natsuki
 *                                   wrong-content guard (response imdbId must match)
 * @param {string} p.type           'movie' | 'series' | 'tv'
 * @param {number} [p.season]
 * @param {number} [p.episode]
 * @param {string|URL} [p.hostUrl]  addon origin for /proxy-wrapped natsuki URLs
 * @returns {Promise<Array<{id,url,lang}>>}
 */
async function computeUnifiedSubs({ tmdbId, imdbId, type, season, episode, hostUrl, fetcher, ctx }, tv, s, e, key) {
  // Task 111: subtitlecat is TITLE-keyed (granite/natsuki are TMDB-keyed).
  // Resolve the display name + year once through the shared tmdb helper
  // (module-level cache; failure → subtitlecat returns [] silently).
  let subcatTitle = null, subcatYear = null;
  try {
    const { getTmdbNameAndYear } = await import('./tmdb.js');
    const pseudo = { id: tmdbId, ...(tv ? { season: s } : {}) };
    const [n, y] = await getTmdbNameAndYear(fetcher, ctx, pseudo);
    if (n) { subcatTitle = n; subcatYear = y; }
  } catch { /* no TMDB mapping — subtitlecat skipped, granite+natsuki still run */ }

    // Task 178: each provider wrapped in withRetryOnEmpty — a flapped window
    // gets one immediate second chance before the (tiered-TTL) cache freezes.
    const [granite, natsuki, subtitlecat] = await Promise.all([
      withRetryOnEmpty(() => fetchGraniteSubs(tmdbId, tv ? 'tv' : 'movie', s, e, fetcher, ctx, hostUrl)),
      withRetryOnEmpty(() => fetchNatsukiSubs(tmdbId, imdbId, tv ? 'tv' : 'movie', s, e, hostUrl, fetcher, ctx)),
      subcatTitle
        ? withRetryOnEmpty(() => fetchSubtitleCatSubs({ title: subcatTitle, year: subcatYear, tv, season: s, episode: e, fetcher, ctx, hostUrl }))
        : Promise.resolve([]),
    ]);
    const merged = mergeSubs(granite, natsuki, subtitlecat);
    // Task 146: content guard — drop wrong-content / spam / duplicate-variant
    // tracks BEFORE caching, so the 6h cache only ever holds verified tracks.
    const guardRes = await guardSubtitleTracks(merged, { fetcher, ctx, tmdbId, tv, season: s, episode: e });
    const guarded = guardRes.tracks;
    // Task 201: best-effort freeze guard — when EVERY validation fetch failed
    // at the network level (transient egress window; zero content verdicts
    // were possible), caching [] would freeze the title to "no subtitles"
    // for the neg TTL while the user is watching. Cache a bounded (≤10)
    // best-effort slice of the merged set instead, flagged `poor` so the
    // read-side TTL keeps it at the 10min poverty tier (never 6h) and the
    // background refresh re-validates. A REAL all-dropped verdict (files
    // answered but wrong duration/spam) stays an honest empty set.
    let cacheValue = guarded;
    let forcePoor = false;
    if (guarded.length === 0 && guardRes.allFetchFailed && merged.length > 0) {
      cacheValue = merged.slice(0, 10);
      forcePoor = true;
      console.log(`[UnifiedSubs] guard network-fail window — best-effort ${cacheValue.length}/${merged.length} tracks (poor TTL)`);
    }
    // Task 62: cache only GUARDED fetches (imdbId present). An unguarded
    // fetch (tmdb:-keyed debug calls) cannot wrong-content-check natsuki,
    // and its cached tracks would bypass the guard for every later tt-
    // request of the same title for the full 6h TTL (observed locally:
    // /debug/subs poisoned the shared cache with another show's tracks).
    if (imdbId) subsCache.set(key, { ts: Date.now(), value: cacheValue, poor: forcePoor || undefined });
    // Hard cap to prevent unbounded growth on long-lived instances.
    if (subsCache.size > 300) {
      const entries = [...subsCache.entries()].sort((a, b) => a[1].ts - b[1].ts);
      for (let i = 0; i < 60; i++) subsCache.delete(entries[i][0]);
    }
    // Task 201: return what was CACHED (best-effort slice in the network-fail
    // window) — returning `guarded` would hand the first caller an empty set
    // while the cache holds the fallback.
    return cacheValue;
}

// Task 201: public entry — cache/in-flight wrapper around computeUnifiedSubs.
// Same tiered-TTL contract as Task 178, plus the background poverty refresh:
// a cached set below RICH_TRACK_COUNT schedules ONE bounded recompute so a
// fail window (empty/poverty freeze) self-heals in seconds instead of
// starving the installed addon for the full 5/10min TTL.
async function fetchUnifiedSubs(args) {
  const { tmdbId, imdbId, type, season, episode } = args;
  const tv = (type === 'tv' || type === 'series');
  const s = tv ? (season || 1) : 0;
  const e = tv ? (episode || 1) : 0;
  const key = `${tv ? 'tv' : 'movie'}:${tmdbId}:${s}:${e}`;

  const cached = subsCache.get(key);
  if (cached) {
    // Task 178 tiered TTL: the TTL is a property of the SET QUALITY, decided
    // at read time from the cached value itself (a frozen poverty set expires
    // in 10min instead of poisoning the title for 6h; rich sets keep 6h).
    // Task 201: `poor` entries (best-effort network-fail fallback) always
    // read at the poverty tier regardless of their track count.
    const len = Array.isArray(cached.value) ? cached.value.length : 0;
    const ttl = cached.poor ? POOR_CACHE_TTL : (len >= RICH_TRACK_COUNT ? CACHE_TTL : (len > 0 ? POOR_CACHE_TTL : NEG_CACHE_TTL));
    if (Date.now() - cached.ts < ttl) {
      if (len < RICH_TRACK_COUNT || cached.poor) maybeBackgroundRefresh(key, args, tv, s, e);
      return cached.value;
    }
    subsCache.delete(key);
  }

  const running = subsInflight.get(key);
  if (running) return running;

  const p = computeUnifiedSubs(args, tv, s, e, key)
    .finally(() => { subsInflight.delete(key); });
  subsInflight.set(key, p);
  return p;
}

/**
 * Merge subtitle tracks for one card: source-provided / OpenSubtitles tracks
 * (primary) keep priority, then the universal granite+natsuki set fills in.
 * Deduped by language (case-insensitive). The "(HI)" hearing-impaired marker
 * is PART of the key so a normal and an HI track of one language coexist
 * (more coverage); distinct site variants ("Arabic 2") stay distinct.
 * Capped at 48 tracks per card.
 */
function mergeSubtitleTracks(primary, secondary, cap = MAX_SUBS) {
  const out = [];
  const seen = new Set();
  const norm = (l) => String(l || '').toLowerCase().trim();
  const lists = [Array.isArray(primary) ? primary : [], Array.isArray(secondary) ? secondary : []];
  for (const list of lists) {
    for (const s of list) {
      if (!s || typeof s.url !== 'string' || !s.url) continue;
      const key = norm(s.lang) || `u:${s.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

module.exports = { fetchUnifiedSubs, mergeSubtitleTracks, fetchSubtitleCatSubs };
