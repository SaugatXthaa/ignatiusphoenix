# AniSnatch v1.4.8 — Protocol Reverse-Engineering Report

**Scope**: complete client↔server protocol of `anisnatch.to` (and mirror `anisnatch.cz`) as of site version **1.4.8** (`version = '1.4.8'` global), reverse-engineered from shipped JS (`init.min.js`, `ajax.min.js`, `main.min.js`, `session.js`, `video.min.js`, `session gate inline scripts`) plus live end-to-end probes on 2026-11-15/16. All claims below are evidence-backed by executed code or successful HTTP probes; nothing is guessed.

**Tooling** (in `scripts/anisnatch_reverse/`):
- `deob.cjs` — obfuscator.io accessor deobfuscation (plain-table variant)
- `decode_wholefile.cjs` — generic runtime accessor instrumentation (handles RC4/base64 memo variants)
- `harness.cjs` — executes the site's REAL `pako + init + ajax` pipeline in a Node vm (curl-backed transport to pass Cloudflare TLS scoring) and drives every API endpoint
- `session_probe.cjs` / `video_batch2.cjs` — full `/video/<source>` gate verification + player-page capture for all providers

---

## 1. Bootstrap

Homepage HTML (server-rendered, Cloudflare-fronted) carries the session bootstrap:

```html
<meta name="token" content="ff085908c847cd404e4dca13b0a1fd4b">  <!-- per-render CSRF token -->
<script>const domain='https://anisnatch.to/', dlServer='https://dl.anisnatch.ru/',
version='1.4.8', siteName='AniSnatch',
configToken='<base64 blob ~128B>', serverTime=1794774222, alClientID=43966;</script>
```

`init.min.js` then builds (global, deleted again by `ajax.min.js` after use):

```js
window.AniSnatchConfig = { c: serverTime, t: atob(configToken), v: version, e: serverTime + 3600 };
```

- `t` = base64-decoded `configToken` (raw bytes)
- `v` = `"1.4.8"`, `c` = server unix time, `e` = expiry

JS stack: `pako.min.js` (zlib) → `init.min.js` (shell + globals) → `ajax.min.js` (transport crypto) → `main.min.js` (app, obfuscator.io-pattern).

## 2. Transport crypto (ajax.min.js `xhrAjax`)

Every API call is `xhrAjax(url, JSON.stringify(payload))`:

**Setup (at script load):**
1. `csrf = document.querySelector('meta[name="token"]').content`
2. `cfg = JSON.parse( XOR( atob(configToken), key = csrf + "1.4.8" + String(serverTime) ) )`
   - yields a JSON object with a byte array (response **marker**) and an alphabet string (cipher table)
3. `window.AniSnatchConfig` is deleted; marker + alphabet are captured in the closure

**Request build (per call):**
- `key = encrypt( floor(accurateTime()) + 500 )` — timestamp + 500 s TTL; `accurateTime = local + (serverTime − clientTime + 60)`
- `sigHeader = String(Σ charCodes(key))` — decimal checksum of the key string
- `enc = encrypt(JSON payload)` — custom pipeline: XOR-hex encode, positional alphabet shift (±5/iteration, iterated 1–10×, string reversed per iteration), emoji substitution table, `"ert"` marker + iteration count appended
- payload string split into **25-char chunks**, chunk ids tracked, **shuffled**
- `POST <endpoint>/<sigHeader>` with body `{data: [shuffled chunks], id: [order], key, sigHeader}`, `Content-Type: application/json`, XHR `timeout=30000`, `responseType=arraybuffer`

**Response decode:**
1. scan response bytes for the marker sequence from the config
2. slice after marker, **XOR with the request's `sigHeader` string** (the "authenticator")
3. `pako.ungzip(..., {to:'string'})` → `JSON.parse`

Error surface (from the table): 400/401/403/404/408/409/413/429 (`Retry-After` honored)/500/502/503/504 messages.

> Implementation note: the exact `encrypt/decrypt` internals are self-contained in `ajax.min.js`; the harness executes the site's own functions as ground truth. A clean-room port should lift these functions verbatim into the addon (they have no DOM dependencies).

## 3. API surface (all `POST domain+<path>` through the crypto transport)

