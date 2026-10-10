// src/nuvio/vidy.cjs
// vidy.st — Multi-Server Stream Extractor (direct playable HLS up to 4K)
//
// Reverse-engineered from the vidy.st embed player (Task 248, byte-verified):
//
// CHAIN (movie/TV — the "city servers"):
//   1. GET https://api.wecollege.net/seed?mediaId=<tmdbId>
//        → { seed, ttlMs }  (seed rotates per request; cacheable ~30s)
//   2. GET https://api.wecollege.net/<city>/sources
//        ?title=<title>&mediaType=movie|tv&year=<y>&episodeId=<e>&seasonId=<s>
//        &tmdbId=<tmdb>&imdbId=<tt...>&enc=2&seed=<seed>
//        → base64url ciphertext
//   3. Decrypt: base64url → bytes; XOR with a keystream derived from
//      (seed, tmdbId); first 4 plaintext bytes MUST be the magic "mvm1";
//      the rest is UTF-8 JSON: { sources:[{quality,url}], subtitles:[{lang,url}], thumbnail? }
//
//   The keystream cipher was ported 1:1 from the site bundle (webpack chunk
//   6476/122 module 1229) and verified live: Inception miami/boise decrypt to
//   2160p/1080p/720p/480p masters; ffprobe of the 2160p master = 3840x2160
//   H.264 + AAC; 5s ffmpeg extract OK (scripts/task248c/d + task248f).
//
//   Playback contract (measured):
//     - Playlist hosts (moon.zenoak.top /vd/ + /vdb/, sun.paleoak.top /r6/,
//       *.workers.dev/video.m3u8) are REFERER-GATED: 403/404 without
//       `Referer: https://vidy.st/`, 200 with it. Cards ship that Referer via
//       buildStreamResults → meta.nuvioReferer → /proxy (which also injects it
//       on every rewritten segment URL).
//     - Segment host (stormhive.top) is OPEN (200 with any headers).
//     - austin (qixno442run.com) returns 302 + URL embeds the requester IP —
//       playable because /proxy fetches from the SAME egress that signed.
//
// ANIME (the "anikoto" leg — sub + dub):
//   GET https://anime.vidy.st/api/search?keyword=<title>&page=1
//     → { results: { data: [{ slug: "<id>/ep-1", title, sub, dub, ... }] } }
//   GET https://api.wecollege.net/anikoto/sources-id?providerId=<id>&episodeId=<n>&dub=<bool>
//     → PLAIN JSON { mediaSources: { sources, subtitles }, details: { episodes } }
//   Measured 2026-10-11: the anikoto upstream returns EMPTY for every title
//   (real browser capture agrees — scripts/task248e). The leg stays wired so
//   it self-heals the moment upstream fills; anime ALSO delivers through the
//   city servers via TMDB-TV ids (Jujutsu Kaisen S1E1 2160p verified live).
//
// Rate limiting: api.wecollege.net 429s aggressively under bursts (measured
// after ~12 rapid calls). Cities are queried in batches of 4 with 600ms gaps,
// one retry per city on 429/5xx/timeout, and the whole sweep honors a 24s
// internal deadline (partial results returned — mirrors streamxtv.cjs).
//
// CITIES (19 in the site bundle; 13 wired here):
//   miami/boise   — "Original audio. May have 4K" (measured: 2160p+1080p+720p+480p)
//   vegas/reno/oakland/seattle/phoenix/atlanta/portland — "Original audio"
//   austin        — Indian multi-audio (quality field = Hindi/English/Tamil/Telugu)
//   munich/berlin — German audio (language=german / altTitle params)
//   paris         — French audio; delhi — Hindi audio; cancun/madrid — Spanish
//   dallas/tampa/orlando — same "original audio" class as vegas, SKIPPED to
//   halve the 429 surface (their payload duplicates vegas-class results).

'use strict';

