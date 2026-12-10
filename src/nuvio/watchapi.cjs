'use strict';
// src/nuvio/watchapi.cjs — WatchAPI source (Task 666, 2026-12-10)
//
// The owner's order: "check this api keys and check if any of the sources is
// working and returning playable streams upto 4k with enriched metadata and
// subtitles… If it has any existing source do check if it has new upstreams…
// Only add if it works."
//
// The repo https://github.com/Watchout2025/api is a STATIC pre-scraped
// catalog keyed by TMDB id (inventoried + measured live 2026-12-10):
//   bigbang/{movie,tv}/…   — darkbright6.top multi-audio HLS masters, up to
//                            3840x2160 (4K measured on 5 titles), embedded
//                            audio groups (Eng/Hindi/Tamil/Korean/Chinese/
//                            Es-Latn/Pt-Br/Filipino/German/Japanese) and
//                            embedded subtitle groups on many masters.
//                            30/31 files answered 200 m3u8 (sandbox AND
//                            Render egress).
//   orion/{movie,tv}/…     — rousav.tech HLS masters (img./gzip. hosts), 1080p
//                            + built-in TYPE=SUBTITLES groups (English,
//                            Arabic, Bahasa). 10/10 alive both egresses.
//   hls/{movie,tv}/…       — MIXED host census (measured): cloudfront
//                            d3sgzbosmwirao.cloudfront.net = 1456 URLs, live
//                            shaka-packager masters with multi-audio
//                            (hi/ko/…) + embedded subs; hugh.cdn.rumble.cloud
//                            = 494 live direct MP4s (206 + ftyp bytes);
//                            bigf.imostatic.com / bigf.bigo.sg / chat.-
//                            ≈ 5070 URLs = the febbox-token CDN class (401
//                            {"code":1000,"msg":"Token Empty"} — signed by
//                            the fem module API per-title, NOT replayable
//                            from a static catalog — Aether already serves
//                            this ecosystem live); kisskh.megaplay.su = 403
//                            embed-only; cloudstorage.naver.com = 401;
//                            multimovies.rpmhub.site = HTML player page;
//                            several hundred rotating .cfd/.sbs/.shop junk
//                            subdomains = dead (404). ONLY the cloudfront +
//                            rumble classes ship from here.
//   sub/movie/<id>/…       — English SRT via raw.githubusercontent (200,
//                            78KB real SRT measured).
//
// Delivery law (verified from BOTH egresses before a line shipped):
//   raw.githubusercontent.com 200 (catalog leg, 126ms from Render);
//   maple6.darkbright6.top 200 master; d3sgzbosmwirao.cloudfront.net 200
//   master; gzip.rousav.tech 200 master; hugh.cdn.rumble.cloud 200 video/mp4
//   (86ms). All UA-only — no Referer/Cookie contract anywhere.
//
// NO secrets ride this source: the orion api_key is an upstream per-URL
// query param already embedded in the catalog's own links (never echoed
// here beyond what the catalog itself publishes).

const { boundedGotText } = require('../utils/bounded-read.cjs');

const RAW_BASE = 'https://raw.githubusercontent.com/Watchout2025/api/main';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Per-fetch budget — the wrapper races this scraper at 20s; family fetches
// run parallel (~130ms each measured) + master reads parallel (~130-900ms).
const FETCH_MS = 8000;

// hls-family host classification (measured 2026-12-10, see header).
const HLS_HOST_CLASSES = [
  { re: /(^|\.)d3sgzbosmwirao\.cloudfront\.net$/i, cls: 'master' },
  { re: /(^|\.)hugh\.cdn\.rumble\.cloud$/i, cls: 'mp4' },
  // febbox-token CDN family — playable only through the Aether module API's
  // per-title session signing; a static catalog replay 401s ("Token Empty").
  { re: /(^|\.)(imostatic\.com|bigo\.sg)$/i, cls: 'skip' },
  // embed-only / auth-walled / player-page classes
  { re: /(^|\.)kisskh\.megaplay\.su$/i, cls: 'skip' },
  { re: /(^|\.)cloudstorage\.naver\.com$/i, cls: 'skip' },
  { re: /(^|\.)rpmhub\.site$/i, cls: 'skip' },
];
// Everything else (rotating junk subdomains: .cfd/.sbs/.shop/.cyou/.space/
// .online/.site/.store/.biz/.pro/.xyz families measured 404) skips too —
// the default class below is 'skip'.

function classifyHlsHost(hostname) {
  for (const { re, cls } of HLS_HOST_CLASSES) if (re.test(hostname)) return cls;
  return 'skip';
}

function isM3u8Url(u) { return /\.m3u8(\?|$)/i.test(u); }

