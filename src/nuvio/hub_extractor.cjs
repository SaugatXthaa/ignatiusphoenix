// src/nuvio/hub_extractor.cjs
// HubExtractor — Shared CommonJS module for resolving hubcloud/hubcdn/pixeldrain
// download links to direct Google Drive URLs.
//
// This file UNIFIES:
//   - The new resolver logic (from upload/hubextractor.js) — supports all
//     *.hubcloud.cx subdomains (pixel., gpdl., gpdl2., etc.)
//   - Metadata Extraction (ported from src/extractor/HubExtractor.js) —
//     extracts title, countryCodes, height, bytes from HubDrive/HubCloud pages
//   - Caching / Dedup (ported from src/extractor/HubExtractor.js) —
//     in-memory resolutionCache with TTL + eviction threshold, stripQueryParams
//     for canonical cache keys
//   - Security (ported from src/extractor/HubExtractor.js) —
//     DEAD_HUBCLOUD_HOSTS filter, URL validation, SSRF protection
//
// SUPPORTED CHAINS:
//
// 1. Hubcloud chain (hubcloud.cx/foo/ist → gamerxyt → pixel → workers → dl.php):
//    Input:  https://hubcloud.cx/drive/<id>
//            https://hubcloud.foo/drive/<id>
//            https://hubcloud.ist/drive/<id>
//    Output: https://video-downloads.googleusercontent.com/... (direct GDrive download)
//
// 2. Hubcdn chain (hubcdn.sbs → base64 decode):
//    Input:  https://hubcdn.sbs/file/<id>
//    Output: https://video-downloads.googleusercontent.com/... (direct GDrive download)
//
// 3. Link protector chain (gyanigurus.online, hindifire.store, magiclinks.lol):
//    Input:  https://gyanigurus.online/view/<hash>
//            https://hindifire.store/view/<code>
//            https://w3.magiclinks.lol/<id>/
//    Output: hubcloud.*/drive/<id> (which then goes through chain 1)
//
// 4. Pixeldrain (direct file hosting):
//    Input:  https://pixeldrain.com/u/<id> or https://pixeldrain.dev/u/<id>
//    Output: https://pixeldrain.com/api/file/<id> (direct download URL)
//
// MULTI-STRATEGY HTTP:
//   1. Try got-scraping (Chrome TLS fingerprint — bypasses CF on Render)
//   2. Fall back to curl with full browser headers + cookie jar
//   3. Fall back to plain fetch()
//
// USED BY:
//   - src/nuvio/hdhub4u.cjs       — calls resolveDownloadUrl(url)
//   - src/nuvio/moviesdrive.cjs   — calls resolveHubcloudUrl(url)
//
// No Playwright, no FlareSolverr.

"use strict";

var { execFile } = require("child_process");
var path = require("path");
// Task 210: centralized CF-challenge body detection (shared with cf-fetch.cjs)
var { isChallengeBody } = require("../utils/cf-fetch.cjs");
// run-6 security-audit fix (confirmed medium): ride the SHARED egress doctrine
// (this file was missed by the Task-291 consumer migration) instead of the
// pre-run-1 inline classifier + un-pinned -k curl rungs.
var egressGuard = require("../utils/egress-guard.cjs");
// Task 340 (security audit run-12, confirmed-medium hub_extractor.rung-egress-parity):
// four file-local rungs still dialed INTERMEDIATE hops before any policy check
// (the curl -I -L chain validated only locations[last]; the plain-fetch
// fallback had no timeout and no DNS; fetchViaCurl checked its final hop
// name-only; _postViaFetch had ZERO egress steps). The recorded bar is
// assertPublicProbeHop per hop with a 10-hop budget — the shared guardedProbe
// helpers below provide exactly that chain.
var guardedProbe = require("../utils/guardedProbe.cjs");
var MAX_HOPS = 10; // same walk budget the Task-338 guard uses everywhere
function egressPrivateErr(msg) {
  var e = new Error("EGRESS_PRIVATE: " + msg);
  e.code = "EGRESS_PRIVATE";
  return e;
}

var cheerio;
try {
  cheerio = require("cheerio");
} catch (e) {
  cheerio = null;
}

// ===== CONSTANTS (ported from src/utils/hub.js) =====

var DEAD_HUBCLOUD_HOSTS = new Set([
  "hubcloud.ink",
  "hubcloud.co",
  "hubcloud.cc",
  "hubcloud.me",
  "hubcloud.xyz",
]);

var HUB_HOST_PATTERN = /hubcdn|hubcloud|hubdrive|gdflix|gyanigurus/;
var HUBCLOUD_CACHE_TTL = 90 * 1000; // 90s — same as ESM HubExtractor (Task 150: workers.dev token finals 403 within ~2min)
var DEFAULT_EVICTION_THRESHOLD = 64; // same as ESM HubExtractor

// LAZY_EXTRACT flag — mirrors ESM HubExtractor.lazyExtract = true.
// When true, lazyResolveDownloadUrl() defers the actual fetch until the
// returned thenable is awaited. This avoids wasted work when Stremio filters
// out the stream before playing (e.g. user picks a different stream).
var LAZY_EXTRACT = true;

// HubDrive host pattern — matches hubdrive.tips, hubdrive.casa, etc.
var HUBDRIVE_HOST_PATTERN = /hubdrive\.[a-z]+/;

// HubDrive AJAX endpoint — POST id={fileId} to get download URL.
// Found by inspecting neodrivev2.5.min.js myDownload() function.
var HUBDRIVE_AJAX_URL = "https://hubdrive.tips/ajax.php?ajax=download";

// ===== HEADERS / UA =====

var USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

var FULL_HEADERS = {
  "User-Agent": USER_AGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Ch-Ua": '"Chromium";v="147", "Not?A_Brand";v="24"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"Windows"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1"
};

// ===== SECURITY (ported from src/extractor/HubExtractor.js) =====

// Task 341 (run-12 residual): canonicalize BEFORE the dead-list lookup — the
// shared egress-guard canonicalizer (lowercase + ALL FQDN root dots stripped
// + IDNA/integer-IPv4 collapse; the run-6 "shared canonical classifier"
// doctrine). The old exact Set.has() missed "hubcloud.ink." — WHATWG URL
// preserves the trailing root dot — which is the run-12 measured root-dot
// escape that dialed a dead mirror. Honest mirrors with a root dot
// ("hubcloud.cx.") still resolve live (the Set lookup stays exact).
// Returns true if the host is in the dead-list. Used to skip dead mirrors
// (e.g. hubcloud.ink, hubcloud.co) before wasting a fetch.
function isDeadHost(hostname) {
  return DEAD_HUBCLOUD_HOSTS.has(egressGuard.canonicalizeHost(hostname));
}

// SSRF guard — reject URLs that point at private/local network ranges.
// Protects against malicious pages embedding URLs like http://localhost:port
// or http://169.254.169.254 (cloud metadata endpoints).
function isPrivateUrl(urlStr) {
  // run-6 fix: the old inline prefix matcher had 7 measured bypasses
  // ([::ffff:127.0.0.1], localhost., [fe80::1], [fc00::1], 100.64.0.1,
  // metadata.google.internal, bracketed ::1 dead-code) and no DNS step.
  // Delegate to the shared canonical classifier (canonicalizeHost +
  // expandIPv6 + the metadata/.internal name families). DNS re-checks are
  // async and live on the transports below (assertPublicDns before socket).
  try {
    var u = new URL(urlStr);
    return egressGuard.isPrivateHost(u.hostname);
  } catch (e) {
    return true; // invalid URL - treat as private (reject)
  }
}

