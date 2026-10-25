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
// r14 wave-2 (R14-06, confirmed lead: got_scraping_helper caps): the guard
// chain above bounded the DIALS but not the BODIES — the got branch resolved
// got's BUFFERED response.body and the plain-fetch fallback res.text()ed the
// whole body, both with no byte cap (the run-10 'uncapped-got' class alive in
// the shared helper every consumer inherits). Both rungs now read through the
// shared bounded readers (boundedGotBuffer / boundedProbeText) at the 12MB
// FETCHER_BODY_CAP parity bar — over-cap reads are destroyed in-flight and
// throw EGRESS_PAYLOAD_TOO_LARGE (fail-closed; consumers already map generic
// rejections to their own honest verdicts).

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
          // R14-06: bounded hop dial — got.stream counting-destroyer (12MB
          // parity), got-response-shaped {statusCode, headers, body, url} so
          // the walk logic below is unchanged. Redirect hops read a tiny 3xx
          // body; the FINAL hop's body is destroyed in-flight past the cap.
          var br = require("../utils/bounded-read.cjs");
          return br.boundedGotBuffer(current, {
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
            var rb = response && response.body;
            return rb == null ? "" : (Buffer.isBuffer(rb) ? rb.toString("utf8") : String(rb));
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
      // R14-06: bounded read at the 12MB parity bar (was uncapped res.text()).
      return g.boundedProbeText(res, 12 * 1024 * 1024).then(function (t) {
        if (t === null) {
          var tooBig = new Error("EGRESS_PAYLOAD_TOO_LARGE: fallback body exceeded the 12MB cap for " + url);
          tooBig.code = "EGRESS_PAYLOAD_TOO_LARGE";
          throw tooBig;
        }
        return t;
      });
    });
  });
}

module.exports = { loadGotScraping: loadGotScraping, httpGet: httpGet };
