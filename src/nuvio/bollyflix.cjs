const { boundedFetchJson, boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
const { fetchWithCurlGuarded, isChallengeBody } = require('../utils/cf-fetch.cjs'); // Task 361: curl rung for the gdflix datacenter CF wall
// BollyFlix Scraper for Nuvio Local Scrapers
// Rewritten 2026-08-16 to target the then-live domain (bollyflix.free)
// and the new post structure (<h5> + <a class="dl">).
//
// The original provider pointed at bollyflix.at, which is dead. The site
// has since moved through several domains (bollyflix.band, bollyflix.moda,
// bollyflix.one, bollyflix.free, ...). To stay resilient, BASE_URL is
// fetched lazily from a remote domains.json, with a hardcoded fallback.

"use strict";

var cheerio = require("cheerio");

var PROVIDER_NAME = "BollyFlix";
// 2026-10-12 (Task 254): bollyflix.free now 301s to bollyflix.bi (a shell
// page with 0 latestPost articles); the REAL site moved to bollyflix.photo —
// "BollyFlix | Official Site" title, 24 latestPost articles on /,
// /search/<q> 200 with results (measured). Upstream domains.json also maps
// bollyflix → https://bollyflix.photo. Fallback updated to match.
// 2026-10-21 (Task 304): bollyflix.photo is DNS-dead; the tracker moved to
// bollyflix1.lol which 302s to the NEW canonical bollyflix.co.za (search 200,
// measured). Fallback updated to the measured canonical; the tracker stays
// the primary resolver so future rotations self-absorb.
// 2026-11-05 (Task 464 Q-sweep): bollyflix.co.za now DNS-times out; the
// tracker itself maps bollyflix → https://bollyflix.church AND the site's own
// SEO shell (.bi → .nz) links the canonical — verified live on .church:
// /search/<q> 200 with article posts (89KB), a post page (129KB) carries the
// dl.fastdlserver.site gate links the parser consumes. FALLBACK updated to
// the measured canonical. (Prod already rides the tracker's .church — this
// only heals the dead-fallback path for tracker-fetch failures.)
// NOTE: unlike framextv, this site has NO separate API host — everything
// (search, posts, links) lives on the one WordPress domain.
// 2026-12-07 (Task 661 down-sources audit): bollyflix.church now answers CF
// 403 on every rung from prod AND sandbox egress (measured in the audit);
// bollyflix.photo is DNS-dead (ENOTFOUND). The tracker's current mapping
// (phisher98/TVVVV domains.json) is https://new1.bollyflix.tours — verified
// live from sandbox: /?s=<q> 200 with movie posts, and a post page (130KB)
// carries the exact dl.fastdlserver.site/?id=<b64>&type=file anchors the
// parser consumes. FALLBACK updated to the measured canonical.
var FALLBACK_BASE_URL = "https://new1.bollyflix.tours";
var TMDB_API_KEY = "1c29a5198ee1854bd5eb45dbe8d17d92";
var DOMAINS_URL =
  "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json";

var DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9"
};

// ===== DOMAIN RESOLUTION =====

var domainCache = { url: FALLBACK_BASE_URL, ts: 0 };

// Task 59: Fetcher transport injection (Task 57 hdhub4u_v2 pattern — the
// addon Fetcher is https.request family:4 with a got-scraping fallback ON
// 403/CF-challenge built in, so CF pages still pass while plain pages skip
// got-scraping's browser-TLS CPU cost entirely). Production evidence: on a
// true-cold 0.1-CPU boot the got-scraping-always path made the bollyflix
// chain run 30-36s (cut at the 35s source cap → zero cards); with Fetcher
// first, sibling hdhub4uv2 lands its comparable chain cold in 34s.
let _fetcher = null;
function setTransport(fetcher) { _fetcher = fetcher || null; }
var NEUTRAL_CTX = { config: {} };

function fetchViaFetcher(url, headers, timeoutMs) {
  if (!_fetcher) return Promise.resolve(null);
  return _fetcher.text(NEUTRAL_CTX, new URL(url), { timeout: timeoutMs || 20000, headers: headers })
    .then(function (t) { return { kind: "text", text: t }; })
    .catch(function (e) {
      // Task 321 (security audit run-1, tracker-domains-json-unguarded-fetch-chain):
      // EGRESS_PRIVATE is a POLICY refusal, not a network failure — the old
      // code-only error (no statusCode) fell into the null → fallback branch
      // and the UNGUARDED got-scraping/native transports re-ran the refused
      // URL. The refusal is terminal: the caller throws instead of falling
      // back (the guard already refused this exact URL).
      if (e && e.code === "EGRESS_PRIVATE") return { kind: "error", status: 403, code: "EGRESS_PRIVATE" };
      var status = e && (e.statusCode || e.status) || 0;
      if (status >= 400) return { kind: "error", status: status };
      return null; // network-level → caller fallback (got-scraping/native)
    });
}