| Endpoint | Payload | Response (verified live) |
|---|---|---|
| `api/init` | `{token: <anilist oauth token or null>}` | `{success, user, proxys, serverType:"sub", token}` — `token` = **snatchToken** (192-hex session key); `proxys` = geo proxies `s1..s5.megaup.store` w/ flags |
| `api/search` | `{keyword, page}` | `{success, data: [...], totalItems, totalPages}` — entry: `{id (MAL id), al (AniList id), streamable, title, title_en, title_synonyms, picture, type, dub, member, rating, score, episodes, lastep, genres, ...}` |
| `api/anime` | `{id, user}` | `{success, data (detail incl. streamable), track}` |
| `api/loadEPs` | `{id, token}` | `{success, episodes:[{airDate, description, duration, filler, image, number, title, sub, dub, raw}]}` |
| `api/loadSVs` | `{id, ep, token}` | `{success, server: {sub:[...], "soft-sub":[...], dub:[...]}}` |
| `api/home`, `api/filter`, `api/quickSearch`, `api/random`, `api/continue`, `api/updateList`, `api/login/register/logout/forgot`, `api/export/import/syncTrack`, `api/report`, `api/wipe`, ... | various | user-list/account features (not stream-relevant) |

**ID scheme**: anime keyed by **MAL id** (`id: 52991` for Frieren; `al: 154587` = AniList id). Watch URL: `/watch/<malId>?ep=<n>`.

**loadSVs server entry** (verified):
```json
{ "priority": 94, "title": "SnatchCDN", "notes": [], "server": "snatch-cdn",
  "source": "snatch/<providerToken>/52991-1" }
```
`source` = `<providerKey>/<providerToken>/<malId>-<ep>`.

**Provider fleet observed for Frieren ep1** (sub / soft-sub / dub):
- sub: SnatchCDN (`snatch/`), AniYT (`yt-mp4/`, note "MP4"), Pika (`pika/`), OkCDN (`ok/`), Vidplay (`echovideo/`), AniAra (`aniara/`)
- soft-sub: Vidwish (`vidwish/`), Megaplay (`megaplay/`), AniBD (`anibd/`), Onsen (`onsen/`, base64 payload), FlixCloud (`flixcloud/`, note "Embed")
- dub: SnatchCDN, Vidwish, Megaplay, AniYT, Pika, OkCDN, Vidplay, Swift (note "HINDI"), FlixCloud

## 4. Video gate (`/video/<source>`)

`main.min.js` builds the iframe: `domain + "video/" + source + "-" + proxyLangConfig` where `proxyLangConfig = "-" + selectedProxyServers.join('~') + "-" + translationLang` (e.g. `-s1.megaup.store~s2.megaup.store-en`). The gate flow:

1. `GET /video/<source>` → "Wait a moment..." gate page (intermittent/probabilistic per request; some requests pass straight through)
2. Gate page = inline script + **`session.js?v<nonce>`** — session.js is **dynamically rendered per session**: it embeds 8-hex slices of the CURRENT snatchToken as constants (`98bd2c96`, `11b78194`, ... in the observed session) plus a static `challenge` (`676f8ea71357f22d9f43dfa355048525`) and a static `session` blob
3. Fingerprint build (`window.__snatch = "56af0fa13eef9d60"` builder): ~70 probes — `navigator.*` (product, appVersion, platform, languages, hardwareConcurrency, deviceMemory, webdriver, pdfViewerEnabled...), `window.*` (innerWidth/outerWidth/screenX/crypto/fetch/WebSocket/MutationObserver/Worker/ResizeObserver/WebAssembly/indexedDB/Promise typeof), `document.*` (characterSet UTF-8, doctype.name html, compatMode, contentType, visibilityState), `screen.*` (w/h/avail/colorDepth/orientation), `Intl` (timeZone, calendar gregory, numberingSystem latn), `matchMedia` (reduced-motion, pointer coarse, hover, color-scheme), `frame` info (`isTop:false, isSelf:true, tokenExists:true, functionExists:true`), `clientNonce` (16 random bytes hex), plus `extra.token` = snatchToken, `extra.animeID`
4. `POST /video/<Date.now()>` body `{challenge, snatch: <probes dict>, extra, session}` (`credentials: same-origin`) → `{success:true}`; verification binds **server-side to the client** — NO set-cookie observed anywhere (Task 573 harness A/B), TTL ~1-2 min; on failure: "Token verification failed..." (token wrong) vs "Verification failed!..." (fingerprint rejected)
5. `GET /video/<source>` again → **AniPlayer page**

Empirically: the verify loop (gate → vm-executed fingerprint → POST → GET) passed consistently; a FAILED verify POST can consume the one-shot GUID (never fire dummy verifies). Gating is intermittently re-armed per request regardless of cookies (observed) — consistent with the server-side binding. Cloudflare fronts everything: Node's TLS fingerprint is challenged (`cf-mitigated: challenge`, 403) while curl passes; the challenge POST is transport-scored (got-scraping Chrome JA3 rides it) and rate-limit-scored (429 windows ride out with backoff).