const API_BASE = 'https://api.wecollege.net';
const ANIME_SEARCH_BASE = 'https://anime.vidy.st/api';
const REFERER = 'https://vidy.st/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── Sweep tuning (measured 429 surface, see header) ─────────────────────────
const SWEEP_DEADLINE_MS = 24000;   // internal deadline — partial results returned
const BATCH_SIZE = 4;              // cities per batch
const BATCH_DELAY_MS = 600;        // gap between batches
const REQUEST_TIMEOUT_MS = 7000;   // per city attempt (healthy answers land in 1-3s)
const CITY_RETRIES = 1;            // one retry per city (2 attempts total)
const RETRY_BACKOFF_MS = 1600;     // 429/5xx backoff
const EXTENDED_ENTRY_MS = 12000;   // extended wave starts only before this mark
const MAX_SUBTITLES = 20;          // deduped by language (repo convention)

// Wave 1 — primary English-audio cities (4K-capable first). Trimmed to 6:
// the API's per-IP window is ~20 calls (measured 429s), seed+sources = 2
// calls per city, so 6 cities = 12 calls keeps a sweep inside the window.
// vegas (timeout-prone, 9s+) and portland (paleoak duplicate class) moved to
// the extended wave.
const PRIMARY_CITIES = ['miami', 'boise', 'seattle', 'phoenix', 'atlanta', 'reno'];
// Wave 2 — bonus audio servers; only swept while a primary city already
// delivered (protects the 429 budget when the upstream is throttling us)
const EXTENDED_CITIES = ['austin', 'munich', 'berlin', 'paris', 'delhi', 'cancun', 'madrid', 'portland', 'vegas'];

