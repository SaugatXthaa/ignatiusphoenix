// src/utils/egress-guard.cjs
// Task 252 security-audit (run-1): shared egress guard, extracted byte-identical
// from the /api/proxy-config handler (src/index.js) so every relay/fetch
// surface enforces the SAME policy:
//   • http(s) schemes only
//   • hostname must not be private/reserved/loopback/link-local/metadata
//     (string patterns + IPv6 literal expansion incl. IPv4-mapped ::ffff:,
//     NAT64 64:ff9b::/96, IPv4-compatible, ULA, link-local)
//   • DNS re-check at fetch time (a name that resolves to private space is
//     refused) — callers with manual redirect loops re-run it per hop
// Consumers: /api/proxy-config (refactor), /reanime-proxy, /proxy,
// /range-proxy, /debug/rawfetch, /extract additions, m3u8 child re-fetches.
'use strict';

// Task 253 security-audit (run-2, egress-guard-name-canonicalization-gap):
// the classifier must canonicalize BEFORE matching — WHATWG URL preserves the
// FQDN root dot ('localhost.' stays 'localhost.' in u.hostname) and the old
// $-anchored regexes admitted it; the reserved-name list also missed
// localhost.localdomain / local / localdomain / broadcasthost / ip6-* /
// metadata.google.internal / *.internal, and the IPv4 list missed the
// CGNAT/benchmark/TEST-NET reservations.
function canonicalizeHost(raw) {
  let h = String(raw || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  h = h.replace(/\.+$/, ''); // strip ALL FQDN root dots: 'localhost.' -> 'localhost'
  if (!h) return h;
  // name-shaped hosts: pass through the WHATWG URL parser so integer/hex/octal
  // IPv4 and IDNA collapse to wire form (2130706433 -> 127.0.0.1)
  if (!h.includes(':') && /^[0-9a-z._-]+$/.test(h)) {
    try { h = new URL(`http://${h}`).hostname.replace(/\.+$/, ''); } catch { /* keep raw */ }
  }
  return h;
}

const PRIVATE_HOST_RE = /^(localhost|localhost\.localdomain|local|localdomain|broadcasthost|ip6-localhost|ip6-loopback|metadata|metadata\..*|router|gateway|.*\.localhost|.*\.local|.*\.localdomain|.*\.internal)$/i;

// Task 247: expand an IPv6 literal (no brackets/zone) into its 8 hex groups
// so embedded-IPv4 forms can be tested on the ACTUAL bytes. Handles the ::
// shorthand and the dotted-quad tail; returns null for anything malformed
// (the caller refuses malformed literals — fail closed).
function expandIPv6(raw) {
  const h = String(raw || '').trim().toLowerCase();
  if (!h || !h.includes(':') || !/^[0-9a-f:.]+$/.test(h)) return null;
  const sides = h.split('::');
  if (sides.length > 2) return null;
  const groupsOf = (s) => (s === '' ? [] : s.split(':'));
  let head = groupsOf(sides[0]);
  let tail = sides.length === 2 ? groupsOf(sides[1]) : [];
  if (tail.length && tail[tail.length - 1].includes('.')) {
    const parts = tail[tail.length - 1].split('.');
    if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
    const [a, b, c, d] = parts.map(Number);
    const hi = ((a << 8) | b).toString(16).padStart(4, '0');
    const lo = ((c << 8) | d).toString(16).padStart(4, '0');
    tail = tail.slice(0, -1).concat([hi, lo]);
  }
  const fill = 8 - head.length - tail.length;
  if (sides.length === 2 ? fill < 1 : fill !== 0) return null;
  const groups = sides.length === 2 ? head.concat(Array(fill).fill('0'), tail) : head.concat(tail);
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.padStart(4, '0'));
}