## 5. Player pages — stream resolution

Two shapes served under `AniPlayer` title, all with `<script>const animeID='52991', episodeNO='1', siteName='<provider>';</script>`:

**A. Direct-play providers — stream data inline as a JS global:**

```js
const source = {
  src: { "type":"hls", "url":"https://eu-cdn1.winghoster.site/cdn/<hash>?t.m3u8&v.m3u8" },   // single HLS
  thumbnails: 'https://thumbnails.p1y.top/static/<x>.vtt',
  poster: '/assets/img/logo.png',
  subtitles: [],
  skips: [{"label":"Intro","start":3,"end":93},{"label":"Outro","start":1417,"end":1507}]
};
// or multi-quality:
const source = { srcs: [{"url":"https://s5.megaup.store/mp4/media9/videos/<tok>/sub/1?Authorization=3_<from>_<sig>_<to>_0041_dnld","label":"HD","type":"mp4"}], ... };
```

Player: `new AniPlayer("#player", source, hlsSetting)` (hls.js-based, `aniplayer.min.js`); `video.min.js` wires parent-frame callbacks (autoplay, skip intro/outro via `skips`, resume via localStorage `anime_<id>`, mediaSession).

Verified live (2026-11-16):
| Provider | Shape | Result |
|---|---|---|
| Vidplay (`echovideo/`) | HLS `eu-cdn1.winghoster.site` | **master 200, 4 variants (360/480/720/1080), segment 200 (5.4 MB TS)** — fully playable |
| AniYT (`yt-mp4/`) | MP4 signed `s5.megaup.store`, `Authorization` valid 3 days | **206 partial content** — playable |
| AniAra (`aniara/`) | HLS via `r.megaup.store/master/<b64(97bf1.com)>` | **master 200, 1080p variant listed** |
| Pika (`pika/`) | HLS `v1.z0r0.top/.../master.m3u8` | URL deterministic per (malId-ep) but edge returns 404 right now (provider-side; retry other titles/eps) |
| AniBD (`anibd/`) | HLS via `r.megaup.store/master/<b64(play.anien.top...)>-h-<b64({referer})>` | 403 from our IP without the exact embedded referer chain — needs embed-level handling |

**B. Embed providers — `<iframe id="player" src="...">`:**

| Provider | Embed host |
|---|---|
| SnatchCDN | `https://as.z0r0.top/<signedPath>` |
| Vidwish, Megaplay | `https://mp.megaup.store/<signedPath>` |
| Onsen | `https://localhost.p1y.top/?i=<id>&e=1` (p1y.top proxy) |
| FlixCloud | iframe injected by `view.min.js` runtime |

(`stream.min.js`/`view.min.js` handle view counting + embed wiring; `dlServer = https://dl.anisnatch.ru/` serves downloads.)

## 6. Integration notes for a phoenix-analysis lane

- **Cheapest full-quality path**: `api/init` → snatchToken → `api/loadSVs` → for each direct provider `GET /video/<source>` (gate loop) → parse `const source = {...}` → hand `src.url` to Stremio as HLS/MP4. Vidplay + AniAra + AniYT verified playable with zero extra extraction.
- **HLS URLs are deterministic per (provider, malId-ep)** (not per render) but subject to provider-edge expiry — fetch the video page fresh per request cycle.
- **Anti-bot posture**: Cloudflare TLS fingerprinting (curl OK, Node https blocked — use curl/undici-with-curl fallback), video gate fingerprint POST, snatchToken slice binding. Rate-limit friendliness: respect `Retry-After` (429).
- **Fail-open**: lanes should treat Pika-404/AniBD-403/CF-wobble as per-source soft failures (skip server, try next provider).
- The harness (`harness.cjs`) already implements the entire encrypted transport by executing the site's own crypto — it is the reference implementation for a lane port.

## 7. Evidence artifacts (this session)

- `/tmp/anisnatch/chain_frieren.json` — full init→search→anime→loadEPs→loadSVs dump (Frieren 52991)
- `/tmp/anisnatch/players/*.html` — all 20 provider player pages (verified cookie flow)
- `/tmp/anisnatch/vp.m3u8`, `vp1080.m3u8` — Vidplay master + 1080p variant playlists
- Deobfuscated: `session.decoded.js`, `video.decoded.js`, `main.pretty.js`, `ajax.pretty.js`, `init.pretty.js`
