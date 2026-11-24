// src/source/OneTouchTV.js — OneTouchTV (onetouchtv.xyz player) — Task 487
//
// Source discovered in the pmor repo (github.com/krouu-x/pmor,
// Server/providers/onetouchtv.js) and independently verified live BEFORE any
// integration code (scripts/task487_*.py/.mjs, 2026-11-07):
//
//   GET https://api3.devcorp.me/vod/search?keyword=<title>
//   GET https://api3.devcorp.me/vod/<id>/detail
//   GET https://api3.devcorp.me/vod/<id>/episode/<playId>
//       headers: UA + Referer https://onetouchtv.xyz/
//       → AES-256-CBC(base64url-variant) → JSON; the wire responses are the
//         custom armoured base64: "-_." → "/", "@" → "+", ws stripped.
//         key 'im72charPasswordofdInitVectorStm' (32B), iv 'im72charPassword'.
//
// VERIFIED (sandbox AND prod /debug/rawfetch egress — both 200):
//   • Catalogue: k-dramas/variety/anime + anime movies ("Vincenzo" 20 eps,
//     "Solo Leveling: ReAwakening" movie-type, type field movie|drama|variety|anime).
//   • Episode payload: { sources: [{url, type 'hls', source 'kisskh'|'loklok'|…,
//     quality, headers?}], track: [...] } — multiple server lanes per episode.
//   • Masters answer 200 BARE (kisskh hls.cdnvideo11.shop + loklok
//     akm-cdn-play.hitv.ltd measured with plain UA — no Referer gate), from
//     Render's IP too. Cards ship DIRECT; the per-source probe drops lanes
//     whose master does not answer (card-level "works" bar, honest).
//   • Subtitle/audio `track` entries ship as card subtitle FILES when they
//     carry an absolute http(s) url (Vincenzo E1 measured empty; the
//     ReAwakening movie measured 5 track entries — shape-tolerant handling).
//
// Episode mapping: onetouch episodes are ABSOLUTE (one flat list per show).
// TMDB S/E requests map through the TMDB per-season episode counts (the same
// law pmor implements via cinemeta): absolute = Σ counts(S<E seasons) + E;
// counts unavailable → honest direct-number match, never a guess.

import { createDecipheriv } from 'crypto';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { boundedFetchText } from '../utils/bounded-read.cjs'; // Task 621 audit (run-16, L2): bounded upstream body reads

const MAIN_URL = 'https://api3.devcorp.me';
const AES_KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8'); // 32B
const AES_IV = Buffer.from('im72charPassword', 'utf8');                  // 16B
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FETCH_TIMEOUT = 12_000;
const MASTER_PROBE_TIMEOUT = 6_000;
const RESULT_TTL_MS = 5 * 60 * 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;

const searchCache = new Map();  // keyword → { rows, ts }
const detailCache = new Map();  // id → { detail, ts }

function decryptArmored(text) {
  let s = String(text || '').split('-_.').join('/').replace(/@/g, '+').replace(/\s+/g, '');
  const pad = s.length % 4;
  if (pad !== 0) s += '='.repeat(4 - pad);
  const dec = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
  return JSON.parse(Buffer.concat([dec.update(Buffer.from(s, 'base64')), dec.final()]).toString('utf8'));
}

