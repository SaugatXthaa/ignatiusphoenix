// src/source/VerHdLink.js
// Ported from research/webstreamr-mbg/src/source/VerHdLink.ts
//
// Task 161 (2026-10-02) RE — the site moved to a click-to-play SPA: the server
// HTML now carries an EMPTY `._player-mirrors` shell (zero `data-link` attrs)
// and mirrors load client-side via a signed-token API:
//   page:  GET /movie/<imdbId> → inline player script embeds
//          token: "base64(type|id|s|e|expiry).64hexsig" (~45min TTL, minted
//          per render — same shape family as DeVideoSRC's data-resolve-token,
//          Task 127; e.g. "movie|tt1375666|0|0|1790980174")
//   api:   POST /api/embed-links {"type":"movie","id":"tt…","token":token}
//          (Content-Type: application/json; measured: cookies NOT required)
//          → {ok:true, sources:[{url:"https://host/e/…", name:"doodstream.com",
//             version:"latino"|"castellano"|"subtitulado"}]}
// Live probe (2026-10-02): Inception 8 sources, Dark Knight 12 — hosts
// dood.to / mxdrop.to / dr0pstream.com / supervideo.cc, ALL already resolved
// by the existing extractor chain (DoodStream/MixDrop/Dropload/SuperVideo —
// same roster as DeVideoSRC, see its header). version→countryCodes:
// latino→[mx], castellano→[es], subtitulado→[es] (es-audience subtitled
// version — the old markup skipped it; the API exposes it explicitly).
// TLS note (measured): plain undici fetch gets a fast CF 403 on the page;
// got-scraping's browser TLS passes (0.6-1.0s). The legacy fetcher stays as
// the second-attempt fallback.

