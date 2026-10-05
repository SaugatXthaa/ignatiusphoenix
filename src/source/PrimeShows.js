// src/source/PrimeShows.js
// primeshows.gd — TMDB-based streaming site with multiple embed servers
//
// Task 160 — "QUICK CHECK" CHALLENGE SOLVER (second production zero-streams fix):
//   The watch page gained a new 18KB JS gate (title "Quick check") in front of
//   the real page. It is a plain-HTTP-replicable proof-of-work flow, fully
//   reverse-engineered and verified from the sandbox (scripts/task160_primeshows_re.mjs):
//     1. GET {path}?__hvtok=1&s=1&r=0&z=<rand>  → JSON {seed, bits, c}
//     2. PoW: smallest n with first-32-bits-BE of SHA-256("seed:n") < 2^(32-bits)
//        (measured bits=16 → ~65K hashes ≈ 170ms in node)
//     3. GET {path}?__hvtok=1&seed=<seed>&n=<n>&r=0&z=<rand> → 32-hex token;
//        the same value arrives as a Set-Cookie (observed name hv3, may rotate)
//     4. GET {path} with hv=1; hv2=1; <token-cookie> → real page (SRV_MAP)
//   The solved cookie set is cached module-level (server max-age 86400) and
//   re-solved single-flight whenever the gate reappears. A submit 403 retries
//   once with a fresh seed (mirrors the page's own retry branch).
//
// Task 56 — SITE MIGRATION REVERSAL (production zero-streams fix):
//   The watch page moved from per-server URLs (`?server=key` → one playerFrame
//   iframe per fetch) to a JS-cookie-gated SPA-style page:
//     1. Any watch-page GET without cookies returns a 676-byte interstitial
//        that runs `document.cookie = "hv=1; ..."` and location.replace()s
//        itself. Scrapers without the cookie see NO iframe → 0 streams
//        (verified: production /debug/source 0 cards; plain curl 676b).
//     2. With `Cookie: hv=1` the real page loads (62KB) and carries a
//        client-side SRV_MAP JS object with ALL server embed URLs
//        (vidsrc.mov, vidsrc.fyi, vidrock, vidnest, vidking, vidlink,
//        vidfast, vidup, videasy, 111movies, 2embed, multiembed, superflix,
//        peachify) — one fetch now covers every server the site offers.
//   TV SRV_MAP paths use the site's own flattened season convention
//   (`/tv/{id}/0/{ep}` — season 0 is what the site itself embeds and links
//   from its episode buttons; kept verbatim).
//
// Extractor routing for the emitted embeds:
//   vidsrc.mov / vidsrc.fyi → VidSrc extractor (host regex /vidsrc|vsrc/)
//   vidnest.fun / player.videasy.net → NuvioExtractor EMBED_PAGE_HOST_PATTERN
//   vidking.net → VidKing extractor
//   2embed.cc / multiembed.mov → EmbedResolver fallback
//   remaining hosts (vidrock/vidlink/vidfast/vidup/111movies/superflix/
//   peachify) have no dedicated extractor: for MOVIES meta.vidking routes
//   them through the VidKing speedracelight API (TMDB-based — needs no JS);
//   for SERIES the registry returns [] for them (no card, no dead HTML).

import crypto from 'node:crypto';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';

// ---- Quick-check solver state (module-level: shared across probes) ----
// Freshness is challenge-detection-driven: cached cookies are always tried
// first (they last 24h server-side); if the gate reappears we re-solve once,
// single-flight, and re-cache.
const HV_JAR = { cookies: 'hv=1; hv2=1', solvedAt: 0 };
let hvSolveInFlight = null;

const isQuickCheck = (html) =>
  typeof html === 'string' && /Quick check/.test(html) && /__hvtok/.test(html);

