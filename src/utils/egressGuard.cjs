// src/utils/egressGuard.cjs — SECURITY-001/003: shared outbound-fetch guard.
//
// WHY: the public proxy family (/proxy, /range-proxy, /subfix, /extract,
// /reanime-proxy, /debug/rawfetch) used to fetch whatever URL a request
// carried with no scheme or destination check — an unauthenticated caller
// could make the server fetch loopback / private / link-local addresses
// (including its own debug endpoints and Render's internal network) and, via
// curl's file:// support in /reanime-proxy, read local files. The only guard
// in the codebase was hub_extractor.cjs's internal isSafeUrl — this module
// lifts that pattern into one shared decision point that every egress face
// applies BEFORE connecting (and on every redirect hop it controls).
//
// Contract:
//   • assertPublicHttpUrl(u)      — async: scheme http/https + hostname not
//     private + DNS resolves to public addresses (cached). Throws on block.
//   • isPrivateHostname(h)        — sync string-level check (no DNS).
//   • gotFollowRedirectGuard()    — drop-in for got's followRedirect option:
//     re-validates every redirect Location before following (throws → got
//     surfaces a request error → existing 502 handlers).
//   • guardedFetch(url, init, o)  — plain-fetch replacement with manual
//     redirect walking (≤5 hops, each hop guarded) + optional byte cap.
//   • readCapped(res, maxBytes)   — bounded body reader (returns Buffer).
//   • boundedGotGet(...)          — got GET with a hard body-size cap (OOM
//     guard: the old .get(responseType:'buffer') buffered unlimited bodies
//     and let a single request OOM a 512MB instance).
//
// PHOENIX_EGRESS_ALLOW: comma-separated exact hostnames that bypass the
// private-address check (loopback test harnesses only — never set in prod).
// Scheme checks and parse failures are NOT bypassable.

'use strict';

const net = require('net');
const dnsProm = require('dns').promises;

const ALLOW_HOSTS = new Set(
  String(process.env.PHOENIX_EGRESS_ALLOW || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
);

// ── DNS verdict cache (hostname → { ok, ts }) ────────────────────────────
const DNS_TTL_OK = 5 * 60 * 1000;
const DNS_TTL_FAIL = 60 * 1000;
const DNS_CACHE_MAX = 1000;
const dnsCache = new Map();

function dnsCacheGet(host) {
  const e = dnsCache.get(host);
  if (!e) return null;
  const ttl = e.ok ? DNS_TTL_OK : DNS_TTL_FAIL;
  if (Date.now() - e.ts > ttl) { dnsCache.delete(host); return null; }
  return e.ok;
}
function dnsCacheSet(host, ok) {
  if (dnsCache.size >= DNS_CACHE_MAX) {
    const oldest = dnsCache.keys().next().value;
    dnsCache.delete(oldest);
  }
  dnsCache.set(host, { ok, ts: Date.now() });
}

// ── IP-range classification ──────────────────────────────────────────────
function ipv4IsPrivate(ip) {
  const o = ip.split('.').map((n) => parseInt(n, 10));
  if (o.length !== 4 || o.some((n) => Number.isNaN(n))) return true; // malformed → reject
  if (o[0] === 0 || o[0] === 10 || o[0] === 127) return true;          // this-network / private / loopback
  if (o[0] === 169 && o[1] === 254) return true;                       // link-local + cloud metadata
  if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return true;           // 172.16/12
  if (o[0] === 192 && o[1] === 168) return true;                       // 192.168/16
  if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return true;          // CGNAT 100.64/10
  if (o[0] >= 224) return true;                                        // multicast + reserved
  return false;
}

function ipv6IsPrivate(ip) {
  const l = ip.toLowerCase();
  if (l === '::' || l === '::1') return true;            // unspecified + loopback
  if (l.startsWith('fc') || l.startsWith('fd')) return true; // fc00::/7 unique-local
  if (l.startsWith('fe8') || l.startsWith('fe9') || l.startsWith('fea') || l.startsWith('feb')) return true; // fe80::/10 link-local
  if (l.startsWith('::ffff:')) {                          // IPv4-mapped
    const v4 = l.slice(7);
    return net.isIPv4(v4) ? ipv4IsPrivate(v4) : true;
  }
  if (l.startsWith('ff')) return true;                    // multicast
  return false;
}

function ipIsPrivate(ip) {
  const fam = net.isIP(ip);
  if (fam === 4) return ipv4IsPrivate(ip);
  if (fam === 6) return ipv6IsPrivate(ip);
  return true; // not an IP → treat as unclassifiable (reject)
}

// ── Hostname classification (sync, string-level) ─────────────────────────
function isPrivateHostname(hostname) {
  let h = String(hostname || '').toLowerCase().trim();
  if (!h) return true;
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1); // URL keeps brackets on IPv6 literals
  if (ALLOW_HOSTS.has(h)) return false; // explicit test-harness allowlist (scheme still enforced)
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.internal') || h.endsWith('.local')) return true;
  if (h === 'metadata.google.internal' || h === 'instance-data' || h.endsWith('.compute.internal')) return true;
  if (net.isIP(h)) return ipIsPrivate(h);
  return false; // public-looking name — DNS verdict applied by assertPublicHttpUrl
}

