// src/source/DeVideoSRC.js
// Task 127 — DeVideoSRC (meinecloud.click) reverse-engineered fresh source.
//
// DeVideoSRC is the product that replaced the old MeineCloud scraping flow
// (Task 126c deleted MeineCloud after the domain pivot). The same domain now
// runs a DOCUMENTED IMDb-integrated embed API (devideosrc.co): a German
// catalog (~34k movies / ~700 series / ~22k episodes indexed) that aggregates
// hoster embeds behind one player domain. Full protocol, mapped live:
//
//   1. Player page (signed token bootstrap — tokens are HMAC'd server-side
//      with a TTL of ~13min, so the page fetch is MANDATORY, no forging):
//        GET /custom/movie/<imdbId>                       → movies
//        GET /custom/serial/<imdbId>/<season>/<episode>   → series (404s for
//          movie ids — the path validates the catalog type)
//      The page carries <main data-resolve-endpoint="/api/resolve"
//      data-resolve-token="base64(type|id|s|e|expiry).64hexsig">.
//      (The STANDARD player at /movie/<id> + /api/embed-links works too, but
//      the custom player targets episodes directly and returns title/backdrop
//      metadata, so it is the one used here.)
//
//   2. Resolve:
//        POST /api/resolve {"type":"movie"|"tv","id":"tt…","season":"1",
//                           "episode":"1","mode":"custom","token":<token>}
//      → {ok:true, imdb_id, title (German), backdrop, captions[],
//         sources:[{id,name,url,embed:true,kind:'embed'|'mp4'|'hls',rank}]}
//      Titles outside the catalog respond ok:null + sources:[] (honest zero).
//
//   3. Source roster (live-probed): doodstream.com, dropload.io (served from
//      dr0pstream.com), supervideo.cc, mixdrop.ag (served from mxdrop.to),
//      voe.sx (served from rotating adjective-animal mirror domains like
//      goofy-banana.com — not claimable, skipped). All kind:'embed' iframe
//      URLs resolved by the EXISTING extractor chain:
//      DoodStream / Dropload / SuperVideo / MixDrop (+ EmbedResolver fallback
//      for dr0pstream). mxdrop.to added to MixDrop.supports (same MDCore
//      player family — page 302s to mxdrop.top, ships MDCore.* vars).
//
//   Sandbox (datacenter IP) note: dood/dropload/supervideo 429/tarpit DC
//   ranges on the EMBED step — the old MeineCloud/hoster-extractor families
//   pass from Render's egress (Task 86 MeineCloud tarpit fix, Dropload
//   delivery history). The source-level page+resolve calls answer 200 in
//   0.3-0.8s from anywhere.

import { CountryCode } from '../types.js';
import { getImdbId } from '../utils/index.js';
import { Source } from './Source.js';

const PAGE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export class DeVideoSRC extends Source {
  constructor(fetcher) {
    super();
    this.id = 'devideosrc';
    this.label = 'DeVideoSRC';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.de];
    // 2026-10-12 Task 254: meinecloud.click 301s → devideosrc.co (same
    // product, verified: root 200 "DEVIDEOSRC — Video Embed API")
    this.baseUrl = 'https://devideosrc.co';
    this.tags = ['HLS', '1080p', 'Multi-Server', 'Regional'];
    this.domainKey = 'devideosrc';
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, type, id) {
    const imdbId = await getImdbId(this.fetcher, ctx, id);
    if (!imdbId || !imdbId.id || !/^tt\d+/.test(imdbId.id)) return [];

    const isSeries = type === 'series';
    const season = Math.max(1, Number(id.season) || 1);
    const episode = Math.max(1, Number(id.episode) || 1);
    // custom/serial 404s for movie ids and vice versa — always pick by type.
    const pagePath = isSeries
      ? `/custom/serial/${imdbId.id}/${season}/${episode}`
      : `/custom/movie/${imdbId.id}`;
    const pageUrl = new URL(pagePath, this.baseUrl);

    let pageHtml;
    try {
      pageHtml = await this.fetcher.text(ctx, pageUrl, {
        headers: {
          'User-Agent': PAGE_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
          'Referer': `${this.baseUrl}/`,
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'iframe',
          'Upgrade-Insecure-Requests': '1',
        },
        timeout: 20000,
      });
    } catch (error) {
      // 404 = title not in the DeVideoSRC catalog (custom/serial validates
      // the type) — an honest zero, not an error.
      console.error(`[DeVideoSRC] page fetch ${pageUrl.href}: ${error.message || error}`);
      return [];
    }

    // data-resolve-token = base64("movie|tt…|s|e|<expiry>") + "." + 64-hex
    // HMAC (server-secret — verified NOT a plain sha256 of the payload).
    // TTL ~13min; every page render mints a fresh one.
    const token = pageHtml.match(/data-resolve-token="([^"]+)"/)?.[1];
    if (!token) {
      console.error(`[DeVideoSRC] no resolve token on ${pageUrl.href} (catalog miss or player change)`);
      return [];
    }

    const payload = {
      type: isSeries ? 'tv' : 'movie',
      id: imdbId.id,
      season: isSeries ? String(season) : '1',
      episode: isSeries ? String(episode) : '1',
      mode: 'custom',
      token,
    };

    let data;
    try {
      const raw = await this.fetcher.textPost(ctx, new URL('/api/resolve', this.baseUrl), JSON.stringify(payload), {
        headers: {
          'User-Agent': PAGE_UA,
          'Content-Type': 'application/json',
          'Accept': '*/*',
          'Origin': this.baseUrl,
          'Referer': pageUrl.href,
        },
        timeout: 15000,
      });
      data = JSON.parse(raw);
    } catch (error) {
      console.error(`[DeVideoSRC] resolve ${imdbId.id}: ${error.message || error}`);
      return [];
    }

    // Titles outside the catalog: ok:null + sources:[] (never throws).
    if (!data || data.ok !== true || !Array.isArray(data.sources) || data.sources.length === 0) {
      return [];
    }

    const results = [];
    for (const src of data.sources) {
      if (!src || typeof src.url !== 'string' || !src.url.trim()) continue;
      let url;
      try {
        url = new URL(src.url.trim());
      } catch {
        continue;
      }
      // Internal player links are the player's own business, not stream hosts.
      if (url.host.includes('meinecloud') || url.host.includes('devideosrc')) continue;

      results.push({
        url,
        meta: {
          countryCodes: [CountryCode.de],
          referer: `${this.baseUrl}/`,
          // Per-host site rank (dropload = their premium account gets the
          // star + early rank) rides along for debugging — the final card
          // order is decided by the resolver's quality/height sort.
          ...(Number.isFinite(src.rank) && { devideosrcRank: src.rank }),
        },
      });
    }

    // captions[] was empty on every probed title (docs hint subtitle support
    // for HTML5-file sources). Defensive: if entries ever carry {file,url}
    // + {label,name}, attach them as VTT files on every candidate so the
    // extractor meta-spread delivers them per card.
    const subtitles = (Array.isArray(data.captions) ? data.captions : [])
      .map((c) => ({
        url: c && (c.file || c.url || c.href),
        label: c && (c.label || c.name || c.lang) || 'Subtitle',
      }))
      .filter((c) => c.url && /^https?:\/\//.test(c.url));
    if (subtitles.length) {
      for (const r of results) r.meta.subtitles = subtitles;
    }

    return results;
  }
}