// Validate that a URL is http(s) and not pointing at a private network.
// run-6 fix: the name check now rides the shared isPublicHttpUrl policy
// (URL OBJECT in - a string arg would fail-closed every call).
function isSafeUrl(urlStr) {
  if (!urlStr || typeof urlStr !== "string") return false;
  if (!/^https?:\/\//i.test(urlStr)) return false;
  try {
    return egressGuard.isPublicHttpUrl(new URL(urlStr));
  } catch (e) {
    return false;
  }
}

// run-6 fix: DNS resolution re-check BEFORE any socket (rebinding + internal
// names the name-only check cannot see). Rejects with EGRESS_PRIVATE.
function assertDnsPublic(urlStr) {
  var hostname;
  try { hostname = new URL(urlStr).hostname; } catch (e) {
    return Promise.reject(new Error("EGRESS_PRIVATE: unparseable URL"));
  }
  return egressGuard.assertPublicDns(hostname);
}

// run-6 fix: shared curl sentinel — superseded by the Task-340 manual walks
// (fetchViaCurl / followRedirectChainInner now policy-check EVERY hop with
// assertPublicProbeHop before its socket, which subsumes the effective-URL
// tail check; curlArgsWithPin/parseCurlEff/assertEffPublic removed as dead).

// ===== METADATA EXTRACTION (ported from src/extractor/HubExtractor.js) =====

// Port of src/utils/language.js findCountryCodes()
// Detects language tags like "Hindi", "English", "Tamil" in a string and
// returns array of 2-letter codes (e.g. ['hi', 'en']).
var COUNTRY_CODE_MAP = {
  hi: "Hindi", en: "English", ta: "Tamil", te: "Telugu", ml: "Malayalam",
  kn: "Kannada", pa: "Punjabi", mr: "Marathi", bn: "Bengali", gu: "Gujarati",
  ur: "Urdu", fr: "French", es: "Spanish", de: "German", it: "Italian",
  pt: "Portuguese", ru: "Russian", ja: "Japanese", ko: "Korean", zh: "Chinese",
  ar: "Arabic", tr: "Turkish", pl: "Polish", nl: "Dutch", sv: "Swedish",
  th: "Thai", vi: "Vietnamese", id: "Indonesian", ms: "Malay",
};

function findCountryCodes(value) {
  if (!value) return [];
  var result = [];
  for (var cc in COUNTRY_CODE_MAP) {
    if (result.indexOf(cc) !== -1) continue;
    if (value.indexOf(COUNTRY_CODE_MAP[cc]) !== -1) result.push(cc);
  }
  return result;
}

// Port of src/utils/resolution.js findHeight()
// Parses quality strings like "1080p", "720p", "4K", "2160p" → height number.
var RESOLUTIONS = ["2160p", "1440p", "1080p", "720p", "576p", "480p", "360p", "240p", "144p"];

function findHeight(value) {
  if (!value) return undefined;
  var lower = value.toLowerCase();
  for (var i = 0; i < RESOLUTIONS.length; i++) {
    if (lower.indexOf(RESOLUTIONS[i]) !== -1) {
      return parseInt(RESOLUTIONS[i].replace("p", ""), 10);
    }
  }
  return undefined;
}

// Parse human-readable file size string → bytes
//   "1.5 GB" → 1610612736
//   "500 MB" → 524288000
//   "2 TB" → 2199023255552
function parseBytes(sizeText) {
  if (!sizeText || typeof sizeText !== "string") return undefined;
  var m = sizeText.match(/([\d.]+)\s*(GB|MB|TB|KB)/i);
  if (!m) return undefined;
  var num = parseFloat(m[1]);
  var unit = m[2].toUpperCase();
  if (isNaN(num)) return undefined;
  if (unit === "KB") return Math.round(num * 1024);
  if (unit === "MB") return Math.round(num * 1024 * 1024);
  if (unit === "GB") return Math.round(num * 1024 * 1024 * 1024);
  if (unit === "TB") return Math.round(num * 1024 * 1024 * 1024 * 1024);
  return undefined;
}

// Extract metadata from an HTML page (HubDrive or HubCloud page).
// Returns object with title, countryCodes, height, bytes — fields omitted if not found.
//
// Ported from src/extractor/HubExtractor.js extractHubDriveMeta() and
// HubCloud.js extractInternal title parsing.
function extractMetadata(html) {
  if (!html || !cheerio) return {};

  var $ = cheerio.load(html);
  var result = {};

  // Page title — strip "HubDrive |" prefix if present
  // Task 118: callers merge this over the incoming meta — the page title is
  // the raw release filename, so only use it as a FALLBACK when the caller
  // set no title of its own (mirrors src/extractor/HubCloud.js).
  var pageTitle = $("title").text().replace(/^HubDrive\s*\|\s*/, "").trim();
  if (pageTitle) {
    result.releaseName = pageTitle;
    result.title = pageTitle;
  }

  // File size from <td>File Size</td><td>XXX</td> pattern (HubDrive layout)
  var fileSizeText = "";
  $("td").each(function () {
    if (fileSizeText) return;
    if ($(this).text().trim() === "File Size") {
      fileSizeText = $(this).next().text().trim();
    }
  });
  // Fallback: <span id="size">XXX</span> (HubCloud gamerxyt page layout)
  if (!fileSizeText) {
    fileSizeText = $("#size").text().trim();
  }
  // Fallback: any "[1.5 GB]" pattern in body
  if (!fileSizeText) {
    var sizeMatch = html.match(/\[([\d.]+\s*[KMG]B)\]/i);
    if (sizeMatch) fileSizeText = sizeMatch[1];
  }
  if (fileSizeText) {
    var bytes = parseBytes(fileSizeText);
    if (bytes) result.bytes = bytes;
  }

  // Country codes (languages) from page title or body text
  var countryCodes = findCountryCodes(pageTitle + " " + fileSizeText);
  if (countryCodes.length > 0) result.countryCodes = countryCodes;

  // Height (quality) from page title or body text
  var height = findHeight(pageTitle);
  if (height !== undefined) result.height = height;

  return result;
}

// ===== CACHING / DEDUP (ported from src/extractor/HubExtractor.js) =====

// In-memory resolution cache — keyed by canonical (query-stripped) URL.
// Same TTL + eviction strategy as the ESM HubExtractor.
var resolutionCache = new Map();

// Task 341 (run-12 residual): POLICY TAGS. One shared Map serves three
// resolver families with no record of WHICH chain produced a value — the
// run-12 fixture measured a hubcloud-family write satisfying a hubcdn-family
// read once the query-stripped keys collide (the unanchored dispatch
// regexes make cross-family keys reachable:
//   https://public.tld/f?x=https://hubcloud.cx/drive/1  → hubcloud branch
//   https://public.tld/f?u=https://hubcdn.sbs/file/1    → hubcdn branch
// both strip to https://public.tld/f), and the reading resolver then
// trusted a value its own policy never validated. Every write now tags
// the resolver family; every read requires the SAME tag — a mismatched or
// missing tag is a MISS (fresh resolution under the reader's own policy).
// Legacy no-tag round-trips (setCached(key,url) → getCached(key)) still hit
// so the exported API surface stays behavioral.
var POLICY_HUBCLOUD = "hubcloud";
var POLICY_HUBCDN = "hubcdn";
var POLICY_HUBDRIVE = "hubdrive";

// Returns cached result if fresh AND policy-matching, else null.
function getCached(cacheKey, policy) {
  var cached = resolutionCache.get(cacheKey);
  var wantPolicy = policy === undefined ? null : policy;
  if (cached && cached.policy === wantPolicy &&
      Date.now() - cached.ts < HUBCLOUD_CACHE_TTL) {
    return cached.url;
  }
  return null;
}

// Stores a resolved URL in cache (policy = resolver-family tag). Evicts
// expired entries when threshold exceeded.
function setCached(cacheKey, resolvedUrl, policy) {
  resolutionCache.set(cacheKey, {
    url: resolvedUrl,
    ts: Date.now(),
    policy: policy === undefined ? null : policy,
  });
  if (resolutionCache.size > DEFAULT_EVICTION_THRESHOLD) {
    evictExpired();
  }
}

// Removes expired entries from the resolution cache.
function evictExpired() {
  var now = Date.now();
  for (var key of resolutionCache.keys()) {
    var entry = resolutionCache.get(key);
    if (now - entry.ts >= HUBCLOUD_CACHE_TTL) {
      resolutionCache.delete(key);
    }
  }
}

// Strip query params to produce a canonical cache key.
// Same as src/extractor/HubExtractor.js stripQueryParams().
function stripQueryParams(urlStr) {
  try {
    var u = new URL(urlStr);
    u.search = "";
    return u.href;
  } catch (e) {
    return urlStr; // not a valid URL — return as-is
  }
}

// ===== GOT-SCRAPING LOADER =====

var _gsHelper = null;
function getGsHelper() {
  if (_gsHelper !== null) return _gsHelper;
  try {
    _gsHelper = require("./got_scraping_helper.cjs");
  } catch (e) {
    try {
      _gsHelper = require(path.join(__dirname, "got_scraping_helper.cjs"));
    } catch (e2) {
      try {
        // Try .js extension as last resort
        _gsHelper = require("./got_scraping_helper");
      } catch (e3) {
        _gsHelper = false;
      }
    }
  }
  return _gsHelper;
}

// ===== CURL AVAILABILITY =====

var _curlOk = null;
function curlAvailable() {
  if (_curlOk === null) {
    try {
      require("child_process").execSync("curl --version", {
        stdio: "ignore", timeout: 2000
      });
      _curlOk = true;
    } catch (e) { _curlOk = false; }
  }
  return _curlOk;
}

// ===== MULTI-STRATEGY HTTP =====

function fetchText(url, extraHeaders) {
  // SECURITY: validate URL before fetching
  if (!isSafeUrl(url)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(url).slice(0, 80)));
  }

  var headers = Object.assign({}, FULL_HEADERS, extraHeaders || {});

  // Strategy 1: got-scraping (Chrome TLS — works on Render for CF bypass)
  var gs = getGsHelper();
  if (gs) {
    return gs.httpGet(url, { headers: headers, timeout: 25000 })
      .then(function (body) {
        // Task 210: centralized CF-challenge detection — the current managed
        // challenge page carries no "Just a moment" marker.
        if (body && body.length > 50 && !isChallengeBody(body)) {
          return body;
        }
        // got-scraping got CF-challenged or empty — fall back to curl
        return fetchViaCurl(url, headers);
      })
      .catch(function () {
        return fetchViaCurl(url, headers);
      });
  }

  // Strategy 2: curl with full browser headers + cookie jar
  if (curlAvailable()) {
    return fetchViaCurl(url, headers).catch(function () {
      return fetchViaPlainFetch(url, headers);
    });
  }

  // Strategy 3: plain fetch
  return fetchViaPlainFetch(url, headers);
}

