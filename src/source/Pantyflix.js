// src/source/Pantyflix.js
// pantyflix.org — movies/series/anime with direct download streams
//
// Pantyflix is a Next.js frontend that aggregates download links from
// Bollyflix, UHDMovies, AnimeShrine, etc. via /api/streamrip/download.
//
// API flow (verified live):
//   1. GET https://pantyflix.org/api/streamrip/download?type={movie|tv}&id={tmdbId}
//        For TV: &season={s}&episode={e}
//   2. Response: { ok, title, type, season, episode, downloads: [{ quality, source, server, size, url }] }
//   3. If url contains 'fastdlserver', resolve the redirect chain:
//      curl fastdlserver → gdflix page → /cflare/ link → cloud-dl workers.dev direct URL
//      (got-scraping can't bypass CF on gdflix.io, so we use system curl)
//   4. Direct URLs (cloud-dl workers.dev, dl.animeshrine.xyz) play in Stremio
//
// The fastdlserver resolution uses execSync('curl ...') because got-scraping
// gets 404 on fastdlserver URLs — curl has a different TLS fingerprint that
// bypasses the block.

import { execFileSync } from 'child_process'; // Task 253 run-2: dead execSync import removed (regression trap — every curl call is array-form execFileSync)
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { gotScraping } from 'got-scraping';
import { HeaderGenerator } from 'header-generator';