// ── Full URL assertion (async: DNS) ──────────────────────────────────────
async function resolveIsPublic(hostname) {
  let h = String(hostname || '').toLowerCase().trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (ALLOW_HOSTS.has(h)) return true;
  if (net.isIP(h)) return !ipIsPrivate(h);
  const cached = dnsCacheGet(h);
  if (cached !== null) return cached;
  let ok = false;
  try {
    const addrs = await dnsProm.lookup(h, { all: true, verbatim: true });
    ok = Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => !ipIsPrivate(a.address));
  } catch { ok = false; } // NXDOMAIN/unreachable → will fail downstream anyway; reject here
  dnsCacheSet(h, ok);
  return ok;
}

// Assert a URL is a public http(s) destination. Throws Error('egress-guard: …')
// so every caller's existing catch path turns it into a clean 4xx/502.
async function assertPublicHttpUrl(input) {
  const u = input instanceof URL ? input : new URL(String(input)); // throws on unparseable
  if (!/^https?:$/.test(u.protocol)) {
    throw new Error(`egress-guard: unsupported protocol ${u.protocol}`);
  }
  if (isPrivateHostname(u.hostname)) {
    throw new Error(`egress-guard: private destination blocked (${u.hostname})`);
  }
  if (!(await resolveIsPublic(u.hostname))) {
    throw new Error(`egress-guard: destination did not resolve to a public address (${u.hostname})`);
  }
  return u;
}

// ── got redirect guard (every hop, string-level) ─────────────────────────
function gotFollowRedirectGuard() {
  return (response) => {
    const loc = response?.headers?.location;
    if (!loc) return false; // nothing to follow → got treats it as a final response
    const dest = new URL(loc, response.url || 'about:blank');
    if (!/^https?:$/.test(dest.protocol)) {
      throw new Error(`egress-guard: redirect protocol blocked (${dest.protocol})`);
    }
    if (isPrivateHostname(dest.hostname)) {
      throw new Error(`egress-guard: redirect to private destination blocked (${dest.hostname})`);
    }
    return true;
  };
}

// ── plain-fetch replacement with guarded manual redirects + byte cap ─────
async function guardedFetch(input, init = {}, { maxRedirects = 5 } = {}) {
  let url = typeof input === 'string' ? new URL(input) : new URL(input.url ?? input.href);
  for (let hop = 0; ; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error(`egress-guard: unsupported protocol ${url.protocol}`);
    if (isPrivateHostname(url.hostname)) throw new Error(`egress-guard: private destination blocked (${url.hostname})`);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (loc && hop < maxRedirects) {
        try { if (res.body) await res.body.cancel(); } catch { /* already closed */ }
        url = new URL(loc, url);
        continue;
      }
    }
    return res;
  }
}

// Bounded body reader: reads at most maxBytes (final chunk sliced to fit,
// matching the pre-SECURITY-002 rawfetch semantics), then cancels the stream.
async function readCapped(res, maxBytes) {
  const headers = {};
  res.headers?.forEach?.((v, k) => { headers[k.toLowerCase()] = v; });
  if (!res.body) return { buf: Buffer.alloc(0), headers, status: res.status, capped: false };
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  let capped = false;
  try {
    while (got < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = maxBytes - got;
      const piece = value.length > room ? value.slice(0, room) : value;
      chunks.push(Buffer.from(piece));
      got += piece.length;
    }
    capped = got >= maxBytes;
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
  return { buf: Buffer.concat(chunks), headers, status: res.status, capped };
}

// ── got GET with a hard body cap (OOM guard) ─────────────────────────────
// Mirrors gotScraping.get(..., { responseType: 'buffer' }) but destroys the
// upstream the moment Content-Length or accumulated bytes exceed capBytes.
function boundedGotGet(gotScraping, url, options = {}, capBytes = 32 * 1024 * 1024) {
  const s = gotScraping.stream(url, { ...options, isStream: true, followRedirect: options.followRedirect ?? gotFollowRedirectGuard() });
  return new Promise((resolve, reject) => {
    let settled = false;
    let size = 0;
    const chunks = [];
    let resp = null;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { s.destroy(); } catch { /* already destroyed */ }
      reject(err);
    };
    s.on('response', (r) => {
      resp = r;
      const cl = parseInt(r.headers['content-length'] || '0', 10);
      if (cl > capBytes) fail(new Error(`egress-guard: upstream body ${cl}B exceeds ${capBytes}B cap`));
    });
    s.on('data', (c) => {
      size += c.length;
      chunks.push(c);
      if (size > capBytes) fail(new Error(`egress-guard: upstream body exceeds ${capBytes}B cap`));
    });
    s.on('error', fail);
    s.on('end', () => {
      if (settled) return;
      settled = true;
      resolve({
        statusCode: resp?.statusCode ?? 0,
        headers: resp?.headers ?? {},
        body: Buffer.concat(chunks),
      });
    });
  });
}

module.exports = {
  assertPublicHttpUrl,
  isPrivateHostname,
  gotFollowRedirectGuard,
  guardedFetch,
  readCapped,
  boundedGotGet,
  _internals: { ipIsPrivate, resolveIsPublic, ipv4IsPrivate, ipv6IsPrivate },
};
