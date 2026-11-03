# Tasks: Task 446 — DD overflow + animesalt.cx

## 1. DD overflow (owner img_5372)

- [x] 1.1 Reproduce on 390px Playwright viewport (bodyScrollWidth 762 at 6 picks; clean ≤1 pick)
- [x] 1.2 Bisect trigger (pick count) + per-element min-content probe (.sub-dd-value 661px → box 710 → option-block 730 → auto grid track 730)
- [x] 1.3 Fix: `.sub-dd-wrap { position:relative; min-width:0; contain:inline-size }` on the subLangDropdown wrapper + `gridTemplateColumns: minmax(0,1fr)` on the trEnabled grid (configure.css + configure.js)
- [x] 1.4 Verify: bisect probe CLEAN at every state; desktop 1280 unchanged (box 908 before/after 8 picks); panel still anchors (inline-size creates no containing block)
- [x] 1.5 Regression: task426 UI audit PASS (horizOverflow 0, noSectionClips [], mobile 0/0), task269 226/0, task426_translation 171/0

## 2. animesalt.cx source

- [x] 2.1 Upstream verification BEFORE code (scripts/task446_*.mjs/.sh): catalog routes, search shape, series→episode resolution (links + season ajax + constructed URL), ravok chain (cookie → XHR POST → signed master), abyss DEAD verdict (GCS billing), caption SRT cloaking, UA gate matrix, signature lifetime/flap
- [x] 2.2 Provider `src/nuvio/animesalt.cjs` (search ladder, class gate, tightness scoring, episode resolution 3-rung, ravok chain with retry, captions, megaplay fallback, caches)
- [x] 2.3 Wrapper `src/source/AnimeSalt.js` (Tenies shape; ravok cards via buildStreamResults + referer/UA → /proxy; megaplay rows RAW Anikoto contract)
- [x] 2.4 Wiring: source/index.js import + instantiation, sourceRegistry SOURCE_ADDED_AT, VERSION 1.9.237
- [x] 2.5 Local end-to-end: /debug/source (3.2s, 1 card, multi-audio meta) + /stream R3 convergence (proxy-wrapped card, audio flags, 1080p probe layer), honest zeros (nonexistent title, missing episode), megaplay fallback (One Piece 21x1099 sub+dub)
- [x] 2.6 Proxy tree verified: master rewritten (11/11 children), child playlists relayed, segments 206 direct
- [x] 2.7 Regression: battery 25/25 (task408 count pin re-aimed 76→77 + animesalt roster/tag checks), task434 53/0, task439 41/0, task390 37/0, task393 93/0, task408 49/0

## 3. Ship + production verification

- [x] 3.1 Commit + push → Render deploy v1.9.237 (5e7a73f, auto-deploy ~40s)
- [x] 3.2 Prod /health 77 sources; /debug/source AoT S1E1 1 card/3.0s (6 audio) + JJK-0 1 card/3.1s (5 audio); prod /proxy master 200 + 10 rewritten children; prod /stream R3 106 streams with the animesalt card shipped
- [x] 3.3 Prod /configure dropdown check: bodyScrollWidth 390 CLEAN at 6 Arabic picks panel-open AND reopened (task446_prod_ui_check.mjs + screenshot)
- [x] 3.4 worklog.md entry + rules §130/§131 + memory §111