async function fetchEnc(path) {
  const res = await fetch(`${MAIN_URL}${path}`, {
    headers: { 'user-agent': BROWSER_UA, referer: 'https://onetouchtv.xyz/' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return decryptArmored(await boundedFetchText(res)); // Task 621 audit (run-16, L2): bounded read
}

function fromCache(map, key) {
  const e = map.get(key);
  if (e && Date.now() - e.ts < CACHE_TTL_MS) return e.data;
  if (e) map.delete(key);
  return null;
}
function toCache(map, key, data) {
  if (map.size > 300) map.clear();
  map.set(key, { data, ts: Date.now() });
}

async function searchRows(keyword) {
  const key = keyword.toLowerCase();
  const cached = fromCache(searchCache, key);
  if (cached) return cached;
  try {
    const d = await fetchEnc(`/vod/search?keyword=${encodeURIComponent(keyword)}`);
    const rows = Array.isArray(d?.result) ? d.result : [];
    toCache(searchCache, key, rows);
    return rows;
  } catch {
    return [];
  }
}

async function detailOf(id) {
  const cached = fromCache(detailCache, id);
  if (cached) return cached;
  try {
    const d = await fetchEnc(`/vod/${encodeURIComponent(id)}/detail`);
    const detail = d?.result ?? null;
    if (detail) toCache(detailCache, id, detail);
    return detail;
  } catch {
    return null;
  }
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const TYPE_MAP = {
  movie: new Set(['movie']),
  series: new Set(['drama', 'variety', 'anime', 'movie']),
};

function pickMatch(rows, title, year, type) {
  const want = norm(title);
  const allowed = TYPE_MAP[type] || new Set();
  const scored = [];
  for (const r of rows) {
    const rt = norm(r?.title || r?.vod_name);
    if (!rt) continue;
    const rType = String(r?.type || '').toLowerCase();
    if (allowed.size && rType && !allowed.has(rType)) continue;
    let score = 0;
    if (rt === want) score += 10;
    else if (rt.includes(want) || want.includes(rt)) score += 6;
    else continue;
    if (year && String(r?.year || '').startsWith(String(year))) score += 2;
    scored.push({ score, row: r });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.row || null;
}

// TMDB S/E → onetouch absolute episode via TMDB per-season counts.
async function absoluteEpisode(ctx, fetcher, tmdbNum, season, episode) {
  if (season <= 1) return episode;
  try {
    const { TMDB_PRIMARY } = await import('../utils/site-secrets.cjs');
    const url = new URL(`https://api.themoviedb.org/3/tv/${tmdbNum}?api_key=${TMDB_PRIMARY}`);
    const details = await fetcher.json(ctx, url);
    const seasons = Array.isArray(details?.seasons) ? details.seasons : [];
    let offset = 0;
    let found = false;
    for (const s of seasons) {
      const sn = Number(s?.season_number);
      if (!Number.isFinite(sn) || sn === 0) continue; // specials excluded
      if (sn < season) offset += Number(s?.episode_count) || 0;
      if (sn === season) { found = true; break; }
    }
    if (!found) return null;
    return offset + episode;
  } catch {
    return null;
  }
}

// Bounded master probe — the card-level "works" bar: only lanes whose master
// answers 200 #EXTM3U ship. Also yields the honest height badge.
async function probeMaster(url) {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': BROWSER_UA },
      signal: AbortSignal.timeout(MASTER_PROBE_TIMEOUT),
    });
    if (!res.ok) return null;
    const body = await boundedFetchText(res); // Task 621 audit (run-16, L2): bounded read
    if (!body || !body.trim().startsWith('#EXTM3U')) return null;
    let maxW = 0, maxH = 0;
    for (const m of body.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
      const w = Number(m[1]), h = Number(m[2]);
      if (w > maxW) { maxW = w; maxH = h; }
    }
    const subs = (body.match(/TYPE=SUBTITLES/g) || []).length;
    const height = !maxW ? undefined
      : maxW >= 3400 ? 2160 : maxW >= 1800 ? 1080 : maxW >= 1150 ? 720 : 480;
    return { height, subs };
  } catch {
    return null;
  }
}

export class OneTouchTV extends Source {
  constructor(fetcher) {
    super();
    this.id = 'onetouchtv';
    this.label = 'OneTouchTV';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://onetouchtv.xyz';
    this.fetcher = fetcher;
    this.ttl = RESULT_TTL_MS;
    this.tags = ['HLS', 'Subtitles', 'Anime'];
    this.animeOnly = false;
    // Task 487: the merged card pipeline routes every card through the
    // ExtractorRegistry — without the Nuvio routing flag the registry picked
    // `undefined` for the direct kisskh/loklok masters and crashed
    // ('endsWith' of undefined), dropping every card in real /stream rounds
    // (measured locally). With the flag + meta.nuvioProvider and NO Referer,
    // NuvioExtractor ships the bare-200 masters DIRECT (its documented
    // no-Referer pass-through — the exact shape the isolation probes proved).
    this.usesNuvioExtractor = true;
  }

  async handleInternal(ctx, type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const season = isTv ? (tmdbId.season || 1) : undefined;
    const episode = isTv ? (tmdbId.episode || 1) : undefined;
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const rows = await searchRows(name);
    if (!rows.length) return [];
    const match = pickMatch(rows, name, year, isTv ? 'series' : 'movie');
    if (!match) {
      console.log(`[onetouchtv] no catalogue match for "${name}" (${rows.length} rows)`);
      return [];
    }
    const showId = match.id ?? match.vod_id;
    const detail = await detailOf(showId);
    if (!detail) return [];
    const episodes = Array.isArray(detail?.episodes) ? detail.episodes : [];

    let playId = null;
    if (isTv) {
      const abs = await absoluteEpisode(ctx, this.fetcher, Number(tmdbId.id), season, episode);
      const wantNums = [abs, episode].filter((n) => Number.isFinite(n)).map(String);
      const hit = episodes.find((e) => wantNums.includes(String(e?.episode))) ||
                  episodes.find((e) => wantNums.includes(String(e?.playId)));
      if (!hit) {
        console.log(`[onetouchtv] episode ${season}x${episode} (abs ${abs}) not in ${episodes.length} entries for ${showId}`);
        return [];
      }
      playId = hit.playId ?? hit.id;
    } else {
      const only = episodes[0];
      playId = only?.playId ?? only?.id ?? null;
    }
    if (!playId) return [];

    let sources = [];
    let tracks = [];
    try {
      const ep = await fetchEnc(`/vod/${encodeURIComponent(showId)}/episode/${encodeURIComponent(String(playId))}`);
      const r = ep?.result ?? ep;
      sources = Array.isArray(r?.sources) ? r.sources : [];
      tracks = Array.isArray(r?.track) ? r.track : [];
    } catch (e) {
      console.log(`[onetouchtv] episode fetch failed for ${showId}/${playId}: ${e?.message || e}`);
      return [];
    }

    // Card-level works bar: probe every lane master in parallel, ship only
    // lanes whose master answers 200 #EXTM3U (bare — measured for kisskh +
    // loklok). Non-m3u8 sources (mp4 lanes) ship unlabeled only if the URL
    // clearly points at a media file; otherwise skipped.
    const lanes = sources.filter((s) => /^https?:\/\//i.test(s?.url || ''));
    const probed = await Promise.all(lanes.map((s) => (
      /m3u8/i.test(s?.url || '') ? probeMaster(s.url) : Promise.resolve('non-m3u8')
    )));

    // Subtitle/audio tracks with absolute http(s) urls — attach to all cards.
    const subtitleFiles = [];
    for (const t of tracks) {
      const u = typeof t === 'string' ? t : (t?.url || t?.file || t?.src);
      if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
        subtitleFiles.push({ url: u, lang: t?.lang || t?.language || t?.label || undefined });
      }
    }

    const country = String(detail?.country || match?.country || '').toLowerCase();
    const extraCC = country.includes('korean') || country === 'kr' ? [CountryCode.ko]
      : country.includes('japan') || country === 'jp' ? [CountryCode.ja]
      : country.includes('china') || country === 'cn' ? [CountryCode.zh]
      : [];

    const results = [];
    const seen = new Set();
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      const probe = probed[i];
      if (probe !== 'non-m3u8' && !probe) continue; // master dead — honest skip
      if (seen.has(lane.url)) continue;
      seen.add(lane.url);
      const serverLabel = String(lane.source || lane.name || `Lane ${seen.size}`).slice(0, 24);
      const isHls = /m3u8/i.test(lane.url || '');
      const resLabel = probe && probe.height
        ? (probe.height >= 2160 ? '4K' : `${probe.height}p`)
        : '';
      const bits = ['OneTouchTV', serverLabel];
      if (resLabel) bits.push(resLabel);
      const descParts = [`OneTouchTV ${serverLabel} lane`];
      if (resLabel) descParts.push(`up to ${resLabel}`);
      if (probe?.subs) descParts.push(`${probe.subs} embedded subtitle track(s)`);
      if (subtitleFiles.length) descParts.push(`${subtitleFiles.length} subtitle file(s)`);
      results.push({
        // Task 487 (measured): the merged card pipeline reads url.href — the
        // result url must be a URL INSTANCE (a bare string crashed the
        // ExtractorRegistry hop with 'endsWith' of undefined and dropped
        // every card in real /stream rounds while isolation probes passed).
        url: new URL(lane.url),
        format: isHls ? Format.hls : Format.mp4,
        meta: {
          countryCodes: [CountryCode.multi, CountryCode.en, ...extraCC],
          title: `${title} — ${bits.join(' ')}`,
          description: descParts.join(' · '),
          sourceId: this.id,
          sourceLabel: this.label,
          ...(probe?.height && { height: probe.height }),
          serverName: serverLabel,
          nuvioProvider: true,
          ...(subtitleFiles.length && {
            subtitles: subtitleFiles.map((sf, si) => ({
              id: `onetouchtv-${seen.size}-${si}`,
              url: sf.url,
              ...(sf.lang ? { lang: sf.lang } : {}),
            })),
          }),
        },
      });
    }
    console.log(`[onetouchtv] ${isTv ? 'series' : 'movie'} ${title} → ${results.length} card(s) from ${lanes.length} lane(s) (${episodes.length} episodes known)`);
    return results;
  }
}
