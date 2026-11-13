# Task 553 — eawe.me / ani.eawe.me investigation: NO-SHIP verdict (2026-11-13)

Owner request: "make it work and return playable streams upto 4k with all enriched metadata …
with subtitles with all servers and providers … playable streams for animes with sub, dub and
hard/soft subs … Only add if it works. Do everything to make it work, don't guess. Do verify in
production as well."

## Verdict

**NOT SHIPPED — the upstream refuses every egress the addon can use, by its own stated policy.**
Both site protocols were fully reverse-engineered from their own shipped bundles (nothing
guessed), and a complete implementation for the anime leg was built and frozen
(`scripts/fixtures/task553_anieawe_source_frozen.js`). The roster registration was reverted
before commit because the ship law ("only add if it works") could not be satisfied: no
playable stream could be produced from the sandbox, from a real Chrome browser, or from the
Render production egress.

## Measured evidence (2026-11-13, 16:23–16:35 UTC)

| Probe | Target | Result |
| --- | --- | --- |
| curl (sandbox, HKG egress) | `cdn.eawe.me/`, `/v1/health`, `/v1/handshake` (POST), `/v1/db/search/movie?q=…`, `/v1/movies/tt1375666?source=everest-beta`, `/v2/streams?anilistID=21&ep=1&audio=sub`, `/v2/proxy?url=…` | `404 page not found` (Go-router) on **every** route |
| REAL Chrome browser (agent-browser, sandbox egress) | `ani.eawe.me` home + browse | frontend 200; its data layer `GET /v1/geo` **404**, `POST /v1/anilist` **404** (repeated) |
| REAL Chrome browser | `eawe.me/watch/movie/tt1375666` | frontend 200; `/v1/human/config` **404**, `/v1/visitors/join` **404**, `/v1/geo` **404**; page renders the geo wall below |
| Render production egress (addon `/proxy`) | `cdn.eawe.me/v2/streams?anilistID=21&ep=1&audio=sub` | `Upstream error: 404` |
| DNS | `cdn.eawe.me` | CNAME → `edge.go.altare.global` (Cloudflare-fronted Go origin, separate from the Cloudflare sites) |

The geo wall the movie site itself renders (client-side detection via `api.country.is` +
`ipinfo.io`, matching its FAQ copy):

> "EaweTV is not available in your location. We only serve Nepal. Your connection is coming
> from outside the country or through a VPN. Turn that off and try again.
> **Foreign IPs, datacenter ranges and VPN endpoints are blocked on purpose** so the bandwidth
> stays for Nepal."

Render's egress is a datacenter IP range — the exact class the operator states is blocked
"on purpose". This is not a temporary outage that a retry or a header change can cross; even
if the currently-404ing backend routes come back, a datacenter-origin addon cannot fetch from
it. The only working path would be Nepal residential egress, which the addon's egress policy
(forbidden-network law) and reliability standards both rule out.

## Reverse-engineered protocol (verified against the live bundles, ready for revival)

### ani.eawe.me (anime — implementation complete, frozen)

From `ani.eawe.me/assets/index--k_ciT8-.js`:

- Base `https://cdn.eawe.me` (const `iR`), engine prefix `/v2` (`VS`), so `Mw()` →
  `https://cdn.eawe.me/v2`; request builder `kw(path, params)` sets each param via
  `searchParams.set`; timeout 45 s (`zS=45e3`); GET with `Accept: application/json` only.
- `Uw({animeId, episode=1, audio="sub", season})` → params `{anilistID, ep, audio, season}`
  → `GET /v2/streams` + `GET /v2/subtitles` in parallel (subtitles `.catch(() => null)`).
- Row shaping `Pw`: `(streams ?? []).filter(e => e?.proxyUrl && e.format !== "embed")` —
  exactly the frozen implementation's ship law (relay rows only, embed rows dropped).
- Subtitle tracks: `label: t.label ?? t.lang ?? Track N`, first track default (En-first).
- AniList catalog rides the site's own proxy `POST https://cdn.eawe.me/v1/anilist` with
  `{query, variables}` — the frozen implementation instead resolves ids against
  `graphql.anilist.co` directly with the NikaStream season-scoring law.
- The frozen source (`scripts/fixtures/task553_anieawe_source_frozen.js`) implements:
  both audio legs in parallel (audioAvailable not trusted — measured on One Piece),
  relay-row dedupe sub-first, per-quality cards, WebVTT subtitle tracks with lang
  normalization + thumbnail-track filter, TMDB→AniList per-season resolution with
  format/year scoring, guardedProbe entry+final-hop asserts, honest zeros on every
  non-200 (so a dead upstream costs one fast 404 per resolve, never a retry storm).

### eawe.me (movies/TV — protocol extracted, probe frozen, no source built)

From `eawe.me/assets/index-DQRrPiZo.js` (+ API chunk `DzqRrnBG.js`, watch chunk `Badi3PHJ.js`):

1. **Handshake** — `POST https://cdn.eawe.me/v1/handshake`, headers
   `X-Eawe-Client: web-v1`, body `{"key": "<b64url unpadded raw P-256 ECDH public key>"}` →
   `{v:1, sid, key, expires}`; session cached, refreshed when `expires < now+30s`
   (hard cap `now+1740s`). 401/404 → one silent re-handshake + retry.
2. **Key derivation** — ECDH P-256 → 256-bit shared secret → HKDF-SHA256, salt
   `"eawe-handshake-v1"`: info `"eawe-enc-v1"` → AES-256-GCM key; info `"eawe-mac-v1"` →
   HMAC-SHA256 key.
