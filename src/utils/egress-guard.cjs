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

const PRIVATE_HOST_RE = /^(localhost|.*\.localhost|.*\.local|metadata|router|gateway.*)$/i;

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
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!h) return true;
  if (PRIVATE_HOST_RE.test(h)) return true;
  if (/^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^22[4-9]\.|^2[3-5][0-9]\./.test(h)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)) return true;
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

module.exports = { isPrivateHost, expandIPv6, isPublicHttpUrl, assertPublicDns, assertPublicResponseUrl };
