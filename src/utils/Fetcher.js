// src/utils/Fetcher.js

import https from 'https';
import http from 'http';
import { URL } from 'url';
import { Mutex, Semaphore, withTimeout } from 'async-mutex';
import { CookieJar } from 'tough-cookie';
import { BlockedError, HttpError, NotFoundError, TimeoutError, TooManyRequestsError, TooManyTimeoutsError } from '../error/index.js';
import { isPrivateHost, isPublicHttpUrl, assertPublicDns } from './egress-guard.cjs';
import playbackGate from './playbackGate.cjs';
import { BlockedReason } from '../types.js';

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// r22 security-audit run-1 (confirmed high: fetcher-upstream-buffer-uncapped):
// every Fetcher body accumulation (success, 4xx, and the handleErrorResponse
// success path) was byte-UNCAPPED — one anonymous relay request pointed at a
// large/slow-drip upstream could OOM the 512MB instance (the only timeout is
// a socket-INACTIVITY timer, and the /proxy 12MB refusal fired only AFTER
// full accumulation). Cap at the same 12MB the bounded-read/PROXY_BUFFER_CAP
// doctrine already uses — the verifier confirmed NO current consumer
// legitimately fetches more (playlists/keys/pages/subtitles are all ≤8MB
// classes).
const FETCHER_BODY_CAP = 12 * 1024 * 1024;

export class Fetcher {
  constructor(logger) {
    this.logger = logger || console;
    this.DEFAULT_TIMEOUT = 10000;
    this.DEFAULT_QUEUE_LIMIT = 50;
    this.DEFAULT_QUEUE_TIMEOUT = 10000;
    this.DEFAULT_TIMEOUTS_COUNT_THROW = 30;
    this.cookieJar = new CookieJar();
    this.semaphores = new Map();
    this.timeoutsCount = new Map();
    this.cfProtectedDomains = new Map();
    this.CF_DOMAIN_CACHE_TTL = 60 * 60 * 1000;
    // Task 166: dexter.pw-style hosts challenge requests PROBABILISTICALLY
    // (fingerprint-scored per request — the same client passes most calls
    // and eats a managed challenge on a few). A single challenge+failed
    // fallback must therefore not flip a host into the 60-min BlockedError
    // cache: the very next plain request often passes. Cache only after
    // REPEATED evidence — 2 fallback-confirmed challenges inside the window.
    this.cfChallengeRecent = new Map(); // hostname → { count, firstAt }
    this.CF_CHALLENGE_WINDOW = 10 * 60 * 1000;
    this.CF_CHALLENGE_THRESHOLD = 2;
    // Task 167: a poisoned host used to hard-fail EVERY request for the full
    // 60-min TTL with no path back to health — dexter.pw's probabilistic CF
    // rate-limit bursts (2 fallback-confirmed challenges during one anime
    // episode's mirror sweep) then zeroed ALL of that host's streams for an
    // hour even though the same client passed minutes later (measured live:
    // movie API 200 in 756ms inside the very window the series path got
    // challenged). Poisoned hosts now admit ONE real plain-client probe per
    // CF_PROBE_INTERVAL; a clean 2xx clears the poison immediately (the
    // normal success path already deleted it), a confirmed challenge just
    // refreshes the poison timestamp. Fast-fail protection between probes is
    // unchanged.
    this.cfProbeRecent = new Map(); // hostname → lastProbeAt
    this.CF_PROBE_INTERVAL = 45 * 1000;
  }

  setCookie(url, cookieString) {
    this.cookieJar.setCookieSync(cookieString, typeof url === 'string' ? url : url.href);
  }

  async fetch(ctx, url, options = {}) {
    return this.queuedFetch(ctx, url, options);
  }

  async text(ctx, url, options = {}) {
    return (await this.queuedFetch(ctx, url, options)).data;
  }

  async textPost(ctx, url, data, options = {}) {
    return (await this.queuedFetch(ctx, url, { ...options, method: 'POST', data })).data;
  }

  async head(ctx, url, options = {}) {
    return (await this.queuedFetch(ctx, url, { ...options, method: 'HEAD' })).headers;
  }