function isPrivateHost(host) {
  // Task 253 (run-2): canonicalize (trailing dots, URL wire form) before every test
  const h = canonicalizeHost(host);
  if (!h) return true;
  if (PRIVATE_HOST_RE.test(h)) return true;
  if (/^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^22[4-9]\.|^2[3-5][0-9]\./.test(h)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)) return true;
  // Task 253 (run-2): special-purpose reservations the old list missed —
  // CGNAT 100.64/10, benchmarking 198.18/15, 192.0.0/24, TEST-NET x3
  if (/^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./.test(h)) return true;
  if (/^198\.1[89]\./.test(h)) return true;
  if (/^192\.0\.0\.|^192\.0\.2\.|^198\.51\.100\.|^203\.0\.113\./.test(h)) return true;
  if (/^::1$|^f[cd][0-9a-f]{2}:|^fe80:/i.test(h)) return true;
  // Task 247 (bug-hunt finding): URL normalization rewrites IPv4-mapped
  // literals to HEX form — [::ffff:127.0.0.1] arrives as ::ffff:7f00:1 —
  // and naive string comparison then misses. Expand and test the EMBEDDED
  // IPv4 bytes.
  if (h.includes(':')) {
    const groups = expandIPv6(h);
    if (!groups) return true; // malformed literal — refuse
    const zero = (i) => groups[i] === '0000';
    if (groups.every((g) => g === '0000')) return true; // :: unspecified
    const embeddedV4 = () => {
      const bytes = [];
      for (const g of groups.slice(6)) bytes.push(parseInt(g.slice(0, 2), 16), parseInt(g.slice(2), 16));
      return bytes.some((b) => !Number.isFinite(b)) ? null : bytes.join('.');
    };
    if (zero(0) && zero(1) && zero(2) && zero(3) && zero(4) && groups[5] === 'ffff') { // IPv4-mapped
      const v4 = embeddedV4();
      return v4 ? isPrivateHost(v4) : true;
    }
    if (groups[0] === '0064' && groups[1] === 'ff9b' && zero(2) && zero(3) && zero(4) && zero(5)) { // NAT64
      const v4 = embeddedV4();
      return v4 ? isPrivateHost(v4) : true;
    }
    if (zero(0) && zero(1) && zero(2) && zero(3) && zero(4) && zero(5)) { // IPv4-compatible (incl. ::1 spelled long)
      const v4 = embeddedV4();
      return v4 ? isPrivateHost(v4) : true;
    }
    if (/^f[cd]/.test(groups[0]) || groups[0] === 'fe80') return true; // ULA / link-local, expanded spellings
    return false;
  }
  return false;
}

// URL-object-level policy check: http(s) + public hostname.
function isPublicHttpUrl(u) {
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return false;
  return !isPrivateHost(u.hostname);
}

// Fetch-time DNS re-check: resolves `hostname` and refuses if ANY address is
// private-shaped. DNS lookup FAILURE is not a security block (the fetch
// itself will fail); only a POSITIVE private resolution throws.
async function assertPublicDns(hostname) {
  const dnsMod = await import('node:dns/promises');
  const addrs = await dnsMod.lookup(String(hostname), { all: true });
  if (Array.isArray(addrs) && addrs.length && addrs.some((a) => isPrivateHost(a.address))) {
    const err = new Error('private');
    err.code = 'EGRESS_PRIVATE';
    throw err;
  }
}

// Post-fetch final-URL re-check: after redirects, undici exposes the FINAL
// url on response.url — refuse private final destinations.
function assertPublicResponseUrl(response) {
  try {
    const finalUrl = response && response.url ? new URL(response.url) : null;
    if (finalUrl && !isPublicHttpUrl(finalUrl)) {
      const err = new Error('private');
      err.code = 'EGRESS_PRIVATE';
      throw err;
    }
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') throw e;
    /* response.url missing/malformed — not a block */
  }
}

// Task 253 (run-2): a NAME-ONLY final check can never see private RESOLUTIONS
// on redirect hops (DNS ran only at entry) — combine the name check with a
// fresh DNS re-check of the final host. DNS failure is not a block here
// (same semantics as assertPublicDns; the fetch already succeeded).
async function assertPublicFinalHop(response) {
  assertPublicResponseUrl(response);
  try {
    const finalUrl = response && response.url ? new URL(response.url) : null;
    if (finalUrl && finalUrl.hostname) await assertPublicDns(finalUrl.hostname);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') throw e;
    /* ENOTFOUND etc. — the connection already proved reachability */
  }
}

