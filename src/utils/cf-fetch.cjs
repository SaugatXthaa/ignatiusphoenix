// src/utils/cf-fetch.cjs — Cloudflare bypass via curl subprocess (guide §4.1)
//
// Why curl: Cloudflare JA3 TLS fingerprinting blocks Node.js's handshake with
// 403. curl's TLS fingerprint looks like a real browser and passes. The repo
// already uses got-scraping (Chrome TLS) everywhere — this module is the
// ESCAPE HATCH for hosts that still 403 got-scraping, and for sources being
// onboarded before their got-scraping headers are dialed in (the proven
// pattern is /reanime-proxy in src/index.js, now reusable).
//
// Usage (both ESM and CJS consumers):
//   import { fetchWithCurl, SHORT_UA } from '../utils/cf-fetch.cjs';   // ESM
//   const { fetchWithCurl, SHORT_UA } = require('../utils/cf-fetch.cjs'); // CJS
//
// Decision order when a site 403s (guide §4.4):
//   1. got-scraping (default — fast, pooled)      → try first
//   2. fetchWithCurl (this module)                → JA3-level blocks
//   3. SHORT_UA                                   → UA-based bot detection
//   4. Referer header matching the player domain  → CDN hotlink protection
//   5. No luck? The site runs a full CF challenge — find a CF-free API
//      subdomain instead (guide §4.4).

'use strict';

// Task 189: async execFile, NOT execFileSync — the sync form FREEZES the whole
// event loop for the full curl duration (up to maxTimeSec+15s), stalling every
// concurrent /stream, /proxy and in-flight segment fetch on the instance. The
// async form keeps the exact same subprocess/args/timeout semantics without
// the global stall (both call sites are async scrapers and await the promise).
const { execFile } = require('child_process');
// Task 291 (rules.md r87 owner-decision → SHIPPED): shared entry + final-hop
// egress policy for the curl consumers, adopting mapple's measured pattern.
const { isPrivateHost, isPublicHttpUrl, assertPublicDns } = require('./egress-guard.cjs');

// §4.2 — the FULL Chrome UA string is rejected as a bot by some CF sites;
// the truncated one passes. Use SHORT_UA for curl fetches unless the site
// provably needs the full string.
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/**
 * Build a curl argv for a GET (or HEAD) request. Exported for tests and for
 * callers that need to stream via spawn instead of buffering.
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {object} [opts.headers]   extra headers, e.g. { Referer: 'https://player.x/' }
 * @param {number} [opts.maxTimeSec] curl --max-time (transfer cap), default 30
 * @param {boolean} [opts.head]     HEAD request
 * @param {string} [opts.userAgent] default SHORT_UA
 * @param {string} [opts.outFile]   write body to file instead of stdout
 * @param {string[]} [opts.extraArgs] raw curl flags appended before the URL
 *                                   (e.g. ['-x', 'http://proxy:8080'] for
 *                                   NXSHA_PROXY outbound-proxy support —
 *                                   Task 112). Nothing else may use this to
 *                                   inject a second URL; callers are internal.
 * @returns {string[]} argv
 */
function curlArgsFor(url, opts = {}) {
  const { headers = {}, maxTimeSec = 30, head = false, userAgent = SHORT_UA, outFile, extraArgs = [] } = opts;
  // Task 265 (CF/security audit): pin protocols to http(s) — curl 8.14.1
  // MEASURED fetching file:// directly by default (and following redirects
  // to non-http schemes), so a semi-trusted upstream URL (scraper-derived)
  // could read local files or hit gopher SSRF through this helper. The `--`
  // end-of-options terminator stops a URL beginning with `-` from being
  // parsed as curl flags (it is always the LAST argv element).
  // Task 550 (audit-cf-run15 F1, confirmed-low cf-fetch-curl-url-globbing):
  // `-g` (--globoff) joins the base args — curl's default URL globbing expands
  // {} / [] in the URL into MULTIPLE dials AFTER the entry policy validated the
  // pre-expansion spelling (measured: one argv "file[1-2].mkv" dialed twice).
  // The URL is opaque data: exactly one dial to the exact policy-checked
  // spelling, whatever characters it carries. No consumer relies on globbing.
  const args = ['-sgL', '--max-time', String(maxTimeSec), '--compressed', '--proto', '=http,https', '--proto-redir', '=http,https', '-H', `User-Agent: ${userAgent}`];
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === 'user-agent') continue;
    // Task 394 (audit-cf-run1 defense-in-depth: cf-fetch-header-crlf): the
    // name/value ride a single argv element, so there is no shell to inject —
    // but an embedded CR/LF inside an upstream-derived value makes curl either
    // error out or emit a folded/injected header line. Strip control chars at
    // the ONE place every cf-fetch consumer passes through.
    const hk = String(k).replace(/[\r\n\0]+/g, '');
    const hv = String(v).replace(/[\r\n\0]+/g, ' ');
    args.push('-H', `${hk}: ${hv}`);
  }
  if (head) args.push('-I');
  if (outFile) args.push('-o', outFile);
  args.push(...extraArgs);
  args.push('--'); // Task 265: everything after `--` is a URL, never a flag
  args.push(url);
  return args;
}

