# Plan: Task 444 — provider-chain reorder + real-time verification + uniform pills

**Constitution check**: I–VII all satisfied — root causes measured on production (spec evidence block), minimal diffs only at the measured sites, real-job behavior untouched (V), regression floor re-run before/after (VI), no new files beyond the spec artifacts (VII).

## Measured context

| Site | Current behavior (measured) | Change |
| --- | --- | --- |
| `public/configure.js:9970-9974` | `if (isPrimary) return;` — leader un-unselectable | Remove/promote/append chain logic + last-provider guard |
| `public/configure.js:9976` | check icon only | 1-based position number on active pills while multi on |
| `public/configure.js` (AI section state) | manual Test button only | 800ms debounced auto-verify effect (signature-deduped, sequence-guarded), the Task-268 pattern's AI twin |
| `src/utils/subtitleTranslation.js` `callProvider` | `const t = 90_000` hardcoded | `timeoutMs` param (default 90_000) threaded to every adapter case |
| `src/utils/subtitleTranslation.js` `translateCues`/`runBatch` | `attempt < 3` + backoff hardcoded | `opts.attempts` (default 3) + `opts.timeoutMs` (default 90_000) threaded |
| `src/utils/subtitleTranslation.js` `trFetch` | addon fetcher — non-2xx rejects status-only (body lost) | native undici fetch (GT-walk precedent), body reaches `upstreamReason`; `__setTrTransportForTests` seam keeps the unit suite's mkFetcher contracts pinned |
| `src/utils/subtitleTranslation.js` adapters (gemini/anthropic/openai-compatible/deepl) | `throw new Error(\`HTTP ${r.status}\`)` — body discarded | `upstreamReason(status, body)` — parses provider error JSON (Gemini quota description + RetryInfo humanized), sanitizes key-shaped tokens |
| `src/utils/subtitleTranslation.js` `testTrProvider` | full-job lane (3 attempts, 90s) | passes `attempts: 1, timeoutMs: 8_000` |
| `src/index.js:5518-5521` | 60s race, message says "90s cap" (stale) | 30s race + honest message |
| `public/configure.css:1778-1782, 1817+` | `1fr 1fr` tracks inflate from long labels; labels wrap | `repeat(2, minmax(0, 1fr))`, `min-width: 0` on card+label, one-line ellipsis labels |
| `public/configure.js` TR_PROVIDERS_UI | stale pre-437 model ids (display data) | synced to the server registry (memory §2165 class) |

## Risks & guards

- Message-shape pins: unit suites don't pin adapter error strings; the `/429/` throttle regex in runBatch still matches ("HTTP 429" prefix kept).
- Auto-verify rate budget: endpoint tiers 20/min per client, 60/min global; debounce collapses bursts, signature-dedup prevents re-fires.
- The pill CSS is shared with Subtitle Type — short labels never wrapped; verified in browser after the change.
- `trTesting` is a single-id state: the manual button guards globally; auto-verify is per-provider sequence-guarded.
- Sandbox recycle hazard: commit immediately after the floor is green (a recycle at 02:45 restored HEAD and wiped the first pass — this re-application IS the second pass).
