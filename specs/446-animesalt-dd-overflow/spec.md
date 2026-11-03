# Feature Specification: Target-languages dropdown overflow fix + animesalt.cx source (Task 446)

**Created**: 2026-11-03

**Status**: Shipped (v1.9.237, commit 5e7a73f — prod verified: UI clean at 6 picks on prod, /debug/source 3.0s/3.1s cards from Render egress, /stream R3 card shipped)

**Input**: User description: "Also fix this, its going out side of the box, fix it properly now, after selecting country languages its showing this, fix it. And add this new source make it work and return direct playable streams upto 4k streams if available with enriched metadata with subtitles and multiple audio languages, it has more than 4 audio languages, make it return all servers and providers and make it work. Only add if it works, do everything to make it work. Do verify in production as well, make it return for users in render as well. Don't guess and don't break anything and any other sources and files. https://animesalt.cx/"

## Measured evidence (constitution I — everything below reproduced live before code)

### Bug A: Target-languages dropdown overflows the phone screen (owner img_5372)

- Reproduced on a 390px Playwright viewport against the local v1.9.236 UI: with 6 Arabic targets picked, `document.body.scrollWidth` = **762px** (viewport 390) — the whole AI-translation card (provider pills, key box, Test button, Target-languages box, OPEN panel) renders ~730px wide, clipped at the right screen edge exactly as the owner's screenshot shows.
- Bisect: overflow appears between 1 pick (fits) and 6 picks (762px) — it is the COUNT of picked languages that triggers it.
- Root cause measured with a per-element min-content probe: `.sub-dd-value` (nowrap joined labels) has intrinsic min-content **661px** → closed box 710 → option-block 730; the AI card's `display:grid` container (configure.js trEnabled wrapper) has an implicit **auto track whose min = max(item min-content) = 730**, stretching EVERY row of the card. `overflow:hidden` on the value span zeroes only the flex automatic minimum, not the intrinsic contribution.
- Desktop (1280px) unaffected; primary/secondary pickers unaffected (block-flow ancestors, no auto grid track in the chain).

### Source B: animesalt.cx (WordPress + Torofilm theme)

All steps measured from the datacenter sandbox with plain curl AND got-scraping (the repo transport):

- **Catalog**: `/movies/{slug}/` + `/series/{slug}/` + `/episode/{slug}-{S}x{E}/` (e.g. `demon-slayer-1x1`, `spy-x-family-2x1`, `one-piece-21x1155` — TMDB-style season/episode numbering). Search `/?s={query}` returns `<article>` cards (h2 title + `/movies/|/series/` link + TMDB poster). Series pages list episode links and expose the Torofilm season selector (`data-post`, `data-season`); `GET /wp-admin/admin-ajax.php?action=action_select_season&season={S}&post={postId}` returns a full season's episode links (One Piece S1 → 61 links verified).
- **Servers**: every movie/episode page carries (1) exactly one `ravok.buzz/video/{32-hex}` iframe — the working multi-audio server; (2) a `plyr/player.php?data=` blob whose base64 payload lists per-language `abyssplayer.com` embeds (Hindi/Tamil/Telugu/English/Japanese — the ">4 audio languages" the owner sees). The abyss storage bucket measures **DEAD upstream** (storage.googleapis.com `UserProjectAccountProblem` — "billing account … disabled", IP-independent, verified on multiple slugs) — per the owner's "only add if it works", abyss is recorded and skipped, ravok ships.
- **Ravok chain (pure HTTP, no browser, got-scraping verified)**:
  1. `GET https://ravok.buzz/video/{hash}` (Referer animesalt.cx) → sets `fireplayer_player` session cookie.
  2. `POST https://ravok.buzz/player/index.php?data={hash}&do=getVideo` with the cookie + `X-Requested-With: XMLHttpRequest` + Referer animesalt.cx + body `hash={hash}&r=https://animesalt.cx/` → JSON `{hls:true, videoSource:"https://ravok.buzz/cdn/hls/{id}/master.m3u8?md5=…&expires=…"}` (nginx-secure_link-style signed URL; no XHR header → HTML echo).
  3. `GET videoSource` → **master.m3u8 with an AUDIO group** (measured: JJK-0 = Japanese/English/Telugu/Tamil/Hindi; DS Infinity Castle = 5 audio; DS S1E1 = 3 audio; Ben-10 = 2 audio) + a full ladder **240p/360p/480p/720p/1080p** (no 2160p seen on any measured title — the source never claims 4K; if a master ever lists 2160p the label derives from the ladder).
  4. The signed URL plays **bare** — no cookie, no Referer (measured 200 on all three variants); `expires` measured ≈ now+7200s on a fresh issue. Cross-IP binding could NOT be excluded from the sandbox (public proxies refused); production `/debug/source` probe after deploy is the honest verification step.
  5. The ravok embed page carries `var playerjsSubtitle = "[English]https://as-cdn27.top/p/….jpg, …"` — measured: those `.jpg` URLs are actually **SRT files** (content `1\n00:01:00,090 --> 00:01:02,050\n…`), the site's cloaking. They become `subtitles: [{id, url, lang}]` on the card (StreamResolver sanitizes SRT→VTT).