// City → audioTracks stamping (rule 35: per-source names from parsed data)
const CITY_AUDIO = {
  austin: null,      // per-card language from the quality field
  munich: ['German'],
  berlin: ['German'],
  paris: ['French'],
  delhi: ['Hindi'],
  cancun: ['Spanish'],
  madrid: ['Spanish'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// got-scraping loader (Chrome TLS fingerprint — repo convention)
let _gs = null;
async function getGs() {
  if (_gs !== null) return _gs;
  try { _gs = (await import('got-scraping')).gotScraping; }
  catch { _gs = false; }
  return _gs;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cipher — ported byte-for-byte from the vidy.st bundle (module 1229) and
// verified against live payloads (magic "mvm1"). Do not "simplify": the
// schedule's sparse 61-slot table and the group counter semantics are part of
// the wire format.
// ─────────────────────────────────────────────────────────────────────────────
const SHA256_K16 = [1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580];
const MAGIC = [109, 118, 109, 49]; // "mvm1"

function murmur(e) {
  e >>>= 0; e ^= e >>> 16; e = Math.imul(e, 2246822507) >>> 0;
  e ^= e >>> 13; e = Math.imul(e, 3266489909) >>> 0;
  return (e ^= e >>> 16) >>> 0;
}
function rotl(e, t) {
  e >>>= 0; if ((t &= 31) === 0) return e >>> 0;
  return (e << t | e >>> (32 - t)) >>> 0;
}
function keySchedule(seed, mediaId) {
  // NOTE (verified): (e*(e+1)&1) is 0 for EVERY integer, so the site's
  // odd-length RC4 branch is dead code and the 61-slot schedule always runs.
  const S = Array(61);
  const fnv = (s) => {
    let t = 2166136261;
    for (let i = 0; i < s.length; i++) t = Math.imul(t ^ s.charCodeAt(i), 16777619) >>> 0;
    return murmur(t);
  };
  let s = murmur(fnv(seed) ^ murmur(mediaId >>> 0 ^ 2654435769)) >>> 0;
  for (let e = 0; e < 8; e++) {
    const slot = s % 61;
    s = rotl(s + 2654435769 >>> 0, 7 + (7 & e));
    S[slot] = (s ^ murmur(s)) >>> 0;
    s = murmur(s + slot >>> 0);
  }
  return { S, acc: murmur(2779096485 ^ s) >>> 0 };
}
function keystream(sched, len) {
  // Output byte index counts bytes; the step counter counts 4-byte GROUPS
  // (n++ once per step, feeds imul(2654435769, t+1)). Sparse-table semantics
  // (`d in S`) are load-bearing: holes yield r=0 and S[d]=0.
  const out = new Uint8Array(len);
  let e = 0, grp = 0;
  const { S } = sched;
  while (e < len) {
    const d = sched.acc % 61;
    const r = 0 - Number(d in S);
    const i = S[d] >>> 0;
    const s2 = (i ^ Math.imul(2654435769, grp + 1)) >>> 0;
    const a = sched.acc;
    let lv = ((a ^ s2) >>> 0 | (a & s2 & r) >>> 0) >>> 0;
    lv = (rotl(lv + a >>> 0, 31 & d) ^ rotl(a, 31 & Math.imul(d, 7))) >>> 0;
    const t = murmur(lv + 2654435769 >>> 0);
    S[d] = t >>> 0; sched.acc = t;
    const v = t >>> 0;
    out[e++] = 255 & v;
    if (e < len) out[e++] = v >>> 8 & 255;
    if (e < len) out[e++] = v >>> 16 & 255;
    if (e < len) out[e++] = v >>> 24 & 255;
    grp++;
  }
  return out;
}
function vidyDecrypt(payload, seed, mediaId) {
  const ct = new Uint8Array(Buffer.from(
    payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(4 * Math.ceil(payload.length / 4), '='),
    'base64'
  ));
  const ks = keystream(keySchedule(seed, mediaId), ct.length);
  for (let i = 0; i < ct.length; i++) ct[i] ^= ks[i];
  for (let i = 0; i < MAGIC.length; i++) {
    if (ct[i] !== MAGIC[i]) throw new Error('vidy decrypt failed: bad seed or tampered payload');
  }
  return JSON.parse(Buffer.from(ct.subarray(MAGIC.length)).toString('utf8'));
}

// ── Seed handling ──
// MEASURED (Task 248 local E2E rounds): a seed is USE-LIMITED server-side —
// two parallel cities sharing one seed both pass, the next consumer 401s.
// So every city probe gets its OWN seed, prefetched sequentially per batch
// (issuing a new seed does not invalidate an unconsumed one — a shared seed
// served its first two consumers fine), and a 401 retry force-fetches a
// fresh one. No cross-city seed cache on purpose.

async function fetchText(path, { query, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const gs = await getGs();
  const url = new URL(path, API_BASE);
  if (query) for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = { 'User-Agent': UA, 'Referer': REFERER, 'Accept': '*/*' };
  if (gs) {
    const res = await gs.get(url.href, {
      headers, timeout: { request: timeout }, throwHttpErrors: false, http2: false,
    });
    return { status: res.statusCode, body: res.body };
  }
  const r = await fetch(url.href, { headers, signal: AbortSignal.timeout(timeout) });
  return { status: r.status, body: await r.text() };
}

const seedInflight = new Map();
// A 429 from the seed endpoint means the per-IP window is exhausted —
// further calls this window only dig deeper. ADAPTIVE cooldown (measured on
// prod: Render's egress re-exhausts the window faster than a fixed 30s
// recovers — the cache-keeper's idle ticks re-enter vidy every cycle): the
// cooldown DOUBLES on every 429 (45s → 300s cap) and resets to base after a
// clean sweep, so the long-run demand always converges under the window's
// refill rate. Overlapping requests get an honest fast-zero.
let sweepCooldownUntil = 0;
let sweepCooldownMs = 45000;

function noteSeed429() {
  sweepCooldownMs = Math.min(sweepCooldownMs * 2, 300000);
  sweepCooldownUntil = Date.now() + sweepCooldownMs;
  console.log(`[vidy] seed 429 — cooldown ${Math.round(sweepCooldownMs / 1000)}s`);
}
function noteSweepSuccess() {
  sweepCooldownMs = 45000;
}

async function fetchSeedOnce(mediaId) {
  const { status, body } = await fetchText('/seed', { query: { mediaId } });
  if (status === 429) {
    noteSeed429();
    throw new Error('seed HTTP 429');
  }
  if (status !== 200) throw new Error(`seed HTTP ${status}`);
  return JSON.parse(body).seed;
}

// Serialized per mediaId so concurrent 401 force-refreshes cannot issue
// racing seeds (a parallel seed burst churns 401s across the whole batch).
async function fetchSeedFresh(mediaId) {
  const key = String(mediaId);
  const running = seedInflight.get(key);
  if (running) return running;
  const p = fetchSeedOnce(mediaId).finally(() => seedInflight.delete(key));
  seedInflight.set(key, p);
  return p;
}

// Normalize the API's quality labels (repo convention: 2160p → '4K').
function normalizeQuality(raw) {
  if (!raw) return 'Auto';
  const q = String(raw).trim();
  const ql = q.toLowerCase();
  if (ql.includes('2160') || /(^|[^a-z])4k([^a-z]|$)/.test(ql)) return '4K';
  if (ql === '1440p') return '1440p';
  if (ql === '1080p') return '1080p';
  if (ql === '720p') return '720p';
  if (ql === '480p' || ql === '480') return '480p';
  if (ql === '360p' || ql === '360') return '360p';
  const m = q.match(/(\d{3,4})p/i);
  if (m) {
    const h = parseInt(m[1]);
    if (h >= 2160) return '4K';
    if (h >= 1080) return '1080p';
    if (h >= 720) return '720p';
    if (h >= 480) return '480p';
    if (h >= 360) return '360p';
  }
  // 'Auto', 'Auto HLS' — and austin's language-labels (Hindi/English/…) are
  // handled by the caller (quality field is a LANGUAGE there, not a
  // resolution) — the wrapper stamps audioTracks and maps to 'Auto'.
  return 'Auto';
}

// One city probe: seed → sources → decrypt → normalized stream objects.
// Returns [] on any failure (honest zero per city).
async function probeCity(city, p, mediaId, deadline, seedOverride, retries = CITY_RETRIES) {
  const extra = {};
  if (city === 'munich') extra.language = 'german';
  if (city === 'berlin' && p.altTitle) extra.altTitle = p.altTitle;
  if (city === 'madrid' && p.altTitle) extra.altTitle = p.altTitle;

  let lastStatus = 0; // 401 → seed-refresh retry skips the backoff
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      if (Date.now() > deadline) break;
      // 401 = consumed seed → the forced refresh below already ran; retry
      // immediately. Everything else (429/5xx/timeout) backs off first.
      if (lastStatus !== 401) await sleep(RETRY_BACKOFF_MS);
    }
    try {
      // Attempt 0 uses the batch-prefetched seed (use-limited server-side —
      // see the seed-handling note); retries always force a fresh one.
      const seed = (attempt === 0 && seedOverride) ? seedOverride : await fetchSeedFresh(mediaId);
      const { status, body } = await fetchText(`/${city}/sources`, {
        query: { ...p, ...extra, enc: '2', seed },
        timeout: REQUEST_TIMEOUT_MS,
      });
      lastStatus = status;
      if (status === 401 && attempt < retries) {
        // Seed consumed server-side — a fresh one is fetched on the retry.
        throw new Error('HTTP 401 (seed consumed)');
      }
      if (status === 429 || status >= 500) throw new Error(`HTTP ${status}`);
      if (status !== 200 || !body) throw new Error(`HTTP ${status || 'empty'}`);
      const json = vidyDecrypt(body, seed, mediaId);
      const out = [];
      for (const s of (json.sources || [])) {
        if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
        // austin's quality field is a LANGUAGE (Hindi/English/Tamil/Telugu)
        const isLangQuality = /^(hindi|english|tamil|telugu|german|french|spanish|portuguese|japanese)$/i.test(String(s.quality || ''));
        const audioLang = isLangQuality ? String(s.quality) : (CITY_AUDIO[city] || []).join(', ') || '';
        out.push({
          url: s.url,
          quality: isLangQuality ? 'Auto' : normalizeQuality(s.quality),
          name: `Vidy ${city.charAt(0).toUpperCase() + city.slice(1)}`,
          city,
          audioLang: audioLang || undefined,
          subtitles: (json.subtitles || [])
            .filter((t) => t && typeof t.url === 'string' && t.url.startsWith('http'))
            .map((t) => ({ id: String(t.lang || t.language || 'en').slice(0, 8) || 'en', url: t.url, lang: String(t.lang || t.language || 'English') })),
        });
      }
      return out;
    } catch (e) {
      if (attempt >= retries || Date.now() > deadline) {
        console.log(`[vidy] ${city} failed: ${String(e.message || e).slice(0, 80)}`);
        return [];
      }
    }
  }
  return [];
}

// ── Anime leg (anikoto) — plain JSON, sub + dub flags ───────────────────────
const animeSearchCache = new Map();

async function findAnimeProviderId(title) {
  const key = String(title || '').toLowerCase().trim();
  if (!key) return null;
  const hit = animeSearchCache.get(key);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.id;
  try {
    const { status, body } = await fetchText(`${ANIME_SEARCH_BASE}/search`, {
      query: { keyword: title, page: 1 }, timeout: 8000,
    });
    if (status !== 200) throw new Error(`HTTP ${status}`);
    const json = JSON.parse(body);
    const rows = json?.results?.data || [];
    if (!rows.length) { animeSearchCache.set(key, { id: null, ts: Date.now() }); return null; }
    const exact = rows.find((r) => String(r.title || '').toLowerCase() === key) || rows[0];
    const id = String(exact.slug || '').split('/')[0] || null;
    animeSearchCache.set(key, { id, ts: Date.now() });
    if (animeSearchCache.size > 200) animeSearchCache.clear();
    return id;
  } catch (e) {
    console.log(`[vidy] anime search failed: ${String(e.message || e).slice(0, 80)}`);
    return null;
  }
}

async function probeAnikoto(providerId, episode, dub, deadline) {
  try {
    const { status, body } = await fetchText('/anikoto/sources-id', {
      query: { providerId, episodeId: episode || 1, dub },
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (status !== 200 || Date.now() > deadline) return [];
    const json = JSON.parse(body);
    const ms = json?.mediaSources || {};
    const out = [];
    for (const s of (ms.sources || [])) {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
      out.push({
        url: s.url,
        quality: normalizeQuality(s.quality) === 'Auto' ? 'Auto' : normalizeQuality(s.quality),
        name: `Vidy Anikoto ${dub ? 'DUB' : 'SUB'}`,
        city: 'anikoto',
        audioLang: dub ? 'English' : 'Japanese',
        subtitles: (ms.subtitles || [])
          .filter((t) => t && typeof t.url === 'string' && t.url.startsWith('http'))
          .map((t) => ({ id: String(t.lang || t.language || 'en').slice(0, 8) || 'en', url: t.url, lang: String(t.lang || t.language || 'English') })),
      });
    }
    return out;
  } catch (e) {
    console.log(`[vidy] anikoto(${dub ? 'dub' : 'sub'}) failed: ${String(e.message || e).slice(0, 80)}`);
    return [];
  }
}

// Sequential seed prefetch for one batch — never parallel (issuing seeds
// concurrently for the same mediaId churns 401s; measured in Task 248).
// A city whose seed fails to fetch still probes — it fetches its own on the
// retry path (probeCity attempt>0 always fetches fresh).
async function prefetchSeeds(cities, mediaId) {
  const seeds = [];
  for (const _c of cities) {
    try { seeds.push(await fetchSeedFresh(mediaId)); }
    catch { seeds.push(null); } // city falls back to its own inline fetch
  }
  return seeds;
}

function isRateLimited() {
  return Date.now() < sweepCooldownUntil;
}

// ── Public entry ─────────────────────────────────────────────────────────────
// getStreams({ tmdbId, mediaType, season, episode, title, year, imdbId, altTitle, isAnime })
// → [{ url, quality, name, city, audioLang, subtitles }]
async function getStreams(opts) {
  const {
    tmdbId, mediaType = 'movie', season, episode,
    title, year, imdbId, altTitle, isAnime = false,
  } = opts || {};
  if (!tmdbId) return [];
  if (isRateLimited()) return []; // window exhausted — honest fast-zero
  const deadline = Date.now() + SWEEP_DEADLINE_MS;

  const baseParams = {
    title: title || '',
    mediaType: mediaType === 'movie' ? 'movie' : 'tv',
    year: year || undefined,
    totalSeasons: mediaType === 'tv' ? undefined : undefined, // site sends it when known; TMDB total is not required (city responses resolve without it)
    episodeId: Number(episode) || 1,   // measured: the site sends 1/1 for movies too
    seasonId: Number(season) || 1,
    tmdbId: Number(tmdbId),
    imdbId: imdbId || undefined,
    ...(altTitle ? { altTitle } : {}),
  };

  const results = [];
  const seenUrls = new Set();
  const pushAll = (rows) => {
    for (const r of rows) {
      if (seenUrls.has(r.url)) continue;
      seenUrls.add(r.url);
      results.push(r);
    }
  };

  // Wave 1 — primary cities in batches of 4
  const primaryRows = [];
  for (let i = 0; i < PRIMARY_CITIES.length; i += BATCH_SIZE) {
    if (i > 0 && Date.now() < deadline) await sleep(BATCH_DELAY_MS);
    if (Date.now() > deadline || isRateLimited()) break;
    const batch = PRIMARY_CITIES.slice(i, i + BATCH_SIZE);
    const seeds = await prefetchSeeds(batch, tmdbId);
    const rows = await Promise.all(batch.map((c, ci) => probeCity(c, baseParams, tmdbId, deadline, seeds[ci])));
    primaryRows.push(...rows.flat());
    if (isRateLimited()) break; // window gone — stop digging
  }
  pushAll(primaryRows);

  // Wave 2 — bonus audio servers, only when wave 1 delivered AND the sweep
  // is still early enough (the 429 budget is shared; hammering a throttled
  // upstream poisons every later request for minutes).
  if (primaryRows.length > 0 && Date.now() - (deadline - SWEEP_DEADLINE_MS) < EXTENDED_ENTRY_MS) {
    await sleep(BATCH_DELAY_MS);
    for (let i = 0; i < EXTENDED_CITIES.length; i += BATCH_SIZE) {
      if (Date.now() > deadline || isRateLimited()) break;
      const batch = EXTENDED_CITIES.slice(i, i + BATCH_SIZE);
      const seeds = await prefetchSeeds(batch, tmdbId);
      const rows = await Promise.all(batch.map((c, ci) => probeCity(c, baseParams, tmdbId, deadline, seeds[ci], 0)));
      pushAll(rows.flat());
      if (isRateLimited()) break;
      if (i + BATCH_SIZE < EXTENDED_CITIES.length) await sleep(BATCH_DELAY_MS);
    }
  }

  if (results.length > 0) noteSweepSuccess();

  // Anime leg — sub + dub (currently honest-zero upstream; self-heals)
  if (isAnime && title) {
    const providerId = await findAnimeProviderId(title);
    if (providerId) {
      const [subRows, dubRows] = await Promise.all([
        probeAnikoto(providerId, Number(episode) || 1, false, deadline),
        probeAnikoto(providerId, Number(episode) || 1, true, deadline),
      ]);
      pushAll(subRows);
      pushAll(dubRows);
    }
  }

  return results;
}

module.exports = { getStreams, vidyDecrypt, normalizeQuality };
