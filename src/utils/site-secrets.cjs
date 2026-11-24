// src/utils/site-secrets.cjs
// ─── Central registry of site-extracted credentials (hardening plan §3.1) ───
//
// Single source of truth for every secret the addon replays/fabricates against
// upstream sites. Policy (see download/hardening_plan.md §2-3):
//   - env override FIRST, in-repo default SECOND — zero-config deploys keep
//     working; private deployments can bring their own values.
//   - When a site rotates a secret, change it HERE, once.
//   - These are NOT the maintainer's secrets: every value was reverse-
//     engineered out of a public site/app. The registry exists for rotation
//     ergonomics and auditability, not for hiding (client-side "hiding" in a
//     public repo is obfuscation, not security — plan §4).
//
// CJS ON PURPOSE: loadable from ESM sources (`import { X } from
// '../utils/site-secrets.cjs'`) AND from the require()-loaded
// src/nuvio/*.cjs providers (`require('../utils/site-secrets.cjs')`).
//
// Provenance + extraction method per value: download/secrets_inventory.json
// (machine-readable) and download/SECRETS.md (human-readable rotation table).

'use strict';

const env = (name, fallback) => process.env[name] || fallback;

// ── Class A — shared/community TMDB v3 keys (public by design) ──────────────
// The Stremio community's shared keys; upstream projects ship the same values.
// Consolidated for rotation, not secrecy. Real exposure is TMDB-side rate
// limiting. Full key census (7 distinct): secrets_inventory.json.
const TMDB_PRIMARY = env('TMDB_API_KEY', '439c478a771f35c05022f9feabcca01c'); // utils/tmdb.js canonical
const TMDB_SECONDARY = env('TMDB_API_KEY_2', '8476a7ab80ad76f0936744df0430e67c'); // hindmovie + 10 more
const TMDB_TERTIARY = env('TMDB_API_KEY_3', '1c29a5198ee1854bd5eb45dbe8d17d92'); // hdhub4u/vidlink family
// Registered only — consumed inside obfuscated/readable Gen-3 modules not yet
// wired here (rotation requires editing those modules directly today):
//   d80ba92b… (animeworld.cjs), 68e09469… (animesdigital.cjs, playimdb.cjs),
//   1865f43a… (cineby.cjs, uhdmovies.cjs)
//   (f3d75782… purstream.cjs entry retired — purstream deleted in Task 111)

// ── Class B — site-extracted secrets (the real rotation watch-list) ─────────

// vidzee.wtf — SHA-256 → AES-256-GCM KEK for core.vidzee.wtf API-key decrypt
// (extracted from vidzee player bundle; consumer: src/extractor/Vidzee.js)
const VIDZEE_AES_SEED = env('VIDZEE_AES_SEED', '4f2a9c7d1e8b3a6f0d5c2e9a7b1f4d8c');

// (STELLAR_GDN_KEY REMOVED 2026-10 — stellar.gdn removed by user request;
//  Task 357 terminal verdict. No consumer after src/nuvio/stellar_engine.cjs deletion.)

// (NOWHDTIME_API_KEY REMOVED Task 420 — dead since the Task-96 source removal;
//  zero consumers, stale consumer comment dropped per rule 11.)

// streams.iqsmartgames.com — API token (consumer: src/nuvio/hindmovie.cjs)
const HINDMOVIE_TOKEN = env('HINDMOVIE_TOKEN', 'e11a7debaaa4f5d25b671706ffe4d2acb56efbd4');

// zokoanime.video / hianime.at — XOR key for the window.__P payload
// (consumers: src/source/AnimeKai.js, src/source/HiAnime.js)
const OTAKU_XOR_KEY = env('OTAKU_XOR_KEY', 'otaku-embed-v1');

// (REANIME_SEG_KEY_BYTES / reanimeSegmentKey REMOVED Task 264 with the
// /reanime-proxy route and the ReAnime source.)

// ── Class B — registered only (consumers are OBFUSCATED modules) ────────────
// Consumed inside javascript-obfuscator-packed src/nuvio/*.cjs modules —
// wiring is blocked until those modules are replaced by readable ports.
// Values are documented so rotation is a copy-paste, not an archaeology dig.

// anikototv — TVDB v4 API key (POST /v4/login → module-cached bearer)
// (extracted via deobfuscation of nuvio/anikototv.cjs)
const ANIKO_TVDB_KEY = env('ANIKO_TVDB_KEY', '777140fb-de92-440a-aec2-95eb51e2d7ab');

// ── Task 110 — Nuvio-repo providers (deobfuscated → readable ports) ─────────
// castle (api.hlowb.com) — APK signature key replayed in every getVideo2 POST
// body (extracted from the deobfuscated Nuvio provider, com.external.castle;
// consumer: src/nuvio/castle.cjs). The AES key-derivation salt "T!BgJB" and
// the endpoint/package/channel constants are env-overridable there too.
const CASTLE_APK_SIGN_KEY = env('CASTLE_APK_SIGN_KEY', 'ED0955EB04E67A1D9F3305B95454FED485261475');

// purstream's TMDB v3 key (f3d757824f08ea2cff45eb8f47ca3a1e) retired with the
// source in Task 111 (prod-verified zero-delivery egress gate). Re-add via
// env('PURSTREAM_TMDB_KEY', …) if the source ever returns.

// Task 621 audit (run-16, H2): movieblast.cjs (vendored obfuscated) replays
// THREE secrets the string-table decode surfaced — the API TOKEN, the HMAC
// SIGN_SECRET over every minted stream URL, and a hardcoded hash256 request
// header. Registered here for rotation ergonomics + auditability (the wiring
// into the module itself stays blocked until the readable-port port); the
// module still reads its own embedded literals today.
//   movieblast.co / app.cloud-mb.xyz (extracted via string-table decode of
//   src/nuvio/movieblast.cjs; consumers: the obfuscated module internals)
const MOVIEBLAST_TOKEN = env('MOVIEBLAST_TOKEN', 'jdvhhjv255vghhghdhvfch2565656jhdcghfdf');
const MOVIEBLAST_SIGN_SECRET = env('MOVIEBLAST_SIGN_SECRET', 'GJ8reydarI7Jqat9rvbAJKNQ9gY4DoEQF2H5nfuI1gi');

module.exports = {
  env, // exported for Nuvio ports (castle; purstream/dahmermovies deleted Task 111)
  // Class A
  TMDB_PRIMARY, TMDB_SECONDARY, TMDB_TERTIARY,
  // Task 621 audit: movieblast registered-only pair (module still reads its own literals)
  MOVIEBLAST_TOKEN, MOVIEBLAST_SIGN_SECRET,
  // Class B (wired)
  VIDZEE_AES_SEED,
  HINDMOVIE_TOKEN, OTAKU_XOR_KEY,
  // Task 110 (Nuvio-repo providers, readable ports)
  CASTLE_APK_SIGN_KEY,
  // Class B (registered — consumers obfuscated)
  ANIKO_TVDB_KEY,
};
