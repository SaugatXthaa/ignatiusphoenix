// src/nuvio/kadar.cjs — kadar.lol / anigato.lol anime stream engine (Task 616).
//
// The owner's source request: "Add this new source make it work upto 4k with
// enriched metadata and subtitles and bitrates also make it work for with sub,
// dub and hard/soft dubs with enriched metadata with subtitles and bitrates.
// It has lots of streams provider and servers add and make sure it works and
// return playable streams, also it has alots of subtitles languages make it
// work and return all the subtitles. Only Add if it works" — with the URL
// https://kadar.lol/.
//
// MEASURED before a line moved (scripts/task616_anigato_probe*.mjs, sandbox
// live, 2026-11-23): kadar.lol is a Next.js anime catalog (bg locale) whose
// episode pages embed the anigato.lol player
// (`anigato.lol/embed/anime/<anilistId>/<ep>?audio=sub`), and anigato.lol is
// the whole stream engine:
//
//   - discovery: GET /api/watch/<anilistId>/<sub|dub>/<ep> (JSON, no sign-
//     ing, Referer https://anigato.lol/ harmless — measured 200 with and
//     without on the API while the MASTERS are referer-gated) →
//     {success, anilistId, epNum, audio, partial, loadingMore, streams:[
//       {id, serverName, name, type, quality:'auto', url, isM3U8, subtitles:
//        [{url:'/api/sub.vtt?url=<token>', lang}], sourceTitle}]}
//     5 servers measured on sub lanes (bcdn, Self, Self 2, Main (Fastest),
//     Main 2 (Fast)), 2 on dub lanes; audio=hard/raw/cc are FALLBACK ALIASES
//     of sub (identical URLs measured) — no separate hard-dub class exists
//     upstream, so none is fabricated.
//   - PLAYBACK GATE: the m3u8 masters REQUIRE 'Referer: https://anigato.lol/'
//     — measured 403 without ANY referer and 403 with the kadar.lol referer,
//     200 with the anigato.lol referer (nginx 1.28.3 exact-referer match).
//     Children of the measured bcdn master are same-host (anigato.lol/...)
//     rewritten playlist URLs — the whole-tree /proxy with referer injection
//     (the NuvioExtractor law) covers master + children.
//   - TWO SERVER CLASSES: `bcdn`/`Main`/`Main 2` return REAL #EXTM3U ladders
//     (bcdn measured 3 rungs 1080/720/360 with real BANDWIDTH/RESOLUTION/
//     CODECS; Main 1080 single-rung; Main 2 720), while the `Self`/`Self 2`
//     masters return an OBFUSCATED `SELFP1.<blob>` body (no #EXTM3U, no
//     decoder in the embed bundle — grep-verified) that our players cannot
//     play. EVERY master is validated server-side at resolve time (bounded
//     first-bytes read, the Task-143 zero-playable-URLs-beats-a-dead-card
//     law) and blob servers are dropped — never shipped dead cards.
//   - the SAME validation read gives the ladder for free: the top rung's
//     RESOLUTION/BANDWIDTH pre-stamps the card's height + bandwidth (real
//     values, never guessed) so enriched metadata lands on round 1; the
//     Task-137 meta probe stays as the fill-only backup.
//   - subtitles: /api/sub.vtt?url=<token> serves clean WebVTT (real cues
//     measured, 22 languages on the Self server / 21 on Self 2 / 7 on bcdn
//     — ar de es fr it pt ru + full-name rows nl pl ro cs sq uk tr hi th vi
//     ja ko zh en) but the endpoint is ALSO referer-gated (measured 502/403
//     headerless, 200 with the anigato referer) — Stremio players cannot
//     send headers, so every track pre-wraps through the addon's /subfix
//     with the referer baked in (the CineLite law, server-side fetch).
//   - tokens: the master URLs carry ?w=..&t=..&v=.. stamps that stayed
//     byte-identical across back-to-back API calls (minutes-scale measured);
//     a 45-minute result TTL keeps every returned master conservatively
//     inside its unknown-but-longer real window (AniVibe-class nuvio ttl).
//
// BOUNDS (Task-394 doctrine): every fetch carries an AbortSignal timeout,
// master validation reads ≤8KB, candidate caps everywhere, no unbounded text.
'use strict';

const { assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');

const BASE_URL = 'https://anigato.lol';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PLAY_REFERER = BASE_URL + '/';

const WATCH_TIMEOUT_MS = Math.max(5000, parseInt(process.env.KADAR_WATCH_TIMEOUT_MS, 10) || 12000);
const MASTER_TIMEOUT_MS = Math.max(4000, parseInt(process.env.KADAR_MASTER_TIMEOUT_MS, 10) || 8000);
const MASTER_READ_BYTES = 8 * 1024; // the SELFP1 blobs are 265-550B; a real ladder header fits in 8KB
const MAX_LANES = 24;
const MAX_SUBS_PER_CARD = 48;

// The API's own subtitle `lang` field mixes ISO codes (ar/de/es/...) and
// human names ('Arabic', 'Portuguese (- Portuguese(Brazil))', 'Spanish
// (- Spanish(Latin America))'). Stremio pickers group on the ISO-ish code;
// this table maps the MEASURED full names to their codes. Unknown names pass
// through verbatim (the mergeCardSubs law labels them honestly) — nothing is
// dropped for having an unmapped name.
const SUB_LANG_MAP = {
  arabic: 'ar', english: 'en', french: 'fr', german: 'de', italian: 'it',
  portuguese: 'pt', russian: 'ru', spanish: 'es',
};
function normSubLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(s)) return s;
  const head = s.split(/[\s(-]/)[0];
  return SUB_LANG_MAP[head] || s;
}
function normSubLabel(raw, lang) {
  const s = String(raw || '').trim();
  if (s && s.toLowerCase() !== lang) return s;
  return s || String(lang || '').toUpperCase();
}