// run-6 security-audit fix (confirmed low: sibling-rung asymmetry): a STRING
// variant of the final-hop policy for got/fetch rungs — got's resp.url and
// undici fetch's res.url carry the effective (post-redirect) URL; this helper
// applies the same name+DNS policy without needing the Response object.
// Missing/unparseable url is not a block (same semantics as the object form);
// a PRIVATE effective URL is.
function assertPublicFinalHopUrl(u) {
  try {
    const finalUrl = u ? new URL(String(u)) : null;
    if (finalUrl && finalUrl.hostname && !isPublicHttpUrl(finalUrl)) {
      const err = new Error('private');
      err.code = 'EGRESS_PRIVATE';
      throw err;
    }
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') throw e;
    /* url missing/malformed — not a block */
  }
}

// ─── Task 335 (run-8 owner decision ③): connect-time DNS validation ────
// The TOCTOU residual: assertPublicDns validates the resolution at ENTRY,
// but the actual TCP connect re-resolves the hostname — attacker-controlled
// DNS (TTL 0) can answer public at guard time and private at connect time.
// Fix per the run-8 sketch ("resolve-once-then-pin via custom
// lookup/dispatcher"): a dns.lookup-shaped wrapper that resolves with
// all:true, validates EVERY resolved address with isPrivateHost, and only
// then hands the addresses to the connect — the exact address the socket
// uses has been checked (validate-at-use closes the window without any
// cross-request resolution cache that could break rotating-DNS CDNs).
// Fail-closed: any private-shaped resolution, malformed input, or resolver
// error surfaces as the connect error the guarded routes already map.
// Scope (owner condition — zero client impact): wired ONLY into the
// plain-fetch rungs that carry user-controlled URLs (proxy-config, the
// /proxy + /range-proxy plain-fetch fallbacks, the shared pipe helper,
// /debug/rawfetch) via a dedicated undici Agent dispatcher. Deliberately
// NOT global: the self-ping fetches loopback by design, and the got-scraping
// rungs (the playback main path) keep their entry + per-hop + final-hop
// chain — got transports take no undici dispatcher and touching the
// playback transport for a LOW finding violates the no-client-impact bar.
// EGRESS_CONNECT_GUARD=0 disables (kill-switch, default armed).
function makeGuardedLookup(dnsMod) {
  return function guardedLookup(hostname, options, callback) {
    const cb = typeof options === 'function' ? options : callback;
    const opts = (typeof options === 'function' ? {} : options) || {};
    dnsMod.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err);
      const list = Array.isArray(addresses) ? addresses.filter(Boolean) : [];
      const bad = list.find((a) => isPrivateHost(a.address));
      if (bad) {
        const e = new Error(`private resolution refused for ${String(hostname).slice(0, 80)}`);
        e.code = 'EGRESS_PRIVATE';
        e.hostname = String(hostname).slice(0, 80);
        return cb(e);
      }
      if (!list.length) return cb(new Error(`no addresses for ${String(hostname).slice(0, 80)}`));
      if (opts.all) return cb(null, list);
      let pick = list[0];
      if (Number(opts.family) === 4) pick = list.find((a) => a.family === 4) || pick;
      if (Number(opts.family) === 6) pick = list.find((a) => a.family === 6) || pick;
      return cb(null, pick.address, pick.family);
    });
  };
}

let guardedAgentPromise = null;
// Resolves to an undici Agent whose connect validates every resolution, or
// undefined when the kill-switch is set or the undici import fails (lazy —
// boot never depends on it; undici arrives transitively via cheerio so the
// import succeeds wherever the app itself boots).
async function guardedDispatcher() {
  if (String(process.env.EGRESS_CONNECT_GUARD || '1') === '0') return undefined;
  if (!guardedAgentPromise) {
    guardedAgentPromise = Promise.all([import('undici'), import('node:dns')])
      .then(([{ Agent }, dnsMod]) => new Agent({ connect: { lookup: makeGuardedLookup(dnsMod) } }))
      .catch(() => undefined);
  }
  return guardedAgentPromise;
}

module.exports = { isPrivateHost, canonicalizeHost, expandIPv6, isPublicHttpUrl, assertPublicDns, assertPublicResponseUrl, assertPublicFinalHop, assertPublicFinalHopUrl, makeGuardedLookup, guardedDispatcher };