import * as cheerio from 'cheerio';
import { CountryCode } from '../types.js';
import { getImdbId, getTmdbId, getTmdbNameAndYear } from '../utils/index.js';
import { Source } from './Source.js';
import { boundedFetchText } from '../utils/bounded-read.cjs'; // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 390 (audit-cf-run1: got-tier VerHdLink.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, guardedProbeFetch } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const PAGE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export class VerHdLink extends Source {
  constructor(fetcher) {
    super();
    this.id = 'verhdlink';
    this.label = 'VerHdLink';
    this.contentTypes = ['movie'];
    this.countryCodes = [CountryCode.es, CountryCode.mx];
    // 2026-10-12 Task 254: verhdlink.cam 301s → playlatinsrc.co (same
    // product — "PlayLatinSRC — API de streaming en español", verified:
    // root 200 + /serial/{imdb} 200 + API JSON 404s)
    this.baseUrl = 'https://playlatinsrc.co';
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, _type, id) {
    const imdbId = await getImdbId(this.fetcher, ctx, id);
    if (!imdbId || !imdbId.id || !/^tt\d+/.test(imdbId.id)) return [];

    // Also resolve TMDB info for the VidKing fallback
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    let name, year;
    try {
      [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    } catch { /* best-effort */ }

    const vidkingMeta = {
      ...(name && { name }),
      ...(year && { year }),
      tmdbId: tmdbId.id,
      imdbId: imdbId.id,
    };

    const pageUrl = new URL(`/movie/${imdbId.id}`, this.baseUrl);

    // Down-cache (Task 147 hang class, kept): once the PAGE fetch hangs/fails,
    // short-circuit 10min; any successful fetch clears it instantly.
    if (VerHdLink._downUntil && Date.now() < VerHdLink._downUntil) {
      console.log('[verhdlink] down-cache active — skipping (self-heals on success)');
      return [];
    }
    let html = '';
    // Transport ladder: got-scraping first (browser TLS — measured to pass the
    // site's new CF config from a datacenter egress where plain fetch 403s),
    // then the legacy addon fetcher.
    let gs = null;
    try { gs = (await import('got-scraping')).gotScraping; } catch { gs = null; }
    for (let attempt = 0; attempt < 2 && !html; attempt++) {
      try {
        if (attempt === 0 && gs) {
          assertPublicProbeEntry(pageUrl); // refusal must not leak into the fetcher re-dial below
          const res = await gs.get(pageUrl.href, {
            headers: {
              'User-Agent': PAGE_UA,
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Referer': `${this.baseUrl}/`,
            },
            timeout: { request: 18000 },
            throwHttpErrors: false,
            http2: false,
          });
          assertPublicFinalHopUrl(res && res.url);
          if (res.statusCode === 200 && res.body) html = String(res.body);
          else console.log(`[verhdlink] got-scraping page HTTP ${res.statusCode}`);
        } else {
          html = await this.fetcher.text(ctx, pageUrl, { headers: { 'User-Agent': PAGE_UA, Referer: `${this.baseUrl}/` }, timeout: 20000 });
        }
      } catch (e) {
        console.log(`[verhdlink] page fetch ${attempt + 1}/2 failed: ${String(e?.message || e).slice(0, 80)}`);
        if (e?.code === 'EGRESS_PRIVATE') break; // refusal is FINAL — down-cache path below, never re-dial
      }
    }
    if (!html) {
      VerHdLink._downUntil = Date.now() + 10 * 60 * 1000;
      console.log('[verhdlink] site unreachable — down-cache 10min (self-heals on success)');
      return [];
    }
    VerHdLink._downUntil = 0;

    // ── PRIMARY (Task 161): signed-token embed-links API ──
    const token = html.match(/token:\s*"([A-Za-z0-9_.-]+)"/)?.[1] || null;
    let candidates = [];
    if (token) {
      try {
        assertPublicProbeEntry(new URL('/api/embed-links', this.baseUrl)); // refusal → API failure → legacy scrape of the already-fetched page
        const raw = await gs.post(new URL('/api/embed-links', this.baseUrl).href, {
          headers: {
            'User-Agent': PAGE_UA,
            'Content-Type': 'application/json',
            'Accept': '*/*',
            'Origin': this.baseUrl,
            'Referer': pageUrl.href,
          },
          body: JSON.stringify({ type: 'movie', id: imdbId.id, token }),
          timeout: { request: 15000 },
          throwHttpErrors: false,
          http2: false,
        });
        assertPublicFinalHopUrl(raw && raw.url);
        const data = JSON.parse(String(raw.body || '{}'));
        if (data && data.ok === true && Array.isArray(data.sources)) {
          for (const src of data.sources) {
            if (!src || typeof src.url !== 'string' || !/^https:\/\//.test(src.url)) continue;
            let url;
            try { url = new URL(src.url.trim()); } catch { continue; }
            if (url.host.match(/verhdlink/)) continue;
            // version → country codes (same semantics as the legacy classes)
            const ver = String(src.version || '').toLowerCase();
            const countryCodes = ver === 'latino' ? [CountryCode.mx]
              : ver === 'castellano' ? [CountryCode.es]
              : ver === 'subtitulado' ? [CountryCode.es]
              : null;
            if (!countryCodes) continue;
            candidates.push({ url, meta: { countryCodes, referer: `${this.baseUrl}/`, ...(vidkingMeta && { vidking: vidkingMeta }) } });
          }
          console.log(`[verhdlink] embed-links API: ${candidates.length} candidate(s) from ${data.sources.length} source(s)`);
        } else {
          console.log(`[verhdlink] embed-links API ok=${data && data.ok} sources=${data && Array.isArray(data.sources) ? data.sources.length : 'n/a'} — falling back to legacy scrape`);
        }
      } catch (e) {
        console.log(`[verhdlink] embed-links API failed: ${String(e?.message || e).slice(0, 80)} — falling back to legacy scrape`);
      }
    } else {
      console.log('[verhdlink] no token in page — falling back to legacy scrape');
    }

    // ── LEGACY fallback (pre-SPA markup: `._player-mirrors [data-link]`) ──
    // Kept verbatim so a site REVERT self-heals without a new deploy.
    if (!candidates.length) {
      const $ = cheerio.load(html);
      candidates = $('._player-mirrors')
        .map((_i, el) => {
          let countryCodes;
          if ($(el).hasClass('latino')) {
            countryCodes = [CountryCode.mx];
          } else if ($(el).hasClass('castellano')) {
            countryCodes = [CountryCode.es];
          } else {
            return [];
          }

          return $('[data-link!=""]', el)
            .map((_i, el) => new URL(($(el).attr('data-link')).replace(/^(https:)?\/\//, 'https://')))
            .toArray()
            .filter(url => !url.host.match(/verhdlink/))
            .map(url => ({ url, meta: { countryCodes, referer: this.baseUrl, ...(vidkingMeta && { vidking: vidkingMeta }) } }));
        }).toArray();
      console.log(`[verhdlink] legacy scrape: ${candidates.length} candidate(s)`);
    }

    // Liveness gate: the mirror hosts (hfs*.serversicuro.cc — vidmoly family)
    // serve an HTML interstitial on token'd m3u8 paths when the token is
    // expired or the edge is gated. Validate each m3u8 mirror returns an
    // actual playlist before shipping; non-playlist URLs (embed pages and
    // direct files) pass through untouched.
    const UA = PAGE_UA;
    const validated = await Promise.all(candidates.map(async (r) => {
      if (!/\.m3u8|\/hls\d?\//i.test(r.url.pathname)) return r;
      try {
        // Task 390: full policy per probe (entry+DNS+per-hop connect+final-hop) —
        // r.url is upstream-derived (embed-links sources / data-link attrs);
        // EGRESS_PRIVATE lands in the catch below → mirror skipped.
        const res = await guardedProbeFetch(r.url, {
          headers: { 'User-Agent': UA, Referer: `${this.baseUrl}/` },
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
        const head = (await boundedFetchText(res)).slice(0, 400);
        if (head.includes('#EXTM3U')) return r;
        console.log(`[verhdlink] mirror dropped (HTML gate, ${res.status}): ${r.url.host}${r.url.pathname.slice(0, 40)}`);
        return null;
      } catch (e) {
        console.log(`[verhdlink] mirror dropped (${e.message?.slice(0, 40)}): ${r.url.host}`);
        return null;
      }
    }));

    return validated.filter(Boolean);
  }
}
