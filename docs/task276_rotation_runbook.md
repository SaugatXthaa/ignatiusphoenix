# Task 276 — Credential Rotation Runbook (Turso DB + platform tokens + subtitle keys)

> Why: old credential VALUES remain in git history (pre-Task-275 commits committed
> test scripts with a Turso JWT + 4 subtitle API keys). Task 275 stripped them from
> the tree (verified: HEAD is clean), but history keeps the bytes. Rotation is the
> effective fix (history purge = disruptive force-push; not required once values are dead).

## Measured state (2026-10-15, Task 276)

| Credential | In git history? | Currently usable by an attacker? | Measured |
|---|---|---|---|
| Turso DB JWT (Task-273-era, committed in 4 test scripts) | YES | **NO — DEAD**. `POST /v2/pipeline` → 401 `invalid JWT token: can't be decoded with any of the existing keys` (DB signing keys rotated at/after the Task 274 reset) | task276 measured 401 |
| Turso DB token CURRENT (Render `TURSO_AUTH_TOKEN`) | NO (env-only since Task 274) | not exposed | prod `/debug/userstore` → `connected:true, users:1, trusted:1, schema v2` |
| GitHub PAT (repo remote URL) | only in local clone configs, never in the repo itself | if leaked elsewhere | rotate in GitHub → Settings → Developer settings → Tokens |
| 4 subtitle keys (subsource / subdl / wyzie / jimaku) | YES (6 test scripts, pre-275) | **YES, until rotated** — these are account keys with no expiry; rotation is REQUIRED to fully clean history exposure | Task 275 stripped the tree; the values remain in history |

## Rotation steps (user dashboard actions — ~10 minutes)

### 1. Turso DB token (optional belt-and-braces — the leaked one is already dead)
1. https://app.turso.tech/ignatiusphoenix/databases/phoenix → **Tokens** → create a new token (or `turso db tokens create phoenix`).
2. Render dashboard → ignatiusphoenix service → Environment → update `TURSO_AUTH_TOKEN` → Save (auto-redeploys).
3. Verify with the script below (step 3 of the verifier must pass; old-token step is informational).

### 2. GitHub platform token
1. GitHub → Settings → Developer settings → Personal access tokens → generate new.
2. Update it in any local clone remote (`git remote set-url origin https://<NEW>@github.com/SaugatXthaa/ignatiusphoenix.git`).
3. Revoke the OLD token in the same page. Render deploys via the GitHub app integration — unaffected.

### 3. Subtitle keys (REQUIRED for full history cleanup)
Rotate each at its provider dashboard, then update BOTH places:
- Render env: `T275_SUBSOURCE_KEY` / `T275_SUBDL_KEY` / `T275_WYZIE_KEY` / `T275_JIMAKU_KEY` (suite env — only needed by test scripts).
- The addon's Subtitles tab (configure page → Subtitles → each provider's key field → Save).
Provider key pages:
- subsource: https://subsource.ca/account/api (profile → API)
- subdl: https://subdl.com/api (dashboard shows/regenerates the key)
- wyzie: https://wyzie.ru (API section of the account)
- jimaku: https://jimaku.cc/entry ... account → API keys (export endpoint keys)

## Verifier

```
node scripts/task276_token_verify.mjs            # uses env TURSO_URL + TURSO_AUTH_TOKEN
TURSO_URL=libsql://… TURSO_AUTH_TOKEN=<NEW> node scripts/task276_token_verify.mjs
```

Checks:
1. NEW token authenticates to the DB (`SELECT 1` via the Hrana pipeline endpoint).
2. Round-trip: create → read → delete a marker row (write path proven, not just read).
3. Prod health after the Render env change: `/debug/userstore` connected=true.
4. (Informational) the OLD history-exposed token stays 401.

## What does NOT need rotating
- `SECRET_KEY` (config encryption master key): never committed anywhere; rotating it invalidates every previously issued encryptedPassword (disruptive for users) — leave it.
- TMDB key: pre-existing repo-wide env class, low value, never user-identifying.
