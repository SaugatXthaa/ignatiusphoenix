// Shared got-scraping loader. got-scraping is ESM-only, so we use
// dynamic import() to load it from CommonJS. The loaded function is
// cached so subsequent calls are fast.

var _cached = null;
var _loading = null;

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

// Convenience: fetch a URL with got-scraping, falling back to plain fetch.
function httpGet(url, options) {
  options = options || {};
  var headers = options.headers || {};
  return loadGotScraping().then(function (gs) {
    if (gs) {
      return gs({
        url: url,
        headers: headers,
        body: options.body,
        method: options.method || "GET",
        timeout: { request: options.timeout || 20000 },
        retry: { limit: 1 },
        headerGeneratorOptions: options.headerGeneratorOptions || {
          browsers: ["chrome"],
          devices: ["desktop"],
          operatingSystems: ["windows"]
        }
      }).then(function (response) {
        // run-6 fix: expose the EFFECTIVE (post-redirect) URL so call sites
        // can run the final-hop egress policy on what got ACTUALLY fetched
        // (the same contract boundedGotBuffer has; mapple pattern).
        if (typeof options.onResponse === "function") options.onResponse(response && response.url);
        return response.body || "";
      });
    }
    // Fallback: plain fetch
    return fetch(url, {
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