- **Search/matching breadth measured**: JJK-0, Demon Slayer Infinity Castle, Demon Slayer S1E1, Spy-x-Family 2x1, Ben-10, One Piece S1; "attack on titan" search returns no animesalt catalog entry (honest zero).

## User Scenarios & Testing

### User Story 1 — Dropdown stays inside the box (P1)

**Independent Test**: Playwright 390px viewport, local /configure: enable AI translation, pick 6 Arabic targets, open the panel → `document.body.scrollWidth` stays 390, the card and the open panel both fit, the closed value ellipsizes. Desktop 1280 unchanged (task426 UI audit re-run PASS).

### User Story 2 — animesalt streams for users (P1)

**Independent Test**: local `/debug/source/animesalt` probe (JJK-0 tmdb movie, DS S1E1 series) → ≥1 playable signed master.m3u8 card with multi-audio + 1080p label + SRT subtitles; after deploy the SAME probe on production Render egress.

**Acceptance Scenarios**:
1. Given an animesalt movie (JJK-0), When /stream/movie is hit, Then ≥1 card with a signed ravok master.m3u8, quality label from the ladder max, audioTracks listing every EXT-X-MEDIA language, subtitles from playerjsSubtitle.
2. Given a series episode (Demon Slayer 1x1), When /stream/series is hit, Then the episode's own ravok hash resolves (not the series page's) and the same card contract holds.
3. Given a title animesalt does not have ("Zzzz Nonexistent Anime 98765 Qqq"), When /stream is hit, Then an honest zero (no fabricated cards) — measured. (AoT itself IS on the site: /series/attack-on-titan/ resolves S1E1 with 6 audio languages.)
4. Given the abyss server (dead bucket), When pages list it, Then it is skipped with the reason recorded — no dead URLs shipped.

### Edge cases

- Season selector ajax returns empty/404 → fall back to series-page episode links; then constructed `/episode/{slug}-{S}x{E}/` (404 → honest zero).
- getVideo returns non-JSON (no XHR header class) → retry with the exact measured header set once, then honest zero.
- Signed URL expired at playback → the source resolves the FINAL url fresh per stream request (page/slug mapping cached, not the signed URL); a ≤90s dedupe cache avoids hammering ravok within one sweep.

## Requirements

- `src/nuvio/animesalt.cjs` (provider, CJS, got-scraping via got_scraping_helper + guardedProbe egress policy) + `src/source/AnimeSalt.js` (Source wrapper, Task-419 Tenies shape) + registry/manifest wiring (additive only) + `SOURCE_ADDED_AT` entry.
- Configure-UI fix: `.sub-dd-wrap` (contain:inline-size) on the dropdown wrapper + `gridTemplateColumns: minmax(0,1fr)` on the AI-card grid — nothing else in the UI layer changes.
- Regression floor untouched: battery 25/25, task269 226/0, task426_translation 171/0, task434 53/0, task439 41/0, task390 37/0, task393 93/0, task426 UI audit PASS (desktop+mobile zero overflow).
- Version bump 1.9.236 → 1.9.237; worklog/rules/memory updated; spec committed under specs/446-animesalt-dd-overflow/.
