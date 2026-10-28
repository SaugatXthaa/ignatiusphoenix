'use strict';
// src/utils/febboxToken.cjs
// Task 350 (user: "make those sources which uses febbox cookie to read and use
// from both env vars and per user configuration without conflicting … if env
// var cookie gets expired or stoped to work then make it work from per user
// token configuration, if per user cookie token configuration got stopped and
// expired or user didn't added their cookie token then make it work from env
// var cookie token without any issues and errors and conflicting. Make sure it
// works smoothly without any latency or slowing down.")
//
// The two rungs (each was already wired per-consumer before this task — the
// Aether/2Peckle/Cinecat ladder — this module is now the ONE shared resolver):
//   • config rung — the per-user `febbox_ui_token` admission
//     (Sources → Source credentials; addonConfig.febboxUiToken)
//   • env rung — the instance env ladder FEBBOX_COOKIES / FEBBOX_COOKIE /
//     FEBBOX_API_KEY / FEBBOX_JWT (first CSV entry), the operator's
//     deployment-wide token
//
// WHY CONTENT-WALKED FAILOVER (measured live 2026-10-25, this task): neither
// upstream reports an auth error for a dead token — the fem gateway answers
// HTTP 200 {"sources":[],"subtitles":[]} for garbage tokens and the ShowBox
// module API answers code=0 "Please upgrade the app" — so "expired" and "no
// content for this title" are indistinguishable from the response shape alone.
// The honest discriminator is CONTENT: each token-consuming leg walks the
// candidate list and stops at the first rung that produces content. The
// sticky good/empty memo then keeps the steady state at EXACTLY one dial per
// leg (the working rung leads the order after its first success — dial-parity
// with the old single-rung ladder, the user's "without any latency" bar); a
// dead front rung costs one extra upstream dial, once, and the memo flips so
// the healthy rung leads until it too stops producing.
//
// Symmetry (the user's both directions): env expired → the config rung serves;
// config expired or never added → the env rung serves. A user who never set a
// per-user token keeps riding env exactly as before (single candidate, single
// dial); a config whose token is healthy never dials env at all.

const GOOD_TTL_MS = 30 * 60 * 1000;  // produced content recently → lead the ladder
const EMPTY_TTL_MS = 10 * 60 * 1000; // produced nothing recently → trail the ladder
const MEMO_CAP = 64;                 // FIFO cap (tokens are few; cap per store doctrine)

const memo = new Map(); // token value → { state: 'good' | 'empty', until }

function pruneMemo(now) {
  for (const [k, v] of memo) {
    if ((v.until || 0) <= now) memo.delete(k);
  }
}

// R14-28 rider (defense-in-depth half): interior control chars in a pasted
// token survive admission's edge-trim and silently zero the source downstream
// (transport ERR_INVALID_CHAR) — strip them at every read, never ship them.
function sanitizeToken(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\t\0]/g, '')
    .trim()
    .replace(/^ui=/, '')
    .trim()
    .slice(0, 300);
}

// Task 390 (audit-cf-run1 lead: febbox-cookie-transport-unbound-to-upstream-host):
// the febbox `ui=<token>` session credential must only ever ride requests to
// the host families the febbox chain actually uses — www.febbox.com (share
// + console APIs), the shegu API/CDN family (showbox/mbpapi.shegu.net), and
// the FEM gateway family (fembox.aether.cx/.mom). MEASURED class: the cookie
// rode validateShegu probes AND shipped proxyHeaders to ANY host an upstream
// chain named — a steered chain would have received the session credential.
// Contrast: the metaProbe rungs already carry a host allowlist. Subdomains of
// the three registered suffixes are accepted (the CDNs mint per-region hosts);
// anything else refuses — the caller's fail-closed verdict is "no cookie on
// this request" (probe drops the card / ship sends UA only).
const FEBBOX_COOKIE_ALLOWED_SUFFIXES = ['febbox.com', 'shegu.net', 'aether.cx', 'aether.mom'];

function febboxCookieAllowedHost(hostname) {
  const h = String(hostname ?? '').toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return FEBBOX_COOKIE_ALLOWED_SUFFIXES.some((s) => h === s || h.endsWith('.' + s));
}

function febboxConfigToken(ctx) {
  const raw = typeof ctx?.addonConfig?.febboxUiToken === 'string' ? ctx.addonConfig.febboxUiToken : '';
  return raw ? sanitizeToken(raw) : '';
}

function febboxEnvToken() {
  const raw = process.env.FEBBOX_COOKIES || process.env.FEBBOX_COOKIE ||
              process.env.FEBBOX_API_KEY || process.env.FEBBOX_JWT || '';
  if (!raw) return '';
  return String(raw).split(',').map((c) => sanitizeToken(c)).filter(Boolean)[0] || '';
}

// Ordered candidate list: good-memo rungs first, then unmarked (config > env
// ladder order — Array.sort is stable so equal scores keep the ladder), then
// empty-memo rungs last. The same token value under both rungs is deduped
// (one dial, credited to the config rung).
function febboxTokenCandidates(ctx) {
  const now = Date.now();
  pruneMemo(now);
  const cfg = febboxConfigToken(ctx);
  const env = febboxEnvToken();
  const ladder = [];
  if (cfg) ladder.push({ rung: 'config', token: cfg });
  if (env && env !== cfg) ladder.push({ rung: 'env', token: env });
  const score = (c) => {
    const m = memo.get(c.token);
    if (!m) return 1;                  // unmarked → middle (ladder order)
    return m.state === 'good' ? 0 : 2; // good → lead, empty → trail
  };
  return ladder.slice().sort((a, b) => score(a) - score(b));
}

function memoPut(token, state) {
  const t = sanitizeToken(token);
  if (!t) return;
  if (!memo.has(t) && memo.size >= MEMO_CAP) memo.delete(memo.keys().next().value);
  memo.set(t, { state, until: Date.now() + (state === 'good' ? GOOD_TTL_MS : EMPTY_TTL_MS) });
}

function markFebboxTokenGood(token) {
  memoPut(token, 'good');
}

function markFebboxTokenEmpty(token) {
  const t = sanitizeToken(token);
  if (!t) return;
  // a live good mark is never downgraded by one empty leg — content absence is
  // ambiguous (the gateway's own flap windows answer empty for valid tokens),
  // a fresh content success is not.
  const cur = memo.get(t);
  if (cur && cur.state === 'good' && cur.until > Date.now()) return;
  memoPut(t, 'empty');
}

// Fixture seam — memo introspection/reset (never used by prod paths).
function __febboxTokenInternals() {
  return {
    reset: () => memo.clear(),
    snapshot: () => [...memo.entries()],
    set: (token, state, until) => { if (token) memo.set(sanitizeToken(token), { state, until }); },
    GOOD_TTL_MS,
    EMPTY_TTL_MS,
  };
}

module.exports = {
  febboxConfigToken,
  febboxEnvToken,
  febboxTokenCandidates,
  markFebboxTokenGood,
  markFebboxTokenEmpty,
  sanitizeToken,
  febboxCookieAllowedHost,
  __febboxTokenInternals,
};