/**
 * Fetch a URL through curl and return the raw body Buffer.
 * Throws with a short message on non-zero exit or empty body.
 *
 * @param {string} url
 * @param {object} [opts] curlArgsFor options plus:
 * @param {number} [opts.maxBufferMB] stdout cap (default 50 MB — segment-sized)
 * @param {number} [opts.timeoutMs]   hard kill timer (default maxTimeSec*1000 + 15s)
 * @returns {Promise<Buffer>}
 */
async function fetchWithCurl(url, opts = {}) {
  const { maxBufferMB = 50, timeoutMs, ...argOpts } = opts;
  const maxTimeSec = argOpts.maxTimeSec || 30;
  let body;
  try {
    body = await new Promise((resolve, reject) => {
      execFile('curl', curlArgsFor(url, argOpts), {
        encoding: 'buffer',
        maxBuffer: maxBufferMB * 1024 * 1024,
        timeout: timeoutMs || maxTimeSec * 1000 + 15000,
      }, (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout);
      });
    });
  } catch (e) {
    throw new Error(`curl failed: ${(e.message || String(e)).slice(0, 120)}`);
  }
  if (!body || body.length === 0) throw new Error('curl returned empty body');
  return body;
}


/**
 * Task 110: status-aware curl fetch — same subprocess as fetchWithCurl but
 * resolves { status, text } by appending curl's %{http_code} write-out.
 * Needed by scraper fallback ladders that must distinguish a real response
 * (200 JSON/HTML) from an upstream block page (403 challenge) WITHOUT
 * guessing from the body shape.
 *
 * @param {string} url
 * @param {object} [opts] same as fetchWithCurl
 * @returns {Promise<{status: number, text: string, bytes: Buffer}>}
 */
async function fetchWithCurlStatus(url, opts = {}) {
  const { maxBufferMB = 50, timeoutMs, reportEffectiveUrl = false, ...argOpts } = opts;
  const maxTimeSec = argOpts.maxTimeSec || 30;
  // Task 288 (audit cadence run-4): opt-in %{url_effective} in the SAME write-out
  // tail so callers that fetch upstream-controlled URLs through curl's redirect
  // following can run the shared final-hop policy (additive — the default tail
  // is byte-identical for every existing consumer).
  // LATENT-BUG FIX (Task 288): the write-out was appended to the argv AFTER
  // curlArgsFor's `--` URL terminator — curl parsed `-w` + the format string as
  // MORE URLs and exited 3 (URL malformed) on EVERY call since Task 110. The
  // ladder's failure was always absorbed by earlier rungs, so it stayed hidden.
  // The write-out now rides extraArgs, which curlArgsFor places BEFORE `--`.
  const writeOut = reportEffectiveUrl
    ? '\n__CURL_EFF__%{url_effective}__CURL_STATUS__%{http_code}'
    : '\n__CURL_STATUS__%{http_code}';
  const mergedArgOpts = { ...argOpts, extraArgs: [...(argOpts.extraArgs || []), '-w', writeOut] };
  let body;
  try {
    body = await new Promise((resolve, reject) => {
      execFile('curl', curlArgsFor(url, mergedArgOpts), {
        encoding: 'buffer',
        maxBuffer: maxBufferMB * 1024 * 1024,
        timeout: timeoutMs || maxTimeSec * 1000 + 15000,
      }, (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout);
      });
    });
  } catch (e) {
    throw new Error(`curl failed: ${(e.message || String(e)).slice(0, 120)}`);
  }
  const text = body.toString('utf8');
  let m, payload, effectiveUrl;
  if (reportEffectiveUrl) {
    // combined tail: "\n__CURL_EFF__<url>__CURL_STATUS__<code>$" (url_effective
    // has no newlines; the body itself ends before the \n that opens the tail)
    m = text.match(/\n__CURL_EFF__([^\n]*)__CURL_STATUS__(\d{3})\s*$/);
    if (!m) throw new Error('curl status tail missing');
    effectiveUrl = m[1].trim();
    payload = text.slice(0, m.index);
  } else {
    m = text.match(/\n__CURL_STATUS__(\d{3})\s*$/);
    if (!m) throw new Error('curl status tail missing');
    payload = text.slice(0, m.index);
  }
  const status = parseInt(m[2] || m[1], 10);
  const out = { status, text: payload, bytes: Buffer.from(payload, 'utf8') };
  if (reportEffectiveUrl) out.effectiveUrl = effectiveUrl;
  return out;
}