  async json(ctx, url, options = {}) {
    const text = await this.text(ctx, url, { headers: { Accept: 'application/json,text/plain,*/*' }, ...options });
    try { return JSON.parse(text); } catch { throw new Error(`Invalid JSON from ${url.href}`); }
  }

  async getFinalRedirectUrl(ctx, url, options = {}, maxCount = 10, count = 0) {
    if (count >= maxCount) return url;
    // r22 security-audit run-1 (confirmed medium: ssrf-redirect-resolver): the
    // Task 253/265 per-hop guards were added to fetchWithTimeout's redirect
    // handling but never to this resolver — it followed attacker-chosen
    // Location hops with zero policy. Mirror the same checks here: private
    // hosts are refused (return the last public url) and NAME hops get the
    // shared DNS re-check; other DNS failures are not a block (the hop's own
    // connection fails honestly — shared egress-guard semantics).
    if (isPrivateHost(url.hostname)) return url;
    try {
      await assertPublicDns(url.hostname);
    } catch (dnsErr) {
      if (dnsErr?.code === 'EGRESS_PRIVATE') return url;
    }
    const response = await this.queuedFetch(ctx, url, { ...options, method: 'HEAD', maxRedirects: 0 });
    if (response.status >= 300 && response.status < 400 && response.headers.location) {
      return this.getFinalRedirectUrl(ctx, new URL(response.headers.location, url.href), options, maxCount, count + 1);
    }
    return url;
  }

  async queuedFetch(ctx, url, options = {}) {
    // Task 635 — the sweep-stall cure: background monitor probes hold at the
    // fetch boundary while a foreground request (stream / subtitles /
    // subtitle-file / login) is in flight, so the event loop is free for the
    // user's own work. The pause is bounded (25s cap, 10s settle — the Task
    // 632 start-gate doctrine applied mid-probe) and the monitor's probe
    // budget counts only unpaused time (playbackGate.fgPausedMsBetween), so
    // a paused probe can never be recorded as a false timeout down. Only
    // ctx.id==='monitor' (SourceMonitor's unique probe ctx — grep-proven the
    // only construction) pauses; every foreground ctx (x-request-id, subs,
    // sync ids) never waits here.
    if (ctx && ctx.id === 'monitor') {
      await playbackGate.pauseForFg(25_000, 10_000);
    }
    const queueLimit = options.queueLimit ?? this.DEFAULT_QUEUE_LIMIT;
    const queueTimeout = options.queueTimeout ?? this.DEFAULT_QUEUE_TIMEOUT;
    let sem = this.semaphores.get(url.host);
    if (!sem) {
      sem = withTimeout(new Semaphore(queueLimit), queueTimeout);
      // r19 audit fix: host-keyed maps grew unboundedly with CDN host churn —
      // FIFO cap on set (a busy CDN rotation can mint thousands of hosts).
      if (this.semaphores.size >= 600) {
        const oldest = this.semaphores.keys().next().value;
        try { this.semaphores.get(oldest)?.destroy?.(); } catch { /* best effort */ }
        this.semaphores.delete(oldest);
      }
      this.semaphores.set(url.host, sem);
    }
    const [, release] = await sem.acquire();
    try {
      return await this.fetchWithTimeout(ctx, url, options);
    } finally {
      release();
    }
  }

