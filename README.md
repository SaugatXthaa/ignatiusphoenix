# PhoeniX — Nuvio / Stremio Streaming Addon

PhoeniX is a self-hosted streaming addon for Nuvio and Stremio: one HTTP
service that resolves playable streams (with sizes, bitrates, subtitles and
per-source metadata) for movies, series and anime across a large pool of
upstream sources, and manages per-user addon configuration through a web UI.

The project began as a faithful port of the sootio-stremio-addon codebase
and has since evolved into its own architecture — the port-era `lib/` tree
described in early revisions no longer exists.

## Current architecture

```
phoenix-analysis/
├── src/
│   ├── index.js            # Express entrypoint: routes, stream pipeline, manifest
│   ├── source/             # One module per upstream source (76 registered)
│   ├── nuvio/              # Nuvio-style provider engines (.cjs) the sources wrap
│   ├── extractor/          # Host extractors (HubCloud, FileMoon, …) + registry
│   ├── utils/              # Fetcher/guards, subtitle engine, config store, TMDB…
│   └── vendor/             # Vendored engines (dualsub, cinecat-engine, vidsrc)
├── public/                 # /configure UI, /status page, vendored React runtime
├── scripts/                # Verification battery (24 suites), runners, probes
├── security-audit/         # Standing security-audit framework (runbook, validators)
├── docs/                   # Source-onboarding guide, runbooks, decision records
├── render.yaml             # Render service definition
└── Dockerfile
```

- **Sources** (`src/source/`): each file registers one upstream in the source
  registry; heavy scraping logic lives in the matching `src/nuvio/*.cjs`
  provider engine. The registry, the wave order and per-source health are
  visible on `/status` and `/sources.json`.
- **Extractors** (`src/extractor/`): turn embed/host pages into final stream
  URLs; `ExtractorRegistry` matches by host.
- **Stream pipeline**: merged `/stream` rounds run sources in measured waves
  inside the configured time budget, probe real bytes for sizes/bitrate, and
  converge over consecutive rounds (round 1 partial → rounds 2-3 fuller).
- **Accounts**: every install is a `sync_id`/UUID account — configuration,
  library, subtitles keys and addon mode are stored server-side (Turso) and
  managed from `/configure`.

## Running

```bash
npm ci --omit=dev   # or: npm install
npm start           # node src/index.js
```

