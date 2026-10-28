// src/extractor/Wishonly.js
// Task 181 (wave 3): wishonly.site / StreamHG extractor — Movix delivery.
//
// MEASURED (Task 181, live Dark Knight embed 164ahdvjmu5t):
//   - Movix emits https://wishonly.site/d/<id> (download page) AND
//     /e/<id> (embed player) links. Both carry the same file id; the
//     StreamHG skin is /HG1/ + xupload.js (SibSoft family).
//   - REFERER GATE (measured matrix): the /e/ page answers
//     "Video embed restricted for this domain" for movix.cash, same-origin,
//     google.com and NO referer. ONLY `Referer: https://lecteurvideo.com/`
//     (movix's iframe_src origin — the same rule uqload enforces, Task 178)
//     returns the real player page. The /d/ page ignores the gate entirely.
//   - DEAD IDS: /d/<dead> → "No such file=<id>"; /e/<dead> →
//     "File is no longer available as it expired or has been deleted."
//     (Inception id vsg991qckw57 measured dead.)
//   - The player page carries ONE p.a.c.k.e.d script (simple substitution
//     packer — the `unpacker` npm package decodes it directly) whose body is
//     a jwplayer("vplayer").setup({sources:[{file: links.hls4||links.hls3||
//     links.hls2, type:"hls"}]}) with three signed variants:
//       hls2: https://<pod>.premilkyway.com/hls2/…/master.m3u8?t=…&e=129600…
//       hls3: https://<pod>.vendorservices.shop/…/master.txt
//       hls4: /stream/<token>/<ts>/<fileId>/master.m3u8   (SAME-ORIGIN)
//   - PLAYBACK (measured): hls4 is a PER-EXTRACTION token path — answering
//     200 m3u8 from the SAME egress that fetched the embed page (verified
//     twice during RE + local e2e), but 403 nginx when probed from a
//     DIFFERENT IP (Task 181 prod verify: Render-extracted token probed from
//     the sandbox → 403 across header sets). IP-BOUND → the card MUST ride
//     the addon's /proxy (same-egress contract, uqload/veev pattern): the
//     proxy fetches from the SAME egress that extracted, with hls=1 so the
//     whole variant/segment tree authenticates.
//   - hls2/hls3 time out from the sandbox egress (geo-class) — hls4 is the
//     primary and always tried first by the player itself.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
import { unpackEval } from '../utils/embed.js';
// Task 390 (audit-cf-run1: got-bare-fetch Wishonly.js): entry+final-hop egress policy on scraper rungs (final-hop helper from egress-guard.cjs)
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// StreamHG family: wishonly.site is the Movix-facing mirror of streamhg.<tld>
const WISHONLY_HOST_RE = /(^|\.)(wishonly\.site|streamhg\.[a-z]{2,3}(\.[a-z]{2,3})?)$/i;
const PAGE_REFERER = 'https://lecteurvideo.com/';
const PAGE_TTL = 30 * 60 * 1000;

// ---------------------------------------------------------------------------
// Task 186 — SAME-EGRESS TOKEN GATE (auto-dormancy, replaces manual toggling).
//
// History: Task 181 measured the /stream/<token> tier DATACENTER-HOSTILE —
// hls4 answers 200 to the extracting egress, fast-403 cross-IP, and TARPITS
// Render's IP (hang >90s ×4 same-egress via /proxy) → extractor went dormant
// ("cards would hang players"). Task 184 re-registered after the PAGE tier
// (/d/ 580ms, /e/ 249ms from prod) answered fast — but the /stream tier was
// never re-measured. Task 186 re-check (2026-10-06): /stream STILL tarpits
// Render's egress (hang >60s ×3 same-egress via /proxy) while /d/ /e/ stay
// fast and cross-IP stays fast-403. Task 184's revival was premature —
// shipped cards hang players again.
//
// FIX: before shipping ANY card, probe the token from THIS egress (the same
// egress /proxy will use — the extractor and the proxy share the instance).
//   pass (200/206 + playlist/video bytes) → ship the card (contract holds)
//   fail (403/404/HTML) or tarpit (timeout) → NotFoundError → honest zero.
// This is self-maintaining: zero cards while the tarpit persists, automatic
// revival the moment the token tier answers — no manual dormancy toggling.
// Verdict cache keeps repeat extractions free (bounded map, Task 41 hygiene).
// ---------------------------------------------------------------------------
const GATE_TIMEOUT_MS = 6000;      // tarpit detection cap — keeps extraction inside the 35s source budget
const GATE_MAX_PROBES = 2;         // at most 2 candidates per extraction (worst case 12s)
const GATE_NEG_TTL = 10 * 60 * 1000;  // dead/tarpitted token — retry in 10min
const GATE_POS_TTL = 30 * 60 * 1000;  // verified-playable token — trust 30min
const GATE_MAX_MAP = 200;
const tokenGateCache = new Map(); // finalUrl.href → { ok, ts }

function gateVerdictCached(href) {
  const v = tokenGateCache.get(href);
  if (!v) return undefined;
  const ttl = v.ok ? GATE_POS_TTL : GATE_NEG_TTL;
  if (Date.now() - v.ts > ttl) {
    tokenGateCache.delete(href);
    return undefined;
  }
  return v.ok;
}