  handleErrorResponse(res, url, resolve, reject, options) {
    // Handle non-CF error responses
    if (res.statusCode === 404) {
      res.destroy();
      reject(new NotFoundError());
      return;
    }
    if (res.statusCode === 429) {
      const retryAfter = parseInt(res.headers['retry-after'] || '0') * 1000;
      res.destroy();
      reject(new TooManyRequestsError(url, retryAfter));
      return;
    }
    if (res.statusCode >= 400) {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        reject(new HttpError(url, res.statusCode, res.statusMessage, res.headers));
      });
      return;
    }
    // Success (shouldn't reach here normally)
    const chunks = [];
    let handleErrBytes = 0;
    res.on('data', (c) => {
      // r22: same bounded accumulation as the main paths.
      handleErrBytes += c.length;
      if (handleErrBytes <= FETCHER_BODY_CAP) chunks.push(c);
      else res.destroy();
    });
    res.on('end', () => {
      resolve({
        status: res.statusCode,
        statusText: res.statusMessage,
        headers: res.headers,
        data: Buffer.concat(chunks).toString('utf8'),
      });
    });
  }

  async fetchWithTimeout(ctx, url, options = {}) {
    const timeout = options.timeout ?? this.DEFAULT_TIMEOUT;
    // r22 security-audit run-1 (confirmed medium: extract-entry-no-egress-guard):
    // the shared transport NEVER checked the ENTRY hop (redirect hops only) —
    // /extract plus every keyword-host extractor could drive the first fetch
    // at loopback/RFC1918/metadata literals with no policy at all. The entry
    // check is pure (no DNS — name-shaped hosts pass, exactly like every
    // other relay's entry guard); name-resolves-private stays the documented
    // DNS-rebinding accepted-risk (redirect hops still get assertPublicDns).
    if (!isPublicHttpUrl(url)) {
      throw Object.assign(new Error(`EGRESS_PRIVATE: entry host ${url.hostname} is not a public http(s) target`), { code: 'EGRESS_PRIVATE' });
    }
    const cfDetectedAt = this.cfProtectedDomains.get(url.hostname);
    if (cfDetectedAt && Date.now() - cfDetectedAt < this.CF_DOMAIN_CACHE_TTL) {
      // Task 167: self-heal probe-through — once per CF_PROBE_INTERVAL, let
      // ONE request attempt the real fetch instead of failing fast. Success
      // clears the poison (below + the got-scraping fallback resolve); a
      // fresh confirmed challenge re-poisons via the normal cacheIfCf path.
      const lastProbe = this.cfProbeRecent.get(url.hostname) || 0;
      if (Date.now() - lastProbe < this.CF_PROBE_INTERVAL) {
        throw new BlockedError(url, BlockedReason.cloudflare_challenge, {});
      }
      // r19 audit fix: host-keyed maps grew unboundedly with CDN host churn —
      // cap on set (FIFO 600, the Task-189 doctrine; cfProbeRecent is the
      // unconditional writer).
      if (this.cfProbeRecent.size >= 600) this.cfProbeRecent.delete(this.cfProbeRecent.keys().next().value);
      this.cfProbeRecent.set(url.hostname, Date.now());
    } else if (cfDetectedAt) {
      this.cfProtectedDomains.delete(url.hostname);
    }

    const cookieString = this.cookieJar.getCookieStringSync(url.href);
    const headers = {
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en',
      'User-Agent': DEFAULT_USER_AGENT,
      ...(cookieString && { Cookie: cookieString }),
      ...options.headers,
    };

    return new Promise((resolve, reject) => {
      const protocol = url.protocol === 'https:' ? https : http;
      const reqOptions = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: options.method || 'GET',
        timeout,
        headers,
        family: 4, // Force IPv4 to avoid IPv6 ENETUNREACH errors
      };

      const req = protocol.request(reqOptions, (res) => {
        // Follow redirects
        if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && options.maxRedirects !== 0) {
          const redirectUrl = new URL(res.headers.location, url.href);
          // Task 253 run-2 (confirmed high: proxy-range-proxy-unauth-full-read-ssrf):
          // the redirect recursion previously followed ANY destination with no
          // hop counter — a public entry URL could 302 into loopback/RFC1918
          // space and this transport would read it. Re-run the private-host
          // policy per hop and bound the chain at 10 hops (mirrors got's
          // maxRedirects default).
          if (isPrivateHost(redirectUrl.hostname)) {
            res.destroy();
            const err = new Error(`EGRESS_PRIVATE: redirect to private host ${redirectUrl.hostname}`);
            err.code = 'EGRESS_PRIVATE';
            reject(err);
            return;
          }
          // Task 265 (CF/security audit): a NAME-only hop check cannot see
          // public names that RESOLVE into private space (measured live:
          // a public-shaped nip.io name → loopback relayed internal bytes
          // through /subfix's Fetcher rung — the exact Task 253 run-2 class).
          // Re-run the shared DNS re-check per hop; other DNS failures are
          // NOT a block — the next hop's own connection fails honestly
          // (shared egress-guard semantics).
          const recurse = () => {
            const hops = (options.__redirectHops || 0) + 1;
            if (hops > 10) {
              res.destroy();
              reject(new Error('Too many redirects'));
              return;
            }
            res.destroy();
            this.fetchWithTimeout(ctx, redirectUrl, { ...options, __redirectHops: hops }).then(resolve).catch(reject);
          };
          assertPublicDns(redirectUrl.hostname).then(recurse, (dnsErr) => {
            if (dnsErr?.code !== 'EGRESS_PRIVATE') return recurse();
            res.destroy();
            const err = new Error(`EGRESS_PRIVATE: redirect host ${redirectUrl.hostname} resolves to private space`);
            err.code = 'EGRESS_PRIVATE';
            reject(err);
          });
          return;
        }

        // Cloudflare detection — try got-scraping fallback for 403.
        // Task 166: the domain cache below used to fire for EVERY 403, but
        // several upstreams (dexter.pw measured live) answer plain app-level
        // 403s — CF rate-limit windows under burst load, "not available"
        // responses. One such 403 then poisoned cfProtectedDomains for the
        // full TTL (60 min) and every later request to that host threw
        // BlockedError instantly — e.g. a Frieren episode with dead mirror
        // families zeroed ALL Dexter titles for an hour. Now a 403 only
        // caches the block with POSITIVE Cloudflare evidence: a
        // cf-mitigated header, or a body that matches a CF challenge/block
        // page. Plain 403s still get the got-scraping unblock attempt (it
        // occasionally passes fingerprint-gated WAFs), they just degrade to
        // a normal HttpError — retryable, cache-free — when it fails.
        if (res.headers['cf-mitigated'] === 'challenge' || res.statusCode === 403) {
          const cfHeaderEvidence = Boolean(res.headers['cf-mitigated']);
          if (!options.method || options.method === 'GET') {
            // Buffer a small body slice to sniff CF page markers. We consume
            // the stream ourselves, so the final rejection settles directly
            // with HttpError (handleErrorResponse would re-attach listeners
            // to an already-ended stream and never fire).
            const sniff = [];
            let sniffLen = 0;
            res.on('data', c => { if (sniffLen < 8192) { sniff.push(c); sniffLen += c.length; } });
            res.on('end', () => {
              const body = Buffer.concat(sniff).toString('utf8');
              const cfEvidence = cfHeaderEvidence || /just a moment|challenge-platform|cf-browser-verification|cf_chl_|attention required.*cloudflare|cloudflare.*attention required/i.test(body);
              const rejectPlain = () => reject(new HttpError(url, res.statusCode, res.statusMessage, res.headers));
              const cacheIfCf = () => {
                if (!cfEvidence) return;
                const now = Date.now();
                const rec = this.cfChallengeRecent.get(url.hostname);
                const count = rec && now - rec.firstAt < this.CF_CHALLENGE_WINDOW ? rec.count + 1 : 1;
                const firstAt = rec && now - rec.firstAt < this.CF_CHALLENGE_WINDOW ? rec.firstAt : now;
                // r19 audit fix: FIFO caps on the evidence maps (host churn).
                if (this.cfChallengeRecent.size >= 600) this.cfChallengeRecent.delete(this.cfChallengeRecent.keys().next().value);
                this.cfChallengeRecent.set(url.hostname, { count, firstAt });
                if (count >= this.CF_CHALLENGE_THRESHOLD) {
                  if (this.cfProtectedDomains.size >= 600) this.cfProtectedDomains.delete(this.cfProtectedDomains.keys().next().value);
                  this.logger.log(`[fetcher] ${url.hostname}: ${count} fallback-confirmed CF challenges in window — caching host for ${this.CF_DOMAIN_CACHE_TTL / 60000}min`.slice(0, 180));
                  this.cfProtectedDomains.set(url.hostname, now);
                }
              };
              import('got-scraping').then(async ({ gotScraping }) => {
                const cookieString = this.cookieJar.getCookieStringSync(url.href);
                // r14 wave-2 (R14-05, run-13 out-of-scope lead `got-fallback-body-uncapped`
                // confirmed): this fallback resolved got's BUFFERED resp.body with no
                // byte cap — the 12MB counting-destroyer covered only the direct path
                // below, so a hostile/slow-drip upstream behind a 403 → fallback dial
                // could accumulate unbounded memory on the 512MB tier. Same transport,
                // same final-hop policy, bounded body: stream-accumulate and destroy
                // past FETCHER_BODY_CAP (mapped terminal EGRESS_PAYLOAD_TOO_LARGE — a
                // size refusal is not a CF block, so it must NOT feed cacheIfCf).
                // Task 620 (the osub 403 class, measured): the fallback used to
                // drop the METHOD and the BODY — every POST that hit a 403 got
                // re-dialled as a body-less GET, which can only fail again (the
                // osub XML-RPC LogIn POST → CF 403 → GET without the XML body →
                // second failure → empty-message HttpError → "osub LogIn fail: "
                // with zero signal). Method+body parity: the fallback replays the
                // EXACT request shape (POST/PUT/PATCH + the caller's data payload)
                // through got's fingerprint lane. GETs are unchanged.
                const fbMethod = String(options.method || 'GET').toUpperCase();
                const fbHasBody = ['POST', 'PUT', 'PATCH'].includes(fbMethod) && options.data != null;
                const gsStream = gotScraping.stream(url.href, {
                  method: fbMethod,
                  headers: {
                    ...(cookieString && { Cookie: cookieString }),
                    ...(options.headers || {}),
                    ...(fbHasBody ? { 'Content-Length': String(Buffer.byteLength(String(options.data))) } : {}),
                  },
                  ...(fbHasBody ? { body: String(options.data) } : {}),
                  timeout: { request: options.timeout ?? this.DEFAULT_TIMEOUT },
                  throwHttpErrors: false,
                  isStream: true,
                });
                const fbTimeout = options.timeout ?? this.DEFAULT_TIMEOUT;
                const fbChunks = [];
                let fbTotal = 0;
                const resp = await new Promise((res2) => {
                  const t2 = setTimeout(() => { try { gsStream.destroy(); } catch {} res2(null); }, fbTimeout);
                  gsStream.once('response', (r2) => { clearTimeout(t2); res2(r2); });
                  gsStream.once('error', () => { clearTimeout(t2); res2(null); });
                });
                if (!resp) {
                  this.logger.log(`[fetcher] got-scraping fallback threw for ${url.hostname}`.slice(0, 180));
                  cacheIfCf();
                  rejectPlain();
                  return;
                }
                // Task 265 (CF/security audit): got follows redirects internally —
                // check the FINAL url (name + DNS) before resolving anything it fetched.
                if (resp.url) {
                  const finalHost = new URL(resp.url).hostname;
                  let privateFinal = isPrivateHost(finalHost);
                  if (!privateFinal) {
                    try { await assertPublicDns(finalHost); } catch (dnsErr) {
                      if (dnsErr?.code === 'EGRESS_PRIVATE') privateFinal = true;
                    }
                  }
                  if (privateFinal) {
                    reject(Object.assign(new Error('EGRESS_PRIVATE: redirect landed on private host'), { code: 'EGRESS_PRIVATE' }));
                    return;
                  }
                }

                if (resp.statusCode >= 200 && resp.statusCode <= 399) {
                  const bodyText = await new Promise((res2) => {
                    const t2 = setTimeout(() => { try { gsStream.destroy(); } catch {} res2(null); }, fbTimeout);
                    gsStream.on('data', (c) => {
                      fbTotal += c.length;
                      if (fbTotal > FETCHER_BODY_CAP) {
                        clearTimeout(t2);
                        try { gsStream.destroy(); } catch {}
                        res2({ over: true });
                        return;
                      }
                      fbChunks.push(c);
                    });
                    gsStream.once('end', () => { clearTimeout(t2); res2({ over: false }); });
                    gsStream.once('error', () => { clearTimeout(t2); res2({ over: false }); });
                  });
                  if (bodyText?.over) {
                    const err = new Error(`EGRESS_PAYLOAD_TOO_LARGE: fallback body exceeded ${FETCHER_BODY_CAP} bytes from ${url.hostname}`);
                    err.code = 'EGRESS_PAYLOAD_TOO_LARGE';
                    reject(err);
                    return;
                  }
                  const setCookies = resp.headers['set-cookie'];
                  if (setCookies) {
                    const cookies = Array.isArray(setCookies) ? setCookies : [setCookies];
                    for (const c of cookies) {
                      try { this.cookieJar.setCookieSync(c, url.href); } catch {}
                    }
                  }
                  // Task 167: the fallback PASSING is also positive evidence
                  // the host is not hard-blocked — clear poison + counters
                  // so the next window of flaky challenges starts from zero.
                  this.cfProtectedDomains.delete(url.hostname);
                  this.cfChallengeRecent.delete(url.hostname);
                  this.cfProbeRecent.delete(url.hostname);
                  resolve({
                    status: resp.statusCode,
                    statusText: resp.statusMessage || '',
                    headers: resp.headers,
                    data: Buffer.concat(fbChunks).toString('utf8'),
                  });
                  return;
                }
                this.logger.log(`[fetcher] got-scraping fallback ${url.hostname} → ${resp.statusCode} (not 2xx)`.slice(0, 180));
                // Task 166: a got-scraping 404 means the fallback GOT
                // THROUGH the edge and received the app's real answer —
                // the resource simply does not exist (dexter.pw's dead
                // server families answered exactly this). Mapping it to
                // NotFoundError keeps the domain cache clean; treating it
                // as a block poisoned hosts for the full TTL.
                if (resp.statusCode === 404) {
                  reject(new NotFoundError());
                  return;
                }
                // got-scraping failed — cache the block ONLY on real CF evidence
                cacheIfCf();
                rejectPlain();
              }).catch(() => {
                cacheIfCf();
                rejectPlain();
              });
            });
            return; // Don't continue processing — async handler above will resolve/reject
          }
        }

        // 404
        if (res.statusCode === 404) {
          res.destroy();
          reject(new NotFoundError());
          return;
        }

        // Rate limit
        if (res.statusCode === 429) {
          const retryAfter = parseInt(res.headers['retry-after'] || '0') * 1000;
          res.destroy();
          reject(new TooManyRequestsError(url, retryAfter));
          return;
        }

        // Error status
        if (res.statusCode >= 400) {
          const chunks = [];
          let errBytes = 0;
          res.on('data', (c) => {
            // r22: bounded even on the discard path — the body is never used.
            errBytes += c.length;
            if (errBytes <= FETCHER_BODY_CAP) chunks.push(c);
            else res.destroy();
          });
          res.on('end', () => {
            reject(new HttpError(url, res.statusCode, res.statusMessage, res.headers));
          });
          return;
        }

        // Success — collect body
        const chunks = [];
        let bodyBytes = 0;
        res.on('data', (c) => {
          // r22: counting-destroyer cap — destroy mid-body instead of
          // accumulating unbounded (bounded-read.cjs doctrine, finally wired
          // into the shared transport).
          bodyBytes += c.length;
          if (bodyBytes > FETCHER_BODY_CAP) {
            res.destroy();
            const err = new Error(`EGRESS_PAYLOAD_TOO_LARGE: upstream body exceeded ${FETCHER_BODY_CAP} bytes from ${url.hostname}`);
            err.code = 'EGRESS_PAYLOAD_TOO_LARGE';
            reject(err);
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          // A clean 2xx proves the host is not hard-blocking us — reset the
          // Task 166 repeated-challenge counter so one flaky challenge can
          // never compound into the host cache. Task 167: also clear the
          // poison itself — this is the self-heal path for probe-through
          // requests (and for any host that recovered while poisoned).
          this.cfChallengeRecent.delete(url.hostname);
          this.cfProtectedDomains.delete(url.hostname);
          this.cfProbeRecent.delete(url.hostname);
          resolve({
            status: res.statusCode,
            statusText: res.statusMessage,
            headers: res.headers,
            // Task 167: opt-in raw mode — binary-safe body for the /proxy
            // relay path (AES-128 keys / TS segments riding m3u8-pattern
            // URLs). Default stays utf8 text for every existing caller.
            data: options.rawBuffer ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8'),
          });
        });
      });

      req.on('error', (err) => {
        if (err.code === 'ECONNABORTED') {
          reject(new TimeoutError(url));
        } else {
          reject(err);
        }
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new TimeoutError(url));
      });

      if (options.data) {
        req.write(options.data);
      }
      req.end();
    });
  }
}