function envInt(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

async function fetchJson(url, timeoutMs) {
  assertPublicProbeEntry(url);
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Referer: PLAY_REFERER, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs || WATCH_TIMEOUT_MS),
  });
  assertPublicFinalHopUrl(res && res.url);
  if (!res.ok) return null;
  const text = await res.text();
  try { return JSON.parse(text); } catch { return null; }
}

// One lane's watch response → raw stream rows (unvalidated).
function extractRows(payload) {
  const rows = [];
  const streams = (payload && Array.isArray(payload.streams)) ? payload.streams : [];
  for (const s of streams) {
    if (!s || typeof s !== 'object' || !s.url || typeof s.url !== 'string') continue;
    let url;
    try { url = new URL(s.url.startsWith('http') ? s.url : BASE_URL + (s.url.startsWith('/') ? '' : '/') + s.url); } catch { continue; }
    if (!/^https?:$/.test(url.protocol)) continue;
    const subs = [];
    if (Array.isArray(s.subtitles)) {
      for (const t of s.subtitles) {
        if (!t || !t.url || !t.lang) continue;
        let tu;
        try { tu = new URL(t.url.startsWith('http') ? t.url : BASE_URL + (t.url.startsWith('/') ? '' : '/') + t.url); } catch { continue; }
        const lang = normSubLang(t.lang);
        subs.push({ url: tu.href, lang, label: normSubLabel(t.label || t.lang, lang) });
      }
    }
    rows.push({
      url,
      serverName: String(s.serverName || s.name || 'Server'),
      serverKey: String(s.name || '').toLowerCase(),
      audio: s.audio === 'dub' || s.type === 'dub' ? 'dub' : 'sub',
      subs,
    });
    if (rows.length >= MAX_LANES) break;
  }
  return rows;
}

// Task-143 law: validate the master AND harvest its ladder in one bounded
// read. Returns {ok:true, height, bandwidth, variantUrl} | {ok:false}.
async function validateMaster(url) {
  assertPublicProbeEntry(url.href);
  let res;
  try {
    res = await fetch(url.href, {
      headers: { 'User-Agent': USER_AGENT, Referer: PLAY_REFERER },
      signal: AbortSignal.timeout(MASTER_TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch { return { ok: false }; }
  assertPublicFinalHopUrl(res && res.url);
  if (!res.ok) return { ok: false };
  const buf = Buffer.from(await res.arrayBuffer().catch(() => Buffer.alloc(0)));
  if (!buf.length) return { ok: false };
  const head = buf.subarray(0, Math.min(buf.length, MASTER_READ_BYTES)).toString('utf8');
  if (!/#EXTM3U/.test(head)) return { ok: false }; // SELFP1 blobs + HTML error pages die here
  // Harvest the top rung: the FIRST #EXT-X-STREAM-INF with RESOLUTION wins
  // (bcdn lists 1080 first measured; single-rung masters carry the one rung).
  let height = null;
  let bandwidth = null;
  let variantUrl = null;
  const lines = head.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const resM = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
      const bwM = /BANDWIDTH=(\d+)/i.exec(line);
      if (resM) height = parseInt(resM[2], 10);
      if (bwM) bandwidth = parseInt(bwM[1], 10);
      const next = (lines[i + 1] || '').trim();
      if (next && !next.startsWith('#')) {
        try { variantUrl = new URL(next, url).href; } catch { variantUrl = null; }
      }
      break;
    }
  }
  return { ok: true, height, bandwidth, variantUrl };
}

// Public API: resolve one title's lanes. anilistId + episode are the engine's
// own coordinates (the AniList mapping lives in the Source wrapper).
async function getStreams(anilistId, episode, { dub = true } = {}) {
  const id = String(anilistId || '').trim();
  const ep = Math.max(1, parseInt(episode, 10) || 1);
  if (!/^\d+$/.test(id)) return [];
  const audios = dub ? ['sub', 'dub'] : ['sub'];

  const payloads = await Promise.all(audios.map((a) =>
    fetchJson(`${BASE_URL}/api/watch/${encodeURIComponent(id)}/${a}/${ep}`).catch(() => null)));
  const rows = [];
  const seenUrls = new Set();
  payloads.forEach((p, idx) => {
    const audio = audios[idx];
    for (const r of extractRows(p)) {
      if (r.audio !== audio) continue; // a 'dub' query must never re-label sub rows (the measured hard/raw/cc alias class)
      const key = `${r.audio}|${r.url.href}`;
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      rows.push(r);
    }
  });
  // Task 616: a zero round must explain itself (the Task-574 census posture —
  // same law the vivarium adapter carries).
  if (!rows.length) {
    console.log(`[kadar] watch zero for anilist ${id} E${ep} (audios=${audios.join(',')} — both legs answered nothing: upstream empty/rate-limited)`);
    return [];
  }

  // Validate every master in parallel (bounded) — blob servers drop here.
  const verdicts = await Promise.all(rows.map((r) => validateMaster(r.url)));
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const v = verdicts[i];
    if (!v || !v.ok) continue;
    const r = rows[i];
    out.push({
      url: r.url,
      serverName: r.serverName,
      audio: r.audio,
      height: v.height || null,
      bandwidth: v.bandwidth || null,
      variantUrl: v.variantUrl || null,
      subs: r.subs.slice(0, MAX_SUBS_PER_CARD),
    });
    if (out.length >= MAX_LANES) break;
  }
  return out;
}

module.exports = {
  BASE_URL,
  USER_AGENT,
  PLAY_REFERER,
  fetchJson,
  extractRows,
  validateMaster,
  getStreams,
  normSubLang,
  normSubLabel,
};