function getBaseUrl() {
  var now = Date.now();
  if (now - domainCache.ts < 3600000) {
    // Less than 1 hour old - reuse cache.
    return Promise.resolve(domainCache.url);
  }
  return fetchViaFetcher(DOMAINS_URL, DEFAULT_HEADERS, 12000)
    .then(function (fRes) {
      if (fRes && fRes.kind === "text") return JSON.parse(fRes.text);
      return fetch(DOMAINS_URL, { headers: DEFAULT_HEADERS })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return boundedFetchJson(r)
        });
    })
    .then(function (data) {
      var hit = data && (data.bollyflix || data["bollyflix"]);
      // Task 321: tracker values are untrusted upstream data — https + public
      // egress policy before the candidate is cached as the chain base.
      var trackerOk = false;
      if (hit && /^https:\/\//.test(hit)) {
        try {
          var guard = require('../utils/egress-guard.cjs');
          var u = new URL(hit);
          if (guard.isPublicHttpUrl(u)) {
            trackerOk = guard.assertPublicDns(u.hostname).then(function () { return true; }).catch(function () { return false; });
          }
        } catch (e2) { trackerOk = false; }
      }
      return Promise.resolve(trackerOk).then(function (ok) {
        if (ok) {
          domainCache.url = hit.replace(/\/+$/, "");
        } else {
          domainCache.url = FALLBACK_BASE_URL;
        }
        domainCache.ts = now;
        return domainCache.url;
      });
    })
    .catch(function () {
      // Network or parse failure - keep using whatever we already had.
      domainCache.ts = now;
      return domainCache.url;
    });
}

// ===== HTTP =====
//
// Uses got-scraping for Cloudflare bypass — works on Render where curl
// is not available. Falls back to native fetch if got-scraping fails to load.

var _gotScraping = null;
async function getGotScraping() {
  if (_gotScraping) return _gotScraping;
  try {
    var mod = await import("got-scraping");
    _gotScraping = mod.gotScraping;
  } catch (e) {
    console.error("[BollyFlix] Failed to load got-scraping:", e.message);
  }
  return _gotScraping;
}

function fetchText(url, extraHeaders) {
  var headers = Object.assign({}, DEFAULT_HEADERS, extraHeaders || {});

  // Task 59: Fetcher first (family:4 + built-in got-scraping fallback on
  // 403/CF — see setTransport comment above).
  return fetchViaFetcher(url, headers, 20000).then(function (fRes) {
    if (fRes && fRes.kind === "text") return fRes.text;
    if (fRes && fRes.kind === "error") throw new Error("HTTP " + fRes.status + " for " + url);

    return getGotScraping().then(function (gotScraping) {
    if (!gotScraping) {
      // Fallback: plain fetch (will likely get CF-challenged, but try)
      return fetch(url, { headers: headers, redirect: "follow" }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
        return boundedFetchText(res)
      });
    }

    return gotScraping(url, {
      timeout: { request: 20000 },
      throwHttpErrors: false,
      headers: headers,
      followRedirect: true,
    }).then(function (response) {
      if (response.statusCode >= 400) {
        throw new Error("HTTP " + response.statusCode + " for " + url);
      }
      return response.body;
    });
    });
  });
}

function getTMDBInfo(tmdbId, mediaType) {
  var type = mediaType === "tv" ? "tv" : "movie";
  var url =
    "https://api.themoviedb.org/3/" +
    type +
    "/" +
    tmdbId +
    "?api_key=" +
    TMDB_API_KEY;
  // Task 59: Fetcher first (merged-resolve DNS-stall + CPU class)
  return fetchViaFetcher(url, DEFAULT_HEADERS, 10000)
    .then(function (fRes) {
      if (fRes && fRes.kind === "text") return JSON.parse(fRes.text);
      return fetch(url, { headers: DEFAULT_HEADERS }).then(function (r) { return boundedFetchJson(r); });
    })
    .then(function (data) {
      if (!data || (data.success === false)) {
        return { title: "", year: "", totalSeasons: 0 };
      }
      var dateField = type === "tv" ? data.first_air_date : data.release_date;
      return {
        title: (type === "tv" ? data.name : data.title) || "",
        year: ((data.first_air_date || data.release_date || "") + "").split(
          "-"
        )[0],
        totalSeasons: data.number_of_seasons || 0
      };
    })
    .catch(function () {
      return { title: "", year: "", totalSeasons: 0 };
    });
}

// ===== HELPERS =====