async function solveQuickCheck(fetcher, ctx, url, browserHeaders, timeout) {
  if (hvSolveInFlight) return hvSolveInFlight;
  hvSolveInFlight = (async () => {
    const path = url.pathname + url.search;
    const base = `${url.protocol}//${url.host}`;
    const sep = path.includes('?') ? '&' : '?';
    const jar = { hv: '1', hv2: '1' };
    const cookieStr = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

    const get = async (u) => {
      const res = await fetcher.fetch(ctx, new URL(u), {
        headers: { ...browserHeaders, Cookie: cookieStr() },
        timeout,
      });
      const sc = res.headers && res.headers['set-cookie'];
      const list = Array.isArray(sc) ? sc : (sc ? [sc] : []);
      for (const c of list) {
        const pair = String(c).split(';')[0];
        const i = pair.indexOf('=');
        if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
      }
      return res;
    };

    const attempt = async () => {
      // 1. seed JSON
      const seedRes = await get(`${base}${path}${sep}__hvtok=1&s=1&r=0&z=${Math.random().toString(36).slice(2)}`);
      let seed = '', bits = 0;
      try {
        const j = JSON.parse(String(seedRes.data || ''));
        seed = String(j.seed || '');
        bits = +j.bits || 0;
      } catch {}

      // 2. proof-of-work (SHA-256 first-32-bits < 2^(32-bits)); bail after ~4s
      let n = 0;
      if (seed && bits > 0 && bits <= 24) {
        const target = Math.pow(2, 32 - bits);
        const prefix = Buffer.from(`${seed}:`, 'utf8');
        const deadline = Date.now() + 4000;
        for (let i = 1; i <= 6_000_000; i++) {
          if (crypto.createHash('sha256').update(prefix).update(String(i)).digest().readUInt32BE(0) < target) { n = i; break; }
          if ((i & 0xfffff) === 0 && Date.now() > deadline) break;
        }
      }
      console.log(`[PrimeShows] quick-check: seed=${seed ? seed.slice(0, 8) + '…' : 'none'} bits=${bits} pow=${n || 'none'}`);

      // 3. submit → token (body == cookie value; name may rotate across hvs)
      const q = n ? `seed=${encodeURIComponent(seed)}&n=${n}` : 'nc=1';
      const subRes = await get(`${base}${path}${sep}__hvtok=1&${q}&r=0&z=${Math.random().toString(36).slice(2)}`);
      const token = String(subRes.data || '').trim();
      if (/^[0-9a-f]{32}/.test(token) && !Object.keys(jar).some((k) => k !== 'hv' && k !== 'hv2')) {
        jar.hv3 = token.slice(0, 32); // observed cookie name; fallback if Set-Cookie was missed
      }

      // 4. real page
      const real = await get(`${base}${path}`);
      const html = String(real.data || '');
      if (isQuickCheck(html)) throw new Error('challenge page returned after submit');
      return html;
    };

    const t0 = Date.now();
    let html;
    try {
      html = await attempt();
    } catch (e) {
      // one fresh-seed retry on a rejected submit (403 class), like the page itself
      console.log(`[PrimeShows] quick-check attempt-1 failed (${String(e?.message || e).slice(0, 60)}) — retrying once`);
      html = await attempt();
    }
    HV_JAR.cookies = cookieStr();
    HV_JAR.solvedAt = Date.now();
    console.log(`[PrimeShows] quick-check SOLVED in ${Date.now() - t0}ms, cookies cached 6h`);
    return html;
  })().finally(() => { hvSolveInFlight = null; });
  return hvSolveInFlight;
}

// Server-key → card label (covers every key observed in the live SRV_MAP).
const SERVER_LABELS = {
  vidsrcto: 'VidSrc',
  vidsrcfyi: 'VidSrc.fyi',
  vidrock: 'VidRock',
  vidnest: 'Vidnest',
  vidking: 'VidKing',
  vidlink: 'VidLink',
  vidfast: 'VidFast',
  vidup: 'VidUp',
  videasy: 'VidEasy',
  '111movies': '111Movies',
  '2embed': '2Embed',
  multiembed: 'MultiEmbed',
  superflix: 'SuperFlix',
  peachify: 'Peachify',
};

// Fallback server keys (old `?server=` scheme) used only when the page
// carries no SRV_MAP — keeps the pre-migration behavior as a safety net.
const LEGACY_SERVERS = ['vidsrcto', 'vidsrcfyi', 'vidnest', 'vidlink', 'vidfast', '2embed'];

const BROWSER_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

// The interstitial's fingerprint (tiny body, no iframe, sets the cookie).
const isInterstitial = (html) =>
  typeof html === 'string' &&
  html.length < 4000 &&
  /document\.cookie\s*=/.test(html) &&
  !/playerFrame/.test(html);

