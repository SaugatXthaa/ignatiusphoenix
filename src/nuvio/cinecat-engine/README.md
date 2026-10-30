# cinecat-engine — vendored beta.cinecat.eu provider bundle (Task 311)

The 8 files here are cinecat's own browser-side provider engine (P-Stream fork,
SvelteKit app), downloaded unmodified from `/_app/immutable/chunks/*` and run
inside Node by `runner.mjs`. This replaces per-provider reverse-engineering with
the upstream's own protocol implementation — the `_pk` proof-of-work, the
`X-PS-Sig` session signature and the zcdn origin rewrite are all computed by the
original code, so upstream protocol changes ride along on bundle refresh instead
of breaking a reimplementation.

## Files (import closure of the engine, verified)

| File | Bytes | Role |
|------|-------|------|
| Qz09uYWU.js | 4,051,165 | The engine: provider registry (9 sources + 38 embeds), scrapers, string-table obfuscation |
| Dibo53rH.js | 1,909 | `makeCdnAwareStandardFetcher` (X-PS-Sig + zcdn workers.dev→bluevelvet rewrite), proxy fetchers |
| BpaIgoJf.js | 62,411 | Shared runtime utilities |
| uBIymjUX.js | 1,233 | Runtime dependency |
| DPaHDxZ3.js | 6,262 | Config/env (ZCDN_URL, proxy lists, TMDB read key defaults) |
| SifIfHy5.js | 1,217 | Extension messaging stub (unused server-side) |
| BRKAsC25.js | 698 | p-stream proxy URL list |
| D6zqakPp.js | 2,664 | Codec/hash helpers |

## Registry (dumped live from the bundle, 2026-10-22)

Sources (rank): apollo "Apollo (4K)" 10000 · zcdn "ZCDN" 9900 · nesterov 9699 ·
velora 9599 · vienna 9598 · chase 9499 · stellar 600 · tokyo 332 · shibuya 206.

Embeds (38): vicodin-vna/vzh/vne (Chase family), sidonia-theia/poseidon/crius/
hades, nesterov-moscow/novo/omsk, valley-abigail/linus/penny/sebastian/harvey,
vault-quartz/andesite, oregon-northwest/corduroy/pines/gleeful, tikki-nova/
atlas/orion, velora-yoru/neon, tokyo-{barcelona,marrakesh,seville,florence,
kyoto}-{sub,dub} + tokyo-kyoto-hsub, amethyst-file.

## Measured gates (2026-10-22, sandbox DC egress + Render DC egress + headless Chromium)

- Engine fetcher MUST be `Dibo53rH.n()` (`makeCdnAwareStandardFetcher`): plain
  `fetch` is silently rejected — nesterov/velora answer `{"sources":{}}` and zcdn
  throws `ZCDN: not built` (the sig header and origin rewrite live in the wrapper).
- `zcdn.bluevelvet.space/cdn` — open, 200 ready; master carries 2160/1080/720/480.
- `stream.hls.lol/nesterov` with engine `_pk` — 200 with real per-server entries
  (Moscow/Novo/Omsk); occasional empty windows, one re-roll heals.
- `stream.hls.lol/velora` — minted `stream.hls.lol/velora/master.m3u8?q=…`
  ladders verified 200 `#EXTM3U` (DC-fetchable).
- `zstream-proxy.bluevelvet.space/?payload=…` — 403 `nope` to DC-class egress
  (browser/device IPs mint+fetch their own payload); probe-exempt existence class.
- `stream.hls.lol/tokyo` (discovery) — 403 `forbidden` from DC egress; the
  `/kyoto` relay answers DC IPs with the `atlantic.st/…/hm-decoy` fake-4K
  playlist (decoy class; device IPs get real payload URLs). Dropped at probe.
  **Task 312 update — the kyoto relay is directly DC-open**: hand-driven
  `GET stream.hls.lol/kyoto?anilistId=<n>&episode=<n>[&lang=sub|dub]` (no sig,
  no PoW) answers 200 with a title-correct mint (kind:hls, audioLang ja/en,
  ~8h expiresAt, 8-10 labeled subtitle payload relays; `lang=hsub` rejected
  "lang must be sub or dub"; unknown id 404; movies work with episode=1).
  The 1.9.106 decoy observation was the ENGINE's flow: its discovery gate
  403s first, and whatever mint it fell back to was the decoy class. The
  mint's `totallyacdn.org` payload URL is payload-existence class (nesterov
  doctrine): DC egress gets the hm-decoy splash at every measured shape —
  bare `/?payload=` 302s to a youtube decoy; the `/cdn-m3u8` variant +
  atlantic.st Referer answers 200 `#EXTM3U` but the tree references
  `atlantic.st/edge-<hex>/` = the decoy splash, which the /proxy placeholder
  guard correctly 502s (measured; the "real MPEG-TS" the splash serves is the
  decoy video). Shipped via cinecat.cjs `legTokyoKyoto` as RAW direct cards
  (the shape cinecat's own site serves browsers) — the player's device-class
  IP resolves the real tree. AniList GraphQL mapping, never guessed ids;
  wrong-show guard on the mint title vs the mapped entry's own titles.
  Frieren S1E1 (sub+dub, 8 subs), Oshi no Ko S2E1 (season-aware sequel
  mapping), Your Name (movie) all minted correct 2026-10-22.
- `apollo.hls.lol/joy/*` — Cloudflare 522 (origin down) — demoted fast-fail.
- `stream.maybeoneday.ch` (vienna/shibuya/chase) — DNS SERVFAIL / private-range
  resolution across egresses — demoted fast-fail; auto-recovers if DNS heals.
- stellar — `vixsrc.to/api/*` backed; CF-challenge windows from DC egress
  (the repo's own VixSrc source covers the same upstream family).

## Refresh procedure

Download the current `/_app/immutable/chunks/*.js` closure (entry chain from the
running site), replace the 8 files, re-run `runner.mjs`'s registry dump
(`listSources()/listEmbeds()`) to re-derive SOURCE_ORDER and the embed map.