3. **Signed request** — headers `X-Eawe-Session: sid`, `X-Eawe-Ts: <ms>`,
   `X-Eawe-Nonce: <b64u(rand16)>`, `X-Eawe-Sig: HMAC(macKey,
   "<METHOD>\n<path><search>\n<ts>\n<nonce>")`, `X-Eawe-Client: web-v1`.
4. **Response** — either plain JSON or envelope `{v:1, iv, ct}` → AES-GCM decrypt with
   `additionalData = sid`; decrypt failure → re-handshake + one retry.
5. **Catalog** — `GET /v1/db/search/<type>`, `/v1/db/discover/<type>`,
   `/v1/db/collection/<type>`, `/view/<media_type>/<id>` (ids are IMDb-style).
6. **Streams** — `GET /v1/movies/<imdbId>?source=<server>[&hevc=1]` and
   `GET /v1/shows/<imdbId>/seasons/<n>/episodes/<e>?source=<server>[&hevc=1]`;
   servers `everest-beta` (default), `manaslu`, `annapurna` (client maps annapurna →
   everest); `hevc=1` only when the browser reports HEVC support; response
   `{id, server, streams:[{server,url,quality,…}], playlist, thumbnails, audio[], format:
   "hls"|"dash"}`.
7. **Subtitles** — `GET /v1/movies/<imdbId>/subtitles` and
   `GET /v1/shows/<imdbId>/seasons/<n>/episodes/<e>/subtitles` → `{subtitles:[{label,url}]}`.

Frozen probe (handshake + signed GET + AES-GCM decrypt, runnable the moment the backend
answers): `scripts/fixtures/task553_eawe_protocol_probe.mjs`. The parallel-window
evidence chain is frozen beside it: `task553_anieawe_wire_probe.mjs` (protocol variance
across 5 titles), `task553_anieawe_playability_probe.mjs` (season semantics, variant
URL diff, master→variant→segment walk, WebVTT fetch), `task553_eawe_v1_handshake_probe.mjs`
(the ECDH v1 client that measured the fence-off window end to end).

## Revival path

If the operator ever opens the backend (or a reachable mirror appears): restore the frozen
anime implementation into `src/source/Anieawe.js`, re-apply the roster registration
(`src/source/index.js` import + `createSources` entry), re-aim the roster pins 82→83
(task408/task452/task455 needles — the same three diffs reverted today), re-add the
floor/battery entries, re-measure end-to-end (streams + subtitles + a real segment fetch)
from Render egress via the production addon, and only then commit. For the movie leg, start
from the frozen probe: the handshake must succeed from Render egress first; if it still
geo-404s, the site remains unshippable regardless of code readiness.

## Addendum — the fence-OFF window (provenance reconciliation, same day)

The no-ship verdict above was measured 16:23–16:35 UTC. A PARALLEL session had measured the
SAME endpoints WORKING earlier the same day (~14:30–15:45 UTC) — the fence was OFF (or
mid-rollout) during that window, and the complete anime implementation was verified
END-TO-END PLAYABLE in it. Both evidence sets stand; together they prove the code is
correct and the operator's fence is the ONLY blocker. The parallel-window vectors:

- `GET cdn.eawe.me/v1/geo` → 200 `{"gate":"off"}` (the fence switch itself, read live);
  the cookie gate was decoded (`GET /v1/geo` mints `eawe_sid`; the v1 encrypted API also
  required it).
- `GET cdn.eawe.me/v2/streams?anilistID=21&ep=1&audio=sub` → 200 with 5 provider rows
  (relay URLs on fetch.nexabloom.top / hls.dramahot.top / krussdomi / megavid.se), from the
  sandbox AND from the Render production egress via the addon's own `/proxy` (200, 3422
  bytes) — the exact request that now answers `Upstream error: 404`.
- `GET cdn.eawe.me/v2/subtitles` → 200, real WebVTT bytes (`WEBVTT` head verified);
  18-language tracks on Frieren.
- The ECDH v1 movie leg decrypted IN-PAGE on eawe.me (real Chrome): The Odyssey internal id
  `Xdf7VpK` (the site's OWN opaque catalog ids — note: NOT IMDb tt-ids; TMDB numeric watch
  URLs answer "This title could not be loaded"; id resolution rides the fenced /v1/db
  catalog, so the movie leg needs the fence open anyway) → `{server:"miami", streams:
  480p/720p/1080p/2160p, playlist, thumbnails}` — server `miami` is the same wecollege
  city-server family the shipped Vidy source rides; subtitles `{label,url}` multi-language.
  The `/v1/s/` playlist + segment URLs were OPEN (200 from sandbox AND Render, master lists
  3840x2160 first) — but token minting requires the fenced v1 handshake.
- The full local pipeline (frozen source + hls=1 self-host wrapper): Frieren S1E1 → 14
  cards (Megaplay/Krussdomi/MegaVid/Dramahot SUB+DUB, 8 sub tracks, per-quality rows),
  walked through the addon's own `/proxy` tree: master 200 → variant 200 (hls=1 propagated,
  340 rewritten children) → segment 200 with MPEG-TS sync byte 0x47. ffprobe end-to-end is
  the one vector that needs a self-consistent https host (local-test artifact only).

Conclusion unchanged: during the OFF window the source satisfied "it works" completely; once
the fence closed (~16:00 UTC boundary), every egress the addon has is refused BY THE
OPERATOR'S OWN STATED POLICY, and a datacenter-hosted addon cannot ship against that. The
fence is operator-toggled, so the revival path above is the entire remaining work.

## What shipped instead

Tree restored to the committed 82-source roster; zero product bytes changed; the frozen
records above + this verdict are the only additions. VERSION stays 1.9.350.