// Parse `document.cookie = "NAME=VAL; ..."` out of the interstitial so a
// future cookie-name rotation self-heals instead of zeroing the source.
const interstitialCookie = (html) => {
  const m = html.match(/document\.cookie\s*=\s*"([A-Za-z0-9_]+)=([^";]+)/);
  return m ? `${m[1]}=${m[2]}` : 'hv=1';
};

export class PrimeShows extends Source {
  constructor(fetcher) {
    super();
    this.id = 'primeshows';
    this.label = 'PrimeShows';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://primeshows.gd';
    this.fetcher = fetcher;
  }

  async fetchWatchPage(ctx, watchUrl) {
    const url = new URL(watchUrl, this.baseUrl);
    let html = await this.fetcher.text(ctx, url, {
      headers: { ...BROWSER_HEADERS, Cookie: HV_JAR.cookies },
      timeout: 8000,
    });
    if (isInterstitial(html)) {
      // Cookie gate rotated or pre-set cookie rejected — parse what the page
      // wants and retry once.
      html = await this.fetcher.text(ctx, url, {
        headers: { ...BROWSER_HEADERS, Cookie: interstitialCookie(html) },
        timeout: 8000,
      });
    }
    if (isQuickCheck(html)) {
      // Task 160: cached solver cookies expired/rotated — run the PoW flow.
      try {
        html = await solveQuickCheck(this.fetcher, ctx, url, BROWSER_HEADERS, 8000);
      } catch (e) {
        console.log(`[PrimeShows] quick-check UNSOLVED: ${String(e?.message || e).slice(0, 80)} — honest zero this round`);
      }
    }
    return html;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // The site's own watch path (TV flattened-season form is generated by the
    // site itself; it rewrites /season/S/episode/E pages to /tv/{id}/0/{ep}).
    const watchPath = mediaType === 'tv'
      ? `/watch/tv/${tmdbId.id}/season/${tmdbId.season || 1}/episode/${tmdbId.episode || 1}`
      : `/watch/movie/${tmdbId.id}`;

    const results = [];
    const vidkingMeta = tmdbId.season ? null : { name, year, tmdbId: tmdbId.id };

    const html = await this.fetchWatchPage(ctx, watchPath);

    // Collect {key, url} pairs — SRV_MAP first (single fetch, all servers).
    const servers = [];
    const mapMatch = html.match(/SRV_MAP\s*=\s*(\{[^}]+\})/);
    if (mapMatch) {
      try {
        const map = JSON.parse(mapMatch[1].replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
        for (const [key, href] of Object.entries(map)) {
          if (typeof href === 'string' && /^https?:\/\//.test(href)) {
            servers.push({ key, label: SERVER_LABELS[key] || key, url: new URL(href) });
          }
        }
      } catch {}
    }

    // Legacy fallback: per-server playerFrame scrape (pre-migration scheme).
    if (!servers.length) {
      const legacyResults = await Promise.allSettled(
        LEGACY_SERVERS.map(async (key) => {
          const html2 = await this.fetchWatchPage(ctx, `${watchPath}?server=${key}`);
          const m = html2.match(/<iframe[^>]*id="playerFrame"[^>]*src="([^"]+)"/i);
          return m?.[1]
            ? { key, label: SERVER_LABELS[key] || key, url: new URL(m[1].replace(/&amp;/g, '&')) }
            : null;
        })
      );
      for (const r of legacyResults) {
        if (r.status === 'fulfilled' && r.value) servers.push(r.value);
      }
    }

    // Default-server fallback: real page loaded but no map and no per-server
    // iframes matched — still ship the page's own playerFrame if present.
    if (!servers.length) {
      const m = html.match(/<iframe[^>]*id="playerFrame"[^>]*src="([^"]+)"/i);
      if (m?.[1]) {
        // task180: malformed iframe src degrades honestly instead of failing
        // the whole source resolve.
        try {
          servers.push({ key: 'vidsrcto', label: SERVER_LABELS.vidsrcto, url: new URL(m[1].replace(/&amp;/g, '&')) });
        } catch { /* skip malformed src */ }
      }
    }

    for (const server of servers) {
      results.push({
        url: server.url,
        meta: {
          countryCodes: [CountryCode.multi],
          title: `${title} (${server.label})`,
          sourceId: this.id,
          sourceLabel: this.label,
          ...(vidkingMeta && { vidking: vidkingMeta }),
        },
      });
    }

    return results;
  }
}