// Parse one HLS master: max video height, audio track names/languages,
// subtitle presence. Pure + bounded (masters measured 0.4-10KB).
function parseMaster(text) {
  const out = { height: 0, audio: [], subs: 0, variants: 0 };
  const res = [...text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map((m) => parseInt(m[2], 10));
  if (res.length) out.height = Math.max(...res);
  out.variants = (text.match(/#EXT-X-STREAM-INF/g) || []).length;
  for (const m of text.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*/g)) {
    const line = m[0];
    const name = (line.match(/NAME="([^"]+)"/) || [])[1] || '';
    const lang = (line.match(/LANGUAGE="([^"]+)"/) || [])[1] || '';
    // NAMEs sometimes comma-join several languages ("English, Greek")
    for (const piece of name.split(',').map((s) => s.trim()).filter(Boolean)) {
      out.audio.push({ name: piece, lang: lang && !/[,]/.test(lang) ? lang : '' });
    }
  }
  out.subs = (text.match(/#EXT-X-MEDIA:TYPE=SUBTITLES/g) || []).length;
  return out;
}

function qualityLabel(height) {
  if (height >= 2100) return '4K';
  if (height) return `${height}p`;
  return '';
}

async function fetchRaw(pathname, { timeoutMs = FETCH_MS } = {}) {
  const url = `${RAW_BASE}/${pathname}`;
  try {
    const r = await boundedGotText(url, { headers: { 'User-Agent': UA }, timeout: { request: timeoutMs } });
    if (r.statusCode !== 200 || !r.body) return '';
    return String(r.body).trim();
  } catch {
    return '';
  }
}

// Family URL plans for a (tmdbId, mediaType, season, episode) request.
// movie families store ONE url per file; tv families store {episode: url}.
async function familyUrls(fam, mediaType, id, season, episode) {
  if (mediaType === 'movie') {
    const t = await fetchRaw(`${fam}/movie/${id}`);
    if (!t) return [];
    return t.startsWith('{') || t.startsWith('[') ? [] : [t]; // plain-text URL shape
  }
  const t = await fetchRaw(`${fam}/tv/${id}/S${season}.json`);
  if (!t) return [];
  let map = null;
  try { map = JSON.parse(t); } catch { return []; }
  if (!map || typeof map !== 'object') return [];
  // episode may arrive as number or string key
  const direct = map[String(episode)] || map[episode];
  if (direct && typeof direct === 'string') return [direct];
  // honest: no season-file / no episode row → empty
  return [];
}

async function getStreams(tmdbId, mediaType, season, episode) {
  const id = String(tmdbId);
  const s = Math.max(1, parseInt(season || 1, 10) || 1);
  const e = Math.max(1, parseInt(episode || 1, 10) || 1);

  // 1) catalog legs — bigbang + orion + hls in parallel (bounded)
  const [bb, or, hls] = await Promise.all([
    familyUrls('bigbang', mediaType, id, s, e),
    familyUrls('orion', mediaType, id, s, e),
    familyUrls('hls', mediaType, id, s, e),
  ]);
  const candidates = [
    ...bb.map((u) => ({ url: u, fam: 'bigbang' })),
    ...or.map((u) => ({ url: u, fam: 'orion' })),
  ];
  // hls family: host-classify BEFORE any fetch — only the measured-live
  // cloudfront-master + rumble-mp4 classes proceed (skip = never shipped).
  for (const raw of hls) {
    try {
      const h = new URL(raw).hostname;
      const cls = classifyHlsHost(h);
      if (cls === 'master' || cls === 'mp4') candidates.push({ url: raw, fam: 'hls' });
    } catch { /* malformed url — skip */ }
  }
  if (!candidates.length) return [];

  // 2) master reads in parallel (m3u8 → parse quality/audio/subs; mp4 → as-is)
  const streams = await Promise.all(candidates.map(async (c) => {
    if (isM3u8Url(c.url)) {
      let master = '';
      try {
        const r = await boundedGotText(c.url, { headers: { 'User-Agent': UA }, timeout: { request: FETCH_MS } });
        master = r.statusCode === 200 && r.body ? String(r.body) : '';
      } catch { master = ''; }
      if (master && master.includes('#EXTM3U')) {
        const p = parseMaster(master);
        const q = qualityLabel(p.height);
        return {
          url: c.url,
          name: `WatchAPI | ${q || 'Auto'} | ${c.fam}`,
          title: `${q || 'HLS'}${p.audio.length ? ` • ${[...new Set(p.audio.map((a) => a.name))].slice(0, 3).join(', ')}` : ''}`,
          quality: q || 'Auto',
          // UA-only transport (measured: every host answers 200 with UA alone)
          headers: { 'User-Agent': UA },
          ...(p.audio.length ? { audioTracks: [...new Set(p.audio.map((a) => a.name))] } : {}),
          ...(c.fam ? { releaseName: `${c.fam}-master${p.variants ? ` ${p.variants}v` : ''}${p.subs ? ` ${p.subs}subs` : ''}` } : {}),
        };
      }
      // master read failed — still ship? NO: an unreadable master is exactly
      // the dead-card class the ship gate drops; honest skip.
      return null;
    }
    // mp4 class (rumble): direct file, no master. size unknown — honest.
    return {
      url: c.url,
      name: `WatchAPI | MP4 | ${c.fam}`,
      title: 'MP4',
      quality: '',
      headers: { 'User-Agent': UA },
      releaseName: `${c.fam}-mp4`,
    };
  }));

  const live = streams.filter(Boolean);
  if (!live.length) return [];

  // 3) movie subtitles from the repo's own srt lane (raw.githubusercontent,
  //    measured 200). TV episode srt naming on cloudinary proved undiscoverable
  //    (endpoint dirs, 4 name shapes probed 404) — movies only, honest scope.
  if (mediaType === 'movie') {
    const t = await fetchRaw(`sub/movie/${id}/subtitles.json`);
    let map = null;
    try { const j = JSON.parse(t); map = j && j.subtitles && typeof j.subtitles === 'object' ? j.subtitles : null; } catch { map = null; }
    if (map) {
      const subs = Object.entries(map).slice(0, 6).map(([lang, u]) => ({
        id: String(lang).slice(0, 8),
        url: String(u),
        lang: String(lang),
      })).filter((x) => /^https?:\/\//.test(x.url));
      if (subs.length) for (const st of live) st.subtitles = subs;
    }
  }

  return live;
}

module.exports = { getStreams, parseMaster, classifyHlsHost, qualityLabel };
