// Shared got-scraping loader. got-scraping is ESM-only, so we use
// dynamic import() to load it from CommonJS. The loaded function is
// cached so subsequent calls are fast.
//
// Task 338 (security audit run-11, confirmed-medium got_scraping_helper
// enforces nothing): the helper previously shipped ZERO egress policy —
// httpGet dialed whatever URL it was handed, got followed redirects with no
// per-hop check, and the only "guard" was the OPT-IN onResponse callback
// (a post-connect notify that call sites may or may not wire up — the
// run-11 record calls the opt-in regression STRUCTURAL). The guard now
// lives HERE, central: every consumer inherits it without any call-site
// change —
//   - toonworld4all.cjs (4 rungs), hub_extractor.cjs:396 (got strategy of
//     fetchText; its curl/plain rungs were already guarded by run-6),
//   - katdrama.cjs / animecube.cjs (their onResponse final-hop checks stay —
//     now redundant-but-harmless belt-and-braces on top of the walk).
// Policy chain per request (guardedProbe parity shape):
//   1. entry URL policy — http(s) + public hostname (assertPublicProbeEntry)
//   2. per hop          — name policy + resolve-and-refuse DNS
//     (assertPublicProbeHop) on a MANUAL redirect walk — got-scraping cannot
//     take the undici dispatcher (Task-335 no-playback-transport doctrine),
//     so the walk checks every hop before it dials (10 hops = got's old
//     default maxRedirects, zero honest-path change);
//   3. fallback branch  — plain fetch CAN take the dispatcher, so it rides
//     guardedProbeFetch (full chain incl. connect-time + final-hop).
// Refusals throw err.code = 'EGRESS_PRIVATE'; consumers already map rejections
// to their own fail-closed verdicts (hub_extractor's fetchText falls to its
// guarded curl rung, which refuses the identical URL again — terminal).

var _cached = null;
var _loading = null;
var _egress = null;

function loadGotScraping() {
  if (_cached) return Promise.resolve(_cached);
  if (_loading) return _loading;
  _loading = import("got-scraping").then(function (mod) {
    _cached = mod.gotScraping || (mod.default && mod.default.gotScraping) || mod.default;
    _loading = null;
    return _cached;
  }).catch(function () {
    _cached = false;
    _loading = null;
    return false;
  });
  return _loading;
}

// Lazy guardedProbe load — keeps the helper cheap for consumers that only
// use loadGotScraping() (anisnatch), and never touches DNS at require time.
function egress() {
  if (!_egress) _egress = require("../utils/guardedProbe.cjs");
  return _egress;
}

var MAX_HOPS = 10; // got's old followRedirect default — zero honest-path change

// Convenience: fetch a URL with got-scraping, falling back to plain fetch.
// Returns the final body (string). Enforces the central egress policy chain.
// NOTE: the entry check runs INSIDE the promise chain — httpGet must always
// return a promise and reject (never throw synchronously): consumers chain
// .then/.catch on it (hub_extractor fetchText, katdrama, toonworld4all).
function httpGet(url, options) {
  options = options || {};
  var headers = options.headers || {};
  var g = egress();
  return loadGotScraping().then(function (gs) {
    // Entry policy FIRST (before any transport work): an unparseable or
    // non-public http(s) URL rejects with EGRESS_PRIVATE.
    var entry = g.assertPublicProbeEntry(String(url));
    var startUrl = entry.href;
    if (gs) {
      // Manual guarded walk: check each hop, then dial it.
      var current = startUrl;
      var method = options.method || "GET";
      var body = options.body;
      function walk(hop) {
        return g.assertPublicProbeHop(current).then(function (parsed) {
          current = parsed.href;
          return gs({
            url: current,
            headers: headers,
            body: body,
            method: method,
            timeout: { request: options.timeout || 20000 },
            retry: { limit: 1 },
            followRedirect: false, // the walk above owns redirect policy
            headerGeneratorOptions: options.headerGeneratorOptions || {
              browsers: ["chrome"],
              devices: ["desktop"],
              operatingSystems: ["windows"]
            }
          }).then(function (response) {
            var loc = response && response.headers && (response.headers.location || response.headers.Location);
            if (response.statusCode >= 300 && response.statusCode < 400 && loc) {
              if (hop >= MAX_HOPS) {
                var tooMany = new Error("EGRESS_PRIVATE: redirect budget exhausted");
                tooMany.code = "EGRESS_PRIVATE";
                throw tooMany;
              }
              var next;
              try { next = new URL(String(loc), current); } catch (e) {
                var badLoc = new Error("EGRESS_PRIVATE: unparseable redirect Location");
                badLoc.code = "EGRESS_PRIVATE";
                throw badLoc;
              }
              // Browser semantics: 301/302/303 → GET, body dropped; 307/308 keep both.
              if (!(response.statusCode === 307 || response.statusCode === 308)) {
                method = "GET";
                body = undefined;
              }
              current = next.href;
              return walk(hop + 1);
            }
            // run-6 contract preserved: expose the EFFECTIVE (final-hop) URL —
            // with the manual walk this is the hop the caller's onResponse
            // final-hop check already validated by construction.
            if (typeof options.onResponse === "function") options.onResponse(response && response.url);
            return response.body || "";
          });
        });
      }
      return walk(0);
    }
    // Fallback: plain fetch CAN take the guarded dispatcher — full chain
    // (entry + DNS + per-hop connect-time + final-hop) via guardedProbeFetch.
    return g.guardedProbeFetch(startUrl, {
      method: options.method || "GET",
      headers: headers,
      body: options.body,
      redirect: "follow",
      // Task 189: the got-scraping branch above caps at 20s — the fallback
      // must not be the only transport without a deadline.
      signal: AbortSignal.timeout(20000)
    }).then(function (res) {
      if (typeof options.onResponse === "function") options.onResponse(res && res.url); // run-6 fix
      if (!res.ok) { try { res.body?.cancel().catch(function(){}); } catch (e2) {} throw new Error("HTTP " + res.status + " for " + url); }
      return res.text();
    });
  });
}

module.exports = { loadGotScraping: loadGotScraping, httpGet: httpGet };