function fetchViaCurl(url, headers) {
  // run-6 fix: TLS verification back ON (the unconditional -sSk is the exact
  // class Task 265 removed from filmu), proto pins + -- terminator, DNS
  // re-check BEFORE the socket, and the effective-URL final-hop policy on
  // what -L actually fetched (cf-fetch/mapple discipline).
  // Task 340 (run-12 ③): the -L rung still dialed every INTERMEDIATE hop with
  // zero policy (proto pins only) and checked the final hop NAME-only — the
  // recorded bar is assertPublicProbeHop per hop, MAX_HOPS 10. The walk is now
  // manual: each hop is policy-checked (name + resolve-and-refuse DNS) BEFORE
  // curl dials it, the cookie jar carries across hops, and a private redirect
  // target is refused before its socket. -D - dumps response headers ahead of
  // the body so Location + status parse per hop; NO -L anywhere.
  return new Promise(function (resolve, reject) {
    var cookieFile = require("os").tmpdir() + "/hubextractor_cookies_" + process.pid + "_" + Math.random().toString(36).slice(2, 8) + ".txt"; // Task 321: unpredictable per-process jar (shared /tmp path class)
    var base = [
      "-sS", "--max-time", "25", "--compressed",
      "-c", cookieFile, "-b", cookieFile,
      "-A", headers["User-Agent"],
      "-H", "Accept: " + headers["Accept"],
      "-H", "Accept-Language: " + headers["Accept-Language"]
    ];
    if (headers["Referer"]) base.push("-H", "Referer: " + headers["Referer"]);
    if (headers["Origin"]) base.push("-H", "Origin: " + headers["Origin"]);
    // proto pins + -D - + -- BEFORE the URL operand (post-URL args would
    // become URL operands — the argv-order class the old HEAD chain had).
    var hopArgs = base.concat([
      "-D", "-",
      "--proto", "=http,https", "--proto-redir", "=http,https",
      "--",
    ]);
    var current = url;
    var hop = 0;
    var step = function () {
      guardedProbe.assertPublicProbeHop(current).then(function (parsed) {
        current = parsed.href;
        return new Promise(function (res2, rej2) {
          execFile("curl", hopArgs.concat([current]), {
            encoding: "utf8",
            maxBuffer: 30 * 1024 * 1024,
            timeout: 30000,
            windowsHide: true
          }, function (err, stdout) {
            if (err) { rej2(new Error("curl failed for " + current + ": " + err.message)); return; }
            res2(String(stdout || ""));
          });
        });
      }).then(function (raw) {
        var sep = raw.indexOf("\r\n\r\n");
        var headBlock = sep === -1 ? raw : raw.slice(0, sep);
        var body = sep === -1 ? "" : raw.slice(sep + 4);
        var statusMatch = headBlock.match(/^HTTP\/[\d.]+\s+(\d{3})/m);
        var status = statusMatch ? parseInt(statusMatch[1], 10) : 0;
        var locMatch = headBlock.match(/^location:\s*(.*)$/mi);
        var loc = locMatch ? locMatch[1].trim() : "";
        if (status >= 300 && status < 400 && loc) {
          if (++hop > MAX_HOPS) { reject(egressPrivateErr("redirect budget exhausted")); return; }
          var next;
          try { next = new URL(loc, current); } catch (e) { reject(egressPrivateErr("unparseable redirect Location")); return; }
          current = next.href;
          step(); // next hop is policy-checked at the top of step()
          return;
        }
        resolve(body);
      }).catch(reject);
    };
    step();
  });
}