function normalizeTitle(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseQuality(text) {
  var t = String(text).toLowerCase();
  if (/(2160p|4k|uhd)/.test(t)) return "2160p";
  if (/(1080p)/.test(t)) {
    if (/(hq|10bit|10-bit)/.test(t)) return "1080p HQ";
    return "1080p";
  }
  if (/(720p)/.test(t)) {
    if (/(10bit|10-bit)/.test(t)) return "720p 10bit";
    return "720p";
  }
  if (/(480p)/.test(t)) return "480p";
  if (/(360p)/.test(t)) return "360p";
  return "720p"; // sensible default
}

function parseFileSize(text) {
  // BollyFlix headings look like: "Inception (2010) [Hindi-English] 480p [520MB]"
  // We want the [520MB] portion.
  var match = String(text).match(/\[([0-9.]+\s*(?:GB|MB))\]/i);
  if (!match) return null;
  return match[1].replace(/\s+/g, "").toUpperCase();
}

function fileSizeToBytes(sizeStr) {
  if (!sizeStr) return 0;
  var m = sizeStr.match(/([0-9.]+)\s*(GB|MB)/i);
  if (!m) return 0;
  var num = parseFloat(m[1]);
  return /GB/i.test(m[2]) ? num * 1024 * 1024 * 1024 : num * 1024 * 1024;
}

// ===== SEARCH =====

function searchBollyFlix(title) {
  return getBaseUrl().then(function (base) {
    // BollyFlix uses WordPress. Both /?s=Query and /search/Query work.
    // /search/Query is prettier and matches the original scraper's URL.
    var query = encodeURIComponent(title).replace(/%20/g, "+");
    var searchUrl = base + "/search/" + query;
    console.log("[BollyFlix] Searching: " + searchUrl);

    return fetchText(searchUrl, { Referer: base + "/" }).then(function (html) {
      if (!html || html.length < 100) {
        console.log("[BollyFlix] Empty search response");
        return [];
      }
      var $ = cheerio.load(html);
      var results = [];
      var seen = {};

      console.log(
        "[BollyFlix] Page title: " + ($("title").text() || "").trim()
      );

      // Primary: WordPress "latestPost" article cards.
      $("article.latestPost").each(function (_, el) {
        var $art = $(el);
        var $link = $art.find("a.post-image").first();
        if (!$link.length) $link = $art.find("a").first();
        var href = $link.attr("href");
        if (!href || seen[href]) return;
        // Skip non-content pages (categories, navigation, etc.)
        if (/\/(category|tag|page|movies-by-|tv-shows|web-series|adult|anime|how-to|dmca|about|contact|privacy|terms|post-credits)\b/i.test(href)) {
          return;
        }
        var titleText =
          $link.attr("title") ||
          $art.find("h2.title").first().text() ||
          $art.find("h2 a").first().text() ||
          $link.find("img").attr("alt") ||
          "";
        titleText = String(titleText).trim();
        if (titleText.length < 3) return;
        var thumb =
          $art.find("img").attr("src") ||
          $art.find("img").attr("data-src") ||
          "";
        seen[href] = true;
        results.push({ url: href, title: titleText, thumb: thumb });
      });

      // Fallback: any anchor whose href points to a deep bollyflix path.
      if (results.length === 0) {
        $("a[href]").each(function (_, el) {
          var href = $(el).attr("href");
          if (!href || seen[href]) return;
          if (href.indexOf(base) !== 0) return;
          // Must look like a post slug, not a listing/section page.
          var rest = href.slice(base.length).replace(/^\/+|\/+$/g, "");
          if (!rest) return;
          if (/^(category|tag|page|movies-by-|tv-shows|web-series|adult|anime|how-to|dmca|about|contact|privacy|terms|post-credits|movies|feed|wp-json|wp-content|wp-includes|author|cdn-cgi|xmlrpc)/i.test(rest)) {
            return;
          }
          if (/\?s=/.test(href)) return;
          var t = $(el).attr("title") || $(el).text() || "";
          t = String(t).trim();
          if (t.length < 3) return;
          seen[href] = true;
          results.push({ url: href, title: t, thumb: "" });
        });
      }

      console.log("[BollyFlix] Found " + results.length + " search results");
      return results;
    });
  });
}

// ===== MATCHING =====

function findBestMatch(results, tmdbTitle, tmdbYear, totalSeasons, isMovie, targetSeason) {
  if (!results || results.length === 0) return null;

  var normQuery = normalizeTitle(tmdbTitle);
  var year = parseInt(tmdbYear, 10) || 0;

  var scored = results.map(function (r) {
    var raw = r.title || "";
    // BollyFlix titles often look like: "Download Inception (2010) Dual Audio [Hindi-English] Movie 480p | 720p | 1080p BluRay ESub"
    var yearMatch = raw.match(/\b(19|20)\d{2}\b/);
    var resultYear = yearMatch ? parseInt(yearMatch[0], 10) : 0;

    // Detect season in the result title (e.g. "S01", "Season 1", "Series 1").
    var seasonMatch = raw.match(/\bS(?:eason\s*)?(\d{1,2})\b/i);
    var resultSeason = seasonMatch ? parseInt(seasonMatch[1], 10) : 0;

    // Strip everything from the year onwards to get the bare title.
    var bareTitle = raw
      .replace(/^Download\s+/i, "")
      .replace(/\s*[\(\[]?(19|20)\d{2}[\)\]]?.*$/i, "")
      .trim();
    var normBare = normalizeTitle(bareTitle);

    var score = 0;
    if (normBare === normQuery) score += 100;
    else if (normBare.indexOf(normQuery) === 0 || normQuery.indexOf(normBare) === 0)
      score += 70;
    else if (normBare && normQuery && normBare.split(" ").slice(0, 3).join(" ") === normQuery.split(" ").slice(0, 3).join(" "))
      score += 35;
    else if (normBare.indexOf(normQuery.split(" ")[0]) !== -1) score += 10;

    if (year && resultYear && year === resultYear) score += 30;
    else if (year && resultYear && Math.abs(year - resultYear) <= 1) score += 15;

    // For TV shows: prefer titles that contain S01 / Season 1 / Series
    if (!isMovie) {
      // Strongly prefer the requested season when one is specified.
      if (targetSeason && resultSeason) {
        if (resultSeason === targetSeason) score += 60;
        else score -= 40; // wrong season -> big penalty
      }
      // Generic bonus for any season marker.
      if (/\bS\d{2}\b|\bSeason\s*\d+\b|\bSeries\b/i.test(raw)) score += 10;
      // Penalize obvious movie-only markers.
      if (!/\bS\d{2}\b/i.test(raw) && /\bMovie\b/i.test(raw)) score -= 5;
    } else {
      if (/\bMovie\b/i.test(raw)) score += 5;
      if (/\bS\d{2}\b|\bSeason\s*\d+\b|\bWEB Series\b/i.test(raw)) score -= 20;
    }

    return { result: r, score: score, year: resultYear, bare: bareTitle };
  });

  scored.sort(function (a, b) {
    return b.score - a.score;
  });

  var best = scored[0];
  if (!best || best.score < 30) {
    console.log(
      "[BollyFlix] No confident match. Top candidate: " +
        (best ? best.bare + " (score=" + best.score + ")" : "none")
    );
    return null;
  }
  console.log(
    "[BollyFlix] Matched: " + best.bare + " (" + (best.year || "?") + ") score=" + best.score
  );
  return best.result;
}

// ===== DOWNLOAD LINK EXTRACTION =====

// Given the HTML of a BollyFlix post, walk every <h4>/<h5> heading and grab
// the first download link that follows it. BollyFlix uses two layouts:
//
//   1. Single-title posts (movies or single-season bundles):
//        <h5>Inception (2010) [Hindi-English] 480p [520MB]</h5>
//        <p><a class="dl" href="https://dl.fastdlserver.site/...">🚀 GDrive</a></p>
//
//   2. Complete-series bundles:
//        <h4>Breaking Bad (Season 1) {Hindi-English} 480p [225MB/E]</h4>
//        <p><a class="maxbutton-2 maxbutton maxbutton-download-links"
//              href="https://fxlinks.rest/elinks/...">Download Links</a></p>
function extractDownloadLinks(html, targetSeason, targetEpisode) {
  var $ = cheerio.load(html);
  var links = [];

  $("h4, h5").each(function (_, el) {
    var $h = $(el);
    var heading = $h.text().trim();
    if (!heading) return;

    // Only consider headings that contain a quality marker.
    if (!/(480p|720p|1080p|2160p|4k|uhd)/i.test(heading)) return;

    var quality = parseQuality(heading);
    var size = parseFileSize(heading);
    if (!size) {
      // Try the per-episode form [225MB/E] -> "225MB/E"
      var perEp = heading.match(/\[([0-9.]+\s*(?:GB|MB))\/E\]/i);
      if (perEp) size = perEp[1].replace(/\s+/g, "").toUpperCase() + "/E";
    }

    // Detect season. Support: S01, S1, Season 1, (Season 1)
    var seasonMatch = heading.match(/\bS(?:eason\s*)?(\d{1,2})\b/i);
    var episodeMatch = heading.match(/\bE(?:pisode\s*)?(\d{1,3})\b/i);
    // Don't pick up "ESub" as E1.
    if (episodeMatch && /esub/i.test(heading)) episodeMatch = null;
    var seasonNum = seasonMatch ? parseInt(seasonMatch[1], 10) : null;
    var episodeNum = episodeMatch ? parseInt(episodeMatch[1], 10) : null;

    // If we're looking for a specific season/episode, filter on it.
    if (targetSeason) {
      if (seasonNum && seasonNum !== targetSeason) return;
      if (episodeNum && targetEpisode && episodeNum !== targetEpisode) return;
    }

    // Find the next download link in document order, stopping at the next
    // heading. Support both the "dl" class and the "maxbutton-download-links"
    // class used by complete-series bundles.
    var $next = $h.next();
    var href = null;
    var label = null;
    var safety = 0;
    while ($next.length && safety < 20) {
      if ($next.is("h4, h5")) break;
      var $candidate = $next.find('a.dl, a.maxbutton-download-links, a[class*="maxbutton"]').first();
      if (!$candidate.length) $candidate = $next.filter('a.dl, a.maxbutton-download-links, a[class*="maxbutton"]').first();
      if ($candidate.length) {
        href = $candidate.attr("href");
        label = $candidate.text().trim();
        break;
      }
      $next = $next.next();
      safety++;
    }

    if (!href) return;

    // Decode HTML entities (&amp; -> &).
    href = href.replace(/&amp;/g, "&");

    links.push({
      heading: heading,
      quality: quality,
      size: size,
      url: href,
      source: /fastdlserver/.test(href)
        ? "GDrive"
        : /linksmod/.test(href)
        ? "LinksMod"
        : /fxlinks/.test(href)
        ? "EpisodeList"
        : "Other",
      season: seasonNum,
      episode: episodeNum,
      label: label
    });
  });

  // De-duplicate by URL.
  var seen = {};
  return links.filter(function (l) {
    if (seen[l.url]) return false;
    seen[l.url] = true;
    return true;
  });
}

// ===== GDFLIX FASTDL RESOLUTION (2026-09) =====
//
// The fastdl links (dl.fastdlserver.site?id=<b64>) 302-redirect to GDFlix
// file pages (new3.gdflix.io/file/<id>). The direct file is NOT in that
// page's HTML — its player JS POSTs to /mfile/<id> with a PER-PAGE key
// (extracted from the taskaction() JS block) and receives
// {error:false, url:"https://video-downloads.googleusercontent.com/..."}.
// We replay that POST server-side. Verified 2026-09: 480p→2160p all resolve
// to direct MKV (magic bytes 1a45dfa3, Content-Type video/mkv).
async function resolveFastdl(linkUrl) {
  try {
    var gs = await getGotScraping();
    if (!gs) return null;
    // Task 51: one fast retry on the h2 GOAWAY class — got-scraping defaults
    // to HTTP/2 and the gdflix upstream closes h2 sessions under load
    // ("New streams cannot be created after receiving a GOAWAY" dropped
    // fastdl cards). Second attempt rides h1.
    var res;
    var pageViaCurl = false; // Task 616: an h1 throw of the HPE class skips BOTH rungs otherwise
    try {
      res = await gs(linkUrl, {
        headers: Object.assign({}, DEFAULT_HEADERS, { Referer: domainCache.url + "/" }),
        timeout: { request: 20000 },
        throwHttpErrors: false,
        followRedirect: true
      });
    } catch (e1) {
      // Task 616 (production down-source probe: "[BollyFlix] resolveFastdl
      // error: Parse Error: Expected HTTP/, RTSP/ or ICE/"): the retry used
      // to catch ONLY the GOAWAY class, so an undici HPE parse-error THROW
      // (the shape the CF-fronted gdflix edge answers with when the bot wall
      // is up — same error measured on tenies' embed fetch) bypassed the h1
      // retry AND the Task-361 curl rung below and the whole resolve died on
      // one exception. The retry trigger now covers both classes; if the h1
      // attempt ALSO throws the same class, fall through to the curl rung
      // (the measured wall-escape) instead of rethrowing — the challenge
      // verdict below decides honest null vs real page.
      var msg1 = (e1 && e1.message) || String(e1);
      var retryable = /GOAWAY|HTTP\/2|Parse Error|HPE_|Expected HTTP\//i.test(msg1);
      if (!retryable) throw e1;
      await new Promise(function (r) { setTimeout(r, 400); });
      try {
        res = await gs(linkUrl, {
          headers: Object.assign({}, DEFAULT_HEADERS, { Referer: domainCache.url + "/" }),
          timeout: { request: 20000 },
          throwHttpErrors: false,
          followRedirect: true,
          http2: false
        });
      } catch (e2) {
        var msg2 = (e2 && e2.message) || String(e2);
        if (!/Parse Error|HPE_|Expected HTTP\//i.test(msg2)) throw e2;
        console.log("[BollyFlix] gs h1 also parse-errored — curl rung");
        var cr0 = await fetchWithCurlGuarded(linkUrl, {
          maxTimeSec: 20,
          headers: { Referer: domainCache.url + "/" },
        });
        if (cr0.status >= 400 || challengePage(cr0.text)) {
          console.log("[BollyFlix] curl parse-error rung also blocked (HTTP " + cr0.status + ")");
          return null;
        }
        pageViaCurl = true;
        res = { statusCode: 200, body: cr0.text, url: cr0.effectiveUrl || linkUrl };
      }
    }
    // Task 361 PAGE VERDICT — transport split. got-scraping stays primary
    // (residential behavior unchanged, zero extra cost). When it comes back
    // blocked (>=400) or a CF challenge body, re-fetch through the shared
    // cf-fetch curl escape hatch: curl's TLS fingerprint passes the
    // new7.gdflix.io datacenter wall that got-scraping fails. Measured live
    // 2026-10-26: sandbox gs 200 vs Render gs 403 "Just a moment" on the same
    // file URL (all gdflix mirrors — .dev/.top/new3/new5 — funnel to new7);
    // curl fetched the full file page + taskaction key from the same sandbox
    // rung. Honest null when curl is blocked too.
    var html = "";
    var finalUrl = linkUrl;
    var viaCurl = false;
    // Task 616: the parse-error rung already landed the page via curl —
    // carry that into the mfile POST choice below (same wall, same transport).
    if (pageViaCurl) viaCurl = true;
    // Task 361 challenge sniff is NARROW on purpose: the REAL gdflix file page
    // embeds a Turnstile widget whose script tag contains
    // "challenges.cloudflare.com" — the shared isChallengeBody() flags it and
    // would reject every healthy page (measured: gs 200 + taskaction key,
    // flagged "challenge", zero cards). The actual challenge page markers are
    // "Just a moment" / _cf_chl_opt — status >= 400 plus those, nothing else.
    var challengePage = function (s) { return /Just a moment|_cf_chl_opt|cf_chl_prog|Verifying you are human/i.test(s || ""); };
    if (res && res.statusCode < 400 && !challengePage(res.body)) {
      html = res.body || "";
      finalUrl = res.url || linkUrl;
    } else {
      console.log("[BollyFlix] gs page blocked (HTTP " + (res ? res.statusCode : "err") + ") — curl rung");
      var cr = await fetchWithCurlGuarded(linkUrl, {
        maxTimeSec: 20,
        headers: { Referer: domainCache.url + "/" },
      });
      if (cr.status >= 400 || challengePage(cr.text)) {
        console.log("[BollyFlix] curl rung also blocked (HTTP " + cr.status + ")");
        return null;
      }
      html = cr.text;
      finalUrl = cr.effectiveUrl || linkUrl;
      viaCurl = true;
    }
    var fileMatch = finalUrl.match(/\/file\/([A-Za-z0-9]+)/);
    if (!fileMatch) return null;
    var origin = new URL(finalUrl).origin;
    var filename = ((html.match(/<title>([^<]*)<\/title>/i) || [])[1] || "")
      .replace(/^GDFlix\s*\|\s*/i, "").trim();
    // The /mfile/ key is per-page — pull it from the taskaction() JS block.
    var taStart = html.indexOf("function taskaction");
    var keyBlock = taStart >= 0 ? html.slice(taStart, taStart + 700) : html;
    var key = (keyBlock.match(/key",\s*"([a-f0-9]{16,})"/) || [])[1];
    if (!key) {
      console.log("[BollyFlix] no mfile key on " + finalUrl);
      return null;
    }
    // Task 361 MFILE POST — same transport split. When the page arrived via
    // curl (or the gs POST is blocked/non-JSON), replay the POST through curl
    // — the mfile endpoint sits behind the same CF wall class as the page.
    // Note: the gdflix Turnstile requirement on action_token is GONE upstream
    // (measured 2026-10-26: empty action_token answers {"error":false,url}
    // — Task 360's {"error":true} verdict stood only hours before the
    // upstream relaxed it; keep shipping the empty token exactly as before).
    var data = null;
    var mfUrl = origin + "/mfile/" + fileMatch[1];
    var mfBody = "action=instant&key=" + key + "&action_token=";
    if (!viaCurl) {
      try {
        var post = await gs(mfUrl, {
          method: "POST",
          headers: Object.assign({}, DEFAULT_HEADERS, {
            Referer: finalUrl,
            "Content-Type": "application/x-www-form-urlencoded",
            "x-token": new URL(origin).hostname
          }),
          body: mfBody,
          timeout: { request: 20000 },
          throwHttpErrors: false
        });
        if (post.statusCode < 400) { try { data = JSON.parse(post.body); } catch (e2) { data = null; } }
      } catch (eGSPost) { data = null; }
    }
    if (!data || data.error !== false) {
      // curl POST rung (page via curl OR gs POST failed/blocked)
      try {
        var cr2 = await fetchWithCurlGuarded(mfUrl, {
          maxTimeSec: 20,
          headers: {
            Referer: finalUrl,
            "Content-Type": "application/x-www-form-urlencoded",
            "x-token": new URL(origin).hostname,
          },
          extraArgs: ["-X", "POST", "--data", mfBody],
        });
        if (cr2.status < 400) { try { data = JSON.parse(cr2.text); } catch (e3) { data = null; } }
        else console.log("[BollyFlix] curl mfile POST HTTP " + cr2.status);
      } catch (eCurlPost) {
        console.log("[BollyFlix] curl mfile POST error: " + ((eCurlPost && eCurlPost.message) || eCurlPost).toString().slice(0, 80));
      }
    }
    if (data && data.error === false && data.url && /^https:\/\//.test(data.url)) {
      return { url: data.url, filename: filename };
    }
    console.log("[BollyFlix] mfile resolve failed: " + ((data && data.message) || (data ? "error:" + (data.error === undefined ? "?" : data.error) : (viaCurl ? "curl no-json" : "gs no-json"))));
    // Task 360: the gdflix family moved to ASYNC MINTING — the POST answers
    // {"error":false,"info":"Success","url":null} and the minted link lands
    // on the REFETCHED file page as a /download?id=<b64>&do=<b64> anchor
    // (measured live 2026-10-26 on new7.gdflix.io; the moviesmod scraper
    // ships the same POST→refetch shape for its driveseed leg). Replay that
    // second hop; when the mint landing host resolves again, cards flow.
    // Anything missing → null (honest).
    if (data && data.error === false && !data.url) {
      try {
        await new Promise(function (r) { setTimeout(r, 1200); });
        // Task 361: mint refetch rides the transport that carried the page.
        if (viaCurl) {
          // One guarded curl pass — -sL follows the mint host's 302 chain and
          // effectiveUrl lands on the direct file (same contract as the gs
          // walk below; the guard re-runs the private-host policy per hop).
          var cMint = await fetchWithCurlGuarded(finalUrl, {
            maxTimeSec: 25,
            headers: Object.assign({}, DEFAULT_HEADERS, { Referer: finalUrl }),
          });
          var mintMatchC = (cMint.status < 400 ? (cMint.text || "") : "").match(/href="([^"]*\/download\?id=[A-Za-z0-9+/=%_-]+&(?:amp;)?do=[A-Za-z0-9+/=%_-]+[^"]*)"/i)
            || (cMint.status < 400 ? (cMint.text || "") : "").match(/href="([^"]*\?id=[A-Za-z0-9+/=%_-]+&(?:amp;)?do=[A-Za-z0-9+/=%_-]+)"/i);
          if (!mintMatchC && cMint.effectiveUrl && /^https:\/\//.test(cMint.effectiveUrl) && !/\/download\?/.test(cMint.effectiveUrl) && !/gdflix\.io|gdflix\.dev/.test(cMint.effectiveUrl)) {
            console.log("[BollyFlix] curl mint refetch resolved: " + cMint.effectiveUrl.slice(0, 90));
            return { url: cMint.effectiveUrl, filename: filename };
          }
          if (mintMatchC) {
            var mintUrlC = mintMatchC[1].replace(/&amp;/g, "&");
            if (!/^https?:\/\//i.test(mintUrlC)) mintUrlC = origin + (mintUrlC.charAt(0) === "/" ? "" : "/") + mintUrlC;
            var cWalk = await fetchWithCurlGuarded(mintUrlC, {
              maxTimeSec: 25, head: true,
              headers: Object.assign({}, DEFAULT_HEADERS, { Referer: finalUrl }),
            });
            if (cWalk.effectiveUrl && /^https:\/\//.test(cWalk.effectiveUrl) && !/\/download\?/.test(cWalk.effectiveUrl)) {
              console.log("[BollyFlix] curl mint walk resolved: " + cWalk.effectiveUrl.slice(0, 90));
              return { url: cWalk.effectiveUrl, filename: filename };
            }
          } else {
            console.log("[BollyFlix] curl mint refetch: no download anchor yet (mint host pending)");
          }
        } else {
        var refetch = await gs(finalUrl, {
          headers: Object.assign({}, DEFAULT_HEADERS, { Referer: finalUrl }),
          timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true
        });
        var html2 = refetch.body || "";
        if (refetch.statusCode < 400 && html2) {
          // The mint anchor class: href="/download?id=<b64url>&do=<b64url>"
          // (relative or absolute; host rotates — drivebot.sbs measured).
          // &amp; entity tolerated — the raw HTML carries &amp;do=.
          var mintMatch = html2.match(/href="([^"]*\/download\?id=[A-Za-z0-9+/=%_-]+&(?:amp;)?do=[A-Za-z0-9+/=%_-]+[^"]*)"/i)
            || html2.match(/href="([^"]*\?id=[A-Za-z0-9+/=%_-]+&(?:amp;)?do=[A-Za-z0-9+/=%_-]+)"/i);
          if (mintMatch) {
            var mintUrl = mintMatch[1].replace(/&amp;/g, "&");
            if (!/^https?:\/\//i.test(mintUrl)) mintUrl = origin + (mintUrl.charAt(0) === "/" ? "" : "/") + mintUrl;
            // bounded redirect walk — the mint host 302s to the direct file
            var cur = mintUrl;
            for (var hop = 0; hop < 5; hop++) {
              var h2 = await gs(cur, {
                method: "HEAD",
                headers: Object.assign({}, DEFAULT_HEADERS, { Referer: finalUrl }),
                timeout: { request: 15000 }, throwHttpErrors: false, followRedirect: false
              });
              if (h2.statusCode >= 300 && h2.statusCode < 400 && h2.headers.location) {
                cur = new URL(h2.headers.location, cur).href;
                continue;
              }
              break;
            }
            if (/^https:\/\//.test(cur) && !/\/download\?/.test(cur)) {
              console.log("[BollyFlix] mint refetch resolved: " + cur.slice(0, 90));
              return { url: cur, filename: filename };
            }
          } else {
            console.log("[BollyFlix] mint refetch: no download anchor yet (mint host pending)");
          }
        }
        } // Task 361: closes the non-curl (gs) mint branch
      } catch (e3) {
        console.log("[BollyFlix] mint refetch error: " + (e3 && e3.message ? e3.message : e3));
      }
    }
    return null;
  } catch (e) {
    console.log("[BollyFlix] resolveFastdl error: " + (e && e.message ? e.message : e));
    return null;
  }
}

// fxlinks.rest/elinks/<slug>/ pages (series bundles) list static
// "Episode NN" fastdl links plus a "Season Zip". Return the fastdl URL for
// the requested episode (first episode when none requested).
async function resolveEpisodeLinks(elinksUrl, targetEpisode) {
  try {
    var html = await fetchText(elinksUrl, { Referer: domainCache.url + "/" });
    var wanted = targetEpisode ? parseInt(targetEpisode, 10) : null;
    var eps = [];
    var re = /<a[^>]*href="([^"]*dl\.fastdlserver\.site[^"]*)"[^>]*>([\s\S]{0,80}?)<\/a>/gi;
    var m;
    while ((m = re.exec(html))) {
      var label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      var numMatch = label.match(/Episode\s*0*(\d{1,3})/i);
      if (!numMatch) continue; // skips "Season Zip"
      eps.push({ num: parseInt(numMatch[1], 10), url: m[1].replace(/&amp;/g, "&") });
    }
    if (eps.length === 0) return null;
    if (wanted) {
      for (var i = 0; i < eps.length; i++) {
        if (eps[i].num === wanted) return eps[i].url;
      }
      console.log("[BollyFlix] episode " + wanted + " not on elinks page (" + eps.length + " eps)" );
      return null;
    }
    return eps[0].url;
  } catch (e) {
    return null;
  }
}

// ===== MAIN ENTRY =====

function getStreams(tmdbId, mediaType, season, episode) {
  var isMovie = mediaType !== "tv";
  var targetSeason = season ? parseInt(season, 10) : null;
  var targetEpisode = episode ? parseInt(episode, 10) : null;

  console.log(
    "[BollyFlix] Request: tmdb=" +
      tmdbId +
      " type=" +
      mediaType +
      (isMovie ? "" : " S" + (targetSeason || "?") + "E" + (targetEpisode || "?"))
  );

  return getTMDBInfo(tmdbId, mediaType)
    .then(function (info) {
      if (!info.title) {
        console.log("[BollyFlix] Could not resolve TMDB info for " + tmdbId);
        return [];
      }
      console.log("[BollyFlix] TMDB: " + info.title + " (" + info.year + ")");

      return searchBollyFlix(info.title).then(function (results) {
        if (!results.length) {
          console.log("[BollyFlix] No search results for: " + info.title);
          return [];
        }
        var match = findBestMatch(
          results,
          info.title,
          info.year,
          info.totalSeasons,
          isMovie,
          targetSeason
        );
        if (!match) return [];

        return getBaseUrl().then(function (base) {
          return fetchText(match.url, { Referer: base + "/" }).then(async function (
            postHtml
          ) {
            var links = extractDownloadLinks(
              postHtml,
              targetSeason,
              targetEpisode
            );
            if (!links.length) {
              console.log("[BollyFlix] No download links in post: " + match.url);
              return [];
            }
            console.log(
              "[BollyFlix] Extracted " +
                links.length +
                " download links from post"
            );

            // For TV: prefer links that explicitly match the requested season.
            if (!isMovie && targetSeason) {
              var seasonSpecific = links.filter(function (l) {
                return l.season === targetSeason;
              });
              if (seasonSpecific.length) links = seasonSpecific;
            }

            // De-duplicate by quality, keeping the first occurrence (which is
            // typically the GDrive link rather than the LinksMod shortlink).
            var byQuality = {};
            var picked = [];
            links.forEach(function (l) {
              if (byQuality[l.quality]) return;
              byQuality[l.quality] = true;
              picked.push(l);
            });

            // Resolve each link SERVER-SIDE to a direct stream URL:
            //   GDrive (fastdlserver) → gdflix /mfile/ POST → googleusercontent
            //   EpisodeList (fxlinks, series) → elinks page → per-episode
            //   fastdl → gdflix /mfile/ POST
            //   LinksMod → captcha-locked, unresolvable server-side — skipped.
            // Bounded pool + deadline: the wrapper races getStreams at 25s, so
            // whatever resolved by ~18s ships (partials beat timeouts).
            var deadline = Date.now() + 18000;
            var resolved = [];
            var idx = 0;
            async function resolveWorker() {
              while (idx < picked.length && Date.now() < deadline) {
                var link = picked[idx++];
                try {
                  var fastdlUrl = null;
                  if (link.source === "EpisodeList") {
                    if (isMovie) continue; // elinks are per-episode bundles
                    fastdlUrl = await resolveEpisodeLinks(link.url, targetEpisode);
                  } else if (link.source === "GDrive" || /fastdlserver/.test(link.url)) {
                    fastdlUrl = link.url;
                  } else {
                    continue; // LinksMod/Other — not server-resolvable
                  }
                  if (!fastdlUrl || Date.now() >= deadline) continue;
                  var r = await resolveFastdl(fastdlUrl);
                  if (r) resolved.push({ link: link, direct: r });
                } catch (e3) { /* per-link failure — keep going */ }
              }
            }
            await Promise.all([resolveWorker(), resolveWorker(), resolveWorker()]);

            if (resolved.length === 0) {
              console.log("[BollyFlix] 0 links resolved to direct streams");
              return [];
            }
            console.log("[BollyFlix] Resolved " + resolved.length + " direct stream(s)");

            return resolved.map(function (r) {
              var l = r.link;
              var d = r.direct;
              var titleLine = info.title;
              if (!isMovie) {
                titleLine +=
                  " S" + String(targetSeason || l.season || 1).padStart(2, "0");
                if (targetEpisode || l.episode) {
                  titleLine +=
                    "E" +
                    String(targetEpisode || l.episode || 1).padStart(2, "0");
                }
              }
              titleLine += " (" + info.year + ")";
              if (l.size) titleLine += " " + l.size;
              // The GDFlix page title carries the release filename
              // ("Title Year Hindi 2160p HEVC WEB-DL ESub [BollyFlix].mkv")
              // — append it so enrichMeta can parse codec/source/audio.
              if (d.filename && d.filename.indexOf(info.title) !== 0) {
                titleLine += " | " + d.filename;
              }

              return {
                name: PROVIDER_NAME + " - " + l.quality + " Direct",
                title: titleLine,
                url: d.url,
                quality: l.quality,
                size: l.size || undefined,
                // Task 505: the GDFlix page-title release filename carried
                // ADDITIVELY (the synthetic titleLine stays byte-identical) —
                // the wrapper stamps it as meta.releaseName, the parse-only
                // channel enrichMeta/PTT/badges read.
                filename: d.filename || undefined
              };
            });
          });
        });
      });
    })
    .catch(function (err) {
      console.log("[BollyFlix] Error: " + (err && err.message ? err.message : err));
      return [];
    });
}

module.exports = { getStreams: getStreams, setTransport: setTransport };