const BASE = 'https://pantyflix.org';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const hg = new HeaderGenerator({ browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'], locales: ['en-US', 'en'] });

function apiHeaders() {
  return {
    ...hg.getHeaders({ httpVersion: '2' }),
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Referer': `${BASE}/`,
    'Origin': BASE,
  };
}

// Magic-byte check — the streamrip API sometimes serves ZIP/RAR archives
// (PK/Rar! magic) for pack uploads. mpv cannot play archives; drop them so
// every Pantyflix card is real media. Conservative on network errors: a
// failed probe never kills a potentially playable card.
// Task 189: capped body reader — aborts after capBytes and cancels the
// stream so neither oversized files nor unread bodies pin the socket.
async function readBodyCapped(res, capBytes) {
  const reader = res.body?.getReader?.();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  try {
    while (total < capBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } catch { /* partial read is fine */ }
  try { await reader.cancel().catch(() => {}); } catch {}
  return Buffer.concat(chunks);
}
async function isPlayableMedia(urlStr) {
  try {
    const res = await fetch(urlStr, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-15' },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) { try { res.body?.cancel().catch(() => {}); } catch {} return true; } // status verdicts are IP-dependent — let the player try
    const ct = res.headers.get('content-type') || '';
    if (/text\/html/i.test(ct)) { try { res.body?.cancel().catch(() => {}); } catch {} return false; } // HTML gate page
    // Task 189: Range-ignoring hosts can serve the WHOLE file inside the 8s
    // window — arrayBuffer() buffered all of it. Cap the read at 64KB; only
    // the 4-byte magic matters.
    const buf = await readBodyCapped(res, 64 * 1024);
    const head = buf.subarray(0, 4).toString('binary');
    if (head.startsWith('PK')) return false;   // ZIP archive
    if (head.startsWith('Rar!')) return false; // RAR archive
    if (/application\/(zip|x-zip-compressed|rar)/i.test(ct)) return false;
    return true;
  } catch { return true; }
}

// Parse size string ("31.4GB", "550MB") to bytes
function parseSize(sizeStr) {
  if (!sizeStr) return undefined;
  const m = String(sizeStr).match(/([\d.]+)\s*(GB|MB)/i);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  return m[2].toUpperCase() === 'GB' ? val * 1024 * 1024 * 1024 : val * 1024 * 1024;
}

// Parse quality ("2160", "1080", "720", "480") to height
function parseHeight(quality) {
  if (!quality) return undefined;
  const q = String(quality);
  if (q.includes('2160') || q.toLowerCase().includes('4k')) return 2160;
  if (q.includes('1080')) return 1080;
  if (q.includes('720')) return 720;
  if (q.includes('480')) return 480;
  if (q.includes('360')) return 360;
  const m = q.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

// Infer audio languages from source/server name
function inferCountryCodes(name) {
  const n = (name || '').toLowerCase();
  const codes = new Set();
  if (n.includes('hindi') || n.includes('bolly')) { codes.add('hi'); codes.add('en'); }
  if (n.includes('english')) codes.add('en');
  if (n.includes('dual')) { codes.add('hi'); codes.add('en'); }
  if (n.includes('japanese') || n.includes('anime')) codes.add('ja');
  if (n.includes('korean')) codes.add('ko');
  if (n.includes('tamil')) codes.add('ta');
  if (n.includes('telugu')) codes.add('te');
  if (codes.size === 0) codes.add('multi');
  return [...codes];
}

// Resolve fastdlserver URL to direct playable URL using system curl.
// Task 147 (2026-09-30, measured): the OLD chain is dead — fastdlserver now
// redirects to new4/new5.gdflix.io (the hardcoded new3 breaks the /cflare/
// hop) AND the /cflare/ "Generate Cloud Link" path now requires a Cloudflare
// TURNSTILE token (POST action=cloud&key=...&action_token=<cf_token>) which
// curl cannot solve. The WORKING path: the gdflix FILE page itself embeds the
// FULL instant.busycdn.xyz direct URL (the "Login To DL [10GBPS]" href) —
// that URL 302s to fastdl-one.pages.dev/?url=<REAL_DIRECT_URL>, and the url=
// param is the real video-downloads.googleusercontent.com link (measured:
// 200 video/mkv, matroska magic, Range-supported). New chain:
//   fastdlserver -> curl -L -> gdflix file page
//     -> extract FULL instant.busycdn.xyz href
//     -> curl (no -L) -> Location header -> parse url= param -> REAL direct
// Legacy /cflare/ + cloud-dl regexes kept as fallbacks for hosts that still
// serve them (host now derived from the landing page — new3/new4/new5 rotate).
function resolveFastDlServer(url) {
  try {
    // Task 252 security-audit (CONFIRMED CRITICAL): shell-string execSync with
    // upstream-derived URLs → /bin/sh command substitution ($( ) runs INSIDE
    // double quotes). execFileSync array form = no shell, URL is one argv.
    // run-7 audit fix (confirmed-medium scraper-curl-no-proto-pin-Pantyflix-fastdlserver):
    // the Task-265 doctrine (--proto/--proto-redir pins; cf-fetch.cjs:59 records
    // curl 8.14.1 fetching file:// by DEFAULT) now pins every argv — an upstream
    // downloads[].url can no longer select file://, gopher://, sftp://, etc.
    const html = execFileSync('curl',
      ['-sS', '-L', '--max-time', '7', '--proto', '=http,https', '--proto-redir', '=http,https', '-A', UA, '-H', `Referer: ${BASE}/`, '--', url], // Task 253 run-2: end-of-flags
      { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024, timeout: 9000 }
    );

    // NEW (Task 147): full instant.busycdn.xyz URL on the file page itself —
    // the href is ~335 chars; a truncated capture answers 500. [^"'\s<>]
    // runs to the closing quote.
    const busyDirect = html.match(/https:\/\/instant\.busycdn\.xyz\/[^"'\s<>]+/i);
    if (busyDirect) {
      try {
        // No -L: the 302 Location header CARRIES the real URL as ?url=...
        const out = execFileSync('curl',
          ['-sS', '-o', '/dev/null', '-w', '%{redirect_url}', '--max-time', '7', '--proto', '=http,https', '--proto-redir', '=http,https', '-A', UA, '--', busyDirect[0]],
          { encoding: 'utf-8', timeout: 9000 }
        ).trim();
        if (/^https:\/\//i.test(out)) {
          try { return decodeURIComponent(new URL(out).searchParams.get('url') || out); }
          catch { return out; }
        }
      } catch { /* fall through to legacy chain */ }
      // 302 resolution failed — ship the busycdn URL itself; the magic-byte
      // filter downstream decides playability honestly.
      return busyDirect[0];
    }

    // Extract /cflare/ link (legacy path — gdflix host rotates: derive from
    // the landing page instead of hardcoding new3)
    const cflareMatch = html.match(/href="(\/cflare\/[^"]+)"/);
    if (cflareMatch) {
      const hostMatch = html.match(/https:\/\/(new\d+\.gdflix\.io)/);
      const gdflixHost = hostMatch ? hostMatch[1] : 'new3.gdflix.io';

      const cflareUrl = `https://${gdflixHost}${cflareMatch[1]}`;
      const html2 = execFileSync('curl',
        ['-sS', '-L', '--max-time', '7', '--proto', '=http,https', '--proto-redir', '=http,https', '-A', UA, '-H', `Referer: https://${gdflixHost}/`, '--', cflareUrl],
        { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024, timeout: 9000 }
      );

      const cloudDlMatch = html2.match(/https:\/\/cloud-dl[^"'\s<>]+/i);
      if (cloudDlMatch) return cloudDlMatch[0];

      const busyCdnMatch = html2.match(/https:\/\/instant\.busycdn\.xyz[^"'\s<>]+/i);
      if (busyCdnMatch) return busyCdnMatch[0];
    }

    // Direct cloud-dl URL on the first page
    const directMatch = html.match(/https:\/\/cloud-dl[^"'\s<>]+/i);
    if (directMatch) return directMatch[0];

    console.log('[pantyflix] fastdlserver chain unresolved (no busycdn/cflare exit)');
    return null;
  } catch (e) {
    console.log(`[pantyflix] fastdlserver curl failed: ${String(e?.message || e).slice(0, 80)}`);
    return null;
  }
}

export class Pantyflix extends Source {
  constructor(fetcher) {
    super();
    this.id = 'pantyflix';
    this.label = 'Pantyflix';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const titleBase = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    // Task 151: deadline anchor at HANDLE START (Animo-class overrun fix).
    // Previously t0 started after the streamrip API call, so worst-case
    // 15s API + 24s resolve budget stacked to ~41s — past the resolver's
    // 35s race (measured: /debug/source/pantyflix TIMEOUT at 35.07s with
    // the UHDMovies lookup still running). Anchoring t0 at handle start
    // makes the resolve loop stop STARTING new work once 24s of TOTAL
    // handle time is gone; in-flight resolutions still finish and ship.
    const t0 = Date.now();

    // Step 1: Call /api/streamrip/download
    const apiUrl = new URL(`${BASE}/api/streamrip/download`);
    apiUrl.searchParams.set('type', mediaType);
    apiUrl.searchParams.set('id', String(tmdbId.id));
    if (mediaType === 'tv') {
      apiUrl.searchParams.set('season', String(tmdbId.season || 1));
      apiUrl.searchParams.set('episode', String(tmdbId.episode || 1));
    }

    // Task 51: the API GET now rides the addon Fetcher (https.request, h1,
    // family:4 — the Task 49-proven transport). The previous in-process
    // got-scraping h2 call failed INSTANTLY on Render (0 cards @342ms,
    // production /debug/source evidence) — the h2-session/GOAWAY class.
    let data;
    try {
      const text = await this.fetcher.text(ctx, apiUrl, { timeout: 15000, headers: { Accept: 'application/json', Referer: `${BASE}/` } });
      data = JSON.parse(text);
    } catch (e) { console.log(`[pantyflix] streamrip API failed: ${String(e?.message || e).slice(0, 80)}`); return []; }
    if (!data || !data.ok || !Array.isArray(data.downloads)) { console.log(`[pantyflix] API ok:false or no downloads array (type=${mediaType} id=${tmdbId.id})`); return []; }

    // Step 2: Resolve all download URLs in parallel (bounded concurrency)
    const results = [];
    const seenUrls = new Set();

    // Task 147: overall resolve budget — anchored at handle start (Task 151).
    // Each fastdlserver download can cost
    // up to ~16s of curl (page + 302 hop) + an 8s magic-byte probe — the
    // unbounded loop blew the resolver's 35s cutoff (measured TIMEOUT at
    // 35.1s). Past the budget, stop STARTING new resolutions; in-flight ones
    // finish and whatever validated ships (honest partial).
    const RESOLVE_BUDGET_MS = 24000;
    const resolveOne = async (d) => {
      if (!d.url) return null;
      if (Date.now() - t0 > RESOLVE_BUDGET_MS) return null;
      let directUrl = d.url;

      // If it's a fastdlserver URL, resolve via curl.
      // If resolution fails, skip this stream — fastdlserver URLs don't play
      // directly in Stremio (they need the curl redirect chain).
      if (d.url.includes('fastdlserver')) {
        const resolved = resolveFastDlServer(d.url);
        if (!resolved) return null; // Skip unresolved fastdlserver URLs
        directUrl = resolved;
      }

      // febbox.com/share/... links from the API are WATCH PAGE URLs (HTML),
      // not media — shipping them verbatim produces "unrecognized file
      // format" poison cards. The same content is resolved properly by the
      // Peckle source, so drop the page URL here.
      if (/febbox\.com\/share\//i.test(directUrl)) return null;

      // ZIP/RAR archive filter — pack uploads are downloads, not streams.
      if (!(await isPlayableMedia(directUrl))) return null;

      // Dedup by URL
      if (seenUrls.has(directUrl)) return null;
      seenUrls.add(directUrl);

      let parsed;
      try { parsed = new URL(directUrl); } catch { return null; }

      // Use source name (e.g., "Bollyflix") — NOT server name which includes
      // audio info like "Bollyflix [Hindi-English]" in the source name.
      // The [Hindi-English] is multi-audio info, not part of the source name.
      const sourceName = d.source || d.server || 'Unknown';
      const height = parseHeight(d.quality);
      const bytes = parseSize(d.size);
      const countryCodes = inferCountryCodes(sourceName);

      return {
        url: parsed,
        format: Format.mp4,
        meta: {
          countryCodes,
          title: `${titleBase} (${sourceName} ${d.quality ? `${d.quality}p` : 'HD'})`,
          sourceId: this.id,
          sourceLabel: this.label,
          ...(height && { height }),
          ...(bytes && { bytes }),
        },
      };
    };

    // Resolve with bounded concurrency (3 at a time to avoid overwhelming curl)
    const bounded = async (items, limit, fn) => {
      const out = [];
      let idx = 0;
      const workers = new Array(Math.min(limit, items.length)).fill(null).map(async () => {
        while (idx < items.length) {
          const cur = idx++;
          try { out[cur] = await fn(items[cur]); }
          catch { out[cur] = null; }
        }
      });
      await Promise.all(workers);
      return out;
    };

    const resolved = await bounded(data.downloads, 3, resolveOne);
    for (const r of resolved) {
      if (r) results.push(r);
    }

    return results;
  }
}