function fetchViaPlainFetch(url, headers) {
  // Task 189: 20s cap — this ran on the per-request hubdrive/hubcloud chain
  // with NO timeout, so a stalled upstream pinned a resolver slot for undici's
  // full ~300s headers window instead of failing into the next chain hop.
  // run-6 fix: the fetch rung rides the same policy as the curl rung.
  // Task 340 (run-12 ③+④): the rung now rides guardedProbeFetch — full chain
  // (entry + DNS + per-hop CONNECT-TIME dispatcher + final hop; plain fetch
  // CAN take the undici dispatcher) — and the body read is bounded at the
  // curl rung's 30MB parity instead of res.text()'s uncapped read.
  return guardedProbe.guardedProbeFetch(url, {
    headers: headers,
    redirect: "follow",
    signal: AbortSignal.timeout(20000),
  }).then(function (res) {
    if (!res.ok) { try { res.body?.cancel().catch(function(){}); } catch (e2) {} throw new Error("HTTP " + res.status + " for " + url); }
    return guardedProbe.boundedProbeText(res, 30 * 1024 * 1024);
  });
}

// Follow a redirect chain manually and return the final Location URL.
// Uses curl (with -I for HEAD) to get redirect headers without downloading body.
function followRedirectChain(url, extraHeaders) {
  // SECURITY: validate URL before following redirects
  if (!isSafeUrl(url)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(url).slice(0, 80)));
  }
  // run-6 fix: DNS re-check before the HEAD chain too.
  return assertDnsPublic(url).then(function () {
    return followRedirectChainInner(url, extraHeaders);
  });
}

function followRedirectChainInner(url, extraHeaders) {

  var headers = Object.assign({}, FULL_HEADERS, extraHeaders || {});

  // Task 340 (run-12 ③): BOTH rungs below are now MANUAL guarded walks. The
  // old curl rung (-I -L) dialed every intermediate hop with zero policy and
  // validated only locations[last]; the old plain-fetch fallback had NO
  // timeout, NO DNS step, and a hardcoded 2-hop ceiling that returned an
  // unchecked deeper Location. The recorded bar is assertPublicProbeHop per
  // hop, MAX_HOPS 10: every hop (entry AND each redirect target) is
  // name+DNS-checked BEFORE its socket. Resolved value semantics preserved:
  // the URL whose probe came back without a Location — exactly what
  // locations[last] was in the -I -L output.
  if (curlAvailable()) {
    var headArgs = [
      "-A", headers["User-Agent"],
      "-sS", "--max-time", "15", "-I",
      "--proto", "=http,https", "--proto-redir", "=http,https",
      "--"
    ];
    if (headers["Referer"]) headArgs.push("-H", "Referer: " + headers["Referer"]); // BEFORE -- (post-URL args become URL operands — the argv-order class)
    var headWalk = function (current, hop) {
      return guardedProbe.assertPublicProbeHop(current).then(function (parsed) {
        current = parsed.href;
        return new Promise(function (resolve, reject) {
          execFile("curl", headArgs.concat([current]), {
            encoding: "utf8",
            maxBuffer: 1024 * 1024,
            timeout: 20000,
            windowsHide: true
          }, function (err, stdout) {
            if (err) { reject(new Error("curl redirect failed: " + err.message)); return; }
            var locMatch = String(stdout || "").match(/^location:\s*(.*)$/mi);
            if (!locMatch) {
              // no Location — this hop is where the chain landed
              resolve(current);
              return;
            }
            if (hop + 1 >= MAX_HOPS) { reject(egressPrivateErr("redirect budget exhausted")); return; }
            var next;
            try { next = new URL(locMatch[1].trim(), current); } catch (e) { reject(egressPrivateErr("unparseable redirect Location")); return; }
            headWalk(next.href, hop + 1).then(resolve, reject); // next hop policy-checked inside headWalk
          });
        });
      });
    };
    return headWalk(url, 0);
  }

  // Fallback: plain fetch with a guarded manual walk (undici CAN take the
  // dispatcher — but redirect:'manual' gives us per-hop policy at the
  // application layer here; the walk IS the policy).
  var fetchWalk = function (current, hop) {
    return guardedProbe.assertPublicProbeHop(current).then(function (parsed) {
      return fetch(parsed.href, {
        headers: headers,
        redirect: "manual",
        signal: AbortSignal.timeout(20000),
      });
    }).then(function (res) {
      var loc = res.headers.get("location");
      try { res.body?.cancel().catch(function(){}); } catch (e2) {}
      if (!loc) return res.url || current; // landed — no Location
      if (hop + 1 >= MAX_HOPS) throw egressPrivateErr("redirect budget exhausted");
      var next;
      try { next = new URL(String(loc), current); } catch (e) { throw egressPrivateErr("unparseable redirect Location"); }
      return fetchWalk(next.href, hop + 1); // next hop policy-checked inside fetchWalk
    });
  };
  return fetchWalk(url, 0);
}

// ===== HUBCLOUD RESOLUTION =====