The version is defined once as `VERSION` in `src/index.js` and reported by
`/health`, `/manifest.json` and the `/status` page.

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /` | Landing page |
| `GET /configure` | Configuration UI (sources, subtitles, themes, account) |
| `GET /status` | Live source health/status board (per-source rows) |
| `GET /manifest.json` | Stremio manifest |
| `GET /stream/:type/:id.json` | Stream handler (merged across all enabled sources) |
| `GET /subtitles/:type/:id.json` | Subtitle track search |
| `GET /subtitle-file/:ref` | Subtitle bytes (converted to VTT) |
| `GET /sources.json` | Machine-readable source registry |
| `GET /health` | Health check + source/extractor counts |
| `GET /stremio/…` | Authenticated per-account install manifests (multi-version) |
| `POST /api/config/*`, `PUT /api/config/*` | Account config save/load/update/library |
| `POST /api/account/*` | Account security (addon mode, trust revoke, security email) |
| `GET /debug/source/:sourceId` | Per-source diagnostic round (operator tool) |
| `GET /debug/stream`, `/debug/*` | Operator diagnostics (echo, caches, monitor history) |
| `GET /extract`, `/dl/:payload`, `/proxy`, `/range-proxy`, `/subfix` | Runtime helper faces used by served cards |

## Environment

Secrets and connection strings go in the Render dashboard (or a gitignored
`.env.local`); `.env.defaults` carries committed non-secret defaults and
`.env.example` documents the full set. The core variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Turso libsql URL (`libsql://…`) — the only accepted form |
| `TURSO_AUTH_TOKEN` | Database auth token (or embed it in `DATABASE_URL`) |
| `SECRET_KEY` | AES-256-GCM master key for configs / install credentials |
| `ADDON_PASSWORD` | Optional second factor for protected accounts |
| `PORT` / `HOST` / `ADDON_NAME` | HTTP port, bind host, display name |
| `VIDY_RELAY_URL` / `VIDY_PROXY_URL` | Accepted egress for the vidy source (prefix relay / proxy) |
| `EGRESS_RELAY_URL` / `EGRESS_PROXY_URL` | Generic fallback relay/proxy for gated sources |
| `STREAM_CACHE_DB` | Set `0` to disable the persistent card cache |
| `UPLOAD_RETENTION_DAYS` | Durable-upload purge age (`0` disables) |
| `PRUNE_INTERVAL` | Seconds between inactivity-prune checks (default `86400` = 1 day; `0` disables) |
| `PRUNE_MAX_DAYS` | Accounts with no activity for this many days are auto-deleted with all their config versions (default `30`) |

## Deployment

- **Render**: `render.yaml` defines the service (build `npm ci --omit=dev`,
  start `node src/index.js`); push to the repo and Render redeploys.
- **Docker**: `docker build -t phoenix . && docker run -p 3000:3000 phoenix`
- **Local**: `npm start`, then open `http://localhost:3000/configure`.

## Verification

Every change is gated by the local battery:

```bash
bash scripts/task397_battery.sh
```

That runner boots the addon and executes the 24-suite verification battery
(unit suites for each subsystem plus the config-sync and subtitle end-to-end
suites; `task269_wiring_audit` reports a documented pre-existing stale-pin
set and is not a gate). `security-audit/` contains the standing
security-audit framework — runbook, finding validators and coverage ledgers —
used for the periodic full audits.

## Privacy Policy

PhoeniX does not hold your personal data: no sign-up, no email requirement,
no tracking, no analytics, no advertising — and no media files on the
servers.

- **Never collected:** your identity (no name, phone number, payment
  details or ID), your behaviour (no analytics, trackers, fingerprinting or
  advertising cookies), or your activity — PhoeniX does not know what you
  stream and keeps no watch history.
- **The only data that exists is your own saved configuration.** When you
  press Save, the settings you chose (sources, filters, templates and
  anything you typed) are stored under the UUID + password you created and
  are used for nothing except serving your own addon back to you — never
  sold, never shared, never analyzed, never used for advertising. The only
  email that can ever be stored is an optional security contact you choose
  to set, used solely for account-security features.
- **You hold the only key:** the saved configuration is readable and
  restorable only with your UUID + password, and install credentials are
  AES-256-GCM-encrypted with the operator's `SECRET_KEY`.
- **Your browser:** no configuration is ever kept in the browser — after a
  reload the editor always boots clean until you sign in.
- **Erasure:** Danger Zone → Delete account in `/configure` removes your
  account, saved configuration and every saved version from the server
  instantly.
- **Technical caches:** a stream-card cache (titles and sizes — no personal
  data, no watch history) may be kept so repeated lookups stay fast;
  operators can disable it with `STREAM_CACHE_DB=0`.
- **Third-party content:** PhoeniX hosts zero media. When you stream,
  content flows directly from public third-party websites to your device —
  under their operators' policies, not ours.
- **Self-hosting:** if you run your own instance, the data described above
  lives in your own database (`DATABASE_URL`) — you are the operator of
  that data.

The `/configure` and `/status` pages carry the full canonical Privacy
Policy notice; this section summarizes it.

## Disclaimer

PhoeniX is a Stremio/Nuvio addon that programmatically retrieves metadata
and streaming links from publicly available third-party websites. It does
**not** host, store, upload, encode or distribute any media files, and it
is not affiliated with the Stremio or Nuvio projects.

- **How it works:** the addon sends requests to third-party sources to
  retrieve publicly available information (titles, metadata, stream URLs);
  all media content is served directly from those third-party servers to
  the user's device. PhoeniX has no control over the content hosted by
  third parties.
- **The developer** does not own, host or control any media content, does
  not upload, store or process video/audio files, and is not responsible
  for the legality or availability of content served by third-party
  sources.
- **User responsibility:** users are solely responsible for ensuring their
  use of this addon complies with all applicable laws in their
  jurisdiction. Access to or use of any content through this addon is at
  the user's own discretion and risk.
- **DMCA / copyright takedown:** if you believe a link or metadata item
  retrieved by this addon infringes your copyright, contact the hosting
  websites or file hosts rather than this site. Infringing links or
  metadata items this addon serves are promptly removed or disabled upon
  receipt of a valid notice.

This addon is provided "AS IS", without warranty of any kind — see the MIT
license below. The full canonical Disclaimer notice is shown in the
`/configure` and `/status` UIs.

## License

MIT
