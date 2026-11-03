# Feature Specification: Provider-chain reordering + real-time key verification + uniform pills (Task 444)

**Created**: 2026-11-03

**Status**: Shipped (v1.9.235)

**Input**: User description: "Verify now i have given you the api keys [OpenRouter + Google Gemini]. Now also fix this after selecting the any options like google gimini provider and if i turn on the multi provider and try to unselect the first open and select other its not unselecting, now make like this if i select Gimini as a first then deepseek as a fallback, and if i change the gimini to Google Translate make the fall back deepseek to first and Google Translate to fallback, make sure it works, do verify first in production as well. And also fix the test api key for ai translation is too slow, its showing verifying fix it, make it show real time verification results not random, make it verify in real website for each of the provider, with quickly and faster with real time valid and invalid verification. Also fix this option for provider 3, 4 other box are too big make it same size like other boxes. Do verify everything now."

## Measured evidence (constitution I — all reproduced on PRODUCTION before any code change)

- **Keys through the real prod endpoint** (`POST /api/subtitles/test-translation`, the dashboard Test button's exact code path): OpenRouter key → **valid=true, "Hallo Welt.", 1456ms** (LIVE VALID); Gemini key → **HTTP 429 ×3** (12.4–12.8s each) + one 503 — the upstream reason was INVISIBLE because the adapters threw `HTTP ${status}` discarding the response body.
- **429 ROOT CAUSE (post-fix, upstream's own words, measured live)**: "Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash — Generate content requests per day limit exceeded on Free Tier … Please retry in 5h21m" — the key IS valid; the free tier caps 20 requests/DAY per project per model, and every Test click rode the 3-attempt ladder (3 requests/click), so the owner's repeated "Testing.." clicks exhausted the day cap within minutes. It resets on the upstream's stated window.
- **Bug chain-lock (primary pill)**: on the prod /configure UI with Multi on and picks [Gemini, DeepSeek, OpenRouter], clicking the active primary "Google Gemini" pill left all three selected — `if (isPrimary) return;` at configure.js:9971 made the leader un-unselectable. Owner's exact example ([Gemini→DeepSeek] then swap Gemini for Google Translate ⇒ [DeepSeek, GoogleTranslate]) was impossible.
- **Bug slow-test**: the Test button rode `translateCues`'s batch retry loop — 3 attempts with 1.2s/2.4s (throttled 4s/8s) backoff and `t = 90_000` per call, endpoint race 60s — measured 12–13s for a deterministic 429 verdict, up to 60s hang worst-case; the chip then showed only "HTTP 429 (rate limited — retry later)" (the "random" verdict the owner reported).
- **Bug pill sizes**: measured in the live prod pill grid at 390px viewport — heights 46px (most pills) vs **58px for Anthropic Claude (position 3) and DeepL (position 4)** and Cloudflare AI/Google Translate, 74px Custom — two-line label wrap. "Provider 3, 4 boxes too big" = exactly these.

## User Scenarios & Testing

### User Story 1 — Multi-provider chain reorders on unselect (P1)

With Multi on, every picked provider is one ordered chain. Clicking a picked pill removes it; if it was the leader the next pick is promoted (owner's example verbatim). The last remaining pick cannot be removed (translation needs ≥1). Single-select mode unchanged.

**Independent Test**: browser eval on /configure: pick [Gemini, DeepSeek] → click Gemini → assert only DeepSeek active → click Google Translate → assert order [DeepSeek, GoogleTranslate] with key boxes re-labeled (leader box first, "(failover)" on extras).

**Acceptance Scenarios**:
1. **Given** picks [Gemini, DeepSeek], **When** the leader Gemini pill is clicked, **Then** Gemini leaves the chain and DeepSeek becomes the leader.
2. **Given** chain [DeepSeek], **When** Google Translate is clicked, **Then** it appends as fallback: [DeepSeek, GoogleTranslate].
3. **Given** any chain, **When** multi is on, **Then** active pills show their 1-based chain position (1, 2, 3…) so the order is visible.
4. **Given** the single remaining pick, **When** it is clicked, **Then** it stays selected (last-provider guard).

### User Story 2 — Fast, honest, real-time key verification (P1)

The test lane verifies each provider against its REAL upstream quickly and names the actual upstream reason. Key/URL edits auto-verify (debounced) without waiting for the button; the verdict chip goes Untested → Testing… → Valid/Invalid in seconds, tooltip carries the upstream reason + latency.

**Independent Test**: prod endpoint timings (valid OpenRouter key ≤3s verdict); prod UI: paste key → chip resolves without clicking Test provider.

**Acceptance Scenarios**:
1. **Given** a valid keyed provider, **When** the test runs, **Then** the verdict returns in ≤10s (measured: 1–3s typical) with the real translated output.
2. **Given** an upstream error (429 quota, 401/403 auth, 400 invalid-key), **When** the test runs, **Then** the verdict names the upstream reason parsed from the provider's own error body (sanitized — no key material) instead of a bare "HTTP <status>".
3. **Given** a key/URL/model edit, **When** typing pauses ~800ms, **Then** the provider auto-verifies without a button click; the latest edit wins (sequence-guarded).
4. **Given** real translation jobs, **When** they run, **Then** nothing changes for them — 90s per-call timeout and the 3-attempt chain retry stay exactly as shipped (the fast lane is test-only).

### User Story 3 — Uniform provider pills (P2)

All 11 provider pills render at one uniform size: single-line labels with ellipsis on overflow, equal grid tracks — pills 3/4 (Anthropic Claude, DeepL) match the others (46px), Custom no longer balloons to 74px.

**Independent Test**: browser-measured heights of all 11 pills — all equal.

**Acceptance Scenarios**:
1. **Given** the provider grid at mobile width, **When** rendered, **Then** every pill measures the same height and the grid never inflates tracks from long labels.
2. **Given** the shared `.sub-type-*` classes (Subtitle Type pills), **When** rendered, **Then** they stay correct (short labels never wrapped before; ellipsis changes nothing for them).

### User Story 4 — Owner keys verified end-to-end on production (P0, gates the release)

The two provided keys are verified against their real upstreams through production before the fix (evidence above) and re-verified on the deployed fix; verdicts recorded honestly in worklog/memory.

**Acceptance Scenarios**:
1. **Given** the OpenRouter key, **When** tested through prod, **Then** LIVE VALID (already measured: "Hallo Welt.", 1456ms).
2. **Given** the Gemini key, **When** tested through prod on the fixed build, **Then** the verdict is honest AND explanatory — the upstream's own quota verdict with the reset window, surfaced verbatim-sanitized.
3. **Given** everything, **When** the release ships, **Then** deploy is verified and the regression floor (battery + units + UI audit) is green before and after.

## Requirements

- **FR-1** Chain reordering per Story 1 (remove/promote/append + last-provider guard + position badges; single-select unchanged; config shape `tr_provider` + `tr_providers` unchanged — no migration).
- **FR-2** Fast test lane: `testTrProvider` → 1 attempt, per-call timeout 8s (LLM adapters), endpoint race 30s with honest timeout message; upstream error bodies parsed into the verdict (key-material sanitized); real jobs keep 90s + 3 attempts.
- **FR-3** Client auto-verify: 800ms debounce on key/URL/model edits, sequence-guarded, signature-deduped (re-typing the same value doesn't re-fire), reuses the same `/api/subtitles/test-translation` surface; chip states unchanged in shape.
- **FR-4** Uniform pill sizing via `.sub-type-grid` equal tracks (`minmax(0, 1fr)`), `min-width: 0` + single-line ellipsis labels.
- **NFR-1** No regression: battery 25/25, task434 53/0, task439 41/0, task426 UI audit PASS, translation unit suite green.
- **NFR-2** Production verification on the deployed build (browser-driven chain reorder + auto-verify + pill heights) before reporting.
- **NFR-3** Credentials: keys ride request bodies only; never logged, never committed; the sanitized-reason filter strips `sk-…`/`AIza…`-shaped tokens.