// Resolve a hubcloud.*/drive/<id> URL to a direct Google Drive download URL.
// Chain: hubcloud.* → gamerxyt.com → <subdomain>.hubcloud.cx → workers.dev → dl.php?link=<gdrive>
// Supported subdomains: pixel., gpdl., gpdl2., and any other *.hubcloud.cx
//
// CACHING: results are cached by canonical (query-stripped) URL for HUBCLOUD_CACHE_TTL.
// SECURITY: dead hosts are skipped; URL validation at every hop.
function resolveHubcloudUrl(hubcloudUrl) {
  // SECURITY: validate URL
  if (!isSafeUrl(hubcloudUrl)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(hubcloudUrl).slice(0, 80)));
  }

  // SECURITY: skip dead hosts (e.g. hubcloud.ink, hubcloud.co)
  try {
    var parsed = new URL(hubcloudUrl);
    if (isDeadHost(parsed.hostname)) {
      return Promise.reject(new Error("Dead HubCloud host: " + parsed.hostname));
    }
  } catch (e) {
    return Promise.reject(new Error("Invalid URL: " + String(hubcloudUrl).slice(0, 80)));
  }

  // CACHING: check cache first (Task 341: family-tagged — hubcloud)
  var cacheKey = stripQueryParams(hubcloudUrl);
  var cached = getCached(cacheKey, POLICY_HUBCLOUD);
  if (cached) {
    return Promise.resolve(cached);
  }

  var gamerxytUrl = null;
  var hubcloudCdnUrl = null;

  return fetchText(hubcloudUrl)
    .then(function (html) {
      // Extract the gamerxyt URL from `var url = '...'`
      var match = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
      if (!match) throw new Error("No gamerxyt URL found in hubcloud page");
      gamerxytUrl = match[1];
      // SECURITY: validate gamerxyt URL
      if (!isSafeUrl(gamerxytUrl)) throw new Error("Unsafe gamerxyt URL: " + gamerxytUrl.slice(0, 80));
      return fetchText(gamerxytUrl, { Referer: "https://hubcloud.cx/" });
    })
    .then(function (gamerxytHtml) {
      // Extract ANY hubcloud CDN-subdomain URL. Task 64: the CDN host moved
      // from pixel.hubcloud.cx to pixel.hubcloud.ist (any *.hubcloud.<tld>
      // subdomain now occurs) — the old .cx-only regex missed every card.
      var match = gamerxytHtml.match(/https:\/\/[a-z0-9]+\.hubcloud\.[a-z]+(?:\.[a-z]+)?\/\?id=[^"'\s]+/);
      if (!match) throw new Error("No hubcloud CDN URL found");
      hubcloudCdnUrl = match[0].replace(/&amp;/g, "&");
      // SECURITY: validate CDN URL
      if (!isSafeUrl(hubcloudCdnUrl)) throw new Error("Unsafe CDN URL: " + hubcloudCdnUrl.slice(0, 80));
      // Follow hubcloud.<tld> → workers.dev → dl.php?link=<gdrive>
      return followRedirectChain(hubcloudCdnUrl, { Referer: "https://gamerxyt.com/" });
    })
    .then(function (finalUrl) {
      // The final URL should be dl.php?link=<googleusercontent_url>
      // Extract the googleusercontent URL from the link= parameter
      var match = finalUrl.match(/link=(https:\/\/video-downloads\.googleusercontent\.com\/[^&]+)/);
      if (!match) throw new Error("No googleusercontent URL in redirect chain");
      var gdriveUrl = match[1];
      // SECURITY: final sanity check — must be a googleusercontent URL
      if (!isSafeUrl(gdriveUrl) || gdriveUrl.indexOf("googleusercontent.com") === -1) {
        throw new Error("Final URL is not a googleusercontent URL: " + gdriveUrl.slice(0, 80));
      }
      // CACHING: store resolved URL (Task 341: family-tagged — hubcloud)
      setCached(cacheKey, gdriveUrl, POLICY_HUBCLOUD);
      return gdriveUrl;
    });
}

// ===== HUBCDN RESOLUTION (base64 decode) =====

// Resolve a hubcdn.sbs/file/<id> URL to a direct Google Drive download URL.
// Chain: hubcdn.sbs → extract `var reurl` → base64 decode → extract GDrive URL
function resolveHubcdnUrl(hubcdnUrl) {
  // SECURITY: validate URL
  if (!isSafeUrl(hubcdnUrl)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(hubcdnUrl).slice(0, 80)));
  }

  // CACHING: check cache first (Task 341: family-tagged — hubcdn)
  var cacheKey = stripQueryParams(hubcdnUrl);
  var cached = getCached(cacheKey, POLICY_HUBCDN);
  if (cached) {
    return Promise.resolve(cached);
  }

  return fetchText(hubcdnUrl)
    .then(function (html) {
      var match = html.match(/var\s+reurl\s*=\s*["']([^"']+)["']/);
      if (!match) throw new Error("No reurl found in hubcdn page");
      var reurl = match[1];

      // Extract base64 from ?r= parameter
      var b64Match = reurl.match(/\?r=([A-Za-z0-9+/=]+)/);
      if (!b64Match) throw new Error("No base64 in reurl");
      var decoded = Buffer.from(b64Match[1], "base64").toString("utf8");

      // Extract the googleusercontent URL from link= parameter
      var gucMatch = decoded.match(/link=(https:\/\/video-downloads\.googleusercontent\.com\/[^&]+)/);
      if (!gucMatch) throw new Error("No googleusercontent URL in decoded hubcdn URL");
      var gdriveUrl = gucMatch[1];

      // SECURITY: final sanity check
      if (!isSafeUrl(gdriveUrl)) {
        throw new Error("Decoded URL is not safe: " + gdriveUrl.slice(0, 80));
      }

      // CACHING: store resolved URL (Task 341: family-tagged — hubcdn)
      setCached(cacheKey, gdriveUrl, POLICY_HUBCDN);
      return gdriveUrl;
    });
}

// ===== LINK PROTECTOR RESOLUTION =====

// Fetch a link protector page (gyanigurus.online, hindifire.store, magiclinks.lol)
// and find a hubcloud.* OR hubdrive.* link.
//
// Returns { type: 'hubcloud'|'hubdrive', url: '<resolvedUrl>' }.
// The OLD ESM HubExtractor.findHubCloudUrl() looked for hubdrive links on
// gyanigurus pages (gyanigurus → hubdrive → hubcloud). The new code also
// supports direct hubcloud links on protector pages.
function resolveLinkProtectorUrl(protectorUrl) {
  // SECURITY: validate URL
  if (!isSafeUrl(protectorUrl)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(protectorUrl).slice(0, 80)));
  }

  return fetchText(protectorUrl)
    .then(function (html) {
      // Try hubcloud.* links first (hubcloud.cx, hubcloud.foo, hubcloud.ist, etc.)
      var hubcloudMatch = html.match(/https:\/\/hubcloud\.[a-z]+\/drive\/[a-zA-Z0-9_]+/);
      if (hubcloudMatch) {
        var hubcloudUrl = hubcloudMatch[0];
        // SECURITY: skip dead hosts found on protector page
        try {
          var parsed = new URL(hubcloudUrl);
          if (isDeadHost(parsed.hostname)) {
            // Don't throw — fall through to try hubdrive links
          } else {
            return { type: "hubcloud", url: hubcloudUrl };
          }
        } catch (e) { /* URL parse failed — fall through */ }
      }

      // Fall back to hubdrive.* links (e.g. hubdrive.tips/file/<id>)
      var hubdriveMatch = html.match(/https:\/\/hubdrive\.[a-z]+\/file\/[a-zA-Z0-9_-]+/);
      if (hubdriveMatch) {
        return { type: "hubdrive", url: hubdriveMatch[0] };
      }

      throw new Error("No hubcloud or hubdrive link found on protector page");
    });
}

// Full resolution: link protector → hubcloud/hubdrive → googleusercontent
function resolveFromLinkProtector(protectorUrl) {
  return resolveLinkProtectorUrl(protectorUrl)
    .then(function (result) {
      if (result.type === "hubdrive") {
        return resolveHubDriveUrl(result.url);
      }
      return resolveHubcloudUrl(result.url);
    });
}

// ===== PIXELDRAIN RESOLUTION =====

// Resolve a pixeldrain.com/u/<id> URL to a direct download URL.
function resolvePixeldrainUrl(pixeldrainUrl) {
  var idMatch = pixeldrainUrl.match(/pixeldrain\.(?:com|dev)\/(?:u|l)\/([a-zA-Z0-9]+)/);
  if (!idMatch) throw new Error("Not a pixeldrain URL");
  var fileId = idMatch[1];
  // Pixeldrain direct download: https://pixeldrain.com/api/file/<id>
  return Promise.resolve("https://pixeldrain.com/api/file/" + fileId);
}

