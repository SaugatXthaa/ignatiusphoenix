# skills.md — PhoeniX Config Versions: The Working Method

> Operational quick reference for the per-config-version system. The full
> history and evidence live in `memory.md` (§38–§50); the non-negotiables in
> `rules.md` (§H, rules 56–69). This file is the how-to, kept in lockstep.

## 1. What a config version IS

A config version is a **named snapshot of the account's configuration**
(sources, formatters, settings) stored in the account's durable LIBRARY on the
server. Each version:

- has its own **entry id** and its own **sync id** (= the version entry id),
- is installable as a **parallel addon** (its own short manifest URL), and
- shares the account's **UUID login** with every other version and the main
  configuration — one login, many versions.

## 2. The resolution chain (what an installed addon serves)

```
installed URL (never changes)
   └─ resolves sync_id  →  STORE[sid]           (live, per-request settings)
                        └─ embedded segment     (bootstrap fallback)
                           └─ query params      (legacy fallback)
```

- **Store hit** → the version's own saved snapshot. Settings changed on the
  site apply WITHOUT reinstalling (the app re-resolves per request).
- **Store miss** (fresh boot / multi-instance) → rehydrated from the durable
  library or the embedded bootstrap segment. Installs never break; they only
  pause syncing until the page saves again.
- **A version identity never fails open to the all-on default** (rule 59):
  dead version → honest-empty streams + canonical main-alias manifest.

## 3. The working method (create → install → sync → verify)

| Step | Where | What happens |
|------|-------|--------------|
| Create | Account tab → "Save current as new" | snapshot lands in the durable library with its own sync id |
| Install | version card → Copy/Install | short clean `manifest.json` URL, **no query stamps** (rule 60) |
| Edit + save | any settings change | debounced POST `/api/config/:sid` + library PUT; versions bridge into their sids automatically |
| Sync check | player's addon detail view | manifest description carries `Config #<fp>` + `live-sync on` / `sync: store miss` |
| Gear icon | deep link `?version=<id>&label=<slug>` | opens the MAIN dashboard, same login, activates THAT version's bytes → **Activated ✓** on THAT version |
| Delete/rename | version card | durable library mutation; owner map purged; ghosts render honest empties |

## 4. How to verify a version is working (the acceptance bar)

1. **WYSIWYG read**: the version card shows the version's REAL source count
   and "Activated ✓" when its gear deep link lands.
2. **Isolation**: install two versions with different sources (e.g. anime-only
   vs AIO). Each installed addon must serve ITS OWN set — checked with the
   **concurrent fan-out**: fire every identity's stream request for the SAME
   video AT ONCE, cold + warm, with per-source timing leak detection
   (rule 62). Sequential probing is NOT acceptable evidence (it hid the
   Task 245 dedup bug for five tasks).
3. **Sync without reinstall**: change a setting on the site → the installed
   addon's next stream request reflects it (per-request resolution). Only the
   manifest NAME/URL bytes stay cached until the app re-fetches (rule 66).
4. **Debug first stop**: `/api/install-hints` + the version card's connection
   line classify app-vs-browser traffic (rule 66). `/debug/stream` applies the
   same source whitelist as `/stream` (rule 56).

## 5. Troubleshooting table

| Symptom | Meaning | Fix / expectation |
|---------|---------|-------------------|
| Version serves main-config sources | fan-out dedup leak (rule 61) — FIXED Task 245 | re-check with a fresh concurrent fan-out; Diagnose alone is not evidence |
| "Activated" on the wrong version | armed-save/draft contract (rules 57/63) | save once inside the version's gear session; marker follows the draft |
| Version shows 0 sources after boot | store miss → rehydration | first request re-aligns to the durable library embed; second request serves |
| Junk/anonymous store POST stuck | impossible by design | unverified writes heal but never stick (rule 58); next hit re-aligns |
| Install Failed — already installed | the URL was re-added with a `?r=` stamp | use the clean version card URL (rule 60) |
| Settings changed but app unchanged | app caches manifest name/url bytes | live settings still sync; manifest refreshes when the app re-fetches (rule 66) |

## 6. Non-negotiables (one line each — full text in rules.md §H)

- The durable LIBRARY is the enforced truth for version store sids.
- A version identity NEVER fails open to all-on.
- Install/copy URLs are clean manifests — no query stamps.
- The in-flight dedup key carries config identity.
- Concurrent fan-out (cold + warm) is the only isolation evidence.
- Gear deep links activate the version's OWN bytes.
- Import accepts only PhoeniX-shaped configs.
