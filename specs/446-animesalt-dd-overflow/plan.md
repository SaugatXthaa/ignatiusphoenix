# Plan: Task 446 — DD overflow + animesalt.cx

## Approach

Two independent workstreams, both evidence-first (constitution I):

1. **DD overflow (UI)** — reproduce in a real browser at the owner's viewport
   (390px, Playwright), bisect the trigger state, measure the per-element
   min-content to name the culprit, fix at the root (intrinsic contribution)
   + pin the grid track (defense in depth), then verify with the same probe
   + the standing task426 UI audit (desktop + mobile zero-overflow pins).
2. **animesalt.cx (source)** — measure EVERY upstream hop live BEFORE any
   code lands (curl + got-scraping): catalog routes, search page shape,
   series/episode resolution (page links → season ajax → constructed URL),
   both server families (ravok + abyss), the ravok chain (session cookie →
   XHR POST → signed master), the master's audio/quality structure, the
   caption files' real content, the signed URL's header/IP sensitivity, and
   the player-UA gate. Only the WORKING server ships ("only add if it
   works"); dead upstreams are recorded, never shipped.

## Key decisions

- Root fix for the overflow is `contain: inline-size` on the dropdown
  wrapper (`.sub-dd-wrap`) — zeroes the intrinsic inline-size contribution
  for ALL four dropdown call sites and any future container — plus
  `gridTemplateColumns: minmax(0,1fr)` on the AI-card grid.
- The source ships as `src/nuvio/animesalt.cjs` (provider) +
  `src/source/AnimeSalt.js` (Task-419 Tenies wrapper shape) + additive
  registry wiring. The signed master is UA-gated upstream → cards ride
  NuvioExtractor's referer+hls → /proxy route (master server-side, segments
  direct — measured 206).
- Megaplay fallback rows emit RAW (Anikoto contract) — buildStreamResults is
  for final playable URLs, not embed pages.
- Chain retries ×2 with 600ms backoff (measured ravok burst-flap class:
  403s mid-sweep, success minutes later unchanged).

## Risks / watch-items

- ravok signature flap (403 windows mid-burst): page mapping caches 30min,
  signed URL resolves fresh per request with a 90s dedupe; rounds converge
  via the addon's cacheKeeper tail (measured R1 zero → R3 card locally).
- Cross-IP playability of the signed URL could not be excluded from the
  sandbox (public proxies refused) — the /proxy routing makes it moot for
  the master; segments measured IP-agnostic (206 bare).