// ===== HUBDRIVE RESOLUTION (ported from ESM HubExtractor) =====

// Resolve a hubdrive.*/file/<id> URL to a direct Google Drive download URL.
//
// HubDrive pages expose the download URL via an AJAX endpoint:
//   POST https://hubdrive.tips/ajax.php?ajax=download
//   body: id=<fileId>
//   response: { code: "200", file: "<downloadUrl>" }
//
// The download URL is usually a hubcloud.*/drive/<id> URL that goes through
// the hubcloud chain (gamerxyt → pixel.hubcloud.cx → workers.dev → gdrive).
//
// FALLBACK: If the AJAX endpoint fails (file deleted, login required),
// try scraping the page for direct hubcloud links (older HubDrive layout).
//
// CACHING: results cached by canonical hubdrive URL.
// SECURITY: URL validated, dead hosts skipped.
// Task 340 (run-12 ⑥ hub_extractor.hubdrive-ajax-unbounded-recursion): the
// AJAX parser recursed into resolveHubDriveUrl for hubdrive-shaped file URLs
// with NO depth/visited guard — the run-12 fixture drove a 300-deep cycle in
// 12ms (bar 10), measured a V8 OOM (128MB ~2.0s) with heartbeat starvation,
// and Promise.race abandonment cannot cancel the loop (POSTs continued
// 223→1086). The guard: a shared visited-set (canonical cache key) + a depth
// cap, threaded through the AJAX parse cycle; breach rejects fail-closed and
// every caller already maps rejection → null (page-scrape fallback / honest
// zero).
var HUBDRIVE_MAX_DEPTH = 10;
function resolveHubDriveUrl(hubdriveUrl, _ctx) {
  // SECURITY: validate URL
  if (!isSafeUrl(hubdriveUrl)) {
    return Promise.reject(new Error("Unsafe URL blocked: " + String(hubdriveUrl).slice(0, 80)));
  }

  // Must match hubdrive.* pattern
  if (!HUBDRIVE_HOST_PATTERN.test(hubdriveUrl)) {
    return Promise.reject(new Error("Not a hubdrive URL: " + String(hubdriveUrl).slice(0, 80)));
  }

  // CACHING: check cache first (a legit cached result still wins — the guard
  // below only bounds the RECURSIVE cycle, which never produces cache hits:
  // writes are success-only)
  var cacheKey = stripQueryParams(hubdriveUrl);
  var cached = getCached(cacheKey, POLICY_HUBDRIVE);
  if (cached) {
    return Promise.resolve(cached);
  }

  // Task 340 (run-12 ⑥): recursion guard — depth cap + visited-set.
  var ctx = _ctx || { depth: 0, visited: new Set() };
  if (ctx.depth > HUBDRIVE_MAX_DEPTH) {
    return Promise.reject(new Error("HubDrive recursion depth exceeded (" + ctx.depth + ")"));
  }
  if (ctx.visited.has(cacheKey)) {
    return Promise.reject(new Error("HubDrive recursion cycle detected: " + cacheKey.slice(0, 80)));
  }
  ctx.visited.add(cacheKey);

  // Extract file ID from URL: /file/<id>
  var idMatch = hubdriveUrl.match(/\/file\/([a-zA-Z0-9_-]+)/);
  if (!idMatch) {
    return Promise.reject(new Error("Could not extract file ID from hubdrive URL: " + hubdriveUrl.slice(0, 80)));
  }
  var fileId = idMatch[1];

  // Step 1: Try AJAX endpoint (the proper way — used by myDownload() in neodrive JS)
  return _resolveHubDriveViaAjax(hubdriveUrl, fileId, ctx)
    .then(function (gdriveUrl) {
      if (gdriveUrl) {
        setCached(cacheKey, gdriveUrl, POLICY_HUBDRIVE);
        return gdriveUrl;
      }
      // AJAX failed — fall back to page scraping
      return _resolveHubDriveViaPageScrape(hubdriveUrl);
    })
    .then(function (gdriveUrl) {
      if (gdriveUrl) {
        setCached(cacheKey, gdriveUrl, POLICY_HUBDRIVE);
        return gdriveUrl;
      }
      throw new Error("HubDrive file not found or expired: " + hubdriveUrl.slice(0, 80));
    });
}

// Internal: resolve via AJAX endpoint (POST /ajax.php?ajax=download)
function _resolveHubDriveViaAjax(hubdriveUrl, fileId, ctx) {
  var { execFile } = require("child_process");

  // Try got-scraping first (Chrome TLS bypass for CF)
  var gs = getGsHelper();
  if (gs && gs.httpGet) {
    // got-scraping doesn't expose a POST helper directly — use the underlying
    // gotScraping function via dynamic import. We use plain fetch as fallback.
    return _postViaFetch(HUBDRIVE_AJAX_URL, "id=" + fileId, hubdriveUrl)
      .then(function (body) {
        return _parseHubDriveAjaxResponse(body, ctx);
      })
      .catch(function () { return null; });
  }

  // Fallback: plain fetch POST
  return _postViaFetch(HUBDRIVE_AJAX_URL, "id=" + fileId, hubdriveUrl)
    .then(function (body) {
      return _parseHubDriveAjaxResponse(body, ctx);
    })
    .catch(function () { return null; });
}

// Internal: POST form data via fetch() with proper headers
function _postViaFetch(url, body, referer) {
  var headers = Object.assign({}, FULL_HEADERS, {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-Requested-With": "XMLHttpRequest",
    "Accept": "application/json, text/javascript, */*; q=0.01",
  });
  if (referer) headers["Referer"] = referer;

  // Task 340 (run-12 ③): this rung had ZERO egress steps. guardedProbeFetch
  // now owns the full chain (entry + DNS + per-hop connect dispatcher +
  // final hop). redirect:'manual': a 3xx from the AJAX endpoint is not
  // followed — its body fails JSON.parse → null → the verified-HOLDING
  // page-scrape fallback.
  return guardedProbe.guardedProbeFetch(url, {
    method: "POST",
    headers: headers,
    body: body,
    redirect: "manual",
    // Task 189: same no-timeout hole as fetchViaPlainFetch — the HubDrive
    // AJAX POST is the ONLY implementation of that resolution step (the
    // "got-scraping first" comment notwithstanding) and hung for minutes on
    // stalled upstreams. 20s cap, body cancelled on failure paths.
    signal: AbortSignal.timeout(20000),
  }).then(function (res) {
    if (!res.ok) { try { res.body?.cancel().catch(function(){}); } catch (e2) {} }
    // Task 340 (run-12 ④): bounded read (was res.text() uncapped) — the
    // AJAX reply is a tiny JSON; 1MB is generous. boundedProbeText never
    // throws for body reasons; '' parses to null downstream (honest).
    return guardedProbe.boundedProbeText(res, 1024 * 1024);
  });
}