async function probeTokenSameEgress(finalUrl) {
  const cached = gateVerdictCached(finalUrl.href);
  if (cached !== undefined) return cached;
  const t0 = Date.now();
  let ok = false;
  try {
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry(finalUrl.href);
    const res = await gotScraping.get(finalUrl.href, {
      headers: { 'User-Agent': BROWSER_UA, Referer: PAGE_REFERER, Accept: '*/*', Range: 'bytes=0-1023' },
      timeout: { request: GATE_TIMEOUT_MS },
      throwHttpErrors: false,
      http2: false,
      followRedirect: false,
    });
    assertPublicFinalHopUrl(res && res.url);
    const ct = String(res.headers['content-type'] || '').toLowerCase();
    const body = typeof res.body === 'string' ? res.body : '';
    const isPlaylist = /#EXTM3U/.test(body);
    // 200/206 with a real m3u8 body, or any non-HTML video content-type
    ok = [200, 206].includes(res.statusCode) && (isPlaylist || (!/text\/html/.test(ct) && !!ct));
  } catch (e) {
    ok = false; // timeout (tarpit) or connect failure → dead for this egress
    console.log(`[wishonly] token gate error: ${String(e?.message || e).slice(0, 120)}`);
  }
  if (tokenGateCache.size >= GATE_MAX_MAP) tokenGateCache.delete(tokenGateCache.keys().next().value);
  tokenGateCache.set(finalUrl.href, { ok, ts: Date.now() });
  console.log(`[wishonly] token gate ${ok ? 'PASS' : 'FAIL'} ${finalUrl.pathname.slice(0, 48)} ${Date.now() - t0}ms`);
  return ok;
}

export class Wishonly extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'wishonly';
    this.label = 'StreamHG';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    return WISHONLY_HOST_RE.test(url.hostname) && /^\/(e|d|f)\//i.test(url.pathname);
  }

  async extractInternal(ctx, url, meta) {
    const { gotScraping } = await import('got-scraping');
    let res;
    try {
      assertPublicProbeEntry(url.href);
      res = await gotScraping.get(url.href, {
        headers: {
          'User-Agent': BROWSER_UA,
          // CRITICAL (measured): lecteurvideo.com is the ONLY accepted
          // referer — every other referer (incl. none) hits the
          // "Video embed restricted for this domain" shell.
          Referer: PAGE_REFERER,
          Accept: 'text/html,*/*',
        },
        timeout: { request: 15000 },
        throwHttpErrors: false,
        http2: false,
      });
      assertPublicFinalHopUrl(res && res.url);
    } catch {
      throw new NotFoundError('wishonly: embed unreachable');
    }
    const body = res.body || '';
    if (res.statusCode >= 400 || !body) throw new NotFoundError(`wishonly: page ${res.statusCode}`);
    if (/No such file/i.test(body) || /no longer available/i.test(body)) {
      throw new NotFoundError('wishonly: file dead (upstream-dead id)');
    }
    if (/restricted for this domain/i.test(body)) {
      throw new NotFoundError('wishonly: embed restricted (referer gate)');
    }

    let links = {};
    if (/eval\(function\(p,a,c,k,e/.test(body)) {
      try {
        const unpacked = unpackEval(body);
        const m = unpacked.match(/var\s+links\s*=\s*(\{[^}]+\})/);
        if (m?.[1]) {
          // The links object is plain JSON-ish JS: "hls2":"…","hls3":"…","hls4":"…"
          const re = /"(hls[234])"\s*:\s*"([^"]+)"/g;
          let pair;
          while ((pair = re.exec(m[1]))) links[pair[1]] = pair[2];
        }
        if (!Object.keys(links).length) {
          // fall back to any file: literal in the unpacked body
          const fm = unpacked.match(/file:\s*"([^"]+)"/);
          if (fm?.[1]) links.hls4 = fm[1];
        }
      } catch { /* honest degrade below */ }
    }
    if (!links.hls4 && !links.hls3 && !links.hls2) {
      throw new NotFoundError('wishonly: no hls links in player');
    }

    // Priority hls4||hls3||hls2 (the player's own order). hls4 is same-origin
    // relative — resolve against the page origin. Ship through /proxy: the
    // token path is IP-bound to the extracting egress (measured — see file
    // header), and hls=1 keeps the whole playlist tree authenticating there.
    // Task 186: EACH candidate must first pass the same-egress token gate —
    // an unverified token tarpits the player (>60s hang from Render egress).
    const candidates = [links.hls4, links.hls3, links.hls2].filter(Boolean).slice(0, GATE_MAX_PROBES);
    for (const pick of candidates) {
      const finalUrl = new URL(pick, url.origin);
      if (!(await probeTokenSameEgress(finalUrl))) continue;
      const format = /\.m3u8|master\.txt/i.test(finalUrl.pathname) ? Format.hls : Format.mp4;
      const proxyUrl = new URL('/proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', finalUrl.href);
      proxyUrl.searchParams.set('referer', PAGE_REFERER);
      if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');
      return [{ url: proxyUrl, format, meta: { ...meta } }];
    }
    throw new NotFoundError('wishonly: token dead/tarpitted for this egress (gate)');
  }
}