/**
 * Task 210: centralized Cloudflare-challenge body detector.
 *
 * Context: the Task 209b got-scraping middle steps only rejected bodies
 * containing the literal "Just a moment". Cloudflare's CURRENT managed
 * challenge (measured live on new.katmoviehd.top 2026-10-08) ships a full
 * HTML page whose markers are `_cf_chl_opt` / `challenges.cloudflare.com`
 * and does NOT contain "Just a moment" anywhere — so challenge pages were
 * silently accepted as valid data, killed the JSON/NDJSON parse downstream,
 * and the curl fallback rung never got its chance (measured zero cards on
 * katdrama/animecube while curl passed the same URL).
 *
 * Conservative on purpose: only STRONG CF markers flag a body. A short HTML
 * fragment that merely mentions cloudflare in passing (e.g. a site blog
 * post) will NOT be flagged unless a challenge-specific marker is present.
 *
 * @param {string|Buffer} body
 * @returns {boolean} true when the body is a CF challenge/block page
 */
function isChallengeBody(body) {
  if (!body) return false;
  const s = typeof body === 'string' ? body : body.toString('utf8');
  if (!s) return false;
  return (
    s.includes('_cf_chl_opt') ||
    s.includes('challenges.cloudflare.com') ||
    s.includes('cf-chl-bypass') ||
    s.includes('cf_chl_prog') ||
    s.includes('Just a moment') ||
    s.includes('Verifying you are human') ||
    s.includes('verify you are human') ||
    s.includes('Checking if the site connection is secure') ||
    s.includes('Attention Required! | Cloudflare') ||
    (s.includes('cloudflare') && s.includes('enable JavaScript and cookies'))
  );
}

// Task 291: the run-5 audit's "cf-fetch curl-consumer migration" — the four
// consumers (filmu/katdrama/animecube/nxsha) previously curl-fetched upstream
// URLs with NO entry policy and NO effective-URL final-hop policy (nxsha's
// curlSniff additionally lacked any host policy on fully upstream-parsed
// URLs). mapple was the sole adopter of the shared boundary. This helper is
// the ONE guarded curl path every consumer now rides:
//   1. ENTRY: refuse private/non-public targets before any socket opens
//      (URL objects only — a string arg has no .protocol and fail-closes).
//   2. FINAL HOP: curl follows redirects (-sL); %{url_effective} is what was
//      ACTUALLY fetched — the private-host + DNS policy re-runs on it.
// Returns { status, text, bytes, effectiveUrl } (fetchWithCurlStatus shape).
// Throws EGRESS_PRIVATE-tagged errors on policy refusal (callers log + fail
// honest — never fabricate a card from a refused fetch).
async function fetchWithCurlGuarded(url, opts = {}) {
  let u;
  try { u = new URL(url); } catch {
    throw Object.assign(new Error('EGRESS_PRIVATE: invalid URL'), { code: 'EGRESS_PRIVATE' });
  }
  if (!isPublicHttpUrl(u)) {
    throw Object.assign(new Error(`EGRESS_PRIVATE: entry host ${u.hostname} is not a public http(s) target`), { code: 'EGRESS_PRIVATE' });
  }
  try { await assertPublicDns(u.hostname); } catch (dnsErr) {
    if (dnsErr?.code === 'EGRESS_PRIVATE') {
      throw Object.assign(new Error(`EGRESS_PRIVATE: ${u.hostname} resolves to private address space`), { code: 'EGRESS_PRIVATE' });
    }
    // other DNS failures are not a block — the connection itself fails honestly
  }
  const r = await fetchWithCurlStatus(url, { ...opts, reportEffectiveUrl: true });
  if (r.effectiveUrl) {
    let effHost = '';
    try { effHost = new URL(r.effectiveUrl).hostname.toLowerCase(); } catch {
      throw Object.assign(new Error('EGRESS_PRIVATE: curl reported an unparseable effective URL'), { code: 'EGRESS_PRIVATE' });
    }
    let privateFinal = isPrivateHost(effHost);
    if (!privateFinal) {
      try { await assertPublicDns(effHost); } catch (dnsErr) {
        if (dnsErr?.code === 'EGRESS_PRIVATE') privateFinal = true;
      }
    }
    if (privateFinal) {
      throw Object.assign(new Error(`EGRESS_PRIVATE: curl final hop ${effHost} is not a public target`), { code: 'EGRESS_PRIVATE' });
    }
  }
  return r;
}

module.exports = { SHORT_UA, curlArgsFor, fetchWithCurl, fetchWithCurlStatus, fetchWithCurlGuarded, isChallengeBody };