// Internal: parse HubDrive AJAX response
// Expected: { code: "200", file: "<url>" } where <url> may be:
//   - https://hubcloud.*/drive/<id>  → delegate to resolveHubcloudUrl
//   - https://video-downloads.googleusercontent.com/...  → return as-is
function _parseHubDriveAjaxResponse(body, ctx) {
  if (!body) return null;
  ctx = ctx || { depth: 0, visited: new Set() };
  try {
    var data = JSON.parse(body);
    if (String(data.code) !== "200" || !data.file) return null;
    var fileUrl = String(data.file);

    // SECURITY: validate the returned URL
    if (!isSafeUrl(fileUrl)) return null;

    // Task 340 (run-12 ⑦): ANCHORED host pin. The old check was an
    // UNANCHORED substring — `https://video-downloads.googleusercontent.com.evil.tld/a`
    // and `https://public.tld/?u=video-downloads.googleusercontent.com/x`
    // both matched and were adopted as-is (run-12 finding ⑦; zero live
    // paths today — nxsha classify :354 pre-filters marker-bearing URLs —
    // but the pin closes the latent class at the documented boundary).
    // Hostname EQUALITY only; non-matching shapes fall through to the
    // family branches below and fail closed at the unknown-family gate.
    try {
      var gu = new URL(fileUrl);
      if (gu.hostname === "video-downloads.googleusercontent.com") {
        return fileUrl;
      }
    } catch (e) { /* unparseable — fall through */ }

    // If it's a hubcloud.* URL, resolve through hubcloud chain
    if (fileUrl.match(/https:\/\/hubcloud\.[a-z]+\/drive\//)) {
      // SECURITY: skip dead hubcloud hosts
      try {
        var parsed = new URL(fileUrl);
        if (isDeadHost(parsed.hostname)) return null;
      } catch (e) { /* fall through */ }

      // Delegate to hubcloud resolver (returns googleusercontent URL)
      return resolveHubcloudUrl(fileUrl).catch(function () { return null; });
    }

    // If it's another hubdrive URL (rare), recurse — Task 340 (run-12 ⑥):
    // depth+1 + the SHARED visited-set (resolveHubDriveUrl applies the
    // guard; a cycle or >HUBDRIVE_MAX_DEPTH rejects → null, fail-closed).
    if (HUBDRIVE_HOST_PATTERN.test(fileUrl)) {
      return resolveHubDriveUrl(fileUrl, { depth: ctx.depth + 1, visited: ctx.visited }).catch(function () { return null; });
    }

    // Task 340 (run-12 ⑤): unknown URL family now FAILS CLOSED to null —
    // the old "return as-is (best effort)" adopted ANY public URL the AJAX
    // reply named, cached it for 90s (+5min poison persistence via the
    // consumer's own cache), and shipped it with no family re-pin. null
    // falls back to the verified-HOLDING page-scrape branch instead.
    return null;
  } catch (e) {
    return null;
  }
}

// Internal: fallback — scrape hubdrive page for direct hubcloud links
// (older HubDrive layout used <a> tags with hubcloud hrefs)
function _resolveHubDriveViaPageScrape(hubdriveUrl) {
  return fetchText(hubdriveUrl, { Referer: hubdriveUrl })
    .then(function (html) {
      if (!cheerio) return null;
      var $ = cheerio.load(html);

      // Look for <a> tags containing "HubCloud" text (old ESM HubExtractor pattern)
      var hubCloudUrl = null;
      $("a").each(function () {
        if (hubCloudUrl) return;
        var href = $(this).attr("href") || "";
        var text = $(this).text().trim();
        if (text.toLowerCase().indexOf("hubcloud") !== -1 ||
            href.match(/hubcloud\.[a-z]+\/drive\//)) {
          try {
            var parsed = new URL(href);
            // SECURITY: skip dead hosts
            if (isDeadHost(parsed.hostname)) return;
            hubCloudUrl = parsed.href;
          } catch (e) { /* invalid URL */ }
        }
      });

      if (!hubCloudUrl) return null;
      return resolveHubcloudUrl(hubCloudUrl).catch(function () { return null; });
    })
    .catch(function () { return null; });
}

// ===== MASTER RESOLVER =====

// Given any download URL, detect its type and resolve to a direct download URL.
// Returns null if the URL type is not supported.
//
// CACHING: all resolvers use the shared resolutionCache. SECURITY: dead hosts
// and unsafe URLs are rejected at every hop.
function resolveDownloadUrl(url) {
  // SECURITY: validate URL first
  if (!isSafeUrl(url)) {
    return Promise.resolve(null);
  }

  // Hubcloud chain
  if (url.match(/https:\/\/hubcloud\.[a-z]+\/drive\//)) {
    // SECURITY: skip dead hubcloud hosts
    try {
      var parsed = new URL(url);
      if (isDeadHost(parsed.hostname)) return Promise.resolve(null);
    } catch (e) { /* fall through */ }

    return resolveHubcloudUrl(url).catch(function () { return null; });
  }

  // Hubcdn chain (base64 decode)
  if (url.indexOf("hubcdn.sbs") !== -1) {
    return resolveHubcdnUrl(url).catch(function () { return null; });
  }

  // Hubdrive chain (hubdrive.*/file/<id> → AJAX → hubcloud → googleusercontent)
  // Ported from old ESM HubExtractor.extractViaHubCloud
  if (HUBDRIVE_HOST_PATTERN.test(url)) {
    return resolveHubDriveUrl(url).catch(function () { return null; });
  }

  // Link protector → hubcloud OR hubdrive → googleusercontent
  if (url.match(/gyanigurus\.online|hindifire\.store|magiclinks\.lol/)) {
    return resolveFromLinkProtector(url).catch(function () { return null; });
  }

  // Pixeldrain
  if (url.match(/pixeldrain\.(com|dev)\/[ul]\//)) {
    return resolvePixeldrainUrl(url).catch(function () { return null; });
  }

  // Already a direct googleusercontent URL — Task 340 (run-12 ⑧): ANCHORED
  // host pin at the master dispatch too (independent sink of the same
  // substring family; zero live paths today, latent at the documented
  // module boundary). Hostname equality; everything else falls to the
  // unknown-URL null below.
  try {
    var du = new URL(url);
    if (du.hostname === "video-downloads.googleusercontent.com") {
      return Promise.resolve(url);
    }
  } catch (e) { /* fall through */ }

  // Unknown URL type
  return Promise.resolve(null);
}

// ===== LAZY EXTRACTION (ported from ESM HubExtractor.lazyExtract = true) =====

// LAZY_EXTRACT flag mirrors the ESM HubExtractor class's lazyExtract property.
// When true (the default), lazyResolveDownloadUrl() returns a thenable that
// DEFERS the actual fetch until the first .then() / .catch() / await call.
//
// This avoids wasting network requests when the result is never consumed.
// For example, if Stremio filters out a stream before playing it (because
// the user picked a different stream), the lazy promise never starts work.
//
// Usage:
//   var lazy = he.lazyResolveDownloadUrl(url);  // no fetch yet
//   // ... other work ...
//   var result = await lazy;                    // fetch starts here
//
// Or with .then():
//   he.lazyResolveDownloadUrl(url).then(function(gdriveUrl) { ... });
//
// The lazy thenable implements the Promise A+ protocol minimally:
//   - .then(onFulfilled, onRejected) → starts work (once) + chains
//   - .catch(onRejected) → alias for .then(undefined, onRejected)
//   - Awaiting via for-await also works (Symbol.toStringTag = 'Promise')
function lazyResolveDownloadUrl(url) {
  var started = false;
  var promise = null;

  function start() {
    if (!started) {
      started = true;
      promise = resolveDownloadUrl(url);
    }
    return promise;
  }

  var lazyThenable = {
    // Marker for introspection — matches ESM HubExtractor.lazyExtract flag
    isLazy: true,
    // Allow `await lazyThenable` to work (Node requires this tag)
    // Note: real Promises have this set automatically; for plain objects,
    // setting it lets `await` treat it as a thenable.
    then: function (onFulfilled, onRejected) {
      return start().then(onFulfilled, onRejected);
    },
    catch: function (onRejected) {
      return start().catch(onRejected);
    },
    finally: function (onFinally) {
      return start().finally(onFinally);
    },
  };

  // Tag for `await` interop — makes Node treat it as a thenable
  Object.defineProperty(lazyThenable, Symbol.toStringTag, {
    value: "Promise",
    configurable: true,
  });

  return lazyThenable;
}

// Lazy variant for hubcloud URLs specifically (used by moviesdrive.cjs
// when it wants to defer resolution of multiple hubcloud links in parallel)
function lazyResolveHubcloudUrl(url) {
  var started = false;
  var promise = null;

  function start() {
    if (!started) {
      started = true;
      promise = resolveHubcloudUrl(url);
    }
    return promise;
  }

  var lazyThenable = {
    isLazy: true,
    then: function (onFulfilled, onRejected) {
      return start().then(onFulfilled, onRejected);
    },
    catch: function (onRejected) {
      return start().catch(onRejected);
    },
    finally: function (onFinally) {
      return start().finally(onFinally);
    },
  };
  Object.defineProperty(lazyThenable, Symbol.toStringTag, {
    value: "Promise",
    configurable: true,
  });
  return lazyThenable;
}

// Lazy variant for hubdrive URLs
function lazyResolveHubDriveUrl(url) {
  var started = false;
  var promise = null;

  function start() {
    if (!started) {
      started = true;
      promise = resolveHubDriveUrl(url);
    }
    return promise;
  }

  var lazyThenable = {
    isLazy: true,
    then: function (onFulfilled, onRejected) {
      return start().then(onFulfilled, onRejected);
    },
    catch: function (onRejected) {
      return start().catch(onRejected);
    },
    finally: function (onFinally) {
      return start().finally(onFinally);
    },
  };
  Object.defineProperty(lazyThenable, Symbol.toStringTag, {
    value: "Promise",
    configurable: true,
  });
  return lazyThenable;
}

// ===== BATCH RESOLVER =====

// Resolve multiple download URLs in parallel (with concurrency limit).
// Returns array of { url, gdriveUrl, error } objects.
function resolveBatch(urls, concurrency) {
  var limit = concurrency || 5;
  var results = new Array(urls.length);
  var cursor = 0;
  var active = 0;

  return new Promise(function (resolve) {
    var launch = function () {
      while (active < limit && cursor < urls.length) {
        var i = cursor++;
        active++;
        resolveDownloadUrl(urls[i])
          .then(function (gdriveUrl) {
            results[i] = { url: urls[i], gdriveUrl: gdriveUrl, error: null };
          })
          .catch(function (err) {
            results[i] = { url: urls[i], gdriveUrl: null, error: err.message };
          })
          .then(function () {
            active--;
            if (cursor >= urls.length && active === 0) {
              resolve(results);
            } else {
              launch();
            }
          });
      }
    };
    launch();
  });
}

module.exports = {
  // Core resolvers (API preserved for hdhub4u.cjs + moviesdrive.cjs compatibility)
  resolveHubcloudUrl: resolveHubcloudUrl,
  resolveHubcdnUrl: resolveHubcdnUrl,
  resolveHubDriveUrl: resolveHubDriveUrl, // NEW — HubDrive support
  resolveLinkProtectorUrl: resolveLinkProtectorUrl,
  resolveFromLinkProtector: resolveFromLinkProtector,
  resolvePixeldrainUrl: resolvePixeldrainUrl,
  resolveDownloadUrl: resolveDownloadUrl,
  resolveBatch: resolveBatch,

  // Lazy extraction (ported from ESM HubExtractor.lazyExtract = true)
  // Returns a thenable that defers work until awaited — saves network
  // requests when the result is never consumed.
  lazyResolveDownloadUrl: lazyResolveDownloadUrl, // NEW — lazy master resolver
  lazyResolveHubcloudUrl: lazyResolveHubcloudUrl, // NEW — lazy hubcloud resolver
  lazyResolveHubDriveUrl: lazyResolveHubDriveUrl, // NEW — lazy hubdrive resolver
  LAZY_EXTRACT: LAZY_EXTRACT, // NEW — flag mirrors ESM HubExtractor.lazyExtract

  // HTTP utilities (for scrapers that need custom fetch logic)
  fetchText: fetchText,
  followRedirectChain: followRedirectChain,

  // Metadata extraction (ported from ESM HubExtractor)
  extractMetadata: extractMetadata,
  findCountryCodes: findCountryCodes,
  findHeight: findHeight,
  parseBytes: parseBytes,

  // Caching / Dedup (ported from ESM HubExtractor)
  // Exposed so scrapers can pre-populate the cache or inspect it.
  resolutionCache: resolutionCache,
  stripQueryParams: stripQueryParams,
  getCached: getCached,
  setCached: setCached,
  // Task 341: resolver-family policy tags (additive) — the cache contract
  // requires a matching tag on read; see getCached/setCached.
  POLICY_HUBCLOUD: POLICY_HUBCLOUD,
  POLICY_HUBCDN: POLICY_HUBCDN,
  POLICY_HUBDRIVE: POLICY_HUBDRIVE,
  evictExpired: evictExpired,
  HUBCLOUD_CACHE_TTL: HUBCLOUD_CACHE_TTL,
  DEFAULT_EVICTION_THRESHOLD: DEFAULT_EVICTION_THRESHOLD,

  // Security (ported from ESM HubExtractor)
  DEAD_HUBCLOUD_HOSTS: DEAD_HUBCLOUD_HOSTS,
  HUB_HOST_PATTERN: HUB_HOST_PATTERN,
  HUBDRIVE_HOST_PATTERN: HUBDRIVE_HOST_PATTERN, // NEW — HubDrive host pattern
  HUBDRIVE_AJAX_URL: HUBDRIVE_AJAX_URL, // NEW — HubDrive AJAX endpoint
  isDeadHost: isDeadHost,
  isPrivateUrl: isPrivateUrl,
  isSafeUrl: isSafeUrl,

  // Task 340 fixtures seam (additive — the scraper API above is preserved
  // byte-for-byte): internal rungs for offline fixture verification only.
  _internals: {
    _parseHubDriveAjaxResponse: _parseHubDriveAjaxResponse,
    HUBDRIVE_MAX_DEPTH: HUBDRIVE_MAX_DEPTH,
  },

  // Constants
  USER_AGENT: USER_AGENT,
  FULL_HEADERS: FULL_HEADERS
};
