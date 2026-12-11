// src/index.js — PhoeniX addon entry point (WebStreamrMBG port)

import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { Fetcher } from './utils/Fetcher.js';
// Task 252 security-audit run-1: shared egress guard (extracted from the
// /api/proxy-config handler) — applied to /proxy, /range-proxy,
// /reanime-proxy and /debug/rawfetch so no relay can reach private,
// loopback, link-local or file/gopher targets.
import { isPrivateHost, isPublicHttpUrl, assertPublicDns, assertPublicResponseUrl, assertPublicFinalHop, canonicalizeHost, guardedDispatcher } from './utils/egress-guard.cjs';
import { createSources } from './source/index.js';
import { createExtractors, ExtractorRegistry } from './extractor/index.js';
import { StreamResolver } from './utils/StreamResolver.js';
import { ImdbId, TmdbId } from './utils/id.js';
import { createRequire } from 'module';
import { randomBytes, createHash, timingSafeEqual } from 'crypto';

// Task 253 security-audit run-2 (confirmed low: addon-password-non-constant-time-compare):
// length-safe constant-time compare for the operator secret — both operands are
// hashed to fixed 32-byte digests before crypto.timingSafeEqual, mirroring the
// account-password verify in userStore.cjs. All seven ADDON_PASSWORD gates use
// this helper so no gate can regress to a raw ===/!== compare.
function addonPasswordMatches(candidate) {
  const secret = process.env.ADDON_PASSWORD || '';
  if (!secret) return false;
  const a = createHash('sha256').update(String(candidate ?? '')).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

// Task 285 r12: SAFE CREDENTIAL RESET — timing-safe compare for the reset
// key (same hardened pattern as addonPasswordMatches). The secret lives in
// the CREDENTIAL_RESET_KEY env var (the deployment-owner trust boundary —
// whoever can set Render env vars already owns SECRET_KEY); reading it from
// process.env inside the call keeps the value hot-reloadable on restart.
function credentialResetKeyMatches(candidate) {
  const secret = String(process.env.CREDENTIAL_RESET_KEY || '').trim();
  if (!secret) return false;
  const a = createHash('sha256').update(String(candidate ?? '')).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

// Task 285 r12: reset-attempt throttle — 10 attempts / 15 min per client
// (attempts count whether the key was right or not, so the endpoint cannot
// be used as an offline oracle against the key). In-memory by design: a
// restart resets the counter and the worst case is one extra window.
// Task 285 r15 (user report: "too many reset attempts try again while i just
// tried for first time"): the bucket key was `req.ip` — with trust proxy
// intentionally OFF (Task 41), req.ip is the internal proxy hop, i.e. ONE
// SHARED address for every client behind the edge. The "per-IP" budget was
// therefore a single GLOBAL bucket: any 10 reset-path calls deployment-wide
// (other users, or the owner's own verify batteries) locked EVERYONE out for
// 15 min. All call sites now key on the Task-254 xffClientKey walker (right-
// to-left XFF, private/infra entries skipped → the real client IP, or the CF
// edge node when a Cloudflare hop is present; garbage/all-private chains fall
// back to req.ip). Spoof-resistant per Task 254: the leftmost entry is
// attacker-controlled and never trusted.
const CREDENTIAL_RESET_WINDOW_MS = 15 * 60 * 1000;
const CREDENTIAL_RESET_MAX_ATTEMPTS = 10;
const credentialResetAttempts = new Map(); // ip -> [attempt epoch ms]
function credentialResetRateLimit(ip, now = Date.now()) {
  const key = String(ip || 'unknown').slice(0, 64);
  const recent = (credentialResetAttempts.get(key) || []).filter((t) => now - t < CREDENTIAL_RESET_WINDOW_MS);
  if (recent.length >= CREDENTIAL_RESET_MAX_ATTEMPTS) {
    credentialResetAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  // Task 321 (run-1 hardening): the size>5000 clear() wiped EVERY client's
  // throttle windows at once — a high-key-cardinality event reset the
  // reset-key/email brute-force throttle deployment-wide. Evict the OLDEST
  // entries instead (Map iterates insertion-order; first key is oldest).
  while (credentialResetAttempts.size > 5000) {
    const oldest = credentialResetAttempts.keys().next().value;
    if (oldest === undefined) break;
    credentialResetAttempts.delete(oldest);
  }
  credentialResetAttempts.set(key, recent);
  return true;
}

// Task 621 security audit (run-16, low reset-uuid-unbounded): the per-uuid
// twin of credentialResetRateLimit — same window/max/eviction doctrine, keyed
// by the (validated-format) target uuid so distinct-IP sweeps against one
// victim's stored email hit a hard 10-per-15-min ceiling too.
const credentialResetUuidAttempts = new Map(); // uuid -> [attempt epoch ms]
function credentialResetUuidRateLimit(uuid, now = Date.now()) {
  const key = String(uuid || 'unknown').slice(0, 64);
  const recent = (credentialResetUuidAttempts.get(key) || []).filter((t) => now - t < CREDENTIAL_RESET_WINDOW_MS);
  if (recent.length >= CREDENTIAL_RESET_MAX_ATTEMPTS) {
    credentialResetUuidAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  while (credentialResetUuidAttempts.size > 5000) {
    const oldest = credentialResetUuidAttempts.keys().next().value;
    if (oldest === undefined) break;
    credentialResetUuidAttempts.delete(oldest);
  }
  credentialResetUuidAttempts.set(key, recent);
  return true;
}

// Task 591 (generalizes the Task-321 law to every shared limiter/memo map):
// size-cap overflow must NEVER clear() the whole store — a wipe resets EVERY
// client's window/counter at once (throttle resets, login-failure counters
// wiped deployment-wide, daily upload quotas double-dip). Evict the OLDEST
// KEYS instead — Map and Set both iterate insertion-order, so the first key
// is the least-recently-touched. Works for Map and Set alike.
function evictOldestKeys(store, cap) {
  while (store.size > cap) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

// Task 253 security-audit run-2 (confirmed medium: proxy-hls-buffering-OOM /
// subfix-gzip-bomb-unbounded-cache): got's responseType:'buffer' accumulates
// the whole (auto-decompressed) body INSIDE the library before any route-level
// cap can run — measured 65KB gzip → 67MB in-memory. Stream through a counting
// destroyer instead: bytes are counted in decompressed form (got streams
// inflate too) and the transfer is destroyed past `cap`, so memory is bounded
// by the cap, not by upstream goodwill. A wall-clock ceiling preserves the old
// request-timeout semantics of the buffered calls this replaces. Resolves
// got-response-shaped { statusCode, headers, body, url(final abs) } so call
// sites keep their existing body/headers handling and gain the final URL for
// the post-redirect egress check.
// Task 253 run-2: bounded buffered read lives in ./utils/bounded-read.cjs
// (shared with the xor-decrypt proxy); PROXY_BUFFER_CAP re-exported below.
const { boundedGotBuffer, PROXY_BUFFER_CAP } = createRequire(import.meta.url)('./utils/bounded-read.cjs');
// Post-redirect final-hop egress check for got/fetch responses carrying an
// absolute final url — NAME check plus a fresh DNS re-check of the final host
// (a name-only check cannot see private resolutions on redirect hops).
async function assertEgressFinalHop(responseOrUrl) {
  const finalHref = typeof responseOrUrl === 'string' ? responseOrUrl : responseOrUrl?.url;
  if (!finalHref) return;
  assertPublicResponseUrl({ url: finalHref });
  try { await assertPublicDns(new URL(finalHref).hostname); } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') throw e; // ENOTFOUND etc. — connection already proved reachability
  }
}
import { AsyncLocalStorage } from 'async_hooks';
// Task 266: official subtitle provider engine — replaces the retired scraper
// layers (siteSubtitles.cjs granite/natsuki/subtitlecat + SubtitleFetcher.js
// anonymous OpenSubtitles XML-RPC). Four official APIs, user-pasted keys.
import {
  fetchProviderSubtitles, materializeTrack, encodeTrackRef, decodeTrackRef,
  testSubKey, rememberSubKeys, SUB_PROVIDERS, SUB_LANGUAGES, subtitleFailReasons,
  KEYLESS_PROVIDER_IDS, testKeylessProviders, KEYLESS_CHECK_IDS,
  SUB_LANG_BY_CODE,
  envProviderKeysArmed,
  trackUrlFor,
  warmTracks,
  restampServedSubTracks,
} from './utils/subtitleProviders.js';
// Task 426: AI translation (StremioSubMaker feature port) — the Make-entry
// gate reads the registry, the Test button pings providers, and the
// /subtitle-file route distinguishes pending jobs for its Cache-Control.
import {
  TR_PROVIDERS, testTrProvider, trJobState, envTrConfig, effectiveProviderChain, humanizeModelLabel,
  listProviderModels,
} from './utils/subtitleTranslation.js';
// (reanimeSegmentKey import REMOVED Task 264 with the /reanime-proxy route.)
// Task 54: playback-priority gate — /proxy + /range-proxy raise it while
// serving so the resolver's post-budget background work can yield to playback.
import playbackGate from './utils/playbackGate.cjs';
// Task 96: seek verdicts for google-family targets (see /debug/seekgate).
import seekGate from './utils/seekGate.cjs';
// Task 74: idle cache keeper — see utils/cacheKeeper.js. Keeps the per-source
// caches of user-opened titles warm while the instance is idle, so an
// UptimeRobot-kept-alive instance delivers warm-round card sets on round 1.
import { startCacheKeeper, recordUserRequest, getCacheKeeperInfo } from './utils/cacheKeeper.js';

// Task 89: egress watch — periodic background prober for the upstream-gated
// sources (kmmovies CF gate, acer backend cache-fill) + Render egress-IP
// rotation tracking. Pure telemetry: see utils/EgressWatch.js safety rules.
import { startEgressWatch, getEgressWatchSummary, getEgressWatchInfo } from './utils/EgressWatch.js';
// (Task 260 MlbSolverWatch import REMOVED Task 264 — retired with the movielinkbd source.)
// Task 90: /status live page — passive per-source outcome telemetry
// (recorded inside StreamResolver) merged with the egress watch probes.
import { getSourceStatus, watchVerdictFor, mergedProviderRow } from './utils/SourceStatus.js';
import { ANIME_ONLY_SOURCE_IDS } from './utils/StreamResolver.js';
// Task 150: play-time resolver for short-lived-token cards (see /dl route)
import { decodeDl, resolveDl } from './utils/playtimeResolve.js';
// Task 98: same-to-same configure UI — addon config layer (URL-segment
// decode + query normalization), real-time per-source health monitor
// (background prober feeding /api/status), and the custom formatter engine.
import { startSourceMonitor, getMonitorStatus, requestForcedSweep, getMonitorHistory, setSourceEventSink, restoreMonitorFromStore, noteConfiguredBudgetSec, getSweepTelemetry } from './utils/SourceMonitor.js';
import addonConfig from './utils/addonConfig.cjs';
const { decodeSegment, configFromQuery, normalizeConfig, SOURCE_TAGS } = addonConfig;
// Task 110: capability registry — single source of truth for per-source
// routing/classification. /sources.json tags resolve curated → instance →
// derived so new/deleted sources sync the configure UI automatically.
const sourceRegistry = createRequire(import.meta.url)('./utils/sourceRegistry.cjs');
// Task 382: the formatter is now the REAL AIOStreams engine, ported
// byte-identically to src/utils/aioformatter (differential-proven against
// the reference repository — scripts/task382_differential.mjs).
import * as aioFormatter from './utils/aioformatter/index.js';
import { isLegacyDefaultFormatterPair } from './utils/cardFormatHelpers.cjs';
// Task 124: auto-sync config store — installed addons resolve their config
// as STORE[sync_id] > embedded segment > query params, so re-configuring on
// the web site updates every already-installed addon without a re-add.
const configSync = createRequire(import.meta.url)('./utils/configSync.cjs');
// Task 225: persistent per-source stream cache (DB tier) — /debug visibility.
const streamCacheStore = createRequire(import.meta.url)('./utils/streamCacheStore.cjs');
// Task 480: in-memory stale-while-revalidate (SWR) response cache over the
// hottest path — re-opens of recently-converged titles answer instantly from
// process memory while ONE bounded background revalidation refreshes the
// stored copy. Converged non-empty rounds only; never stores the no-store
// classes; env-disarmable (STREAM_SWR_DISABLED=1).
const streamSwr = createRequire(import.meta.url)('./utils/streamSwr.cjs');
// Task 192: UUID credential accounts (AIOMetadata-parity) on the SQL store —
// durable per-user configs + bcrypt passwords behind /api/config/{save,load,
// update,is-trusted,addon-info}, surfaced to installs as /<uuid>/manifest.json.
const userStore = createRequire(import.meta.url)('./utils/userStore.cjs');
// Task 274: the Task 273 dual-mode migration scaffolding is removed —
// Turso-only store, clean fresh start (no data migration).

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Task 261: repo-level env DEFAULTS — .env.defaults is COMMITTED and holds
// non-secret feature flags only (e.g. the Task 260 MLB solver watch). Loaded
// set-only-if-undefined so real Render-injected env and .env.local always
// win; secrets never live here (.env.example rule: .env / .env.local are
// gitignored and hold credentials).
try {
  for (const rawLine of readFileSync(join(__dirname, '..', '.env.defaults'), 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const mEnv = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!mEnv) continue;
    let val = mEnv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (val && process.env[mEnv[1]] === undefined) process.env[mEnv[1]] = val;
  }
} catch { /* no .env.defaults — fine */ }

// Task 192: local-dev convenience — load .env.local (gitignored; produced by
// `dotenv`-style files) when present, OVERRIDING inherited values: the file
// is machine-local to this checkout, and some platforms pre-inject placeholder
// DATABASE_URL values (e.g. a scaffold sqlite URL) that would otherwise shadow
// the linked environment branch. On Render the file does not exist (gitignored), so
// production keeps using the env Render injects — unchanged.
try {
  for (const rawLine of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const mEnv = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!mEnv) continue;
    let val = mEnv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (val) process.env[mEnv[1]] = val;
  }
} catch { /* no .env.local — fine */ }

const PORT = process.env.PORT || 7000;
const HOST = process.env.HOST || '0.0.0.0';
const ADDON_NAME = process.env.ADDON_NAME || 'PhoeniX';
const VERSION = '1.9.488';  // Task 657 — THE TAIL COMPLETION LAW + THE SWR KEY STABILIZATION (owner: 'Again same issues more than 5 refreshes it shows instantly only 2 streams. Fix it properly please. Without breaking any other things. Do verify in production as a real user in nuvio/stremio before concluding its fixed.' + screen recording: Running Man S17E820 '21 OF 21' collapses to '2 OF 2' on every refresh): MEASURED stepwise on prod 1.9.475 + a local repro — ① the user-path round is budget-cut with only the wave-0 deliverers shipped (the Task-391 constant: the full registry needs 60-90s of scrape work on 0.1 CPU vs a 40-45s budget; prod /debug/stream: 4-5 verdicts in 30s, buildStats urlResultsIn 0, maxRemaining 29, chains 20-27s), ② the rest drains into the background tail whose chains run under the SAME 35-45s per-source SCRAPE timeout, and on the 0.1-CPU tier with the monitor sweep effectively always running (28+ sweeps/13h back-to-back, loopLag 2.9-4s) the scrapes measure 20-35s+ → tail chains die AT the timeout BEFORE extraction → nothing persists (the Task-70 never-cache-failures law) → the durable tier never grows → every later round hydrates the same 2-card bundle → the refresh loop is pinned at the R1 snapshot forever, ③ the SWR key folded the POST-GATE activeSources ids, so the monitor's churning down-set (20 flagged down, flips under the continuous sweep — measured live: R1 stored entries 3→4, R2's fresh resolve stored 4→5 under a DIFFERENT key) orphaned the accumulating entry every flip and the Task-647 'refresh #2+ returns MORE' union could never accumulate. LOCAL PROOF the design is otherwise sound: identical code on a fast box, sweeps off — R1 2 cards @24.1s → tail completes → R2 29 cards (hydration-driven). Sources measured HEALTHY: 16 parallel standalone probes delivered 45+ cards across 7 sources for the exact failing title (cinewave 24 cards @1.3s). FIX (two levers, race path byte-unchanged): ① THE TAIL COMPLETION LAW (StreamResolver.handleSource) — a tail-started chain (budgetExpired) scrapes under min(STREAM_TAIL_SOURCE_TIMEOUT_MS default 90s, max(perSrc×2, perSrc+30s)) instead of the race's 35-45s wall, bounded by the SWEEP_SAFETY_MS 180s release; in-budget race timeouts BYTE-UNCHANGED (the Task-439 0.1-CPU law stands) — the tail now finishes scrape+extract+persist so hydration fills refresh #2+ (the Task-647 union law restored end-to-end). ② THE SWR KEY STABILIZATION (the /stream route) — the key's source universe is captured AFTER the config filter but BEFORE the r24 static + monitor-down gates (swrSourceUniverse): verdict flips still scope the round's work exactly as before, only the cache key stops churning so the entry accumulates across flips; served cards stay bounded by the Task-647 URL-fresh filter + the Task-653 majority-stale degrade. Suites: task439_timeout_unit re-run + task657_tail_completion_unit NEW. VERSION 1.9.475 -> 1.9.476 (both constants). Task 653 — THE MAJORITY-STALE DEGRADE + THE PARTIAL-SERVE REVALIDATE (owner: 'now even after 4, 5 refreshes only 3 streams are showing and only 1 source — fix it now to show and return playable streams from all the sources' + IMG_5872 Obsession (2026) '3 OF 3 STREAMS' all-PhoeniX/VidLink): MEASURED on prod 1.9.472 — the API returned 97-164 cards for the SAME title while the picker showed 3, and /debug/streamcache swr.urlFreshDrops=222 with staleAllDropped=2: the Task-647 URL-fresh filter drops past-mint cards from every serve, and the zombie class is the MIXED-stale state — a storm-starved background merge (loopLag max10min 23.9s, 42 spikes on the boot) re-mints only the fast lane (VidLink, long-lived signed URLs), store() stamps EVERY merge with storedAt=now so the entry reads brand-new, kind stays 'fresh' and noteServe skipped revalidation entirely — every serve then shipped exactly the 3 fresh VidLink cards for the whole window and the ALL-stale degrade never fired. FIX (streamSwr.cjs, both rungs): ① THE MAJORITY-STALE DEGRADE — a serve whose fresh share is below half the stored entry degrades to a miss (staleMostDropped counter) and the live resolve re-mints everything: the picker returns all sources (measured full round 97-164 cards @37-39s) instead of the 3-card zombie; at-or-above half-fresh keeps serving instantly. ② THE PARTIAL-SERVE REVALIDATE — noteServe now counts stale-minted cards under the same serveFreshMs bound and revalidates whenever any exist (single-flight + cooldown + throwing-never-touches-entry laws untouched), so a partial merge resetting storedAt can never again cancel the one revalidation that heals the stale remainder. Busy-429 last-known-good rides the same lookup degrade (honest 429 instead of the zombie serve). Suites: task647_owner_fixes_unit G1-G3 NEW (majority degrade + counter, half-fresh partial serve + revalidate, the merge-bump zombie law), task641_swr_sanity re-run. VERSION 1.9.472 -> 1.9.473 (both constants). // Task 652b — THE STALE-TOKEN RESTAMP (owner: 'Still 4khdhub hubcloud is showing this errors' + 'no single subtitles from any of our keyless/api key/ai translations providers' after 3-4 refreshes): MEASURED on prod 1.9.471 by PAIRED EXPERIMENT — the durable roster (Task 649) and the 6h search cache serve track refs minted by EARLIER boots; the capability token k decrypts to its sid only under the MINTING boot's tokKey (Task-636 HKDF(ADDON_PASSWORD)), and this deployment's tokKey changed across the redeploy boundary, so every served stale ref failed sidForToken → sid='' → the xlat (AI-translation) lane answered 'translation provider not configured' (404 x36/36 make tracks on the owner's COTW face; the same-connection fresh-mint make track STARTED its translation job while the stale-k one 404'd) and every KEYED provider track skipped the vault/store rungs (resolveKeysForRef gates on sid) — keyless rows survived on env materialization, exactly the owner's keyless-partial/api-key-and-AI-nothing split; the picker still RENDERED 118 rows (the response was healthy) while the player's fetches 404'd. FIX, serve-time: restampServedSubTracks re-mints any ref whose embedded k no longer decrypts to the serving install's sid (deep: xlat k+src.k, dual a/b/alts k) under a MEMOIZED per-sid-per-boot token — rows whose k still resolves stay byte-identical (file cache + trJob keys hot), re-stamped URLs are deterministic within the boot (one AI job bought per row, never per refresh), anon installs skip. Wired at the engine's two serve boundaries (search-cache hit + durable roster serve) and at the /stream SWR instant-serve + busy-429 last-known-good (the durable STREAM cache's cards carry the same dead tokens); the route's make-minting inherits fresh srcRef.k from the restamped tracks; materializeTranslatedTrack now reports the dead-token class honestly ('capability token stale — reopen the subtitles picker') instead of blaming the provider setup. // Task 651 — THE EGRESS-INVERSION FAIL-OPEN (owner: 'Still 4khdhub hubcloud is showing this errors, fix it' + IMG_5863 [ffmpeg] HTTP 403 + IMG_5864 [stream] Failed to open /dl): MEASURED on prod 1.9.470 — the Task-641 egress IP relation INVERTED: a freshly-minted workers.dev token answered 206 video/x-matroska (bytes 0-1023/51950266562) from a non-Render egress while EVERY fetch from Render's shared IP answered 403 (drive page 200 @300ms — upstream fine), pixel.hubcloud.mov ETIMEDOUT from Render, FSL absent — so /dl exhausted every probe (all re-issued from the SAME blocked IP) → 502 'Resolve failed' ×3 reproduced, and /proxy's final error path surfaced the upstream 403 to ffmpeg. FIX (two layers, both fail-open, player's-IP-is-the-fetcher): ① resolveHubDrive ships the RAW 302 for the workers.dev Download File final when every probe-gated candidate is dead from this egress (last resort after FSL/10Gbps/pixeldrain; the pre-641 shape — the Task-641 player-side decay 403@+41s→206@+44s makes it a re-click coin-flip instead of a guaranteed 502; every /dl hit re-mints + re-probes); ② /proxy's final >=400 path 302s the player to the raw final on 403 + *.workers.dev only, pre-stream, zero bytes sent (no loop — the raw target is not /proxy; same-URL-raw so the Task-493-r3 segment-loop class does not apply). Subtitles verified healthy end-to-end the same window: /subtitles 118 tracks @2.4s (durable tier live: lookups 1 / hits 1 / staleServes 1 across the boot), walk cards 47/47 carrying 48 tracks each (en=20/ne=5/ko=15/zh=4/ja=4), a dl-card track materialized 200 text/vtt 127KB real dual ENG+NEP WebVTT.  // Task 650 — THE PICKER-WINDOW CONVERGENCE + THE WATCH-AGAIN FIX (owner: 'streams play but show fully watched, cannot watch again for all hubcloud streams; fix the formats metadata — English/Nepali/Korean/Chinese shown but the subtitles are not there — show REAL metadata; our subtitles still show zero rows in production for users'): ① THE IDENTITY CONVERGENCE (subtitleProviders.js): the engine fp (search cache + durable roster) keyed on imdbId||tmdbId so a tt-form request and a tmdb-form request for the SAME title minted two fingerprints — the roster entry seeded by one form was invisible to the other, and tmdb-addressing apps (Nuvio-family) always rode the full cold fan (MEASURED on prod 1.9.469: tmdb:522162 = 16.9s cold vs tt7504726 = 1.6s durable-serve) past every player's subtitle-query window → zero PhoeniX rows; the cached+deduped tmdb→imdb conversion now runs BEFORE the fp so both forms share one identity (live-proven 118-track /subtitles + 200 text/vtt dual WebVTT on the same title — the engine and every provider class were healthy; delivery identity was the defect). ② THE WATCH-AGAIN FIX (StreamResolver.js): movies no longer carry a shared behaviorHints.bingeGroup — one group across every stream of a movie made group-parsing players assemble a multi-"chapter" playlist whose failed stream-cycling stored END progress ('Chapter 24' UI, fully watched, cannot watch again); series keep the documented episode chain. ③ /dl URL per-boot identity epoch (?wb= — ignored by the /dl handler, resolution untouched): players keying progress by URL stop matching stale end-progress after every deploy while resume still works within a boot. ④ CARD_SHAPE_VERSION '1'→'2' (Task-305 contract: the card wire shape changed; pre-650 cached movie cards with the shared group invalidated once).  // Task 649 — THE LOADING-SCREEN KILLER + THE SUBTITLE WINDOW (owner: '4khdhub hubcloud streams are not playing and stuck on loading screen; subtitles are not showing any single from our addon — keyless, api key, ai translation, dual subtitles, learn mode; also streams show English/Korean subtitles in formats but it does not have in streams — fix the metadata, not hardcoded'): ① /DL (step-wise measured on prod 1.9.468): the hubcloud card map was 502 6.7s / HANG 75s / 302 after 8.5-10.4s / 502 3.2s — every hop individually bounded but the ladder SEQUENTIAL (~75s worst = the player's infinite 'Starting stream...'), and the Task-641 403-phase token double-failed both dlOk arms on 2/4 cards → 'no playable hubcloud candidate'. FIX: one overall DL_RESOLVE_WALL_MS (26s default, env) races resolveDl so worst cases end as honest fast 502 + Retry-After: 2; ONE spaced (+2500ms) flap rung after both dlOk arms (Task-488/Task-92 doctrine); a positive DL_CACHE_TTL_MS (30s — inside the measured 41s token-decay) makes retries/re-clicks instant; hubcloud drive page + 4khdhub re-measured LIVE from prod egress mid-defect (200, 105ms — upstream fine, the ladder was the defect). ② SUBTITLES: the walk cards carried 48 real tracks (200 dual WebVTT 129KB measured) and /subtitles served 114 tracks — the ENGINE was never dead; the fresh-boot picker answer (8-14s+ under boot contention, Task-635 measured 14.0-14.3s) missed every player's subtitle-query window → zero PhoeniX rows while fast addons answered. FIX: THE DURABLE ROSTER TIER (src/utils/subRosterStore.cjs — Turso, streamCacheStore law: fail-open, bounded 1200 rows, 72h hard age, SUB_ROSTER_DB=0 kill switch): rich completions persist by the engine's own fp; a fresh-boot picker open with no memory entry and no flight answers the last rich roster INSTANTLY (≤1.5s race) and a background re-fan upgrades through the normal wave ladder (revalidate flag prevents recursion; seeded memory entry non-rich so the upgrade replaces it). ③ THE HONEST FACE (the 'English/Korean shown but not in streams' defect): X-Subtitle-Error measured 'dual pair FAILED: main side materialized empty' — dead-file rows stayed listed. The engine's failReasons memory now gates the ship stage: a candidate whose materialization already failed stops shipping in NEW rosters (existing cards untouched; restart gives a recovered upstream a fresh chance).  // Task 648 — THE OWNER TRIO: THE SUBTITLE CARD-FACE FIX + THE FLI.CX SOURCE + THE BINGEBANG SOURCE (owner: "Also add these new source and make it work, make sure to get playable streams upto 4k with multiple servers and enriched metadata and subtitles. Also make it work for animes with enriched metadata and sub, dub, soft/hard subs with all multiple servers. Also try the cf challenges sources and down sources to use user agent strategies and methods to bypass for all cf challenges sources and also cf challenges servers for most of the sources servers and providers. Only add if it works. Also check still subtitles are not showing up any single subtitles from all of our providers. Do proper check before it was working but now its not working. I think there is issue in code it self do follow the step wise to find the error, defect and bugs."): ① THE SUBTITLE DEFECT (step-wise measured): the battery (task648_subs_battery 11/12) + /debug/subs (18 tracks @6s, tsdb+natsuki) + 12/12 sampled materializations + CORS * + COTW cold/warm (288 tracks 6/6 cards R1 AND R2) all proved the ENGINE delivers — the defect was the CARD FACE: the Task-49 comment claimed the universal engine tracks ride "meta.subtitles, attached above on the full path" but that attach NEVER existed, so toParsedStream formatted every card from source-provided tracks only and the owner's own formatter template stamped "🫣 No subtitles" onto cards that carry 48 engine tracks (measured live: 22/22 Antarctica Inception cards titled No-subtitles with 48 tracks each; the tracks were always playable — the card face lied about them). FIX: mergeCardSubs now runs ONCE at card-build start (before the formatter), stamps urlResult.meta.subtitles so {stream.subtitles}/{stream.subbed} see the real roster, and the wire-assembly site reuses the same array — the card face and the wire agree. ② FLI (fli.cx, owner-provided adapter ported verbatim to src/nuvio/fli.cjs): MEASURED before code — got-scraping passes the TLS-shaped gate (undici+full-browser-headers still 403), /api/sources/{imdb} serves 12+ servers (Flicx/Vega/Sirius 4K measured, RESOLUTION=3840x2160 ladder), /api/subtitles 696 movie/615 TV tracks across ~45 langs (2-per-lang cap, SDH preferred, pre-wrapped /proxy — bare player fetches 403; prod /proxy delivered real WebVTT measured), anime rides the same imdb route (Frieren Beta/Vega/Sirius/Spica 1080p + ani.pm embed skipped — AniPm exists); ephemeral source tokens → 3min ttl (Task-65 law); usesNuvioExtractor self-registration (the Task-167 trap). ③ BINGEBANG (bingebang.sx, owner-provided adapter ported verbatim to src/nuvio/bingebang.cjs): the ticket stack (XOR page config → ticket → X-BB-Player/X-BB-Ticket sources → SHA-256-CTR enc payload decrypt, big-endian counter law → per-server resolve) with ALL-languages subtitles (the reference's Arabic-only filter dropped per the all-servers law); CF managed challenge MEASURED terminal on every transport from both egresses (undici/got-scraping/curl SHORT_UA+full UA matrix + prod /debug/rawfetch — the Task-646 mkvdrama IP-score class) → EGRESS_CHALLENGE honest empties + BINGEBANG_PROXY|ALL_PROXY clean-egress unblock wired + gatedHosts; the prod got-scraping rung measures via /debug/source/bingebang. ④ REGISTRATION TRAP FIX (latent, measured): mkvdrama was in NEITHER the NUVIO_ROUTED seed NOR self-registered — supports() would drop every mkvdrama card once the challenge ever lifts (the Task-167 dexter class exactly); usesNuvioExtractor=true added for mkvdrama + fli + bingebang. Suites: task648_owner_trio_unit NEW + task408 roster pins 83→85 + the resolver-adjacent floor re-runs. VERSION 1.9.467 -> 1.9.468 (both constants).  // Task 647 — THE OWNER FIX TRIO (owner: "do the slice-before-post fix to kill the named storm owner. Also fix this 429 error for 4khdhub hubcloud while downloading the streams but it plays the streams without error. Also fix the catching after first refresh it shows the same result not more than 1st refresh make it return more streams than previous. Don't keep catch cause some streams expires after 2-5 min."): ① SLICE-BEFORE-POST — the Task-645 0.1-CPU profile NAMED the residual storm owner: runOne's verify marshal shipped the ENTIRE unsliced probe-response body through verifyViaWorker postMessage (20.8s self + 27.6s GC #1 — the 200+full-body upstream class structured-clones multi-hundred-KB buffers per candidate at storm concurrency; the Task-635e 64KB Range bounds only the REQUEST). The verify math reads ONLY head 16KB + mid 16KB @30% + totalLen, so the parent now slices FIRST (subVerdict verifySlicesOf — the ONE shared law, COPIES not views so the big body GCs immediately) and ships ≤32KB + a length; the worker reconstructs the byte-identical sample through probeSampleFromSlices (probeSampleOf(buf) === probeSampleFromSlices(verifySlicesOf(buf)), pinned across every fixture class; the legacy {buf} shape stays accepted). ② THE 429 DOWNLOAD FIX — 4khdhub/hubcloud finals ride /proxy (Task 641) and PLAY fine while DOWNLOADS 429: the downloader bursts dozens of parallel Range starts the playback path never does, tripping BOTH the Task-621 per-client proxy tier (sized 900/min for playback bursts only — now 3600/min per client + 9000/min global, still strictly bounded, ENV-tunable) AND the upstream's per-IP throttle (now shaped by a per-host upstream START-GAP, PROXY_UPSTREAM_MIN_GAP_MS 350ms default — starts spread ≤ ~3/s per host while transfers run full speed, playback never waits more than one gap) + ONE bounded extra 429 rung honoring the upstream's own Retry-After (cap 8s) beyond the Task-488 flap ladder. ③ THE SWR GROWTH + EXPIRY FIX — the entry now ACCUMULATES (merge:true on every store site: the revalidation's finds UNION into the stored entry, re-found streams re-mint + replace by name|title identity, new finds append — refresh #2+ returns MORE streams than the previous round, never the frozen R1 snapshot; the byte cap trims the STALEST mints before ever refusing growth), and every served card must be URL-FRESH (mint inside min(maxAgeSec, STREAM_SWR_URL_FRESH_MS 120s — the Task-641 measured decay 403@+41s→206@+60s→403@+120s): stale cards are dropped from the serve, an ALL-stale entry degrades to a miss and the live resolve re-mints everything (dead direct-URLs are never served), the Task-572 busy-429 last-known-good rides the same filter). Suites: task647_owner_fixes_unit NEW (slices byte-identity + wire-shape + SWR union/freshness/trim + proxy source-law pins), task644_verdict_worker_unit + task632_parse_worker_unit + task641_swr_sanity re-run, battery 31. VERSION 1.9.466 -> 1.9.467 (both constants).  // Task 646-r2 — THE PROXY-READY EGRESS PATH (the /debug/source/mkvdrama prod measurement on the 1.9.465 boot: EGRESS_CHALLENGE from PRODUCTION'S got-scraping rung too — "Cloudflare managed challenge served for https://mkvdrama.net/search?q=Bad%20Genius%202017" in 2.3s honest-empty — completing the egress-class table: sandbox undici/got-scraping/curl_cffi/cycletls + prod undici + PROD got-scraping ALL challenged; the CF gate is IP-score-driven, terminal for datacenter egresses). The source is LANDED and challenge-aware; the unblock path is now wired: MKVDRAMA_PROXY (source-specific) or ALL_PROXY (shared) rides got-scraping's proxyUrl — a residential/ISP egress makes the handshake chain resolve (the reference works from clean IPs with TLS-only impersonation, no JS). Unset = direct egress, honest empties at zero risk. VERSION 1.9.465 -> 1.9.466.  // Task 646 — THE MKVDRAMA SOURCE (owner: "add this new source and make it work, make sure to get playable streams upto4k with enriched metadata and subtitles", pointing github.com/Dhairya3391/mkvdrama.git): the reference RE (python/curl_cffi v2.0.0) ported verbatim to src/nuvio/mkvdrama.cjs — mkvdrama.net Asian drama/movie direct-file MKV packs: search/titles JSON → AES-256-GCM handshake (boot dec_key + _akx cookie → token {n,v} → gate 204 → pass payload sha256-keyed decrypt) → soraddlx blocks (episode-range labels × quality tiers × link rows) → _c session-bound links → ouo.io two-form resolve → container page XOR attrs → /<p>/<s>/p/<n> JSON decrypt → host links (pixeldrain ranked first) → pixeldrain.com/api/file/<id> DIRECT finals (direct-play, no Referer — the buildStreamResults pixeldrain law). TMDB mapping = the reference similarity+year law (±1y bonus, 0.45 confidence floor); episode selection prefers single-episode blocks over packs; every quality tier resolved in parallel 4K-first within the sweep deadline; enriched cards carry quality/codec(HEVC default per the site's 1080p x265 class)/sourceType/size/origin-audio label/releaseName. SUBTITLES: the site's packs are MKV with embedded soft-sub tracks (the namesake; no external sub-file lane exists in the reference) — external subs ride the unified subtitle engine (the Task-644 worker verify protocol), embedded tracks ride inside the MKV. EGRESS-CLASS MEASUREMENT (the registry verify-before-landing law, carried as far as physically possible): mkvdrama.net is CF managed-challenge gated for flagged datacenter IPs — 403 "Just a moment" measured from the sandbox on EVERY transport (plain undici, got-scraping chrome, python curl_cffi chrome-131 full TLS impersonation, cycletls chrome-JA3) AND from production undici (/debug/rawfetch); the challenge is IP-score-driven (the reference works from residential IPs without JS). The ONE unmeasured rung — production got-scraping — is exactly what this ship's /debug/source/mkvdrama face measures; the module detects the challenge class honestly (EGRESS_CHALLENGE → [] — never dead cards) and the adapter declares gatedHosts so the liveness gate never marks the source dead for its hosts' gate. Suites: task646_mkvdrama_unit NEW all-pass (AES-GCM round-trip + tag law, block parse, 4K-first rank, episode numbers, container select with host rank, pixeldrain direct map, slug year-verified pick + rejection floor, challenge detect); task408_4k_sources_unit roster pins 82 → 83; battery re-run green except the PRE-EXISTING task426_translation_unit failure (stash-verified on the pristine d479b7ff tree — translateCues network unit, not this change). VERSION 1.9.464 -> 1.9.465.  // Task 644 — THE VERDICT GATE MOVED OFF-LOOP (owner approved: "move the verdict+fingerprint math into the existing subParseWorker protocol … and/or yield between candidates — the same off-loop doctrine, one layer up"): the Task-643 profile NAMED the subtitle-candidate verdict gate as the post-642 storm blocker — contentFingerprint 3.27s + detectLatinLanguage 2.59s + detectSubLanguage 0.90s of main-isolate self-time ran inside runOne's microtask chains (processTicks → runMicrotasks → runOne) during the sweep+concurrent-resolve window, saturating the 0.1-CPU loop so timers starve like a sync freeze. FIX, both arms of the doctrine: (a) the gate moved VERBATIM to src/utils/subVerdict.js (dep-light, worker-importable) and runOne round-trips the probe bytes through the Task-632 parse worker's NEW verify protocol ({id, buf, verify} → {vtt:null, verdict, fingerprint}) — the worker decodes the sample through subVerdict's ONE shared probeSampleOf law (head 16KB + mid 16KB @30%, byte-identical to the old in-process slicing) and enforces the SAME stocked-language law over the wire; the main loop keeps only fetch + sniff + marshal. Worker-layer error/wall expiry (SUB_VERIFY_WALL_MS, 4s default) = HONEST INCONCLUSIVE (keep + throttled → rides the background re-probe, the Task-315 fix4 class), NEVER a sync re-run of the math on the loop; degraded env (worker can never exist) keeps the legacy in-process math byte-identical. (b) explicit setImmediate MACROTASK YIELD between pool candidates so the microtask queue can never refill faster than macrotasks drain even off-doctrine. Verdict behavior pinned byte-identical pre/post-move (10-fixture baseline: en keep, pt→pt-br, es, ja, ru relabels, ko-claim-latin→en via the stocked law, fingerprint clone law); suites: task644_verdict_worker_unit (battery 29→30), task632_parse_worker_unit 12/12 re-run, battery 30/30. VERSION 1.9.463 -> 1.9.464.  // Task 642 — THE EVENT-LOOP FREEZE-STORM FIX (owner: "the server has an event-loop freeze storm (14.8s max) that I've logged as the next diagnostic — I want to name and kill the blocker itself"): MEASURED — production stall telemetry 14.55s/8.5s/5.4s with the sweep's chains the only CPU work, and the 246-chain local cpu-prof ranked spawnSync #1 at 10.1s self-time (6× the next JS-path burner). FIX: the two loop-freezing sync-curl violators — hindmovie fetchText execFileSync + AnimeKai curlGet execFileSync → promisified execFile (same curl binary, same array argv, same maxBuffer/timeout/encoding — only the WAIT moved off the loop; cf-fetch.cjs Task-189 precedent). Post-fix local re-run: same chains 6/6 delivered, maxStall 874ms → 2ms. Battery 29/29. VERSION 1.9.462 -> 1.9.463. (This line ALSO repairs the Task-642 ship's missed constant bump — the 641-r2 precedent is that package.json AND this constant bump together; before this line, /health + the manifest still advertised 1.9.462 while the freeze fix was live, making the deployed build unverifiable from outside.)  // Task 641-r2 — THE SWR SIZE-CAP FIX (post-deploy prod verify of 1.9.461 caught it): the SWR instant-serve cure verified PASS on Inception (R3 0.9s) / GoT (R3 2.3s) / Frieren (R3 0.8s) and the /dl fix verified PASS (302 → /proxy → 206 real Matroska bytes in 1.1s), BUT the owner's own failing title never served instantly — MEASURED: /debug/streamcache swr skippedSize=3 (exactly the three COTW store attempts) and a 77-card COTW round serializes to 5.00MB, 3.3× the old 1.5MB per-entry cap — the rich 4K catalog class (per-card quality chains + filenames + sizes) was silently size-refused. FIX: maxEntryBytes 1.5MB → 8MB, totalBytes 8MB → 32MB (still strictly bounded, oldest-first eviction, ~8% of the observed 400MB RSS; env-tunable as before). SWR unit sanity 8/8 re-run, battery 29/29. VERSION 1.9.461 -> 1.9.462.  // Task 641 — THE HUBCLOUD PLAYBACK FIX + THE REFRESH-LOOP CURE (owner: "After refreshing first time it shows less streams and after second refresh it timeouts and 3rd refresh shows only 3 or 4 sources... hubcloud streams are showing errors fix it properly"): ① MEASURED on prod 1.9.460 — the /dl hub re-resolver's "Download File" workers.dev finals FLAP 206↔403 PER-REQUEST AT THE PLAYER'S IP (fresh-mint decay curve: 403 @+41s → 206 @+44/60s → 403 @+120s from a non-Render IP while the SAME token passed 4/4 from Render egress; the /dl double-probe passing from Render proves nothing about the player's fetch) — the raw 302 shipped libmpv a coin-flip URL = the owner's "[stream] Failed to open /dl/…" playback-error screenshots (The Call of the Wild 2020, 4KHDHub/HubCloud). FIX: resolveHubDrive now delivers workers.dev finals through our own /proxy (the byte fetch rides the SAME egress that just passed the probes; Range passthrough measured — 206 + correct Content-Range at byte 100MB of a 51.95GB file at 8.1MB/s; the Task-488 spaced flap retries + Task-308 UA-less retry already armed there; non-workers.dev finals + FSL/10Gbps/pixeldrain arms unchanged). ② MEASURED — /debug/streamcache swr: misses 161 / hits 0 / skippedNoStore 142 — virtually EVERY round ships partial (the monitor-down gate + the hard-ship cut), the Task-69 no-store admission therefore stored NOTHING, every refresh re-ran the full 35-38s resolve, and the Task-572 busy-429 last-known-good had no material = the owner's R1-fewer/R2-timeout/R3-few-sources/R4-timeout/R5-same loop exactly. FIX: the SWR stale-only admission — a starved round WITH CARDS stores as staleOnly (never serves fresh, the client header stays no-store — the Task-69 client law intact), the NEXT refresh serves it instantly and one bounded single-flight background revalidation converges the entry; converged rounds keep the exact public-TTL path; empty rounds still never stored; just-saved-config no-store rounds still refused. SWR unit sanity 8/8 (rejection/admission/never-fresh/always-revalidate/converged-replace laws). Suites: battery 29/29, task439_timeout_unit + task390_unit untouched-green. VERSION 1.9.460 -> 1.9.461.  // Task 640b — THE CROSS-DEPLOY BUNDLE BRIDGE (owner: 'make sure to get more streams in first try also'): MEASURED on prod 1.9.458→459 — keyOf() folded the addon VERSION into the durable content key, so EVERY deploy wholesale-orphaned every durable bundle row (the 1.9.459 boot hydrated 0/18 despite 200+ fresh rows written by the 1.9.458 boot; /debug/streamcache hydrateHits stayed 0 across all boots) and each fresh boot re-ran the full starved sweep on every title — the owner's recurring 'first try returns almost nothing after an update' class. FIX: the durable key folds CARD_SHAPE_VERSION ('1', a dedicated constant in streamCacheStore that changes ONLY when the card object's wire shape changes) instead of the addon VERSION — shape-stable deploys now hydrate across restarts AND deploys, and the first try after an update serves the converged bundle instantly (the mem tier already serves within-boot; this fixes the across-deploy half). Task-305 stale-shape protection preserved EXACTLY: the shape constant's comment is the bump contract, the resolver's per-card build catch is the second guard, rows still expire on their own ttl + cleanupExpired + MAX_ROWS. setSchemaVersion stays exported as a compatibility no-op and is no longer called with VERSION. Suites: task439_timeout_unit 70/0 (4 new pins), battery 29/29. VERSION 1.9.459 -> 1.9.460. (Task 640 — the adaptive hard-ship reserve — shipped in this boot already.)  // Task 640 — THE FIRST-TRY PATIENCE RECOVERY (owner: "do stream count check in production as a user in first try and other try make sure to get more streams in first try also"): MEASURED on prod 1.9.458 before the fix — real user route, truly cold title (tt0109830): FIRST try = 2 streams at 40.3s wall, SECOND try = 24-71 streams; debug telemetry at max_timeout=45 on three cold titles: the static Task-620 hard-ship line (27000ms = 45s - the worst-case 18000ms reserve) fired at 27.3-35.0s with 1-12 of 43 chains settled, 0-4 cards built (buildStats urlResultsIn=0), 30+ chains abandoned to the background tail — the user's OWN configured patience (18s of a 45s config) sat unused behind a worst-case reserve every round. FIX: the MEASURED adaptive hard-ship reserve in StreamResolver — the resolve's own late-fired rounds (hard ship + budget overrun ONLY; early ships excluded) record their post-cut cost delta (gate lateness + phases + build, window bounded 24) at the return site, and the next resolve's reserve floor becomes clamp(p90+2500ms, max(6000, budget*0.15), static 620 floor) — never below 15% of budget (the line can never ride past 85%), never ABOVE the static floor (adaptivity only recovers patience, never extends the reserve), env hatch STREAM_HARD_SHIP_RESERVE_MS still wins outright, <8 samples (fresh boot) keep the exact static floor, budgets ≤15s keep the EXACT Task-390/620 static semantics (neither read nor record). Wall guarantee holds by construction (a round fits when its actual post-cut ≤ reserve; p90+margin covers 90%+; an outlier grows the p90 and the reserve self-heals toward the static floor; the raw-budget gate remains the backstop). OBSERVABLE: /debug/stream echoes hardShipLineMs (the line this round used — deeper than the static 27s @45s shape means the measured reserve is active) + hardShipSamples. Suites: task439_timeout_unit 66/0 (14 new pins), task390_unit 38/0 (env-hatch pin re-aimed), battery 29/29. VERSION 1.9.458 -> 1.9.459. (Prior ship, Task 639 — the lantern flicker/glitch fix in public/configure.js: rAF-coalesced measure queue, settling hysteresis, mini-bar dead-zone.)
  // Task 632 round-2b — the probe-pool FOREGROUND SETTLE 1.5s -> 10s (waitWhilePlayback only; playback serving keeps its own 1.5s hysteresis). Production 1.9.441 measured: the first sweep started at 150s and four sequential /subtitles rounds around it still produced an 18.2s loop stall (5 spikes) — the 1.5s settle let probes start in the gaps BETWEEN the user's sequential resource queries, so the sweep's extraction-chain CPU kept interleaving with the user's window. 10s means probes never start while the user is actively browsing (every real picker/play session), and the sweep resumes only after a genuine 10s quiet. Also verified on production: Squid Game S1E1 = HONEST ZERO (the /debug/subs per-provider census shows every keyless adapter returning 0 candidates for that episode — the engine is correct; the title just has no inventory for this install's provider set).
  // Task 632 round-2 — the PARSE WORKER: production 1.9.440 re-verified the four-round user walk and the loop STILL stalled 20.8s (loopLag max10min 20801ms x15 spikes during the rounds) with cold series rounds race-expiring to 0 tracks — because the heavy MATERIALIZE parse ran ON the event loop: downloadBytes' gunzipSync (<=8MB inflate per gzipped download), bytesToVtt's fflate unzipSync (<=16MB aggregate zip packs — Jimaku/SubSource/SubDL) and normalizeToVtt's full-text regex parse (<=8MB text, measured ~300ms per 11MB locally = seconds on the 0.1-CPU tier), all back-to-back across the route's warmTracks materializations (the top-ranked rows are DUALS — exactly what warms first). FIX: one reusable worker_threads worker (src/utils/subParseWorker.cjs) runs the whole heavy pipeline OFF the loop with every law preserved byte-for-byte (gzip maxOutputLength 8MB bomb bound, the SAME fflate zip filter law via the existing extractSubtitleFromZip, the Task-317 HTML-page sniff, normalizeToVtt output byte-identical — unit-proven). Fail-open: spawn failure/degraded env → the legacy in-process path (bytesToVttSync, the pre-worker body); a worker-layer error or wall expiry (SUBS_PARSE_WALL_MS, 15s default, 4s floor) is an HONEST MISS (never a sync re-parse of the same bytes on the loop — that was the stall); a wedged worker is terminated + respawned lazily; a crashed worker recycles the same way. downloadBytes now returns the RAW payload (the gz handling moved into the worker — one decompress instead of two). Suites: task632_parse_worker_unit 12/12 (payload classes byte-identical, bomb/garbage/html null, the 8MB monster parse keeps the loop free while the sync path blocks it, source laws), battery 29/29, task266 ALL PASS, task624_wave_probe upgrade>=wave, task466_subs_models 31/0. VERSION 1.9.440 -> 1.9.441.
  // Task 632 — the BOOT-STORM / CPU-STARVATION package (the deep root cause behind "no any single subtitles for any movies/series and animes"): the subtitle engine + route fixes of Tasks 624/625/631/631-r2/r3 answer fast ONLY on a healthy event loop, and production 1.9.437 measured the loop NOT healthy — 20 stalls >=9.5s in the first 5 minutes of a fresh boot (loopLag max10min 9492ms x20 spikes at uptime 322s), driven by the SourceMonitor first sweep firing 20s after boot (82 sources x 5-8 titles x real extraction chains, 3 workers), the unbounded sync-store rehydrate burst (up to 200 durable blobs gunzip+parsed on the loop at once), the antarctica vendor-seed guard (readFileSync 5.3MB gz + gunzipSync to ~40MB + writeFileSync + full-scan COUNT(*)s EVERY boot) and the debounced stream-cache writes (gzipSync level 9 batches ON the loop). Under that storm the /subtitles answer stretched to 17.5-45s (measured Oak Street tt27165187: 17.5s/45s/17.7s; /debug/subs live probe 20.3s -> timedOut -> 0) — past every player's subtitle-query window, so the picker rendered ZERO PhoeniX rows exactly as the owner's IMG_5797 (the only rows there are the stream's built-ins + the OTHER installed addon's PenguPlay card). FIVE fixes: (1) playbackGate gains FOREGROUND API pressure — /stream, /subtitles and /subtitle-file requests bump beginFg() and the SourceMonitor probe pool now yields before starting each new probe while ANY foreground request is in flight (the proven Task-54 playback-gate doctrine one layer up; in-flight probes still finish bounded; manifests deliberately NOT counted so external uptime pingers can never pause probes forever); (2) the first sweep defer 20s -> 150s (PHOENIX_SWEEP_FIRST_DELAY_MS; the ~20-min cadence untouched); (3) the antarctica seed gains a meta-marker fast path (antarctica_meta table: tag+expected recorded after a real import, two tiny COUNT queries skip the whole vendor read/decompress/scan on every later boot; any miss falls through to the legacy path unchanged) and its cold IO is async (readFile + gunzipP on the libuv threadpool + writeFile); (4) the boot rehydrate burst is batched (4 at a time, 250ms gaps — same end state, air between the decodes); (5) the stream-cache store's row gzip/gunzip moved OFF the event loop (promisified zlib twins, byte-identical output — serializeCardsAsync/reviveCardsAsync, saveEntries + loadBundle use them; sync twins stay exported). NOTE: fixes (1), (2), (4) and the seed async trio rode the shared-sandbox tree into the 1.9.438/1.9.439 commits (their trees were verified by the same suites); THIS commit completes the package with the store twins + the seed marker + the unit floor. Suites: task632_boot_storm_unit 17/17 (gate semantics incl bounded wait + hysteresis + over-release, byte-identical gzip twins + garbage fail-open, source-text laws), battery 28/29 with task408 = the documented :7331 contention flake (80/80 standalone), task266 ALL PASS, task624_wave_probe wave->upgrade OK. VERSION 1.9.439 -> 1.9.440.
  // Task 623c (merged-vs-isolated drop root-caused on production 1.9.427: the re-ported provider's own raw TMDB title fetch rode the SAME 429 rate-limit window as the other 81 sources — bare 429 → honest zero EVERY merged round while the isolated /debug call succeeded; the wrapper's getTmdbNameAndYear result (repo 429-backoff + cache law) is now passed DOWN as preTitle (the redundant upstream fetch is skipped entirely) and the standalone fallback retries 429/5xx once with backoff; merged /stream delivery re-verified locally 1 card direct. Battery 29/29. Task 623b comment follows)
  // Task 623b (playback-class follow-up, measured on production): the re-ported animecube DM masters 403'd the /proxy hop from Render's OWN egress — cdndirector.dailymotion.com now IP-gates every datacenter egress (fresh-minted sec tokens + cookie-jar session + all referer shapes measured 403 on sandbox AND Render; the site's player only works from the user's residential IP) → the DM manifest host joined nuvioHelpers NO_REFERER_HOSTS (the nexabloom hard-403-all-datacenter precedent verbatim): the card ships DIRECT, the PLAYER's residential IP fetches the whole HLS tree. Battery re-run 29/29. Task 623 comment follows)
  // Task 623 (the user's down/zero-source live re-recheck as NEW sources, every verdict measured today: ① onetouchtv — the API's episode payload grew EMBED-PAGE lanes (vidbasic.top myasiantv.es) the old code shipped blind as mp4 cards = guaranteed-dead; now parsed for the site's own linkserver picker and only dood-family sub-servers ship (DoodStream resolves them), embed URL never shipped; PLUS the wrong-episode guard: Squid Game S3E1 was playing the S1-only entry's episode 1 (abs 17 > 9 episodes) — S>1 bare-number fallback now requires the entry to cover the absolute number or name the season, honest skip otherwise; Vincenzo S1E1 kisskh lane verified unchanged; ② playimdb — the api.php mirror list MOVED stream_urls → cast_urls (Inception measured); obfuscated provider still reads stream_urls → mine now accepts both and builds provider-shaped fallback cards with the VapLayer header contract (2 cards, player-IP delivery class — mirrors CF-block datacenter egresses on both, residential-player fetch is the site's own contract); ③ animecube — FULL RE-PORT on the restructured site measured end-to-end: /api/catalog title+alias match → /api/watch/<code>/context episodeTabs (positional law for franchise-continuous numbering — BTTH 162-219; number-match when min==1) → /api/watch/<code>/sources with the client's X-Obf random-32hex header and the AES-GCM(SHA-256(token)) payload decryptor recovered from the deployed chunk → privateId-unlocked geo.dailymotion.com/video/<id>.json?legacy=true&embedder=/title/<code> → signed master (2.6s Swallowed Star S1E1 2160p, BTTH S5E1 2160p, 4673ms); ④ asiantv VERIFIED HEALTHY end-to-end (Squid Game S3E1: master 200 720p + segments 0x47; R1 misses on the 82-source queue ordering, R2 delivers via the source TTL cache — the debug endpoint's 150-char url display truncation was the false-dead scare); ⑤ gogoanime VERIFIED: same domain, /home = homepage alias, S1 E1-24 prune stands (in-window 2nd-season E10 rows present, chain unchanged) — honest zero outside the retention window; battery 29/29. Prior Task 622 comment follows)   // Task 622 (the source deep bug-hunt: full 82-lane local sweep + 4 parallel upstream RE agents; CONFIRMED code fixes — vivarium per-build constants re-extracted by the heap-hunt method (tail c4fb171a→0ed44bf3, x-cv 54d46c90b2dd→1a31ad417602; verified from Node BEFORE the edit: 77KB SSE 8 sources for Iron Man, then 14-18 cards/round incl 2160p 4K HDR HEVC locally), moviesdrive_v2 hubcloud.cx DNS-dead constant → hubcloud.ist + the TTL'd adopted base now armed in resolveFileUrl (0→3-4 cards verified), rogmovies .autos Render-ETIMEDOUT → .beauty reseed (GodFather 3 direct cards), animesalt token-swap scorer guard (wrong-title 'Bad Guys: Breaking In' 0.8→0.2 refuse, every good pair unchanged), animesdigital the api.anivideo.net hop (Sec-Fetch-shape fetch → server-rendered JWPlayer file: → sub+dub m3u8 verified), cinecat probeQueue partition so URL-known-dead decoy/quota servers can never starve the 12 live probe slots (silent-truncation class), filmu videasy empty-sources trace surfacing + antarctica 0-dirs-armed diagnostic). HONEST-ZERO verdicts (verified, not bugs): gogoanime site pruned episodes 1-24 (lane healthy S02E10→2 cards), antarctica index supply + unarmed env lanes (chain proven HOTD 1 card 2160p), videasy platform dark (DNS SERVFAIL platform-wide), asiantv/onetouchtv/playimdb catalog absence, animecube site restructure (hash slugs + client-only sources = full re-port), peckle/aether token-gated. Battery 29/29 incl task614 re-aimed 36/0. Prior Task 621 comment follows) // Task 621 (the login hang: MEASURED production store degradation — POST /api/config/load 3.6→9.2→22.3s and /debug/userstore 27.8→52.7→101.7s while /health held 0.21s; the event loop is fine, the Turso RTT is not). THE VERIFIED-LOGIN CACHE (credCacheGet/Remember/Del in userStore.cjs: a repeat login verifies the password against the remembered 49B v2 hash with the SAME timingSafeEqual sha256, then serves the exact response shape with ZERO store queries; EVERY user_configs/users/trusted_uuids write path invalidates; 10-min TTL, LRU 200, value-cloned configs, badge_pack string preserved; 39/0 unit incl. the real-route e2e — save→login→cached-login byte-identical→update→login serves the NEW bytes→wrong-password 401 without poisoning). THE SQL-POOL RECYCLE WATCHDOG (sqlPool.cjs: per-query latency bookkeeping + 30s query deadline so a HUNG query rejects and feeds the watchdog instead of hanging the caller; 2 consecutive ≥5s slow-or-failed queries → single-flight client re-dial capped 1/60s, file: DBs excluded, stats() surfaced on /debug/userstore). THE LOOP-LAG MONITOR (/health loopLag {lastMs,max10minMs,spikes} + a throttled ≥2s warn log — the 20-25s stall class is now VISIBLE: a cinesrc challenge round measured 2-6s per health probe during its ~46s inline pack solve). RUN-16 SECURITY AUDIT FIXES (4 hunter agents, every candidate re-verified in source before a line moved): CRITICAL cinesrc thread-worker preamble dialled the real fetch unguarded (now requires egress-guard by absolute path in the shim — isPublicHttpUrl+assertPublicDns+12s timeout; task619_cinesrc_unit 47/0) + the InlineWorker blob bodies ran in the HOST realm (process/require/Buffer/globalThis reachable — shadowed with browser-worker-consistent values, computation surface unchanged → byte-identical solutions pinned by the unit); MEDIUM /api/config/:sid was the ONE password-verify surface outside the Task-398 login lock (consult+record+clear added); gotaku apiFetch unbounded body (4MB counting-destroy), cinesrc fetchBounded post-hoc cap (streaming count-destroy), dashbridge redirect recursion (5-hop cap), cinesrc laneCache unbounded (FIFO 500 + TTL sweep); LOW /proxy+/range-proxy rate tiers (900/min client, 4500/min global, playback-safe sizing), credential-reset per-uuid window, wrong-episode fallbacks honest-zeroed (AnimeGG/HiAnime/AniKage/animesuge — the ||episodes[0] class shipped ep1/final-ep bytes under the requested title), AnimeGG slug pick + CineLite AniList pick scored (sequel mis-hit class), hindmoviez bridge dials gated+timed, Aether/cinejoy dials timed, OneTouchTV/Antarctica/IMDBPlay bounded reads, moviesmod/nuvioHelpers/streamSwr map caps, versionSidWriteAt eviction + loadVersionSidOwners cap + freshStartWipe cache hygiene + credCache hash Buffer clone (run-16 F3/F4/F5/F7/F14), opensubtitles XML depth cap, reviveValue __proto__ skip, subtitleTranslation isPrivateHost + DeepL key redaction, and the config UI trio (res_1440 inherit law mirrored from the server — a silent Save used to flip legacy QHD off; cap-name lookup dead path; duplicate key). ACCEPTED-DOCTRINE verdicts documented in the worklog (version-sid subtitle-key inheritance = the owner's own Tasks-558/561 sync law behind the install-URL bearer model; movieblast/playimdb vendored dials bounded by callNuvioProvider's 25s race). Battery 29/29 (+task621_login_cache_unit). prior: // Task 619b (the leak law: measured production OOM — a 502 + silent reboot when ≥2 challenge environments overlapped on the 512MB container; per-round deadline + idempotent teardown, fail-fast single-slot cap, RSS guard, tracked sandbox timers, worker-shim unlink, explicit fs require for Node-20 portability; unit 47/0). prior: // Task 619 (the cinesrc.st seal-port: the site's own challenge chain replayed server-side in an isolated vm sandbox — bootstrap → stage-1 attestation → parallel pack PoW → single-use ticket → dr() decrypt → open master raw-ship; vidrock NOT ported, its /api is the documented CF managed-challenge class. task619_cinesrc_unit 26/0; task408 re-pin 81→82; battery 28 suites.  // Task 617c (same cycle, the playability law settled by measurement): ① ANIPM RAW-SHIP PROVEN UNPLAYABLE — the settlar master tokens are IP-BOUND to the minting egress (measured: a prod-minted token fetched from the sandbox = 404 nginx while a sandbox-minted token fetched twice from the same IP = 200 #EXTM3U, the session expiresAt reading ~6h; UA not the cause — Chrome 120/131 both 200, bare curl UA 403 = the CF UA gate) so the 1.9.419 DirectStream raw-ship + behaviorHints.proxyHeaders shape can NEVER play (the player's residential IP is never the minting egress) — the cards ride nuvioForceHls → /proxy?forceHls=1 again, now with the usesNuvioExtractor registration (the Task-167 law; Nuvio claims at registry 5, before DirectStream at 26). ② THE /proxy TARPIT ROOT-CAUSED AND FIXED — the 1.9.418/1.9.419 60s→504 'Upstream stalled' walks died at the forceHls got HEAD probe, NOT the GET chain (media.settlar.io never answers HEAD from Render — the measured Task-574 megua / Task-605 indiacdn tarpit class; the sandbox replication: got HEAD hangs while got GET 200s twice, and undici GET 403s the CF TLS gate) — isSettlarPayload now skips the HEAD probe in src/index.js so the buffered got-GET chain (the SAME transport the source's own validation uses, which passes every resolve) fetches and whole-tree rewrites the token master. ③ SANDBOX transport isolation: got-scraping mint+validate+refetch = 200/200/200 with a 12s gap (the token is not single-consumption), undici = 403 CF, mirror anipm.pk-minted tokens = 200 — the local server's 403/404 artifacts were challenge-state from boot volume, not code. task617_unit 45/0 (the IP-bound/HEAD-skip/registration pins). package.json rides the bump. VERSION 1.9.419 → 1.9.420.  // Task 617b follow-up (same cycle, production-verified first): ① ANTARCTICA wrong-content un-shipped — the owner's post-deploy Doraemon rounds showed the self-grown index had bound the title's MOVIE files ("…Castle.of.UnderSea.Devil.2026", "…Little.Star.Wars.2021") under the series content_id and the Task-492 refinement KEPT them (they parse NO S/E anchor, so neither contradiction branch fired — 12 movie cards shipped as "Doraemon S01E01" with movie years as the parsed {stream.year}); a revealed name that parses NEITHER a season NOR an episode cannot evidence ANY episode — the anchorless honest-drop now rides ALL THREE series sites (lane-2 index rows + both list lanes; parseSeasonEpisodeFromName's own anchor coverage — SxxExx / 2x03 / Season-Episode / EP NN / Episodes NN / [absolute] / "NN [" — pinned in task617_unit so real episode files never false-drop; movies untouched). ② ANIPM /proxy experiment REVERTED by its own measurement — the 1.9.418 forceHls wrap TARPITTED from Render's egress (2× 30s-timeout 0-byte /proxy walks to media.settlar.io vs the sandbox's instant 200s — the §C#19 datacenter-hostile class DirectStream's cdn.4animo.xyz entry documents) while the Task-150 raw-ship design delivers (DirectStream passthrough + requestHeaders UA → behaviorHints.proxyHeaders → the PLAYER's own IP + real Chrome UA fetches the whole tree, the Task-49 workers.dev law; R2 prod cards carried exactly that shape); the nuvioForceHls meta + the usesNuvioExtractor registration are gone, the revert pinned in task617_unit (44/0), and the header documents NEVER-/proxy-this-host. ③ The genuinely broken AniPm classes STAY fixed: the Unicode match contract (Doraemon 2005 entry, SUB 720p + DUB 1080p on prod), the sequential chains, the anipm.pk mirror failover. task617_unit 44/0, battery 27/27 rc=0. package.json rides the bump. VERSION 1.9.418 → 1.9.419.  // Task 617: the owner's Doraemon batch, every fix measured first on live production. ① {stream.year} CONTENT-YEAR FILL — enrichMeta stamped meta.year ONLY from parsed release names, so yearless filenames ("Doraemon S01E01 Hindi 1080p") shipped cards with NO year and every ({stream.year}) template rendered bare while the app UI shows "2005"; tmdb.js gains getContentYear (movie release_date year / TV show first_air_date year — the same figure the catalog row displays, 24h cache + inflight dedup + negative-cache, the getRuntimeMinutes discipline) kicked yearState parallel with runtimeState (fail-open, zero added latency) and the resolve finalize stamps it FILL-ONLY on cards with no parsed year (filename years always win; the adapter's Task-460 stripTrailingAgreeingYear law then applies identically). ② PECKLE WRONG-CONTENT un-shipped — the third-party showbox-mapping proxy answers TMDB 65733 Doraemon (2005) TV → showbox id 28927 = the MOVIE "Mommys.Little.Princess.2019", and the old `if (filtered.length > 0)` fallback shipped the unfiltered share as "Doraemon S01E01" cards (wrong content AND the bogus "(2019)" year the owner's formatter displayed); TV is now a HARD SxxExx gate (zero episode matches = honest zero) and movies title-match the content (full-title containment / token-overlap ≥ 0.6 / one-word token hit; unlabelled movie files are unverifiable → dropped). ③ HDHUB4U wrong-content + stuck-loading — measured live: the sitemap scan for Doraemon found 8 title-matched posts ALL Doraemon MOVIES and the "keep title-matched candidates" fallback shipped movie files as S01E01 (a movie's runtime also poisoned the size/bitrate faces) → TV requests now REFUSE movie-only posts honest-zero; AND the "Watch Online" hls2 masters (acek-cdn/dramiyos-cdn) now 403 EVERY egress (sandbox direct + Render /proxy, fresh signatures, every header combo — the Task-41 "/proxy 200" measurement is stale) so the lane probes each master once (bounded 2.5s/3s race/≤6 batch, the Task-143 kadar law) and drops dead ones instead of shipping /proxy-wrapped 403s the player spins on forever. ④ ANIPM (ani.pm) — three measured fixes: (a) the match contract annihilated Japanese titles (normalizeTitle [^a-z0-9] → ドラえもん = '') and the empty-string collision let "Doraemon (US)" (native-only exact, year null) outscore the real "Doraemon (2005)" 13 vs 11, shipping the US 480p dub as the Doraemon card — Unicode-aware \p{L}\p{N} normalization + a title-tier split (Latin-title exact +10, native-only exact +4) + year-equal +5 now pick anilist 8687 and the real lanes (Frieren 3/3 + One Piece S21E1 abs-892 3/3 regression-verified); (b) the parallel 3-channel burst hit ani.pm's CF challenge class (HTML pages for sub+subhard while dub survived — consistently 1 card instead of 3) → chains run SEQUENTIALLY with one per-channel retry; (c) the owner's named mirror https://anipm.pk/ verified byte-identical (same ids/slug/backend) → per-call mirror failover with a sticky winner on search/bootstrap/session; AND cards ride /proxy whole-tree (meta.nuvioForceHls → the extension-less token master wraps forceHls=1, the proxy sends the passing Chrome UA and rewrites every child) replacing the raw-ship design whose CF-UA gate 403'd every real player (Stremio cannot send UA headers — the stuck-loading class). task617_unit 37/0 (getContentYear vectors, the Mommys decoy Peckle vectors, the Doraemon match vectors, the ship-law pins), battery 27/27 rc=0 (roster +task617_unit), task408 76/0, task269 226/0. Streams/resolver beyond the year-fill/lantern/chip/security headers untouched. VERSION 1.9.417 → 1.9.418.  // Task 613: the compact two-segment account install (/stremio/<uuid>/<enc>/…) now resolves its account IDENTITY exactly like the legacy one-segment form (req.configSyncId = normaliseSid(sidForUuid(uuid)) + the budget-capped durable rehydrate on a store miss, mirrored from segmentConfigMiddleware) — measured on the live 1.9.412 deploy: every subtitle ref minted by a compact install carried k='' (installTokenForSid('')='') and /subtitle-file answered 404 for ALL legs (keyed singles 'no subsource key resolved for install token (vault empty + store miss)', duals 'main side materialized empty', Make/Learn 'translation provider not configured') while the SAME account's legacy URL returned real WebVTT — the compact install's entire subtitle picker was unmaterializable. The stamp feeds rememberSubKeys + installTokenForSid (the routes' existing req.configSyncId || sync_id expression) and the storeLookup leg; e2e task613_e2e_local 16/16 (compact refs carry k, keyless+dual+Make+Learn materialize with real cues, legacy unchanged, /stream healthy), full battery 24/24.  // Task 611: the PROCESS-LOCAL hydrate tier in streamCacheStore — the owner's "only returning 2 or 3 streams even if i have refresh more than 3 4 time" root-caused (their own Load timeout=15s budget ships the fast sources while the slow carriers 15-46s complete as a background tail; the tail rows land in Turso but the next open's hydrate is a Turso-latency coin-flip against the 4.5s pre-race bound, so refreshes re-ran starved) — saveEntries now ALSO records every flushed bundle in a bounded process-local LRU tier (STREAM_CACHE_MEM_* knobs, STREAM_CACHE_MEM=0 kill-switch) and loadBundle answers from it FIRST: the same-process re-open pre-resolves every tail-landed source instantly (0ms, no Turso round trip, no coin-flip) and the response grows every refresh, e2e-proven 8→118 streams on the real /stream path with a 15s budget; serialize-once (plain → memory, gzip → DB) byte-identical rows; same freshness/ttl-clamp/empty-never-stored laws, fail-open everywhere, /debug/streamcache gains the mem block. package.json rides the same bump.  // Task 610: the bitrate section's Unknown toggle + the sticky applied-format marker — the Bitrate group loses the "Keep streams between" label text (owner), gains pengu's "Keep streams with unknown bitrate" switch (default ON = the historical fail-open keep; OFF drops cards with no bitrate channel even with no range set; key keep_unknown_bitrate emitted on/off always, parsed in addonConfig as null/'keep'/'drop' with hasAny arming, applied in StreamResolver's card filter before the range bounds; manifest checkbox parity + the debug qf row lists it; restore law absent=ON) — and the formatter editor keystrokes no longer un-mark the applied saved format (owner: "fix it to stay selected and editable without removing the selected formats until i change to other formats or other templates or if i import other formats"; presets/Default/import/other rows keep their own switch law). package.json rides the same bump.  // Task 609: the pengu.uk quality-metadata FILTERS — resolution + per-source caps moved Sources→Filtering (on top, above file size), Source types / Codecs / HDR formats whitelists + bitrate range added above file size/bitrate (unselected class = never returned, Unknown = cards without that metadata tag, all-selected = everything passes; the res_* whitelist law cloned end-to-end: manifest keys, addonConfig parse, StreamResolver filter chain, configure UI + save/restore); enrichMeta gains the honest HDTV/TS/TC/SCR + VC-1/XviD/DivX/MPEG-4 classes (insert-after law — previously-classified titles byte-identical). package.json rides the same bump.  // Task 607: the down-source sweep — gogoanime's 2026-11 span-wrapped player rows parsed, the animegg lane UN-BROKE (dead-since-Task-386 mp4 magic check + the post-deadline probe moved in-chain), movies4u re-pinned to .vet; package.json rides the same bump.  // Task 606b (same task, follow-up ship): the Vidora source's /sources.json tags gain '4K' — the shared hls.lol lanes (Theia 3840x2160 GoT / Abigail 4K HDR10 PQ / Aphrodite 2160p masters) surface under the Vidora name since Task 606's shared-resolution memo, so the source tag matches the delivered faces exactly like atlantic's own '4K' tag; Vidora.js header documents the shared-lane law. No scraper/stream code changed in this bump.  // Task 606 (owner: "Yes want the 4K-tagged lanes surfaced under Vidora's name too (they currently ship via Atlantic)"): the vidora.ac player fires the SAME hls.lol lanes atlantic serves (the Task-605 recon skip list: Abigail/Aphrodite/Moscow/Silvia/Theia/Vespera-shegu/Fs/Chione/Lyra — the 4K class: Theia 3840x2160 measured on GoT, Abigail 4K HDR10 PQ @15.3Mbps on Iron Man, Aphrodite single-2160p masters), and they were left out of vidora.cjs to avoid double resolver load. The owner confirmed they must surface under the Vidora source TOO, so vidora.cjs gains a shared-lane chain: atlantic's OWN getStreams rides the new getStreamsShared memo (in-flight join + 60s non-empty TTL keyed by id:type:season:episode:hostUrl — ONE upstream pass per title per TTL window when both sources are enabled; Atlantic.js switched to the same memo, zero behavior change for atlantic alone since its own resolver cache already reuses results for the same 60s ttl), the cards are filtered to the shared lane set (pure filterSharedLaneCards, unit-pinned — Helios/Amnesty/AnimeGG stay out) and shipped as RELABELED COPIES (never mutated — atlantic reads the same memoized array) with the 4K-first sort (the atlantic law). Local: GoT S1E1 vidora → Theia 2160p FIRST + Dizipal + Fs + Silvia under sourceLabel Vidora; Frieren → 4 anime cards unchanged; Dune 2 → Silvia card crossed, memo join proven BOTH directions (atlantic 724ms join after a vidora run, vidora 2783ms join after atlantic). PLUS the task394 census fix: vidora.cjs's no-fetcher fallback dial now entry-asserts assertPublicProbeEntry (fail-closed, the Fetcher path's own law) and the two STALE Task-605-era pins re-aimed (task394 23/0, task408 73/0 — 78→79 sources with the vidora row). Battery 24/24 rc=0; task495_unit 76 pass (+19 Task-606 pins) + the 1 documented pre-existing segment-timeline fail. Previous: // Task 605c (Task 605 play-time follow-up, same owner ask: "...do everything to make it work and return playable streams... Do verify everything end to end"). PRODUCTION-MEASURED PLAY-TIME FIX: the vidora anime masters ride indiacdn.sbs payloads that carry NO .m3u8 in the URL path, so the plain /proxy wrap piped the master through with RAW children — the player then fetched them HEADERLESS → 429 (the wrap-time tests passed because the scraper sent the vidora header set). TWO-PART FIX: (1) vidora.cjs wraps the anime HLS faces with &hls=1 — the proxy's buffered-rewrite path stamps origin/referer/hls onto EVERY child (master → variants → segments all authenticate; the Task-150 Animo law; Dizipal keeps the plain wrap — route.transcode.cfd/m3u8-proxy.m3u8 matches the m3u8 URL pattern so its tree already rewrites + rides the isAtlanticPayload tier, and the animegg mp4 relays keep the Task-493 no-hls=1 law); (2) src/index.js /proxy skips the forceHls HEAD probe for indiacdn.sbs — the probe TARPITTED 60s from Render on a host whose GET chain answers 200 #EXTM3U in seconds (the measured Task-150 Animo / Task-574 megua tarpit class, re-measured this task live). Local: Frieren → 3 cards (ZokoAnime Sub/Dub + AnimeSalt Dub 5-audio) in 5.3s. Prod re-verified post-deploy below (master→child→segment full-tree playback proof).  // Task 605b (Task 605 production follow-up, same owner ask: "Also add this new source and make it work... do verify everything end to end"). PRODUCTION-MEASURED FIX: the first 1.9.402 prod run of /debug/source/vidora (Frieren S1E1) landed only the Sub face — the anime chain awaited ALL SIX face resolves before validating (animesalt's Render-egress resolve timed out ~8s while zokoanime answered ~2s), pushing zoko's child validations past the shared 10.5s deadline (dub face FAIL-by-deadline). REFACTORED to streaming face chains: resolve AND validate inside each face's own promise — each face lands its cards the moment ITS chain validates, a slow provider can only ever cost itself. Local re-verified: zoko sub+dub validate at +1.4s/+1.4s (was +8.4s/+10.5s); prod re-verified post-deploy (see worklog). Nothing else changed.  // Task 605 (owner 2026-11-21: "Also add this new source and make it work with playable streams upto 4k with all the servers and providers it has with correct enriched metadata and subtitles, also make it work and playable streams for animes with sub, dub and soft/hardsoft sub with enriched metadata and subtitles. Only add if it works, do everything to make it work and return playable streams from all the servers and providers, it has a lot of 4k providers. Do check in production as well, and do verify everything end to end. https://vidora.ac/"). MEASURED BEFORE A LINE: the FULL lane verdict of vidora.ac from sandbox egress + live agent-browser sessions of /movie/786892 + /tv/94605/2/1 + /anime/5/1/sub — vidora's player is the SAME hls.lol backend family the Atlantic source serves, so the source ships ONLY the lanes Atlantic lacks: Dizipal (pal.hls.lol/resolve, the player's EXACT query build — movie without season params, tv with seasonId/episodeId — route.transcode.cfd master; Furiosa measured 720p+1080p variants, English-DEFAULT + Türkçe audio group, real TS segments; tv resolve 502s upstream today → honest drop, auto-activates if fixed), plus the site's own anime provider order animesalt → zokoanime → animegg with BOTH audio faces (sub = Japanese audio, dub = English audio; Frieren E1 sub+dub validated end-to-end: masters parse, children media-ok, segments 0.8-2.4MB real TS, embedded English vtt attached to the cards, REAL audioTracks rows passed through — animesalt carries jpn/eng/tel/tam/hin). SKIPPED measured: bandit lane (pal.hls.lol/bandit/streams resolve 200 but api.obj2.top masters CF-"Website Access Blocked" 403 from datacenter with the FULL browser header set — unvalidatable, the only-add law), vidbox/play4u (the known schooling.cfd hm-decoy class), and every lane the Atlantic source already serves identically (shegu/Moscow/Silvia/Theia/Aphrodite-cdn/Lyra/Chione/FileSuN — documented in vidora.cjs so no audit re-adds duplicates). DISCOVERY + FIX on the way: the Task-495 "AniList gate blocked" premise was WRONG — every recurring 400 in the ledger was a GraphQL SCHEMA validation error (the search + gate-probe queries asked for romaji/english/native DIRECTLY on Media; the schema carries them under title{}); both queries corrected + results flattened shape-preserving, verified live 200 with Frieren (154587/52991/TV/ep28) — atlantic's animegg lane and the /debug/anilist-gate instrument activate with this ship, and vidora's anime lanes ride the same fixed resolveAnilistForTmdb (fail-open, exported from atlantic ADDITIVELY with assemblePlainMasterCards + qualityLabel — zero Atlantic behavior change beyond the query repair). Registration: Vidora Source class + source/index.js + sourceRegistry NUVIO_ROUTED_SOURCE_IDS (the Task-167 registration trap) + addonConfig tags measured-only (HLS/1080p/Multi-Audio/Anime/Subtitles — no 4K lane measured, none claimed). FLOOR: task495_unit 57 pass (the 1 fail pre-exists on clean main — segment-timeline pin), task594_e2e 36/0, task451_verify_local 63/63, /debug/source/vidora local movie → Dizipal card + Frieren S1E1 → Sub+Dub cards with honest audio faces (ja sub / en dub, embedded subs, nuvioForceHls routing). node --check green on every touched file. Streams/sources/sync/account/lantern untouched.  // Task 604 (owner 2026-11-21: "Use same like formatter saved section imported and created stylish badges to show the list of and all settings and options. Also add option for activate and deactivate so user can know if its activated or not. And also remove all the descriptions texts from my stylish pack." + "fix our formatter saved after activate and reload the page and logging in again and when i check its doesnot show the activated box and does not properly activated and if i do changes for formats again without pressing it again it doesn't shows modify the saved, after i tap again and activate then only it shows the modify the saved. Fix it as well, after active and reload the page and logging again make it activated without needing to activate again and again and use only the activated like its working right now for using the activated formatter only."). MEASURED BEFORE A LINE: the formatter activation wipe REPRODUCED on the live 1.9.400 deploy with a throwaway account (scripts/task604_formatter_laws_e2e.mjs Phase B: seeded templates + formatter_active_id + activated_version_id → reload+login → the Task-240 version reactivation fired and the Saved row read \"1. Mine\" with NO ✓ — the exact report). ROOT CAUSE: applyServerConfig's settings-only branch blind-wiped activeTemplateId + editingSavedId on EVERY apply — the login's Task-240 version reactivation, version-card activation, Deactivate and gear deep links all ride it, so the login-restored marker was wiped seconds after restore. FIXES: (1) configure.js applyServerConfig settings-only branch re-derives the applied-format marker + the \"Save modified\" provenance from the pair's VALUE (the Task-169 law): when the applied pair's bytes exactly match a saved template's bytes THAT template is what's applied — a reload+login keeps the activated format activated (its ✓ and the modify pill return without re-tapping); a pair no template matches stays unmarked (honest). (2) the libraries branch rides the restored marker to provenance too, so an edit right after login offers \"Save modified\" immediately (the report's second leg). (3) CHIP My Stylish Pack list is the configure-UI Formatter's Saved tab same-to-same (chip/app.js renderMyPack rewritten + index.html + style.css): numbered rows (\"1. ✓ Name\"), ✓ + accent border + bold mark the ACTIVATED pack, the name click applies it, per-row Move up / Move down / Rename(✎ inline) / Export(⬇ re-importable file) / Edit (Task-603 law kept) / Remove(✕ behind the Task-554 confirm), plus the owner's NEW Activate / Deactivate switch (deactivate = the remove law's fallback tone color with the pack STAYING listed); the section's long hint paragraph + the label tagline + the per-row badge-count/kind metadata are GONE (the owner: remove all the descriptions texts); Import pack file / Paste pack JSON moved above the list like the Formatter's Import. Export ships three shapes ({name,def} / the FR badges.json filters shape / {name,images}) and importStylishPackText gained the images lane so every exported pack round-trips. FLOOR: task594_e2e 36/0 with SEVEN new/re-aimed Task-604 pins (P10b option set incl ↑↓✎⬇, P24 no description texts, P24b deactivate law, P24c name-click activate, P25 move/renumber, P26 images round-trip, P26b the three export shapes, P26c def re-import) + task604_formatter_laws_e2e on PRODUCTION with purged throwaway accounts (Phase A live round trip: create→activate→Save Configuration→reload→login→\"1. ✓ Mine\" without re-tapping = the fix proven as a user on 1.9.401; Phase B re-run post-deploy) + task451_verify_local + battery. Streams/sources/sync/account/lantern/boot-eyes untouched. VERSION 1.9.400 -> 1.9.401.  // Task 603 (owner 2026-11-20: "Also fix this long imported name, remove the import from the phoenix, and rename it to My Stylish Pack, and only show this when user import or create through the create a stylish pack, and only show the imported and created in stream badge with rename, delete and edit options. And don't show any inbuilt badges in my stylish pack section."). MEASURED BEFORE A LINE: the long name PHOENIX_BADGE_LANGUAGE_SUBTITLE_FIXED_TASK559 was ONE TONE-ROW CHIP PER PACK (the Task-593 law rendered every saved/imported pack beside B/W labelled with its own name — the owner's 43-char import made a chip wider than the row, img 5737/5738). FIXES, all chip-side, zero stream/config code touched: (1) TONE ROW: ONE chip named 'My Stylish Pack' replaces the per-pack name chips — it exists ONLY while S.frPacks holds >=1 user-saved or user-imported pack (a fresh user sees Color/Mono/B/W exactly as before), it applies S.frPackId (or the newest pack when none is pinned) and pack names NEVER ride the tone row again; (2) MY STYLISH PACK rows carry the full owner option set — Use / Edit / Rename / ✕: Rename is an inline input on the row itself (the Task-514 category-rename law: Enter/✓ commits 60-char sanitized, Escape/✕ cancels); (3) EDIT re-opens the vendored FR studio for an EXISTING pack: the parent posts fr-pack-edit at iframe load (new adapter listener in stylepack.js applies the saved look — ics select stores booleans back as its own '1'/'0' — per-badge ov edits, picked ids and the name) and saveFrPack keys on the edit session to update THAT pack in place (same id/slot, five-cap untouched, imported URL packs pre-pick their badges and a Save there converts them to a definition — storage shrinks, the owner's tiny-storage law); (4) the inbuilt-badge law re-audited writer-by-writer: S.frPacks is written ONLY by saveFrPack, importStylishPackText and the delete filter — nothing prebuilt can enter the section. FLOOR: node --check green, task594_e2e 29/0 with SIX new Task-603 pins (P7b no-chip-when-empty, P10 one generic chip + no pack names, P10b the option set, P10c rename commit, P10d edit-preload, P10e edit-in-place, P21b the owner's exact long name on its row only), task601_verify_local 31/31, task451_verify_local 63/63; task537/task532_fit/task532_prod failures verified PRE-EXISTING by stash A/B on clean origin/main (stale .xed modal selector, DB-less login). Streams/sources/sync/account/boot-eyes/lantern untouched. VERSION 1.9.399 -> 1.9.400.  // Task 602 (owner 2026-11-20: "Fix this create a stylish badge, its glitching while typing any name or anything, remove this github name repo and folder name from create section, only keep until download zip. After saving show in my stylish pack, don't show anything in my stylish pack only the saved or imported. Also fix this error while opening the configuration ui."). MEASURED BEFORE A LINE: (1) TYPING GLITCH root-caused — the vendored FR editors ride site.css .f at 14px/13px and iOS Safari auto-zooms the WHOLE page the moment an input with computed font-size < 16px takes focus (measured on the live studio: #pn/#gu/#bem computed 13px on the mobile breakpoint) — every tap into Pack name / badge Text / search zoom-jumped the sheet. FIX: one @media (pointer: coarse) and (-webkit-touch-callout: none) rule gives text/search/textarea fields 16px on touch devices; desktop keeps the exact vendored 14/13px look. (2) MAKE TAB: the GitHub name / Repo / Folder name fields and the 'type your GitHub name' gate are GONE; the ZIP keeps its full contract with zero inputs — image folder named after the pack, badges.json with RELATIVE image links and pack.json = the pack DEFINITION importable straight into My stylish pack; result box rewritten honestly. (3) MY STYLISH PACK now LISTS the packs INSIDE the section (#mypack-list): exactly S.frPacks — saved or imported — and NOTHING else, empty until the first save/import; rows carry name + badge count + made/imported + Use + ✕ behind the Task-554 confirm dialog; renderStyle renders it; tone-row chips beside B/W untouched (Task 593 law). (4) CONFIG-UI 'failed to load its app bundle' ERROR root-caused: production walked mounted with ZERO errors while warm — img 5735's box is the Task-591 45s verdict firing while the bundle was STILL DOWNLOADING behind a waking Render instance. FIX: the module script reports its own failure (__cfgBundleFailed via its error event) and the verdicts are state-honest — FAILED → box immediately at 20s; EXECUTED-but-empty (crash) → unchanged 2.5s-grace law; DOWNLOADING at 45s → a fixed 'Still loading' label + one final 90s verdict instead of a lying failure box; the label self-removes the moment React mounts (MutationObserver); the in-splash 45s escalation now says 'Still not ready — the server is taking a long time to wake'; boot-eyes.js untouched; inline CSP hashes re-derive from served bytes at boot. (5) BONUS REAL BUG caught in the same walk: a bare /chip visit (NO trailing slash) 404'd every relative asset (GET /catalog.js 404 measured) and booted the tool as a dead static shell; bare /chip now 301-redirects to /chip/ (query preserved) via ONE branching route (express matches /chip and /chip/ to the same route with strict routing off — measured loop). FLOOR: node --check green on every touched file, task594_e2e 23/0 (P1 re-aimed to the content-sha buster law per the documented re-pin law), task451_verify_local 63/63, full battery, local agent-browser walk (studio fields gone + ZIP downloads without GitHub input + pack list + import + delete + bare /chip redirect + watchdog wiring). VERSION 1.9.398 -> 1.9.399.  // Task 601 (owner 2026-11-20: "Also fix the cinewave source is not returning any single streams for spider man brand new day. And also our addon is timing out when i selected new source movies4u and vidbolt and saved the configuration … Also fix its showing this error banner in streams badge section, do check and fix the error and remove the error banner. Also check this is my configured settings and api keys for both api key subtitles and ai translation subtitles … verify everything works perfectly with user selected primary and secondary languages configuration and also dual subtitles and learn mode also … Don't hardcode any languages for subtitles. Also fix our configuration loggin and save configuration is extremely too slow … Also fix this circled loading shows after our loading anime animation, remove that circled loading screen before showing the logging box and before showing configuration ui for fresh and new."). MEASURED BEFORE A LINE: (1) CINEWAVE/MOVIES4U/VIDBOLT — all three VERIFIED WORKING on production (isolated /debug/source probes: cinewave 30 cards, movies4u 4, vidbolt 15 for Spider-Man: Brand New Day tmdb:969681; the owner's real UUID user-path aggregate converged 9 → 98 → 198 cards across three rounds with cinewave 4 / movies4u 17 / vidbolt 16 in the warm set) — the "timing out without any streams" report is the COLD-OPEN WALL: the aggregate rides to the configured 45s budget (measured 42.7s cold, 46.1s warm, 32.6s fully warm; a 20s control budget measured 24.5s/49 cards), which lands past the player's patience — the gate system's own Task-440 documented worst case, NOT a regression; the resolver gates (Tasks 39→440) were deliberately left untouched per the don't-break law. (2) STREAM BADGE ERROR BANNER root-caused and fixed: chip/index.html's HAND-EDITED ?v= literals drifted (catalog.js?v=55 + embed-bridge.js?v=55 while catalog's content carried CHIP_V="57") — under the Task-512 law ?v= assets are 7-day immutable, so devices pinned OLD catalog.js bytes while the HTML revalidated to data-v="57" and app.js's dataset.v !== window.CHIP_V guard fired the mismatched-files banner falsely on every load. FIX: the Task-354 content-sha buster law now rides BOTH chip entry documents (sendChipHtml rewrites each asset's ?v= from the sha1-12 of the asset bytes at serve time; inline blocks byte-untouched so the boot-derived Task-510 CSP hashes stay valid; documents stay max-age=0) and the banner trigger is REMOVED from chip/app.js per owner order (the genuine crash banner in index.html stays). (3) THE CIRCLED LOADING SCREEN after the anime is GONE: /sources.json now starts at BUNDLE EXECUTION (startRegistryFetchTick0, parallel with the eyes choreography; the mount-time effect consumes the SAME promise — no duplicate fetch; retry ticks re-fetch fresh) and boot-eyes gained holdUntil(): the splash stays OPAQUE (hold gates the fade itself AND the belt's force-removal) until the registry settles, so the app mounts behind the splash on the unchanged 10.6s cap, the registry spinner renders where nobody can see it, and the splash lifts straight into the ready dashboard/logging box; the 20s/45s watchdog contract and every Task-476/587 law intact (settle semantics — an erroring registry lifts the hold to the honest error card). (4) MAKE/LEARN PICKER CAP STARVATION fixed: the target-major mint loop handed the FIRST targets the whole 36-entry cap — the owner's own row measured 36/36 entries in en/ne/zh with ja, ko-kr, learn-ko and new (Newari) minting ZERO. Target-FAIR round-robin minting (same 36 cap, byte-identical ref shapes/ids/labels, Task-470 per-provider lanes kept): every configured target mints its first entry before any target mints its second — local verification with the owner's exact 7-target shape (en,ne,zh,ko-kr,ja,new + learn ko,ne,new) = 36 entries, all 7 targets present, learn refs carry ln=1+pr. No language-table edits (the owner's no-hardcode law — the 285-code SUB_LANG_BY_CODE already knew every code). (5) SUBTITLES verified END-TO-END on production through the owner's UUID identity with their REAL keys: keyed subsource track 134KB/2047 cues/0 non-monotonic; dual ENG+NEP 388KB same 2047 cues with the <b>/› merge shape; AI translation through the owner's REAL Gemini key COMPLETED (loading cue → 133KB/2047-cue English translated FROM the Nepali wyzie source on EXACT cue-timing parity — 2047/2047 starts identical to the EN reference, the sync law holds); primary en,ne,ko,zh,ja + secondary + dual + learn all ride their saved row; the 3 stray ro/bn tracks are Task-315 honest content relabels (intended). (6) LOGIN/SAVE latency measured warm on prod with a throwaway account (created + purged): save 192ms, login 662ms — the owner's 116s "server waking up" wait is the Render free-tier cold start, not server code; a self-serve keep-alive monitor (any uptime pinger on /health, ≤15-min interval) is the measured cure (the in-session cron platform caps at 3 runs/day — deleted, documented honestly). FLOOR: syntax green on every touched file (src/index.js, chip/app.js, public/boot-eyes.js, public/configure.js), task601_verify_local 31/31 (chip byte-hash busters ×9, banner removal, hold wiring, owner-shape minting, stream sanity), full battery all suites rc=0 (task408 69/0, task269 226/0, task266 unit 48/0 + e2e green, task124 49/0 + 24/0, task100 108/0, task388 36/0, task396 40/0, task390 37/0, task141 22/0, task143 27/0, task382 21/0, task400 29/0, task110 boot OK, task594 e2e), task426_translation_unit 216/0. Streams/resolver gates/lantern/sync/account untouched. VERSION 1.9.397 -> 1.9.398. Task 592 (owner 2026-11-18: "Also do check and fix Atlantic source and make it work, do verdict first each servers streams if it real playable or just vpn and dns plays. Here is one of the streams playable from atlantic source." + a REAL playable mbox/mpd URL). MEASURED FIRST, nothing guessed: the owner's URL decoded to a CloudFront-signed payload ({d,p,s,k,e} — sacdn.hakunaymatata.com, Resource <d>/*, DateLessThan only, NO IP condition) and the FULL verdict battery ran from sandbox + Render + a REAL Chromium ON the site's own page (atlantic.bz/watch/693134): the anti-VPN gate is IP-TYPE — datacenter egress gets decoys/ads on every lane (mbox resolve → server:Prism 100% schooling.cfd hm-decoy MPDs 0/20 real, vidbox Tik 3/3, helios/moscow/silvia masters = static-ad trees, theia NotFound, chione CF-502, gate[a] 403, play4u → schooling pointer; the in-page browser got the SAME decoys, so no header/TLS replication can pass). THE TWO FIXES, both proven with live bytes: (A) Vespera/shegu RELOCATED upstream (stream.hls.lol/shegu was 503-disabled at Task 494) to shegu.hls.lol with a new shape captured from the site's own player session (movie GET /resolve/movie/<tmdb> → {found,url}; tv GET /resolve/tv/<s>/<e>/<tmdb>; 403 with partial headers, 200 8/8 with the full browser set) — its token master parses to a REAL ladder (2592x1080 3.4Mbps + ENG 5.1 AAC+EC3 audio groups; child 200 with 961 segments, init ftyp, chunk moof 273KB, Range 206 — REAL BYTES from datacenter, the FIRST lane the wall does not hold). Shipped through the identical master-parse + validate law, /proxy-wrapped (hls.lol + totallyacdn.cc both match isAtlanticPayload, so the proxy injects the full browser header set play-time; the child verdict pre-computes INSIDE the chain per the Task-495 early-build law). (B) the splash verdict went distribution-measured: the first-segment-only probe FALSE-POSITIVED shegu's real child (its quiet opener = 214 Kbps vs the 400 threshold) — the verdict now probes first/middle/last spread segments (parallel, first-segment fast path) and classifies splash by the MEDIAN: shegu's real tree = median 3080 Kbps (99% ≥1000) vs the mixed ad class (silvia child measured 2504 segs 37-265 Kbps with rare 1369 spikes — the any-one-high rule would have SHIPPED it, caught in this task's own smoke) vs the uniform Task-583 ad tree (96-107 Kbps #0→#600) — all three distributions measured live, the median refuses both ad classes and keeps real varying trees. (C) the Lyra/mbox lane is REPAIRED for real payloads: /mbox/mpd?q= track URLs are now UNWRAPPED (q = {d,p,s,k} → fetch <d>/index.mpd DIRECT with the payload's own Policy/Signature/Key-Pair-Id — the CDN is signature-only, verified end-to-end from datacenter with the owner's payload: MPD 200 61.8KB, init ftyp 3.3KB, chunks styp 1.7-2.3MB, Range 206) and the dashbridge now bridges the REAL MPD shape (SegmentTimeline per-segment <S t/d/r> expansion with an honest Σ-duration ±2% check, mixed-template fail-closed, per-rep EXTINF from the real timeline, no-BaseURL MPDs, plan.cfAuth appended to EVERY upstream init/chunk/audio fetch at the single dashUpstreamUrl point; decoy d-hosts refused BEFORE any fetch). The lane auto-activates the moment a real payload surfaces (the resolve never hands one to datacenter today — 0/20 measured — same fail-open pattern as the Task-87 gate). LAN VERDICT TABLE recorded in src/nuvio/atlantic.cjs header. FLOOR: syntax green, task592_unit (timeline expansion/cfAuth/median splash/unwrap decode/shegu parse), smoke: Dune2 ships exactly 1 card (Vespera 1080p 2-audio, ad trees refused 3/3), battery, task451_verify_local. Streams/sources/sync/account/boot-eyes/lantern untouched. VERSION 1.9.388 -> 1.9.389. (owner 2026-11-17: "Do a full complete bug hunting end to end without missing and ignoring anything and also do polish and optimize our configuration ui and our whole addon, remove unwanted and unused codes and files without affecting other files. Do verify first and do check if they have any reference with others. Do not guess and do not break anything. Do verify first without skipping and ignoring anything. Verify everything end to end as a user in production as well."). (owner 2026-11-17: "Do a full complete bug hunting end to end without missing and ignoring anything and also do polish and optimize our configuration ui and our whole addon, remove unwanted and unused codes and files without affecting other files. Do verify first and do check if they have any reference with others. Do not guess and do not break anything. Do verify first without skipping and ignoring anything. Verify everything end to end as a user in production as well."). FULL-REPO BUG HUNT, measured before every line: 63-route census on BOTH egresses (local + live deploy; production zero 5xx, the one local 503 = the documented no-DB is-trusted class), 3 independent full-file deep reviews (src/index.js all 9,103 lines; all of public/ incl the 13,039-line configure.js; the complete import graph incl every dynamic load path), a live agent-browser walk of the production dashboard (consent gate -> all 10 tabs -> Status iframe; ZERO console/page errors; lantern data-nl-hooked="1" intact). CONFIRMED BUGS FIXED: ① /range-proxy EMPTY-200 (the stuck-loading class this route exists to prevent) — every early exit is hasRange-gated so a no-Range request against a size-less/chunked upstream reached the transform with contentLength=0 and the clamp dropped EVERY byte; the clamp now treats remaining<=0 as unbounded (live 9/9: 206 byte-parity + slices + Content-Range unchanged, CL no-Range parity unchanged, chunked no-Range now delivers the full streamed body — scripts/task591_verify_range.mjs). ② the watchdog's mounted-then-crashed branch could never render: Task-587's belt removes #boot-err WITH the splash at ~10.4s so err0 was always null by 20s → eternal black screen on a crashed/stalled boot; configure.html now distinguishes bundle-executed (window.__phoenixBadges is module-top-level) vs still-downloading (black window self-heals; no Task-476-violating 20s lie), grants a 2.5s mount grace, recreates the error box byte-identically (the boot-derived CSP 'unsafe-hashes' attr pin covers the identical onclick body; the block hash re-derives from served bytes at boot), and a NEW 45s stall verdict guarantees the error+Reload affordance — boot-eyes.js untouched. ③ ALL 7 shared limiter/memo stores now evict OLDEST KEYS instead of clear() (the Task-321 law generalized via evictOldestKeys): aresHits, uploadsServeHits, uploadSeedMemo, uploadsServeMissMemo, loginFailures (brute-force counters were wiped deployment-wide), uploadHits, durableDayBytes. ④ /api/proxy-config: every send after the 25s deadline is headersSent-guarded (the ERR_HTTP_HEADERS_SENT rejection + double-throw class). ⑤ /proxy small-body relay reads content-length/content-type in BOTH header shapes (the plain-fetch fallback tier wraps headers as {get(k)}; the got-only read parsed 0 there, skipped the relay, and re-fetched the same URL in streaming mode). ⑥ console-capture wraps .info (logger.info bypassed the debug-probe log capture). ⑦ /debug/env reports the real VERSION (was a dead Task-61 deploy marker). ⑧ dead imports removed (randomUUID, getMonitorInfo, deriveServerIdentity — reference-checked to zero code refs). UI POLISH: Escape now closes all four subtitle-language dropdowns (panel + toggle paths; the walk-verified gap — Task-541 arrow-walk/Enter/Space untouched); the muted native-name echo no longer renders when identical to the English name ("Afrikaans Afrikaans" -> "Afrikaans"); the dead badges/badgeList scenario keys (Task-549 channel, gone end-to-end) removed — parsePreviewInputConfig drops template-absent keys so old saved configs shed them cleanly on restore. HYGIENE: package.json (frozen at 1.9.229) + package-lock.json (4.0.13) now align with the VERSION constant and must ride every future bump; scripts/__pycache__ is untracked local cruft; status.html's stale esm.sh CSP comment refreshed (policy bytes untouched). HONEST NON-SHIPS (measured, minimal-change law): /status stays outside the boot-CSP matcher with script-src unsafe-inline (documented Task-253 trade-off), og/twitter meta host stays hardcoded (correct for the one production deploy), Speculation-Rules inline-JSON header stays (inert-but-harmless, zero console evidence on Chromium, conversion = new surface for no measured gain), src/utils/subtitleMerge.js KEPT (runtime-dead but its unit suite imports it — prior discipline stands, removing it would touch a battery suite), the per-render diff deep-clone and the version-activation chain left alone (by-design/risk-ruled), sweep-poll pagehide pause skipped (the poll IS the sweep-completion signal). REFERENCE-CHECKED REMOVAL AUDIT: the import-graph sweep found exactly ONE runtime orphan in the whole tree (subtitleMerge.js, kept per above); formatterBundleEntry.js (esbuild entry) and vidsrcWasmDecryptWorker.cjs (Worker-thread path) are false-positive traps, NOT dead; all 80 registered sources + 40 extractors + 34 join-loaded engines verified 1:1; zero registry->missing-file bugs; all 16 package.json deps verified used; every UI fetch endpoint exists in the route table. FLOOR: syntax green, task591_unit 34/34 (new pins + old/new clamp simulations), task591_verify_range 9/9 live, battery 23/23, task451_verify_local 63/63. Streams/sources/sync/account/boot-eyes/lantern untouched. VERSION 1.9.387 -> 1.9.388. (owner 2026-11-17: "Do and complete the two owed fixes (Atlantic all-streams error, subtitles for all providers + AI translation)"). MEASURED FIRST, no line moved until every leg was probed from BOTH egresses (sandbox + Render production): (A) SUBTITLES — the full pipeline is HEALTHY and was verified end-to-end on the live 1.9.386 deploy: /subtitles movies/series/anime return real tracks (Dune2 17 tr / GoT S1E1 22 tr / Frieren S1E1 22 tr across SEVEN providers incl keyed subsource+subdl+wyzie+jimaku and keyless granite+subtitlecat+tsdb+osv3; the operator-defaults fallback (Task 317) rides for no-identity probes); the delivery leg materializes real bytes (subsource 77.6KB / wyzie 70.9KB / tsdb 84.6KB text/vtt); the tt-id form converts (tt15239678→693134, 16 tracks) and stream cards carry their sub sets (24/24 cards, 586 sub urls); all 5 keyed provider upstreams ALIVE from Render (dummy-key probes answer clean 401/403 auth rejections in 0.4-4.2s — endpoints reachable, engine verdict path intact). (B) AI TRANSLATION — HEALTHY: the keyless googletranslate lane validates ("Hallo Welt." 26-2156ms) and a REAL whole-file job on production COMPLETED (tsdb ro→en xlat: loading cue → 81.7KB / 1315 translated cues on the reselect poll); all 9 keyed TR upstreams alive (per-provider auth rejections 74-562ms). The one genuine defect the walk found is FIXED here: the /debug/subs sample URLs were sliced to 90 chars — probing a sample answered 400 'bad subtitle ref' (broken JSON tail) so the debug face LIED about the delivery leg; samples now carry the FULL fetchable URL (safe: refs carry no keys — k = installTokenForSid HMAC capability token, the same bytes the public /subtitles response already exposes). (C) ATLANTIC — measured upstream-BLOCKED, no code change shippable: the Task-590 probe battery (scripts/task590_atl_probe*.mjs) replicated the shipped Helios resolve + decrypt and proved the anti-VPN static-ad splash is served to DATACENTER egresses on EVERY lane with EVERY header variant (FULL/UA+REF/UA+ORIGIN/iosUA/noUA/Dest-video all → ~55-105 Kbps ad trees for Dune2 AND GoT; UA-only/bare → 403 forbidden header gate), the vidbox/amnesty real faces NEVER rotate in (12/12 and 6/6 Tik decoys), chione/lyra are Cloudflare-down (502/522), theia 404 not_cached — the Task-583 splash validator is therefore CORRECT to refuse everything (0 honest cards beats shipping the ad the owner screenshotted); proxied playback = addon datacenter IP = ad, direct playback = 403 header gate — NO architecture the addon can build reaches real content while upstream behaves this way (the site's own ad text instructs 'disable Warp VPN' = residential browser traffic gets real content, addon egresses never can); Atlantic sweep-latency is NOT the user-visible floor (measured: cold /stream sweep 30.0s with the 10.5s Atlantic deadline vs 30.5s with 2s — other sources dominate), so a fail-fast memo would change nothing user-visible and was NOT added (minimal-change law). PROOFS: syntax checks, battery, task451 floor on the changed bytes, local debug-sample now fetches 200 text/vtt; production re-probe after deploy re-verifies A+B evidence. VERSION 1.9.386 -> 1.9.387.
  // Task 587 r2 (owner 2026-11-17: "i told you make same to same for full loading animation" — r1 was a looser re-creation the owner rejected): public/boot-eyes.js now follows the MEASURED CodeXr reference choreography exactly — measured timeline 7.55s (eyes appear as slanted squint at 0.3s with 0.42s alpha ramp-in → keyframed Hermite open to 1.0 at 3.03s → pupil-dilation TRANSFORM 3.03-3.68s: red iris fades to pale lavender + concentric ripple rings + glow white→purple, openness overshoots to 1.15 → rings swirl into a spiral 4.25-5.0s → eyes close 5.83-7.1s along the measured keyframes, alpha fades out 6.98-7.1s) → welcome reveal AT the choreography end (the reference always plays its full loader before the text); measured geometry law scale=min(W/660,H/415), eye origins W/2∓260s / H/2−38s, mirrored right eye; the reference has NO cursor tracking and NO blinks (r1 invented both) — removed. handoff() now WAITS for the choreography, then plays the WELCOME TO PHOENIX reveal; configure.js mount cap 2.6s→10.6s; boot-eyes force-belt start+10.4s never before handoff+2.4s (so the belt can never cut a late reveal). ORIGINALITY LAW unchanged: the reference is a PAID licensed product and its eye art is franchise fan-art — measured behavior re-implemented with from-scratch code and an ORIGINAL eye texture (no tomoe-style emblem marks). All splash laws preserved: 20s/45s watchdog + #boot-err, sleeping label, pre-warm script byte-identical, prefers-reduced-motion static eyes, rAF hidden-tab freeze (dt-capped elapsed), DPR≤2, splash self-removes before mount. VERSION 1.9.384 -> 1.9.385. r1 note: Task 587 (owner 2026-11-17: "upgrade our loading screen with this new loading screen with same to same without any single modification … only change from WELCOME to WELCOME TO PHOENIX", reference codexrui.com/components/loading-screen). The boot splash is now the requested loading experience, rebuilt with ORIGINAL code and an ORIGINAL 'ember eye' artwork (public/boot-eyes.js, new): black full-viewport canvas loader -> eyes open from a squint over 1.4s (ease-out-cubic) -> cursor tracking (time-based lerp, bounded gaze) + randomized blinks + idle wander -> on app-boot completion configure.js calls __bootEyes.handoff() BEFORE mounting: the WELCOME TO PHOENIX reveal plays with the reference-measured typography (system-ui 96px/600, letter-spacing .08em, color #f6eefa, purple rgba(150,70,225,.55) 0 0 28px glow, 1.4s cubic-bezier(.22,1,.36,1) from {opacity:0, scale(.96), letter-spacing .3em, blur(8px)}; responsive clamp(1.9rem,7.2vw,6rem) because the shipped text is 18 chars vs the reference's 7) -> splash fades 300ms and REMOVES ITSELF from #root -> React mounts on a clean root exactly as before (mount hard-capped at 2.6s, loader force-resolves by 2.8s — the app can never hang on the animation). ORIGINALITY LAW: the reference component is a PAID licensed product (its preview states 'licensed for viewing only, source code is sold') and its eye art is franchise fan-art (Naruto Sharingan) — the shipped loader is a faithful re-creation of the measured experience with from-scratch code and an original eye design (glowing red iris + generic concentric rings + pupil + catchlight, NO emblem marks), same sequence/timings/typography. ALL PRIOR SPLASH LAWS PRESERVED: the inline 20s/45s watchdog keeps its exact two-stage behavior (Task 476/285/r19) with one added line that LIGHTS the sleeping label at the 20s escalation (label opacity 0 during normal loading = the reference's text-free look); #boot-err Reload box intact; boot-eyes independently watches #boot-err visibility and stops the loop on failure; the r21 pre-warm script is byte-identical; prefers-reduced-motion honored (static eyes, no tracking/blink, simple fades, no blur/zoom text animation); rAF pauses on visibilitychange; DPR capped at 2; zero idle cost after handoff (loop stopped, splash removed). SRC: sendConfigureHtml busts boot-eyes.js with the same byte-hash law + a preload-as-script hint so the loader starts in parallel with the module graph. CSP: script hashes re-derive at boot from the served bytes (Task 451 law — safe by construction), style-src 'unsafe-inline' covers the splash styles. FLOOR: task451_verify_local 63/63 on the changed bytes (hash coverage incl. the edited inline watchdog), task397_battery 23/23 rc=0, boot-eyes syntax+behavior verified locally (open->track->blink->handoff->reveal->mount, mobile clamp, reduced-motion, error path), streams/sources/sync/account untouched. Task 495 cycle: BLOCKED (expected 400/403, ledger +1). VERSION 1.9.383 -> 1.9.384.
  // Task 562 (owner: "after i punlished the gist and i tried to update the gist now it shows this 422 error again while updating, while it already says live and i havent remove the punlished gist, fix it to update if the gist is not removed."). ROOT-CAUSED BEFORE A LINE MOVED, measured live: the owner's fresh pack gist 97ae62e19b71524527e0ce921ee9e4b5 carries ONLY PhoeniX-badges.json (832,129 B, history=1, NO legacy chip-badges.json — authed GET via the repo PAT, read-only), yet every shipped PATCH keyed 'chip-badges.json': null on the gist — and GitHub's own Update-a-gist contract (rest-api-description OpenAPI, gists/update files param) reads "Each key must match the current filename (including extension) of the targeted gist file. To delete a file, set the whole file to null." — a null delete entry keyed on a file the gist does NOT have is exactly the Validation Failed 422 the owner screenshots (message-less per-field errors[] objects, which the old toast formatter rendered as "[object Object]"). The identical content/description/token had succeeded at CREATE time, so content/token/size were never the problem. FIX (chip/app.js): ① verifyGistState records legacyFile (true/false from the verdict GET's own files list, null when the verdict rode the raw probe with no file list) on every exists verdict. ② publishGist keys the legacy delete entry on gistVerify.legacyFile === true — the Task-558 atomic rename still deletes the legacy file wherever a verdict saw it — and patches CONTENT-ONLY otherwise (always valid per the contract). ③ Belt: a 422 on the delete-bearing PATCH retries ONCE content-only, so a stale verdict can never wedge the owner's update on the SAME live gist; a content-only 422 still surfaces (a real body problem must not loop). ④ ghErr flattens GitHub's errors[] properly (message → resource+code+field → JSON) — no more "[object Object]" in the toast. LAWS KEPT: PATCH 404 → flip label to Publish → POST create (Task 559); public-create 422 → secret retry (Task 559); changed token PATCHes THE SAME id (Task 561); unknown verdicts never fork a duplicate gist (Task 560). CACHE LAW: chip family v=49→50 (index/regex data-v + asset tags + CHIP_V; regex.js v=27 stands), configure.js iframe busters 544→545, configure.html js pin 298→299. PROBE: scripts/task562_gist_422_probe.mjs (throwaway create 403 — the repo PAT is fine-grained without gist write; the REAL-gist read stands as the measured evidence) + task562_gist_patch_laws_e2e (NEW). Task 495 cycle: BLOCKED. UNTOUCHED: streams + 82 sources, pack sync, save law, token store routes, CSP/headers (boot-derived hashes re-derive), regex builder, formatter. VERSION 1.9.357 → 1.9.358.  // Task 561 (owner: "If users tokens expires or changes to new token but already has valid and not removed published gists and its still working then direct update to the existing valid published gist, don't create new until the published gist url is invalid or removed or url doesn't match, even if user changes the GitHub token frequently. If user removed or url doesn't match then only show publish to gist and only then create a new gist, if valid and matches the gist url then only show update gist and don't create new gist until the old published gist is valid and matches the gist url and working. Until the published gist url matches this exact text in url then only; PhoeniX-badges.json (texts and random numbers and strings before of that url gets changes after every update only this PhoeniX-badges.json doesn't changes, so match this before showing publish to gist or update gist and also check if its working or matches PhoeniX-badges.json in url and valid then only show update, if not valid or match PhoeniX-badges.json in url or doesn't work then only show publish to gist), or check if the tokens anything matches with the published gist … Also fix after user set their github token in export tabs, and after user saved the configuration ui then keep that github token safe and when user relogin their uuid and password then make it show same like the api keys … Currently after i set the GitHub token and saved the configuration and re fresh the web site and relogged in the GitHub token is not showing and its not saved, make all the configured settings, options and github tokens and gist url and everything save it to database and sync after login like other sections options and settings and api keys. And remove the options of remember on my account option and move the forgot token option to the place of removed remember on my account from the GitHub token section of export tabs."). ROOT-CAUSED FIRST, three wire verdicts: ① THE OWNER'S REMEMBERED GIST (7fc7a1fc…) IS GENUINELY GONE — authenticated GET /gists/7fc7a1fc… = 404, the gist.github.com page 404, every raw URL 404 — yet the owner's screenshot shows "Update Gist" with an EMPTY token input: the Task-560 verify skipped the gist check whenever no token was pasted (\"invalid token → no gist check\"), so a stale bookkeeping kept the Update label over a DEAD gist. ② THE TOKEN NEVER PERSISTED ON A MERE SAVE — the ONLY save path was publishGist behind the Remember checkbox; typing a token + Save Configuration persisted NOTHING (and a pre-558 row carries only a hash, which cannot decrypt). ③ RAW-URL PROBE MEASURED LIVE: gist.githubusercontent.com/<login>/<id>/raw/PhoeniX-badges.json needs the EXACT login segment AND the EXACT filename (wrong login / no login / wrong file all 404, right pair 200) and serves public AND secret gists — a tokenless existence probe that Nuvio itself imports. FIXES (chip/app.js + chip/index.html + configure.js + userStore.cjs): ① GIST-FIRST VERDICT — verifyGistState now verifies the remembered gist EVEN WITHOUT a usable token: a valid token rides the GET (sees its secret gists), otherwise the GET runs headerless and a headerless 404 falls back to the raw-URL probe (probeRawGist); only a VERIFIED-dead/mismatched gist flips the label to Publish — a network/rate-limit answer stays unknown and can never fork a duplicate gist; a press on Update with a changed token PATCHes THE SAME id (the token never decides the target, the gist does). ② STRICT FILENAME + TOKEN-MATCHES-GIST LAW — the pack file must be EXACTLY PhoeniX-badges.json (the legacy chip-badges.json acceptance is gone — the owner's URL-match text); on a live gist with a valid token the TOKEN's own account must own the gist (a different-account token could never PATCH it → mismatch → publish under the new account), without a token the REMEMBERED login must own it. ③ TOKEN PERSISTS ON SAVE — the Remember checkbox is DELETED (owner law): the chip now answers a new phoenix-badge-token-commit nudge (configure.js commitBadgePack — the ONE moment both save paths land) by remembering the typed token through the credential-gated RPC, and publishGist remembers UNCONDITIONALLY; userStore.gistTokenSave COALESCES the gist bookkeeping when a save carries none (a bookkeeping-less save can never wipe the remembered gist id → no duplicate-Gist fork). ④ UI — Forget token moved into the removed checkbox's slot (Create a token → Forget token), the description replaced with the owner's dictated text VERBATIM, cache family v=49 (index/regex data-v, asset tags, CHIP_V; regex.js v=27 stands) + configure.js iframe busters 543→544. FLOOR: task561_token_persist_gist_first_e2e (NEW: save-time remember round trip without any publish → relogin shows the token; bookkeeping coalesce; gist-first verdicts with an empty/invalid token incl the raw-probe live case; strict filename flips; different-account-token mismatch; UI laws: no checkbox, Forget present, dictated description verbatim; zero console errors) + task560 re-aimed (v=49, 1.9.357, legacy-name law flipped to the owner's strict text) + task559/558/557/556/543/541/540/539/538/537 + task511/task554 + task451 re-aimed + battery. UNTOUCHED: streams + 82 sources, Task-555 pack sync, save law, CSP/headers (boot-derived hashes re-derive), the /api/account/gist-token route contract, regex builder, editor box, formatter.  // Task 560 (owner: "Check if first if the user has already published and if there is already published gist url or not which shows the gist url in export section after published the gist, and if user has not published yet check same way like you check for api keys real time status. Do check first before showing publish to gist and update the gist, if user still has the published gist and already published gists url and verify first if still exists the published gist url in website and in github gist after verifying then show update gist and always update on the published gist by stream badge not other gists. And after verifying the published gist is already removed by the owner or you didn't find the same gist that you published and doesn't match the gist url we have in the export section then only show publish to gist and create a new gist, after that do update on the newly created gist every time user updates. Do verify if the user has already published the gist or not after user logins the uuid and credentials for all main addon and all config versions automatically without needing to verify manually. After every login do verify same like automatically verification of api key to our GitHub tokens and published gist. Also show real time valid or invalid for GitHub token same like api key real time valid or invalid checking, do automatically on every login."). THE BUTTON NO LONGER TRUSTS THE REMEMBERED BOOKKEEPING — it reflects a LIVE GitHub verdict (chip/app.js): ① TOKEN VERDICT — GET api.github.com/user with the pasted/restored token: 200 → a green "Valid" chip (+ the GitHub account name + latency), 401 → a red "Invalid" chip, network fail → an honest couldn't-check line — the dashboard's API-key Valid/Invalid chip law mirrored on the Stream Badge export (new #gist-token-status line + .vchip pills in chip/index.html/style.css, theme-neutral hues). ② GIST VERDICT — GET /gists/<id> on the remembered gist: 200 with OUR owner login AND our pack file ('PhoeniX-badges.json', or the legacy 'chip-badges.json' a pre-557 gist still carries — the first update renames it) → a green "Live" chip = "Update Gist"; 404 → "Gone" chip; any other owner / neither file → "Not ours" chip (the owner's "always update on the published gist by stream badge not other gists" law — the bookkeeping of a VERIFIED-dead gist is cleared immediately and the button reads "Publish to Gist" BEFORE any press; the next publish CREATES and every later update PATCHes the new gist — the Task-559 PATCH-404 self-heal stays as the belt). ③ "unknown" (offline / no token / GitHub busy) NEVER flips the label — a network hiccup can not fork a duplicate gist; the publish self-corrects on GitHub's own answer. ④ AUTO ON EVERY LOGIN, ZERO MANUAL PRESSES: the credential-gated status restore (boot + the login nudge the parent already posts) fires verifyGistState automatically — token verdict + gist verdict for the account (one gist bookkeeping covers the main addon and every config version); every paste re-checks debounced 700ms; publish success PROVES both verdicts live (token valid + gist exists, no extra calls); publish 401 marks the token Invalid from GitHub's own word; forget clears the chips and invalidates in-flight checks. ⑤ VERIFIED-LIVE URL IN THE EXPORT SECTION: on an "exists" verdict the gist's CURRENT pinned import URL (from the GET reply's own history version) is shown in Your import URL — the already-published link, verified live, without republishing; it never clobbers a URL this session produced. ⑥ TWO STALE HINT SENTENCES corrected (the setup hint claimed the link "never changes" and that a re-paste is always needed — both contradict the shipped pinned-version-link + encrypted-remember laws). RACE LAW: every in-flight verify is seq-guarded and a publish/forget bumps the seq, so a stale verdict can never land over fresh state. FLOOR: task560_gist_verify_e2e (NEW: restore→auto-verify→Valid+Live chips + "Update Gist" + the verified URL appears; 404 → "Gone" chip + label flips to "Publish to Gist" with the bookkeeping cleared BEFORE any press; owner-mismatch → "Not ours" + flip; foreign gist with no pack file → flip; invalid token → red Invalid chip + no gist check; publish-after-dead goes STRAIGHT to POST create (no PATCH) → "Update Gist" after; debounced paste re-check; network-fail label stays; zero console errors) + task559 34/34 + task558 48/48 + task556/543/541/540/539/538/537 + task511/task554 + task451 re-aimed (v=48, 1.9.356) ALL GREEN + battery 24/24. CACHE LAW: chip family v=47→48 (index/regex data-v, asset tags, CHIP_V; regex.js v=27 stands; configure.js iframe busters ?v=542→543). UNTOUCHED: streams + 82 sources, Task-555 pack sync (D1-D9), save law, CSP/headers (boot-derived hashes re-derive), the gist-token server store (save/status/forget untouched — verification rides the SAME credential-gated status payload), regex builder, editor box, formatter.  // Task 559 (owner: "Make it more visible for eye icon when its off, when on its visible but when off its not visible … don't show update when the user creates a new gist, show publish to gist same as this image, after published show update gist text. Now fix publish is not working, its showing this error 422. Also fix copy json is not working, its not copying all the json codes … verify for export and download json as well … check whats the root cause of invalid pattern in those, fix if needed in badge file and provide me fixed file, make those language badges works for language only not for subtitles, and subtitles badges works for subtitles only not for languages, if issue in stream badge then fix it"). MEASURED FIRST — every root cause reproduced or pinned before a line of code: ① THE 422 — the Task-558 atomic rename put the legacy delete entry ('chip-badges.json': null) into the ONE files object shared by the PATCH and POST paths, but GitHub only accepts null file entries on PATCH (update semantics): on POST /gists (CREATE) it is 422 Validation Failed. The owner's first-publish path (remembered gist gone → PATCH 404 → POST) failed FOREVER with "GitHub replied 422". FIX (chip/app.js publishGist): the create body carries the pack file ALONE; the delete entry rides the PATCH body only (the atomic-rename law is untouched — every UPDATE still deletes the legacy file); a PATCH 404 now CLEARS gistSession and flips the button to "Publish to Gist" BEFORE the create fires (the owner's "don't show update when the user creates a new gist" law — the label never lies about what the press will do; after the create lands it reads "Update Gist" again, the after-published law); a 422 on the public create retries once as a SECRET gist (fine-grained tokens can only create secret gists — GitHub's own limitation; the raw URL keeps working in Nuvio either way); GitHub's error body (message + errors[]) is surfaced in the toast instead of the opaque status code so any future 422 is diagnosable. ② COPY JSON — two measured iOS failure classes: navigator.clipboard throws NotAllowedError inside an embed when the frame lacks focus, and the old execCommand fallback copied from a display-hidden double (iOS ignores hidden-element selections) — so on the owner's iPhone nothing (or the hand-selected bounded preview) landed. copyText is now a LADDER: focus fix + navigator.clipboard → the REAL #out textarea with the FULL pack parked/selected/copied and the bounded preview restored → the hidden double last; manualGist reuses the same ladder instead of its own stale fallback (chip/app.js). ③ THE EYE — it rode --dim-e (#9a9aa0, the pack-description gray) at 16px with no surface, invisible against the dark input in the masked state: now a real control in BOTH states (panel pill + border + white 18px glyph; aria-pressed=true paints it white-on-white with ink glyph so ON vs OFF is tellable at a glance) (chip/style.css). ④ THE INVALID PATTERNS — the owner's Language (63) + Subtitle (60) filters ride inline-flag syntax JS cannot run: a (?is) prefix (the chip stripped only (?i)) AND (?-i:…) scoped flag groups (no JS equivalent) — all 123 failed the health check. AND the cross-match: Language patterns matched bare "english" with NO subtitle exclusion ("Movie.English.Subs" lit the LANGUAGE badge), while Subtitle patterns only matched sub-FIRST order (missing "eng.sub"/"engsub" entirely). FIXES: (a) chip compile() now reads any leading (?flags) prefix with flags ⊆ i/m/s onto the JS flags of the same names — the health check stays honest (the (?-i:…) patterns still read invalid); (b) scripts/task559_fix_lang_sub_pack.mjs REBUILDS the owner's pack: language vocabulary extracted VERBATIM, language badges wrapped in a ^-anchored pair check (sub marker before the language anywhere suppresses the badge; bounded sub-after guard blocks "english.subs"/"englishsubs"; a dub/audio escape keeps "Subs.Japanese.Dub" audio contexts lit; the (?-i:XX) uppercase short-code legs are DROPPED — 2-letter codes are how the movie "It" would light Italian; the distinctive 3-letter codes stay), subtitle badges keep the sub-first leg AND gain a language-first leg (language then sub within 16 chars or glued "engsub"), bare vostfr/vostde/vostes/vostit light FR/DE/ES/IT subtitles directly, "esubs" is now an English (US) Subtitles leg with a neighbour-language guard ("esub.japanese" = Japanese subs), English (US) keeps the UK-exclusion law via ^-anchored whole-string lookaheads — NO lookbehind anywhere (Kotlin/Nuvio-safe); the exact-duplicate DV/REPACK twin removed; the FIXED FILE delivered at download/PhoeniX_badge_language_subtitle_fixed_task559.json (220 filters, ALL patterns JS-valid, 40/40 behaviour-matrix checks: language-only vs subtitles-only on every common order incl. US/UK disambiguation). ⑤ EXPORT/DOWNLOAD verified end-to-end in the E2E: Download JSON byte-checks the FULL pack (not the 50K preview), every filter carries the imageURL key (Task-558 law), the pack re-imports round-trip. CACHE LAW: chip family v=46→47 (index/regex data-v, asset tags, CHIP_V; regex.js v=27 stands — unchanged). FLOOR: task559_publish_copy_eye_lang_e2e (NEW: publish intercepted — PATCH carries the legacy delete, CREATE body has NO null entry + label flips Publish→(404)→Publish→Update; clipboard reads the FULL pack via the #out rung; eye aria-pressed + computed visibility in both states; the FIXED pack imports → health check ZERO invalid patterns → language/subtitle cross-match matrix green in-browser; Download = exportFull byte-equal) + task558/557/556/543/541/540/539/538/537/511/451 re-aimed (v=47, 1.9.355) ALL GREEN + battery. UNTOUCHED: streams, 82 sources, Task-555 pack sync (D1-D9), save law, CSP/headers, gist-token server store, regex builder, formatter.
  // Task 557 (owner: "also fix when moving from any tabs to export it takes too long to open export tabs, fix it to make it quicker, also make it when user push to github the gist use PhoeniX label not chip. fix it also, also fix when colapsing or expanding the colapsed or expanded for the categories in badges tabs it takes too long fix it also and make it quicker without breaking anything"). FOUR measured fixes, all probed live before a line of code (task557_* probes, phone-class CPU throttle 4x, the owner's real 221-filter/571KB data-URI pack): ① EXPORT TAB — MEASURED split: the 571KB JSON costs ~5ms to stringify and ~1ms to assign, but UNHIDING the export section laid out the giant #out textarea for ~490ms of frozen main thread per tab open (the 561-604ms long task the owner feels). THE FIX: #out shows a bounded 50K-char preview + an honest note while Copy JSON / Download / the gist push / the share-link snapshot / the staleness check all read exportFull (the FULL string, refreshed per render) — packs under the cap render byte-identically (chip/app.js). ② COLLAPSE/EXPAND — MEASURED: every toggle rebuilt the WHOLE catalog DOM (renderCatalog; every open category's rows + every badge image re-created/re-decoded per tap, 51-252ms throttled). THE FIX: the grp-toggle mounts/unmounts ONE category's body via the extracted buildGroupBody() and flips the caret in place; full render stays for the paths that genuinely rebuild (search, +/−/move/rename/editor); g.open remains the single source of truth (chip/app.js). ③ GIST LABEL — the publish files key chip-badges.json → PhoeniX-badges.json + description 'PhoeniX Stream Badge pack for Nuvio' + the raw URL built from the same name (zero server-side consumers of the file name — measured repo-wide); manualGist/copyText execCommand fallbacks copy a hidden double of the FULL text now (the preview would paste a broken pack) (chip/app.js). ④ THE TASK-555 LAW COMPLETED — MEASURED: the prewarm law mounts the chip at the dashboard's FIRST tick, BEFORE a manual login seeds committed, and the chip read committed exactly once at boot — a manual login on a fresh device left the Stream Badge tab on FACTORY DEFAULTS until a reload (the boot race only won on deep-link auto-logins). applyServerConfig now postMessages phoenix-badge-pack-reset to the live embed when the DB pack is adopted; the chip re-reads committed + renders (no save — restored bytes win over staged edits, the standing restore law) (public/configure.js + chip/app.js). CACHE LAW: chip family v=44→v=45 (index/regex data-v, asset tags, CHIP_V), configure.js source pin ?v=297→298. FLOOR: task557 laws verifier + task556 re-run + battery (all pins re-aimed forward-only). UNTOUCHED: streams, 82 sources, save/sync laws, CSP/headers, regex page, editor box, Task-555 DB pack sync (D1-D9).  // Task 555 (owner: "Still showing same glitch transparency delete conformation box … when I imported the json file for the badges its importing to different category … Also fix it showing new categories automatically without creating any new categories. Don’t keep any local browser cache … make it sync with db like our other configuration settings and options"). THREE measured fixes: ① the Task-516 THEMES SURFACE STYLES painted the confirm dialog too — glass = 6% text tint (94% transparent), outline = fully transparent — so the DELETE CATEGORY box was see-through (chip/style.css retires .dlg from every surface list + pins the modal-opaque law). ② importPack trusted the pack’s raw group IDs which COLLIDE with the catalog’s while meaning something else (pack gc=Channels vs catalog gc=Codec → 5.1/7.1 in CODEC; pack ge=Encoder vs catalog ge=Release / Edition → HEVC/AVC there) and ensureGroup()ed unknown ids into NEW duplicate categories — the law is now name→id→synonyms→relaxed resolution into EXISTING categories, zero creation, name de-dupe, junk-category cleanup (chip/app.js). ③ the pack rode localStorage chip:v1 (gone from every other section) — now badge_pack rides the account DB: save/update extract it to its own gzip BLOB column (own 512KB gate — the pack alone gzips to ~460KB and would 413 the shared config ceiling), load merges it back, the dashboard seeds __phoenixBadges from the DB (localStorage chip:v1 = one-time migration bridge, deleted the moment the DB has the pack), badge edits light the Unsaved-changes banner via the phoenix-badge-state wire.  // Task 551 (audit-cf-run15 fix queue F3 — the one-line svg CSP, owner: 'apply the priority-ordered fix queue (REPORT §8) as separate commits with the regression battery, starting with the one-line parser/curl/svg fixes'): an SVG response is a NAVIGABLE same-origin document — any <script> a future upstream-synced artwork file carried would execute in-origin on direct navigation. MEASURED: GET /chip/favicon.svg answered image/svg+xml with CSP null (the only svg in the tree; pure geometry — rect elements, no script/style/onload/foreignObject — so NO live XSS today; the gap was that nothing would stop a future upstream sync from carrying one). FIX: the /chip and /public express.static setHeaders laws each stamp Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data: on image/svg+xml responses (one line per mount; /public ships no svg today — parity so a future file can never silently skip the law). <link rel=icon> image loads are governed by the EMBEDDING documents' CSP, so the chip UI favicon rendering is byte-unaffected; the CSP only governs direct navigation of the svg document itself. PIN: task394_cf_hardening_unit +1 (both stamps present) 29/0. Battery gated 23/24 + the documented environmental subtitlecat-429 (identical baseline). VERSION 1.9.349 -> 1.9.350.  // Task 550 (audit-cf-run15 fix queue F1+F2 — the curl URL-globbing class, both sinks, owner: "apply the priority-ordered fix queue (REPORT §8) as separate commits with the regression battery, starting with the one-line parser/curl/svg fixes"): curl (8.14.1 measured) expands {} and [] in a URL into MULTIPLE dials at dial time — AFTER the egress entry policy validated the pre-expansion spelling (measured PoC: one argv "file[1-2].mkv" → two upstream dials; {a,b}.mkv likewise; -g keeps one literal dial). F1: cf-fetch.cjs curlArgsFor base args -sL → -sgL so every cf-fetch consumer (katdrama/animecube/filmu/nxsha/mapple rungs) dials the URL as opaque data — exactly one request to the exact policy-checked spelling; --proto pins, -- terminator, CR/LF stripping, DNS + final-hop re-checks all verified intact. F2: HubExtractor._curlRedirectTarget (the Task-209 gdflix instant-token peek builds its OWN argv, independent of the cf-fetch builder) gains '-g' as its first flag — one literal HEAD peek, adopted %{redirect_url} still name-policy re-checked (Task-390 law untouched). PINS: task394_cf_hardening_unit +2 (both argvs carry -g). The egress-guard IP parser was vector-verified this run (decimal/hex/octal/mixed/IPv4-mapped all refused, 8.8.8.8 passes) and the fetchWithCurlStatus tail parser measured spoof-proof — the parser class is clean, no parser edit ships. Battery gated (23/24 + the documented environmental subtitlecat-429, identical to the pre-fix baseline). VERSION 1.9.348 → 1.9.349.  // Task 549 (owner: "Remove that Your badge pack url option from stream badge section of configuration ui. And also remove {stream.badge} formatter token from our addon. Only make our addon optimized and implement faster and quicker faster without latency. Remove that your badge pack url option from stream badge section of configuration ui, just make our addon adopt and optimize and use faster." + the standing tap-flash order re-verified live). THE ADDON IS OUT OF THE BADGE-RENDERING BUSINESS — the Nuvio app's own engine (the user's imported pack, matched in-app over the Task-525 candidates) is the single badge renderer; the addon ships candidates only. THREE REMOVALS, one channel, zero consumers left: ① THE UI OPTION GONE — the Stream Badge tab's "Your badge pack URL" row (Task 548) deleted from configure.js: the label+input+hint block, the badgePackUrl state, the badge_pack_url save line and the applyServerConfig restore; the tab boots straight into the chip embed boxes, byte-same. ② THE {stream.badges}/{stream.badgeList} TOKENS GONE — aioformatter engine/fields.js registry entries, adapter.js parsedFile mapping, base.js parse value, configure.js palette rows and formatterPreviewShared.cjs preview feeds all dropped; the palette no longer advertises them (advertise==register stays honest) and any legacy template referencing them degrades per the registry's own unknown-token law. ③ THE ENGINE GONE — src/utils/badgeEngine.cjs (306 lines: env singleton, per-user pack cache, warm, matchBadges/matchBadgesFor, compileBadgeConfig) DELETED with every consumer: the §8e stamp + the resolve-start warm + the enrichMeta opts param (signature back to enrichMeta(urlResult)) in StreamResolver.js, the index.js BADGE_CONFIG_URL boot hook (BADGE_CONFIG_URL/BADGES envs are now read NOWHERE — the no-hardcode law is structural, not conditional), the addonConfig badgePackUrl default + badge_pack_url normalize branch (legacy saved configs carrying the key normalize cleanly — tolerated-and-dropped, hasAny stays false), and the nativeCardBuilders meta.badgeList face append (Task 506). THE OPTIMIZATION IS THE REMOVAL: the resolve path drops ALL badge work — no warm fetch, no compile, no match, no memo, no opts branch — zero badge latency by construction. UNTOUCHED AND RE-PROVEN: the Task-525/526 behaviorHints.filename candidates channel (the app matches its own pack there), the chip pack-builder tool (the user builds/edits/exports the pack for their Nuvio import — the ONLY badge surface left, exactly the owner's own workflow in IMG_5594-5596), streams/sources, save law, sync, publish/gist, CSP, headers, the Task-547 tap-flash law. FLOOR on the final bytes: task548_badge_pack_unit re-aimed in place to the REMOVAL law (engine file absent + zero engine references in src/ + the configure UI strings gone + palette/registry/adapter/base/preview/native-builder mappings gone + legacy badge_pack_url normalize drops cleanly + enrichMeta single-arg + a {stream.badges} template renders no badge text + the candidates-channel markers alive); task461 re-aimed (badge [C]/[E] sections retired; [A] double-year / [B] specialTags+editions / [D] releaseName kept); task506_owner_vectors re-aimed (engine lines dropped, the four owner screenshot vectors still print); battery 24 suites + chip E2E family (task537-541) + task543 + task511 + task451 + task547 taphighlight re-run, all pins re-aimed forward-only (1.9.348 / ?v=296). The gist-engine-era one-off records (task505/507/508/509/544/545, task506_matrix/combos) intentionally left as era records — they reference the deleted engine and are no longer runnable, their findings live in git history and the VERSION chain. VERSION 1.9.347 -> 1.9.348.  // Task 548 (owner: "Don't hardcode the gist badges, and any badges, only make it adopt the users own saved and configured gist badge from direct nuvio app. I only want you to make our addon to adopt and use badge faster and quicker without latency. Don't hardcode just make it support and works and implement faster for all kinds of different and new badges which we don't have most, just make it compatible and supportable with faster and quicker without latency." + "Check the nuvio mobile github repo to under badges and aio streams for better understanding for badges how it works for addon without hardcode."). MEASURED FIRST (reference repos read this session): NuvioMobile-Enhanced HEAD 39c956f5 (Compose Multiplatform, StreamBadgeRules.kt + StreamBadgeSettingsRepository.kt) — the app imports the USER'S OWN pack URL(s) (up to 3, sourceUrl-tracked, stored INLINE at import, never re-fetched; re-import of the same URL = the upsert refresh), parses {filters[{id,groupId,name,pattern,imageURL,isEnabled,tagColor,tagStyle,textColor,borderColor,type?}], groups[{id,name,color,isExpanded}]} with ignoreUnknownKeys (ANY new/unknown badge = just another filter — nothing about a pack is hardcoded in the app), compiles the ACTIVE import (Kotlin Regex) and matches over badgeMatchCandidates (raw.filename FIRST, behaviorHints.filename, name/title/description, the parsed fields, sourceName/addonName, PLUS the whitespace-normalized JOIN of all candidates). AIOStreams (transformers/stremio.ts at HEAD) has NO badge-pack channel at all — its cards are pure formatter text + behaviorHints. VERDICT: the addon's only badge jobs are (a) ship the candidate texts (Task-544-proven 120/120 — untouched) and (b) power the {stream.badges}/{stream.badgeList} formatter tokens from a pack — and that pack is now THE USER'S OWN. ① THE HARDCODE GONE: badgeEngine.cjs DEFAULT_BADGE_URL (the owner-gist constant since Task 460) DELETED — ensureBadgeConfig() with no valid public-https URL is an honest no-op (fail-open, no fetch, no pack invented); the deployment singleton warms ONLY from the BADGE_CONFIG_URL env (deployment configuration, not a hardcode). A fresh loadBadgeConfig(json) export seeds the singleton from an in-memory pack (zero network) — the test floor now loads the verified Task-509 fixture deterministically instead of dialing a gist. ② THE USER'S OWN PACK ADOPTED: addonConfig.normalizeConfig gains badge_pack_url (trimmed, ≤500 chars, hasAny) — the same URL the user imported in their Nuvio app, pasted ONCE into the new Stream Badge tab row (configure.js: label + url input reusing the .size-field visual language — zero new CSS — plus the honest hint; staged → committed ONLY by the Save flows (the Task-515 law), restored by login/applyServerConfig, a version snapshot without the key resets it). The resolver threads ctx.addonConfig.badgePackUrl → enrichMeta(opts) → §8e: user pack FIRST (matchBadgesFor), deployment env SECOND, honest void LAST. ③ FASTER, NO LATENCY: the per-user pack cache (url → {compiled, ts, loading, memo}, 6h TTL, LRU 32, single-flight per URL) — the resolve-start warm (fire-and-forget: fresh hit = a map lookup, cold URL = exactly one background fetch) means the pack is usually hot before the first card is built; the §8e stamp NEVER dials the network — a cold pack renders THIS round badgeless (fail-open, zero cost) and lights from the next resolve; per-pack LRU-1024 text memo + the measured 0.31ms/card sweep. The old design's shared 6h gist refresh for ALL users is GONE from the user-pack channel. ④ VENDOR-OPEN COMPATIBILITY: compileBadgeConfig keeps the app's own admission law (any filter with a name+pattern, unknown fields ignored, isEnabled honored, (?i)→JS-flag translation, 512-filter cap, dropped-counted-never-thrown) — a pack of ALL-NEW badges compiles and lights with zero addon changes. FLOOR: task548_badge_pack_unit (NEW: the no-hardcode law — no env + no user URL = zero fetch + no badges; env-only; user-pack-only; per-URL isolation; single-flight; LRU eviction; cold-pack fail-open; (?i) translation; the badge_pack_url normalize law incl. the version-snapshot reset; the enrichMeta opts threading). task461/task506 re-aimed to loadBadgeConfig(fixture) — zero network, deterministic. Full battery + chip E2E set + task511/543 re-run on the final bytes. UNTOUCHED: the Nuvio app channel (name/title/description/behaviorHints candidates), streams/sources, save law, sync, publish/gist, CSP, headers, the Task-547 tap-flash law. VERSION 1.9.346 -> 1.9.347.
  // Task 542 (owner: "check and fix i told not hardcoded anything, fix it the formatting templates doesnot have that streams full titles, fix it to show everything as a correct metadata as per the formats and custom formats. same formats it should be like this other addon formats, fix it to show as per the formats. Here is the template format. Do check and verify. Clean up unwanted and unused codes and files, do a proper verify first and do a proper check for references then only remove it. Do verify first, don't guess and don't break anything." — screenshots IMG_5585/5588: the owner's Resident Evil (2026) cards). REPRODUCED FIRST on the real pipeline (scripts/task542_format_repro.mjs: enrichMeta -> toParsedStream -> CustomFormatter over screenshot-shaped Aether + CineWave cards), every defect verified in code before a line changed: FOUR data-channel fixes, all template-driven (nothing hardcoded — the tokens the owner's own format/custom-format templates render now carry complete, correct metadata, same-to-same with the reference addon's cards). (1) THE DOUBLE YEAR — the Aether card rendered 'Resident Evil (2026) • (2026)': Aether's card titles bake the hLabel suffix ('Title (2026) • 4K'), and cleanReleaseTitle's non-dotted tail-trim popped the '4K' but STOPPED at the trailing bullet — the Task-460 agreeing-year strip needs the year AT THE STRING TAIL, so the baked year survived AND {stream.year} rendered it again. TWO root causes fixed in cardFormatHelpers.cjs: the U+2022 BULLET joins CLEAN_TITLE_SEPARATORS (the class held only the U+00B7 middle dot), and the tail-walk now POPS separator-only remnants and keeps walking so the junk beneath is reachable. 'Resident Evil (2026) • 4K' now cleans to 'Resident Evil (2026)' everywhere (native builders, {stream.title}, the Task-460 strip), and the card renders 'Resident Evil • (2026)' exactly like the CineWave siblings. (2) THE 'Source Aether Aether' DOUBLING — the Task-526 wire law reaches the formatter channel: toParsedStream fed {stream.indexer} = meta.indexer ?? serverIdentity with NO suppression, so when deriveServerIdentity's URL-host fallback landed on the funnel's OWN label (an aether.* host -> 'Aether'), the owner template line 'Source {addon.name} {stream.indexer}' rendered the doubled text while the WIRE correctly stamped nothing (behaviorHints.indexer suppressed when wireServer == sourceLabel since Task 526). The adapter now runs the SAME case-insensitive comparison vs meta.sourceLabel; precedence kept (a source-stamped meta.indexer still wins — task124 A7/A8 green unchanged). (3) THE RAW 'al' LANGUAGE CODE — Aether's fem gateway resolves 'albanian' to the non-ISO code 'al' (its own alias table) and the card's subtitle tracks carry lang 'al'; the adapter's languageName held Albanian under the ISO 639-1 'sq' only, so {stream.subtitles} rendered the raw code verbatim ('Subtitles: ... Turkish, al, Bulgarian ...') while the native builders (languageFromCountryCode) and the track's own label rendered 'Albanian'. NON_ISO_CODE_ALIAS = { al: 'sq' } in the adapter (a data table, not display hardcoding) — {stream.subtitles} now reads '... Turkish, Albanian, Bulgarian ...'. (4) THE MISSING FULL-TITLE CHANNEL (the owner's headline: 'the formatting templates doesnot have that streams full titles') — the WIRE has carried the Task-526 reference getFilename chain (meta.filename -> meta.releaseName -> the card's OWN emoji-trimmed title text) since 1.9.326, but the ADAPTER stopped at releaseName, so cards whose only release text is the page title (Aether's gateway legs stamp no file_name) rendered NO {stream.filename} line in ANY template while the SAME card's behaviorHints.filename carried the text. The adapter gains the identical third arm (byte-for-byte the wire's derivedTitleFilename expression, same 300 cap, nothing invented): every card's full title now renders in every template that asks for it, and the Task-528 wire append skips when the render already carries it (the includes() guard compares the SAME string). BROWSER PREVIEW BUNDLE rebuilt (scripts/build_formatter_bundle.sh — the bundle inlines the adapter, so the configure-UI instant preview renders the fixed channels byte-identically with the server) + FORMATTER_ENGINE_URL ?v=10 -> ?v=11 (the immutable-7d /public mount can never serve the stale bundle). task511_surface_probe re-aimed to the Task-541/542 family pins (1.9.344, chip v=40, regex.js v=25, configure busters ?v=540, bridge v=40 family-wide, formatter-engine v=11) — it had been stale since the Task-537 era and was NOT part of the battery floor. FLOORS: battery 24/24, task124_unit 49/0 (the cleanReleaseTitle battery + the {stream.indexer} precedence pins), task100_unit 108/0, task461 ALL GREEN, task506_owner_vectors + audio canaries 0/22 misses, task515_owner_template 9/0, task382_sanitize 21/0, task511 ALL GREEN (re-aimed), task542_format_repro verdicts all clean (doubleYear=false sourceDoubled=false rawAl=false filenameLine=true). UNTOUCHED: streams/sources, the Task-540 no-anim switch + category-row laws, the Task-533 scroll lock + THEME QUARANTINE, save law, sync, publish/gist, CSP behavior, all headers, the chip family (v=40 stands). CLEANUP (the owner's 'clean up unwanted and unused codes and files — verify references first'): reference-checked sweep over src/ + public/ + chip/ — every candidate verified referenced (formatter-engine.js = the chip regex page's own vendored engine + the rebuilt preview bundle surface; LEGACY_DEFAULT_FORMATTER_PAIR = the stored-config migration path the resolver + preview endpoint + browser bundle share; deriveReleaseSite = the Task-370 {stream.site} formatter-side fallback); NOTHING removed — the honest sweep result is recorded in the worklog, zero dead files found on the production surfaces. VERSION 1.9.343 -> 1.9.344.
  // Task 532 (owner: 'Fix this make it fit perfectly for the pop up editor. Without scrolling up and down. Also check and make it work for matching badges option all kinds of. https://xperience-app.com/badges — Also check this new update from this repo and upgrade to our existing settings and options also add new features and options which are new and not available on our addon. Make sure don't add those which i have told you to remove earlier. Make sure to add new features on it own tabs for both badges and regex section for stream badge. https://github.com/aljaz-h/chip.git'). THREE LAWS SHIPPED. ① FIT + GLUE (the phone screenshots showed the 672px box ~1100px of content — body scrolled internally AND the .abs box drifting with the outer page's scroll, so using the editor meant scrolling up and down twice): the editor is COMPACTED to fit its own cap with zero internal scrolling — global metrics tightened (labels 11px, inputs 30px, swatch dots 14px, tighter paddings/gaps), the three chip-specific rows (Category/Style/Include) share ONE trio row (every control keeps its own label + handler + wiring), phones <640px get the site's own mobile law (their BadgeLookSwap is height-capped max-h-72): preview chip + Looks cards share one horizontal strip, look cards scroll SIDEWAYS only, footer/Done tightened — measured 430×932 total ≈ 640px ≤ 672 cap; AND the embed box is GLUED to the parent's visible band for its whole lifetime: the one-shot place()+ResizeObserver+timeouts are replaced by a requestAnimationFrame loop that re-reads chipBand() and re-centres the box EVERY frame (self-terminating on close via xedRaf cancel), so the editor behaves exactly like the site's position:fixed dialog — pinned on screen over the dimmed page while the document scrolls underneath; keyboard/resize/font-settle covered by the same continuous law. Desktop ≥640px keeps the site-exact two-column dialog, compacted. ② MATCHING ALL KINDS verified by E2E: pattern editing + the live validity stat + preview repaint + pack JSON drive through the same universal b.p path for base catalog badges (Resolution/Source/Audio/Streaming/Warnings), custom +ADD badges in custom catalogues, and borrowed-image badges — all kinds light up and compile. ③ UPSTREAM UPGRADE grafted (vendored base df4b5aa8 → upstream HEAD f7c48f9f, measured commit-by-commit): 'Color by importance' (Group/Importance segments; catalog tiers hero #ffd54a / info #8a8a93 / warn #ff6b6b, t/tv on every badge, -tier artwork dirs for image mode), 'Tone' switch (Color/Mono/B&W — canvas-recoloured images embedded in the pack, toneColor through resolve/build/minis, Mono color picker), 8 Expressive designs (Gem, Aura, Tape, Halftone, Blueprint, Tab, Beam, Fade) under their own 'Expressive' design group, wider 1760px layout on ≥1700px screens. catalog.js taken byte-faithful from upstream HEAD (artV 75cd49f7, CHIP_V 30); app.js/index.html/style.css grafted function-by-function ONTO our diverged copies (Tasks 512-531 editor/custom-badges/packs/save-law work preserved); artwork synced to full upstream parity (124 dirs, diff -rq clean); README/CREDITS/LICENSE/social-preview synced; build.py NOT taken (ours carries the Task-510 rebrand; catalog.js is the shipped artifact). UPSTREAM REGEX PAGE: regex.js/formatter.js/formatter-engine.js/regex.css/formatter.css are BYTE-UNCHANGED upstream since df4b5aa8 (verified by diff) — the regex section gains nothing new upstream (its 'Never terms' picker predates our vendoring and is already live); formatter.html stays not-vendored and the credits section stays REMOVED (owner orders — the only upstream-touchable deltas there are README/LICENSE files, not UI). NOTHING ELSE MOVED: the save law, confirm dialogs, focus law, band∩document clamp, publish/gist flow, the whole dashboard. Chip family tags v=29 → v=30 (index.html data-v + 4 asset tags + regex.html data-v + its style.css tag + catalog.js CHIP_V + configure.js iframe busters ?v=529 → ?v=530).  // Task 531 part 2 (the SAME owner video, verified as the user on the LIVE production deploy of part 1: the real logged-in user path at iPhone size showed the sheet's 'Editing: {name}' header + ✕ CLIPPED under the parent topbar — the placement centred the sheet in the raw visible band whose top extends ABOVE doc 0 whenever the iframe's top edge sits below the parent viewport top (topbar + tab header), and content at negative document Y can never render; the sheet also rode the JS override band.height−16 = ~98% of the phone, defeating the site's own 42rem/672px dialog cap the stylesheet already carries). FIX in chip/app.js openBadgeEditor embed law ONLY: ① usable band = band ∩ DOCUMENT — [max(0, band.top), min(band.bottom, body bottom)]; ② maxHeight = min(672, document-visible space − 16) — the sheet now floats centred in the doc-visible band with the dimmed page visible above and below it, header + ✕ + Done always reachable, byte-same presentation to the xperience-app.com recording; standalone /chip/ untouched (no band → the stylesheet's own min(672px, 100vh−24px) cap rules, as before); the Delete/Reset confirm dialogs keep the Task-521 law untouched. Chip family tags v=28 → v=29 (index.html data-v + 4 asset tags + regex.html data-v + catalog.js CHIP_V) so the immutable-cached app.js?v=28 can never serve the old placement to the already-deployed fleet. VERIFIED local: task529 badge-editor E2E ALL GREEN (A standalone mobile + B desktop two-column + C real-embed band law), task511 surface probe re-aimed (1.9.332 + v=29) ALL GREEN, task521 embed switch probe GREEN, header matrix unchanged (documents max-age=0 / assets immutable); then pushed → production user path re-run 17/17 at 430×932 (throwaway account, real login, hamburger drawer, Stream Badge tab, ?v=529 iframe, ✎ opens the sheet with the header fully visible centred over the dimmed page, Escape closes, zero console errors, account deleted). NOTHING ELSE MOVED. VERSION 1.9.331 → 1.9.332.  // Task 531 part 1 (owner video 2026-11-11 19:59 +05:45 'ScreenRecording_11-11-2026 19-59-55_1.mp4': 'I said same like this not like our it show down for editor ours, while xperience opens like that for editor. Make it same to same.'). MEASURED FIRST: the recording shows ONLY xperience-app.com on the owner's iPhone — the /badges editor opening as a centred modal sheet over the dimmed page (Editing: HDR10 header, looks grid, Name field, Done footer; SeaDex edit with image URL/pattern/colours/Duplicate/Delete). Production was ALREADY 1.9.330 with the recreated box (manifest + /chip/ v=28 + openBadgeEditor verified live before this task), so 'ours shows down' could not be the new wire — probed every HTML surface's cache headers and found the real wire: the configure embed loads the chip entry documents themselves as /chip/?v=521 and /chip/regex.html?v=521 (iframe src busters fixed at Task-521 values, never bumped), and the /chip express.static setHeaders law stamps 'public, max-age=604800, immutable' on ANY path carrying a ?v= query — the HTML DOCUMENTS included (measured live: /chip/?v=521 AND /chip/regex.html?v=521 both immutable 7d, while /chip/index.html, /chip/regex.html bare, /configure no-store and /public/configure.js max-age=0 all revalidate). So every device that opened the Stream Badge tab before the 13:35 UTC 1.9.330 deploy — the owner's phone at 15:59 UTC included — kept executing the PRE-Task-529 build (the old inline editor that expands DOWN the page) for up to 7 days, while every fresh client got the new centred box; the same class explains Task 528's 'the screenshots render a pre-1.9.327 wire' note. FIX, two layers: ① the /chip setHeaders law now distinguishes DOCUMENTS from ASSETS — directory-root ('/' or '') and *.html paths (ANY query) are stamped 'public, max-age=0' (revalidate every load, the law Task 512's comment always intended), /badges/ artwork keeps 30d immutable, real files with ?v= keep 7d immutable; ② configure.js bumps BOTH iframe busters ?v=521 → ?v=529 so the already-poisoned devices purge on their next /configure load (/configure is no-store and configure.js itself is sha-busted max-age=0, so the new URLs reach every client in exactly one page load; after layer ① the buster value can never pin the document again). NOTHING ELSE MOVED: the box, its placement band law, chip assets (v=28), the regex builder, every tab — byte-untouched. VERIFIED: local header matrix across all four URL forms (document forms max-age=0 incl the exact /chip/?v=529 embed URL and a query-carrying *.html; /chip/app.js?v=28 + /chip/style.css?v=28 + /chip/badges/…?v=artV still immutable), task529 badge-editor E2E ALL GREEN, task511 surface probe GREEN, task521 switch probe GREEN, then pushed and re-probed on production + a real logged-in user path at iPhone size (throwaway account, never the owner's): the box opens as the centred sheet over the dimmed page — same to same with the recording. VERSION 1.9.330 → 1.9.331.  // Task 529 (owner: 'Now i want you to implement and recreate only the badge editor for stream badge section. Instead of this badge editor below when user try to edit existing or new badges, make it open as a box same like in this xperience website as you can see in the image as well. Make it show like this when user press to existing or new badge editor, make it same to same without changing and modifying anything form this website only for badge editor option not any other options and settings. Also use same badge logo for our stream badge section. Instead of our old badge editor upgrade it with this new badge editor tool box same to same from this xperience web site. Make sure everything works same to same just change the old to this new for badge editor only for all badge editor options. Make sure every settings and options works and wired, connected, and do everything it need to be, make sure it works in production as per the settings and options does, do verify in production and also as a user as well. Don\'t change and modify anything else in our configuration ui page beside which i have mentioned … Don\'t break anything else and don\'t guess and make no mistakes.') MEASURED FIRST — the Xperience editor was reconstructed from the LIVE SITE ITSELF, not from the screenshots alone: the pasted /badges HTML carried no dialog markup, so the app\'s compiled chunks were pulled (badges route chunk DgOjnBra.js = the Pinia badge store + matched-looks finder Hs; dialog chunk CZFfwgtP.js = BadgeEditDialog/BadgeColorControl/BadgeLookSwap/BadgeChip) and the design tokens came from entry.CV5VNVki.css (dark card oklch(19% .015 285)=#13131A, popover #1D1D26, muted-fg #919298, border white/8%, input white/14%, primary oklch(62.5% .21 280)=#746FFF, destructive #FF6367, radius .625rem, surface #06080C, shadow 0 12px 32px -8px #00000080, Inter). RECREATED SAME-TO-SAME in chip/app.js openBadgeEditor: the old inline \'Badge editor\' SECTION (index.html #editor) is GONE — tapping ✎ on a badge row or + ADD on a category now opens the MODAL BOX: header \'Editing: {name}\' (live-updates as you type) + ✕, hint \'Adjust this badge\'s colors, logo, and match pattern.\', live badge preview on the site\'s near-black surface (34px rounded-[6px] BadgeChip replica: fill only in filled style, border only in bordered, image logos at 2px 3px), the LOOKS section (\'Looks\' label + \'Matched looks ⌄\' dropdown with count pills + look-card grid — Original card restores the snapshot, palette cards preview the badge under each pack palette and click-applies it, check badge on the active look), then Name / Image URL (\'Leave blank for a text badge\') / Match pattern (regex) / Background / Border / Text — each colour row is the site\'s BadgeColorControl: swatch button + mono hex input + the EXACT 10-preset dot row (#0B0B0B #1A1A1A #FFFFFF #FF858283 #7C5CFF #00A8E1 #84BD00 #E50914 #F7941D checkerboard-transparent) + conic-rainbow custom picker, and the site\'s law that a transparent Background flips the badge to bordered. Then Duplicate (site\'s \'{name} copy\' law, dialog closes) / Delete (red destructive — keeps the chip confirm law) / Reset (base badges), and the full-width \'Done\' footer button; ✕/backdrop/Escape/Done only close, every keystroke edits LIVE (the site\'s updateFilter-on-input law, rAF-coalesced). EVERY chip setting the old editor carried stays wired in the same visual language: Category select, Style (follow category / filled / bordered / filled and bordered), \'Include in pack\', the ↺ follow-category colour state, ∅ transparent, AARRGGBB import tolerance, and the site\'s own hint (\'Nuvio won\'t show this badge - it needs a name and a match pattern.\') plus the chip pattern-validity stat. EMBED LAW: the box centres in the PARENT\'S VISIBLE BAND (chipBand, the Task-521 centre law) with an internal scroll, focus-trapped, Escape-closes, focus returns to the opener; the placement re-runs on box resize (ResizeObserver) so a font/image settle can never overflow the band. SAME BADGE LOGO: the dashboard\'s Stream Badge tab icon swaps from lucide \'badge\' (scalloped) to lucide \'tags\' — the site\'s own Badges glyph (paths from its sidebar/bottom-nav). NOTHING ELSE MOVED: Start/Style/Export tabs, catalogues, slide-delete, borrow, designs, formatter, regex builder, export/publish, the phoenix-badge-state save law and CSP all byte-untouched (chip CSP hashes re-derive at boot from the edited files by design). NEW TOOL: scripts/task529_badge_editor_e2e.mjs (real-browser E2E: box opens from ✎/+ADD, live title, pattern stat, swatch+transparent style-flip, follow-category restore, duplicate law, delete-confirm law, looks apply/restore, Done/Escape/backdrop close + focus return, real-embed band law + save law, zero console errors). VERSION 1.9.329 → 1.9.330.  // Task 528 (owner: 'aether is showing double 2peckle 2peckle and aether aether in formats and also for moviesdrive is showing ignatiusphoenix our addon name … hdhub4u is not showing the sizes … atlantic source and movies drive source also not showing enriched metadata and sizes … do check for all kinds of badges top to bottom end to end'). MEASURED FIRST, three wire-level verdicts from the owner's 5 screenshots + the real app source (luqmanfadlli/NuvioMobile-Enhanced, the fork the owner runs — cloned and read at the pinned enhanced-branch commit 93893a4): ① THE SCREENSHOTS RENDER A PRE-1.9.327 WIRE — the app view predates the 05:32 deploy (their 'Source 2Peckle 2Peckle'/'Source Aether Aether' doubling was the indexer-equals-source-label class Task 526 already suppressed; the live 1.9.328 no-store wire carries no indexer on those cards, byte-verified). ② THE MoviesDrive 'Ignatiusphoenix' LEAK IS REAL AND LIVE — the Task-462 4K page-card rides /dl/<payload> on the ADDON'S OWN HOST, and the §11 subSource self-routed guard only listed /proxy+/range-proxy, so the card derived subSource 'Ignatiusphoenix-7u20' from our own hostname → the owner template rendered '🛰️ Source MoviesDrive Ignatiusphoenix-7u20' (live-verified via production /debug/source/moviesdrivev2: the page-card's URL host IS the addon host; MovieDrive's real cards DO carry bytes+releaseName when their chains resolve — hdhub4u sizes likewise verified flowing 4/5 on production — Atlantic's void is upstream-honest: live-transcode lanes ship no file sizes, its Vidbox lane already carries REAL HDR range tags). FIX: §11's self-routed guard now covers EVERY addon-served stream route (/proxy, /range-proxy, /dl, /gotaku/hls, /gotaku/seg, /subfix) — pathname-listed so it stays host-agnostic; unit-verified: all relay routes → clean null, a REAL upstream host still derives. ③ THE 7.1/5.1/6.1/2.0 BADGES ARE DEAD IN THE OWNER'S OWN BADGE GIST, NOT IN OUR WIRE — the live gist (SaugatXthaa/969dec…, refetched 2026-11-11) carries DOUBLE-ESCAPED regexes on exactly 9 audio filters (gc ch-20/51/61/71 + ga a-th/a-dd-dv/a-dtsx/a-dtsx-hd/a-dtsx-hdma: JSON 'dd\\\\+?' decodes to a regex matching a literal BACKSLASH, '[\\\\s._-]*' never matches whitespace; a-dd-dv additionally fails to compile — 'bad character range'), so the app's engine silently drops them while all other 212 patterns still light (the screenshots' HYBRID/Blu-Ray/4K/DV·HDR10+/10b chips are exactly those working groups). Our wire already carries the codec-adjacent grammar the intact patterns match ('Atmos 7.1' → ch-71 verified match; 'DDP 5.1' → ch-51; the ch-51 7.1-wins negative guard is by design). DELIVERABLE: download/PhoenixX_badge_gist_corrected_task528.json — the owner's live gist with ONLY the 9 corrupted patterns restored to the working Task-509 versions, byte-identical elsewhere, 221/221 compile, per-token match-verified. ④ THE 1.9.328 DESCRIPTION STAMP WAS A MEASURED DISPLAY REGRESSION ON THE OWNER'S APP — the fork's StreamParser.kt:45 parses `description ?: title` and StreamCard renders that as the card SUBTITLE body, so stamping description = filename REPLACED the template-rendered multi-line format face with the raw filename on every filename-bearing card. REVERTED: the description key returns to absent (Stremio byte-identical to the long-standing pre-527 wire) and the SAME honest grammar line now rides the TITLE tail — the fork's badgeMatchCandidates (StreamBadgeRules.kt:271 @93893a4) lists name/title/description individually, so every build class keeps a grammar-bearing candidate AND the rendered card GAINS the release-name line (display richer, never thinner); honest-void guarded, append skipped when the render already carries the filename (VixSrc-class inline titles). Census re-aimed to the Task-528 laws (title-renders-grammar, description-key-absent, title-channel lights for old builds) — 6/6 gates green on a fresh local 121-card Moana resolve. FLOORS ALL GREEN local: task525 8/8, task524 22/22, task515 9/0, task506 canaries 0/22 misses + owner-vectors exit 0, task100 108/0, task124 49/0, task461 ALL GREEN, task500 39/39, task511 chip GREEN, task521 GREEN, task505 31/1 = the documented pre-existing upstream-gist compile drop. PROTECTED: name/title template faces byte-unchanged (the append is a wire-layer tail, after the formatter), every Task 505/506/515 release-text contract intact, Task 521-523 UI untouched, no template change, no formatter bundle change, honest-void guards preserved, no hardcoded metadata anywhere (the grammar line is the card's own parse text; sizes only when upstream provides). VERSION 1.9.328 → 1.9.329.
const LOGO_CACHE_V = '1';  // Task 476: manifest logo cache-buster — bumped BY HAND only when public/logo.png bytes change. Per-deploy ?v=VERSION busting made every phone re-download the 42KB logo after each release (owner: "logo it takes alot of times to show up in addon").
// Task 640b: the durable bundle key folds the CARD-SHAPE version (a dedicated
// constant inside streamCacheStore that changes ONLY when the card wire shape
// changes) — NOT the addon VERSION. Measured 1.9.458→459: the version-keyed
// key wholesale-orphaned every durable row on every deploy, so each fresh
// boot re-ran the full starved sweep on every title (the owner's recurring
// "first try returns almost nothing after an update" class — hydrated 0/18
// despite 200+ fresh rows). Shape-stable deploys now hydrate across restarts
// AND deploys; the Task-305 stale-shape protection is preserved exactly (the
// shape constant's comment is the bump contract; the resolver's per-card
// build catch is the second guard). setSchemaVersion stays exported as a
// compatibility no-op and is intentionally NOT called with VERSION anymore.
const { newSourcesForSnapshot } = sourceRegistry;

// Task 74: reliable boot telemetry. /debug/env reads globalThis.__phoenixBootAt
// but it was never SET anywhere, so startedAt silently fell back to a
// per-request Date.now() — set it once at module load instead.
globalThis.__phoenixBootAt = Date.now();
// Task 74: instance identity for the /health watcher. Distinguishes
// multi-instance deployments (each instance gets its own RENDER_INSTANCE_ID)
// and boot recycles — the objective answer to "UptimeRobot keeps it awake,
// why is it still cold?".
const INSTANCE_ID = process.env.RENDER_INSTANCE_ID || `local-${process.pid}`;
// Task 74: keepalive probe visibility — UptimeRobot pings `/` every few
// minutes; if rootHits does not climb, the monitor is NOT pointed at this
// deployment (that alone explains spin-downs "despite UptimeRobot").
let rootHits = 0;
let lastRootHitAt = null;

const logger = console;

// ── r21: IN-APP ANTI-HIBERNATE SELF-PING (the 502 killer, img_5187) ────────
// Evidence from /health: the free instance hibernated DESPITE UptimeRobot
// (monitors have gaps, pauses, plan limits and outage windows), and every
// wake window serves 502/503 to anything arriving before listen (~30-60s on
// the 0.1-CPU tier) — the user's login hit exactly that window ("Server
// waking up (HTTP 502) — retrying (2/3)" in the Load Saved Configuration
// dialog). Render hibernates a free instance after 15 minutes without
// inbound requests; a real request every 10 minutes makes hibernation
// STRUCTURALLY IMPOSSIBLE for this instance — independent of any external
// monitor's health. Deliberately NOT the Task 54 no-prewarm revival: no
// upstream TLS warmup, no source work, no cache filling — one GET to our own
// /manifest.json (the lightest real route; also exercises the full listen
// path every tick). The ping counts as inbound traffic for Render's idle
// detector but is excluded from the keepalive.rootHits external-monitor
// telemetry (it hits /manifest.json, not /). SELF_PING=off reverts to
// monitor-only behavior; a non-Render deployment (no RENDER_EXTERNAL_URL)
// never pings.
const SELF_PING_URL = process.env.RENDER_EXTERNAL_URL || '';
// Task 485 (owner: "fix why our server is not working properly, showing this error for most of the time"): a ~30-min monitor-ring gap (17:18→17:49Z) proved the service WAS suspended despite the armed 10-min self-ping — one throttled/lost ping starts Render's 15-min idle clock and the next ping lands 10 min later, inside the window. 5 min puts 3 pings inside every idle window (2 spare after any single miss). Cost-neutral on the free tier (the service was already trying to be always-on).
const SELF_PING_INTERVAL_MS = 5 * 60 * 1000; // Render idles at 15 min — 3 pings per idle window
let selfPingCount = 0;
let lastSelfPingAt = null;
let lastSelfPingStatus = null;
async function selfPingOnce(reason) {
  if (!SELF_PING_URL) return;
  try {
    const t0 = Date.now();
    const res = await fetch(`${SELF_PING_URL}/manifest.json`, {
      signal: AbortSignal.timeout(15000),
      headers: { 'user-agent': 'PhoeniX-SelfPing/1.0' },
    });
    selfPingCount++;
    lastSelfPingAt = Date.now();
    lastSelfPingStatus = res.status;
    if (selfPingCount <= 3 || res.status !== 200) {
      logger.log(`[self-ping] #${selfPingCount} (${reason}) ${res.status} in ${Date.now() - t0}ms`);
    }
  } catch (e) {
    lastSelfPingAt = Date.now();
    lastSelfPingStatus = 0;
    logger.log(`[self-ping] (${reason}) failed: ${e?.message || e}`);
  }
}

const fetcher = new Fetcher(logger);

// ─── Task 335 (run-8 owner decision ③): connect-time-guarded fetch ────
// The guarded plain-fetch rung: same fetch contract, but the connection is
// made through the egress-guard dispatcher whose lookup validates EVERY
// resolved address at connect time (closes the entry-check→connect DNS
// TOCTOU on the rungs that carry user-controlled URLs). Falls back to the
// plain global fetch when the kill-switch (EGRESS_CONNECT_GUARD=0) is set
// or the lazy undici import fails — boot and playback never depend on it.
// The self-ping deliberately stays on the plain fetch (it fetches loopback
// by design), and the got-scraping rungs keep their entry + per-hop +
// final-hop chain (owner condition: no playback-transport changes).
let GUARDED_DISPATCHER_PROMISE = null;
async function guardedFetch(url, init = {}) {
  if (!GUARDED_DISPATCHER_PROMISE) GUARDED_DISPATCHER_PROMISE = guardedDispatcher();
  const dispatcher = await GUARDED_DISPATCHER_PROMISE;
  if (!dispatcher) return fetch(url, init);
  const { fetch: undiciFetch } = await import('undici');
  return undiciFetch(url, { ...init, dispatcher });
}

// Task 178: protocol-aware self-URL builder. Every route used to hardcode
// `https://${req.headers.host}` — correct on Render (TLS terminates at the
// proxy, host = the https domain), but any plain-HTTP hop (local verification
// and every past local subtitle test session) produced https://self URLs that
// TLS-handshake-fail against the addon's own http port (EPROTO wrong version
// number) — sabotaging /subfix validation, natsuki probes and guard tracks.
// Render's proxy sends x-forwarded-proto: https, so prod behavior is
// byte-identical; local testers pass x-forwarded-proto: http.
const hostUrlFromReq = (req) => {
  // Task 321 (security audit run-1, NV stream-host-header-reflection-durable-
  // card-cache-binding): Host / X-Forwarded-Proto are trust decisions — the raw
  // values were reflected into the manifest (public 600s cache) and into every
  // absolute /proxy card wrapper, which the durable stream cache then re-serves.
  // Two layers, both behavior-preserving for honest traffic:
  //   1. SCHEME pin — x-forwarded-proto is clamped to https|http (a crafted
  //      `javascript` value produced url "null" / scheme injection).
  //   2. HOST pin — when the deployment knows its own origin (RENDER_EXTERNAL_URL
  //      is set on every Render service and consumed at index.js:245/6823), a
  //      request Host that does NOT match it is answered with the pinned origin;
  //      client-supplied Host can no longer mint self-URLs. Malformed Host shapes
  //      (spaces, CR/LF, non-hostname chars) fall back to the pinned origin too.
  //      Local/dev (env unset) keeps the legacy request-derived behavior with the
  //      scheme clamp and a hostname-shape sanity check.
  const rawProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'http' ? 'http' : 'https';
  const pinned = process.env.RENDER_EXTERNAL_URL ? (() => {
    try { return new URL(process.env.RENDER_EXTERNAL_URL).origin; } catch { return null; }
  })() : null;
  const rawHost = String(req.headers.host || '').trim();
  const hostShapeOk = /^[A-Za-z0-9.\-]+(:\d+)?$/.test(rawHost);
  if (pinned) {
    try {
      const reqUrl = new URL(`${proto}://${rawHost}`);
      if (hostShapeOk && reqUrl.host === new URL(pinned).host) return reqUrl;
    } catch { /* fall through to the pinned origin */ }
    return new URL(pinned);
  }
  if (hostShapeOk) {
    try { return new URL(`${proto}://${rawHost}`); } catch { /* impossible after the shape check */ }
  }
  return new URL(`${proto}://localhost`);
};

// Task 652: SWR-served cards restore subtitle track URLs minted by EARLIER
// boots — dead capability tokens 404 the xlat (AI-translation) and keyed
// provider rows at the player's fetch (the prod-measured "no subtitles from
// any provider" class). The engine serve boundaries restamp their own rows;
// the durable STREAM cache needs the same law applied to the stream wire's
// subtitles arrays (memoized per-sid-per-boot token inside
// restampServedSubTracks keeps the re-stamped URLs deterministic within the
// boot, so repeated serves share one materialization/trJob key).
function restampStreamSubTracks(streams, syncId, hostUrl) {
  const sid = String(syncId || '');
  if (!sid || !Array.isArray(streams) || !streams.length) return streams;
  let changed = false;
  const out = streams.map((s) => {
    if (!s || typeof s !== 'object' || !Array.isArray(s.subtitles) || !s.subtitles.length) return s;
    const subs = restampServedSubTracks(s.subtitles, sid, hostUrl);
    if (subs === s.subtitles) return s;
    changed = true;
    return { ...s, subtitles: subs };
  });
  return changed ? out : streams;
}

// Task 394 (audit-cf-run1 hardening: proxy-self-path-recursion): the relay
// faces (/proxy, /range-proxy, /subfix) are open-by-design video relays, but
// a target pointing back at THIS deployment lets one request amplify into a
// self-feeding proxy chain (each hop burns our own egress + a worker). Refuse
// any target whose host is OUR OWN — both spellings of "own": the pinned
// deployment origin (RENDER_EXTERNAL_URL, the same trust anchor
// hostUrlFromReq uses) and the incoming request's Host (custom domains /
// local testing). Case-insensitive; port-tolerant on the request side.
const isSelfTargetHost = (hostname, req) => {
  const h = String(hostname || '').toLowerCase().replace(/\.+$/, '');
  if (!h) return false;
  const candidates = new Set();
  try {
    const pinned = process.env.RENDER_EXTERNAL_URL ? new URL(process.env.RENDER_EXTERNAL_URL).hostname : '';
    if (pinned) candidates.add(pinned.toLowerCase());
  } catch { /* malformed env — nothing pinned */ }
  try {
    const reqHost = String(req?.headers?.host || '').split(',')[0].trim().toLowerCase();
    if (reqHost) candidates.add(reqHost);
  } catch { /* no host header */ }
  for (const c of candidates) {
    if (h === c || h === c.replace(/^www\./, '') || c === h.replace(/^www\./, '')) return true;
  }
  return false;
};
const sources = createSources(fetcher);
const extractors = createExtractors(fetcher, logger);
const extractorRegistry = new ExtractorRegistry(logger, extractors);
const streamResolver = new StreamResolver(logger, extractorRegistry, fetcher);

const app = express();
// r19 audit fix: suppress the framework fingerprint header.
app.disable('x-powered-by');
// Task 195: heal double leading slashes (legacy manifest URLs pointed players
// at https://host//public/... — Express never matched those; see the durable
// uploads block below the static mount for the full story).
// run-7 audit fix (confirmed-low api-csrf-guard-double-slash-heal-order-bypass):
// the heal MUST run before every path-sensitive middleware — sameOriginApiGuard
// classified on the raw pre-heal path, so '//api/...' spellings skipped the
// Origin/CT gate entirely while the heal made the same request routable. The
// HTML-surface header predicate below and every rate-tier mount benefit from
// the same canonicalization.
app.use((req, res, next) => {
  if (typeof req.url === 'string' && req.url.startsWith('//')) {
    req.url = '/' + req.url.replace(/^\/+/, '');
  }
  next();
});
app.use(cors({ methods: ['GET', 'HEAD', 'OPTIONS'] }));
// Task 635b — feed the stall-context recorder: the last 80 non-noise routes
// served, so a >=5s loop-stall capture shows WHAT the instance was serving
// when the loop froze (user rounds vs monitor traffic vs third-party noise).
// Uptime-pinger faces (/health, /manifest.json, /public, /chip, root) are
// skipped — a 30s pinger would otherwise drown the signal.
app.use((req, res, next) => {
  try {
    const p = req.path || '';
    if (p !== '/' && !p.startsWith('/health') && !p.startsWith('/manifest.json') && !p.startsWith('/public/') && !p.startsWith('/chip/') && !p.startsWith('/favicon')) {
      noteRouteForStallRecorder(req.method, p);
    }
  } catch { /* recorder never blocks a request */ }
  next();
});
// r19 perf fix (config-UI audit #3): gzip/deflate for every response — the
// 461KB configure bundle served RAW (525KB cold dashboard load with no
// compression anywhere). Compression middleware ~120KB over the wire for
// the same bytes; API JSON shrinks too. Skips compressible streams by
// content-type automatically (video passthrough is unaffected).
app.use(compression());
// r19 audit fix (security F12): baseline security headers on EVERY response —
// the deployment had none outside /status. Deliberately CSP-lite for the two
// HTML surfaces only (the dashboard imports Google Fonts + an inline boot
// splash; a strict script-src would break it — the frame-ancestors + nosniff
// + referrer baseline still closes the clickjack and MIME-sniff classes
// globally).
// r21: React is now VENDORED same-origin (/public/vendor/) — esm.sh is
// dropped from script-src AND connect-src entirely, so the dashboard can no
// longer execute or fetch ANY third-party script origin (supply-chain
// hardening; fonts remain the only external dependency, style/font only).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Render terminates TLS; the app is never served over plain HTTP except
  // local tests where the header is harmless. Task 451 (web-check scan):
  // max-age raised to the 1-year HSTS preload-programme floor + the preload
  // token (https-only deployment; includeSubDomains kept — no plain-HTTP
  // subresource exists anywhere in the surface inventory).
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  next();
});
// Task 451 (owner: web-check scan — "Content-Security-Policy allows inline
// scripts"): 'unsafe-inline' leaves every HTML surface open to ANY injected
// inline <script>. Replaced by EXACT sha256 hashes derived at boot from the
// real public/*.html bytes — inline script blocks AND inline event-handler
// attribute bodies. Deriving at boot (instead of hardcoding) means a future
// HTML edit can never silently desync the policy: whatever ships is exactly
// what runs, and anything unknown is dead on arrival — which is the point.
function deriveInlineCspHashes(files, baseDir = 'public') {
  const blockHashes = new Set();
  const attrHashes = new Set();
  for (const f of files) {
    let html = '';
    try { html = readFileSync(join(__dirname, '..', baseDir, f), 'utf8'); } catch { continue; }
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      /* Task 541 bug hunt: the skip keyed on `\bsrc\s*=`, which also matched `data-src=` —
         an inline block carrying a data-src attribute would have shipped UNHASHED and died
         under the strict CSP. The skip now requires a real whitespace/start boundary. */
      if (/(?:^|\s)src\s*=/i.test(m[1]) || !m[2].trim()) continue;
      blockHashes.add(createHash('sha256').update(m[2]).digest('base64'));
    }
    /* Task 541 bug hunt: handlers were hashed ONLY in the double-quoted form — a future
       single-quoted or unquoted handler would have shipped unhashed and been blocked
       (silent feature death of exactly the kind the boot derivation exists to prevent).
       Browsers hash the HTML-PARSED attribute value (entity-decoded), so the body is
       decoded the same way before hashing; no entities exist in the shipped handlers,
       so today's hashes are byte-identical. */
    const decodeEntities = (s) => s
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    for (const m of html.matchAll(/\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const body = decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
      if (!body.trim()) continue;
      attrHashes.add(createHash('sha256').update(body).digest('base64'));
    }
  }
  return { blocks: [...blockHashes], attrs: [...attrHashes] };
}
const INLINE_CSP_HASHES = deriveInlineCspHashes(['configure.html', 'status.html', 'upload.html']);
const CSP_SCRIPT_SRC = `script-src 'self'${INLINE_CSP_HASHES.blocks.map((h) => ` 'sha256-${h}'`).join('')}` +
  (INLINE_CSP_HASHES.attrs.length ? ` 'unsafe-hashes'${INLINE_CSP_HASHES.attrs.map((h) => ` 'sha256-${h}'`).join('')}` : '');
console.log(`[task451] CSP script-src: ${INLINE_CSP_HASHES.blocks.length} inline-block hash(es) + ${INLINE_CSP_HASHES.attrs.length} handler hash(es) derived from public/*.html`);
// Task 510 — the Chip surface (the Stream Badges tab's embedded editor,
// github.com/aljaz-h/chip integrated verbatim) derives its OWN inline-script
// hash from chip/index.html, separate from the dashboard's — the two CSPs
// have different allowlists and must never share a hash pool.
const CHIP_CSP_HASHES = deriveInlineCspHashes(['index.html'], 'chip');
const CHIP_CSP_SCRIPT_SRC = `script-src 'self'${CHIP_CSP_HASHES.blocks.map((h) => ` 'sha256-${h}'`).join('')}` +
  (CHIP_CSP_HASHES.attrs.length ? ` 'unsafe-hashes'${CHIP_CSP_HASHES.attrs.map((h) => ` 'sha256-${h}'`).join('')}` : '');
console.log(`[task510] chip CSP script-src: ${CHIP_CSP_HASHES.blocks.length} inline-block hash(es) derived from chip/index.html`);

// Clickjack protection + CSP for the HTML surfaces (the API/manifest/stream
// routes are consumed by apps, not frames — the header is inert there).
app.use((req, res, next) => {
  const p = req.path || req.url || '';
  // Task 510 — the Chip surface (Stream Badges tab embed): its own HTML
  // policy branch, checked BEFORE the dashboard's — the chip editor is
  // third-party code served VERBATIM (github.com/aljaz-h/chip) and its own
  // features (Publish to Gist → api.github.com, pack import/borrow →
  // raw.githubusercontent.com + arbitrary pack URLs) demand a connect-src
  // the dashboard's allowlist must never grow to fit. Same-origin child of
  // the COEP-credentialless dashboard → it MUST carry the COOP/COEP/CORP
  // trio itself or the iframe embed dies (the measured Task 285/451 embed
  // law — /status carries the same policy for exactly this reason).
  const isChipHtmlSurface = p === '/chip' || p === '/chip/'
    || (p.startsWith('/chip/') && p.endsWith('.html'));
  if (isChipHtmlSurface) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', [
      "frame-ancestors 'self'",
      // chip/index.html's one inline banner script, pinned boot-derived
      // (CHIP_CSP_SCRIPT_SRC) — everything else chip loads is same-origin
      // ('self'), so no 'unsafe-inline' in script-src here either.
      CHIP_CSP_SCRIPT_SRC,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      // text badges (palette/fill) + image badges (same-origin artwork),
      // custom-design data: URIs and borrowed-pack https: images
      "img-src 'self' data: https:",
      // Publish to Gist (api.github.com), import-by-URL / borrow
      // (raw.githubusercontent.com, gist.githubusercontent.com, arbitrary
      // pack hosts) — the feature set chip ships, unchanged.
      "connect-src 'self' https:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '));
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // Task 520 (owner: switching badge↔regex "is too slow"): the tool switch is a real
    // same-document-family navigation (the chip's own Badges/Regex switcher). A
    // Speculation-Rules HEADER (never an inline script — the chip CSP stays hash-pinned)
    // lets Chromium PRERENDER the sibling tool page during idle, so the switch activates
    // an already-booted document instead of a cold load+boot. Browsers without support
    // ignore the header and keep the current behaviour byte-for-byte.
    const sibling = p.startsWith('/chip/regex') ? '/chip/' : '/chip/regex.html';
    res.setHeader('Speculation-Rules', JSON.stringify({
      prerender: [{ source: 'list', urls: [sibling] }],
      prefetch: [{ source: 'list', urls: [sibling] }],
    }));
    return next();
  }
  // run-8 security-audit fix (confirmed medium frame-allowlist-segment-configure-static-html):
  // the exact-match allowlist missed four dashboard-serving surfaces — the
  // per-install segment form (ANY /<seg>/configure, served by segmentConfigMiddleware),
  // the static /public/*.html copies, and the trailing-slash spellings
  // (/configure/ + /upload/ match the routes under Express 4 non-strict
  // routing while missing an exact match). All spellings of the same HTML
  // surfaces now carry the same protection.
  const isHtmlSurface = p === '/'
    || p === '/configure' || p.startsWith('/configure/')
    || p === '/upload' || p.startsWith('/upload/')
    || p.startsWith('/stremio/')
    || /\/configure\/?$/.test(p)
    || (p.startsWith('/public/') && p.endsWith('.html'));
  if (isHtmlSurface) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', [
      "frame-ancestors 'self'",
      // React ships from /public/vendor (same-origin). Task 451: inline
      // scripts + handlers are pinned by the boot-derived sha256 hashes in
      // CSP_SCRIPT_SRC (no 'unsafe-inline' anywhere in script-src); fonts
      // ride Google's CDN (style/font only — no script origin outside 'self').
      CSP_SCRIPT_SRC,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "connect-src 'self' https://fonts.googleapis.com",
      "img-src 'self' data: https:",
      // r22 security-audit run-1 (informational: configure-csp-unsafe-inline):
      // backstops the policy — plugins + base-URI injection have no legit use
      // on any HTML surface (status.html already shipped both).
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '));
    // Task 451 (web-check scan): cross-origin isolation, stamped on the HTML
    // documents (/ /configure /upload /public/*.html /stremio/* including the
    // per-install configure page). Task 541 note — the matcher's
    // p.startsWith('/stremio/') ALSO stamps the /stremio/<uuid> JSON resources
    // (manifest/stream/subtitles), which the original "JSON header-untouched"
    // wording contradicted; the ROOT /manifest.json and the non-/stremio
    // resources stay unstamped. The /stremio JSON stamping has shipped since
    // Task 451 with zero client breakage (native clients ignore the headers;
    // CORS-mode fetches are exempt from CORP), so the header behavior is kept
    // EXACTLY as deployed and this comment is the fix — narrowing the matcher
    // would change client-facing headers for no measured need.
    // COOP same-origin-allow-popups isolates
    // the browsing context group while preserving any popup opener; COEP
    // credentialless strips credentials from cross-origin no-cors
    // subresources instead of blocking them (Google Fonts + the https: image
    // allowlist keep loading — require-corp would hard-block both), and
    // /status carries the same policy so the dashboard's same-origin
    // Status-tab iframe stays embeddable (COEP parents require the
    // same-origin child to carry a policy — the Task 285 embed class); CORP
    // same-origin on documents (never fetched as a cross-origin subresource
    // by anyone — object-src is already 'none').
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  }
  next();
});
// Task 198: the saved config now carries the LIBRARY fields (formatter
// templates + up to 20 full config-version snapshots), which pushes real
// payloads past express.json()'s 100kb default — saves would 413 and the
// UI would show "Save failed (413)". 4mb (Task 383: unlimited-templates law
// — dense emoji-heavy name/description templates ride the saved config; the
// real size boundary is the COMPRESSED durable gate below, not the body
// parser). 4mb leaves ~80x headroom over the old 2mb.
// Task 384 (user: "Fix the sync properly like before"): 4mb proved to be the
// REAL sync breaker — Task 383 moved the honest boundary to the COMPRESSED
// durable row (512KB gzip-9) but left the parser's RAW cap in front of it, so
// a legal 4.9MB dense-template config (21KB compressed!) died HERE with an
// opaque 413 (or mid-upload on a phone) BEFORE the durable gate could run,
// and the client's pending-save stash then replayed the doomed payload on
// every login. The cap rises to 32mb INFLATED bytes (body-parser counts
// decompressed bytes, so gzip bombs stay bounded — measured: 6.2KB wire /
// 6.29MB inflated → 413 at the old cap), while the client now gzips bodies
// over 1MB, so the wire carries a few hundred KB for any legal config. The
// durable 512KB-compressed gate below remains the final honest boundary.
app.use(express.json({ limit: "32mb" }));

// ──────────── Task 239: API hardening (CSRF + content-type) ────────────
// Checklist items: "block cross-site scripting, add csrf protection",
// "tighten cors settings", "enforce permission server side".
//
//   1. CORS is TIGHTENED to read-only methods (GET/HEAD/OPTIONS): the addon
//      protocol (manifest / stream / subtitles) is GET-only and Stremio Web
//      needs cross-origin READS, but nothing legit may WRITE from another
//      origin — browsers now cannot even complete a cross-origin POST/PUT/
//      DELETE (no CORS approval), which kills the classic CSRF class.
//   2. State-changing /api/* calls get a SAME-ORIGIN check: browsers attach
//      an Origin header to every non-GET fetch, and a cross-site attacker's
//      origin can never equal this deployment's host (host header or the
//      x-forwarded-host behind Render's proxy). Requests without an Origin
//      (curl, server-to-server, the Stremio apps' GETs) are unaffected —
//      and GETs are never blocked.
//   3. /api/* mutations must send JSON (or the raw-octet-stream the upload
//      lane uses): HTML forms cannot send those content types, so a forged
//      form POST cannot reach any state-changing route even in theory.
//      The dashboard's own fetches all send exactly these.
const API_MUTABLE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const API_MUTABLE_CT = /^application\/(?:json|octet-stream)\s*(?:;.*)?$/i;
function sameOriginApiGuard(req, res, next) {
  if (!API_MUTABLE_METHODS.has(req.method) || !req.path.startsWith('/api/')) return next();
  const origin = String(req.headers.origin || '');
  if (origin) {
    const hostHeader = String(req.headers.host || '').trim();
    // Task 321 (security audit run-1 hardening): the LEFTMOST X-Forwarded-Host
    // entry is client-supplied on chained proxies — the repo's own Task-254
    // doctrine (xffClientKey walks right-to-left) applies here too. Compare
    // against the LAST entry, which the trusted edge appends.
    const xfParts = String(req.headers['x-forwarded-host'] || '').split(',').map(s => s.trim()).filter(Boolean);
    const xfHost = xfParts.length ? xfParts[xfParts.length - 1] : '';
    try {
      const o = new URL(origin);
      if (o.host !== hostHeader && (!xfHost || o.host !== xfHost)) {
        return res.status(403).json({ error: 'Cross-site request blocked.' });
      }
    } catch {
      return res.status(403).json({ error: 'Malformed Origin header.' });
    }
  }
  const ct = String(req.headers['content-type'] || '');
  if (!API_MUTABLE_CT.test(ct)) {
    return res.status(415).json({ error: 'Unsupported Media Type — application/json required.' });
  }
  next();
}
app.use(sameOriginApiGuard);
// ──────────── Task 195: DURABLE UPLOADS + double-slash healing ────────────
// Three layers:
//   1. WRITE-THROUGH-ON-READ seeder (BEFORE static so it sees disk hits) —
//      first request for an upload seeds it into the DB (uploads table) once
//      per process; after that the DB is the durable layer and the disk file
//      is just an L1 cache.
//   2. STATIC — disk hits answer as before (fast path).
//   3. DB FALLBACK — when the disk file is gone (Render wipes public/uploads
//      on every deploy), the bytes are served from the DB so upload URLs
//      survive redeploys.
// Plus LEADING-SLASH NORMALIZATION for everything: every pre-195 manifest
// carried logo/configURL built from hostUrlFromReq(req).href, whose trailing
// slash produced DOUBLE-slash paths (https://host//public/logo.png). Browsers
// normalize // so the web UI never showed the defect, but Stremio's HTTP
// client fetches URLs verbatim → Express 404 → the empty addon logo the user
// reported. Normalizing silently heals ALREADY-INSTALLED addons without
// waiting for a manifest update.
const UPLOADS_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,140}\.(png|jpg|jpeg|gif|webp)$/i;
// r22 security-audit run-1 (confirmed low: uploads-name-regex-underscores):
// the class now includes "_" — the /api/upload name builder preserves
// underscores, so underscore names used to 404 at the DB fallback after the
// disk wipe the Task-195 durability layer exists for.
const uploadSeedMemo = new Set();
// r22 security-audit run-1 (confirmed medium: public-uploads-negcache-turso-flood):
// every DB-fallback MISS paid one Turso round trip on the SHARED account
// store, unthrottled. 60s negative memo + a small per-client serve limiter
// (self-contained: the shared mkTier/xffClientKey helpers are defined later
// in the module than this route — request-time references are safe).
const uploadsServeMissMemo = new Map();
// Task 288 security-audit run-4 (needs_validation → fix, owner option 2): the
// ares re-resolve branch runs a full upstream-heavy Atlantic resolve (12s
// race) per caller-supplied ares=1 — an amplification vector on the
// rate-limit-free /proxy surface. Scoped env-tunable tier (0 disables):
// legit decay self-heals fire 1-2× per playback; scripted abuse caps out.
// Same in-handler shape as uploadsServeLimiter (xffClientKey, 60s window).
const ARES_RATE_LIMIT_PER_CLIENT = Math.max(0, parseInt(process.env.ARES_RATE_LIMIT_PER_CLIENT || '30', 10) || 30);
const aresHits = new Map();
const aresLimiter = (req) => {
  if (!ARES_RATE_LIMIT_PER_CLIENT) return true;
  const ip = typeof xffClientKey === 'function' ? xffClientKey(req) : (req.ip || 'unknown');
  const now = Date.now();
  const hits = (aresHits.get(ip) || []).filter((t) => now - t < 60_000);
  if (hits.length >= ARES_RATE_LIMIT_PER_CLIENT) return false;
  hits.push(now);
  aresHits.set(ip, hits);
  evictOldestKeys(aresHits, 4000);
  return true;
};
// run-5 security-audit fix (confirmed medium buffered-relay-html-content-type-unneutralized):
// the r22 html→octet-stream+attachment neutralizer covered only the /proxy streaming
// fall-through (2589-2593) and three /range-proxy exits — three early-return relay
// branches escaped it and served upstream text/html with its own CT from this origin
// (no CSP on the relay routes; nosniff is inert vs explicit text/html). One shared
// check, applied at every buffered relay exit below.
const RELAY_HTML_CT_RE = /text\/html|application\/xhtml/i;
function neutralizeHtmlRelay(contentType) {
  const ct = String(contentType || '');
  if (!RELAY_HTML_CT_RE.test(ct)) return null;
  return { contentType: 'application/octet-stream', disposition: 'attachment; filename="download.bin"' };
}
const uploadsServeHits = new Map();
const UPLOADS_SERVE_LIMIT = Math.max(0, parseInt(process.env.UPLOADS_SERVE_RATE_LIMIT_PER_CLIENT || '120', 10) || 120);
const uploadsServeLimiter = (req, res, next) => {
  if (!UPLOADS_SERVE_LIMIT) return next();
  const ip = typeof xffClientKey === 'function' ? xffClientKey(req) : (req.ip || 'unknown');
  const now = Date.now();
  const hits = (uploadsServeHits.get(ip) || []).filter((t) => now - t < 60_000);
  if (hits.length >= UPLOADS_SERVE_LIMIT) return res.status(429).json({ ok: false, error: 'too many requests — slow down' });
  hits.push(now);
  uploadsServeHits.set(ip, hits);
  evictOldestKeys(uploadsServeHits, 4000);
  next();
};
app.get('/public/uploads/:name', (req, res, next) => {
  const name = String(req.params.name || '');
  if (!UPLOADS_NAME_RE.test(name) || !userStore.enabled() || uploadSeedMemo.has(name)) return next();
  uploadSeedMemo.add(name);
  evictOldestKeys(uploadSeedMemo, 1000); // bounded (Task 591: evict oldest, never wipe)
  try {
    const p = join(UPLOAD_DIR, name);
    if (existsSync(p)) {
      const buf = readFileSync(p);
      // run-8 security-audit fix (confirmed medium uploads-seeder-durable-budget-bypass):
      // the write-through-on-read seeder persisted budget-refused disk-only
      // uploads into Turso with zero accounting, silently contradicting the
      // durable:false contract the POST path promised. The GET cannot be
      // attributed to the uploader's client key (bug-report viewers trigger
      // it), so the seeder enforces the GLOBAL daily budget — per-client was
      // already charged at POST time. Over-budget files keep serving from
      // disk exactly as durable:false + durableNote promised; legit
      // durable:true rows re-seed as a no-op (ON CONFLICT DO NOTHING), so
      // the restart path is unchanged. Budget-read failure fails open to the
      // legacy behavior — the 30-min sweep's 6MB total cap still bounds.
      const seedDay = new Date().toISOString().slice(0, 10);
      // Task 435 (audit-cf-run2 bug hunt — measured): this line referenced
      // `intEnv`, which is a handler-scoped const inside POST /api/upload
      // (~:7263) — a ReferenceError at first seeded GET, swallowed by the
      // best-effort catch, so the run-8 budget-checked durable re-seed path
      // NEVER ran (uploadSeedMemo had already marked the name done). Use the
      // module-scope envNum (same semantics: parseInt, >=0, else default).
      // Fail direction unchanged: budget-read failure still fails open to the
      // sweep backstop; the fix restores the intended budget-gated seeding.
      const seedCap = envNum(process.env.UPLOAD_DURABLE_GLOBAL_DAY_BYTES, 3 * 1024 * 1024);
      const maybeSeed = seedCap > 0
        ? (async () => {
            let used = null;
            try { used = await userStore.uploadsDayBytes(`${seedDay} 00:00:00`); } catch { used = null; }
            if (used == null) return true; // reconciliation unavailable — sweep remains the backstop
            const reservedNow = (globalDayReservation.day === seedDay ? globalDayReservation.bytes : 0);
            return used + reservedNow + buf.length <= seedCap;
          })()
        : Promise.resolve(true);
      maybeSeed.then((ok) => {
        if (ok) return userStore.saveUpload(name, uploadSniff(buf) || 'application/octet-stream', buf);
      }).catch(() => {});
    }
  } catch { /* seeding is best-effort — static/DB layers still answer */ }
  return next();
});

// Serve static files (logo) + the configure UI assets (css/js).
// Task 150 perf: assets referenced WITH a ?v=<version> query (configure.js?v=,
// configure.css?v=; logo.png?v=LOGO_CACHE_V since Task 476 — stable across
// deploys so phones keep the cached logo) are bust-on-change by construction —
// they are safe to cache long. Unversioned files keep the default max-age=0
// revalidation so nothing can ever be pinned stale. Saves the per-load ETag
// round-trips for the ~140KB editor bundle on repeat configure-page visits.
// Task 358 / run-14 wave 5 (R14-25): the four vendored React builds carry
// dashboard-origin script authority — each is sha384-pinned
// (src/vendor/react-dashboard/react.sha384s) and the gate below refuses
// (500) any file whose bytes mismatch its pin, BEFORE express.static can
// serve it. Missing pin file degrades warn-once + serve (vidsrcWasm parity).
const { checkVendorPin, vendorPinBootSummary } = createRequire(import.meta.url)('./utils/vendorPins.cjs');
const VENDOR_PINNED = new Set(['react.mjs', 'react-dom.mjs', 'react-dom-client.mjs', 'scheduler.mjs']);
app.use('/public/vendor', (req, res, next) => {
  const name = String(req.path || '').replace(/^\//, '').split('?')[0];
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!VENDOR_PINNED.has(name)) return next();
  let bytes;
  try { bytes = readFileSync(join(__dirname, '..', 'public', 'vendor', name)); } catch { return next(); }
  if (!checkVendorPin(name, bytes)) {
    return res.status(500).type('text/plain').send('vendored asset failed its integrity pin — refusing to serve (see server log)');
  }
  return next();
});
vendorPinBootSummary();
/* Task 541 bug hunt: the /public/configure.html spelling bypassed the Task-354 content-sha
   rewriter (which runs only on /, /configure and the segment forms) and served the RAW
   placeholder HTML — whose configure.js?v=291 tag NEVER changes while the bytes change on
   every deploy, on a mount that stamps any ?v= request 'immutable, 7 days'. A visitor of
   this spelling could execute a week-old pinned build. The canonical rewriter serves it
   now (same content-sha tags + modulepreloads + no-store as /configure). */
app.get('/public/configure.html', (req, res) => sendConfigureHtml(res));
app.use('/public', express.static(join(__dirname, '..', 'public'), {
  setHeaders(res) {
    if (res.req?.query?.v) res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    // Task 551 (audit-cf-run15 F3): same-origin SVG documents get a deny-all CSP — no svg ships under /public today (parity with the /chip law, so a future file can never silently skip it).
    if (/\.svg$/i.test(res.req?.path || '')) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  },
}));

// Task 510 — Chip (github.com/aljaz-h/chip), the Stream Badges tab's editor,
// served VERBATIM from <repo>/chip/ (the upstream repo exported through
// git-archive, byte-identical except the owner-ordered credit-section hide:
// footer [hidden] + the sub-nav Credits link removed — the credit-list /
// borrow-credit elements STAY in the DOM because app.js renderCredits() /
// renderBorrow() write into them unconditionally). Files live OUTSIDE
// public/ on purpose: the /public/*.html CSP matcher must never govern the
// chip documents (they carry their own Task-510 policy above). Relative
// artwork paths (badges/<design>/<id>.png resolved against location.href)
// make any mount point work; the "Hosted at" auto value becomes this
// deployment's /chip/badges/. Task 512 caching: artwork PNGs + versioned
// assets cache immutable (see the setHeaders law below); HTML documents stay
// on express.static's default ETag revalidation so the entry page is never
// stale — chip's own ?v= tags bust its css/js.
//
// Task 601 (owner 2026-11-20, root-caused before a line moved): the Stream
// Badge tab showed the red "This page loaded mismatched files from an update —
// hard-refresh" banner. The chip entry documents reference their assets with
// HAND-EDITED ?v= literals, and they DRIFTED: chip/index.html shipped
// catalog.js?v=55 + embed-bridge.js?v=55 while the catalog.js CONTENT moved on
// (it carries window.CHIP_V="57"). Under the Task-512 law a ?v= asset is
// 'immutable, 7 days' — every device that had fetched catalog.js?v=55 pinned
// the OLD bytes (old CHIP_V) while the HTML (max-age=0) revalidated to
// data-v="57" → app.js's dataset.v !== window.CHIP_V guard fired the banner on
// every such device, every load, with nothing actually mismatched on the
// server. THE FIX is the same-to-same law configure.html has ridden since
// Task 354: the buster is derived from the ASSET BYTES (sha1, 12 hex) at SERVE
// time — content changes → URL changes → every client refetches on the next
// page load; unchanged content keeps the same URL and the 7-day cache holds.
// The two entry documents (index.html, regex.html) now serve through
// sendChipHtml, which rewrites ONLY the ?v= attribute values (the inline
// blocks are byte-untouched, so the boot-derived Task-510 CSP hashes stay
// valid); the static mount below keeps serving every other chip file
// (artwork, css, js) byte-identically under the Task-512 law. The stale
// hand-edited literals can never pin stale bytes again.
const CHIP_DIR = join(__dirname, '..', 'chip');
const CHIP_INDEX_ASSETS = ['embed-bridge.js', 'style.css', 'catalog.js', 'app.js'];
const CHIP_REGEX_ASSETS = ['embed-bridge.js', 'style.css', 'formatter.css', 'regex.css', 'regex.js'];
function chipAssetBuster(name) {
  // sha1 (12 hex) of the asset bytes — the configureAssetBuster law verbatim.
  try {
    return createHash('sha1').update(readFileSync(join(CHIP_DIR, name))).digest('hex').slice(0, 12);
  } catch { return null; }
}
function sendChipHtml(res, docName) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // The Task-531 document law: HTML documents (ANY query) always revalidate.
  res.setHeader('Cache-Control', 'public, max-age=0');
  try {
    let html = readFileSync(join(CHIP_DIR, docName), 'utf8');
    for (const asset of (docName === 'regex.html' ? CHIP_REGEX_ASSETS : CHIP_INDEX_ASSETS)) {
      const v = chipAssetBuster(asset) || Date.now().toString(16);
      // rewrite ONLY this asset's own ?v= occurrences (exact-name match,
      // dot-escaped) — artwork and unrelated refs stay byte-identical.
      html = html.replace(new RegExp(`${asset.replace(/\./g, '\\.')}\\?v=[0-9a-f]*`, 'g'), `${asset}?v=${v}`);
    }
    return res.send(html);
  } catch {
    // Unreadable html/assets — legacy sendFile path (document no-revalidate already set).
    return res.sendFile(join(CHIP_DIR, docName));
  }
}
/* Task 602 (measured live, not guessed): a bare /chip visit (NO trailing slash) served
   the SAME entry HTML — but its RELATIVE asset tags (catalog.js?v=…, app.js?v=…,
   embed-bridge.js?v=…) then resolve against the SITE ROOT instead of /chip/: every
   script 404s (measured: GET /catalog.js 404), window.CATALOG stays undefined, and the
   Stream Badge tool boots as a dead static shell — tabs that do nothing, zero starter
   cards. The config-UI embed always rides /chip/?v=… (trailing slash), so only direct
   no-slash visits hit this. The bare spelling now 301-redirects to /chip/ (query
   preserved), exactly the directory-redirect law express.static itself applies. NOTE:
   express matches '/chip' and '/chip/' to the SAME route with strict routing off
   (measured: the standalone redirect route 301-looped /chip/ onto itself), so ONE
   route branches on the exact path instead. */
app.get(['/chip', '/chip/', '/chip/index.html'], (req, res) => {
  if (req.path === '/chip') {
    const q = req.url.indexOf('?');
    return res.redirect(301, '/chip/' + (q >= 0 ? req.url.slice(q) : ''));
  }
  sendChipHtml(res, 'index.html');
});
app.get('/chip/regex.html', (req, res) => sendChipHtml(res, 'regex.html'));
app.use('/chip', express.static(join(__dirname, '..', 'chip'), {
  setHeaders(res) {
    // Task 512 (owner: Stream Badge must load faster — no slow, no latency):
    // the 6496-file artwork tree is immutable (the artV buster inside
    // catalog.js changes whenever the artwork changes, and catalog.js itself
    // rides its own ?v= tag) → PNGs cache hard so a repeat boot of the
    // editor paints instantly with ZERO revalidation round-trips. Versioned
    // assets (?v=…) get the same immutable law the /public mounts use;
    // HTML documents stay revalidation-only so the entry page is never stale.
    const p = res.req?.path || '';
    // Task 531 (owner video 2026-11-11: "ours shows down … xperience opens like
    // that — make it same to same"): the DOCUMENT law. The configure embed loads
    // the chip entry documents themselves as /chip/?v=521 and /chip/regex.html?v=521
    // (a page-level buster that never changes), so the v= law below stamped the
    // HTML DOCUMENTS 'public, max-age=604800, immutable' — every device that had
    // opened the Stream Badge tab kept the pre-Task-529 build pinned for 7 days
    // across ALL deploys (measured live on production: /chip/?v=521 immutable).
    // HTML documents (directory-root or *.html, ANY query) must always revalidate;
    // only real files ride the immutable stamp. configure.js bumps its iframe
    // busters (?v=529) in the same commit so the already-poisoned devices purge
    // on their next /configure load (/configure is no-store and configure.js is
    // content-busted, so the new URLs reach every client in one page load).
    if (p.startsWith('/badges/')) res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    else if (p === '/' || p === '' || /\.html?$/i.test(p)) res.setHeader('Cache-Control', 'public, max-age=0');
    else if (res.req?.query?.v) res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    /* Task 541 bug hunt: a bare non-HTML chip asset (/chip/app.js with NO ?v= — nothing
       links it today, but a future tag that drops the buster would have inherited browser
       HEURISTIC caching and pinned stale JS) now revalidates like the HTML documents. */
    else res.setHeader('Cache-Control', 'public, max-age=0');
    // Task 551 (audit-cf-run15 F3, hardening): an SVG response is a NAVIGABLE
    // same-origin document — any <script> a future upstream-synced artwork file
    // carried would execute in-origin on direct navigation. The shipped
    // favicon is pure geometry (inventoried: exactly one SVG in the tree), so
    // this stamps a deny-all DOCUMENT CSP on image/svg+xml responses; <link
    // rel=icon> image loads are governed by the embedding documents' CSP and
    // are unaffected.
    if (/\.svg$/i.test(p)) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  },
}));

// ──────────── Task 354: content-derived asset busters for the configure UI ────────────
// The Task-150 policy above caches /public/* WITH a ?v= query as immutable
// for 7 days — correct ONLY if v= changes whenever the asset changes. The
// v= literals in configure.html were hand-edited, and configure.js?v=252
// never moved since Task 321 — so every later deploy (Task 346 one-shot
// import, Task 351 server-storage card removal, waves of UI fixes since)
// reached only fresh browsers. Returning visitors — iOS Safari in the
// measured case (img 5262, 2026-10-25) — kept EXECUTING the week-old pinned
// build: the removed Server-storage card and the pre-346 two-step import
// both "still present" while the served bytes were already clean.
// The buster is now derived from the ASSET BYTES (sha1, 12 hex) at serve
// time: content changes → URL changes → every client refetches on the next
// page load; unchanged content keeps the same URL and the long cache holds.
// Computed per request (no memo — a memo keyed on anything less than the
// bytes themselves would re-open the staleness class this closes): ~0.7ms
// sha1 over the 580KB bundle, on a route that already does disk I/O.
const CONFIGURE_PUBLIC_DIR = join(__dirname, '..', 'public');
const CONFIGURE_HTML_PATH = join(CONFIGURE_PUBLIC_DIR, 'configure.html');

function configureAssetBuster(name) {
  // sha1 (12 hex) of the asset bytes. null = unreadable → the caller busts
  // with a timestamp instead of pinning whatever the HTML shipped with.
  try {
    return createHash('sha1').update(readFileSync(join(CONFIGURE_PUBLIC_DIR, name))).digest('hex').slice(0, 12);
  } catch { return null; }
}

function sendConfigureHtml(res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const jsV = configureAssetBuster('configure.js');
    const cssV = configureAssetBuster('configure.css');
    // Task 587: boot-eyes.js (the Task-587 loading experience) rides the same
    // byte-hash buster law as the other two assets — the HTML's ?v= literal is
    // rewritten at serve time so a deploy can never serve a stale loader.
    const eyesV = configureAssetBuster('boot-eyes.js');
    // Task 439 (user: "configuration ui keeps loading and takes ages to open
    // … remove the loading"): the module graph was discovered SEQUENTIALLY —
    // the browser fetched configure.js (730KB) first and only THEN learned
    // about react.mjs → react-dom-client.mjs → react-dom.mjs (132KB) +
    // scheduler.mjs + subWipeGuard.js, adding 3-4 serial round trips AFTER
    // the bundle before React could mount. modulepreload hints start EVERY
    // graph fetch in parallel with the HTML parse. The configure.js hint
    // reuses the SAME jsV buster as the script rewrite below (byte-identical
    // URL → the browser dedupes, never double-downloads); the vendor imports
    // are query-less by the R14-23 policy so their hrefs are static.
    const jsUrl = `/public/configure.js?v=${jsV || Date.now().toString(16)}`;
    const eyesUrl = `/public/boot-eyes.js?v=${eyesV || Date.now().toString(16)}`;
    const preloads = [
      jsUrl,
      eyesUrl,
      '/public/vendor/react.mjs',
      '/public/vendor/react-dom-client.mjs',
      '/public/vendor/react-dom.mjs',
      '/public/vendor/scheduler.mjs',
      '/public/subWipeGuard.js',
    ].map((h, i) => `<link rel="${i === 1 ? 'preload" as="script' : 'modulepreload'}" href="${h}">`).join('');
    const html = readFileSync(CONFIGURE_HTML_PATH, 'utf8')
      // Task 633: the stylesheet link is now the async swap pair (media="print"
      // main + <noscript> fallback) — BOTH occurrences must carry the fresh
      // buster so the two links stay byte-identical URLs (the noscript link is
      // inert with JS on; without the /g the fallback would pin a stale buster).
      .replace(/configure\.css\?v=[0-9a-f]*/gi, `configure.css?v=${cssV || Date.now().toString(16)}`)
      .replace(/configure\.js\?v=[0-9a-f]*/i, `configure.js?v=${jsV || Date.now().toString(16)}`)
      .replace(/boot-eyes\.js\?v=[0-9a-f]*/i, `boot-eyes.js?v=${eyesV || Date.now().toString(16)}`)
      .replace('</head>', `${preloads}</head>`);
    return res.send(html);
  } catch {
    // Unreadable html/assets — legacy sendFile path (no-store already set).
    return res.sendFile(CONFIGURE_HTML_PATH);
  }
}

// Task 195: DB fallback for uploads whose disk copy no longer exists.
app.get('/public/uploads/:name', uploadsServeLimiter, async (req, res) => {
  const name = String(req.params.name || '');
  if (!UPLOADS_NAME_RE.test(name)) {
    return res.status(404).json({ ok: false, error: 'not found' });
  }
  // r22: negative memo — a missing name is answered from memory for 60s.
  const negUntil = uploadsServeMissMemo.get(name) || 0;
  if (Date.now() < negUntil) return res.status(404).json({ ok: false, error: 'not found' });
  try {
    const up = await userStore.getUpload(name);
    if (!up || !Buffer.isBuffer(up.data)) {
      evictOldestKeys(uploadsServeMissMemo, 2000);
      uploadsServeMissMemo.set(name, Date.now() + 60_000);
      return res.status(404).json({ ok: false, error: 'not found' });
    }
    res.setHeader('Content-Type', up.mime || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.setHeader('Content-Length', String(up.data.length));
    // best-effort disk re-cache (fast path for the next visitors; DB stays authoritative)
    try { mkdirSync(UPLOAD_DIR, { recursive: true }); writeFileSync(join(UPLOAD_DIR, name), up.data); } catch { /* read-only disk is fine */ }
    return res.send(up.data);
  } catch {
    return res.status(404).json({ ok: false, error: 'not found' });
  }
});

// ──────────── Task 98: shared manifest/config helpers ────────────
// The addon config keys advertised in the manifest (Stremio's native
// configure screen) — mirror of what the custom /configure UI builds.
function manifestConfigArray() {
  const cfg = [];
  for (const s of sources) {
    cfg.push({ key: `source_${s.id}`, type: 'checkbox', title: s.label || s.id, default: 'checked' });
  }
  // Task 521: the manifest ladder mirrors the custom /configure UI's qualities array —
  // 576p sits between 720p/480p (PAL SD); 240p/144p extend the low end; res_unknown is the
  // explicit Unknown tier (streams with NO resolution tag anywhere — resolver isUnknownTier).
  // Native-config installs that never touch a new key keep the server's own inheritance laws
  // (addonConfig.cjs: res_576 absent inherits res_480, res_240/144 absent = off, res_unknown
  // absent = the legacy fail-open keep), so existing users' behavior is byte-identical until
  // they explicitly change a tier.
  for (const [rank, label] of [[2160, '4K'], [1440, '1440p'], [1080, '1080p'], [720, '720p'], [576, '576p'], [480, '480p'], [360, '360p'], [240, '240p'], [144, '144p']]) {
    cfg.push({ key: `res_${rank}`, type: 'checkbox', title: label, default: 'checked' });
  }
  cfg.push({ key: 'res_unknown', type: 'checkbox', title: 'Unknown (no resolution tag in the source metadata)', default: 'checked' });
  // Task 609: quality-metadata FILTER groups — native-screen parity with the
  // custom UI's Filtering tab (Source types / Codecs / HDR formats, the
  // pengu.uk ladder minus Resolutions). All-default-checked = everything
  // passes; a group only filters when ≥1 of its keys is present (unchecking
  // a native checkbox sends an empty value the config parser drops, so a
  // fully-unchecked native group stays INACTIVE — the custom UI is the
  // precise surface, emitting every key on/off explicitly).
  for (const [key, label] of [
    ['stype_remux', 'Source type: Remux'], ['stype_bluray', 'Source type: BluRay'],
    ['stype_webdl', 'Source type: WEB-DL'], ['stype_webrip', 'Source type: WEBRip'],
    ['stype_hdtv', 'Source type: HDTV'], ['stype_hdrip', 'Source type: HDRip'],
    ['stype_dvdrip', 'Source type: DVDRip'], ['stype_cam', 'Source type: CAM'],
    ['stype_ts', 'Source type: TS'], ['stype_tc', 'Source type: TC'],
    ['stype_scr', 'Source type: SCR'],
    ['stype_unknown', 'Source type: Unknown (no tag in the metadata)'],
    ['vcodec_av1', 'Codec: AV1'], ['vcodec_hevc', 'Codec: HEVC'], ['vcodec_avc', 'Codec: AVC'],
    ['vcodec_vc1', 'Codec: VC-1'], ['vcodec_xvid', 'Codec: XviD'], ['vcodec_divx', 'Codec: DivX'],
    ['vcodec_mpeg4', 'Codec: MPEG-4'], ['vcodec_unknown', 'Codec: Unknown (no tag in the metadata)'],
    ['hdr_dv', 'HDR: Dolby Vision'], ['hdr_hdr10p', 'HDR: HDR10+'], ['hdr_hdr10', 'HDR: HDR10'],
    ['hdr_hdr', 'HDR: HDR'], ['hdr_sdr', 'HDR: SDR'], ['hdr_unknown', 'HDR: Unknown (no tag in the metadata)'],
  ]) cfg.push({ key, type: 'checkbox', title: label, default: 'checked' });
  cfg.push({ key: 'subtitles_disabled', type: 'checkbox', title: 'Disable subtitles', default: 'unchecked' });
  cfg.push({ key: 'disable_direct', type: 'checkbox', title: 'Hide non-seekable streams', default: 'unchecked' });
  // Task 266: official subtitle providers — native-screen parity with the
  // custom configure UI (keys + language lists + dual toggle). Task 270:
  // four providers (OpenSubtitles removed completely); Get key URLs updated.
  // Task 426: the fifth keyed provider (Subs.ro) + the AI translation block
  // (StremioSubMaker port) + the dual EXPERIMENTAL mark (owner order).
  cfg.push({ key: 'subsource_api_key', type: 'text', title: 'SubSource API key' });
  cfg.push({ key: 'subdl_api_key', type: 'text', title: 'SubDL API key' });
  cfg.push({ key: 'wyzie_api_key', type: 'text', title: 'Wyzie API key (free — claim at store.wyzie.io/redeem)' });
  cfg.push({ key: 'jimaku_api_key', type: 'text', title: 'Jimaku API key' });
  cfg.push({ key: 'subsro_api_key', type: 'text', title: 'Subs.ro API key' });
  cfg.push({ key: 'sub_langs_primary', type: 'text', title: 'Subtitle languages (comma ISO codes, e.g. en,ja,es)' });
  cfg.push({ key: 'sub_langs_secondary', type: 'text', title: 'Secondary subtitle languages (comma ISO codes)' });
  // Task 462 (owner: "remove the tag experimental from the dual subtitles,
  // now its working, so just remove only the experimental tag, don't break
  // anything"): the mark is GONE from all three surfaces (manifest title,
  // picker labels, dashboard chip) — the dual engine itself is untouched.
  cfg.push({ key: 'sub_dual', type: 'checkbox', title: 'Dual subtitles (merge primary + secondary)', default: 'unchecked' });
  // Task 426: AI translation feature block (Task 427 removed the
  // Experimental tag per owner order — "Remove experimental tag for ai
  // translation"). Provider keys feed the "Make {Language} (AI)" picker
  // entries; googletranslate needs no key; custom needs tr_custom_url +
  // tr_custom_model.
  cfg.push({ key: 'tr_enabled', type: 'checkbox', title: 'AI subtitle translation', default: 'unchecked' });
  cfg.push({ key: 'tr_provider', type: 'text', title: 'AI translation provider (gemini|openai|anthropic|deepl|deepseek|xai|mistral|openrouter|cfworkers|googletranslate|subtitlecat|custom)' });
  // Task 428: the multi-provider tick — when on, tr_providers lists the
  // extra providers (csv) that failed batches fail over to, in order. The
  // translation DIRECTIONS ride the install's own primary/secondary language
  // selections, with an EXPLICIT override: tr_target_langs (Task 432, the
  // Task-427 field back at the owner's order) carries up to 6 explicit
  // target picks that override the derivation when set (cap 6 since
  // Task 433 — "Make target language upto 6 languages").
  cfg.push({ key: 'tr_multi', type: 'checkbox', title: 'AI translation: multiple providers (failed batches fail over to the ticked extras, in order)', default: 'unchecked' });
  cfg.push({ key: 'tr_providers', type: 'text', title: 'AI translation extra providers (comma ids, only with tr_multi)' });
  cfg.push({ key: 'tr_target_langs', type: 'text', title: 'AI translation target languages (comma ISO codes, up to 6, e.g. ko,hi,ja,ar,fr,de — overrides the primary/secondary derivation when set)' });
  cfg.push({ key: 'tr_gemini_api_key', type: 'text', title: 'AI: Google Gemini API key' });
  cfg.push({ key: 'tr_openai_api_key', type: 'text', title: 'AI: OpenAI API key' });
  cfg.push({ key: 'tr_anthropic_api_key', type: 'text', title: 'AI: Anthropic API key' });
  cfg.push({ key: 'tr_deepl_api_key', type: 'text', title: 'AI: DeepL API key' });
  cfg.push({ key: 'tr_deepseek_api_key', type: 'text', title: 'AI: DeepSeek API key' });
  cfg.push({ key: 'tr_xai_api_key', type: 'text', title: 'AI: xAI (Grok) API key' });
  cfg.push({ key: 'tr_mistral_api_key', type: 'text', title: 'AI: Mistral API key' });
  cfg.push({ key: 'tr_openrouter_api_key', type: 'text', title: 'AI: OpenRouter API key' });
  cfg.push({ key: 'tr_cloudflare_api_key', type: 'text', title: 'AI: Cloudflare key (ACCOUNT_ID|API_TOKEN)' });
  cfg.push({ key: 'tr_custom_api_key', type: 'text', title: 'AI: Custom provider API key (optional)' });
  cfg.push({ key: 'tr_custom_url', type: 'text', title: 'AI: Custom provider base URL (https, OpenAI-compatible)' });
  cfg.push({ key: 'tr_custom_model', type: 'text', title: 'AI: Custom provider model name' });
  // Task 466: per-provider AI model picks (owner: "integrate the ai model
  // selections for all the ai providers"). Native-config parity with the
  // dashboard's per-provider model selects — a blank pick rides the registry
  // default; an override must name a model the provider actually serves.
  for (const tid of ['gemini', 'openai', 'anthropic', 'deepseek', 'xai', 'mistral', 'openrouter', 'cfworkers']) {
    cfg.push({ key: `tr_model_${tid}`, type: 'text', title: `AI: ${tid} model override (blank = default)` });
  }
  // Task 429: Learn Mode returns (owner: "Add learn mode below of the
  // secondary language, after they enable ai translation then only show that
  // settings to toggle on for learn mode and show the language choose option.
  // Make sure learn mode works as well.") — learn targets mint
  // "Learn {Language} (AI)" picker entries whose output is dual-language
  // cues (translation bold on top, original beneath).
  cfg.push({ key: 'tr_learn_enabled', type: 'checkbox', title: 'AI Learn Mode (dual-language output: translation + original line)', default: 'unchecked' });
  cfg.push({ key: 'tr_learn_langs', type: 'text', title: 'AI Learn Mode languages (comma ISO codes — combined with targets, max 6)' });
  // Task 318: the febbox ui cookie powers the Aether / 2Peckle / cinecat-FEB
  // source class (the febbox share chain + module API). Deployment-level
  // credential — the dashboard Subtitles-tab/sources credential box and this
  // native-screen key feed the same febbox_ui_token config admission.
  cfg.push({ key: 'febbox_ui_token', type: 'text', title: 'FebBox ui cookie (Aether / 2Peckle / Cinecat FEB)' });
  // Task 267: subsource-reference preference trio — manifest parity with the
  // configure UI (native-config installs can set them too).
  cfg.push({ key: 'sub_types', type: 'text', title: 'Subtitle types (translated,retail,machine,forced)' });
  cfg.push({ key: 'sub_hi', type: 'text', title: 'Hearing impairment (include|exclude|only)' });
  cfg.push({ key: 'sub_platform', type: 'checkbox', title: 'Install links target Stremio Web (webapp)', default: 'unchecked' });
  cfg.push({ key: 'min_size_gb', type: 'number', title: 'Minimum filesize (GB)' });
  cfg.push({ key: 'max_size_gb', type: 'number', title: 'Maximum filesize (GB)' });
  // Task 609: bitrate range — native-screen parity with the custom UI's
  // Filtering tab (Mbps, parsed to bps the same way min/max_size_gb is).
  cfg.push({ key: 'min_bitrate_mbps', type: 'number', title: 'Minimum bitrate (Mbps)' });
  cfg.push({ key: 'max_bitrate_mbps', type: 'number', title: 'Maximum bitrate (Mbps)' });
  // Task 610: the Unknown-bitrate toggle — native-screen parity with the
  // dashboard's Filtering tab (pengu's "Keep streams with unknown bitrate").
  // Native-form unchecked = absent key = keep (the same native-form
  // limitation the res_unknown/*_unknown tiers documented); the dashboard's
  // Save Configuration carries the exact on/off state.
  cfg.push({ key: 'keep_unknown_bitrate', type: 'checkbox', title: 'Keep streams with unknown bitrate', default: 'checked' });
  cfg.push({ key: 'formatter_name', type: 'text', title: 'Formatter: stream name template' });
  cfg.push({ key: 'formatter_description', type: 'text', title: 'Formatter: stream description template' });
  return cfg;
}

// Attach a decoded addon config (from the /<segment>/ path prefix) to req.
// Only strips the prefix when the remainder is a resource path this addon
// serves — everything else falls through untouched (404s stay 404s).
// NOTE: the raw (still percent-encoded) segment is passed to decodeSegment —
// it performs its own single decode. Re-handling via app.handle re-runs the
// middleware chain, but the rewritten req.url no longer matches the regex,
// so the second pass is a plain next().
async function segmentConfigMiddleware(req, res, next) {
  // Task 117: optional trailing slash — clients/apps that append one to the
  // install URL previously 404'd the whole configured route.
  // Task 134: debug/stream is a recognized resource too, so a configured
  // install can call /<segment>/debug/stream and the debug telemetry
  // (clientBudgetMs, per-source timings) reflects the REAL config — the
  // store snapshot on a sync hit, the segment/query otherwise.
  // Task 193: `configure` is a recognized resource too — Stremio's Configure
  // button on an installed addon opens <install-url minus manifest.json>/configure
  // (e.g. /stremio/<uuid>/configure); without this it was an Express 404 dead end.
  const m = /^\/(?:stremio\/)?([^/]+)(\/(?:manifest\.json|stream\/.+|subtitles\/.+|debug\/stream|configure))\/?$/.exec(req.url.split('?')[0]);
  if (!m) return next();
  // Task 266: the addon's OWN /api/* and /public/* routes must never be read
  // as a config segment — the `subtitles\/.+` arm matches /api/subtitles/*
  // too, and the rewrite below mangled the path into a Cannot-POST 404
  // (measured live on /api/subtitles/test-keys). First segments 'api' and
  // 'public' are addon routes, not config segments.
  if (m[1] === 'api' || m[1] === 'public') return next();
  // Task 193: the configure shell is config-agnostic (the page boots from the
  // registry + browser/account state), so serve it immediately for ANY segment
  // form — /<seg>/configure and /stremio/<uuid>/configure alike.
  if (m[2] === '/configure') {
    return sendConfigureHtml(res); // Task 354: content-busted assets
  }
  const raw = decodeSegment(m[1]);
  // Task 192: true when the /stremio/<uuid>/… prefix form was consumed — the
  // bare 's<id>' check must not fire there (a path like /stremio/solo/stream
  // would otherwise mint a bogus 'olo' sync id).
  const underStremio = m[0].startsWith('/stremio/');
  // Task 124: SYNC-ID RESOLUTION. Three segment forms:
  //   • h<hex>/z<b64>/JSON — the classic embedded config. When it carries a
  //     sync_id (stamped by the configure page), the STORE config wins over
  //     the embedded bootstrap: the installed URL never changes but every
  //     re-configuration on the web site applies to it (auto-sync).
  //   • s<id> — pure store-only install (shortest URL); store miss =
  //     unconfigured legacy behaviour.
  // A store miss (fresh boot / multi-instance re-route) falls back to the
  // embedded bootstrap — an install can never break, it only stops syncing
  // until the configure page saves again.
  let syncId = null;
  // Task 192: a crypto-UUID segment identifies a durable ACCOUNT install
  // (/<uuid>/manifest.json or /stremio/<uuid>/manifest.json) — its deterministic
  // sync id is 'u' + uuid-without-dashes, so every device using the account's
  // URL resolves the SAME store entry, rehydrated from the DB on a store miss.
  let uuidSegment = null;
  // run-7 audit fix (confirmed-medium stremio-s-alias-account-sid-debug-gate-bypass):
  // the s-form arm stripped its prefix and trusted the remainder — an attacker
  // could craft /su<32hex>/... which resolves EXACTLY the victim's account sid
  // (sidForUuid shape) and rides this serve path with uuidSegment null. Account
  // sids are only reachable through the uuid install forms (the same doctrine
  // the raw doors, seedFromBootstrap and bridgeVersionsIntoStore enforce).
  let accountAliased = false;
  if (!raw && !underStremio && /^s[a-z0-9_-]{3,47}$/i.test(m[1])) {
    const sFormCand = m[1].slice(1);
    if (isAccountSegmentSid(sFormCand)) accountAliased = true;
    else syncId = sFormCand;
  }
  // Task 244: the BARE version-sid form (/<versionId>/stream/…) — a client
  // that stored the addon endpoint as the bare id path (no /stremio/ prefix,
  // no s prefix) previously resolved syncId = null → rawConfig {} → the
  // all-on no-config default THROUGH a version identity (the last remaining
  // fail-open form). isVersionSid is strict enough (v + base36 epoch + short
  // suffix) that arbitrary user sync ids never match; the Task 243 owner-map
  // gate below then rehydrates the version's real snapshot or serves honest
  // empties — never the main config.
  else if (!raw && !underStremio && isVersionSid(m[1])) syncId = m[1];
  else if (!raw && userStore.isUuid(m[1])) { syncId = userStore.sidForUuid(m[1]); uuidSegment = m[1]; }
  else if (raw) syncId = typeof raw.sync_id === 'string' && raw.sync_id.trim() ? raw.sync_id : (typeof raw.syncId === 'string' && raw.syncId.trim() ? raw.syncId : null);
  // Task 321 (security audit run-1, confirmed-medium stremio-one-segment-
  // account-url-credential-gate-bypass): the credential-free uuid door is the
  // CANONICAL install URL (dashboard accountInstallUrl + configure.js) and
  // must keep serving manifest/stream/subtitles — but it also served the
  // EXPENSIVE /debug/stream full-source sweep under the account's identity
  // (measured 12.5s / 77 sources per hit, consuming egress + the account's
  // provider-key quotas with zero credential). The dashboard's own Diagnose
  // uses the version-alias form /stremio/<uuid>-<versionId>/debug/stream,
  // which versionInstallMiddleware rewrites BEFORE this middleware and whose
  // m[1] is not a bare uuid — so gating bare-uuid debug hits breaks nothing.
  // run-7 audit fix: key the gate on the RESOLVED identity, not on which arm
  // happened to set uuidSegment — an account-shaped sid from ANY arm (uuid
  // install, attacker-aliased s-form, embedded raw sync_id) is account identity.
  // R14-01 (run-14, high): the QUERY arm too — ?sync_id=u<32hex> must not
  // reach the expensive sweep under the account's identity (branch ① refuses
  // the adoption; this gate refuses the sweep itself).
  if (m[2] === '/debug/stream' && (uuidSegment || accountAliased || (syncId && isAccountSegmentSid(syncId)) || (typeof req.query?.sync_id === 'string' && isAccountSegmentSid(req.query.sync_id.trim())))) {
    return res.status(403).json({ error: 'debug/stream is not served through the credential-free account URL — use the dashboard Diagnose' });
  }
  // Task 404: ACCOUNT PROTECTION — a PROTECTED account's credential-free
  // doors refuse. A request reaching THIS middleware with account identity
  // rode a credential-free shape (the Task-211 authenticated form runs
  // BEFORE it in the chain, rewrites onto the bare resource, and never gets
  // here — that form IS the auth). Same resolved-identity vocabulary as the
  // gate above; /configure was already served config-agnostically at the top
  // of this middleware, so the dashboard stays reachable for the unlock.
  // Task 457: the Task 404 addon-protection gate that refused credential-free
  // doors here was RETIRED (owner gate: sync must work for the main addon AND
  // every config version; protected mode dead-ended the version installs by
  // design — measured on the production e2e). Open doors serve again for
  // every account; the Task-211 authenticated form keeps working alongside.
  // Task 232: an account-URL hit on a real resource (manifest / stream /
  // subtitles) is the app actually using the MAIN addon — stamp the durable
  // install hint (memory + throttled DB write, never on the critical path).
  // Configure is the dashboard, not the app — excluded. Version installs never
  // reach this branch under their uuid (already rewritten to the s-form); they
  // are stamped in versionInstallMiddleware instead.
  if (uuidSegment && m[2] !== '/configure') {
    try { userStore.noteInstallHit(uuidSegment, userStore.HINT_MAIN); } catch { /* best-effort */ }
  }
  // Task 195: stamp the account UUID on the request — the manifest handler
  // uses it to advertise a UUID-scoped configURL so Stremio's Configure
  // (gear) button opens the dashboard WITH the install's UUID preloaded.
  // Task 231: preserve a PREVIOUS stamp — versionInstallMiddleware rewrites
  // version installs onto the s-form and welds the gear to the MAIN uuid via
  // this field; overwriting it with the s-form's null would strand the
  // version addon's gear on the generic dashboard.
  req.accountUUID = uuidSegment || req.accountUUID || null;
  syncId = configSync.normaliseSid(syncId);
  const rewrite = () => {
    req.url = m[2] + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
  };
  if (!syncId) {
    rewrite();
    req.rawConfig = raw || {};
    return app.handle(req, res, next);
  }
  let stored = configSync.getConfig(syncId);
  rewrite();
  req.configSyncId = syncId;
  if (!stored && uuidSegment) {
    // Task 192: UUID-account store miss → durable rehydrate from the DB
    // (budget-capped, single-flight, negative-cached inside userStore —
    // a slow or missing database degrades to the plain store-miss path).
    const rehydrated = await userStore.rehydrateIntoSyncStore(uuidSegment).catch(() => null);
    if (rehydrated && rehydrated.config) stored = rehydrated.config;
  }
  // Task 243: s-form store MISS on a VERSION sid — the fail-open class that
  // served the MAIN config through a version addon. The s-form carries no
  // uuid, so after a Render restart (memory + /tmp wiped) a version request
  // resolved to `rawConfig = {}` and the addon's no-config default served
  // ALL 74 sources (probe-proven: /s<unknown-version-sid>/stream answered
  // 59 movie cards for a 7-source anime version). Two-layer cure:
  //   1. the durable version-sid → owner map (version_sids, stamped by every
  //      bridge) names the owner account → rehydrate it from the DB and
  //      re-bridge its versions — the version's REAL saved snapshot comes
  //      back and the stream proceeds normally;
  //   2. no owner (pre-deploy versions, deleted account) → req.versionGhost
  //      → the stream/subtitles routes serve HONEST EMPTIES. A version
  //      identity never again impersonates the main config; the next
  //      version-URL hit or login bridge heals the entry.
  if (!stored && !uuidSegment && isVersionSid(syncId)) {
    const ownerUuid = await userStore.getVersionSidOwner(syncId).catch(() => null);
    if (ownerUuid) {
      // The owner account entry may still be in the store (partial eviction,
      // or the account is simply hotter than this version) — prefer it and
      // skip the DB round trip entirely.
      let accountConfig = configSync.getConfig(userStore.sidForUuid(ownerUuid));
      if (!accountConfig) {
        const rehydrated = await userStore.rehydrateIntoSyncStore(ownerUuid).catch(() => null);
        if (rehydrated && rehydrated.config) accountConfig = rehydrated.config;
      }
      if (accountConfig) {
        bridgeVersionsIntoStore(accountConfig, { accountWrittenAt: Number(accountConfig && accountConfig.configVersion) || 0, ownerUuid });
        stored = configSync.getConfig(syncId);
      }
    }
    if (!stored) req.versionGhost = true;
  }
  if (stored && typeof stored === 'object') {
    // Task 133: the store snapshot IS the whole config — it REPLACES the
    // embedded bootstrap and the query echo, it never merges with them.
    // The page POSTs the complete configuration on every change, and a
    // version switch legitimately DROPS keys (activating a 5-source
    // version must turn the other 64 OFF). The old spread-merge kept every
    // install-time key the snapshot did not redefine — so the segment's
    // source_<every>=on keys survived a version switch and only the
    // formatter (defined by both) appeared to sync. With replace, absent
    // = off for whitelists and = unset for optional keys, which is exactly
    // the saved version's semantics.
    // Task 168: NEW-SOURCE FAIL-OPEN. Replace-semantics has one blind spot:
    // the page emits source_<id>=on ONLY for selected sources, so an id
    // absent from the snapshot means "deliberately off" OR "did not exist
    // at save time". A snapshot last written BEFORE a source shipped cannot
    // have chosen — absence for it means "new since save", and the addon
    // injects source_<id>=on (mirrors the Task 144 UI default-check rule).
    // Without this, every source integrated AFTER the user's last save is
    // silently filtered out of /stream forever ("dexter not showing any
    // streams" — the code was fixed and verified, the snapshot just never
    // contained it). Snapshots written after the source's ADDED_AT keep
    // absent=off semantics: the user saw it and turned it off — final.
    const entry = configSync.getEntry(syncId);
    const freshIds = entry ? newSourcesForSnapshot(stored, entry.updatedAt) : [];
    if (freshIds.length) {
      req.rawConfig = { ...stored };
      for (const id of freshIds) req.rawConfig[`source_${id}`] = 'on';
      logger.log(`[${ADDON_NAME}] sync ${syncId}: new-source fail-open +${freshIds.join(',')} (snapshot predates their addition)`);
    } else {
      req.rawConfig = stored;
    }
    req.configSyncHit = true;
  } else {
    // Task 168: BOOTSTRAP SELF-HEAL — the store lives in memory + /tmp and
    // every Render redeploy wipes it; until the user next opened the
    // configure page, every sync install degraded to its frozen embedded
    // bootstrap (store miss), which silently EXCLUDES every source
    // integrated after the install was created — dexter invisible for every
    // existing install after each deploy, no matter how correct the code
    // was. Seed the store FROM the embedded config instead (new-source
    // fail-open pre-applied; the configure page's explicit off keys are
    // always respected), so the install heals from its own traffic: first
    // request seeds, later requests are store hits, the next page save
    // overwrites with the real live config. seedFromBootstrap never
    // clobbers an existing entry and skips unconfigured (empty) installs.
    const seeded = raw && typeof raw === 'object' ? configSync.seedFromBootstrap(syncId, raw) : null;
    if (seeded) {
      req.rawConfig = seeded.config;
      req.configSyncHit = true;
      logger.log(`[${ADDON_NAME}] sync ${syncId}: store miss → bootstrap seed${seeded.injected.length ? ` +fail-open ${seeded.injected.join(',')}` : ''}`);
    } else {
      req.rawConfig = raw || {};
      req.configSyncMiss = true;
    }
  }
  return app.handle(req, res, next);
}

// ──────────── Task 211: /stremio/:uuid/:encryptedPassword/* auth gate ────────────
// User-ordered compact-account installs. Matches ONLY the two-segment form
// (/stremio/<uuid>/<enc>/<resource>) — the legacy one-segment
// /stremio/<uuid>/… account URLs and every classic config segment fall
// straight through to segmentConfigMiddleware untouched. On a valid
// credential the decrypted config becomes req.userData ({ uuid, config })
// AND req.rawConfig, so the existing manifest/stream/subtitles handlers
// serve the install exactly like any configured one. Credential failure =
// 403 (decrypt fail, unknown uuid, bcrypt mismatch — no enumeration);
// database / SECRET_KEY outages = 503 (infra, debuggable, mirrors the
// account endpoints' accountStoreUnavailable contract).
const STREMIO_USER_RE = /^\/stremio\/([^/]+)\/([^/]+)(\/(?:manifest\.json|stream\/.+|subtitles\/.+|debug\/stream|configure))\/?$/;

// Task 402: the Task-244 per-install REQUEST TRACE machinery (versionTraceMem
// ring, uaIsApp, noteVersionTrace, getVersionTrace, traceKeyFor) is REMOVED
// per owner order — "remove this install activity completely from our files
// and codes". Nothing records who hit which install URL anymore; the
// /api/install-hints payload answers with versions+manifests only.
async function stremioUserAuthMiddleware(req, res, next) {
  const m = STREMIO_USER_RE.exec(req.url.split('?')[0]);
  if (!m) return next();
  const [ , uuid, encryptedPassword, resource ] = m;
  let userData = null;
  try {
    userData = await userStore.authenticateUserAccount(uuid, encryptedPassword);
  } catch (error) {
    logger.error('[PhoeniX] stremio user auth unavailable:', error?.message || error);
    return res.status(503).json({ error: 'User accounts are unavailable.' });
  }
  if (!userData) return res.status(403).json({ error: 'Forbidden' });
  req.userData = userData;                 // decrypted per spec: { uuid, config, createdAt }
  req.rawConfig = userData.config || {};   // downstream routes behave like a configured install
  req.accountUUID = userData.uuid;         // manifest configURL advertisement
  req.userAccountAuth = true;
  // Task 613: the compact form IS an account install — stamp the SAME
  // resolved-identity vocabulary the legacy credential-free account URL gets
  // from segmentConfigMiddleware (sidForUuid → normaliseSid, plus the
  // budget-capped durable rehydrate on a store miss, Task 192). Without this
  // stamp the subtitle engine resolved opts.syncId='' →
  // subtitleRefNamespace('')='' → EVERY track ref minted k=''
  // (installTokenForSid('') returns '') and /subtitle-file answered
  // "no <provider> key resolved for install token (vault empty + store miss)"
  // for every keyed/single/dual leg and "translation provider not
  // configured" for every Make/Learn entry — the compact install's ENTIRE
  // subtitle picker was unmaterializable while the SAME account's legacy
  // one-segment URL worked (measured on the live 1.9.412 deploy: compact
  // refs 404'd all 11 probed legs; legacy refs returned 109KB real WebVTT /
  // 215KB dual / 200 xlat on the same title). The stamp feeds the exact
  // expression the resource routes already use — rememberSubKeys +
  // installTokenForSid (req.configSyncId || sync_id) on /stream and
  // /subtitles, and the storeLookup leg of /subtitle-file — and unifies
  // configIdentityFor's cache identity with the legacy form of the SAME
  // account. Fail-open: identity stamping never blocks the authed request.
  try {
    req.configSyncId = configSync.normaliseSid(userStore.sidForUuid(userData.uuid));
    if (!configSync.getConfig(req.configSyncId)) {
      await userStore.rehydrateIntoSyncStore(userData.uuid).catch(() => null);
    }
  } catch { /* best-effort — the auth path must never break on identity stamping */ }
  // Task 232: the compact account form is the app too — main-install hint.
  if (resource !== '/configure') {
    try { userStore.noteInstallHit(userData.uuid, userStore.HINT_MAIN); } catch { /* best-effort */ }
  }
  req.url = resource + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
  return app.handle(req, res, next);
}

// ──────────── Task 231: config-version install URLs = SEPARATE ADDONS ────────────
// The Account tab's config versions (AIO / Movies & Series / Anime / …) keep
// their SHORT install URLs beside the account's canonical one:
//
//     /stremio/<uuid>-<versionId>.manifest.json   (dot form — what the
//                                                  dashboard's Copy/Install emit)
//     /stremio/<uuid>-<versionId>/manifest.json   (slash form, Stremio's own
//                                                  resource derivation)
//     /stremio/<uuid>.manifest.json               (dot alias of the account URL)
//
// Task 231 (DIRECT user order, superseding the Task 230 alias doctrine — the
// user lived with aliases and explicitly asked to flip back: "It says addon
// already installed, I cannot add separate config version addon in app. Make
// it able to add separate config version with each separate configured
// setting and option and when I press the gear icon make it open the main
// configuration ui with same main uuid login"):
//
//   • EVERY version installs as ITS OWN addon — the manifest carries a
//     distinct id (community.phoenix.addon.<versionId>) and the version's
//     label as the name ("PhoeniX AIO"), so Stremio/Nuvio keep parallel
//     installs side by side instead of "That addon is already installed".
//   • Each version addon runs THAT version's saved settings: the middleware
//     resolves the account (sync store → DB rehydrate on a miss), finds
//     the version by id (Task 226-era label slugs still resolve), seeds its
//     snapshot into the store under the version's own sid — ABSENT-ONLY, the
//     dashboard's fresher POSTs are never clobbered — and rewrites the URL
//     into the proven s-form so streams/subtitles ride the snapshot through
//     fail-open + new-source fail-open + normalizeConfig unchanged.
//   • The GEAR stays welded to the MAIN account (Task 230 behavior kept):
//     configURL points at /stremio/<uuid>/configure — the main dashboard
//     with the main uuid locked in, only the password asked.
//   • NEVER a 404 (Task 230's resilience kept): unknown/renamed/drifted
//     slugs and any resolution failure fall back to the canonical account
//     alias (same identity as the main install) — a stale link can never
//     break or dead-end an install; configure resources always rewrite to
//     the main dashboard too (the shell is config-agnostic).
//
// Version identity is the version's stable ID, not its slug: renames change
// the advertised NAME (one honest "update available" per rename) but never
// the addon id, so a renamed version's install survives without a re-add.
const VERSION_URL_RE = /^\/(?:stremio\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-([a-z0-9][a-z0-9-]{0,40}))?(\.|\/)(manifest\.json|stream\/.+|subtitles\/.+|debug\/stream|configure)\/?$/i;
// Task 231: label → URL slug, shared by the version resolver (the dashboard
// never needs it — it emits version-id URLs; this only keeps Task 226-era
// label-slug links resolving instead of dead-ending on the alias).
function versionLabelSlugOf(label) {
  return String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
// Task 242: order-stable content key for the version-embed divergence check —
// sync_id excluded (the store stamps it per sid), values stringified so the
// comparison is key-for-key regardless of property order. Used by the
// version-install heal to skip the store write when an unverified entry
// already matches the durable library embed.
function versionEmbedKey(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return '';
  const keys = Object.keys(cfg).filter((k) => k !== 'sync_id').sort();
  let out = '';
  for (const k of keys) {
    const v = cfg[k];
    out += `${k}\u0000${typeof v === 'string' ? v : JSON.stringify(v)}\u0001`;
  }
  return out;
}
// Task 243: is this sid a CLIENT-MINTED CONFIG-VERSION id? The dashboard
// mints them as 'v' + Date.now().toString(36) + a short random suffix — for
// 2024-2028 the base36 millisecond stamp is 8-9 chars, so the whole id is
// 9-13 chars after the 'v'. Decoding the head to a plausible epoch is tight
// enough that an arbitrary user-minted sync id ('solo', 'myaddon', a hex
// blob) never matches — only real version ids do. This gate decides whether
// a store miss on the s-form may serve honest empties (a version addon must
// NEVER fail-open to the all-sources default — that is the main config
// impersonating a version) instead of the legacy unconfigured behavior.
const VERSION_SID_EPOCH_MIN = Date.UTC(2024, 0, 1);
const VERSION_SID_EPOCH_MAX = Date.UTC(2029, 0, 1);
function isVersionSid(sid) {
  const s = String(sid || '');
  if (!/^v[a-z0-9]{8,14}$/i.test(s)) return false;
  const tail = s.slice(1);
  for (const cut of [8, 9]) {
    const head = tail.slice(0, cut);
    if (!/^[a-z0-9]+$/i.test(head)) continue;
    const ms = parseInt(head.toLowerCase(), 36);
    if (Number.isFinite(ms) && ms >= VERSION_SID_EPOCH_MIN && ms <= VERSION_SID_EPOCH_MAX) return true;
  }
  return false;
}
// Resolve an account's config-version entry by slug: exact version id first
// (what the dashboard emits — stable across renames), then the slugified
// label (Task 226-era links). Reads the sync store's account entry and
// rehydrates it from the DB on a miss (same durability contract as the main
// account install). Returns { version, account } — the raw version entry plus
// the account config that resolved it (its configVersion drives the Task 239
// stale-store heal) — or null (unknown uuid / store down / no match → caller
// falls back to the account alias).
async function resolveAccountVersion(uuid, slug) {
  if (!userStore.isUuid(uuid) || !slug) return null;
  const accountSid = userStore.sidForUuid(uuid);
  let account = configSync.getConfig(accountSid);
  if (!account) {
    const rehydrated = await userStore.rehydrateIntoSyncStore(uuid).catch(() => null);
    if (rehydrated && rehydrated.config) account = rehydrated.config;
  }
  const versions = Array.isArray(account?.local_versions) ? account.local_versions : [];
  const version = versions.find((v) => v && typeof v.id === 'string' && v.id === slug)
    || versions.find((v) => v && versionLabelSlugOf(v.label) === slug)
    || null;
  return version ? { version, account } : null;
}
async function versionInstallMiddleware(req, res, next) {
  const m = VERSION_URL_RE.exec(req.url.split('?')[0]);
  if (!m) return next();
  const [ , uuid, slug, sep, resourceRaw ] = m;
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  // No slug + slash form = the plain account URL the later middleware already
  // handles — pass through untouched. No slug + dot form = the account dot
  // alias → canonical account form (Task 230 behavior kept).
  if (!slug) {
    if (sep === '/') return next();
    req.url = `/stremio/${uuid}/${resourceRaw}${query}`;
    return next();
  }
  // The configure shell is config-agnostic and the gear must always open the
  // MAIN account dashboard (user order) — rewrite onto the main uuid's deep
  // link before any version resolution. Task 232: the version's identity
  // rides along as ?version=<slug> so the dashboard auto-activates THAT
  // version's config after login ("copy M&S → gear shows M&S settings").
  // A caller-provided version param always wins; the slug may be a version id
  // (dashboard-emitted URLs) or a Task 226-era label slug — the page resolves
  // both, and an unknown one degrades to the plain login restore.
  if (resourceRaw === 'configure') {
    const hasVersionParam = /[?&]version=/.test(query);
    const versionParam = hasVersionParam ? '' : `${query ? '&' : '?'}version=${encodeURIComponent(slug)}`;
    req.url = `/stremio/${uuid}/configure${query}${versionParam}`;
    return next();
  }
  // Task 457: the Task 404 version-alias protection refusal is retired with
  // the feature — this was the measured config-version killer (version doors
  // are credential-free, exactly what protection refused, and no
  // authenticated version URL form exists). Version installs serve again.
  // Version-aware install: resolve the snapshot, seed its store entry
  // (absent-only — page-POST parity, never clobbers), rewrite into the
  // proven s-form so segmentConfigMiddleware owns store resolution, fail-open
  // and normalizeConfig. req.versionInstall carries the manifest identity;
  // req.accountUUID welds the gear to the MAIN uuid. Failure paths (unknown
  // uuid, store down, unknown/renamed slug): manifest/configure keep the
  // canonical alias fallback (Task 231 install resilience), but
  // stream/subtitles/debug serve honest EMPTIES (Task 240) — a version link
  // must never serve the main install's config.
  let resolved = null;
  try { resolved = await resolveAccountVersion(uuid, slug); } catch { resolved = null; }
  const version = resolved?.version || null;
  const account = resolved?.account || null;
  if (!version) {
    // Task 240 (user: "make it activate for its own manifest not others" +
    // "all the config version are just using main configured setting"): a
    // stream/subtitles/debug request on an unresolvable version link NEVER
    // aliases the main install — the alias served the MAIN config through a
    // version addon (deleted version, renamed slug, or a transient store/DB
    // miss all looked like "the version runs my main settings"). Honest
    // empties instead: a transient miss self-heals on the very next request,
    // a deleted version stays honestly dead, and the main addon's config is
    // never impersonated. The manifest keeps the Task 231 alias (install
    // resilience) and configure was already rewritten above.
    if (resourceRaw.startsWith('stream/')) {
      return res.json({ streams: [] });
    }
    // Task 246: the debug route is the dashboard's Diagnose — on an
    // unresolvable version link it must carry the SAME ghost telemetry the
    // s-form ghost gate serves (sourceCount 0 + ghost), never a shape the
    // dashboard reads as a healthy "no sources configured" round.
    if (resourceRaw === 'debug/stream') {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ streams: [], debug: { sourceCount: 0, ghost: true }, sourceCount: 0 });
    }
    if (resourceRaw.startsWith('subtitles/')) {
      return res.json({ subtitles: [] });
    }
    req.url = `/stremio/${uuid}/${resourceRaw}${query}`;
    return next();
  }
  const versionSid = configSync.normaliseSid(version.id);
  // run-7 audit fix (confirmed-high version-install-client-sid-account-store-overwrite):
  // a client-chosen version id shaped 'u'+32hex IS the victim's account sid —
  // the seed below would overwrite the victim's live store entry through the
  // one setConfig door without the account-segment guard its three siblings
  // (raw doors, seedFromBootstrap, bridgeVersionsIntoStore) all carry. An
  // account-segment-shaped "version id" can never be a version identity —
  // serve the same honest-empties path as an unresolvable version.
  if (versionSid && isAccountSegmentSid(versionSid)) {
    if (resourceRaw.startsWith('stream/')) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ streams: [] });
    }
    if (resourceRaw.startsWith('subtitles')) {
      return res.json({ subtitles: [] });
    }
    if (resourceRaw === 'debug/stream') {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ streams: [], debug: { sourceCount: 0, ghost: true }, sourceCount: 0 });
    }
    return next(); // manifest/configure: fall through to the canonical forms
  }
  if (!versionSid) {
    if (resourceRaw.startsWith('stream/')) {
      return res.json({ streams: [] });
    }
    if (resourceRaw === 'debug/stream') {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ streams: [], debug: { sourceCount: 0, ghost: true }, sourceCount: 0 });
    }
    if (resourceRaw.startsWith('subtitles/')) {
      return res.json({ subtitles: [] });
    }
    req.url = `/stremio/${uuid}/${resourceRaw}${query}`;
    return next();
  }
  // Task 239: seed the version's own store entry from the library embed when
  // ABSENT (fresh-instance warming, Task 231 contract) or STALE — older than
  // the account row's own configVersion, which can only be a pre-238 poison
  // leftover (the durable cinewave-leak class: the addon serves exactly these
  // bytes). A FRESHER entry ("Save this change" / the Task 235 follow POSTed
  // it after the last account save) is never touched.
  //
  // Task 242 (user img_5109/5110/5111: "activated is showing correctly, but
  // still not working as per i configured"): the timestamp heuristic had a
  // FATAL blind spot — ANY unverified store write (an old client's copy
  // gesture, a stale tab's publish, an anonymous POST) lands with a FRESH
  // updatedAt, beats the stale rule forever, and keeps serving its bytes: the
  // probe proved a 7-source version serving all 74 sources with the store
  // entry poisoned by exactly such a write. THE LIBRARY EMBED IS THE DURABLE
  // TRUTH (Task 234's own doctrine) — so the resolution now distinguishes
  // WHO wrote the store entry:
  //   • VERIFIED (the account password proved server-side — the dashboard's
  //     own saves): wins while it is at least as fresh as the account entry
  //     itself (a verified write paired with a FAILED library PUT keeps its
  //     bytes; a succeeded library PUT carries the same bytes anyway).
  //   • UNVERIFIED (old clients / stale tabs / anonymous): NEVER wins — the
  //     entry is re-aligned to the library embed on THIS hit. The leak dies
  //     on the addon's very next request after the deploy, with no user
  //     gesture at all.
  // r23 security-audit run-1 NV (`version-entry-configless-skip`, owner
  // decision executed): a version embed lacking a usable config object used
  // to SKIP this entire heal (and the bridge below) — an anonymous
  // POST /api/config/:sid under such a version sid stuck PERMANENTLY. Per
  // the audit plan the missing config is treated as storeUsable=false and
  // re-aligned from inherited-empty: the embed reads as {} here, so the
  // unverified compare runs against {} + the account's inherited subtitle
  // settings and ANY store entry (anonymous poison included) that differs
  // is re-aligned on THIS hit; an already-aligned entry stays a no-op (no
  // hot-path write). The sid↔owner stamp now runs for config-less versions
  // too, strengthening the r22 owner-binding guard for free.
  const versionCfg = (version.config && typeof version.config === 'object') ? version.config : {};
  {
    const existing = configSync.getEntry(versionSid);
    const accountEntry = configSync.getEntry(userStore.sidForUuid(uuid));
    // Task 243: this request just PROVED the sid ↔ owner pairing (the uuid's
    // own account resolved this version) — keep the durable map current so
    // s-form rehydration after a restart can find these bytes.
    try { userStore.noteVersionSidOwner(versionSid, uuid); } catch { /* best-effort */ }
    let storeUsable = false;
    if (existing) {
      if (existing.verified) {
        // the user's own password-proved write — wins while at least as fresh
        // as the account entry itself (a paired library PUT carries the same
        // bytes, so a re-align would be a no-op anyway; a FAILED library PUT
        // keeps the store's fresher verified bytes — Request A stays safe).
        // r22 security-audit run-1 (confirmed high: cross-account-verified-store-write):
        // a verified entry is now OWNER-STAMPED at the write route; an entry
        // whose recorded owner is another account (attacker self-minted
        // verified write under this version sid) NEVER wins — the heal
        // re-aligns to the library embed on this hit. Entries written before
        // the stamp existed carry no owner and keep the freshness rule.
        const ownerOk = !existing.owner || existing.owner === uuid;
        storeUsable = ownerOk && Number(existing.updatedAt) >= Number((accountEntry && accountEntry.updatedAt) || 0);
      } else {
        // unverified copy — usable only when it already MATCHES the library
        // embed (key-for-key; the content compare avoids a store write on
        // every hot stream request for the common aligned case).
        // Task 285 r5: BOTH sides of the compare inherit account subtitle
        // settings for pre-subtitle-era embeds — otherwise an inherited store
        // entry (written by the bridge) would mismatch the raw embed on every
        // hit and rewrite the store per stream request.
        storeUsable = versionEmbedKey(existing.config) === versionEmbedKey(withInheritedSubtitleSettings(versionCfg, account));
      }
    }
    if (!storeUsable) {
      configSync.setConfig(versionSid, { ...withInheritedSubtitleSettings(versionCfg, account), sync_id: versionSid }, { verified: false });
    }
  }
  req.accountUUID = uuid;
  req.versionInstall = { uuid, versionId: version.id, label: version.label || '' };
  // Task 232: this resource request came from the app ON THIS VERSION's
  // install URL — durable install hint (memory + throttled DB write).
  try { userStore.noteInstallHit(uuid, version.id); } catch { /* best-effort */ }
  req.url = `/s${versionSid}/${resourceRaw}${query}`;
  return next();
}
app.use(stremioUserAuthMiddleware);
app.use(versionInstallMiddleware);
app.use(segmentConfigMiddleware);

// Task 243: eager-load the durable version-sid → owner map at boot so the
// s-form rehydration works from the FIRST request after a restart (no cold
// DB lookup on the hot path).
// Task 253 run-2: eager-load failure must be LOUD — a silent empty map was the
// fail-open boot window in version-sid-provenance-memory-eviction-restamp.
userStore.loadVersionSidOwners().then((n) => {
  if (n) logger.log(`[${ADDON_NAME}] version-sid owners loaded: ${n}`);
  else logger.log(`[${ADDON_NAME}] version-sid eager load EMPTY — provenance guard degraded until the store is reachable`);
}).catch((e) => logger.log(`[${ADDON_NAME}] version-sid eager load FAILED — provenance guard degraded: ${e?.message || e}`));

// ──────────── Task 404: ACCOUNT PROTECTION — addon auth mode ────────────
// Per-account switch between two install-URL contracts:
//   open (default)  — the legacy credential-free /stremio/<uuid>/… URL serves
//                     (every pre-404 deployment byte-identical), and the
//                     Task-211 authenticated form serves alongside it.
//   protected       — the credential-free doors REFUSE (403 honest JSON) and
//                     ONLY /stremio/<uuid>/<encryptedPassword>/… authenticates
//                     (Task 211 — the Stremio-compatible auth shape: Stremio
//                     sends no headers, the credential rides the URL itself).
// Storing the flag in users.addon_protected (never config_data) keeps the
// segment sync store, version snapshots and every /api/config payload free
// of it — protection cannot break sync. The request-path gate reads a boot
// eager-loaded Set (the version-sid provenance-map pattern: authoritative
// after boot, updated synchronously on toggle, zero added latency on the hot
// stream door). The password-authenticated dashboard doors are NEVER gated —
// the owner can always sign in and switch back.
// Task 457: ADDON-ACCESS PROTECTION RETIRED — one-time boot healing unlocks
// any account the retired flag still marks protected, so its existing
// installs (open or Task-211 enc forms) serve again from the first request
// after this deploy. The addon_protected column itself stays in the schema
// (no destructive migration); nothing reads it for enforcement anymore.
(async () => {
  try {
    const n = await userStore.retireAddonProtection();
    if (n) logger.log(`[${ADDON_NAME}] addon-access protection retired: ${n} protected account(s) unlocked`);
  } catch (e) {
    logger.log(`[${ADDON_NAME}] addon-protection retirement sweep failed (retries next boot): ${e?.message || e}`);
  }
})();
// Task 253 run-2 (confirmed medium: stream-cache-no-retention-growth): the
// Task 225 stream_cache table had INSERT/SELECT only — expired rows were never
// deleted. Same boot + 24h retention pattern as uploads (mirrors cleanupOldUploads).
streamCacheStore.cleanupExpired().then((n) => { if (n) logger.log(`[${ADDON_NAME}] stream-cache retention: purged ${n} expired row(s)`); }).catch(() => {});
// Task 489: Antarctica self-grown index — same retention pattern (TTL purge
// + row ceiling), boot + the shared sweep interval below.
const antarcticaIndexStore = createRequire(import.meta.url)('./utils/antarcticaIndex.cjs');
antarcticaIndexStore.cleanupExpired().catch(() => {});
// Task 504: the owner-supplied upstream pd-index database (the file forgotten
// when the antarctica packages were integrated) — the vendor seed imports the
// direct-playable, content-bound subset (bare pixeldrain ids + the upstream's
// direct r2.dev rows; resolver-backed/unbound/untyped rows deliberately not
// imported — the Task-491/492 verdicts) into the same store at boot.
// Fire-and-forget, idempotent (0.9× src-count guard), fail-open,
// ANTARCTICA_SEED_DB=0 kill switch; internals documented in antarcticaIndex.cjs.
try { antarcticaIndexStore.seedFromVendorDb().catch(() => { }); } catch { }
// Task 491: Antarctica wide-library + harvest schedulers (the updated source
// package's pd-library/pd-harvest design) — library lists/fsdirs ingest on a
// cadence (built-in verified default list + env lanes); the harvest fleet
// self-disables unless opted in (its default domains measured dead).
const antarcticaLibraryStore = createRequire(import.meta.url)('./utils/antarcticaLibrary.cjs');
const antarcticaHarvestStore = createRequire(import.meta.url)('./utils/antarcticaHarvest.cjs');
try { antarcticaLibraryStore.scheduleLibraryRefresh(); } catch { }
try { antarcticaHarvestStore.scheduleHarvest(); } catch { }
// Task 252: uploads retention cleanup — boot + every 24h (UPLOAD_RETENTION_DAYS, default 14).
userStore.cleanupOldUploads().then((n) => { if (n) logger.log(`[${ADDON_NAME}] upload retention: purged ${n} old row(s)`); }).catch(() => {});
// r24 (user order: "make it use extremely less storage"): the sweeps above DELETE rows, but
// SQLite/libSQL never SHRINKS the file on delete — freed pages linger until a vacuum hands
// them back, so the Turso file sat at its high-water mark while live data was tiny (the
// "why is the DB big with one user" answer, together with the stream_cache churn now capped
// at 2500 rows / 90min TTL). Boot runs ONE full VACUUM (reclaim + arm auto_vacuum=INCREMENTAL);
// every later sweep pair (every 30min) runs the cheap incremental vacuum + WAL truncate.
// All best-effort inside storageMaintenance — a driver without a pragma just logs once.
// Task 322: DATABASE FRESH START — must run BEFORE every other store touch
// (retention sweeps, boot vacuum, hydration all then see the empty DB).
// Env-gated (DB_FRESH_START) + marker-guarded (one-shot per distinct value —
// a flapping deploy with the env still set can never eat new user data).
(async () => {
  try {
    const r = await userStore.freshStartWipe();
    if (r.armed && r.alreadyDone) logger.log(`[${ADDON_NAME}] db fresh-start: env armed but already executed at ${r.at} — skipping (re-arm by changing the env value)`);
    else if (r.armed && r.error) logger.log(`[${ADDON_NAME}] db fresh-start FAILED: ${r.error}`);
    else if (r.armed) logger.log(`[${ADDON_NAME}] db fresh-start: WIPED ${JSON.stringify(r.wiped)}`);
  } catch (e) { logger.log(`[${ADDON_NAME}] db fresh-start error: ${e?.message || e}`); }
})();
// r24 boot chain (ORDER MATTERS): purge the probe artifacts FIRST, then the
// full vacuum — the rebuild reclaims the just-freed pages in the same pass.
(async () => {
  try {
    const pu = await userStore.purgeProbeUploads(['r23-quota-probe-', 'r24-quota-probe-']);
    if (pu) logger.log(`[${ADDON_NAME}] probe-artifact purge (boot): removed ${pu} upload row(s)`);
  } catch { }
  try {
    const r = await userStore.storageMaintenance({ full: true });
    if (r?.ok) logger.log(`[${ADDON_NAME}] storage maintenance (boot): ${r.steps}`);
  } catch { }
})();
const storageSweep = async () => {
  try { await Promise.all([userStore.cleanupOldUploads(), streamCacheStore.cleanupExpired(), antarcticaIndexStore.cleanupExpired()]); } catch { }
  // r24: purge THIS session's own r23/r24 quota-probe artifacts ahead of
  // retention (they were the audit's bounded test batch — documented
  // self-cleaning names; ~60MB of the measured 114MB DB). Owner uploads are
  // untouched — the prefix belongs to this workstream's probes.
  try {
    const pu = await userStore.purgeProbeUploads(['r23-quota-probe-', 'r24-quota-probe-']);
    if (pu) logger.log(`[${ADDON_NAME}] probe-artifact purge: removed ${pu} upload row(s)`);
  } catch { }
  try { const r = await userStore.storageMaintenance({ full: false }); if (r?.ok) logger.log(`[${ADDON_NAME}] storage maintenance: ${r.steps}`); } catch { }
};
setInterval(() => { storageSweep().catch(() => {}); }, 30 * 60 * 1000).unref();

// Task 479 r3 (owner latency order — measured on live 1.9.270/1.9.271): the
// hydration fast path was UNRELIABLE not because of the caps (r1 fixed those)
// but because Turso-over-HTTP idles its pooled connection cold — the first
// query after an idle window re-pays the full TLS+auth handshake (1-3s
// measured, the Task-460 boot-warm comment) and the resolver's 3s hydration
// race expires → the round runs UNHYDRATED → rides the hard-ship line again
// (prod /debug/streamcache after the r1 deploy: hydrates 5 / hits 3,
// lastError 'loadBundle bound' while writes succeeded). One fire-and-forget
// `SELECT 1` every STREAM_CACHE_WARM_SECS (default 240s, 0 disarms — the
// repo env-overridable convention) keeps the pool in the 200-400ms class the
// Task-225 hydration design assumed. Cost: one tiny HTTP request per 4min,
// zero request-path work; warm() itself is fail-open as always.
let streamCacheWarmTimer = null;
const STREAM_CACHE_WARM_SECS = Math.max(0, parseInt(process.env.STREAM_CACHE_WARM_SECS, 10) || 240);
if (STREAM_CACHE_WARM_SECS > 0) {
  streamCacheWarmTimer = setInterval(() => {
    streamCacheStore.warm().catch(() => {});
  }, STREAM_CACHE_WARM_SECS * 1000);
  if (streamCacheWarmTimer.unref) streamCacheWarmTimer.unref();
}

// Task 434: INACTIVITY PRUNE — auto-delete accounts whose freshest durable
// activity anchor (install hints / config saves / version bridges / activity
// events / trust gestures) is older than PRUNE_MAX_DAYS (default 30). The
// owner's rule is account-level: an ACTIVE uuid keeps every config version
// (however old); only the uuid itself going stale deletes the credentials +
// every version + every per-account row, then a full VACUUM hands the freed
// pages back. The boot pass deliberately waits 90s so the fresh-start /
// retention / boot-vacuum chain above always runs first (fresh-start must
// precede every other store touch). PRUNE_INTERVAL (seconds, default 86400
// = 1 day) sets the cadence; PRUNE_INTERVAL=0 disarms the loop entirely.
userStore.startPruneLoop({ log: (...a) => logger.log(...a) });

// ============== TASK 252: EGRESS-ABUSE RATE LIMITS ==============
// Security-audit run-1 (confirmed high: unauth-stream-sweep-amplification):
// one anonymous /stream request = a ~72-source, ~40s scrape sweep with an
// un-cancelled tail; express-rate-limit was declared but never imported.
// Two tiers, both ENV-tunable (0 disables a tier — documented escape hatch):
//   • per-client bucket keyed on the leftmost X-Forwarded-For entry (the
//     Render edge is expected to set the real client there; trust proxy is
//     intentionally off — see the Task 41 note in rewriteM3u8Urls)
//   • a GLOBAL ceiling that a header-rotation attack cannot bypass
// Limits are set far ABOVE legitimate player behavior (a player issues one
// /stream per title switch; even aggressive browsing stays <10/min) so
// normal use is unaffected while sustained abuse loops get 429'd.
import rateLimit from 'express-rate-limit';
const envNum = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? n : d; };
// Task 321 (security audit run-1, confirmed-low stream-log-control-char-injection):
// one-line sanitizer for request-derived values interpolated into log records —
// C0 control characters (LF/CR/TAB/NUL…) become visible %XX escapes so a
// crafted /stream id or sources= echo can never split a log line.
const logSafe = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, (m) => encodeURIComponent(m));
// Task 254 — security-audit run-2 needs_validation item
// stream-limiter-xff-leftmost-append-bypass RESOLVED BY OWNER MEASUREMENT
// (2026-10-12, /debug/xffowner one-request check):
//   x_forwarded_for: '6.6.6.6,47.57.242.119, 172.68.175.47, 10.24.242.28'
//   (client-supplied spoof survives at the LEFTMOST position — the edge
//   APPENDS: real client, then the Cloudflare edge node, then the internal
//   hop). The old leftmost key was therefore attacker-chosen and the
//   240/min per-client tier was rotation-bypassable → CONFIRMED MEDIUM.
// New key: walk the chain from the RIGHT and take the first entry that is
//   (a) IP-shaped (dotted-quad or IPv6-ish — never a spoofable name) and
//   (b) not a private/reserved/loopback address (shared egress-guard
//   policy). On the measured shape this lands on the CF edge node
//   (infrastructure — not attacker input; header rotation cannot move it),
//   or on the real client IP when no CF hop is present. All-private or
//   garbage chains fall back to the socket peer (req.ip). The global
//   1200/min tier is unchanged. Slight collateral: clients sharing one CF
//   edge node share the per-client bucket — stricter, never weaker.
const xffClientKey = (req) => {
  const raw = String(req.headers['x-forwarded-for'] || '');
  if (raw) {
    const entries = raw.split(',').map(s => s.trim()).filter(Boolean);
    for (let i = entries.length - 1; i >= 0; i--) {
      let e = entries[i];
      if (/^\[.*\]:\d+$/.test(e)) e = e.slice(1, e.indexOf(']'));       // [v6]:port
      else if (/^\[.*\]$/.test(e)) e = e.slice(1, -1);                   // [v6]
      else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(e)) e = e.split(':')[0]; // v4:port
      if (!e) continue;
      const ipShaped = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(e) || e.includes(':');
      if (!ipShaped) continue;                                            // names are attacker input — skip
      if (isPrivateHost(e)) continue;                                     // infra/internal — skip
      return canonicalizeHost(e);
    }
  }
  return req.ip || 'unknown';
};
const mkTier = (limit, keyGen, name) => (limit > 0 ? rateLimit({
  windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: keyGen,
  handler: (req, res) => {
    logger.log(`[${ADDON_NAME}] ${name} rate limit hit for ${keyGen(req)}`);
    res.status(429).json({ error: `Too many requests — slow down (${name} limit ${limit}/min).` });
  },
}) : (_req, _res, next) => next());
const STREAM_LIMIT_PER_CLIENT = envNum(process.env.STREAM_RATE_LIMIT_PER_CLIENT, 240);
const STREAM_LIMIT_GLOBAL = envNum(process.env.STREAM_RATE_LIMIT_GLOBAL, 1200);
const DEBUG_LIMIT_PER_CLIENT = envNum(process.env.DEBUG_RATE_LIMIT_PER_CLIENT, 90);
const DEBUG_LIMIT_GLOBAL = envNum(process.env.DEBUG_RATE_LIMIT_GLOBAL, 600);
if (STREAM_LIMIT_PER_CLIENT > 0 || STREAM_LIMIT_GLOBAL > 0) {
  app.use('/stream',
    mkTier(STREAM_LIMIT_GLOBAL, () => 'global', 'stream-global'),
    mkTier(STREAM_LIMIT_PER_CLIENT, xffClientKey, 'stream-per-client'));
  console.log(`[PhoeniX] task252 rate limits: /stream ${STREAM_LIMIT_PER_CLIENT}/min per client, ${STREAM_LIMIT_GLOBAL}/min global`);
}
if (DEBUG_LIMIT_PER_CLIENT > 0 || DEBUG_LIMIT_GLOBAL > 0) {
  app.use('/debug',
    mkTier(DEBUG_LIMIT_GLOBAL, () => 'global', 'debug-global'),
    mkTier(DEBUG_LIMIT_PER_CLIENT, xffClientKey, 'debug-per-client'));
  console.log(`[PhoeniX] task252 rate limits: /debug ${DEBUG_LIMIT_PER_CLIENT}/min per client, ${DEBUG_LIMIT_GLOBAL}/min global`);
}
// Task 621 security audit (run-16, low proxy-no-tier): /proxy and /range-proxy
// were the LAST relay surfaces without a rate tier — every sibling relay
// (/extract, /subfix, /dl, /api/proxy-config, /debug/rawfetch) carries the
// run-5/6 two-tier doctrine, but an unauthenticated /proxy sweep had no
// ceiling on a surface that does HEAD probes + buffered 12MB reads + retry
// ladders per request (compute/socket/egress amplification on the 0.1-CPU
// tier). Limits are sized for PLAYBACK SAFETY first: a seeking player bursts
// a handful of segment fetches per second, so 900/min per client (15/s
// sustained) and 4500/min global sit far above any real playback while still
// bounding abuse. ENV-tunable, 0 disables (the house rule).
// Task 647: the DOWNLOADER HEADROOM — Task 621 sized both tiers for PLAYBACK
// only ("a seeking player bursts a handful of segment fetches per second"),
// but Nuvio's file downloader issues dozens of legitimate Range starts per
// minute against ONE proxied final — the owner's measured class: a 4khdhub/
// hubcloud DOWNLOAD 429s while PLAYBACK of the same card passes (the player
// fetches sequentially, the downloader bursts). Each streaming-path request
// is a pure server-side pipe (no probes, no buffering on the byte relay), so
// the per-client tier rises 900 → 3600/min (60/s sustained) and the global
// 4500 → 9000/min; both still strictly bounded, ENV-tunable, 0 disables. The
// upstream stampede itself is shaped separately by the per-host start-gap
// below.
const PROXY_LIMIT_PER_CLIENT = envNum(process.env.PROXY_RATE_LIMIT_PER_CLIENT, 3600);
const PROXY_LIMIT_GLOBAL = envNum(process.env.PROXY_RATE_LIMIT_GLOBAL, 9000);
if (PROXY_LIMIT_PER_CLIENT > 0 || PROXY_LIMIT_GLOBAL > 0) {
  app.use('/proxy',
    mkTier(PROXY_LIMIT_GLOBAL, () => 'global', 'proxy-global'),
    mkTier(PROXY_LIMIT_PER_CLIENT, xffClientKey, 'proxy-per-client'));
  app.use('/range-proxy',
    mkTier(PROXY_LIMIT_GLOBAL, () => 'global', 'proxy-global'),
    mkTier(PROXY_LIMIT_PER_CLIENT, xffClientKey, 'proxy-per-client'));
  console.log(`[PhoeniX] task621 rate limits: /proxy+/range-proxy ${PROXY_LIMIT_PER_CLIENT}/min per client, ${PROXY_LIMIT_GLOBAL}/min global`);
}

// ──────────── r19 audit fix (F4/F6): ACCOUNT API rate limits ────────────
// The account family had ZERO limits: a leaked install UUID allowed
// unlimited password guesses (the v2 verify is a ~0.05ms sha256), and
// /api/user allowed unbounded account creation (each call hashSyncs bcrypt
// cost-10 — a ~20-request burst stalled the whole 0.1-CPU instance).
// Keyed on xffClientKey like every other tier (r15 doctrine).
const ACCOUNT_LIMIT_PER_CLIENT = envNum(process.env.ACCOUNT_API_RATE_LIMIT_PER_CLIENT, 30);
const ACCOUNT_LIMIT_GLOBAL = envNum(process.env.ACCOUNT_API_RATE_LIMIT_GLOBAL, 240);
const USER_CREATE_LIMIT_PER_CLIENT = envNum(process.env.USER_CREATE_RATE_LIMIT_PER_CLIENT, 10);
const USER_CREATE_LIMIT_GLOBAL = envNum(process.env.USER_CREATE_RATE_LIMIT_GLOBAL, 30);
// Task 335 (run-8 owner decision ① — /api/user ADDON_PASSWORD gate intent):
// RULING: account CREATION stays public — it is the signup contract; the nine
// sibling gates verify an EXISTING account's password, which creation cannot
// have by construction, and an operator-password gate would break the
// dashboard's create-account flow (client-side impact — declined per the
// owner's standing condition). The helpful zero-impact residue is a global
// DAILY ceiling: the per-minute tiers bound bursts, but 30/min sustained
// still parks ~43k durable Turso rows/day (~2.8GB worst case) toward the
// 5GB ceiling. Default 300/day ≈ 30× realistic signup volume; env-tunable,
// 0 disables. In-memory rolling window (restart resets — same best-effort
// class as every other tier).
const USER_CREATE_DAILY_GLOBAL = envNum(process.env.USER_CREATE_DAILY_GLOBAL, 300);
const SUBKEY_TEST_LIMIT_PER_CLIENT = envNum(process.env.SUBKEY_TEST_RATE_LIMIT_PER_CLIENT, 20);
// run-5 hardening (residual "test-keys global tier"): the Test endpoint fans
// out up to 5 upstream API calls per press and carried only a per-client
// tier — a rotating-client sweep was uncapped process-wide. Same doctrine as
// every other surface: global + per-client, ENV-tunable, 0 disables.
const SUBKEY_TEST_LIMIT_GLOBAL = envNum(process.env.SUBKEY_TEST_RATE_LIMIT_GLOBAL, 60);
const HINTS_LIMIT_PER_CLIENT = envNum(process.env.HINTS_RATE_LIMIT_PER_CLIENT, 30);
// R14-21 (run-14 wave 4): doctrine parity — install-hints SELECTs the shared
// account store per request, so it mounts the run-5 doctrine pair (global +
// per-client, ENV-tunable, 0 disables) exactly like its sibling is-trusted
// (TRUSTED_TIER_RATE_LIMIT_GLOBAL 600). 0 disables, matching the house rule.
const HINTS_LIMIT_GLOBAL = envNum(process.env.HINTS_RATE_LIMIT_GLOBAL, 600);
const accountTier = [mkTier(ACCOUNT_LIMIT_GLOBAL, () => 'global', 'account-global'), mkTier(ACCOUNT_LIMIT_PER_CLIENT, xffClientKey, 'account-per-client')];
const userCreateTier = [mkTier(USER_CREATE_LIMIT_GLOBAL, () => 'global', 'user-create-global'), mkTier(USER_CREATE_LIMIT_PER_CLIENT, xffClientKey, 'user-create-per-client')];
// ──────────── Task 398: PER-ACCOUNT LOGIN LOCKOUT (account protection) ────────────
// The r19 rate-limit tiers key on the CLIENT (xffClientKey) + a global cap —
// a distributed slow-drip against ONE victim uuid (rotating clients, ≤30/min
// each) was structurally unthrottled per ACCOUNT. The verify is a ~0.05ms
// sha256 — online guessing is cheap unless the ACCOUNT itself fights back.
// Shape: 10 consecutive failed password verifies on one uuid → 15-minute
// lock (env-tunable, 0 disables). The counter fires for EVERY uuid shape —
// existing or not — and the locked response is the generic 429 rate-limit
// shape, so the lock never becomes an existence oracle (a nonexistent uuid
// 429s exactly like a real one). Success clears the counter; the lockout
// window sliding-expires. Map bounded like every sibling bookkeeping map.
const ACCOUNT_LOCKOUT_THRESHOLD = envNum(process.env.ACCOUNT_LOCKOUT_THRESHOLD, 10);
const ACCOUNT_LOCKOUT_MS = envNum(process.env.ACCOUNT_LOCKOUT_MS, 15 * 60 * 1000);
const loginFailures = new Map(); // lowercased uuid → { count, lockedUntil }
function loginLockState(userUUID) {
  if (!ACCOUNT_LOCKOUT_THRESHOLD || !ACCOUNT_LOCKOUT_MS) return { locked: false };
  const key = String(userUUID || '').toLowerCase();
  const rec = loginFailures.get(key);
  if (!rec) return { locked: false };
  if (rec.lockedUntil && rec.lockedUntil > Date.now()) {
    return { locked: true, retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1000) };
  }
  if (rec.lockedUntil) loginFailures.delete(key); // window slid past — fresh start
  return { locked: false };
}
function recordLoginFailure(userUUID) {
  if (!ACCOUNT_LOCKOUT_THRESHOLD || !ACCOUNT_LOCKOUT_MS) return;
  const key = String(userUUID || '').toLowerCase();
  if (!key) return;
  if (loginFailures.size > 5000) { // bounded memory law (uploadHits shape)
    const now = Date.now();
    for (const [k, v] of loginFailures) { if (!v.lockedUntil || v.lockedUntil <= now) loginFailures.delete(k); }
    if (loginFailures.size > 5000) evictOldestKeys(loginFailures, 5000);
  }
  const rec = loginFailures.get(key) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= ACCOUNT_LOCKOUT_THRESHOLD) { rec.lockedUntil = Date.now() + ACCOUNT_LOCKOUT_MS; rec.count = 0; }
  loginFailures.set(key, rec);
}
function clearLoginFailures(userUUID) { loginFailures.delete(String(userUUID || '').toLowerCase()); }
function loginLockGate429(res, lock) {
  res.setHeader('Retry-After', String(lock.retryAfterSec || 60));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(429).json({ error: `Too many failed attempts — try again in ${Math.max(1, Math.ceil((lock.retryAfterSec || 60) / 60))} minute(s).` });
}
// Task 335: rolling-24h global creation ceiling (bounded memory: at most
// USER_CREATE_DAILY_GLOBAL timestamps). Slots are reserved at gate-pass time
// (a create that then errors consumes its slot — conservative and simple).
const userCreateDaily = { stamps: [] };
function userCreateDailyGate() {
  const cap = USER_CREATE_DAILY_GLOBAL;
  if (!cap) return { ok: true };
  const now = Date.now();
  const cutoff = now - 24 * 60 * 60 * 1000;
  while (userCreateDaily.stamps.length && userCreateDaily.stamps[0] <= cutoff) userCreateDaily.stamps.shift();
  if (userCreateDaily.stamps.length >= cap) {
    const retryAfterSec = Math.max(60, Math.ceil((userCreateDaily.stamps[0] + 24 * 60 * 60 * 1000 - now) / 1000));
    return { ok: false, retryAfterSec };
  }
  userCreateDaily.stamps.push(now);
  return { ok: true, remaining: cap - userCreateDaily.stamps.length };
}
// r22 security-audit run-1 (confirmed high/medium): the remaining unthrottled
// compute surfaces get the same tier doctrine. All ENV-tunable, 0 disables.
const CONFIG_SID_WRITE_LIMIT_PER_CLIENT = envNum(process.env.CONFIG_SID_RATE_LIMIT_PER_CLIENT, 30);
const CONFIG_SID_WRITE_LIMIT_GLOBAL = envNum(process.env.CONFIG_SID_RATE_LIMIT_GLOBAL, 240);
const CONFIG_SID_READ_LIMIT_PER_CLIENT = envNum(process.env.CONFIG_SID_READ_RATE_LIMIT_PER_CLIENT, 60);
const CONFIG_SID_READ_LIMIT_GLOBAL = envNum(process.env.CONFIG_SID_READ_RATE_LIMIT_GLOBAL, 600);
const configSidWriteTier = [mkTier(CONFIG_SID_WRITE_LIMIT_GLOBAL, () => 'global', 'config-sid-write-global'), mkTier(CONFIG_SID_WRITE_LIMIT_PER_CLIENT, xffClientKey, 'config-sid-write-per-client')];
const configSidReadTier = [mkTier(CONFIG_SID_READ_LIMIT_GLOBAL, () => 'global', 'config-sid-read-global'), mkTier(CONFIG_SID_READ_LIMIT_PER_CLIENT, xffClientKey, 'config-sid-read-per-client')];
const FORMATTER_PREVIEW_LIMIT_PER_CLIENT = envNum(process.env.FORMATTER_PREVIEW_RATE_LIMIT_PER_CLIENT, 15);
const FORMATTER_PREVIEW_LIMIT_GLOBAL = envNum(process.env.FORMATTER_PREVIEW_RATE_LIMIT_GLOBAL, 60);
const formatterPreviewTier = [mkTier(FORMATTER_PREVIEW_LIMIT_GLOBAL, () => 'global', 'formatter-preview-global'), mkTier(FORMATTER_PREVIEW_LIMIT_PER_CLIENT, xffClientKey, 'formatter-preview-per-client')];
const STATUS_REFRESH_LIMIT_PER_CLIENT = envNum(process.env.STATUS_REFRESH_RATE_LIMIT_PER_CLIENT, 6);
const statusRefreshTier = mkTier(STATUS_REFRESH_LIMIT_PER_CLIENT, xffClientKey, 'status-refresh-per-client');
// Task 351 (user: "remove this server storage option completely from the
// account section"): the /api/storage/maintenance endpoint and its
// storageMaintTier rate limits were removed together with the Account tab's
// Server-storage card (the endpoint existed solely for that card's Run
// VACUUM button). Storage upkeep itself stays internal: the boot full pass
// and the 30-minute sweep pair (userStore.storageMaintenance) are unchanged,
// and /api/status keeps its read-only db block.
const SUBSURF_LIMIT_PER_CLIENT = envNum(process.env.SUBSURF_RATE_LIMIT_PER_CLIENT, 60);
const SUBSURF_LIMIT_GLOBAL = envNum(process.env.SUBSURF_RATE_LIMIT_GLOBAL, 300);
const UPLOADS_SERVE_LIMIT_PER_CLIENT = envNum(process.env.UPLOADS_SERVE_RATE_LIMIT_PER_CLIENT, 120);
console.log(`[PhoeniX] r22 rate limits: config-sid ${CONFIG_SID_WRITE_LIMIT_PER_CLIENT}w/${CONFIG_SID_READ_LIMIT_PER_CLIENT}r per client, formatter-preview ${FORMATTER_PREVIEW_LIMIT_PER_CLIENT}/min, status-refresh ${STATUS_REFRESH_LIMIT_PER_CLIENT}/min, subsurf ${SUBSURF_LIMIT_PER_CLIENT}/min pc + ${SUBSURF_LIMIT_GLOBAL} global, uploads-serve ${UPLOADS_SERVE_LIMIT_PER_CLIENT}/min`);
console.log(`[PhoeniX] r19 rate limits: account api ${ACCOUNT_LIMIT_PER_CLIENT}/min per client, ${ACCOUNT_LIMIT_GLOBAL}/min global; /api/user ${USER_CREATE_LIMIT_PER_CLIENT}/min per client, ${USER_CREATE_LIMIT_GLOBAL}/min global`);
console.log(`[PhoeniX] task335 rate limits: /api/user daily global cap ${USER_CREATE_DAILY_GLOBAL}/24h (0 disables); egress connect-guard ${String(process.env.EGRESS_CONNECT_GUARD || '1') === '0' ? 'OFF' : 'ON'}; subtitle fp anon-namespace armed`);
// r22 security-audit run-1 (confirmed medium: subtitles-surfaces-missing-rate-tiers):
// /stream carries global+per-client tiers; the subtitle surfaces — 8-provider
// search fan-out per /subtitles request, unbounded in-flight jobs per forged
// /subtitle-file ref — carried none. Same doctrine, mounted before the route
// definitions (prefix mounts never cross-match: '/subtitles' does not match
// '/subtitle-file').
if (SUBSURF_LIMIT_PER_CLIENT > 0 || SUBSURF_LIMIT_GLOBAL > 0) {
  app.use('/subtitle-file',
    mkTier(SUBSURF_LIMIT_GLOBAL, () => 'global', 'subtitle-file-global'),
    mkTier(SUBSURF_LIMIT_PER_CLIENT, xffClientKey, 'subtitle-file-per-client'));
  app.use('/subtitles',
    mkTier(SUBSURF_LIMIT_GLOBAL, () => 'global', 'subtitles-global'),
    mkTier(SUBSURF_LIMIT_PER_CLIENT, xffClientKey, 'subtitles-per-client'));
  console.log(`[PhoeniX] r22 mounts: /subtitles + /subtitle-file tiers armed`);
}

// ──────────── run-6 security-audit fix (confirmed medium: /dl untiered) ────────
// The play-time resolver is the heaviest unauthenticated surface in the code
// (hub re-walk ~10 fetches, videasy 2x18s scrape races
// to ~54s + a race that abandons-but-does-not-cancel engine work). The ares
// precedent gave a 12s race a scoped 30/min per-client tier — /dl gets the
// same doctrine. 30/min per client is ~30x the real player rate (one /dl per
// play); 300/min global caps the 0.1-CPU instance. ENV-tunable, 0 disables.
// Mounted BEFORE the /dl route registration (prefix-mount order matters).
const DL_LIMIT_PER_CLIENT = envNum(process.env.DL_RATE_LIMIT_PER_CLIENT, 30);
const DL_LIMIT_GLOBAL = envNum(process.env.DL_RATE_LIMIT_GLOBAL, 300);
if (DL_LIMIT_PER_CLIENT > 0 || DL_LIMIT_GLOBAL > 0) {
  app.use('/dl',
    mkTier(DL_LIMIT_GLOBAL, () => 'global', 'dl-global'),
    mkTier(DL_LIMIT_PER_CLIENT, xffClientKey, 'dl-per-client'));
  console.log(`[PhoeniX] run-6 rate limits: /dl ${DL_LIMIT_PER_CLIENT}/min per client, ${DL_LIMIT_GLOBAL}/min global`);
}

// ============== MANIFEST ==============
app.get('/manifest.json', (req, res) => {
  // Task 241: the manifest FETCH is the ADD/re-install gesture — stamp which
  // install (main account or config version) the app just (re)installed so a
  // plain login right after it can activate THAT version (the durable marker
  // may still name an older activation). Memory-only, never on the critical
  // path, mirrors the Task 232 install-hit stamping above.
  try {
    if (req.versionInstall) userStore.noteManifestHit(req.versionInstall.uuid, req.versionInstall.versionId);
    else if (req.accountUUID) userStore.noteManifestHit(req.accountUUID, userStore.HINT_MAIN);
  } catch { /* best-effort */ }
  // Task 195: .origin (never .href) — href carries a trailing slash which
  // birthed the https://host//public/logo.png class of dead URLs.
  const hostUrl = hostUrlFromReq(req).origin;
  // Task 130: STABLE MANIFEST (reference-style auto sync). The manifest used to
  // vary per config — the description carried a live config fingerprint and
  // the subtitles resource was toggled by subtitles_disabled. Every setting
  // change therefore produced a DIFFERENT manifest for the same install URL,
  // and when the player re-fetched it (revalidate / app open), Stremio saw a
  // changed manifest for an installed addon and offered "install the new
  // configuration" — exactly the re-install nag the store-based auto sync was
  // supposed to remove. The store (sync_id resolution) already applies every
  // change server-side; the manifest itself must be BYTE-STABLE so the
  // player never sees an "update" at all. Per-config behavior (subtitle
  // stripping, formats, sources) stays fully live via the store — only the
  // advertised manifest no longer changes. One-time consequence: existing
  // installs see a single "update available" after this deploy (stored
  // manifest ≠ new stable one); accepting it stores the stable manifest and
  // the prompt never appears again.
  const resources = [
    'stream',
    // Always advertised for stability (Task 130). Installs configured with
    // subtitles_disabled=on still get correct behavior — the /subtitles route
    // short-circuits to an empty list and the resolver strips per-card tracks;
    // the manifest just no longer mutates when the toggle flips.
    { name: 'subtitles', types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:'] },
  ];
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'public, max-age=600');
  const description = 'Stream movies, series and anime in HD.';
  // Task 231 (direct user order, superseding Task 230's one-identity alias):
  // config-version installs are SEPARATE addons — a stamped req.versionInstall
  // (set by versionInstallMiddleware after resolving the account's version
  // entry) advertises a distinct addon id `community.phoenix.addon.<versionId>`
  // and the version label as the display name, so Stremio/Nuvio keep the
  // version side by side with the main install instead of answering "That
  // addon is already installed". The id rides the version's STABLE id (not
  // its label slug), so renames never change addon identity; the label rename
  // only changes the advertised name (one honest manifest-update prompt per
  // rename). The main account install and every alias fallback keep the one
  // main identity below.
  const vi = req.versionInstall || null;
  const manifestId = vi ? `community.phoenix.addon.${vi.versionId}` : 'community.phoenix.addon';
  // Task 233 (user: "Don't show version 1.8.3 and aio/movies series. Only
  // show naming in PhoeniX aio like wise"): the Task 232 naming experiment
  // ("PhoeniX · <label>" + semver build metadata "1.8.3+movies-series") read
  // as clutter in Stremio/Nuvio — the app renders the manifest version under
  // the name, so the +suffix showed on every card. Version addons now read
  // exactly "PhoeniX <label>" with the PLAIN version string; the description
  // alone says what the addon runs. Rename keeps being the one honest
  // manifest update (Task 130 doctrine) — only the advertised name changes.
  const manifestName = vi && vi.label ? `${ADDON_NAME} ${vi.label}` : ADDON_NAME;
  // Task 232: version installs say WHAT they are (the version's own saved
  // settings, gear → main dashboard) instead of the generic description.
  const manifestDescription = vi && vi.label
    ? `Runs the "${vi.label}" saved settings of your ${ADDON_NAME} addon. The gear button opens your main ${ADDON_NAME} dashboard.`
    : description;
  const manifestVersion = VERSION;
  // Task 193/195: configURL advertisement — for ACCOUNT installs
  // (req.accountUUID set by segmentConfigMiddleware from the /stremio/<uuid>/
  // form, or by versionInstallMiddleware for version installs — Task 231)
  // the Configure (gear) button opens the dashboard at
  // /stremio/<uuid>/configure, which auto-opens the Load Saved Configuration
  // dialog with this install's UUID locked in and only the password asked
  // (same-to-same with the reference flow). Task 231: a version addon's gear
  // opens the MAIN account dashboard — the user's explicit contract ("gear
  // icon opens the main configuration ui with same main uuid login").
  // IMPORTANT (Task 233 reality check): addons installed BEFORE the Task 232
  // deploy carry the OLD plain configURL in their stored manifest — their
  // gear has no version identity until the app re-fetches the manifest (one
  // "update available") or the addon is removed and re-added from its card
  // link. No server-side bridge can recover the identity: the old URL simply
  // does not carry it. Generic installs keep the canonical dashboard.
  // Task 232 (user: "if i copy for movies and series and then make it activate
  // movies and series version config"): the version addon's gear link carries
  // ?version=<versionId>, and the dashboard auto-activates THAT version's
  // saved config after the main-UUID login — copy M&S → gear shows M&S
  // settings, copy AIO → AIO settings, each under the one main uuid.
  // Task 238: the link ALSO carries &label=<slug> — a version deleted and
  // re-created under the same name gets a NEW stable id, so an addon
  // installed before the re-create holds a DEAD ?version= id and its gear
  // silently degraded to the plain login restore (the "opened test, got aio"
  // report). The dashboard resolves id → label → param-as-label-slug; the
  // label rides along so the re-created version still matches by name.
  const configUuid = req.accountUUID || null;
  const labelSlug = vi && vi.label ? versionLabelSlugOf(vi.label) : '';
  const configVersionParam = vi && configUuid
    ? `?version=${encodeURIComponent(vi.versionId)}${labelSlug ? `&label=${encodeURIComponent(labelSlug)}` : ''}`
    : '';
  // Task 244: the PROTOCOL endpoint advertisement. The manifest never carried
  // a `url` field, so every client had to DERIVE the transport base from the
  // install URL — and Nuvio-class derivations vary (pop-last-segment, origin
  // fallbacks). Cinemeta and the protocol spec advertise `url` = the addon's
  // own endpoint; clients that honor it (exactly the class that broke:
  // origin-fallback derivers) now get the RIGHT base per install:
  //   • version install → /stremio/<uuid>-<versionId>  (the version's own base)
  //   • account install → /stremio/<uuid>
  //   • generic         → the site root (unchanged de-facto behavior)
  // Byte-stability (Task 130) holds: the field derives from the install URL
  // itself, never from config state — each install's manifest is stable
  // across re-fetches of that URL. One-time byte change → one honest
  // "update available" per install (same class as the Task 231 configURL).
  const manifestUrlField = vi && configUuid
    ? `${hostUrl}/stremio/${configUuid}-${vi.versionId}`
    : configUuid
      ? `${hostUrl}/stremio/${configUuid}`
      : hostUrl;
  res.json({
    id: manifestId,
    version: manifestVersion,
    name: manifestName,
    description: manifestDescription,
    // Task 244: the endpoint advertisement (see manifestUrlField above).
    url: manifestUrlField,
    // Task 476 (owner: "fix for logo it takes alot of times to show up in addon"): the
    // manifest logo URL is now STABLE across deploys — `?v=${VERSION}` re-busted
    // the phone's cached logo on EVERY push, so every Nuvio/Stremio client
    // re-downloaded the 42KB PNG after each release (measured: logo.png is
    // served cache-control immutable 7d — a stable URL means zero re-downloads
    // after the first install). LOGO_CACHE_V is bumped BY HAND only when
    // public/logo.png's bytes actually change.
    logo: `${hostUrl}/public/logo.png?v=${LOGO_CACHE_V}`,
    resources,
    types: ['movie', 'series'],
    idPrefixes: ['tt', 'tmdb:'],
    catalogs: [],
    // Task 98: the config schema — same key set the custom /configure UI
    // builds. Lets Stremio's native addon-configure work too, and marks the
    // addon configurable for configured installs.
    config: manifestConfigArray(),
    // Task 193: explicit configURL — with configurable:true and no configURL,
    // Stremio derives the configure location from the install URL itself
    // (manifest.json → configure). Task 195: for ACCOUNT installs that
    // derivation now lands on a UUID-scoped deep link — the Configure (gear)
    // button opens the dashboard at /stremio/<uuid>/configure, which
    // auto-opens the Load Saved Configuration dialog with this install's UUID
    // locked in and only the password asked (same-to-same with the reference
    // flow). Generic installs keep the canonical dashboard.
    configURL: configUuid
      ? `${hostUrl}/stremio/${configUuid}/configure${configVersionParam}`
      : `${hostUrl}/configure`,
    behaviorHints: { configurable: true, configurationRequired: false },
  });
});

// Task 245: the CONFIG IDENTITY that scopes the resolver's in-flight dedup.
// Store-backed installs (main account, config versions, embedded-with-sync)
// carry req.configSyncId — the sid IS the identity. Legacy embedded/query
// configs hash the normalized config so the same install still shares one
// flight while different configs never cross.
function configIdentityFor(req, normalizedConfig) {
  if (req.configSyncId) return `sync:${req.configSyncId}`;
  try {
    const keys = Object.keys(normalizedConfig || {}).sort();
    const stable = keys.map((k) => `${k}\u0000${String(normalizedConfig[k])}`).join('\u0001');
    return `cfg:${createHash('sha1').update(stable).digest('hex').slice(0, 20)}`;
  } catch { return 'cfg:unknown'; }
}

// ── Task 317: subtitle-config resilience for request forms that carry no
// usable identity ──
// Probe t317_form_probe (prod, 1.9.114) measured the failure class behind
// the user's img_5241/5242 report ("configured secondary language is not
// working no matter what i choose"): a /subtitles request that arrives
// without a segment, without a store hit and without subtitle query keys
// resolves primary=0/secondary=0/dual=0 — the engine then defaults to
// en-only and EVERY dashboard change stays invisible to that install, no
// matter how correct the engine is (the en+ko dual materialized fine when
// the same probe sent explicit params). Two gaps, two cures:
//   ① a request whose ONLY identity is ?sync_id=... never resolved the
//     store (segmentConfigMiddleware reads the PATH segment only) — look it
//     up now.
//   ② a request with NO subtitle configuration anywhere inherits the
//     SUBTITLE fields from the deployment's own most-recent account config
//     (the operator's dashboard state). Scoped strictly to sub_* keys —
//     source selection, qualities and formatters keep their own semantics
//     (the Task 168 fail-open handles those). On this personal deployment a
//     config-less request is the operator's own app speaking; "I configured
//     Korean in my dashboard" must mean the generic install serves Korean.
const SUB_CFG_KEYS = ['sub_langs_primary', 'sub_langs_secondary', 'sub_dual', 'sub_types',
  'sub_hi', 'sub_platform', 'sub_era', 'subtitles_disabled',
  'subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key',
  // Task 599 (owner: "even the ai translation subtitles are not showing any
  // single subtitles"): AI-translation config now rides the SAME owner-sync
  // the other subtitle settings use — before this, a config-less device that
  // resolved the operator's row (cfgSrc=owner-default) NEVER inherited the
  // tr_* keys (they were outside SUB_CFG_KEYS), so the Make {Lang} (AI)
  // picker entries could not mint for exactly the installs that fell back to
  // the owner defaults. Same key list normalizeConfig admits (addonConfig.cjs).
  'tr_enabled', 'tr_provider', 'tr_multi', 'tr_providers', 'tr_target_langs',
  'tr_learn_enabled', 'tr_learn_langs', 'tr_custom_url', 'tr_custom_model',
  'tr_gemini_api_key', 'tr_openai_api_key', 'tr_anthropic_api_key', 'tr_deepl_api_key',
  'tr_deepseek_api_key', 'tr_xai_api_key', 'tr_mistral_api_key', 'tr_openrouter_api_key',
  'tr_cloudflare_api_key', 'tr_custom_api_key',
  'tr_model_gemini', 'tr_model_openai', 'tr_model_anthropic', 'tr_model_deepseek',
  'tr_model_xai', 'tr_model_mistral', 'tr_model_openrouter', 'tr_model_cfworkers',
  'tr_model_custom', 'tr_model_googletranslate'];
// Task 318: deployment-level CREDENTIALS ride the same owner sync — the febbox
// ui token powers Aether/2Peckle/cinecat-FEB for the WHOLE deployment (the
// operator pastes it once in the dashboard; every install form inherits it).
// Kept separate from SUB_CFG_KEYS so hasSubtitleConfig() (the "does this
// request carry its own subtitle identity" gate) stays subtitle-scoped.
const DEPLOY_CRED_KEYS = ['febbox_ui_token'];
function hasSubtitleConfig(obj) {
  return !!obj && Object.keys(obj).some((k) => SUB_CFG_KEYS.includes(k));
}
function ownerSubtitleConfig() {
  try {
    const entries = configSync.listEntries() || [];
    // Task 423: substance keys — sub_era is the Task-285-r5 MARKER every
    // modern save emits, so counting it as "carries subtitle config" would
    // make every row qualify and the fallback below meaningless. Only the
    // fields that actually steer the subtitle engine count.
    const SUBSTANCE = ['sub_langs_primary', 'sub_langs_secondary', 'sub_dual', 'sub_types',
      'sub_hi', 'sub_platform', 'subtitles_disabled',
      'subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key',
      // Task 599: translation-only rows qualify too — a dashboard that saved
      // AI-translation settings (provider/key/targets) but no language lists
      // must still win the "most recent row WITH subtitle substance" pick,
      // or a fresh default save erases the translation config from the
      // fallback (the exact silent-erase class Task 423 measured).
      'tr_enabled', 'tr_provider', 'tr_target_langs',
      'tr_gemini_api_key', 'tr_openai_api_key', 'tr_anthropic_api_key', 'tr_deepl_api_key',
      'tr_deepseek_api_key', 'tr_xai_api_key', 'tr_mistral_api_key', 'tr_openrouter_api_key',
      'tr_cloudflare_api_key', 'tr_custom_api_key'];
    const carries = (cfg) => SUBSTANCE.some((k) => cfg[k] !== undefined && cfg[k] !== '');
    let best = null;
    let bestWithSubs = null;
    for (const entry of entries) {
      if (!entry || !isAccountSegmentSid(entry.sid)) continue;
      const cfg = entry.config;
      if (!cfg || typeof cfg !== 'object') continue;
      const at = Number(entry.updatedAt) || 0;
      if (!best || at > (Number(best.updatedAt) || 0)) best = entry;
      // Task 423 (user: "dual subtitles is not working … verify and fix"):
      // the most-recent row can carry ZERO subtitle settings — a fresh-boot
      // device (r30: no localStorage) saving an unrelated change overwrites
      // the row with defaults and silently erases the operator's saved
      // languages/dual (measured on prod: cfgSrc=none with the operator's
      // own belief "I configured en+ko+dual"). The inheritance source is the
      // most-recent row that still CARRIES subtitle settings, not the
      // most-recent row's empty fields — "I configured Korean in my
      // dashboard" must keep meaning the generic install serves Korean
      // (Task 318 doctrine). Falls back to the old most-recent behavior
      // when no row carries any subtitle settings.
      if (carries(cfg) && (!bestWithSubs || at > (Number(bestWithSubs.updatedAt) || 0))) bestWithSubs = entry;
    }
    return (bestWithSubs || best) ? (bestWithSubs || best).config : null;
  } catch { return null; }
}
function resolveSubtitleConfigFallback(req, rawAddonConfig) {
  let cfg = rawAddonConfig || {};
  let src = req.configSyncHit ? 'store' : (Object.keys(cfg).length ? 'query' : 'none');
  // ① query-borne sync_id → store lookup. Task 318: this no longer requires
  //    an otherwise-empty config — an install whose echo carries BOTH its own
  //    sid AND stale settings is STILL store-anchored (the sid is the install's
  //    identity; the store snapshot is its home; Task 133 semantics). This is
  //    the first half of "settings sync": a dashboard save to that sid reaches
  //    the install on its very next request instead of never.
  //    R14-01 (run-14, HIGH): the ACCOUNT segment (u<32hex>) is REFUSED here —
  //    it rides the PUBLIC install URL, so a query-borne account sid let any
  //    holder adopt the victim's ACCOUNT store config (provider API keys'
  //    quotas + source selection) on /stream, /subtitles, /debug/source —
  //    every other account door refuses isAccountSegmentSid; this branch was
  //    the one door without the refusal. Account-shaped sids resolve NOTHING
  //    through this path (the account's own installs keep riding the PATH
  //    segment middleware, which is the canonical install door by design).
  if (!req.configSyncHit && !req.configSyncId
    && typeof req.query.sync_id === 'string' && req.query.sync_id.trim()) {
    try {
      const sid = configSync.normaliseSid(req.query.sync_id.trim());
      if (sid && isAccountSegmentSid(sid)) {
        // r19b dead-route audit (Task 414): the refusal must strip the identity
        // too. Leaving cfg.sync_id in place let it ride the rest of the resolve
        // chain on the bare paths: rememberSubKeys(req.configSyncId ||
        // cfg.sync_id, cfg) seeded the QUERY's provider keys UNDER the victim's
        // account sid (keyVault.set overwrite — unit-proven), and ctx.subSyncId
        // / configIdentityFor partitioned subtitle-search + card caches under
        // the victim's namespace. "Resolve NOTHING" now means nothing: no
        // store lookup, no identity, no namespace.
        delete cfg.sync_id;
        src = 'account-sid-refused'; // R14-01: fail-closed, config-less
      } else {
        const stored = sid ? configSync.getConfig(sid) : null;
        if (stored && typeof stored === 'object') {
          cfg = { ...stored };
          req.configSyncId = sid;
          req.configSyncHit = true;
          src = 'query-sync-store';
        }
      }
    } catch { /* store-less → keep the query config */ }
  }
  // ② Task 318 (user: "make sure these settings and options also do sync"):
  //    every NON-store-scoped request form (query echo, config-less) syncs to
  //    the operator's CURRENT dashboard values — the dashboard is the live
  //    source of truth for subtitle prefs and deployment credentials. The old
  //    owner-DEFAULT fill (additive, absent-only) let a stale install-time
  //    query echo pin old subtitle languages forever: changing the dashboard
  //    never reached that install (the exact "no matter what i choose" class).
  //    Store-scoped requests keep Task 133/243 semantics untouched — a store
  //    snapshot IS a config's own home and is never overridden here.
  if (!req.configSyncHit) {
    const owner = ownerSubtitleConfig();
    if (owner) {
      let touched = 0;
      for (const k of [...SUB_CFG_KEYS, ...DEPLOY_CRED_KEYS]) {
        const ov = owner[k];
        if (ov === undefined || ov === '') continue;
        if (cfg[k] !== ov) { cfg[k] = ov; touched++; }
      }
      // The sid rides along too (only when the request carries NO identity of
      // its own): ref.k → tok→sid vault resolution then finds the owner's
      // keys at materialization exactly like a real account install does.
      if (!req.configSyncId && cfg.sync_id === undefined && typeof owner.sync_id === 'string' && owner.sync_id.trim()) {
        cfg.sync_id = owner.sync_id.trim();
      }
      if (touched) {
        src = src === 'none' ? 'owner-default' : `${src}+owner-sync`;
      }
    }
  }
  return { cfg, src };
}

// ============== STREAM ==============
app.get('/stream/:type/:id.json', async (req, res) => {
  // Task 632: foreground-pressure stamp — background probes (SourceMonitor)
  // yield while this client-facing resolve is in flight (playbackGate.beginFg
  // doctrine, the Task-54 law one layer up). Released on res close (any
  // exit, incl. early returns and client aborts). Covers every URL form
  // (plain, /stremio/<uuid>, segment, version) — they all land on this route.
  playbackGate.beginFg();
  res.on('close', () => playbackGate.endFg());
  const { type, id } = req.params;

  if (type !== 'movie' && type !== 'series') {
    return res.json({ streams: [] });
  }

  let parsedId;
  try {
    if (id.startsWith('tmdb:')) {
      parsedId = TmdbId.fromString(id.replace('tmdb:', ''));
    } else if (id.startsWith('tt')) {
      parsedId = ImdbId.fromString(id);
    } else {
      return res.status(400).json({ error: `Unsupported ID: ${id}` });
    }
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // Task 243: a version-sid store miss that no owner map could heal — the
  // version's saved snapshot is genuinely unreachable (deleted account,
  // pre-map version). Honest empties: NEVER the all-sources fail-open that
  // made a version addon serve the main config's movie sources.
  if (req.versionGhost) {
    return res.json({ streams: [] });
  }

  const ctx = {
    hostUrl: hostUrlFromReq(req),
    id: req.headers['x-request-id'] || '',
    ip: req.ip,
    config: { multi: 'on', en: 'on' },
  };

  // Task 98: configured installs carry their settings as query params
  // (Stremio appends every config key to every resource request) and/or as
  // the decoded /<segment>/ prefix (req.rawConfig).
  // Task 115: the SEGMENT now WINS over query params. The /<segment>/ URL is
  // what the custom configure UI generates — it is the single authoritative
  // config for a configured install. Query params, by contrast, are whatever
  // the client app last saved: Stremio/Nuvio echo their own stale snapshot
  // (and empty strings for untouched text fields) on EVERY request, which
  // previously overwrote the segment's formatter templates — the exact
  // "preview shows my format, Stremio/Nuvio show native cards" report.
  // Segment-wins also kills the stale non-empty echo class (e.g. a size
  // filter configured once in the client's native screen resurrecting after
  // the user reconfigures through the UI). Keys the segment does not define
  // still come from query (legacy Task-94 installs and future keys), and
  // query-only installs (no segment) behave exactly as before. The
  // normalized config rides ctx.addonConfig into the resolver; an empty
  // config is a no-op (legacy installs stay byte-identical).
  // Task 133: when the config-sync STORE resolved this install
  // (req.configSyncHit), the store snapshot is the ENTIRE config — query
  // params are ignored completely. The player echoes its install-time
  // schema snapshot (source_<every>=on for all 69 checkboxes) on every
  // request; letting any of that through would resurrect exactly the keys
  // a version switch dropped (the "sources don't turn off" bug).
  const rawAddonConfigBase = req.configSyncHit
    ? { ...(req.rawConfig || {}) }
    : { ...configFromQuery(req.query), ...(req.rawConfig || {}) };
  // Task 317: subtitle-config resilience (see resolveSubtitleConfigFallback).
  // Injects ONLY sub_* keys for request forms that carry no subtitle config
  // — source selection and every other setting keep their own semantics.
  const { cfg: rawAddonConfig, src: subCfgSrc } = resolveSubtitleConfigFallback(req, rawAddonConfigBase);
  const normalizedAddonConfig = normalizeConfig(rawAddonConfig, { allSourceIds: new Set(sources.map(s => s.id)) });
  ctx.addonConfig = normalizedAddonConfig;
  // Task 299: report this install's configured Load timeout to the source
  // monitor — the status page's SCHEDULED probe cap adopts it (max(35s,
  // configured)) so "Probe timed out" means "outside the user's own
  // patience", never a fixed 35s constant that contradicts the configured
  // value. Setter is a cheap value-guarded store; forced re-checks keep
  // their 15s cap (sweep-speed contract).
  if (normalizedAddonConfig.hasAny && normalizedAddonConfig.maxTimeoutSec != null) {
    noteConfiguredBudgetSec(normalizedAddonConfig.maxTimeoutSec);
  }
  // Task 285 r17.2: the subtitle engine's search fingerprint namespaces by
  // syncId — without this the /stream path searched under syncId '' while
  // the /subtitles route searched under the install's real id: TWO upstream
  // rounds for the same install (cold /stream rounds raced the fresh search
  // inside the bounded subs wait and shipped partial subtitle sets, exactly
  // the img_5173 class), and stream-materialized refs carried k:'' so keyed
  // installs could not resolve their keys. Both paths now share ONE fp.
  ctx.subSyncId = String(req.configSyncId || rawAddonConfig.sync_id || '');
  // Task 266: seed the subtitle key vault for THIS install id — the
  // /subtitle-file endpoint later resolves provider keys from here without
  // ever carrying them in track URLs.
  rememberSubKeys(req.configSyncId || rawAddonConfig.sync_id, rawAddonConfig);
  // Task 245: scope the resolver's in-flight dedup to THIS config identity.
  // Stremio requests the same title from EVERY installed addon at once
  // (main account + each config version); an identity-less dedup served the
  // first requester's card set to every other addon identity — versions
  // showed the main config's sources (CineWave etc.) while Diagnose, run
  // later in isolation, showed the correct version set.
  ctx.configIdentity = configIdentityFor(req, normalizedAddonConfig);
  // Task 74: feed the idle cache keeper (records hot titles; no-op when disabled)
  recordUserRequest(type, id);
  logger.log(`[${ADDON_NAME}] stream ${type} ${logSafe(id)}${req.query.sources ? ` (ignored sources= echo: ${logSafe(String(req.query.sources).slice(0, 40))})` : ''}${normalizedAddonConfig.hasAny ? ' (addon config: on)' : ''}${req.configSyncId ? ` (sync ${req.configSyncId}: ${req.configSyncMiss ? 'store miss → bootstrap' : 'store hit'})` : ''}`);

  // Task 94 (historical): source selection from the configure UI. Stremio
  // appends the addon config params to EVERY resource request — the Task-94
  // page emitted /stream/...?sources=id1,id2 and the player echoed that
  // install-day snapshot back on every request forever.
  // Task 98: the schema moved to source_<id>=on keys (the same-to-same UI's
  // current contract). Task 133: on store hits the sources= param is stale
  // client echo — the snapshot decides.
  // Task 289 (user report "only 4 streams from 2 sources", screenshot
  // img_5201): the legacy sources= param is now retired as a gate on ALL
  // requests. Measured reproduction: a stale Task-94-era install whose
  // player echoes sources=vixsrc,hindmovie produced EXACTLY the reported
  // 4-card payload (HindMovie 1080p/720p/480p + VixSrc 1080p) for
  // tt37287335 while the same prod round without the echo returns 120+
  // cards from 40+ sources — the echo froze those installs to their
  // install-day source set and no reconfiguration could widen it (the
  // current UI never generates sources= URLs, so there is nothing to keep
  // in precedence). Selection authority is unchanged: source_<id>=on keys
  // (store snapshot on a sync hit, else query echo) with the fail-open
  // default → full registry.
  let activeSources = sources;
  if (String(req.query.sources || "").trim()) {
    // Task 321 (security audit run-1, confirmed-low stream-log-control-char-injection):
    // request-derived values pass through logSafe() so %0A-class control
    // characters can never split a log record into attacker-chosen lines.
    logger.log(`[${ADDON_NAME}] legacy sources= echo ignored as a gate (Task 289): ${logSafe(String(req.query.sources).slice(0, 120))}`);
  }
  if (Array.isArray(normalizedAddonConfig.sourceIds)) {
    const wanted = new Set(normalizedAddonConfig.sourceIds);
    const filtered = sources.filter(s => wanted.has(s.id));
    if (filtered.length) activeSources = filtered;
  }
  // Task 657 — the SWR key's source universe is captured HERE, after the
  // config filter but BEFORE the churny per-round gates (r24 static-content
  // + monitor-down). MEASURED (prod 2026-12-04, Running Man S17E820): both
  // gates re-scope activeSources per round, the monitor-down set churns
  // under the continuous sweep (20 flagged down, flips as probes run), and
  // the old key (post-gate ids) therefore minted a NEW SWR key per flip —
  // measured live: R1 stored a 2-card entry (entries 3→4), R2's fresh
  // resolve stored ANOTHER (entries 4→5) — every orphaned key restarted the
  // loop at the R1 snapshot and the Task-647 "refresh #2+ returns MORE"
  // union law could never accumulate. The gates still scope THIS round's
  // work exactly as before (the Task-r24/473 laws are untouched) — only the
  // CACHE KEY stops churning: an entry keeps accumulating across verdict
  // flips, and the served cards are already bounded by the Task-647
  // URL-fresh filter + the Task-653 majority-stale degrade.
  const swrSourceUniverse = activeSources.map((s) => s.id).join(',');

  // r24 STATIC-CONTENT GATE (user order: "every source check with multiple
  // movies/series/animes to confirm some doesn't have same specific content,
  // before returning results"): the SourceMonitor fingerprints every probe's
  // result set; a source that returned the SAME result set for two DIFFERENT
  // probe titles is serving title-unrelated content (the measured Castle
  // class) and is removed from THIS round before any scrape runs. The flag
  // auto-clears the moment a later probe proves per-title variety again, so
  // a recovered source rejoins without a restart. In-memory read — zero I/O
  // on the hot path.
  {
    const monitorNow = getMonitorStatus();
    const staticIds = new Set(Object.values(monitorNow.providers || {}).filter(p => p && p.staticContent).map(p => p.id));
    if (staticIds.size) {
      const unflagged = activeSources.filter(s => !staticIds.has(s.id));
      if (unflagged.length && unflagged.length < activeSources.length) {
        logger.log(`[${ADDON_NAME}] static-content gate: skipping ${activeSources.length - unflagged.length} flagged source(s) this round (${[...staticIds].join(',')})`);
        activeSources = unflagged;
      }
    }
    // Task 480 r2 — MONITOR-DOWN GATE (the dead-source list, production-verified):
    // the monitor's own probe verdicts (5-min auto-probes + the live reload)
    // already prove which sources are DOWN (measured 2026-11-06: vidly, cineby,
    // kinoger, hdfilme, bollyflix, anisnatch, videasy, animotvslash,
    // persianstremio, animelover, vidy, anichan — every one an IP-level
    // upstream block, lastWorking=never). Re-scheduling them costs the round
    // 26-35s EACH in guaranteed failures (anisnatch 31s, bollyflix 34.9s,
    // persianstremio 26.2s — all past the ~28s hard-ship line), which is why
    // 7/7 measured production rounds shipped starved and the SWR cache could
    // never see a converged round. Sources the monitor says DOWN sit out THIS
    // round; recovery is automatic — the monitor's own probe cycle flips the
    // status and the next round re-admits the source (the Task-473 doctrine:
    // recovery auto-detected, no restart). Fail-open law identical to the
    // static gate: if EVERY selected source is down, the round runs anyway.
    // The skip rides BEFORE the SWR key so the cached-set keys always reflect
    // the true scheduled set. The /debug/stream diagnostic sweep is untouched
    // (its job is showing per-source truth INCLUDING the dead ones), and the
    // monitor keeps probing down sources for recovery.
    const downIds = new Set(Object.values(monitorNow.providers || {}).filter(p => p && p.status === 'down').map(p => p.id));
    if (downIds.size) {
      const alive = activeSources.filter(s => !downIds.has(s.id));
      if (alive.length && alive.length < activeSources.length) {
        logger.log(`[${ADDON_NAME}] monitor-down gate: skipping ${activeSources.length - alive.length} down source(s) this round (${[...downIds].join(',')})`);
        activeSources = alive;
      }
    }
  }

  // ── Task 480: SWR lookup — the final latency lever (owner-authorized) ──
  // Runs AFTER every cheap pre-resolve side effect (subtitle vault, hot-title
  // record, monitor static gate, source selection) so a stale-serve differs
  // from a resolve round ONLY in skipping streamResolver.resolve — the 30-40s
  // part. KEY LAW: install identity (Task-245 shape) + the sync store entry's
  // updatedAt (churned by every save → a config write mints new keys and old
  // entries age out — the Task-166 freshness hazard answered by construction)
  // + type + raw id + host (cards embed host-derived play URLs) + the CONFIG-
  // STABLE source universe (Task 657: the pre-gate set — the old post-gate
  // ids re-keyed on every monitor verdict flip and orphaned the accumulating
  // entry; see the swrSourceUniverse capture above the r24 gate).
  let swrSyncStamp = 0;
  if (req.configSyncId) {
    try { swrSyncStamp = (configSync.getEntry(req.configSyncId) || {}).updatedAt || 0; } catch { swrSyncStamp = 0; }
  }
  const swrKey = streamSwr.keyFor([
    VERSION, ctx.configIdentity || '', String(swrSyncStamp),
    type, id, hostUrlFromReq(req),
    swrSourceUniverse,
  ]);
  const swrHit = streamSwr.lookup(swrKey);
  // Task 647: serve ONLY URL-fresh material. lookup() drops cards past the
  // freshness bound (the owner law: "Don't keep cache cause some streams
  // expires after 2-5 min" — the Task-641 measured decay curve); an ALL-stale
  // hit degrades to a miss (swrHit === null here is indistinguishable from an
  // absent entry, so the check below is what gates the serve) and the live
  // resolve below re-mints everything. A partial hit serves the fresh subset
  // instantly while the single background revalidation EXTENDS the entry
  // (merge: true in both store sites below) — refresh #2+ returns MORE
  // streams than the previous round (the accumulated union), never the
  // frozen R1 snapshot.
  if (swrHit && Array.isArray(swrHit.serveStreams) && swrHit.serveStreams.length > 0) {
    // The background revalidation rides the exact same resolve + header law
    // as a foreground round (same semaphore, same Cache-Control decision), so
    // a refresh landing in the store is byte-law-identical to a real re-open.
    const swrRefresh = async () => {
      const rr = await streamResolver.resolve(ctx, activeSources, type, parsedId);
      const rStarved = rr.partial === true;
      const rMinTtlSec = Number.isFinite(rr.minTtlMs) ? rr.minTtlMs / 1000 : Infinity;
      const rMaxAge = Number.isFinite(rMinTtlSec) ? Math.max(10, Math.min(150, Math.floor(rMinTtlSec / 2))) : 150;
      let rCc;
      if (req.configSyncHit) {
        rCc = (rStarved || configSync.lastWriteAgeMs(req.configSyncId) < 90_000) ? 'no-store' : `public, max-age=${Math.min(rMaxAge, 45)}`;
      } else {
        rCc = rStarved ? 'no-store' : `public, max-age=${rMaxAge}`;
      }
      streamSwr.store(swrKey, { streams: rr.streams, ccHeader: rCc, maxAgeSec: rMaxAge, staleOnly: rStarved, merge: true });
    };
    logger.log(`[${ADDON_NAME}] swr ${swrHit.kind} ${type} ${logSafe(id)} → ${swrHit.serveStreams.length}/${swrHit.streams.length} url-fresh streams (age ${Math.round(swrHit.ageMs / 1000)}s${swrHit.kind === 'stale' ? ', extending in background' : ''})`);
    res.setHeader('Cache-Control', swrHit.ccHeader);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    streamSwr.noteServe(swrKey, swrRefresh);
    // Task 652: the cached cards carry subtitle track URLs minted by an
    // earlier boot — re-stamp dead capability tokens before the player sees
    // them (the engine-side restamp covers fresh resolves; this covers the
    // instant-serve path).
    return res.json({ streams: restampStreamSubTracks(swrHit.serveStreams, req.configSyncId, hostUrlFromReq(req)) });
  }

  try {
    const startTime = Date.now();
    let streams;
    // Task 667 — FRANCHISE-AS-SERIES (owner: Rush Hour S1E1 from a franchise
    // catalogue shows "2 OF 2 STREAMS" and refresh-freezes): franchise
    // catalogues serve MOVIES as series S1E1 items, so the player requests
    // series/tt0120812:1:1 for a movie. Measured on prod 1.9.487 (2026-12-11):
    // the series pipeline cannot match a movie id — the embed lanes map the
    // tt through TMDB /find (movie namespace: 2109 = Rush Hour 1998) and then
    // query SERIES endpoints with it, minting WRONG-SHOW cards ("Bailando por
    // un Sueño" / a Tamil show) that also poison the SWR union (merge law);
    // the round ships wave-0 only (2 cards) and the SWR refresh loop
    // (refreshDeduped 3 of 4) re-mints the same wrong pair on every refresh.
    // The SAME id as a real movie request returns 64 correct cards from the
    // full pipeline in budget. DETECTION: TMDB /find is the authoritative
    // namespace map (Task 178: tv_results first, then movie_results; Task 491
    // records isTv) — an IMDb id maps to exactly ONE TMDB namespace, so
    // isTv === false is definitive for movies. The probe reuses
    // getTmdbIdFromImdbId's own caches + in-flight dedup (the embed lanes'
    // identical /find calls dedup into it — net-new cost ≈ 0), rides under a
    // 5s cap, and fails OPEN: NotFound/error/timeout/legacy-row (isTv
    // undefined) → the series pipeline runs exactly as before. A REAL series
    // tt can never satisfy isTv === false (TMDB namespace exclusivity), so
    // genuine series rounds are untouched. The movie branch runs the SAME
    // resolver with the SAME sources for the bare tt (episode stripped): the
    // response is the full movie card set (correct content, every source),
    // and the SWR entry under THIS request's own type+id key converges to it
    // through the existing merge law — refresh #2+ returns MORE, the
    // Task-647 law, now on the franchise class too.
    let effType = type;
    let effParsedId = parsedId;
    if (type === 'series' && parsedId && /^tt\d+$/i.test(String(parsedId.id || ''))) {
      try {
        const probeP = import('./utils/tmdb.js').then(({ getTmdbIdFromImdbId }) =>
          getTmdbIdFromImdbId(fetcher, { hostUrl: hostUrlFromReq(req) }, { id: String(parsedId.id), season: parsedId.season, episode: parsedId.episode })
        );
        const probe = await Promise.race([
          probeP.catch(() => null),
          new Promise((r) => { const t = setTimeout(() => r(null), 5000); if (typeof t.unref === 'function') t.unref(); }),
        ]);
        if (probe && probe.isTv === false && probe.id != null) {
          effType = 'movie';
          effParsedId = ImdbId.fromString(String(parsedId.id));
          logger.log(`[${ADDON_NAME}] franchise-as-series: ${logSafe(id)} → ${parsedId.id} is a movie (tmdb ${probe.id}) — running the movie pipeline`);
        }
      } catch { /* fail open: series pipeline unchanged */ }
    }
    const resolveResult = await streamResolver.resolve(ctx, activeSources, effType, effParsedId);
    streams = resolveResult.streams;
    const duration = Date.now() - startTime;
    logger.log(`[${ADDON_NAME}] ${type} ${logSafe(id)} → ${streams.length} streams in ${duration}ms`);
    // Starved-response cache hint: when a response carries fewer streams than
    // the resolver had sources available, the request almost certainly hit the
    // global deadline before slow sources finished (cold start, free-tier CPU
    // spike, upstream latency). Caching that starved result for 5 minutes
    // (previous behavior) locked the user out of the full set — by the time a
    // retry arrived, the per-source caches were warm but the app kept showing
    // the cached starved response.
    // Task 69: partial responses are now NOT cached at all (no-store) —
    // the 30s HTTP cache served the SAME starved set to refreshes arriving
    // within its window, directly producing the "refresh shows the same few
    // streams" loop. Every refresh must reach the resolver so it picks up the
    // background-warmed per-source caches. Fully populated responses keep the
    // 5-minute TTL (byte-identical behavior for the converged case). The
    // decision uses the resolver's own partial flag (allSettled=false →
    // no-store): a fully-settled movie response routinely carries fewer cards
    // than the 72-source registry (20+ anime sources skipped by Task 69), so
    // the old `streams.length < sources.length` heuristic wrongly no-stored
    // converged responses.
    // Task 245: the flag comes from the PER-RESOLVE result now (the instance
    // field races under concurrent resolves of different configs).
    const starved = resolveResult.partial === true;
    // Task 76: cap raised from 60s into the 2-3min range — 150s (2.5min,
    // midpoint). Worst-case URL age at play = ttl+2.5min (≈5.5min for the 3min
    // families, still around the measured movielinkbd rotation edge); re-opens
    // within the window are served instantly by the client without a server
    // round. Partial responses stay no-store (Task 69) — every refresh reaches
    // the resolver.
    // Task 143: the cap now SHRINKS to the fastest-expiring source that
    // actually delivered cards (atlantic 60s payloads → 30s, anikage 3min
    // tokens → 90s): a fixed 150s window served payload-expired cards for
    // "browse 60s then play" users — the reported "Atlantic shows an error".
    // Task 245: use the PER-RESOLVE returned minTtlMs — the instance field
    // races when two configs resolve concurrently (a slower second resolve
    // could stamp this response's Cache-Control with its own TTL).
    const minTtlSec = Number.isFinite(resolveResult.minTtlMs)
      ? resolveResult.minTtlMs / 1000 : Infinity;
    let maxAgeSec = Number.isFinite(minTtlSec)
      ? Math.max(10, Math.min(150, Math.floor(minTtlSec / 2)))
      : 150;
    // Task 166: SETTINGS-SYNC FRESHNESS. Sync-enabled installs resolve their
    // config from the STORE under a fixed URL (the segment never changes), so
    // a settings change cannot invalidate the player's URL-keyed cache — the
    // app would keep serving the pre-change response for up to the full TTL,
    // which reads as "the configure UI doesn't sync without reinstall".
    // Two levers, both only on the sync-hit path:
    //   • a just-written store entry (<90s) answers no-store — the window in
    //     which the user changes a setting and immediately tests it always
    //     re-fetches, so the new setting is seen on the very next open;
    //   • otherwise the public TTL is capped at 45s for sync installs (the
    //     150s ceiling would leave stale behavior for minutes after edits),
    //     EXCEPT when the run was starved (partial results) — the pre-existing
    //     starved guard keeps answering no-store there.
    // Non-sync installs (legacy segments, query-only) keep the exact old TTLs.
    if (req.configSyncHit) {
      if (starved || configSync.lastWriteAgeMs(req.configSyncId) < 90_000) {
        res.setHeader('Cache-Control', 'no-store');
      } else {
        maxAgeSec = Math.min(maxAgeSec, 45);
        res.setHeader('Cache-Control', `public, max-age=${maxAgeSec}`);
      }
    } else {
      res.setHeader('Cache-Control', starved ? 'no-store' : `public, max-age=${maxAgeSec}`);
    }
    const swrCc = res.getHeader('Cache-Control');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json({ streams });
    // Task 480: converged non-empty rounds feed the SWR cache for the next
    // re-open — stored OFF the response path (setImmediate) so the byte-count
    // serialization never rides the wall time. The module itself refuses the
    // no-store/starved/empty classes; this call is fire-and-forget by design.
    // Task 641: starved rounds WITH CARDS now store as stale-only material —
    // the entry never serves fresh (the client header stays no-store, the
    // Task-69 client law intact) but the NEXT refresh serves it instantly and
    // one bounded background revalidation converges it. The measured refresh
    // loop (R1 fewer → R2 timeout → R3 few sources → R4 timeout) had no
    // instant answer because nothing was ever stored (swr hits 0,
    // skippedNoStore 142/161 on prod 1.9.460). Just-saved-config no-store
    // rounds (starved=false) are still refused by the module's admission law.
    setImmediate(() => {
      try { streamSwr.store(swrKey, { streams, ccHeader: swrCc, maxAgeSec, staleOnly: starved, merge: true }); } catch { }
    });
  } catch (err) {
    // Task 285 r16: the message-only log left "Stream error: host is not
    // defined" (a resolve-path ReferenceError) undiagnosable — the whole
    // response degraded to honest-empty while cards were mid-flight. The
    // stack names the throw site; never log request payloads.
    // Task 321: the process-wide resolve semaphore (STREAM_RESOLVE_MAX_
    // CONCURRENT) answers 429 + Retry-After when the bounded queue overflows —
    // players render non-200 as "no streams", identical UX to honest-empty,
    // but the caller is told to retry instead of silently caching an empty.
    if (err && err.statusCode === 429) {
      // Task 572: rapid player refreshes during a long sweep used to read as
      // "no streams" (the app renders any non-200 as its empty state) even
      // when a CONVERGED answer for this exact key existed minutes ago —
      // the owner's "refreshed 4-5 times, not a single stream" class (the
      // first refresh holds a sweep slot ~10-35s; the next ones queue past
      // the 10s bounded wait and 429). Serve the SWR last-known-good for
      // THIS key when present (the store only ever holds converged,
      // non-empty, public responses — Task 480 admission law); the honest
      // 429 stays for genuinely cold keys. No noteServe — a busy response
      // must not schedule another resolve on top of the one holding the
      // slot; the player's own retry does that.
      let busyHit = null;
      try { busyHit = streamSwr.lookup(swrKey); } catch { busyHit = null; }
      // Task 647: the last-known-good is URL-FRESH-filtered too — under
      // contention the same decay law applies, and an all-stale entry must
      // NOT answer with dead direct-URLs (the honest 429 below wins there).
      if (busyHit && Array.isArray(busyHit.serveStreams) && busyHit.serveStreams.length > 0) {
        logger.log(`[${ADDON_NAME}] busy 429 → swr last-known-good ${type} ${logSafe(id)} → ${busyHit.serveStreams.length}/${busyHit.streams.length} url-fresh streams (age ${Math.round(busyHit.ageMs / 1000)}s)`);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        // Task 652: same restamp law as the SWR instant-serve above.
        return res.json({ streams: restampStreamSubTracks(busyHit.serveStreams, req.configSyncId, hostUrlFromReq(req)) });
      }
      res.status(429);
      res.setHeader('Retry-After', String(err.retryAfter || 10));
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ streams: [], error: 'busy' });
    }
    logger.error(`[${ADDON_NAME}] Stream error: ${err.message}\n${err.stack || '(no stack)'}`);
    res.json({ streams: [] });
  }
});

// ============== EXTRACT (lazy extraction) ==============
// Task 321 (security audit run-1, confirmed-medium extract-subfix-relay-no-rate-tier):
// this route performs a SERVER-SIDE extractor fetch chain on a caller-supplied
// URL — unauthenticated compute that predates the run-5/run-6 tier doctrine and
// never received a tier (verified: no 429/RateLimit headers). Same shape as
// /api/proxy-config's mount: per-client + global, ENV-tunable, 0 disables.
app.get('/extract',
  mkTier(envNum(process.env.EXTRACT_RATE_LIMIT_GLOBAL, 120), () => 'global', 'extract-global'),
  mkTier(envNum(process.env.EXTRACT_RATE_LIMIT_PER_CLIENT, 30), xffClientKey, 'extract-per-client'),
  async (req, res) => {
  const rawUrl = req.query.url;
  const rawIndex = req.query.index;

  if (!rawUrl || !rawIndex) {
    return res.status(400).json({ error: 'Missing url or index parameter' });
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid url parameter' });
  }
  // r22 security-audit run-1 (confirmed medium: extract-entry-no-egress-guard):
  // /extract was the ONLY relay without the entry egress check (/proxy,
  // /range-proxy, /subfix and /debug/rawfetch all validate). Keyword-host
  // extractors + attacker page-derived URLs could drive server-side fetches
  // at private space with a reachability oracle. Pure check (no DNS), the
  // same policy shape as every sibling relay's entry guard.
  if (!isPublicHttpUrl(url)) {
    return res.status(400).json({ error: 'Blocked: URL host is not a public address.' });
  }
  // Task 321 (run-1 needs_validation extract-entry-no-assertPublicDns-parity):
  // the sibling relays ALSO run the DNS re-check at entry — restore the parity
  // (rules.md egress doctrine: entry isPublicHttpUrl + assertPublicDns on every
  // fetch sink). Cheap (one cached-ish lookup) and fail-closed.
  try {
    await assertPublicDns(url.hostname);
  } catch {
    return res.status(400).json({ error: 'Blocked: URL host resolves to a private address.' });
  }

  const index = parseInt(rawIndex);
  if (isNaN(index)) {
    return res.status(400).json({ error: 'Invalid index parameter' });
  }

  const ctx = {
    hostUrl: hostUrlFromReq(req),
    id: req.headers['x-request-id'] || '',
    ip: req.ip,
    config: {},
  };

  logger.log(`[${ADDON_NAME}] extract index ${index} of ${url.href}`);

  try {
    const urlResults = await extractorRegistry.handle(ctx, url);
    const urlResult = urlResults[index];

    if (!urlResult || urlResult.error) {
      return res.status(503).send('Service Unavailable');
    }

    // run-5 security-audit hardening: the entry URL is isPublicHttpUrl-guarded
    // (L1677) but the page-derived redirect target was relayed unvalidated —
    // re-apply the same policy so a poisoned extractor result cannot 302 the
    // victim's browser at a private/internal target.
    // run-7 fix (functional, measured fail-closed): isPublicHttpUrl requires a
    // URL object (.protocol/.hostname) — url.href is a STRING, so this guard
    // refused EVERY successful extraction with 502 Bad target. Parse once.
    let redirectTarget = null;
    try { redirectTarget = urlResult.url instanceof URL ? urlResult.url : new URL(String(urlResult.url)); } catch { redirectTarget = null; }
    if (!redirectTarget || !isPublicHttpUrl(redirectTarget)) {
      logger.log(`[${ADDON_NAME}] extract: refusing non-public redirect target`);
      return res.status(502).send('Bad target');
    }

    res.redirect(redirectTarget.href);
  } catch (err) {
    logger.error(`[${ADDON_NAME}] Extract error: ${err.message}`);
    res.status(504).send('Gateway Timeout');
  }
});

// ============== PLAY-TIME RESOLVER (Task 150) ==============
// Stable card endpoint for short-lived-token sources (4khdhub-family
// hubcloud finals, videasy; stellar REMOVED 2026-10 — user request). Cards carry /dl/<base64url payload>
// INSTEAD of the expiring upstream URL; at play time the payload is
// re-resolved fresh and the player is 302'd to a brand-new direct URL or
// to our /proxy (when the m3u8 tree needs Referer/Origin header injection
// — iOS players never send custom headers, Task 60 precedent). This kills
// the measured "list → play delay = [ffmpeg] HTTP error 403" class: no
// matter how long Stremio caches the stream list client-side, the token
// used at play is always seconds old.
// Security: payloads decode to a whitelisted resolver key; the hub walker
// only accepts hubcloud.*/drive/<id> LINK SHAPES at entry, and EVERY fetch
// inside the resolver (playtimeResolve.js) rides the shared egress policy
// (isPublicHttpUrl URL-object + assertPublicDns before any socket,
// assertPublicFinalHop after every followed redirect) — the run-5
// isPublicHttpUrl discipline on /extract, extended per-hop by run-6. The
// route's own final-302 check below re-verifies the RESULT target, and the
// route is tier-limited (run-6: DL_RATE_LIMIT_*). the videasy resolver only calls
// our own scrapers with numeric ids. Everything timeout-bounded. no-store:
// the 302 target is fresh by construction.
app.get('/dl/:payload', async (req, res) => {
  const { payload } = req.params;
  let parsed;
  try {
    parsed = decodeDl(payload);
  } catch (e) {
    return res.status(400).send('Bad /dl payload');
  }
  const hostUrl = hostUrlFromReq(req);
  const t0 = Date.now();
  try {
    const { location } = await resolveDl(parsed, { hostUrl });
    // run-5 hardening parity: never relay a non-public redirect target
    // (poisoned upstream result must not 302 the player at an internal host).
    // isPublicHttpUrl takes a URL OBJECT — parse before testing (a string
    // arg has no .protocol and would fail-closed every resolve).
    let locUrl = null;
    try { locUrl = new URL(location); } catch { }
    if (!locUrl || !isPublicHttpUrl(locUrl)) {
      // R14-18 (run-14 wave 4): request-derived values pass the Task-321
      // logSafe C0 sanitizer — the payload's r is caller-minted and unsigned,
      // so a raw LF could split/forge operator log lines (the /stream sites
      // have had this bar since Task 321).
      logger.log(`[${ADDON_NAME}] dl: refusing non-public redirect target (${logSafe(parsed.r)})`);
      return res.status(502).send('Bad target');
    }
    logger.log(`[dl] ${logSafe(parsed.r)} resolved in ${Date.now() - t0}ms`);
    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');
    return res.redirect(302, location);
  } catch (err) {
    logger.error(`[dl] ${logSafe(parsed.r)} resolve failed in ${Date.now() - t0}ms: ${logSafe(err.message)}`);
    // Task 649: the wall/failed resolve answers HONESTLY and CHEAPLY — the
    // Retry-After hint lets players (and /proxy's own retry machinery) retry
    // within seconds instead of holding the "Starting stream..." spinner;
    // the Task-649 positive cache usually serves the retry instantly.
    res.set('Retry-After', '2');
    // run-6 fix (confirmed low, reflected-XSS class): the 502 body is FIXED
    // text/plain — no attacker-controlled string (the old body interpolated
    // err.message, and "unknown resolver <r>" carried the payload's r
    // verbatim) and no text/html content-type on a CSP-less route.
    return res.status(502).type('text/plain').send('Resolve failed');
  }
});

// ============== GOTAKU (Task 448 — addon-served encrypted anime tree) ======
// gotaku.to's whole delivery tree is encrypted for its own player (AES-GCM
// playlists + AES-CTR segment heads — measured in-page, reproduced offline,
// evidence in src/nuvio/gotaku.cjs). There is NO direct-playable upstream
// URL, so these routes SERVE the tree themselves:
//   /gotaku/hls/<payload>  master|variant playlists — fetched from the CDN,
//                          GCM-decrypted, child URLs rewritten onto these
//                          same routes (signed payloads)
//   /gotaku/seg/<payload>  segments — fetched, first 8192 bytes de-obfuscated
//                          (counter = SHA-256(fname)[0:8] || zeros), served
//                          as clean TS
// Payloads are HMAC-signed in src/nuvio/gotaku.cjs (encodePayload/decode-
// Payload) — third parties cannot mint an open relay, and every upstream
// fetch rides the guardedBuffer egress chain. The upstream host set is
// re-validated against the live session's source+fallbacks (defense in
// depth). Sessions re-resolve inside a 90s single-flight window, so a
// signature never rides a stale upstream session.
let _gotakuPromise = null;
async function gotakuProvider() {
  if (!_gotakuPromise) _gotakuPromise = import('./nuvio/gotaku.cjs');
  return _gotakuPromise;
}

app.get('/gotaku/hls/:payload', async (req, res) => {
  // Task 54 posture: mark playback traffic.
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  try {
    const gk = await gotakuProvider();
    let p;
    try { p = gk.decodePayload(req.params.payload); }
    catch { return res.status(403).type('text/plain').send('Bad gotaku payload signature'); }
    if (p.k !== 'master' && p.k !== 'variant') return res.status(400).type('text/plain').send('Bad gotaku payload kind');
    const session = await gk.getSession(p.e, p.t);
    const allowed = new Set([new URL(session.cfg.source).hostname, ...(session.cfg.fallbacks || []).map((f) => { try { return new URL(f).hostname; } catch { return null; } })].filter(Boolean));

    let text;
    if (p.k === 'master') {
      text = await gk.fetchBlobText(session.cfg.source, session.plKey);
      if (!text.includes('#EXTM3U')) return res.status(502).type('text/plain').send('Upstream master did not decrypt to HLS');
    } else {
      let host = null;
      try { host = new URL(p.u).hostname; } catch { return res.status(400).type('text/plain').send('Bad variant url'); }
      if (!allowed.has(host)) return res.status(403).type('text/plain').send('Variant host outside session allowlist');
      text = await gk.fetchBlobText(p.u, session.plKey);
      if (!text.includes('#EXTM3U')) return res.status(502).type('text/plain').send('Upstream variant did not decrypt to HLS');
    }
    // Rewrite child lines onto this addon's own signed routes.
    const host = hostUrlFromReq(req);
    const childKind = p.k === 'master' ? 'variant' : 'seg';
    const childPath = childKind === 'seg' ? '/gotaku/seg/' : '/gotaku/hls/';
    const rewritten = text.split('\n').map((line) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      try {
        const child = new URL(t, p.k === 'master' ? session.cfg.source : p.u).href;
        try { if (!allowed.has(new URL(child).hostname)) return line; } catch { return line; }
        return new URL(`${childPath}${gk.encodePayload({ e: p.e, t: p.t, k: childKind, u: child })}`, host).href;
      } catch { return line; }
    }).join('\n');
    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');
    return res.send(rewritten);
  } catch (e) {
    logger.error(`[gotaku] hls route failed: ${String(e?.message || e).slice(0, 120)}`);
    return res.status(502).type('text/plain').send('Gotaku resolve failed');
  }
});

app.get('/gotaku/seg/:payload', async (req, res) => {
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  try {
    const gk = await gotakuProvider();
    let p;
    try { p = gk.decodePayload(req.params.payload); }
    catch { return res.status(403).type('text/plain').send('Bad gotaku payload signature'); }
    if (p.k !== 'seg' || typeof p.u !== 'string') return res.status(400).type('text/plain').send('Bad gotaku payload kind');

    let host = null;
    try { host = new URL(p.u).hostname; } catch { return res.status(400).type('text/plain').send('Bad segment url'); }

    const serve = (session, buf) => {
      const fname = (p.u.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
      const out = gk.deobfSegmentWithFname(buf, session.cfg.keySeed, fname);
      const range = String(req.headers.range || '');
      res.set('Content-Type', 'video/mp2t');
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Cache-Control', 'public, max-age=300');
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (m) {
        const start = parseInt(m[1], 10);
        const end = m[2] ? Math.min(parseInt(m[2], 10), out.length - 1) : out.length - 1;
        if (Number.isFinite(start) && start <= end) {
          res.status(206);
          res.set('Content-Range', `bytes ${start}-${end}/${out.length}`);
          return res.end(out.subarray(start, end + 1));
        }
      }
      return res.end(out);
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      const session = await gk.getSession(p.e, p.t, { force: attempt > 0 });
      const allowed = new Set([new URL(session.cfg.source).hostname, ...(session.cfg.fallbacks || []).map((f) => { try { return new URL(f).hostname; } catch { return null; } })].filter(Boolean));
      if (!allowed.has(host)) return res.status(403).type('text/plain').send('Segment host outside session allowlist');
      const buf = await gk.fetchSegmentBuffer(p.u);
      if (buf.status !== 200 || !buf.buf.length) return res.status(502).type('text/plain').send(`Upstream segment ${buf.status}`);
      const fname = (p.u.split('/').pop() || '').replace(/\.[a-z0-9]+$/i, '');
      const deobf = gk.deobfSegmentWithFname(buf.buf, session.cfg.keySeed, fname);
      if (gk.looksLikeTs(deobf) || attempt === 1) return serve(session, buf.buf);
      // keySeed rotated under us — one forced re-resolve, then honest failure
    }
    return res.status(502).type('text/plain').send('Gotaku segment resolve failed');
  } catch (e) {
    logger.error(`[gotaku] seg route failed: ${String(e?.message || e).slice(0, 120)}`);
    return res.status(502).type('text/plain').send('Gotaku segment failed');
  }
});

// ============== DASH→HLS BRIDGE (Task 495 — Chione/Lyra dub lanes) ==========
// Task 494 measured the bz bundle's Chione/Lyra tracks as DASH .mpd —
// "unplayable through the addon's HLS player pipeline". Task 495 re-measured
// those manifests (scripts/task495_*.py): NO DRM, type="static", one Period,
// fixed 5s SegmentTemplate with $Number%05d$ addressing, CMAF fMP4 segments
// (init "ftyp", fragments "styp") answering 206+Range HEADERLESS — the
// bridgable subset. These routes SERVE an HLS tree generated from the MPD
// (src/nuvio/dashbridge.cjs: parse → signed token → master/media/seg):
//   /dashbridge/master/<tok>            HLS master (ladder + audio group)
//   /dashbridge/media/<tok>?k=<repId>   media playlist (EXT-X-MAP + N segs)
//   /dashbridge/seg/<tok>?k=<repId>&n=<num>   upstream fMP4 byte relay
// The token = gotaku-law HMAC payload carrying ONLY the plan-cache ref; the
// plan (parsed templates + ladder) lives server-side (45min TTL, FIFO 64) and
// EVERY upstream fetch re-validates the measured host family
// (hakunaymatata.com / hls.lol — the schooling.cfd hm-decoy MPDs measured
// this task are refused there AND at parse time). n=0 → EXT-X-MAP init; the
// client's Range rides upstream and 206/Content-Range pass through (seeks).
let _dashPromise = null;
async function dashBridgeProvider() {
  if (!_dashPromise) _dashPromise = import('./nuvio/dashbridge.cjs');
  return _dashPromise;
}

app.get('/dashbridge/master/:tok', async (req, res) => {
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  try {
    const db = await dashBridgeProvider();
    let p;
    try { p = db.decodePayload(req.params.tok); } catch { return res.status(403).type('text/plain').send('Bad dashbridge payload signature'); }
    const plan = db.takeDashPlan(p.r);
    if (!plan) return res.status(404).type('text/plain').send('Dash plan expired — re-open the stream');
    const host = hostUrlFromReq(req);
    const mk = (kind, repId) => new URL(`/dashbridge/media/${encodeURIComponent(req.params.tok)}?k=${encodeURIComponent(repId)}`, host).href;
    const body = db.buildDashMaster(plan, mk);
    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');
    return res.send(body);
  } catch (e) {
    logger.error(`[dashbridge] master failed: ${String(e?.message || e).slice(0, 120)}`);
    return res.status(502).type('text/plain').send('Dash bridge failed');
  }
});

app.get('/dashbridge/media/:tok', async (req, res) => {
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  try {
    const db = await dashBridgeProvider();
    let p;
    try { p = db.decodePayload(req.params.tok); } catch { return res.status(403).type('text/plain').send('Bad dashbridge payload signature'); }
    const plan = db.takeDashPlan(p.r);
    if (!plan) return res.status(404).type('text/plain').send('Dash plan expired — re-open the stream');
    const repId = String(req.query.k || '');
    if (!db.dashUpstreamUrl(plan, repId, 0)) return res.status(400).type('text/plain').send('Unknown representation');
    const host = hostUrlFromReq(req);
    const mk = (kind, r, n) => new URL(`/dashbridge/seg/${encodeURIComponent(req.params.tok)}?k=${encodeURIComponent(r)}&n=${n}`, host).href;
    const body = db.buildDashMedia(plan, repId, mk);
    if (!body) return res.status(400).type('text/plain').send('Unknown representation');
    res.set('Content-Type', 'application/vnd.apple.mpegurl');
    res.set('Cache-Control', 'no-store');
    res.set('Access-Control-Allow-Origin', '*');
    return res.send(body);
  } catch (e) {
    logger.error(`[dashbridge] media failed: ${String(e?.message || e).slice(0, 120)}`);
    return res.status(502).type('text/plain').send('Dash bridge failed');
  }
});

app.get('/dashbridge/seg/:tok', async (req, res) => {
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  try {
    const db = await dashBridgeProvider();
    let p;
    try { p = db.decodePayload(req.params.tok); } catch { return res.status(403).type('text/plain').send('Bad dashbridge payload signature'); }
    const plan = db.takeDashPlan(p.r);
    if (!plan) return res.status(404).type('text/plain').send('Dash plan expired — re-open the stream');
    const repId = String(req.query.k || '');
    const num = parseInt(String(req.query.n || '0'), 10) || 0;
    const url = db.dashUpstreamUrl(plan, repId, num);
    if (!url) return res.status(400).type('text/plain').send('Unknown segment');
    const range = String(req.headers.range || '');
    const r = await db.dashFetchBuffer(url, { range, headers: { Origin: 'https://atlantic.bz', Referer: 'https://atlantic.bz/' } });
    if (r.blocked) return res.status(403).type('text/plain').send('Segment host refused');
    if (r.status >= 400) {
      // Task 495-r2: honest relay — 416/403/404 are REAL upstream answers the
      // player's HTTP stack handles natively (measured: CloudFront answers 416
      // when a seek range falls past a short VBR first chunk — normal DASH
      // reality, not a bridge failure). Only transport-level failures
      // (status 0) map to 502 below.
      res.status(r.status);
      if (r.contentRange) res.set('Content-Range', r.contentRange);
      res.set('Access-Control-Allow-Origin', '*');
      return res.end(r.buf);
    }
    if ((r.status !== 200 && r.status !== 206) || !r.buf.length) {
      return res.status(502).type('text/plain').send(`Upstream segment ${r.status || 'error'}`);
    }
    res.set('Content-Type', r.ct && /mp4|octet/i.test(r.ct) ? r.ct : 'application/octet-stream');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'public, max-age=300');
    res.set('Accept-Ranges', 'bytes');
    if (r.status === 206 && r.contentRange) {
      res.status(206);
      res.set('Content-Range', r.contentRange);
    } else if (range && r.status === 200) {
      // upstream ignored the Range — slice ourselves (gotaku seg law)
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = m ? parseInt(m[1], 10) : 0;
      if (m && Number.isFinite(start) && start < r.buf.length) {
        const end = m[2] ? Math.min(parseInt(m[2], 10), r.buf.length - 1) : r.buf.length - 1;
        res.status(206);
        res.set('Content-Range', `bytes ${start}-${end}/${r.buf.length}`);
        return res.end(r.buf.subarray(start, end + 1));
      }
    } else {
      res.status(200);
    }
    return res.end(r.buf);
  } catch (e) {
    logger.error(`[dashbridge] seg failed: ${String(e?.message || e).slice(0, 120)}`);
    return res.status(502).type('text/plain').send('Dash bridge segment failed');
  }
});

// ============== PROXY (stream content through addon) ==============
// Used by sources whose CDN hosts may be DNS-blocked on the user's device
// (e.g. fsharetv.cc). The addon fetches the content and streams it back,
// so DNS resolution happens on the server, not the user's device.
//
// For .m3u8 playlists, relative URLs inside the playlist are rewritten to
// /proxy URLs pointing back to this addon (with the same Referer). This
// ensures the player fetches variant playlists and segments through the
// proxy with the correct Referer header — without it, the player resolves
// relative URLs against the proxy URL itself (phoenix-hgs3.onrender.com)
// and gets 404s.

// ———— Task 459: NekoWatch signed-relay serving (early-exit branch of /proxy) ————
// Full evidence trail in src/nuvio/nekowatch.cjs (Task-459 block). Shape:
//   • EVERY fetch rides the adapter's connection-pinned dispatcher — the same
//     TCP connection the resolve-time signature was minted on → the replay
//     validates (the binding is per-egress-IP; a flow keeps its IP).
//   • m3u8 rungs are whole-tree rewritten (forceHls=1 + neko= propagated so
//     every child re-enters THIS branch); the AES-128 KEY URI rides along too
//     (Task-87 rewrite covers #EXT-X-KEY).
//   • subsan=1 payloads sanitize through the Task-143 engine (same as the
//     generic path's declared-subtitle branch).
//   • byte rungs (segments/files) stream through with Range + 206 semantics.
//   • 403 invalid_hls_signature + valid neko= ref → ONE bounded re-mint
//     (adapter remintNekoRung) and the requested rung is served from the
//     fresh tree. Any other failure → honest status passthrough.
let _nekoAdapter = null;
function nekoAdapter() {
  if (_nekoAdapter) return _nekoAdapter;
  try { _nekoAdapter = createRequire(import.meta.url)('./nuvio/nekowatch.cjs'); }
  catch { _nekoAdapter = null; }
  return _nekoAdapter;
}

async function serveNekowatchRelay({ req, res, targetUrl }) {
  const adapter = nekoAdapter();
  const ac = new AbortController();
  const onClose = () => ac.abort();
  res.on('close', onClose);
  try {
    if (!adapter || typeof adapter.getRelayDispatcher !== 'function') {
      return res.status(502).send('NekoWatch relay unavailable');
    }
    const dispatcher = await adapter.getRelayDispatcher();
    const { fetch: undiciFetch } = await import('undici');
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': '*/*',
    };
    if (req.headers.range) headers.Range = req.headers.range;

    const isSubtitle = req.query.subsan === '1';
    const nekoRef = String(req.query.neko || '');
    const pathLower = targetUrl.pathname.toLowerCase();
    const looksM3u8 = pathLower.includes('.m3u8') || req.query.forceHls === '1' || req.query.hls === '1';

    const relayFetch = async (url) => dispatcher
      ? await undiciFetch(url, { headers, signal: ac.signal, redirect: 'follow', dispatcher })
      : await fetch(url, { headers, signal: ac.signal, redirect: 'follow' });

    const sendM3u8 = (text, baseUrl) => {
      const hlsExtra = { forceHls: '1' };
      if (nekoRef) hlsExtra.neko = nekoRef;
      if (isSubtitle) hlsExtra.subsan = '1';
      const rewritten = rewriteM3u8Urls(text, baseUrl, '', req, hlsExtra);
      res.status(200);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Content-Length', Buffer.byteLength(rewritten));
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(rewritten);
    };

    const sendText = (text, ct) => {
      res.status(200);
      res.setHeader('Content-Type', ct || 'text/plain; charset=utf-8');
      res.setHeader('Content-Length', Buffer.byteLength(text));
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(text);
    };

    const sendBytes = async (upstreamRes) => {
      res.status(upstreamRes.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = upstreamRes.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (!upstreamRes.body) { res.end(); return; }
      const reader = upstreamRes.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (res.destroyed) break;
          res.write(Buffer.from(value));
        }
        res.end();
      } catch {
        try { await reader.cancel(); } catch { }
        if (!res.destroyed) res.end();
      }
    };

    // Self-heal path: one bounded re-mint, then serve the fresh rung.
    const tryRemint = async () => {
      if (!nekoRef || typeof adapter.remintNekoRung !== 'function') return false;
      const fresh = await adapter.remintNekoRung({
        ref: nekoRef,
        wantedUrl: targetUrl.href,
        isSubtitle,
        rangeHeader: String(req.headers.range || ''),
      });
      if (!fresh || !fresh.ok) return false;
      if (fresh.text !== undefined) {
        if (fresh.text.includes('#EXTM3U')) sendM3u8(fresh.text, targetUrl);
        else sendText(fresh.text, isSubtitle ? 'text/vtt; charset=utf-8' : (fresh.ct || 'text/plain; charset=utf-8'));
        return true;
      }
      if (fresh.buf !== undefined) {
        res.status(fresh.status || 200);
        if (fresh.ct) res.setHeader('Content-Type', fresh.ct);
        if (fresh.contentRange) res.setHeader('Content-Range', fresh.contentRange);
        if (fresh.acceptRanges) res.setHeader('Accept-Ranges', fresh.acceptRanges);
        res.setHeader('Content-Length', fresh.buf.length);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(fresh.buf);
        return true;
      }
      return false;
    };

    // Byte rungs (segments / file-kind rows) stream through directly.
    if (!looksM3u8 && !isSubtitle) {
      let up = null;
      try { up = await relayFetch(targetUrl); }
      catch { return res.status(502).send('Upstream error: fetch failed'); }
      try { await assertPublicFinalHop(up); } catch { return res.status(502).send('Upstream error: egress refused'); }
      if (up.status === 200 || up.status === 206) return await sendBytes(up);
      if (up.status === 403) {
        let bodySniff = '';
        try { bodySniff = (await up.text()).slice(0, 512); } catch { }
        await up.body?.cancel?.().catch?.(() => { });
        if (bodySniff.includes('invalid_hls_signature') && (await tryRemint())) return;
        return res.status(502).send('Upstream error: 403');
      }
      return res.status(502).send(`Upstream error: ${up.status}`);
    }

    // Text rungs (m3u8 playlists, subtitle sidecars): bounded read + rewrite.
    let m3u8Res = null;
    try { m3u8Res = await relayFetch(targetUrl); }
    catch { return res.status(502).send('Upstream error: fetch failed'); }
    try { await assertPublicFinalHop(m3u8Res); } catch { return res.status(502).send('Upstream error: egress refused'); }
    if (m3u8Res.status === 403) {
      let bodySniff = '';
      try { bodySniff = (await m3u8Res.text()).slice(0, 512); } catch { }
      if (bodySniff.includes('invalid_hls_signature') && (await tryRemint())) return;
      return res.status(502).send('Upstream error: 403');
    }
    if (m3u8Res.status !== 200 && m3u8Res.status !== 206) {
      return res.status(502).send(`Upstream error: ${m3u8Res.status}`);
    }
    const len = Number(m3u8Res.headers.get('content-length') || 0);
    if (len > 12 * 1024 * 1024) return res.status(502).send('Upstream error: too large');
    const reader = m3u8Res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (got > 12 * 1024 * 1024) {
        try { await reader.cancel(); } catch { }
        return res.status(502).send('Upstream error: too large');
      }
    }
    const rawBody = Buffer.concat(chunks);
    const text = rawBody.toString('utf8');

    if (isSubtitle && !text.includes('#EXTM3U')) {
      const ctUp = String(m3u8Res.headers.get('content-type') || '').toLowerCase();
      const looksVtt = /^\uFEFF?\s*(WEBVTT|RTMPtx)/i.test(text.slice(0, 200)) || ctUp.includes('text/vtt') || /\.vtt(\?|$)/i.test(targetUrl.pathname);
      const looksSrt = /^\s*\d+\s*\r?\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(text.slice(0, 4000)) || /\.srt(\?|$)/i.test(targetUrl.pathname);
      const isSubtitleText = (looksVtt || looksSrt) && !/^\s*<(!doctype|html|\?xml)/i.test(text.slice(0, 64));
      if (isSubtitleText) {
        try {
          const { sanitizeSubtitle } = createRequire(import.meta.url)('./utils/subSanitize.cjs');
          const sanitized = sanitizeSubtitle(text, targetUrl.href);
          const clean = typeof sanitized === 'string' ? sanitized : String(sanitized?.body ?? '');
          logger.log(`[${ADDON_NAME}] proxy subsan nekowatch ${targetUrl.pathname.slice(0, 40)} ${rawBody.length}B → ${Buffer.byteLength(clean)}B`);
          return sendText(clean, looksSrt && !looksVtt ? 'application/x-subrip; charset=utf-8' : 'text/vtt; charset=utf-8');
        } catch { /* fall through — serve raw text */ }
      }
      return sendText(text, ctUp || 'text/plain; charset=utf-8');
    }

    if (text.includes('#EXTM3U')) return sendM3u8(text, targetUrl);
    // forceHls but not actually HLS — pass through as generic text/bytes.
    const ctUp2 = m3u8Res.headers.get('content-type') || 'application/octet-stream';
    if (/^text\//i.test(ctUp2) || /json/i.test(ctUp2)) return sendText(text, ctUp2);
    res.status(m3u8Res.status);
    res.setHeader('Content-Type', ctUp2);
    res.setHeader('Content-Length', rawBody.length);
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(rawBody);
  } catch (e) {
    logger.error(`[${ADDON_NAME}] nekowatch relay error: ${e?.message || e}`);
    if (!res.headersSent) return res.status(502).send('Upstream error: relay failure');
    try { res.destroy(); } catch { }
  } finally {
    res.removeListener('close', onClose);
  }
}

// ─── Task 647: per-host UPSTREAM START-GAP — the downloader-class 429 fix ───
// 4khdhub/hubcloud finals ride /proxy (Task 641) and PLAY fine while
// DOWNLOADS 429: a download opens a dozen parallel Range connections that all
// start AT ONCE against the upstream host from our shared egress IP, tripping
// its per-IP throttle; playback's sequential fetches never do. Shape the
// STARTS, not the transfers: each upstream start on a host waits for a
// PROXY_UPSTREAM_MIN_GAP_MS slot since the previous start on THAT host — a
// 20-connection downloader begins ≤ ~3 starts/s instead of stampeding, every
// transfer itself runs at full speed, and a playback request never queues
// behind more than ONE gap. ENV-tunable, 0 disables. (The map is pruned
// opportunistically — hosts are few, but the law is the same bounded-Map
// doctrine as every module-level cache here.)
const PROXY_UPSTREAM_MIN_GAP_MS = envNum(process.env.PROXY_UPSTREAM_MIN_GAP_MS, 350);
const upstreamGapNext = new Map();
async function awaitUpstreamGap(hostname) {
  if (!PROXY_UPSTREAM_MIN_GAP_MS) return;
  if (upstreamGapNext.size > 500) {
    const t = Date.now();
    for (const [h, ts] of upstreamGapNext) if (ts < t) upstreamGapNext.delete(h);
    if (upstreamGapNext.size > 500) upstreamGapNext.clear();
  }
  for (;;) {
    const t = Date.now();
    const nextT = upstreamGapNext.get(hostname) || 0;
    if (nextT <= t) {
      upstreamGapNext.set(hostname, t + PROXY_UPSTREAM_MIN_GAP_MS);
      return;
    }
    await new Promise((r) => setTimeout(r, Math.min(nextT - t, 1000)));
  }
}

app.get('/proxy', async (req, res) => {
  // Task 54: mark playback traffic — background source starts wait for quiet.
  // res 'close' fires on BOTH normal finish and client abort → gate always released.
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  const rawUrl = req.query.url;
  const rawReferer = req.query.referer;
  // origin=: optional Origin header forwarded upstream (origin-gated CDN
  // class — Atlantic payload gate still uses it).
  // Like referer=, it is ALSO propagated onto every rewritten m3u8 URL below
  // so the whole variant/segment tree authenticates identically. Additive:
  // absent for every pre-existing proxy consumer → byte-identical behavior.
  const rawOrigin = req.query.origin;
  // forceHls=1: when set, the proxy buffers the response and checks if it's
  // HLS (regardless of URL pattern). Used by Nuvio source adapters for URLs
  // that return HLS content but don't have .m3u8 in the path (e.g. vidlove
  // returns application/vnd.apple.mpegurl from /api?d=... endpoint).
  let forceHls = req.query.forceHls === '1';
  // hls=1: explicit "this URL is part of a proxied HLS tree" marker that
  // rewriteM3u8Urls propagates onto rewritten child URLs (origin-gated-CDN style
  // origin-gated trees whose variant paths like cdn.reallyfast.ch/v/<token>
  // match NO urlIsM3u8 pattern and would otherwise be served raw, leaving
  // absolute segment URLs that the player then fetches without Origin → 403).
  // Same buffered-rewrite treatment as forceHls, but ALSO suppresses the
  // default Range injection (playlists are truncated/400'd by some workers
  // when a spurious Range is sent).
  if (req.query.hls === '1') forceHls = true;

  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  let targetUrl;
  try {
    targetUrl = new URL(rawUrl);
  } catch {
    return res.status(400).send('Invalid url parameter');
  }

  // Task 252 security-audit run-1 (confirmed medium finding): the relay is an
  // open video proxy BY DESIGN, but internal/loopback/link-local/file targets
  // are NOT part of that design. Same policy as /api/proxy-config.
  if (!isPublicHttpUrl(targetUrl)) {
    return res.status(400).send('Only public http(s) URLs can be proxied');
  }
  try {
    await assertPublicDns(targetUrl.hostname);
  } catch { return res.status(400).send('That host resolves to a private address and cannot be proxied'); }
  // Task 394 (audit-cf-run1 hardening: proxy-self-path-recursion): a target
  // pointing back at this deployment self-feeds the relay chain — refuse.
  if (isSelfTargetHost(targetUrl.hostname, req)) {
    return res.status(400).send('Proxied URLs cannot point back at this host');
  }

  // Task 459 — NekoWatch signed-relay branch (early-exit, generic path below
  // untouched). The site's /proxy/hls relay binds its signature to the
  // RESOLVER's egress IP (Task 455/456 measured; re-measured 2026-11-05: the
  // SAME signed url is 200 from one egress and 403 invalid_hls_signature from
  // another). Mint and replay therefore share ONE connection-pinned undici
  // Agent (connections:1 — an established flow keeps its NAT egress IP for
  // its lifetime), and a 403 invalid_hls_signature triggers the bounded
  // re-mint self-heal in the adapter (fresh resolve on the CURRENT connection
  // + structural rung re-location). See src/nuvio/nekowatch.cjs Task-459
  // block for the full evidence trail.
  if (targetUrl.hostname === 'nekowatch.xyz' && targetUrl.pathname.startsWith('/proxy/hls')) {
    return await serveNekowatchRelay({ req, res, targetUrl });
  }

  logger.log(`[${ADDON_NAME}] proxy ${targetUrl.hostname}${targetUrl.pathname.slice(0, 50)}`);

  try {
    // ———— Opt-in decrypt mode (Stream Reverse Engineering guide §6) ————
    // When xor= is present the upstream body is auto-detected and decrypted:
    // WebP/PNG-disguised XOR segments, base64(+XOR) m3u8 playlists, or
    // whole-body XOR (implementation: utils/stream-decrypt.cjs). Opt-in ONLY:
    // without these params the original proxy path below runs unchanged.
    // Params: xor=<b64|hex key>  strip=<n header bytes>  b64m3u8=1  ct=<mime>
    if (req.query.xor) {
      const { decryptProxyResponse } = await import('./utils/stream-decrypt.cjs');
      return await decryptProxyResponse({
        req, res, targetUrl,
        rawXor: req.query.xor,
        referer: rawReferer,
        stripHint: req.query.strip,
        expectBase64: req.query.b64m3u8 === '1',
        ctOverride: req.query.ct,
        logger,
        addonName: ADDON_NAME,
        rewrite: (text) => rewriteM3u8Urls(text, targetUrl, rawReferer, req, {
          xor: req.query.xor,
          ...(req.query.strip ? { strip: req.query.strip } : {}),
          ...(req.query.ct ? { ct: req.query.ct } : {}),
          ...(rawOrigin ? { origin: rawOrigin } : {}),
        }),
      });
    }

    const proxyHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': '*/*',
    };
    // Task 308: nua=1 — omit User-Agent entirely. Measured mapple class
    // (2026-10-21): <sub>.proxy2.jordanblackwell.bid sits behind a CF edge that
    // 403s EVERY browser UA (any Referer/Origin) while UA-less requests with
    // Referer https://mapple.fun/ get 200 #EXTM3U (tokens were valid — the
    // hardcoded Chrome UA here was the sole 403 cause, all 12 mapple cards
    // dead for everyone). nua=1 requests never send a UA on any path below.
    const nua = req.query.nua === '1';
    if (nua) delete proxyHeaders['User-Agent'];
    // Task 308: set by the buffered path's UA-less fallback tier (tier 1 win) —
    // makes the m3u8 rewrite stamp nua=1 onto every child so the whole tree
    // stays UA-less instead of re-paying one 403 round-trip per node.
    let ualessWin = false;
    // Task 255: gofile store hosts (cold4/store-*.gofile.io/download/web/…)
    // gate direct file bytes behind a valid `accountToken` cookie (302 → the
    // /d/ page for cookie-less clients; measured: same request + cookie → 206
    // file bytes). gofile stream cards ship as /proxy wraps with this param.
    // GATED to *.gofile.io targets only — the relay must not become a generic
    // cookie-forwarding oracle for arbitrary hosts (audit posture).
    const cookieParam = String(req.query.cookie || '');
    if (cookieParam && /(^|\.)gofile\.io$/i.test(targetUrl.hostname)) {
      proxyHeaders['Cookie'] = cookieParam;
    }
    if (rawReferer) proxyHeaders['Referer'] = rawReferer;
    if (rawOrigin) proxyHeaders['Origin'] = rawOrigin;
    // Pass through Range header for seeking. Some CDNs (workers.dev) require
    // a Range header to return 206 — if Stremio doesn't send one, add a
    // default Range to get the first byte (which triggers 206 + seekability).
    if (req.headers.range) {
      proxyHeaders['Range'] = req.headers.range;
    } else if (!forceHls) {
      // Default Range only for non-HLS-tree requests — workers CDNs serving
      // playlists/segments (stellar themepark) truncate or 400 Range'd
      // playlists. Existing consumers (no hls/forceHls param) unchanged.
      proxyHeaders['Range'] = 'bytes=0-';
    }

    // Use got-scraping for Cloudflare bypass — plain fetch() gets 403
    // from workers.dev and other CF-protected CDN hosts.
    const { gotScraping } = await import('got-scraping');
    const { HeaderGenerator } = await import('header-generator');

    // For Cloudflare-protected CDNs (Netlio: aurorionacademy.site,
    // professionalidentity.cyou, etc.), use HeaderGenerator to generate
    // browser-like headers that pass CF's JS challenge.
    // Task 57: the CDN host ROTATES (mortgagerefinance.cfd observed live —
    // Squid Game S1E1 challenge-page shipped to players = mpv error). Match
    // the Netlio extractor's own identification instead of playing
    // whack-a-mole with hostnames: known hosts OR the distinctive path
    // markers (cf-master, /v4/, /hls3/ — verbatim from
    // src/extractor/Netlio.js isNetlioCdnUrl). HeaderGenerator browser
    // headers are harmless for non-CF hosts on the same paths.
    const isNetlioCdn = /aurorionacademy|professionalidentity|netrocdn|savannahridgedesignlab|creativewritingtips|harborlanecreativeworks|pinecliffdesigncollective|mortgagerefinance/.test(targetUrl.hostname) ||
                        /cf-master|\/v4\/|\/hls3\//.test(targetUrl.pathname.toLowerCase());
    if (isNetlioCdn) {
      const hg = new HeaderGenerator({ browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'], locales: ['en-US', 'en'] });
      const browserHeaders = hg.getHeaders({ httpVersion: '2' });
      // Merge browser headers with our proxy headers (Referer, Range)
      Object.assign(proxyHeaders, browserHeaders);
      if (rawReferer) proxyHeaders['Referer'] = rawReferer;
      if (rawOrigin) proxyHeaders['Origin'] = rawOrigin;
      if (req.headers.range) proxyHeaders['Range'] = req.headers.range;
      else proxyHeaders['Range'] = 'bytes=0-';
    }
    // Task 79: atlantic.st payload workers (peraspera/totallyacdn) soft-decoy
    // requests lacking the browser's fetch headers — 200 text/html SPA shell
    // instead of the playlist. The source now validates cards with the full
    // browser header set (src/nuvio/atlantic.cjs HEADERS); the proxy must send
    // the SAME set at play time or validated cards still fail in the player.
    // Task 153: match ANY workers.dev subdomain (parity with the scraper's
    // Task 86 wrapArtemis rule — the workers subdomain rotates upstream, and a
    // rotated host silently lost the header set → soft-decoy → mpv "Failed to
    // recognize file format").
    // Task 87: parity with the scraper's wrapArtemis transcode.cfd rule — the
    // CURRENT Helios masters ride route.transcode.cfd (UA-only 403); without
    // the match the proxy drops the browser header set, the decoy guard and
    // the ares re-resolve eligibility for exactly the cards that need them.
    const atlHost = targetUrl.hostname.toLowerCase();
    // Task 488: totallyacdn rotated to .cc (same header gate measured live:
    // bare-UA 429 vs Origin+Referer 200) — the payload rungs below (Sec-Fetch
    // headers, plain-fetch pipe, ares re-resolve) must cover the .cc family
    // or wrapped .cc cards lose their play-time self-heal.
    const isAtlanticPayload = /(^|\.)totallyacdn\.(org|cc)$/i.test(atlHost) ||
                              /(^|\.)transcode\.cfd$/i.test(atlHost) ||
                              /(^|\.)hls\.lol$/i.test(atlHost) ||
                              /\.workers\.dev$/i.test(atlHost);
    // (Task 176 isStellarPayload discriminator REMOVED 2026-10 — stellar
    // removed by user request; the whole h.plumbingservice.cc tarpit family
    // died with the source. Atlantic's isAtlanticPayload discriminator stays.)
    if (isAtlanticPayload) {
      proxyHeaders['Accept-Language'] = 'en-US,en;q=0.9';
      proxyHeaders['Sec-Fetch-Dest'] = 'empty';
      proxyHeaders['Sec-Fetch-Mode'] = 'cors';
      proxyHeaders['Sec-Fetch-Site'] = 'cross-site';
    }
    // Task 308: re-assert after the browser-header tiers (Netlio's
    // HeaderGenerator Object.assign re-adds a UA) — nua=1 must win.
    if (nua) delete proxyHeaders['User-Agent'];

    // Check if this is an HLS playlist by URL extension OR by content.
    // Some CDNs (Netlio, AniNeko) disguise HLS playlists with .txt
    // extensions — detect those by checking the response body for #EXTM3U.
    // AniKage uses /m3u8/{token} paths (no .m3u8 extension).
    // AniKage also uses /stream/{token} for BOTH HLS variant playlists AND
    // MP4 streams (megg provider) — we need to check content-type to distinguish.
    // AniPriv8 uses /api/secure/pipeline/{token} for BOTH m3u8 playlists AND
    // MPEG-TS segments — detect by content (small = playlist, large = segment).
    const pathLower = targetUrl.pathname.toLowerCase();
    const urlIsM3u8 = pathLower.endsWith('.m3u8') ||
                      pathLower.includes('.m3u8') ||
                      pathLower.includes('/m3u8/') ||
                      pathLower.includes('/m3u8?') ||  // AniChan /api/watch/m3u8?sh=...
                      pathLower.includes('/playlist');  // goated cdn.reallyfast.xyz/playlist/, DesiFlix vixsrc.to/playlist/
    // R14-04 (run-14, medium: proxy-const-reassignment-dead-escape-hatch): both
    // flags were `const` while the HEAD probes below REASSIGN them to fall
    // through to streaming mode — in strict ESM that threw TypeError
    // (Assignment to constant variable), the surrounding catch swallowed it,
    // and the escape hatch was dead: every /stream/ + AniPriv8 shape
    // buffer-capped at 12MB → >12MB MP4s (and aniPriv8 segments) answered 502
    // at the buffered cap. `let` restores the skip-buffering path.
    let urlIsStream = pathLower.includes('/stream/');  // AniKage: could be HLS or MP4
    let urlIsAniPriv8 = pathLower.includes('/api/secure/pipeline/');

    if (forceHls || urlIsM3u8 || urlIsStream || urlIsAniPriv8 || req.query.subsan === '1') {
      // Buffer content to check if it's HLS and rewrite URLs.
      // Task 500 (r2, production-verified gap): the deadline MUST start HERE —
      // before the HEAD probes, not at the fetch chain. The 1.9.303 prod verify
      // measured the residual hang: the two got-scraping HEAD probes sit before
      // the fetch chain and got's timers are activity-reset — a drip HEAD hangs
      // them unboundedly (measured: no answer at 100s with the 60s deadline
      // armed only at the chain), so the probes race the SAME fire-once
      // deadline and their sentinel throw falls through the existing
      // "HEAD failed — try buffering" catches into the (already-armed) chain,
      // which then fails fast into the honest 504.
      const PROXY_BUFFERED_DEADLINE_MS = envNum(process.env.PROXY_BUFFERED_DEADLINE_MS, 60000);
      let bufDeadlineT = null;
      const BUF_DEADLINE = { __bufDeadline: true };
      const bufDeadlinePromise = new Promise((resolve) => {
        bufDeadlineT = setTimeout(() => resolve(BUF_DEADLINE), PROXY_BUFFERED_DEADLINE_MS);
        if (bufDeadlineT && typeof bufDeadlineT.unref === 'function') bufDeadlineT.unref();
      });
      const withBufDeadline = (p) => Promise.race([p, bufDeadlinePromise]);
      const BUF_DEADLINE_ERR = () => Object.assign(new Error(`PROXY_BUFFERED_DEADLINE (${PROXY_BUFFERED_DEADLINE_MS}ms)`), { code: 'PROXY_BUFFERED_DEADLINE' });
      // For /stream/ paths, use a HEAD request first to check content-type —
      // if it's video/mp4, stream directly (avoid buffering large MP4 files).
      if (urlIsStream) {
        try {
          const headRes = await withBufDeadline(gotScraping.head(targetUrl.href, {
            headers: proxyHeaders,
            timeout: { request: 8000 },
            throwHttpErrors: false,
            followRedirect: true,
          }));
          if (!headRes || headRes.__bufDeadline) throw BUF_DEADLINE_ERR();
          await assertEgressFinalHop(headRes); // Task 253 run-2: post-redirect check
          const ct = (headRes.headers['content-type'] || '').toLowerCase();
          if (ct.includes('video/') || ct.includes('application/octet-stream')) {
            // It's a video file (MP4) — stream directly, skip HLS rewriting
            urlIsStream = false; // fall through to streaming mode
          }
        } catch { /* HEAD failed — try buffering (might be HLS) */ }
      }

      // For AniPriv8, use a HEAD request to check Content-Length —
      // m3u8 playlists are small (< 100KB), segments are large (> 1MB).
      // Only buffer if it's likely a playlist (avoid OOM on large segments).
      if (urlIsAniPriv8) {
        try {
          const headRes = await withBufDeadline(gotScraping.head(targetUrl.href, {
            headers: proxyHeaders,
            timeout: { request: 8000 },
            throwHttpErrors: false,
            followRedirect: true,
          }));
          if (!headRes || headRes.__bufDeadline) throw BUF_DEADLINE_ERR();
          await assertEgressFinalHop(headRes); // Task 253 run-2: post-redirect check
          const cl = parseInt(headRes.headers['content-length'] || '0');
          // Segments are typically > 500KB — stream directly, skip buffering
          if (cl > 500000) {
            urlIsAniPriv8 = false; // fall through to streaming mode
          }
        } catch { /* HEAD failed — try buffering (might be playlist) */ }
      }

      // Task 150: skip the HEAD for Animo too — cdn.4animo.xyz NEVER answers
      // HEAD on /p?t= (tarpit — measured 3× on prod).
      // Task 574: also skip when the URL ALREADY self-identifies as HLS
      // (urlIsM3u8). MEASURED (2026-11-16, production): lib.meguanime.com
      // GET answers 200+rewritten in 0.75s through the plain /proxy path from
      // Render while the SAME URL with forceHls=1 stalled 60s → 504 'Upstream
      // stalled (bounded buffered deadline)' — the HEAD probe hung from the
      // Render egress (megua answers HEAD in 37ms from the sandbox; the GET
      // chain below is authoritative for self-identified playlists anyway, and
      // plain .m3u8 requests have taken exactly that chain with no probe all
      // along). The probe keeps its purpose for genuinely AMBIGUOUS URLs
      // (vidlove /api?d=… class — video/mp4 fall-through avoids the 12MB
      // buffered cap). anivibe megua / AniChan m3u8 cards are the forceHls +
      // urlIsM3u8 class that benefits.
      const isAnimoCdn = targetUrl.hostname === 'cdn.4animo.xyz';
      // Task 605 (vidora anime lanes): indiacdn.sbs NEVER answers HEAD from
      // the Render egress — the same tarpit class as Animo (Task 150) and
      // megua (Task 574): the forceHls HEAD probe stalled 60s → 504 on a URL
      // whose GET chain answers 200 #EXTM3U in seconds (measured live both
      // egresses). The GET chain below is authoritative for these payloads —
      // skip the probe for the whole host family (master + children +segments,
      // the hls=1 trees ride it too).
      const isVidoraPayload = /(^|\.)indiacdn\.sbs$/i.test(targetUrl.hostname);
      // Task 617: media.settlar.io (AniPm) — the SAME Render-egress HEAD
      // tarpit class (Task 150 Animo / Task 574 megua / Task 605 indiacdn):
      // measured live on 1.9.419, forceHls HEAD probe stalled the full 60s
      // deadline → 504 'Upstream stalled' while the GET chain answers 200
      // #EXTM3U in seconds (the source's own got-GET validation passes
      // every resolve; got HEAD is the only rung that hangs). Skip the
      // probe for the whole host — the token masters are extension-less
      // and ALWAYS HLS (kind:"hls" measured at the embed session), the
      // children are relative and need the buffered rewrite anyway.
      const isSettlarPayload = /(^|\.)media\.settlar\.io$/i.test(targetUrl.hostname);
      if (forceHls && !urlIsM3u8 && !isAnimoCdn && !isAtlanticPayload && !isVidoraPayload && !isSettlarPayload) {
        try {
          const headRes = await withBufDeadline(gotScraping.head(targetUrl.href, {
            headers: proxyHeaders,
            timeout: { request: 8000 },
            throwHttpErrors: false,
            followRedirect: true,
          }));
          if (!headRes || headRes.__bufDeadline) throw BUF_DEADLINE_ERR();
          await assertEgressFinalHop(headRes); // Task 253 run-2: post-redirect check
          const ct = (headRes.headers['content-type'] || '').toLowerCase();
          if (ct.includes('video/') || ct.includes('application/octet-stream')) {
            // Video file — stream directly (skip buffering)
            forceHls = false; // fall through to streaming mode
          }
        } catch { /* HEAD failed — try buffering (might be HLS) */ }
      }

      if (forceHls || urlIsM3u8 || urlIsStream || urlIsAniPriv8 || req.query.subsan === '1') {
        // Buffer content to check if it's HLS and rewrite URLs.
        // Use HTTP/1.1 (http2: false) to avoid "GOAWAY" errors from some
        // servers (e.g. vidlove) that close HTTP/2 connections aggressively.
        // Add 1 retry to handle transient GOAWAY errors.
        let m3u8Res, lastErr;
        // Task 500 r2: the fire-once deadline + racer live at the TOP of the
        // buffered block (before the HEAD probes — the 1.9.303 prod verify
        // measured the residual hang: got's timers are activity-reset, so a
        // drip HEAD hangs the probes unboundedly past a chain-only deadline).
        // This inner chain races the SAME deadline, so a fire during the HEAD
        // probes makes every later rung fail fast into the honest 504.
        // Task 153: Atlantic payload masters — TWO upstream bypasses before
        // the got-scraping path, both fed by ship-time work the scraper already
        // did (measured 2026-10-01: the payload gateway 429-gates/tarpits
        // got-scraping's TLS fingerprint from Render's IP 4/4 while the
        // Fetcher's plain node https passed 6/6 on the same URLs):
        //   1. validated-body stash — the scraper stashed the exact master/child
        //      body it validated seconds ago; serve it with zero upstream I/O
        //      (also covers the ~30-60s payload-rotation decoy window).
        //   2. plain node TLS via the Fetcher — same client ship-time
        //      validation used, which the gateway does not gate.
        // got-scraping stays as the fallback for both.
        // (Task 176 stellar bypass arm REMOVED 2026-10 — source removed.)
        if (isAtlanticPayload) {
          let atlMod = null;
          try { atlMod = createRequire(import.meta.url)('./nuvio/atlantic.cjs'); } catch { }
          const cachedBody = isAtlanticPayload ? (atlMod?.takeValidatedBody?.(targetUrl.href) || null) : null;
          if (cachedBody) {
            m3u8Res = { statusCode: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' }, body: Buffer.from(cachedBody, 'utf8') };
            logger.log(`[${ADDON_NAME}] proxy atlantic validated-body handoff for ${targetUrl.hostname}`);
          } else {
            try {
              // Task 167: rawBuffer — the payload gateway also serves AES-128
              // keys and TS segments through the SAME m3u8-proxy.m3u8?data=
              // URL shape; a utf8-decoded string destroys binary bodies.
              // Task 500: raced against the absolute buffered deadline (the
              // Fetcher's plain `timeout` is socket-IDLE — a drip never fires it).
              const plain = await withBufDeadline(fetcher.fetchWithTimeout(null, targetUrl, { timeout: 15000, headers: proxyHeaders, rawBuffer: true }));
              if (!plain || plain.__bufDeadline) throw BUF_DEADLINE_ERR();
              m3u8Res = { statusCode: plain.status, headers: plain.headers || {}, body: Buffer.isBuffer(plain.data) ? plain.data : Buffer.from(String(plain.data || ''), 'utf8') };
            } catch (e) {
              lastErr = e; // fall through to got-scraping below
            }
          }
        }
        if (!m3u8Res) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            // Task 253 run-2: bounded buffered read (counting destroyer, 12MB
            // cap in DECOMPRESSED bytes) replaces responseType:'buffer' — the
            // old shape accumulated the full auto-decompressed body inside got
            // before the route cap could run. Returns the final URL too, so
            // the post-redirect egress check below can fire.
            // Task 500: raced against the absolute buffered deadline — got's
            // `request` timer covers the pre-response phase only; a
            // header-then-drip body hangs the rung unboundedly without it.
            m3u8Res = await withBufDeadline(boundedGotBuffer(targetUrl.href, {
              headers: proxyHeaders,
              timeout: { request: 30000 },
              throwHttpErrors: false,
              followRedirect: true,
              // Task 167: BINARY bodies preserved — boundedGotBuffer counts raw
              // bytes and never utf8-decodes (same rule as the old buffer mode;
              // text is materialized only for playlists further below).
              // Task 60: got's built-in retry stacks 30s timeouts into 45s+ hangs
              // on CF-gated payload workers — the handler's own fallbacks cover
              // transients with bounded latency instead.
              retry: { limit: 0 },
              // Task 150: cdn.4animo.xyz answers HTTP/2 in <1s — keep the
              // proven shape for this host.
              ...(isAnimoCdn ? {} : { http2: false }),
            }));
            if (!m3u8Res || m3u8Res.__bufDeadline) throw BUF_DEADLINE_ERR();
            await assertEgressFinalHop(m3u8Res); // Task 253 run-2: post-redirect check
            break;
          } catch (e) {
            lastErr = e;
            const msg = e?.message || String(e);
            if (msg.includes('GOAWAY') || msg.includes('stream') || msg.includes('HTTP/2')) {
              await new Promise(r => setTimeout(r, 500));
              continue;
            }
            throw e;
          }
        }
        if (!m3u8Res) throw lastErr;
        } // Task 153: end of `if (!m3u8Res)` — the got-scraping fallback block

        // Task 54 fix3 — FINGERPRINT FALLBACK: some CDN hosts in the vidking
        // family reject got-scraping's browser TLS/header fingerprint with 404
        // while serving plain undici fetch. Verified LIVE on
        // i-cdn-*.salsa436jam.com (hdmovie/cineby family): same signed URL —
        // got-scraping 404, plain fetch 200 '#EXTM3U'. Before declaring
        // "Upstream error: 404" (which shipped dead-looking cards that were
        // actually ALIVE), retry once with plain global fetch and use it when
        // it succeeds. Only reachable on the previously-broken path — zero
        // behavior change for healthy upstreams.
        if (m3u8Res.statusCode >= 400) {
          const origStatus = m3u8Res.statusCode;
          // Task 54 fix3: plain-fetch fingerprint tier (vidking family 404s
          // got-scraping but 200s plain undici). Task 308: + one UA-LESS tier —
          // the mapple class (measured 2026-10-21: <sub>.proxy2.jordanblackwell.bid
          // CF edge 403s every browser UA with valid tokens; UA-less + the card's
          // Referer = 200 #EXTM3U). Tiers run in order, first OK wins; the tier
          // that wins with UA removed also flips ualessWin so the rewrite below
          // stamps nua=1 onto every child (the whole tree stays UA-less instead
          // of re-paying one 403 round-trip per node). Only reachable on the
          // previously-broken path — zero behavior change for healthy upstreams.
          const headerTiers = [proxyHeaders];
          if (!nua && proxyHeaders['User-Agent']) {
            const noUa = { ...proxyHeaders };
            delete noUa['User-Agent'];
            headerTiers.push(noUa);
          }
          for (let tier = 0; tier < headerTiers.length && m3u8Res.statusCode >= 400; tier++) {
            try {
              // Task 335: connect-time-guarded rung (see guardedFetch above).
              const alt = await guardedFetch(targetUrl.href, {
                headers: headerTiers[tier],
                redirect: 'follow',
                signal: AbortSignal.timeout(15000),
              });
              // Task 253 run-2: name check + DNS re-check of the FINAL host —
              // a name-only check cannot see private redirect-hop resolutions.
              await assertEgressFinalHop(alt);
              if (alt.ok) {
                // Task 167: arrayBuffer, not .text() — same binary-preservation
                // rule as the primary fetch (key/segment URLs land here too).
                // Task 253 run-2: bounded read (12MB counting destroyer) —
                // alt.arrayBuffer() accumulated without any cap.
                const reader = alt.body.getReader();
                const abChunks = []; let abTotal = 0; let abOver = false;
                for (;;) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  abTotal += value.byteLength;
                  if (abTotal > PROXY_BUFFER_CAP) { abOver = true; try { await reader.cancel(); } catch {} break; }
                  abChunks.push(Buffer.from(value));
                }
                if (abOver) throw Object.assign(new Error('EGRESS_PAYLOAD_TOO_LARGE'), { code: 'EGRESS_PAYLOAD_TOO_LARGE' });
                const ab = Buffer.concat(abChunks);
                m3u8Res = {
                  statusCode: alt.status,
                  headers: { get: (k) => alt.headers.get(k) },
                  body: Buffer.from(ab),
                };
                if (tier === 1) ualessWin = true;
                logger.log(`[${ADDON_NAME}] proxy ${tier === 0 ? 'fingerprint-fallback' : 'no-UA fallback'} OK for ${targetUrl.hostname} (got-scraping got ${origStatus})`);
              }
            } catch { /* keep the previous failure */ }
          }
        }
        // Task 486: WAF-FLAP RETRY (buffered path). Measured 2026-11-07 on the
        // transcode.cfd edge family (Atlantic iad-01, Nexa edge-02 — the SAME
        // upstream CDN): the Cloudflare WAF flaps 200↔403 PER-REQUEST (prod
        // /proxy hammer: 4×200 then 2×403 one second apart; the 403 body is the
        // owner-reported "disable Warp VPN" splash the player renders). Every
        // rung above re-fetches INSIDE the same short block window, so a whole
        // ladder of attempts can still land all-403. Time-spaced retries ride
        // out the short phases (measured: a 200 lands on attempt 2-3 seconds
        // later). Bounded: 3 extra attempts, 800ms/2s/3.5s spacing, first <400
        // wins; only reachable after every existing rung already failed with
        // 403/429/503 — healthy upstreams never reach here.
        if (m3u8Res.statusCode === 403 || m3u8Res.statusCode === 429 || m3u8Res.statusCode === 503) {
          const flapStatus = m3u8Res.statusCode;
          for (const flapDelay of [800, 2000, 3500]) {
            await new Promise(r => setTimeout(r, flapDelay));
            try {
              // Task 500: raced against the absolute buffered deadline — the
              // ladder's own 20s cap is pre-response only; drip bodies hang it.
              const flapRes = await withBufDeadline(boundedGotBuffer(targetUrl.href, {
                headers: proxyHeaders,
                timeout: { request: 20000 },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
                http2: false,
              }));
              if (!flapRes || flapRes.__bufDeadline) throw BUF_DEADLINE_ERR();
              await assertEgressFinalHop(flapRes); // Task 253 run-2: post-redirect check
              m3u8Res = flapRes;
              if (m3u8Res.statusCode < 400) {
                logger.log(`[${ADDON_NAME}] proxy waf-flap retry OK after ${flapStatus} (+${flapDelay}ms) for ${targetUrl.hostname}`);
                break;
              }
            } catch { /* keep the previous failure */ }
          }
        }
        if (m3u8Res.statusCode >= 400) {
          logger.error(`[${ADDON_NAME}] proxy upstream ${m3u8Res.statusCode} for ${targetUrl.hostname}`);
          // Task 153: play-time re-resolve for Atlantic payload masters — Stremio
          // caches /stream lists for minutes while upstream rotates payloads
          // every ~30-60s, so a cached card's URL is often already dead here.
          // Mint a fresh payload via the scraper and hand the player the fresh
          // card (bounded to one attempt by the ar=1 param the redirect adds).
          // Task 493 (owner: 'atlantic source stream is now stuck on loading
          // screen'): the re-resolve redirect is only USEFUL on playlist
          // fetches — child urls inherit ares=1 from the master rewrite
          // (measured: segment params carry ares=1+aretry), and a SEGMENT
          // fetch 302'd to a fresh master hands the player a playlist where
          // it needs media bytes = the infinite-spinner class. Gate the
          // re-resolve to playlist-shaped upstream paths (every measured
          // Atlantic playlist rides an m3u8-named path: m3u8-proxy.m3u8 /
          // cdn-m3u8 / helios master.m3u8); segment-shaped failures pass the
          // real status through so the player's own segment backoff can
          // recover (hls.js retries 429/5xx segments natively).
          const atlPlaylistShaped = isAtlanticPayload && /m3u8/i.test(targetUrl.pathname || '');
          if (atlPlaylistShaped || (!isAtlanticPayload && req.query.ares === '1')) {
            // run-5 fix: the per-client ares tier now lives INSIDE atlanticReresolve
            // (shared boundary) so the decoy/placeholder guard branches are gated
            // too — the >=400 branch no longer checks it inline (a double check
            // would burn two slots per legit self-heal).
            const fresh = await atlanticReresolve(req);
            if (fresh) return res.redirect(302, fresh);
          }
          return res.status(m3u8Res.statusCode).send(`Upstream error: ${m3u8Res.statusCode}`);
        }

        // Task 167: unified raw-body handling. The buffered branch serves
        // three content classes through one code path: playlist TEXT (rewrite
        // + relay), and BINARY bodies (AES-128 keys, TS/fMP4 segments) whose
        // URLs happen to match the m3u8/stream patterns. Text-decoding the
        // binary class corrupted it (U+FFFD replacement); keep the bytes and
        // materialize a string ONLY for playlist sniffing/rewriting.
        // Task 252 security-audit run-1 (confirmed medium): this branch used
        // to buffer upstream bodies with NO cap and then hold 3-4 copies
        // (rawBody + sniff + rewritten string) — one large-body request could
        // OOM the 512MB instance. Playlists and keys are KB-MB; 12MB is far
        // above any real payload in this branch and refuses the rest with an
        // honest 502 (the non-buffered streaming paths below remain for
        // large media).
        if (Buffer.isBuffer(m3u8Res.body) && m3u8Res.body.length > 12 * 1024 * 1024) {
          logger.log(`[${ADDON_NAME}] proxy buffered body too large (${(m3u8Res.body.length / 1048576).toFixed(1)}MB) — refusing ${targetUrl.hostname}`);
          return res.status(502).send('Upstream payload too large for the buffered proxy path');
        }
        const rawBody = Buffer.isBuffer(m3u8Res.body) ? m3u8Res.body : Buffer.from(String(m3u8Res.body ?? ''), 'utf8');
        const sniffHead = rawBody.subarray(0, 256).toString('latin1');
        const isHls = /^\uFEFF?\s*#EXTM3U/.test(sniffHead);
        const body = isHls ? rawBody.toString('utf8') : null;

        // Task 153 — DECOY/PLACEHOLDER GUARD for proxied HLS trees. Two play-time
        // failure classes shipped non-media bytes to players (mpv: "Failed to
        // recognize file format" / "unrecognized file format" — user-reported on
        // Atlantic 4K):
        //   (a) the payload worker answers 200 text/html (SPA shell) or 302s to
        //       a trailer page when the payload rotated/expired — the old
        //       forceHls relay passed that HTML to the player with 200;
        //   (b) the tree itself flips to the Task 146 "disable Warp VPN" splash
        //       (children under atlantic.st/test-video/) AFTER ship-time
        //       validation validated the real tree.
        // Never relay non-media bodies into an hls=1 tree: re-resolve once, else
        // fail honestly (502) so the player shows a real error instead of a
        // codec one. Non-HLS NON-HTML bodies keep the legacy relay below.
        if (!isHls && (req.query.hls === '1' || isAtlanticPayload)) {
          const respCt = String(m3u8Res.headers?.['content-type'] || m3u8Res.headers?.get?.('content-type') || '').toLowerCase();
          const bodyHead = sniffHead.slice(0, 64);
          // Task 493-r4: MEDIA-BODY CARVE-OUT, decided by CONTENT — not by URL
          // shape, not by content-type. Measured live: the upstream DISGUISES
          // real segments as cdn-m3u8/<id>.jpg?payload= paths serving real
          // MPEG-TS (0x47@0) with a trolling `image/jpeg` content-type, and
          // helios-tree segments ride /multicdn/<sp|ed>-NN/s?data= with
          // video/mp2t — so neither `m3u8 in the pathname` (r2/r3 heuristic)
          // nor an explicit video/*|audio/* CT (r2 carve-out) can classify.
          // Any body passing the media probe IS media: it must RELAY — a 302
          // to a freshly-minted master hands the player manifest bytes where
          // it needs media = the exact stuck-on-loading spinner the owner
          // reported (reproduced live on 1.9.292: 302 on first/middle/last
          // segment hops; on 1.9.293: the .jpg segments 302'd tight-loop).
          // The splash families this replaces are still caught: their TREE
          // bodies carry the placeholder URLs (the /edge-<hex>/ and
          // /test-video/ scans below + ship-time treeHasPlaceholderSegments),
          // and an unknown-family splash on a playlist url now fails VISIBLY
          // (mpv/hls.js parse error → user retry → master self-heal) instead
          // of silently feeding master bytes to every segment request.
          const bodyIsMedia =
            (rawBody.length > 188 && rawBody[0] === 0x47 && rawBody[188] === 0x47) ||
            (rawBody.length > 8 &&
              (() => { const m = rawBody.subarray(4, 8).toString('latin1'); return m === 'ftyp' || m === 'styp' || m === 'moov'; })());
          // Task 493-r3: SEGMENT-SHAPED upstream paths (no m3u8 in the pathname
          // — measured: totallyacdn multicdn /multicdn/<ed|sp>-NN/s?data=).
          // Every guard below may re-resolve + 302 the player — a redirect is
          // only meaningful on PLAYLIST fetches (the fresh payload IS a
          // master); on a segment fetch the player receives master bytes
          // where it needs media = the stuck-on-loading class (measured live
          // on 1.9.292: 302 on the first/middle/last segment hops). Segment
          // failures relay honestly — hls.js retries/errores visibly.
          const segShaped = isAtlanticPayload && !/m3u8/i.test(targetUrl.pathname || '');
          const looksHtml = respCt.includes('text/html') || /^\s*<(!doctype|html|\?xml)/i.test(bodyHead);
          // Task 87: the Helios "master.m3u8?q=<b64>" mode answers STALE/expired
          // q-blobs with 200 application/json {"sources":{...}} (verified live on
          // prod: ship-time validation got #EXTM3U, play-time refetch got JSON)
          // — a JSON body relayed into an hls=1 tree is exactly the mpv
          // "Failed to recognize file format" class, so it must re-resolve too.
          // Scoped to Atlantic payload cards only (generic hls=1 trees from
          // other sources may legitimately relay small non-HLS bodies).
          const looksJson = isAtlanticPayload &&
            (respCt.includes('json') || /^\s*\{/.test(bodyHead));
          if (!bodyIsMedia && (looksHtml || looksJson) && !segShaped) {
            logger.error(`[${ADDON_NAME}] proxy decoy guard: upstream served non-media (ct=${respCt || 'none'}${looksJson ? ' json' : ''}) for ${targetUrl.hostname}`);
            const fresh = await atlanticReresolve(req);
            if (fresh) return res.redirect(302, fresh);
            return res.status(502).send('Upstream served non-media content (decoy)');
          }
          // run-6 security-audit fix (confirmed low: binary fall-through): an
          // isAtlanticPayload tree answering an hls=1 request with raw binary
          // TS (the splash itself) fell past this guard (html/json only) into
          // the legacy relay — ship the splash to the player. The mpegts
          // probe is the DOUBLE sync-byte 0x47 at 0 and 188 (a single 0x47 is
          // ASCII 'G' and would false-positive on text bodies). Re-resolve
          // like the decoy class instead of relaying.
          // Task 493-r4: SUBORDINATE to the media carve-out above — every TS
          // body now relays (real segments measured riding video/mp2t AND
          // image/jpeg CTs AND m3u8-named paths; the run-6 splash families
          // remain covered by the tree-level placeholder scans). This branch
          // is therefore unreachable for media bodies and kept only as the
          // non-media fall-through record.
          if (!bodyIsMedia && isAtlanticPayload && req.query.hls === '1' && !segShaped &&
              !/^(?:video|audio)\//i.test(String(respCt || '')) &&
              rawBody.length > 188 && rawBody[0] === 0x47 && rawBody[188] === 0x47) {
            logger.error(`[${ADDON_NAME}] proxy binary-splash guard: raw TS body on an hls request for ${targetUrl.hostname}`);
            const fresh = await atlanticReresolve(req);
            if (fresh) return res.redirect(302, fresh);
            return res.status(502).send('Upstream served non-media content (binary)');
          }
        }
        // Task 287: the splash class ROTATED — decayed aphrodite/helios payload
        // trees now serve real-FFmpeg-TS splash segments from
        //   https://atlantic.st/edge-<hex>/a11/seg_v720_000.ts
        // (the "don't use Cloudflare VPN / Brave browser" ad the user reports;
        // the tree validates as perfectly-formed HLS — only the segment URL
        // betrays it). Scan for the whole placeholder family: the old
        // /test-video/ path, the new /edge-<hex>/ path, and ANY atlantic.st
        // origin reference in a segment/URI position (real trees reference
        // only the payload CDNs — transcode.cfd / totallyacdn / hls.lol /
        // workers.dev — never the site origin).
        // run-6 security-audit fix (confirmed low: encoded evasion): the
        // splash also answers at PERCENT-ENCODED path spellings (upstream
        // servers route %65dge-... to the same decoded path) — scan a decoded
        // copy too (decodeURIComponent throws on malformed %, so try/catch;
        // bounded to isAtlanticPayload trees so legit trees never change).
        let bodyDecoded = body;
        try { bodyDecoded = decodeURIComponent(body); } catch { }
        if (isHls && isAtlanticPayload &&
            (/atlantic\.st\/(?:edge-[0-9a-f]{6,}\/|test-video\/)/i.test(body) ||
             /\/edge-[0-9a-f]{6,}\//i.test(body) ||
             /atlantic\.st\/(?:edge-[0-9a-f]{6,}\/|test-video\/)/i.test(bodyDecoded) ||
             /\/edge-[0-9a-f]{6,}\//i.test(bodyDecoded))) {
          logger.error(`[${ADDON_NAME}] proxy placeholder guard: splash tree for ${targetUrl.hostname}`);
          const fresh = await atlanticReresolve(req);
          if (fresh) return res.redirect(302, fresh);
          return res.status(502).send('Upstream served placeholder tree');
        }

        // Task 583 — PLAY-TIME SPLASH CONTENT GATE. The placeholder scans above
        // cannot see the CURRENT splash class: a REAL-CONTENT-SHAPED tree (valid
        // master + valid child + REAL mpegts segments — the 'disable Warp VPN /
        // classroom.best' ad rendered as video) served to datacenter egresses on
        // LEGIT hosts (transcode.cfd / totallyacdn.cc, no /edge-<hex>/ paths).
        // The owner played the ad end-to-end; ship-time validation passed because
        // the ad is byte-valid media. The one measured fingerprint that cannot
        // lie: the ad is a STATIC frame loop — segments 96-107 Kbps at 10.01s
        // (measured across hosts, whole tree seg #0→#600 uniform) while real
        // video is Mbps-class. Gate ONLY Atlantic payload MEDIA playlists (the
        // body carries #EXTINF — masters skip), only on hls=1 fetches, and NOT
        // audio/subtitle rendition children (atl-audio=1 marker — real AAC runs
        // ~128 Kbps, inside the ad's range; the ship-time law never probes those
        // children either, so play-time must match). Fail-open: probe blip /
        // unknown Content-Range → relay (never break a real playback on a probe).
        if (isHls && isAtlanticPayload && req.query.hls === '1' && req.query['atl-audio'] !== '1'
            && /#EXTINF/.test(body)) {
          const atl = getAtlanticCjs();
          if (atl && typeof atl.probeSegmentInfo === 'function' && typeof atl.isSplashBitrate === 'function') {
            const splash = await Promise.race([
              (async () => {
                try {
                  const lines = body.split('\n');
                  let dur = 0, segUrl = '';
                  for (const rawL of lines) {
                    const t = rawL.trim();
                    if (!t || t.startsWith('#')) {
                      if (!dur) { const m = /^#EXTINF:\s*([\d.]+)/.exec(t); if (m) dur = parseFloat(m[1]) || 0; }
                      continue;
                    }
                    segUrl = t; break;
                  }
                  if (!segUrl || dur <= 0) return false;
                  if (!/^https?:\/\//i.test(segUrl)) {
                    try { segUrl = new URL(segUrl, targetUrl).href; } catch { return false; }
                  }
                  const info = await atl.probeSegmentInfo(segUrl);
                  if (!info?.magic) return false;
                  return atl.isSplashBitrate(info.total, dur);
                } catch { return false; }
              })(),
              new Promise(r => setTimeout(() => r(false), 9000)),
            ]);
            if (splash) {
              logger.error(`[${ADDON_NAME}] proxy splash guard: static-ad bitrate tree for ${targetUrl.hostname}`);
              const fresh = await atlanticReresolve(req);
              if (fresh) return res.redirect(302, fresh);
              return res.status(502).send('Upstream served splash content');
            }
          }
        }

        if (isHls) {
          // It's an HLS playlist — rewrite relative URLs to absolute /proxy URLs
          // (origin= rides along so variant/segment fetches keep authenticating;
          // hls=1 marks children so variant playlists get the rewrite path too
          // even when their URL shape matches no m3u8 pattern).
          // Task 150: hls=1 now propagates whenever the INCOMING request carried
          // it — the old code only propagated it alongside origin=, so an
          // hls=1 tree without origin (Animo: cdn.4animo.xyz /p?t= whose
          // variant URLs match no m3u8 pattern) shipped RAW child URLs that
          // the player then fetched from its own IP → the IP-bound token
          // gate 400'd every variant/segment.
          const hlsExtra = {};
          if (rawOrigin) hlsExtra.origin = rawOrigin;
          if (req.query.hls === '1') hlsExtra.hls = '1';
          // Task 285 r20: propagate the subtitle-sanitize marker through the
          // whole declared-subtitle subtree (media playlist → .vtt segments).
          if (req.query.subsan === '1') hlsExtra.subsan = '1';
          // Task 308: propagate the UA-less marker so variant/segment fetches
          // never present a browser UA (mapple CF class — measured unlock),
          // both for explicit nua=1 requests and for trees the UA-less
          // fallback tier just rescued.
          if (nua || ualessWin) hlsExtra.nua = '1';
          // Task 287: Atlantic ares cards — propagate the play-time re-resolve
          // eligibility onto every rewritten child. The payload-tree DECAY lives
          // in the CHILDREN (the master stays a valid m3u8 while its child
          // payloads flip to the atlantic.st/edge-<hex> splash), so the child
          // fetch is where the placeholder guard fires — and without these
          // params atlanticReresolve() bails (ares!=='1') leaving the player a
          // bare 502. With them, the child-level catch 302s the player to a
          // fresh card (ar=1 bounds the chain to one re-resolve).
          if (req.query.ares === '1') {
            hlsExtra.ares = '1';
            if (req.query.aretry) hlsExtra.aretry = String(req.query.aretry);
            if (req.query.ar) hlsExtra.ar = String(req.query.ar);
          }
          const rewritten = rewriteM3u8Urls(body, targetUrl, rawReferer, req,
            Object.keys(hlsExtra).length ? hlsExtra : undefined);
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.setHeader('Content-Length', Buffer.byteLength(rewritten));
          res.send(rewritten);
          return;
        }

        // Task 285 r20 — DECLARED-SUBTITLE SANITIZATION (subsan=1 subtree).
        // The rewrite marks #EXT-X-MEDIA TYPE=SUBTITLES URIs with subsan=1;
        // this branch catches the two non-HLS payload classes of that subtree:
        //   • single-file WebVTT/SRT subtitle tracks (URI ends .vtt/.srt —
        //     matches no m3u8 pattern, previously streamed verbatim with the
        //     upstream's watermark/garbage cue classes — the user's "random
        //     strings in built in subtitles");
        //   • WebVTT SEGMENT responses of a declared subtitle media playlist
        //     (the playlist itself took the isHls rewrite above and stamped
        //     subsan=1 onto every segment URI).
        // Sanitizer = the Task-143 /subfix engine (format-tolerant block
        // splitter; drops spam/empty cue blocks; renumbers SRT). Bounded by
        // the same 12MB cap as the rest of this branch. Byte-identical
        // passthrough for anything that is not recognizable subtitle text.
        if (req.query.subsan === '1' && rawBody.length <= 12 * 1024 * 1024) {
          const respCt2 = String(m3u8Res.headers?.['content-type'] || m3u8Res.headers?.get?.('content-type') || '').toLowerCase();
          const textBody = rawBody.toString('utf8');
          const looksVtt = /^\uFEFF?\s*(WEBVTT|RTMPtx)/i.test(textBody.slice(0, 200)) || respCt2.includes('text/vtt') || /\.(vtt)(\?|$)/i.test(targetUrl.pathname);
          const looksSrt = /^\s*\d+\s*\r?\n\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(textBody.slice(0, 4000)) || /\.(srt)(\?|$)/i.test(targetUrl.pathname);
          const isSubtitleText = (looksVtt || looksSrt) && !/^\s*<(!doctype|html|\?xml)/i.test(textBody.slice(0, 64));
          if (isSubtitleText) {
            try {
              const { sanitizeSubtitle } = createRequire(import.meta.url)('./utils/subSanitize.cjs');
              const sanitized = sanitizeSubtitle(textBody, targetUrl.href);
              // sanitizeVtt/sanitizeSrt return { body, dropped } — extract the body.
              const clean = typeof sanitized === 'string' ? sanitized : String(sanitized?.body ?? '');
              logger.log(`[${ADDON_NAME}] proxy subsan ${targetUrl.hostname}${targetUrl.pathname.slice(0, 40)} ${rawBody.length}B → ${Buffer.byteLength(clean)}B`);
              res.status(200);
              res.setHeader('Content-Type', looksSrt && !looksVtt ? 'application/x-subrip; charset=utf-8' : 'text/vtt; charset=utf-8');
              res.setHeader('Content-Length', Buffer.byteLength(clean));
              res.setHeader('Access-Control-Allow-Origin', '*');
              res.send(clean);
              return;
            } catch (e) {
              logger.error(`[${ADDON_NAME}] proxy subsan failed for ${targetUrl.hostname}: ${e?.message || e} — serving raw`);
            }
          }
        }

        // /stream/ path but not HLS — could be an MP4 or other video format.
        // If the content is small (< 1MB), it might be a redirect page or error.
        // If it's large, stream it directly.
        if (urlIsStream) {
          // Task 591: dual-shape header read — the plain-fetch fallback tier
          // wraps headers as { get(k) } (see the alt m3u8Res above); the old
          // got-only property read parsed 0 there, skipped this small-body
          // relay, and re-fetched the same URL a second time in streaming
          // mode. Mirrors the 4149 sibling which already handled both shapes.
          const contentLength = parseInt((m3u8Res.headers?.['content-length'] || m3u8Res.headers?.get?.('content-length')) || '0');
          if (contentLength > 0 && contentLength < 1024 * 1024) {
            // Small response — serve as-is (might be a redirect or error page)
            // Task 167: raw buffer (byte-identical), not the utf8 string.
            res.status(200);
            let ct = m3u8Res.headers?.['content-type'] || m3u8Res.headers?.get?.('content-type') || 'application/octet-stream';
            // run-5 fix: html-ish upstream body ships inert on this early-return
            // exit too (the r22 streaming-path check never runs on this branch).
            const neut = neutralizeHtmlRelay(ct);
            if (neut) { ct = neut.contentType; res.setHeader('Content-Disposition', neut.disposition); }
            res.setHeader('Content-Type', ct);
            res.setHeader('Content-Length', rawBody.length);
            res.send(rawBody);
            return;
          }
          // Large response — fall through to streaming mode
        }

        // forceHls but response wasn't HLS (HEAD said it might be, but body
        // doesn't start with #EXTM3U). Serve the buffered body directly.
        // HEAD already confirmed it's not a large video file (Content-Type
        // would have been video/* and forceHls would have been cleared).
        // Task 167: relay the RAW BUFFER — this is the make-or-break relay
        // for Atlantic Helios/Aphrodite trees (hls=1 children): AES-128 key
        // URIs and every segment ride m3u8-pattern URLs, and a string relay
        // here utf8-mangled them (measured: 16-byte key → 30 bytes starting
        // EF BF BD = U+FFFD; TS segments lost the 0x47 sync class) → mpv
        // "Error when loading first segment" exactly as user-reported.
        if (forceHls) {
          res.status(200);
          let ct = m3u8Res.headers?.['content-type'] || m3u8Res.headers?.get?.('content-type') || 'application/octet-stream';
          // run-5 fix: html-ish upstream body ships inert on this early-return
          // exit too (the decoy guard does not key on forceHls, so an attacker
          // HTML host reaches this buffered relay with its own Content-Type).
          const neut = neutralizeHtmlRelay(ct);
          if (neut) { ct = neut.contentType; res.setHeader('Content-Disposition', neut.disposition); }
          res.setHeader('Content-Type', ct);
          res.setHeader('Content-Length', rawBody.length);
          res.send(rawBody);
          return;
        }
      }
    }

    // Non-m3u8 content — stream directly to avoid OOM on Render's 512MB tier
    // Task 60: some CDNs (acek-cdn for HDHub4u 4K) intermittently 502/503/504
    // on SEGMENT requests while the same URL succeeds seconds later. One
    // idempotent retry (700ms backoff) converts those blips into a brief
    // pause instead of an mpv stall ("stuck on loading").
    // Task 143: got's `timeout.request` is a WHOLE-REQUEST timer that INCLUDES
    // the body transfer (measured: a stream died at exactly 30.0s with 121KB
    // of 200KB transferred) — every proxied segment/MP4 whose body took >30s
    // was killed MID-TRANSFER, surfacing to the player as "Empty segment" /
    // playback errors on EVERY proxied source. Replace it with per-PHASE
    // timers: `response` bounds the header phase, `socket` aborts only STALLED
    // transfers (no bytes for 60s). Long healthy downloads are never killed.
    const streamOnce = async () => {
      // Task 647: every upstream start — the first attempt AND every retry
      // rung below — takes a per-host start slot, so a parallel downloader's
      // connections begin spread instead of stampeding the upstream's per-IP
      // throttle into a 429.
      await awaitUpstreamGap(targetUrl.hostname);
      const s = gotScraping.stream(targetUrl.href, {
        headers: proxyHeaders,
        timeout: { response: 20000, socket: 60000 },
        throwHttpErrors: false,
        followRedirect: true,
        isStream: true,
        http2: false,  // Avoid GOAWAY errors from HTTP/2 servers
      });
      return s;
    };
    let stream = await streamOnce();

    // Wait for the response headers
    const awaitResponse = (s) => new Promise((resolve, reject) => {
      let settled = false;
      // Timeout if no response in 15s — cleared on settle so retry rounds
      // don't stack dead 15s timers and a late fire can't hit a reused socket.
      const t = setTimeout(() => { if (!settled) { settled = true; reject(new Error('proxy response timeout')); } }, 15000);
      s.on('response', (resp) => {
        if (settled) return;
        // Task 253 run-2 (confirmed high: proxy-range-proxy-unauth-full-read-ssrf):
        // the got stream branch followed redirects internally with NO final
        // check — public->private 302 chains relayed the internal body. Name
        // check + DNS re-check of the FINAL host; a refusal destroys the
        // stream before any byte is piped to the player.
        (async () => {
          try {
            await assertEgressFinalHop(resp);
            if (!settled) { settled = true; clearTimeout(t); resolve(resp); }
          } catch (e) {
            try { s.destroy(); } catch {}
            if (!settled) { settled = true; clearTimeout(t); reject(e); }
          }
        })();
      });
      s.on('error', (err) => { if (!settled) { settled = true; clearTimeout(t); reject(err); } });
    });

    let response;
    try {
      response = await awaitResponse(stream);
      if (response.statusCode >= 500 && response.statusCode <= 504) {
        // Retryable upstream blip — destroy and re-issue once.
        const st = response.statusCode;
        try { stream.destroy(); } catch {}
        await new Promise(r => setTimeout(r, 700));
        stream = await streamOnce();
        response = await awaitResponse(stream);
        logger.log(`[${ADDON_NAME}] proxy retry after upstream ${st} → ${response.statusCode} for ${targetUrl.hostname}`);
      }
    } catch (e) {
      try { stream.destroy(); } catch {}
      // (Task 176 stellar tarpit-retry arm REMOVED 2026-10 — source removed.)
      throw e;
    }

    // Task 153: Atlantic payload segment/playlist fallback — the payload
    // gateway 429-gates got-scraping's TLS fingerprint (see the buffered
    // branch's plain-client path). When the streaming path still lands >=400
    // for those hosts, retry once with plain undici fetch and pipe through
    // UNBUFFERED (segments can be large — never buffer them on 512MB).
    // (Task 176 stellar >=400 fallback arm REMOVED 2026-10 — source removed.)
    if (isAtlanticPayload && response.statusCode >= 400) {
      try { stream.destroy(); } catch {}
      if (await proxyPlainFetchPipe(res, targetUrl, proxyHeaders, 'atlantic')) return;
    }

    // Task 308: mapple-class 403 on the STREAMING path — segments/MP4s whose
    // URLs match no m3u8 pattern land here without nua=1 (cards stamped before
    // the propagation existed, or first-level requests). Measured unlock:
    // same request minus User-Agent (Referer/Origin kept) → 200. One UA-less
    // plain-fetch retry, unbuffered pipe; generic — fires only on 403 with a
    // UA still present, never for nua=1 requests (they never send a UA).
    if (response.statusCode === 403 && !nua && proxyHeaders['User-Agent']) {
      try { stream.destroy(); } catch {}
      const noUaHeaders = { ...proxyHeaders };
      delete noUaHeaders['User-Agent'];
      if (await proxyPlainFetchPipe(res, targetUrl, noUaHeaders, 'nua 403-retry')) return;
    }

    // Task 486: WAF-FLAP RETRY (streaming path) — the same measured 200↔403
    // per-request flap on the transcode.cfd edge family as the buffered
    // branch's Task-486 ladder above. The 5xx rung and the UA-less 403 rung
    // above fire INSIDE the block window; ONE time-spaced re-issue after
    // 1.2s rides out short phases. Bounded: a single extra attempt, and a
    // failed re-issue keeps the ORIGINAL failure response so the error path
    // below stays byte-identical.
    // Task 488: a single 1.2s re-issue still lands inside some block phases
    // (the buffered path's measured ladder spaces 800ms/2s/3.5s and segments
    // are the highest-frequency surface — every failed segment surfaces the
    // WAF splash body in the player). SECOND spaced re-issue at +2.5s.
    // Bounded: two extra attempts total, only after every existing rung
    // failed with 403/429, first <400 wins; the final failure path below is
    // byte-identical (a failed re-issue keeps the original failure).
    if (response.statusCode === 403 || response.statusCode === 429) {
      const flapStatus = response.statusCode;
      for (const flapDelay of [1200, 2500]) {
        try { stream.destroy(); } catch {}
        await new Promise(r => setTimeout(r, flapDelay));
        try {
          stream = await streamOnce();
          response = await awaitResponse(stream);
          logger.log(`[${ADDON_NAME}] proxy waf-flap retry after ${flapStatus} → ${response.statusCode} for ${targetUrl.hostname} (+${flapDelay}ms)`);
          if (response.statusCode < 400) break;
        } catch (e) {
          try { stream.destroy(); } catch {}
          logger.log(`[${ADDON_NAME}] proxy waf-flap retry failed after ${flapStatus} for ${targetUrl.hostname}: ${e?.message || e}`);
        }
      }
    }
    // Task 647: the DOWNLOAD-class 429 rung — the Task-488 flap ladder's
    // 1.2s/2.5s spacing rides out WAF phases, but a REAL per-IP throttle
    // window (the downloader's stampede class) lasts seconds. ONE bounded
    // extra attempt honoring the upstream's own Retry-After (capped 8s — a
    // download tolerates the wait; the start-gap above makes this rung rare).
    // A failed attempt falls through to the byte-identical error path below.
    if (response.statusCode === 429) {
      const raRaw = parseInt(String((response.headers && response.headers['retry-after']) || ''), 10);
      const raWait = Number.isFinite(raRaw) && raRaw > 0 ? Math.min(raRaw * 1000, 8000) : 4000;
      logger.log(`[${ADDON_NAME}] proxy 429 retry-after rung waiting ${raWait}ms for ${targetUrl.hostname}`);
      try { stream.destroy(); } catch {}
      await new Promise(r => setTimeout(r, raWait));
      try {
        stream = await streamOnce();
        response = await awaitResponse(stream);
        logger.log(`[${ADDON_NAME}] proxy 429 retry-after rung → ${response.statusCode} for ${targetUrl.hostname}`);
      } catch (e) {
        try { stream.destroy(); } catch {}
        logger.log(`[${ADDON_NAME}] proxy 429 retry-after rung failed for ${targetUrl.hostname}: ${e?.message || e}`);
      }
    }
    if (response.statusCode >= 400) {
      logger.error(`[${ADDON_NAME}] proxy upstream ${response.statusCode} for ${targetUrl.hostname}`);
      stream.destroy();
      // Task 651 — THE EGRESS-INVERSION FAIL-OPEN for workers.dev video finals.
      // Measured on prod 1.9.470 (2026-12-01, the owner's COTW 4khdhub card):
      // a freshly-minted workers.dev token answered 206 video/x-matroska
      // (bytes 0-1023/51950266562) from a non-Render egress while EVERY fetch
      // from Render's shared IP answered 403 — and every retry rung above
      // (Task-308 UA-less, Task-486/488 spaced re-issues) re-issues from the
      // SAME blocked egress, so no server-side ladder can recover. 302 the
      // player to the raw final: their fetch rides their OWN IP (the
      // Task-641 player-side decay curve 403@+41s → 206@+44s applies; a
      // re-click re-mints via /dl). Scoped: 403 + *.workers.dev only,
      // pre-stream (the upstream stream is already destroyed; zero bytes ever
      // reached this response). The raw target is not a /proxy URL → no
      // redirect loop; same-URL-raw (not a fresh-master hop — the Task-493-r3
      // segment-loop class does not apply).
      if (response.statusCode === 403 && /\.workers\.dev$/i.test(targetUrl.hostname)) {
        logger.log(`[${ADDON_NAME}] proxy 403 on workers.dev from this egress — 302 the player to the raw final ${targetUrl.hostname}`);
        return res.redirect(302, targetUrl.href);
      }
      // For workers.dev 403 (expired token) or text/html responses (redirect pages),
      // return a clean error so Stremio can try the next stream automatically.
      // Don't return 502 (looks like server error) — return the actual status.
      const ct = (response.headers['content-type'] || '').toLowerCase();
      if (response.statusCode === 403 || ct.includes('text/html') || ct.includes('text/plain')) {
        return res.status(response.statusCode).send(`Upstream error: ${response.statusCode}`);
      }
      return res.status(response.statusCode).send(`Upstream error: ${response.statusCode}`);
    }

    // ———— Task 60: subtitle files served through /proxy get NORMALIZED ————
    // natsuki (hls.lol) SRT files ship malformed cues ("0:00:00,00" — hours
    // not zero-padded, 2-digit milliseconds) as text/plain; mpv drops or
    // zero-duration-renders them → "subtitles not working" on every source.
    // Buffer small .srt/.vtt targets, convert to valid WebVTT, serve as
    // text/vtt. Already-valid VTT passes through the normalizer unchanged.
    const subPath = targetUrl.pathname.toLowerCase();
    if (subPath.endsWith('.srt') || subPath.endsWith('.vtt')) {
      try { stream.destroy(); } catch {} // release the passthrough connection
      // Fetch+convert, with two fallbacks (Task 60 production evidence: natsuki
      // hls.lol 403s headerless requests, and CF sometimes KILLS got-scraping's
      // browser-TLS fingerprint mid-flight from Render — the Task 54 fix3
      // salsa class). Order: got-scraping (CF bypass) → plain fetch → raw
      // stream passthrough (pre-Task-60 behavior; a working subtitle served
      // raw beats a 502).
      // r14 wave-2 (R14-07): a body-cap refusal (EGRESS_PAYLOAD_TOO_LARGE) is a
      // deterministic upstream property — no other rung can change it — so it
      // must be TERMINAL instead of falling through and re-dialing the same
      // oversized URL on the next rung (the run-13 'cap refusal routes into the
      // uncapped rung' class; here the end of that chain was the unbounded raw
      // passthrough).
      let subTooLarge = false;
      let subText = null;
      try {
        // Task 253 run-2: bounded buffered read + post-redirect final-hop check
        const subRes = await boundedGotBuffer(targetUrl.href, {
          headers: proxyHeaders,
          timeout: { request: 20000 },
          throwHttpErrors: false,
          followRedirect: true,
          http2: false,
        });
        await assertEgressFinalHop(subRes);
        if (subRes.statusCode < 400) subText = subRes.body.toString('utf8');
      } catch (e) {
        if (e?.code === 'EGRESS_PAYLOAD_TOO_LARGE') subTooLarge = true;
        /* else fall through to plain fetch */
      }
      if (subText === null) {
        try {
          // Task 335: connect-time-guarded rung (see guardedFetch above).
          const alt = await guardedFetch(targetUrl.href, {
            headers: proxyHeaders,
            redirect: 'follow',
            signal: AbortSignal.timeout(15000),
          });
          // Task 253 run-2: final-hop check (name + DNS) + bounded read
          await assertEgressFinalHop(alt);
          if (alt.ok) {
            const r2 = alt.body.getReader(); const c2 = []; let t2 = 0; let over2 = false;
            for (;;) {
              const { done, value } = await r2.read();
              if (done) break;
              t2 += value.byteLength;
              if (t2 > PROXY_BUFFER_CAP) { over2 = true; try { await r2.cancel(); } catch {} break; }
              c2.push(Buffer.from(value));
            }
            if (over2) throw Object.assign(new Error('EGRESS_PAYLOAD_TOO_LARGE'), { code: 'EGRESS_PAYLOAD_TOO_LARGE' });
            subText = Buffer.concat(c2).toString('utf8');
          }
        } catch (e) {
          if (e?.code === 'EGRESS_PAYLOAD_TOO_LARGE') subTooLarge = true;
          /* else fall through to raw passthrough */
        }
      }
      // R14-07: terminal too-large — refuse honestly instead of herding the
      // oversized body onto the raw passthrough stream rung (which would relay
      // it verbatim; a >12MB "subtitle" is not a subtitle).
      if (subTooLarge) {
        logger.error(`[${ADDON_NAME}] proxy subtitle upstream body exceeds the ${PROXY_BUFFER_CAP} cap — refusing ${targetUrl.hostname}`);
        return res.status(502).send('Upstream payload too large for the subtitle path');
      }
      if (subText !== null) {
        try {
          const { toWebVtt } = await import('./utils/subtitle-normalize.cjs');
          const vtt = toWebVtt(subText);
          res.status(200);
          res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Length', Buffer.byteLength(vtt));
          return res.send(vtt);
        } catch (e) {
          logger.error(`[${ADDON_NAME}] proxy subtitle normalize failed: ${e.message}`);
          if (!res.headersSent) return res.status(502).send('Subtitle proxy error');
          return;
        }
      }
      // Raw passthrough fallback — fetch failed both ways; stream the body
      // unconverted (old behavior) so the track at least loads where possible.
      logger.log(`[${ADDON_NAME}] proxy subtitle: both fetches failed — raw passthrough for ${targetUrl.hostname}`);
      const rawStream = gotScraping.stream(targetUrl.href, {
        headers: proxyHeaders,
        // Task 143: per-phase timers — see the /proxy streamOnce comment.
        timeout: { response: 20000, socket: 60000 },
        throwHttpErrors: false,
        followRedirect: true,
        isStream: true,
        http2: false,
      });
      try {
        const rawResp = await new Promise((resolve, reject) => {
          rawStream.on('response', (resp) => {
            // Task 253 run-2: post-redirect final-hop egress check
            assertEgressFinalHop(resp).then(() => resolve(resp)).catch((e) => { try { rawStream.destroy(); } catch {} reject(e); });
          });
          rawStream.on('error', (err) => reject(err));
          setTimeout(() => reject(new Error('subtitle raw passthrough timeout')), 15000);
        });
        if (rawResp.statusCode >= 400) {
          try { rawStream.destroy(); } catch {}
          return res.status(rawResp.statusCode).send(`Upstream error: ${rawResp.statusCode}`);
        }
        res.status(rawResp.statusCode);
        const rawCt = rawResp.headers['content-type'];
        // run-8 security-audit fix (confirmed medium proxy-html-ct-relay-exits-unneutralized):
        // this raw passthrough exit relayed the upstream Content-Type verbatim —
        // a >12MB text/html body at an attacker .srt/.vtt URL herds the request
        // onto this uncapped stream rung and served attacker HTML with an
        // explicit text/html CT from this origin (nosniff inert vs explicit CT).
        // Same shared neutralizer as the six existing exits — only html/xhtml
        // CTs are rewritten; legit subtitle CTs (text/vtt, x-subrip, text/plain,
        // application/octet-stream) pass untouched.
        const rawNeutral = neutralizeHtmlRelay(rawCt);
        if (rawNeutral) {
          res.setHeader('Content-Type', rawNeutral.contentType);
          res.setHeader('Content-Disposition', rawNeutral.disposition);
        } else if (rawCt) {
          res.setHeader('Content-Type', rawCt);
        }
        rawStream.pipe(res);
        rawStream.on('error', () => { try { res.end(); } catch {} });
        return;
      } catch (e) {
        try { rawStream.destroy(); } catch {}
        if (!res.headersSent) return res.status(502).send('Subtitle proxy error');
        return;
      }
    }

    // Forward status code and headers
    res.status(response.statusCode);
    const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition'];
    for (const h of forwardHeaders) {
      const v = response.headers[h];
      if (v) res.setHeader(h, v);
    }

    // Some upstreams serve MPEG-TS segments with Content-Type:
    // application/vnd.ms-excel — override to video/mp2t.
    // This must happen BEFORE the stream starts piping.
    const preCt = (response.headers['content-type'] || '').toLowerCase();
    const preSegPath = targetUrl.pathname.toLowerCase();
    if (preCt.includes("vnd.ms-excel")) {
      // Override Content-Type for .xls segments — don't pipe, send manually
      stream.destroy();
      try {
        // Task 253 run-2: bounded buffered read + post-redirect final-hop check
        const bufRes = await boundedGotBuffer(targetUrl.href, {
          headers: proxyHeaders,
          timeout: { request: 30000 },
          throwHttpErrors: false,
          followRedirect: true,
          http2: false,
        });
        await assertEgressFinalHop(bufRes);
        if (!res.headersSent) {
          res.status(200);
          res.removeHeader('Content-Type');
          res.setHeader('Content-Type', 'video/mp2t');
          res.setHeader('Content-Length', bufRes.body.length);
          res.end(bufRes.body);
        }
        return;
      } catch (e) {
        if (!res.headersSent) res.status(502).send('Proxy error');
        return;
      }
    }
    // PlayIMDb segments return Content-Type: text/html — override to video/mp2t
    if (preCt.includes('text/html') && (preSegPath.includes('/content/') || preSegPath.endsWith('.html') || preSegPath.includes('page-'))) {
      stream.destroy();
      try {
        // Task 253 run-2: bounded buffered read + post-redirect final-hop check
        const bufRes = await boundedGotBuffer(targetUrl.href, {
          headers: proxyHeaders,
          timeout: { request: 30000 },
          throwHttpErrors: false,
          followRedirect: true,
          http2: false,
        });
        await assertEgressFinalHop(bufRes);
        if (!res.headersSent) {
          res.status(200);
          res.removeHeader('Content-Type');
          res.setHeader('Content-Type', 'video/mp2t');
          res.setHeader('Content-Length', bufRes.body.length);
          res.end(bufRes.body);
        }
        return;
      } catch (e) {
        if (!res.headersSent) res.status(502).send('Proxy error');
        return;
      }
    }

    // AniPriv8 segments return Content-Type: image/png when Range is requested
    // (server bug). The body is valid MPEG-TS — override Content-Type so
    // Stremio's HLS player accepts it.
    if (urlIsAniPriv8) {
      const ct2 = (response.headers['content-type'] || '').toLowerCase();
      if (ct2.includes('image/png') || ct2.includes('application/octet-stream') || !ct2) {
        res.setHeader('Content-Type', 'video/mp2t');
      }
    }

    // PlayIMDb segments return Content-Type: text/html (server quirk).
    // The body is valid MPEG-TS data — override to video/mp2t so Stremio's
    // HLS player accepts it. Without this, Stremio shows "stuck on loading"
    // because it refuses to play text/html as video.
    // Also apply to any .html segment URLs from HLS playlists (PlayIMDb uses
    // page-N.html for segment names).
    const ct = (response.headers['content-type'] || '').toLowerCase();
    const segPath = targetUrl.pathname.toLowerCase();
    if (ct.includes('text/html') && (segPath.includes('/content/') || segPath.endsWith('.html') || segPath.includes('page-'))) {
      res.setHeader('Content-Type', 'video/mp2t');
    }
    if (ct.includes('vnd.ms-excel') || ct.includes('application/vnd.ms-excel')) {
      res.removeHeader('Content-Type');
      res.setHeader('Content-Type', 'video/mp2t');
    }
    // r22 security-audit run-1 (confirmed medium: proxy-upstream-content-type-xss):
    // any OTHER html/xhtml upstream response was relayed with its own CT —
    // attacker HTML executed in this origin's browser context (no CSP on
    // /proxy). The media-path rewrites above stay untouched; every remaining
    // html-ish relay ships inert (octet-stream + attachment can never render).
    const relayedCt = String(res.getHeader('Content-Type') || '').toLowerCase();
    if (/text\/html|application\/xhtml/.test(relayedCt)) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="download.bin"');
    }

    // Stream the body — pipe directly to avoid buffering in memory
    stream.pipe(res);
    stream.on('error', () => { try { res.end(); } catch {} });
  } catch (err) {
    // Task 500: the buffered-path deadline marker gets its own honest verdict
    // (504) — the generic 502 would mask "upstream stalled mid-body" as a
    // generic proxy failure in Diagnose telemetry.
    if (err?.code === 'PROXY_BUFFERED_DEADLINE') {
      logger.error(`[${ADDON_NAME}] proxy buffered deadline fired — upstream stalled without completing`);
      if (!res.headersSent) res.status(504).send('Upstream stalled (bounded buffered deadline)');
      else try { res.end(); } catch {}
      return;
    }
    logger.error(`[${ADDON_NAME}] proxy error: ${err.message}`);
    if (!res.headersSent) res.status(502).send('Proxy error');
    else try { res.end(); } catch {}
  }
});

// ============================================================================
// /range-proxy — Range-translation proxy for CDNs that IGNORE Range headers
// (e.g. video-downloads.googleusercontent.com, lh3.googleusercontent.com).
//
// Google's video-downloads.googleusercontent.com returns HTTP 200 with the
// FULL file regardless of any Range header sent. This breaks video seeking
// in Stremio because the player needs 206 Partial Content + Content-Range
// to scrub to a specific timestamp.
//
// This endpoint:
//   1. Receives Stremio's Range header (e.g. bytes=5000000-10000000)
//   2. Fetches the FULL file from upstream as a stream (no Range sent upstream)
//   3. Uses a byte-counting Transform stream to:
//      - Drop bytes 0 to Range.start-1
//      - Pipe bytes Range.start to Range.end (or EOF) to Stremio
//   4. Returns 206 Partial Content + Content-Range + Accept-Ranges: bytes
//      + correct Content-Length so Stremio can seek properly.
//
// When no Range is sent, pipes the whole file with 200 + Accept-Ranges: bytes
// so Stremio knows it CAN seek on the next request.
//
// Performance note: seeking to a late position (e.g. byte 5GB of a 6GB file)
// requires downloading 5GB from upstream first. This is slow but WORKS —
// better than no seeking at all. Most playback starts from byte 0 (fast).
// ============================================================================
// ============== SUBTITLE SANITIZER (/subfix, Task 143) ==============
// Task 143: subtitle tracks whose upstream files carry AD-SPAM cue blocks
// (measured live: granite/cache.vdrk.site injects "Visit hoofoot.ru to watch
// all sports livestream…" into EVERY language of EVERY title — the direct
// cause of the user's "subtitles show random words" report) and empty cue
// blocks are fetched once, stripped, cached 6h and served clean. Text-only:
// tiny payloads, aggressively cacheable. Callers today: sources that pre-wrap
// their own subtitle URLs (Gogo, CineLite — CDN Referer needed) route their
// tracks through this endpoint.
app.get('/subfix',
  // Task 321: same missing-tier finding as /extract — server-side fetch relay,
  // now tiered with the identical doctrine shape (per-client + global, ENV-tunable).
  mkTier(envNum(process.env.SUBFIX_RATE_LIMIT_GLOBAL, 120), () => 'global', 'subfix-global'),
  mkTier(envNum(process.env.SUBFIX_RATE_LIMIT_PER_CLIENT, 30), xffClientKey, 'subfix-per-client'),
  async (req, res) => {
  const rawUrl = req.query.url;
  if (!rawUrl) return res.status(400).send('Missing url parameter');
  let targetUrl;
  try { targetUrl = new URL(rawUrl); } catch { return res.status(400).send('Invalid url parameter'); }
  // Same-host guard: only allow http(s) upstreams (no file:, no self-feed loops
  // through /proxy itself — a /subfix?url=<…/subfix…> loop would recurse).
  if (!/^https?:$/.test(targetUrl.protocol)) return res.status(400).send('Unsupported protocol');
  // run-7 hardening: canonicalize like the /range-proxy sibling guard —
  // express default routing maps /SUBFIX and /subfix/ onto this handler too.
  // Task 394 (audit-cf-run1 hardening: subfix-percent-encoded-self-bypass):
  // the raw pathname test missed the percent-encoded spelling —
  // /subfix?url=https://host/%73ubfix routes HERE (express decodes the path
  // before matching) while targetUrl.pathname is the RAW '/%73ubfix', which
  // matches nothing — an unbounded self-feed loop. Decode once (malformed
  // escapes keep the raw form) and test BOTH spellings, plus the Task-394
  // self-host refusal below (the strongest form of the same law).
  let decodedPathname = targetUrl.pathname;
  try { decodedPathname = decodeURIComponent(targetUrl.pathname); } catch { /* raw */ }
  if (/\/subfix(?:\/|\?|$)/i.test(targetUrl.pathname) || /\/subfix(?:\/|\?|$)/i.test(decodedPathname)) return res.status(400).send('Refusing recursive subfix');
  // Task 253 run-2 (confirmed high: subfix-unauth-ssrf-full-read-no-egress-guard):
  // /subfix relays the fetched body to the caller, so it enforces the SAME
  // shared egress policy as /proxy — private/loopback/metadata targets refused
  // at entry (the transports' final-URL checks live in subSanitize.cjs).
  if (!isPublicHttpUrl(targetUrl)) return res.status(400).send('Only public http(s) URLs can be proxied');
  try { await assertPublicDns(targetUrl.hostname); } catch { return res.status(400).send('That host resolves to a private address and cannot be proxied'); }
  // Task 394 (audit-cf-run1 hardening: proxy-self-path-recursion): refuse
  // targets pointing back at this deployment (the /subfix loop, dead).
  if (isSelfTargetHost(targetUrl.hostname, req)) return res.status(400).send('Proxied URLs cannot point back at this host');

  const { fetchClean } = createRequire(import.meta.url)('./utils/subSanitize.cjs');
  try {
    const out = await fetchClean(targetUrl.href, {
      referer: req.query.referer || undefined,
      origin: req.query.origin || undefined,
      fetcher,
      ctx: { hostUrl: hostUrlFromReq(req), id: req.headers['x-request-id'] || '', ip: req.ip },
    });
    res.setHeader('Content-Type', out.ct);
    // Clean subtitle bodies are stable for hours — long public cache like the
    // stream JSON, but shorter than the 6h in-process TTL (deploy rotations).
    // Task 177: only SUCCESS responses get the 30min player/CDN cache — the
    // old code set the header before checking status, so an upstream 502 body
    // was cached by the player/CDN for 30 minutes, keeping dead tracks dead
    // far beyond the server-side (non-caching) failure window.
    if (out.status === 200) res.setHeader('Cache-Control', 'public, max-age=1800');
    else res.setHeader('Cache-Control', 'no-store');
    res.status(out.status).send(out.body);
  } catch (e) {
    // Task 178: message-only logging hid a "Invalid status code: undefined"
    // class (Node http ServerResponse) — keep the top stack frames so the
    // throwing line is visible in prod logs.
    logger.error(`[${ADDON_NAME}] subfix error: ${e?.message || e} :: ${String(e?.stack || '').split('\n').slice(1, 4).join(' | ')}`);
    res.status(502).send('subfix failed');
  }
});

app.get('/range-proxy', async (req, res) => {
  // Task 54: same playback-priority marking as /proxy above.
  playbackGate.begin();
  res.on('close', () => playbackGate.end());
  const rawUrl = req.query.url;
  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  let targetUrl;
  try {
    targetUrl = new URL(rawUrl);
  } catch {
    return res.status(400).send('Invalid url parameter');
  }

  // Task 252 security-audit run-1: same egress policy as /proxy — the Range
  // relay must not reach private/loopback/link-local targets.
  if (!isPublicHttpUrl(targetUrl)) {
    return res.status(400).send('Only public http(s) URLs can be proxied');
  }
  try {
    await assertPublicDns(targetUrl.hostname);
  } catch { return res.status(400).send('That host resolves to a private address and cannot be proxied'); }
  // Task 394 (audit-cf-run1 hardening: proxy-self-path-recursion): refuse
  // self-feeding range-proxy chains (same law as /proxy above).
  if (isSelfTargetHost(targetUrl.hostname, req)) {
    return res.status(400).send('Proxied URLs cannot point back at this host');
  }

  logger.log(`[${ADDON_NAME}] range-proxy ${targetUrl.hostname}${targetUrl.pathname.slice(0, 50)}`);

  // Task 62: google-family targets are REDIRECTED, not proxied. Measured live
  // (production evidence across 3 rounds x 16 card classes): google serves the
  // proxy request headers + first bytes, then HARD-STALLS the body forever
  // when the client is a datacenter IP (Render) — an escalation of the
  // 0.3-3.5Mbps throttle documented in Task 60. Every google card proxied
  // through Render died at frame 0-1. The SAME token fetched directly from a
  // non-datacenter IP (the user's device) streams at full speed — that is the
  // historic google-direct behavior that played 4K. Redirect the player to
  // the target URL: zero Render exposure (CPU/bandwidth/egress-IP), playback
  // via the user's own connection. google responds 200-no-range to the player
  // → libavformat marks the stream non-seekable and plays linearly (exactly
  // the historic working case); the /range-proxy Range-translation machinery
  // below remains for every OTHER Range-ignoring host.
  if (/(^|\.)google(usercontent)?\.com$/i.test(targetUrl.hostname)) {
    logger.log(`[${ADDON_NAME}] range-proxy: google-family target — 302 to direct (datacenter stall bypass)`);
    return res.redirect(302, targetUrl.href);
  }

  // Task 285 (user: 'cinewave pixeldrain streams stuck on loading screen'):
  // the pixeldrain bypass mirror (cdn.pixeldrain.eu.cc — what the Task 197
  // StreamResolver wrappers ship) 302s to rotating cdnNN nodes that IGNORE
  // Range and INTERMITTENTLY stall the HEADER phase against datacenter egress
  // — GET and HEAD both hang 0-byte (reproduced 4x live 2026-10-15), so the
  // in-handler node re-roll below still burns 3×15s and the deep-seek origin
  // fallback proxies multi-GB files through Render. The official API
  // (pixeldrain.com/api/file/<id>) honors Range (206 + Content-Range +
  // video/matroska measured at full speed from a residential IP) — the exact
  // contract of the proven google-family 302 above. 302 the player straight
  // to the official API: prefer the card's own &fallback= when it IS the
  // official-API form (host+path pinned, no open-redirect surface); otherwise
  // derive it from the alphanumeric file id in the path. The official API
  // itself is never re-redirected (loop guard); non-id-shaped paths fall
  // through to the proxy machinery.
  if (/(^|\.)pixeldrain\.(com|dev|eu\.cc)$/i.test(targetUrl.hostname)
    && !(/^pixeldrain\.com$/i.test(targetUrl.hostname) && /^\/api\/file\//.test(targetUrl.pathname))) {
    const fbRaw = typeof req.query.fallback === 'string' ? req.query.fallback : '';
    const fbOfficial = /^https?:\/\/pixeldrain\.com\/api\/file\/[A-Za-z0-9]{5,}\/?$/i.exec(fbRaw);
    // Same path forms the Task 197 pdBypassTarget map handles: /<id>, /u/<id>,
    // /d/<id>, /api/file/<id>. /l/<list> and /zip/<id> (album forms) do NOT
    // match a file id here — they fall through to the proxy honestly.
    const pdId = /^\/(?:u\/|d\/|api\/file\/)?([A-Za-z0-9]{5,})(?:\/|$)/.exec(targetUrl.pathname);
    const pdOfficialHref = fbOfficial ? fbOfficial[0]
      : (pdId ? `https://pixeldrain.com/api/file/${pdId[1]}` : null);
    if (pdOfficialHref) {
      logger.log(`[${ADDON_NAME}] range-proxy: pixeldrain-family target ${targetUrl.hostname} — 302 to official API (bypass-node header stalls)`);
      return res.redirect(302, pdOfficialHref);
    }
  }

  try {
    const { gotScraping } = await import('got-scraping');
    const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

    // Task 62: the HEAD is GONE — under google's flaky windows it burned up
    // to 10s of TTFB (or poisoned the request) on every player open/seek, and
    // Task 60 fix4 already made the upstream GET the single source of truth
    // (it carries the player's Range and its Content-Length/Content-Type/
    // Content-Disposition are adopted below). One flaky roundtrip removed.
    let totalSize = 0;
    let contentType = 'application/octet-stream';
    let contentDisposition = null;

    const rangeHeader = req.headers.range;

    // Step 2: Parse Range header from Stremio (bounds finalized once size is known)
    let rangeStart = 0;
    let rangeEnd = totalSize > 0 ? totalSize - 1 : Number.MAX_SAFE_INTEGER;
    let hasRange = false;

    if (rangeHeader) {
      const m = String(rangeHeader).match(/bytes=(\d*)-(\d*)/);
      if (m) {
        hasRange = true;
        if (m[1]) rangeStart = parseInt(m[1], 10);
        if (m[2] && totalSize > 0) rangeEnd = parseInt(m[2], 10);
        // If start is empty but end is set: suffix range (last N bytes) —
        // only resolvable with a known size; deferred below otherwise.
        if (!m[1] && m[2] && totalSize > 0) {
          rangeStart = Math.max(0, totalSize - parseInt(m[2], 10));
          rangeEnd = totalSize - 1;
        }
        if (totalSize > 0) {
          if (rangeStart >= totalSize) {
            res.status(416);
            res.setHeader('Content-Range', `bytes */${totalSize}`);
            return res.end();
          }
          if (rangeEnd >= totalSize) rangeEnd = totalSize - 1;
        }
      }
    }

    // Step 3: Fetch from upstream — WITH the player's Range header first.
    // Task 60: the old code always fetched the full file and byte-skipped, so
    // ANY seek deep into a huge file (mpv preloading Matroska Cues near the
    // end of a 21GB 4K MKV) meant streaming+discarding tens of GB → the player
    // waited forever = "stuck on loading" for CineFreak/Pantyflix/MoviesDrive
    // 4K cards. Cases:
    //   a) upstream HONORS Range (206) → transparent pipe (true fast seeking);
    //   b) upstream ignores Range (200) and the skip is SMALL (≤ budget) →
    //      byte-skip transform as before (reuses the in-flight stream);
    //   c) upstream ignores Range and the skip is LARGE → connection RESET
    //      (Task 62 — see below; a 4xx status response KILLS libavformat).
    // Task 62: bounded RETRY on the upstream GET header phase. google flaps
    // (measured live: same URL+token 200 in 2.4s through us, 30s timeout
    // direct, intermittent 5xx) — a single blip used to surface as a 5XX to
    // the player = dead card. Retries are SAFE here: no client bytes have
    // flowed before the response headers are adopted.
    const RANGE_SKIP_BUDGET = Math.max(0, parseInt(process.env.RANGE_PROXY_SKIP_BUDGET_MB, 10) || 24) * 1048576;
    const upstreamReqHeaders = { 'User-Agent': UA, 'Accept': '*/*' };
    if (rangeHeader) upstreamReqHeaders['Range'] = String(rangeHeader);

    let upstreamStream = null;
    let upstreamResp = null;
    const UPSTREAM_ATTEMPTS = 3;

    // Task 197: optional secondary upstream — &fallback=<url>, set by the
    // pixeldrain-bypass wrappers StreamResolver builds (Task 197). Reached
    // only when the primary fails the way "infra down" fails: connect error
    // after all retries, or a 5xx/403/429 status. A dead FILE (404/410) is
    // passed through honestly — the file is gone on the origin too (verified:
    // the bypass 404s deleted ids exactly like pixeldrain). Guard blocks
    // self-feeding /range-proxy chains; the parameter adds no new trust
    // surface (anyone could already point `url` at anything).
    const fallbackRaw = typeof req.query.fallback === 'string' ? req.query.fallback : '';
    // Task 253 run-2 (confirmed high: range-proxy-fallback-param-unauth-full-read-ssrf):
    // the Task 197 fallback parameter rides the SAME shared egress policy as url=;
    // recursion guard made case-insensitive + slash-tolerant (express normalizes
    // /RANGE-PROXY and /range-proxy/ onto this handler).
    let fallbackHref = null;
    try {
      const fUrl = fallbackRaw ? new URL(fallbackRaw) : null;
      if (fUrl && isPublicHttpUrl(fUrl) && !/\/range-proxy\/?(\?|$)/i.test(fallbackRaw)
          && !isSelfTargetHost(fUrl.hostname, req)) { // Task 394: self-feeding fallback chains refused too
        await assertPublicDns(fUrl.hostname);
        fallbackHref = fUrl.href;
      }
    } catch { fallbackHref = null; }

    async function acquireUpstream(href, allowPdFallback = true) {
      for (let attempt = 1; attempt <= UPSTREAM_ATTEMPTS; attempt++) {
        const stream = gotScraping.stream(href, {
          headers: upstreamReqHeaders,
          // Task 143: per-phase timers — `request` is a whole-request timer that
          // includes the body (kills long transfers mid-stream at 60s);
          // `response`+`socket` bound the header phase and stalls instead.
          timeout: { response: 20000, socket: 60000 },
          throwHttpErrors: false,
          followRedirect: true,
          isStream: true,
          http2: false,  // HTTP/1.1 for better streaming compatibility
        });
        try {
          const resp = await new Promise((resolve, reject) => {
            stream.on('response', (r) => {
              // Task 253 run-2: post-redirect final-hop egress check — got
              // followed redirects internally with no destination check.
              assertEgressFinalHop(r).then(() => resolve(r)).catch((e) => { try { stream.destroy(); } catch {} reject(e); });
            });
            stream.on('error', (err) => reject(err));
            setTimeout(() => reject(new Error('range-proxy upstream timeout')), 15000);
          });
          if (resp.statusCode >= 500 && attempt < UPSTREAM_ATTEMPTS) {
            logger.error(`[${ADDON_NAME}] range-proxy upstream ${resp.statusCode} (attempt ${attempt}/${UPSTREAM_ATTEMPTS}), retrying`);
            try { stream.destroy(); } catch {}
            await new Promise(r => setTimeout(r, 800));
            continue;
          }
          // Task 197: the pixeldrain bypass CDN (cdn.pixeldrain.eu.cc) 302s to
          // rotating cdnNN nodes whose Range support is INCONSISTENT — measured
          // live 2026-10-06: the SAME node answered 200-full then 206 to
          // identical Range GETs. A 200-full upstream forces the byte-skip
          // path (≤24MB) or the connection-reset fallback (deep seek → linear
          // playback). The 302 target re-rolls per request, so a short retry
          // re-rolls the node — most attempts land a Range-honoring node and
          // the player gets a true native 206 fast seek. On the LAST roll, a
          // DEEP seek (beyond the skip budget, where the reset fallback would
          // kill the seek) instead re-acquires from the &fallback origin —
          // pixeldrain.com honors Range deterministically — making wrapper
          // seek semantics deterministic in practice, not probabilistic.
          if (hasRange && resp.statusCode === 200
            && /(^|\.)pixeldrain\.eu\.cc$/i.test(targetUrl.hostname)) {
            const clNow = parseInt(resp.headers['content-length'] || '0', 10) || 0;
            const deepSeek = clNow > 0 && rangeStart > RANGE_SKIP_BUDGET;
            if (attempt < UPSTREAM_ATTEMPTS) {
              logger.log(`[${ADDON_NAME}] range-proxy: pixeldrain-bypass node ignored Range (attempt ${attempt}/${UPSTREAM_ATTEMPTS}${deepSeek ? ', deep seek' : ''}) — re-rolling node`);
              try { stream.destroy(); } catch {}
              await new Promise(r => setTimeout(r, 250));
              continue;
            }
            if (deepSeek && allowPdFallback && fallbackHref) {
              logger.log(`[${ADDON_NAME}] range-proxy: deep seek beyond skip budget on Range-ignoring bypass node — falling back to origin`);
              try { stream.destroy(); } catch {}
              return await acquireUpstream(fallbackHref, false);
            }
          }
          return { stream, resp };
        } catch (e) {
          try { stream.destroy(); } catch {}
          if (attempt < UPSTREAM_ATTEMPTS) {
            logger.error(`[${ADDON_NAME}] range-proxy upstream connect failed (attempt ${attempt}/${UPSTREAM_ATTEMPTS}): ${e.message}, retrying`);
            await new Promise(r => setTimeout(r, 800));
            continue;
          }
          logger.error(`[${ADDON_NAME}] range-proxy upstream connection failed: ${e.message}`);
          return null;
        }
      }
      return null;
    }

    let acquired = await acquireUpstream(targetUrl.href);
    if (acquired && acquired.resp.statusCode >= 400
      && (acquired.resp.statusCode >= 500 || acquired.resp.statusCode === 403 || acquired.resp.statusCode === 429)
      && fallbackHref) {
      logger.log(`[${ADDON_NAME}] range-proxy: primary upstream ${acquired.resp.statusCode} from ${targetUrl.hostname} — trying fallback`);
      try { acquired.stream.destroy(); } catch {}
      acquired = await acquireUpstream(fallbackHref);
    }
    if (!acquired && fallbackHref) {
      logger.log(`[${ADDON_NAME}] range-proxy: primary upstream down (${targetUrl.hostname}) — trying fallback`);
      acquired = await acquireUpstream(fallbackHref);
    }
    if (!acquired) {
      return res.status(502).send('Upstream connection failed');
    }
    upstreamStream = acquired.stream;
    upstreamResp = acquired.resp;

    if (upstreamResp.statusCode >= 400) {
      logger.error(`[${ADDON_NAME}] range-proxy upstream ${upstreamResp.statusCode}`);
      upstreamStream.destroy();
      return res.status(upstreamResp.statusCode).send(`Upstream error: ${upstreamResp.statusCode}`);
    }

    // Task 285: HEAD short-circuit — Express routes HEAD onto this GET
    // handler, and the old code piped the "body" until upstream EOF before
    // Node's HEAD body-discard could finish the reply: any player/validator
    // probing with HEAD waited out the whole transfer (measured: a 7GB file
    // held HEAD open indefinitely). Mirror the header-phase facts and end
    // immediately — never pipe for HEAD.
    if (req.method === 'HEAD') {
      const headCt = upstreamResp.headers['content-type'];
      upstreamStream.destroy();
      res.status(upstreamResp.statusCode);
      // r22: html-ish HEAD probes ship inert too (same origin-render class).
      if (headCt) {
        if (/text\/html|application\/xhtml/i.test(headCt)) {
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Disposition', 'attachment; filename="download.bin"');
        } else {
          res.setHeader('Content-Type', headCt);
        }
      }
      res.setHeader('Accept-Ranges', 'bytes');
      for (const h of ['content-length', 'content-range', 'content-disposition']) {
        if (upstreamResp.headers[h]) res.setHeader(h, upstreamResp.headers[h]);
      }
      return res.end();
    }

    // Adopt size/type from the GET when HEAD failed (or disagreed).
    // Task 197 FIX (latent): when the upstream HONORED the Range (206), its
    // Content-Length is the PARTIAL length (e.g. 1000), not the file size —
    // adopting it as totalSize made the bounds-finalize below fire a bogus
    // `416 bytes */1000` on EVERY mid-file seek through a honoring upstream.
    // The truth lives in the 206's Content-Range total; Content-Length is
    // only the file size on a 200-full response.
    const upstreamCR = /^(bytes\s+)?(\d+)-(\d+)\/(\d+)/i.exec(upstreamResp.headers['content-range'] || '');
    const upstreamCL = parseInt(upstreamResp.headers['content-length'] || '0', 10);
    if (upstreamCR) {
      totalSize = parseInt(upstreamCR[4], 10);
    } else if (upstreamCL > 0 && (totalSize <= 0 || !hasRange)) {
      totalSize = upstreamCL;
    }
    // Task 197 FIX (latent): on a no-Range request rangeEnd was initialized to
    // MAX_SAFE_INTEGER (size unknown pre-acquisition) and never re-bounded
    // after adoption — the 200 response shipped Content-Length: 9007199254740992.
    if (!hasRange && totalSize > 0) {
      rangeEnd = totalSize - 1;
    }
    if (totalSize > 0 && hasRange) {
      // Finalize bounds now that size is known (covers deferred suffix ranges
      // and the rangeEnd=MAX_SAFE_INTEGER default)
      const m = String(rangeHeader || '').match(/bytes=(\d*)-(\d*)/);
      if (m) {
        rangeStart = m[1] ? parseInt(m[1], 10) : (totalSize - parseInt(m[2] || '0', 10));
        if (!m[1] && m[2]) {
          rangeStart = Math.max(0, totalSize - parseInt(m[2], 10));
          rangeEnd = totalSize - 1;
        } else {
          rangeEnd = m[2] ? parseInt(m[2], 10) : totalSize - 1;
        }
        if (rangeStart >= totalSize) {
          upstreamStream.destroy();
          res.status(416);
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          return res.end();
        }
        if (rangeEnd >= totalSize) rangeEnd = totalSize - 1;
      }
    }
    const contentLength = totalSize > 0 ? (rangeEnd - rangeStart + 1) : 0;

    // Case (a): upstream honored the Range → transparent partial-content pipe.
    if (hasRange && upstreamResp.statusCode === 206) {
      res.status(206);
      const ct2 = upstreamResp.headers['content-type'];
      if (ct2) contentType = ct2;
      // r22: html-ish relay neutralized (see /proxy — origin-render class).
      if (/text\/html|application\/xhtml/i.test(String(contentType))) {
        contentType = 'application/octet-stream';
        contentDisposition = contentDisposition || 'attachment; filename="download.bin"';
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      for (const h of ['content-length', 'content-range']) {
        if (upstreamResp.headers[h]) res.setHeader(h, upstreamResp.headers[h]);
      }
      if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
      upstreamStream.pipe(res);
      upstreamStream.on('error', () => { try { res.end(); } catch {} });
      req.on('close', () => { try { upstreamStream.destroy(); } catch {} });
      return;
    }

    // Case (c): upstream ignored the Range (streaming from byte 0) and the
    // requested offset is beyond what we can cheaply discard → destroy the
    // connection WITHOUT any HTTP status. Task 62: the previous 416 response
    // KILLED playback — libavformat/mpv treats an HTTP error status on a seek
    // as clean EOF, so the Matroska demuxer saw an empty file after the header
    // (duration shown, zero frames ever decoded = "can't play, seek, anything"
    // for every google-card: MoviesDrive/CineFreak/AcerMovies/UHDMovies/Pantyflix).
    // A hard connection RESET, by contrast, makes http_seek() fail at the
    // network layer → ffmpeg restores its saved streaming connection and
    // continues LINEAR playback (verified with a libavformat matrix: 416/403/502
    // all die; connection-reset recovers; the historic google-direct 200-full
    // case plays exactly this way). Shallow seeks (≤ budget) still get real
    // byte-skipped 206s above.
    if (hasRange && totalSize > 0 && rangeStart > RANGE_SKIP_BUDGET) {
      logger.log(`[${ADDON_NAME}] range-proxy: upstream ignores Range, skip ${rangeStart} > budget — connection reset (player falls back to linear playback)`);
      try { upstreamStream.destroy(); } catch {}
      // destroy the socket WITHOUT writing any HTTP status: an error STATUS
      // (416/403/502) is consumed as clean EOF by libavformat and kills the
      // demuxer; a network-level reset is recovered from gracefully.
      res.destroy();
      return;
    }

    // Unknown size + ranged request: honest 200 passthrough of the in-flight
    // upstream stream (old direct-path semantics — never fake a 206).
    if (hasRange && totalSize <= 0) {
      logger.log(`[${ADDON_NAME}] range-proxy: no size known, honest 200 passthrough`);
      res.status(200);
      const ct2 = upstreamResp.headers['content-type'];
      if (ct2) contentType = ct2;
      // r22: html-ish relay neutralized (see /proxy — origin-render class).
      if (/text\/html|application\/xhtml/i.test(String(contentType))) {
        contentType = 'application/octet-stream';
        contentDisposition = contentDisposition || 'attachment; filename="download.bin"';
      }
      res.setHeader('Content-Type', contentType);
      if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
      upstreamStream.pipe(res);
      upstreamStream.on('error', () => { try { res.end(); } catch {} });
      req.on('close', () => { try { upstreamStream.destroy(); } catch {} });
      return;
    }

    // Use the upstream Content-Type if our HEAD didn't get it
    if (upstreamResp.headers['content-type']) {
      contentType = upstreamResp.headers['content-type'];
    }
    // run-5 fix: the final header block had no html-ish branch (unlike its three
    // neutralized siblings) — the no-Range/shallow-Range path relayed upstream
    // text/html with its own CT (origin-render class).
    {
      const neut = neutralizeHtmlRelay(contentType);
      if (neut) { contentType = neut.contentType; contentDisposition = contentDisposition || neut.disposition; }
    }

    // Step 4: Set response headers
    if (hasRange) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${rangeStart}-${rangeEnd}/${totalSize}`);
    } else {
      res.status(200);
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    if (contentLength > 0) res.setHeader('Content-Length', contentLength);
    if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);

    // Step 5 (Task 62 rework): Byte-range translation with ONE mid-stream
    // resume. google blips mid-stream used to end the response after N bytes
    // (player stalls at N). A Range-ignoring upstream always re-sends from
    // byte 0, so a resume re-GETs and discards everything already delivered
    // (rangeStart + bytesPiped) — only attempted while that skip stays inside
    // the same 24MB budget as a fresh shallow seek, at most once.
    let bytesSkipped = 0;
    let bytesPiped = 0;
    let aborted = false;
    let skipTarget = rangeStart;      // absolute offset the current upstream must reach
    let resumedOnce = false;
    let activeUpstream = upstreamStream;

    const { Transform } = await import('stream');
    const rangeTransform = new Transform({
      transform(chunk, encoding, callback) {
        if (aborted) return callback();

        let offset = 0;
        let chunkLen = chunk.length;

        // Skip bytes before skipTarget
        if (bytesSkipped < skipTarget) {
          const need = skipTarget - bytesSkipped;
          if (chunkLen <= need) {
            // Entire chunk is before skipTarget — skip it all
            bytesSkipped += chunkLen;
            return callback();
          }
          // Skip the first 'need' bytes, process the rest
          offset = need;
          chunkLen -= need;
          bytesSkipped += need;
        }

        // Limit to contentLength (Task 591: 0 = unknown size — UNBOUNDED.
        // The old clamp computed remaining = 0 - bytesPiped ≤ 0 and dropped
        // EVERY byte on a no-Range request against a chunked/size-less
        // upstream → empty 200 body, the exact stuck-loading class this
        // route exists to prevent; all three early exits above are
        // hasRange-gated so the no-Range path always reached this clamp.)
        const remaining = contentLength - bytesPiped;
        if (remaining > 0 && chunkLen > remaining) {
          chunkLen = remaining;
        }

        if (chunkLen <= 0) {
          return callback();
        }

        bytesPiped += chunkLen;
        this.push(chunk.slice(offset, offset + chunkLen));

        // If we've piped all requested bytes, end the stream
        if (bytesPiped >= contentLength && contentLength > 0) {
          aborted = true;
          this.push(null);
          try { activeUpstream.destroy(); } catch {}
        }

        callback();
      },
      flush(callback) {
        if (!aborted && bytesPiped < contentLength) {
          // Upstream ended before we got all requested bytes — that's OK,
          // just end the response.
        }
        callback();
      },
    });

    const destroyActive = () => { try { activeUpstream.destroy(); } catch {} };

    // Handle client disconnect
    req.on('close', () => {
      aborted = true;
      destroyActive();
      try { rangeTransform.destroy(); } catch {}
    });

    rangeTransform.on('error', (err) => {
      logger.error(`[${ADDON_NAME}] range-proxy transform error: ${err.message}`);
      try { res.end(); } catch {}
    });

    // Mid-stream error → ONE bounded resume, else end the response.
    const onUpstreamError = (err) => {
      logger.error(`[${ADDON_NAME}] range-proxy upstream stream error: ${err.message}`);
      if (aborted) { try { res.end(); } catch {} return; }
      if (!resumedOnce && bytesPiped < contentLength && (rangeStart + bytesPiped) <= RANGE_SKIP_BUDGET) {
        resumedOnce = true;
        skipTarget = rangeStart + bytesPiped;
        bytesSkipped = 0;
        logger.log(`[${ADDON_NAME}] range-proxy: mid-stream resume from byte ${skipTarget}`);
        (async () => {
          try {
            const retryStream = gotScraping.stream(targetUrl.href, {
              headers: upstreamReqHeaders,
              // Task 143: per-phase timers — see the /range-proxy upstream comment.
              timeout: { response: 20000, socket: 60000 },
              throwHttpErrors: false,
              followRedirect: true,
              isStream: true,
              http2: false,
            });
            const resp = await new Promise((resolve, reject) => {
              retryStream.on('response', (r) => {
                // Task 253 run-2: post-redirect final-hop egress check
                assertEgressFinalHop(r).then(() => resolve(r)).catch((e2) => { try { retryStream.destroy(); } catch {} reject(e2); });
              });
              retryStream.on('error', (e2) => reject(e2));
              setTimeout(() => reject(new Error('resume header timeout')), 15000);
            });
            if (resp.statusCode >= 400) {
              try { retryStream.destroy(); } catch {}
              aborted = true;
              try { res.end(); } catch {}
              return;
            }
            activeUpstream = retryStream;
            retryStream.pipe(rangeTransform);
            retryStream.on('error', (e2) => {
              logger.error(`[${ADDON_NAME}] range-proxy resume stream error: ${e2.message}`);
              aborted = true;
              try { res.end(); } catch {}
            });
            return;
          } catch (e2) {
            logger.error(`[${ADDON_NAME}] range-proxy resume failed: ${e2.message}`);
          }
          aborted = true;
          try { res.end(); } catch {}
        })();
        return;
      }
      aborted = true;
      try { res.end(); } catch {}
    };
    upstreamStream.on('error', onUpstreamError);

    // Pipe: upstream → rangeTransform → response
    upstreamStream.pipe(rangeTransform).pipe(res);
  } catch (err) {
    logger.error(`[${ADDON_NAME}] range-proxy error: ${err.message}`);
    if (!res.headersSent) res.status(502).send('Range proxy error');
    else try { res.end(); } catch {}
  }
});

// (The /reanime-proxy XOR-decryption route REMOVED Task 264 with the ReAnime source;
// the XOR key registry entry in site-secrets.cjs was removed with it.)

// Rewrite relative URLs in an m3u8 playlist to absolute /proxy URLs.
// This ensures the player fetches variant playlists and segments through
// the proxy with the correct Referer — without it, relative URLs resolve
// against the proxy URL itself and return 404.
// ============== Task 153: ATLANTIC PLAY-TIME RE-RESOLVE ==============
// Stremio caches /stream responses for minutes; Atlantic payload URLs rotate
// upstream every ~30-60s (Task 79). A card clicked after that window is dead
// no matter what ship-time validation did. When /proxy catches a dead/non-media
// Atlantic payload fetch it re-runs the scraper HERE (fresh payload, validated,
// stash-populated) and 302s the player to the fresh card. Players follow the
// redirect on the master/playlist fetch. ares=1 marks eligible cards, aretry
// carries "tmdb:type:season:episode", ar=1 (added below) bounds the chain.
let _atlanticCjs = null;
function getAtlanticCjs() {
  if (_atlanticCjs) return _atlanticCjs;
  try { _atlanticCjs = createRequire(import.meta.url)('./nuvio/atlantic.cjs'); } catch { _atlanticCjs = null; }
  return _atlanticCjs;
}

// Task 176 helper — shared plain-undici pipe fallback for gated payload hosts
// (Atlantic). Streams the upstream body through to the player
// UNBUFFERED (segments can be large); returns true when the response was
// handed off, false when the caller must keep its own error path.
async function proxyPlainFetchPipe(res, targetUrl, headers, tag) {
  try {
    // Task 335: connect-time-guarded rung (see guardedFetch above).
    const alt = await guardedFetch(targetUrl.href, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    // Task 265 (CF/security audit): name+DNS final-hop re-check. The old
    // name-only check passed public-NAME→private-IP redirect hops (measured
    // live on loopback: a public-shaped name resolving to 127.0.0.1 relayed
    // the internal body) — the exact Task 253 run-2 class this pipe's
    // siblings were already fixed for. On refusal, cancel the body so no
    // internal byte reaches the player; the outer catch keeps the caller's
    // standard error path.
    try { await assertEgressFinalHop(alt); } catch (e) {
      try { await alt.body?.cancel(); } catch {}
      throw e;
    }
    if (alt.ok && alt.body) {
      const { Readable } = await import('stream');
      res.status(alt.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        // run-8 security-audit fix (confirmed medium proxy-html-ct-relay-exits-unneutralized):
        // this plain-fetch pipe forwarded the upstream content-type verbatim —
        // the mapple 403-retry path funnels attacker text/html
        // here. The shared neutralizer rewrites only html/xhtml CTs; media
        // CTs (mp2t/mp4/m3u8) and subtitle CTs pass untouched.
        if (h === 'content-type') {
          const neutral = neutralizeHtmlRelay(alt.headers.get(h));
          if (neutral) {
            res.setHeader('Content-Type', neutral.contentType);
            res.setHeader('Content-Disposition', neutral.disposition);
            continue;
          }
        }
        const v = alt.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      logger.log(`[${ADDON_NAME}] proxy ${tag} plain-fetch stream fallback OK for ${targetUrl.hostname}`);
      Readable.fromWeb(alt.body).pipe(res);
      return true;
    }
  } catch { /* caller falls through to its standard error response */ }
  return false;
}

async function atlanticReresolve(req) {
  try {
    if (req.query.ar || req.query.ares !== '1') return null; // one retry only
    const parts = String(req.query.aretry || '').split(':');
    const tmdbId = parseInt(parts[0], 10);
    if (!tmdbId) return null;
    // run-5 security-audit fix (confirmed medium proxy-ares-reresolve-guard-paths-unthrottled):
    // the run-4 per-client tier guarded only the >=400 branch (old L2091) while the
    // decoy (2151) and placeholder (2170) guard branches called this function with NO
    // limiter and /proxy has no route-level tier — a full ~12s upstream resolve per
    // unauthenticated request, replayable across clients. The gate lives here at the
    // shared boundary now so EVERY ares entry path caps out at the tier; legit decay
    // self-heals (1-2 per playback) stay far under it, and 0 disables (run-4 contract).
    if (!aresLimiter(req)) {
      logger.log(`[${ADDON_NAME}] proxy atlantic re-resolve: per-client ares tier exhausted (run-5: gate applies to all entry paths)`);
      return null;
    }
    const type = parts[1] === 'tv' ? 'tv' : 'movie';
    const season = parseInt(parts[2], 10) || null;
    const episode = parseInt(parts[3], 10) || null;
    const mod = getAtlanticCjs();
    if (!mod || typeof mod.getStreams !== 'function') return null;
    // Task 358 / run-14 wave 5 (R14-NV proxy-host-face-2): raw forwardedProto
    // || req.protocol + raw Host minted the atlantic re-resolve ctx hostUrl
    // below the Task-321 bar — rides hostUrlFromReq now (scheme clamp + host pin).
    const hostUrl = hostUrlFromReq(req).origin;
    const preloaded = { title: '', year: '', imdbId: '', hostUrl, fetcher, ctx: {} };
    const streams = await Promise.race([
      Promise.resolve().then(() => mod.getStreams(tmdbId, type, season, episode, preloaded)),
      new Promise(r => setTimeout(() => r(null), 12000)),
    ]);
    if (!Array.isArray(streams) || streams.length === 0) {
      logger.log(`[${ADDON_NAME}] proxy atlantic re-resolve: 0 fresh cards`);
      return null;
    }
    const url = streams[0]?.url;
    if (!url || !/^https?:\/\//.test(url)) return null;
    // Task 321 (security audit run-1, confirmed-low proxy-ares-reresolve-302-target-name-only):
    // the 302 target is followed CLIENT-side by the victim's player, so a
    // poisoned scraper result could aim it at loopback/RFC1918/link-local.
    // The sibling exits (/extract 1854-class, /dl 1902-class) already re-validate
    // with isPublicHttpUrl — apply the identical boundary here (returns null →
    // the caller ships its 502 instead of the redirect).
    try {
      const locUrl = new URL(url);
      if (!isPublicHttpUrl(locUrl)) {
        logger.warn(`[${ADDON_NAME}] proxy atlantic re-resolve: fresh card target failed the public-URL boundary — dropped`);
        return null;
      }
    } catch {
      return null;
    }
    logger.log(`[${ADDON_NAME}] proxy atlantic re-resolve: ${streams.length} fresh cards → 302 player to best`);
    return url + (url.includes('?') ? '&' : '?') + 'ar=1';
  } catch (e) {
    logger.error(`[${ADDON_NAME}] proxy atlantic re-resolve failed: ${e?.message || e}`);
    return null;
  }
}

function rewriteM3u8Urls(m3u8Text, baseUrl, referer, req, extraParams) {
  const lines = m3u8Text.split('\n');
  // Task 41: emit https:// children on TLS-terminating hosts (Render).
  // req.protocol is 'http' behind Render's edge proxy, so every rewritten
  // variant/segment URL was http:// and Render 301-redirected each one to
  // https — doubling round trips per segment and breaking HLS readers that
  // don't follow cross-protocol redirects inside a playlist tree (manifests
  // as "stuck on loading"). X-Forwarded-Proto is always set by Render;
  // absent locally → req.protocol fallback keeps dev behavior byte-identical.
  // Task 358 / run-14 wave 5 (R14-NV proxy-host-face-1): this minting face
  // predates the Task-321 bar and reflected raw client-controlled
  // x-forwarded-proto + Host into EVERY rewritten /proxy child URL. It now
  // rides hostUrlFromReq — scheme clamped to https|http and Host pinned to
  // RENDER_EXTERNAL_URL when the deployment knows its origin (durable-cache
  // re-serving rationale per the bar's doctrine). Honest traffic unchanged:
  // same scheme/host byte-for-byte on Render.
  const proxyBase = `${hostUrlFromReq(req).origin}/proxy`;

  // Optional decrypt-mode params (xor/strip/ct) propagated onto every
  // rewritten /proxy URL so variant playlists and segments decrypt too
  // (used by the opt-in ?xor= branch below; undefined for the normal path —
  // existing callers pass 4 args and are unaffected).
  const withExtra = (proxyUrl) => {
    if (extraParams) {
      for (const [k, v] of Object.entries(extraParams)) {
        if (v !== undefined && v !== null && v !== '') proxyUrl.searchParams.set(k, String(v));
      }
    }
    return proxyUrl;
  };

  return lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      // Rewrite URI= inside #EXT-X-STREAM-INF, #EXT-X-I-FRAME-STREAM-INF,
      // #EXT-X-MAP, #EXT-X-MEDIA (all use URI="..." for variant/segment/audio/
      // subtitle references) — and Task 87: #EXT-X-KEY / #EXT-X-SESSION-KEY.
      // The Atlantic Helios-era media playlists carry AES-128 keys on the SAME
      // gated host as the segments (route.transcode.cfd — 403 to headerless
      // requests); a key URI left unwrapped is fetched DIRECTLY by the player
      // without Origin/Referer → 403 → playback dies mid-open while the
      // master/segments all went through the proxy fine.
      if (trimmed.startsWith('#EXT-X-STREAM-INF') ||
          trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF') ||
          trimmed.startsWith('#EXT-X-MAP') ||
          trimmed.startsWith('#EXT-X-KEY') ||
          trimmed.startsWith('#EXT-X-SESSION-KEY') ||
          trimmed.startsWith('#EXT-X-MEDIA')) {
        return line.replace(/URI="([^"]+)"/g, (match, uri) => {
          const absoluteUrl = new URL(uri, baseUrl).href;
          const proxyUrl = new URL(proxyBase);
          proxyUrl.searchParams.set('url', absoluteUrl);
          if (referer) proxyUrl.searchParams.set('referer', referer);
          // Task 285 r20 (user: "random strings in built in subtitles in
          // streams"): subtitle tracks DECLARED by the source manifest
          // (#EXT-X-MEDIA TYPE=SUBTITLES) ride the proxy verbatim — their
          // WebVTT/SRT payloads carry the upstream's watermark/garbage cue
          // classes untouched. Mark the whole subtitle subtree so the proxy
          // sanitizes text payloads (see the subsan=1 branch in the handler).
          if (/TYPE=SUBTITLES/i.test(trimmed)) proxyUrl.searchParams.set('subsan', '1');
          // Task 583: audio/subtitle rendition children (#EXT-X-MEDIA URIs)
          // are NOT video — the splash content verdict (segment bitrate) has
          // to skip them (real AAC audio runs ~128 Kbps, right in the ad's
          // range). The marker rides ONLY on Atlantic ares trees so generic
          // sources are untouched.
          if (extraParams && extraParams.ares === '1') proxyUrl.searchParams.set('atl-audio', '1');
          return `URI="${withExtra(proxyUrl).href}"`;
        });
      }
      return line;
    }
    // This line is a URL (variant playlist or segment)
    const absoluteUrl = new URL(trimmed, baseUrl).href;
    const proxyUrl = new URL(proxyBase);
    proxyUrl.searchParams.set('url', absoluteUrl);
    if (referer) proxyUrl.searchParams.set('referer', referer);
    return withExtra(proxyUrl).href;
  }).join('\n');
}

// ============== HEALTH ==============
// Task 74: additive telemetry for the keep-alive investigation — every
// original field is preserved. memoryMB/watch boot recycles + OOM pressure;
// instanceId exposes multi-instance deployments (an UptimeRobot ping keeps
// only ONE instance warm — a sleeping second instance is a cold boot for the
// next user); keepalive.rootHits proves whether the monitor actually reaches
// THIS deployment; cacheKeeper shows the idle-warm passes live.
// ── Task 621: the EVENT-LOOP LAG MONITOR ── MEASURED (2026-11-25 production):
// /health answered 0.18s once and 24.7s ten seconds later — recurring
// multi-second loop stalls are REAL on the 0.1-CPU tier (a cinesrc challenge
// round measured 2-6s per probe during its ~46s inline pack solve) and the
// login hang lands exactly inside these windows. This monitor makes the stall
// class VISIBLE instead of guessed: a 500ms drift timer records the last +
// rolling-10-min-max lag, /health surfaces it, and any spike ≥2s logs one
// evidence line (throttled to one per 10s so a sustained stall cannot spam).
const LOOP_LAG_TICK_MS = 500;
const loopLag = { lastMs: 0, maxMs: 0, maxAt: 0, lastSpikeLogAt: 0, spikes: 0 };
// Task 635b — STALL CONTEXT RECORDER. The 1.9.446 pause cut the wave-class
// delay but fresh-boot rounds still measured 19-48s; per the owner's
// no-guessing law the stall's true owner must be MEASURED. The watchdog now
// captures, at every >=5s spike: the sweep telemetry (running? activeProbes?),
// the gate pause stats (did the pause machinery fire at all?), Node's event
// loop utilization since boot, and the last 12 routes served (bounded ring
// fed by a one-line middleware below). Exposed on /health as loopStallRecent.
const loopStallRecent = [];
const recentRoutes = [];
const RECENT_ROUTES_CAP = 80;
function noteRouteForStallRecorder(method, path) {
  // Task 636-c (audit run-16b F1, confirmed-high): the ring is exposed on PUBLIC
  // /health — a raw path carries the install's identity segment
  // (/stremio/<uuid-or-sid>/...) and /api/config/<sid> spellings — LIVE
  // CAPABILITIES (the Task-321 law: a sync id in any reachable surface is a
  // config-identity leak) — plus /subtitle-file minted ref payloads. Redact to
  // shape before the ring ever stores it; the recorder's diagnostic purpose
  // (method + resource class at the stall instant) is intact.
  const p = String(path || '')
    .replace(/\/stremio\/[^/?]+/gi, '/stremio/<sid>')
    .replace(/(\/subtitle-file\/)[A-Za-z0-9_-]+/i, '$1<ref>')
    .replace(/(\/api\/config\/)[^/?]+/i, '$1<sid>');
  recentRoutes.push(`${method} ${p}`.slice(0, 70));
  if (recentRoutes.length > RECENT_ROUTES_CAP) recentRoutes.shift();
}

let __loopLagPrev = Date.now();
setInterval(() => {
  const now = Date.now();
  const lag = Math.max(0, now - __loopLagPrev - LOOP_LAG_TICK_MS);
  __loopLagPrev = now;
  loopLag.lastMs = lag;
  if (lag > loopLag.maxMs || now - loopLag.maxAt > 600000) { loopLag.maxMs = lag; loopLag.maxAt = now; }
  if (lag >= 2000) {
    loopLag.spikes += 1;
    if (now - loopLag.lastSpikeLogAt > 10000) {
      loopLag.lastSpikeLogAt = now;
      logger.warn(`[loop-lag] event loop stalled ${lag}ms (10-min max ${loopLag.maxMs}ms, spikes ${loopLag.spikes}) — logins/store round trips schedule behind this window`);
    }
  }
  if (lag >= 5000) {
    try {
      loopStallRecent.push({
        at: new Date(now).toISOString(),
        lagMs: lag,
        sweep: getSweepTelemetry(),
        gate: playbackGate.fgPauseStats(),
        routes: recentRoutes.slice(-12),
      });
      if (loopStallRecent.length > 20) loopStallRecent.shift();
    } catch { /* telemetry never breaks the watchdog */ }
  }
}, LOOP_LAG_TICK_MS).unref();

app.get('/health', (req, res) => {
  // Task 396 (P3 hunt): live telemetry — no-store like every other live face
  // (ETag-only responses have no heuristic freshness, but the header
  // discipline is now uniform).
  res.setHeader('Cache-Control', 'no-store');
  const mem = process.memoryUsage();
  res.json({
    status: 'ok',
    name: ADDON_NAME,
    version: VERSION,
    uptime: process.uptime(),
    bootAt: new Date(globalThis.__phoenixBootAt).toISOString(),
    instanceId: INSTANCE_ID,
    memoryMB: {
      rss: +(mem.rss / 1048576).toFixed(1),
      heapUsed: +(mem.heapUsed / 1048576).toFixed(1),
      heapTotal: +(mem.heapTotal / 1048576).toFixed(1),
    },
    loopLag: { lastMs: loopLag.lastMs, max10minMs: loopLag.maxMs, spikes: loopLag.spikes },
    loopStallRecent: loopStallRecent.slice(-5),
    sweep: (() => { try { return getSweepTelemetry(); } catch { return null; } })(),
    keepalive: { rootHits, lastRootHitAt },
    selfPing: SELF_PING_URL
      ? { enabled: process.env.SELF_PING !== 'off', intervalMin: SELF_PING_INTERVAL_MS / 60000, count: selfPingCount, lastAt: lastSelfPingAt, lastStatus: lastSelfPingStatus }
      : { enabled: false, reason: 'no RENDER_EXTERNAL_URL' },
    cacheKeeper: getCacheKeeperInfo(),
    egressWatch: getEgressWatchSummary(),
    sources: sources.map(s => s.id),
    extractors: extractors.map(e => e.id),
  });
});

// ============== DEBUG (diagnostic — safe, read-only) ==============
// Task 394 (audit-cf-run1 hardening: debug-faces-cacheable): 7 of the 11
// /debug faces answered WITHOUT Cache-Control — live telemetry (configsync
// state, streamcache contents, egress IP) is per-instant and deployment-
// private; a shared cache pinning one response is wrong on every axis. One
// mounted middleware stamps no-store on EVERY /debug response (faces that
// already set it just overwrite with the same value; statuses/ETags pass
// through untouched).
app.use('/debug', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
// Returns which proxy env vars are SET (boolean only — never exposes values).
app.get('/debug/env', (req, res) => {
  res.json({
    version: VERSION,
    startedAt: new Date(globalThis.__phoenixBootAt || Date.now()).toISOString(),
    ALL_PROXY: !!process.env.ALL_PROXY,
    HTTPS_PROXY: !!process.env.HTTPS_PROXY,
    HTTP_PROXY: !!process.env.HTTP_PROXY,
    TMDB_API_KEY: !!process.env.TMDB_API_KEY,
    FLARESOLVERR_ENDPOINT: !!process.env.FLARESOLVERR_ENDPOINT,
    DATABASE_URL: !!process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV || 'development',
  });
});

// Task 192: UUID-account store health — proves the DB integration is wired,
// connected and serving (endpoint host + database name only, credentials and
// connection strings are never echoed).
app.get('/debug/userstore', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // r19 audit fix (F15): health() carries the raw DB endpoint host, database
  // name and lastError — infra disclosure to anonymous /debug callers. The
  // route keeps the OPERATIONAL booleans (enabled, schema, counts) and strips
  // the infra identifiers.
  const h = await userStore.health();
  const { endpointHost, database, lastError, ...safe } = h || {};
  res.json({ ...safe, endpointHost: endpointHost ? '(redacted)' : null, database: database ? '(redacted)' : null, lastError: lastError ? String(lastError).slice(0, 60).replace(/[\w.+~-]+@[\w.-]+/, '@(redacted)') : lastError });
});

// Task 168: config-sync STORE introspection — answers "what does the user's
// install actually resolve to?" without Render log access. Lists every store
// entry (one per install/browser) with a SUMMARY of the saved snapshot: which
// sources are enabled, the quality whitelist, per-source quality caps, and the
// timeout. Read-only; sid is truncated (diagnostic correlation only); config
// values are never dumped raw (formatter templates can be large).
// (The /debug/multishows-trace route REMOVED Task 264 with the MultiShows source.)
// Task 197: LONG-WINDOW FLUCTUATION HISTORY — the archiving hook for the
// Task 197 monitor ring. Full per-source probe history (bounded to ~9-10
// days at the background cadence) + stability summaries (uptime%, flips).
// ?id=<sourceId> filters to one source. Read-only; triggers no probes.
app.get('/debug/monitor-history', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = req.query.id ? String(req.query.id) : undefined;
  const out = getMonitorHistory(id);
  if (id && !out) return res.status(404).json({ error: `unknown source id: ${id}` });
  res.json(out);
});

// Task 495 (owner: "keep monitoring AnimeGG — it activates automatically if
// AniList unblocks Render"): honest reachability verdict for the gate that
// holds the AnimeGG lane closed (AniList blocks Render egress — measured at
// v1.9.296). Runs atlantic's anilistGateProbe (the SAME guarded POST the lane
// mapping uses) with a 30s single-flight verdict cache so external watchers
// can poll safely; the recurring cron watcher records flips and, on the first
// reachable verdict, re-verifies the AnimeGG cards end-to-end.
let _anilistGate = { at: 0, verdict: null, inflight: null };
app.get('/debug/anilist-gate', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  if (_anilistGate.verdict && now - _anilistGate.at < 30000) {
    return res.json({ ..._anilistGate.verdict, cachedForMs: 30000 - (now - _anilistGate.at) });
  }
  if (!_anilistGate.inflight) {
    _anilistGate.inflight = (async () => {
      try {
        const am = createRequire(import.meta.url)('./nuvio/atlantic.cjs');
        return await am.anilistGateProbe(null, null);
      } catch (e) {
        return { reachable: false, error: String(e?.message || e).slice(0, 80) };
      }
    })().then((v) => { _anilistGate = { at: Date.now(), verdict: v, inflight: null }; return v; })
      .catch(() => { _anilistGate = { at: Date.now(), verdict: { reachable: false, error: 'probe-threw' }, inflight: null }; });
  }
  const verdict = await _anilistGate.inflight;
  return res.json({ ...(_anilistGate.verdict || verdict), checkedAt: new Date(_anilistGate.at).toISOString() });
});

app.get('/debug/subroster', async (req, res) => {
  // Task 649 observability: the durable subtitle roster tier's counters —
  // lookups/hits/staleServes prove the fresh-boot instant-serve is live and
  // writesOk proves rich rosters persist (the across-boot picker cure).
  try {
    const m = await import('./utils/subRosterStore.cjs');
    const store = m.default || m;
    return res.json({ roster: store.stats() });
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e).slice(0, 120) });
  }
});

app.get('/debug/streamcache', (req, res) => {
  // run-5 hardening: stats().lastError can carry libsql connect errors with the DB
  // endpoint host — the exact r19 F15 class /debug/userstore redacts. Same shape.
  const s = streamCacheStore.stats() || {};
  const { lastError, ...safe } = s;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ...safe,
    lastError: lastError ? String(lastError).slice(0, 60).replace(/[\w.+~-]+@[\w.-]+/, '@(redacted)') : lastError,
    // Task 480: the in-memory SWR layer sits above the durable store — its
    // counters are the honest re-open-latency instrument (hits = instant
    // serves, staleServes inside hits = instant + background revalidate).
    swr: streamSwr.stats(),
    // Task 489: the Antarctica self-grown index store rides the same Turso
    // instance — its capture/write/query counters are the production
    // visibility for the pd-index growth loop (stats() carries no secrets:
    // counters + booleans only; lastError redacted the same way).
    antarcticaIndex: (() => {
      try {
        const a = antarcticaIndexStore.stats() || {};
        const { lastError: aErr, ...aSafe } = a;
        return { ...aSafe, lastError: aErr ? String(aErr).slice(0, 60).replace(/[\w.+~-]+@[\w.-]+/, '@(redacted)') : aErr };
      } catch { return null; }
    })(),
    // Task 491: library ingest + harvest fleet counters (the updated source
    // package's wide-library design — production visibility, no secrets).
    antarcticaLibrary: (() => {
      try { return antarcticaLibraryStore.stats() || null; } catch { return null; }
    })(),
    antarcticaHarvest: (() => {
      try { return antarcticaHarvestStore.stats() || null; } catch { return null; }
    })(),
  });
});

app.get('/debug/configsync', (req, res) => {
  // R14-19 (run-14 wave 4): sibling parity — /debug/userstore, /debug/monitor-history
  // and /debug/streamcache all send no-store on their deployment-wide store
  // telemetry; this handler was the one /debug face without a directive (its
  // rows are cross-install, so a retaining intermediary could re-serve stale
  // entries after a delete-user purge).
  res.setHeader('Cache-Control', 'no-store');
  const stats = configSync.stats();
  const list = configSync.listEntries ? configSync.listEntries() : [];
  // Task 176: full=1 → include the saved formatter templates verbatim so a
  // broken save can be replayed through the engine locally (diagnostic only).
  const wantFull = req.query.full === '1';
  // Task 252 security-audit run-1 (confirmed high): full=1 used to emit the
  // FULL capability sid for EVERY entry of the global store to anonymous
  // callers — the repo's own doctrine treats sids as secrets (Task 239).
  // full=1 now requires the caller to ALREADY know the sid they want: either
  // ?sid=<exact sid> or ?uuid=<account uuid> (its derived u<32hex> sid).
  // Everyone else gets the truncated form only.
  const fullSidFilter = wantFull
    ? (req.query.sid ? String(req.query.sid) : null)
    : null;
  const fullUuidFilter = wantFull
    ? (req.query.uuid && userStore.isUuid(String(req.query.uuid))
        ? userStore.sidForUuid(String(req.query.uuid))
        : null)
    : null;
  const fullAllowed = (sid) => {
    const s = String(sid);
    // Task 253 run-2 (confirmed low: debug-configsync-account-segment-unguarded):
    // account rows never emit sidFull or formatter templates from this route,
    // regardless of ?sid=/?uuid= possession — mirrors the Task 239 doctrine the
    // raw store routes enforce (403) for the same entries.
    if (isAccountSegmentSid(configSync.normaliseSid ? (configSync.normaliseSid(s) || s) : s)) return false;
    return (fullSidFilter && s === fullSidFilter) || (fullUuidFilter && s === fullUuidFilter);
  };
  const rows = list.map(({ sid, updatedAt, config }) => {
    const sourceOn = Object.entries(config)
      .filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === '1' || v === true))
      .map(([k]) => k.slice('source_'.length));
    const resKeys = ['res_2160', 'res_1440', 'res_1080', 'res_720', 'res_576', 'res_480', 'res_360', 'res_240', 'res_144', 'res_unknown']
      .filter((k) => config[k] != null)
      .map((k) => `${k}=${config[k]}`);
    const caps = Object.entries(config)
      .filter(([k]) => k.startsWith('quality_limit_'))
      .map(([k, v]) => `${k.slice('quality_limit_'.length)}=${v}`);
    // Task 168: which fail-open injections WOULD this snapshot get?
    const fresh = newSourcesForSnapshot(config, updatedAt);
    return {
      sid: `${String(sid).slice(0, 6)}…`,
      // Task 225: full=1 also needs the FULL sid — the store-amendment path
      // (GET /api/config/:sid → amend formatter → POST back) requires the
      // exact key and the truncated form is useless for it. Task 252: only
      // for a sid the caller can already prove (exact ?sid= or ?uuid= match).
      ...(wantFull && fullAllowed(sid) && { sidFull: String(sid) }),
      updatedAt: new Date(updatedAt).toISOString(),
      ageMin: Math.round((Date.now() - updatedAt) / 60000),
      sourceOnCount: sourceOn.length,
      sourceOn: sourceOn.length > 40 ? `${sourceOn.slice(0, 40).join(',')}…` : sourceOn.join(','),
      res: resKeys.join(' ') || '(none — no whitelist)',
      // Task 609: the quality-metadata filter keys (Source types / Codecs /
      // HDR formats / bitrate range) join the debug row — same shape as res,
      // so a saved config's filter state is eyeball-verifiable.
      qf: Object.entries(config)
        .filter(([k]) => /^(stype_|vcodec_|hdr_|min_bitrate_mbps|max_bitrate_mbps|keep_unknown_bitrate)/.test(k))
        .map(([k, v]) => `${k}=${v}`).join(' ') || '(none — no quality filters)',
      qualityCaps: caps.join(' ') || '(none)',
      maxTimeout: config.max_timeout ?? '(unset)',
      subtitlesDisabled: config.subtitles_disabled ?? '(unset)',
      disableDirect: config.disable_direct ?? '(unset)',
      formatter: config.formatter_name ? 'yes' : 'no',
      ...(wantFull && fullAllowed(sid) && {
        // Task 383: UNCAPPED (unlimited-templates law) — this is a debug
        // context read; slicing here would show a template that does not
        // exist in the store and mislead diagnosis.
        formatterName: config.formatter_name ? String(config.formatter_name) : null,
        formatterDescription: config.formatter_description ? String(config.formatter_description) : null,
      }),
      newSourceFailOpen: fresh.length ? fresh : '(none)',
    };
  });
  res.json({ ...stats, entries: rows });
});

// Task 49: universal-subtitle diagnostic — runs the SHARED subtitle module
// exactly as the resolver does and returns what it produces for a title.
// Isolates scraper failure (granite/natsuki unreachable from this instance)
// from integration failure (resolver not attaching). Additive; diagnostic only.
// Usage: /debug/subs?type=series&id=tmdb:1396:1:1
app.get('/debug/subs', async (req, res) => {
  try {
    const rawId = req.query.id || 'tmdb:1396';
    const type = req.query.type || 'series';
    // Task 63: accept tt ids the same way the real /stream path does — the old
    // digit-extract mangled tt0944947:1:1 into tmdb 944947 (diagnostics lied
    // about "no subs" for tt probes). Convert via the same module the resolver
    // uses so tt and tmdb probes return identical sets.
    // Task 178: (a) pass season/episode INTO the converter exactly like the
    // resolver does — the old season-less call read movie_results for series;
    // combined with the hard default 1396 below, a failed conversion silently
    // probed BREAKING BAD's subtitle set for any other title (and its NotFound
    // wrote the shared 10-min notFoundCache entry, zeroing real Frieren-class
    // requests for 10 minutes). (b) conversion failure is now REPORTED, never
    // silently substituted with an unrelated title. (c) imdbId is passed to
    // fetchUnifiedSubs so the natsuki wrong-content guard engages for tt
    // probes too (Task 62's own warning: unguarded debug calls can't check).
    let tmdbId = null, season, episode, imdbIdOut = null, conversionError = null;
    if (/^tt\d+/i.test(rawId)) {
      const parts = rawId.split(':');
      imdbIdOut = parts[0];
      season = parts[1] ? Number(parts[1]) : undefined;
      episode = parts[2] ? Number(parts[2]) : undefined;
      try {
        const { getTmdbIdFromImdbId } = await import('./utils/tmdb.js');
        const converted = await getTmdbIdFromImdbId(fetcher, { hostUrl: hostUrlFromReq(req) }, { id: parts[0], season, episode });
        if (converted?.id) tmdbId = converted.id;
        else conversionError = 'converter returned no id';
      } catch (e) {
        conversionError = e?.message || String(e);
      }
    } else {
      const m = rawId.match(/(\d+)(?::(\d+))?(?::(\d+))?/);
      tmdbId = m ? Number(m[1]) : null;
      if (!tmdbId) conversionError = `unparseable id "${rawId}"`;
      season = m && m[2] ? Number(m[2]) : undefined;
      episode = m && m[3] ? Number(m[3]) : undefined;
    }
    if (!tmdbId) {
      return res.json({ id: rawId, type, season, episode, error: 'tmdb-conversion-failed', conversionError, hint: 'cannot probe granite/natsuki without the numeric TMDB id' });
    }
    const t0 = Date.now();
    // r19 audit fix: this endpoint called `fetchUnifiedSubs` — retired with
    // the Task-266 universal layer, so /debug/subs answered
    // {error:"fetchUnifiedSubs is not defined"} since r17. Rewired onto the
    // LIVE engine with zero keys: the probe now isolates KEYLESS-layer
    // reachability (granite/natsuki/subtitlecat/osub) exactly like the
    // resolver's own zero-key path (keysDisabled keeps it keyless-only).
    const engineOut = await Promise.race([
      fetchProviderSubtitles(fetcher, { hostUrl: hostUrlFromReq(req) }, {
        imdbId: imdbIdOut,
        tmdbId,
        type: type === 'series' ? 'series' : 'movie',
        season,
        episode,
        hostUrl: hostUrlFromReq(req),
        syncId: 'debug-subs',
        primaryLangs: ['en'],
        secondaryLangs: [],
        dual: false,
        keys: {},
        keysDisabled: true,
      }),
      new Promise(r => setTimeout(() => r(null), 20000)),
    ]);
    const subs = engineOut ? engineOut.tracks : null;
    const engineLogs = engineOut?.logs || [];
    const dt = Date.now() - t0;
    // Task 285b: the old byProvider filtered track ids by the RETIRED gr-/nk-/
    // sc- prefixes — the Task-266 engine pushes `phoenix-N` ids, so the
    // breakdown answered 0/0/0 forever (diagnosability lie: /debug/subs
    // looked dead while the keyless layer delivered). The track URL embeds
    // the ref (decodeTrackRef) whose `p` IS the provider — count by that.
    // NOTE trackUrlFor appends .vtt (the /subtitle-file route strips it) —
    // the extraction must strip it too or decodeTrackRef answers null.
    const refProviderOf = (u) => {
      try {
        const m = String(u || '').match(/\/subtitle-file\/([^/?#]+?)(?:\.vtt)?(?:[?#].*)?$/);
        return m ? String(decodeTrackRef(m[1])?.p || 'unknown') : 'unknown';
      } catch { return 'unknown'; }
    };
    const byProvider = {};
    if (Array.isArray(subs)) {
      for (const s of subs) {
        const p = refProviderOf(s.url);
        byProvider[p] = (byProvider[p] || 0) + 1;
      }
    }
    res.json({
      tmdbId, imdbId: imdbIdOut, type, season, episode,
      durationMs: dt,
      timedOut: subs === null,
      count: Array.isArray(subs) ? subs.length : 0,
      byProvider,
      // Task 599: the FULL engine outcome on the debug face — per-provider
      // search results (candidates/ms/error, keyless layers included since
      // this task) + the engine's own log tail. One probe now answers WHY a
      // layer contributed nothing (timeout / upstream rot / honest zero)
      // instead of forcing log access. Counts only — never key material.
      perProvider: engineOut?.perProvider || {},
      unverified: Number(engineOut?.unverified) || 0,
      logs: engineLogs.slice(-25).map((l) => String(l).slice(0, 200)),
      lastEngineLog: engineLogs.length ? String(engineLogs[engineLogs.length - 1]).slice(0, 160) : null,
      sample: Array.isArray(subs) ? subs.slice(0, 6).map(s => ({
        lang: s.lang,
        langName: s.langName,
        label: s.label,
        dual: Boolean(s.dual),
        provider: refProviderOf(s.url),
        // Task 590: the sample URL used to be sliced to 90 chars — the
        // truncated tail decoded to a broken JSON ref, so probing a sample
        // /subtitle-file URL always answered 400 "bad subtitle ref" and the
        // debug face LIED about the delivery leg (measured during the Task-590
        // subtitle/AI verification walk: the live engine's own sample produced
        // the false 400). Track refs carry NO keys (the k field is the
        // installTokenForSid HMAC capability token, server-secret derived —
        // the same ref bytes the public /subtitles response already exposes),
        // so the full URL is safe to ship and is exactly what makes the
        // sample FETCHABLE for end-to-end diagnosis.
        url: String(s.url),
      })) : [],
    });
  } catch (e) {
    res.json({ error: e?.message || String(e) });
  }
});

// Runs a full /stream resolution and returns per-source timing data.
// This is the SAME code path as /stream/:type/:id.json, so it captures
// real-world behavior including concurrency, timeouts, and caching.
// Usage: /debug/stream?type=movie&id=tmdb:155
app.get('/debug/stream', async (req, res) => {
  // r19b dead-route audit (Task 414): the R14-01 403 gate lives inside
  // segmentConfigMiddleware, whose regex requires a leading config segment —
  // the BARE path never matched it, so the query arm (the exact shape R14-01
  // refuses) swept unrefused (measured: bare ?sync_id=u<32hex> → 200 + 127
  // streams while the segmented uuid form → 403). Fail-closed here too. The
  // dashboard Diagnose is unaffected: its identity rides the s-form PATH
  // segment (versionInstallMiddleware rewrite), never the query.
  if (typeof req.query?.sync_id === 'string' && isAccountSegmentSid(req.query.sync_id.trim())) {
    return res.status(403).json({ error: 'debug/stream is not served through the credential-free account URL — use the dashboard Diagnose' });
  }
  const type = req.query.type || 'movie';
  const rawId = req.query.id || 'tmdb:155';
  // Task 243: version-sid ghost — the debug telemetry must tell the same
  // truth the /stream route serves (honest empties), never a fail-open
  // "74 sources" reading for a snapshot that is genuinely unreachable.
  if (req.versionGhost) {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ streams: [], debug: { sourceCount: 0, ghost: true }, sourceCount: 0 });
  }

  let parsedId;
  try {
    if (rawId.startsWith('tmdb:')) {
      parsedId = TmdbId.fromString(rawId.replace('tmdb:', ''));
    } else if (rawId.startsWith('tt')) {
      parsedId = ImdbId.fromString(rawId);
    } else {
      return res.status(400).json({ error: `Unsupported ID: ${rawId}` });
    }
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  const ctx = {
    hostUrl: hostUrlFromReq(req),
    id: req.headers['x-request-id'] || '',
    ip: req.ip,
    config: { multi: 'on', en: 'on' },
  };

  // Task 134: resolve the addon config EXACTLY like /stream does — store
  // snapshot on a sync hit (req.configSyncHit via the /<segment>/ prefix),
  // segment-over-query otherwise. Without this the debug endpoint always ran
  // with the env default budget and lied about what a configured install
  // actually experiences (its clientBudgetMs never matched the user's
  // Load timeout setting).
  // Task 317: the same subtitle-config resilience as /stream — a Diagnose
  // press on a config-less install must see the SAME subtitle languages the
  // app path resolves (owner-default), or debug telemetry lies about duals.
  const rawAddonConfig = resolveSubtitleConfigFallback(
    req,
    req.configSyncHit ? { ...(req.rawConfig || {}) } : { ...configFromQuery(req.query), ...(req.rawConfig || {}) },
  ).cfg;
  ctx.addonConfig = normalizeConfig(rawAddonConfig, { allSourceIds: new Set(sources.map(s => s.id)) });
  // Task 285 r17.2 (RESTORED — self-caught during Task 299): the subtitle
  // engine's search fingerprint namespaces by syncId; dropping this line in
  // the first Task-299 edit would have re-split the /debug/stream search
  // fingerprint from the /stream one.
  ctx.subSyncId = String(req.configSyncId || rawAddonConfig.sync_id || '');
  // Task 299: same configured-patience report the real /stream route makes —
  // a Diagnose press must tell the monitor (and read the resolver's) adopted
  // ceiling exactly like the app path.
  if (ctx.addonConfig.hasAny && ctx.addonConfig.maxTimeoutSec != null) {
    noteConfiguredBudgetSec(ctx.addonConfig.maxTimeoutSec);
  }
  // Task 266: subtitle key vault seed — same contract as /stream.
  rememberSubKeys(req.configSyncId || rawAddonConfig.sync_id, rawAddonConfig);
  // Task 245: same config-identity scoping as the real /stream route — the
  // debug resolve must never share an in-flight flight with a DIFFERENT
  // config (a Diagnose press during an app round otherwise answered with
  // the other config's cards).
  ctx.configIdentity = configIdentityFor(req, ctx.addonConfig);

  // Task 234: the SOURCE WHITELIST now applies here exactly like the real
  // /stream route — the old debug path handed resolve() the FULL registry,
  // so a version/sync install's probe ran (and cached!) every source the
  // config had turned OFF. That lied to the timings (a 9-source anime-only
  // version reported 74 sources) and polluted the shared per-title card
  // cache with sources the install would never serve. Mirrors the /stream
  // route's activeSources block (Task 98/133 semantics, fail-open kept).
  let debugSources = sources;
  if (Array.isArray(ctx.addonConfig.sourceIds)) {
    const wanted = new Set(ctx.addonConfig.sourceIds);
    const filtered = sources.filter(s => wanted.has(s.id));
    if (filtered.length) debugSources = filtered;
  }

  const t0 = Date.now();
  try {
    let streams;
    const resolveResult = await streamResolver.resolve(ctx, debugSources, type, parsedId);
    streams = resolveResult.streams;
    const totalMs = Date.now() - t0;

    // Get per-source timing data — Task 245: the PER-RESOLVE returned array
    // (the instance field races under concurrent resolves of different
    // configs).
    const timings = resolveResult.sourceTimings || streamResolver._lastSourceTimings || [];

    // Sort by duration descending (slowest first)
    const sortedTimings = [...timings].sort((a, b) => b.durationMs - a.durationMs);

    return res.json({
      type,
      id: rawId,
      totalMs,
      totalStreams: streams.length,
      sourceCount: debugSources.length,
      // Client-budget telemetry — partial=true means the response was cut at
      // STREAM_CLIENT_BUDGET_MS with sources still resolving in background
      // (their results cache for the next request).
      // Task 61: report the RESOLVER's actual budget (stashed at resolve
      // time), not a stale local fallback — the old `|| 13000` echo lied
      // whenever the env var was unset (real budget 40s since Task 56).
      partial: resolveResult.partial === true,
      clientBudgetMs: streamResolver._clientBudgetMs || 40000,
      // Task 391: post-race phase windows — the additive-phase budget
      // overshoot class stays measurable from production.
      postRacePhases: streamResolver._lastPostRacePhases || [],
      // Task 299: the per-source race cap this resolve actually used — proves
      // the configured Load timeout adoption (45s config → 45000 here, ≤35s
      // configs and legacy installs stay at the 35000 original floor).
      perSourceTimeoutMs: streamResolver._lastPerSourceTimeoutMs || 35000,
      // Task 637-r2: build-side drop telemetry (per-resolve) — the
      // 0-streams-with-cards corner names its stage here.
      buildStats: resolveResult.buildStats || null,
      // Task 640: the adaptive hard-ship line this resolve used + the size of
      // the measured post-cut sample window feeding it — the first-try
      // patience recovery is observable from production.
      hardShipLineMs: streamResolver._lastHardShipLineMs || null,
      hardShipSamples: Array.isArray(streamResolver._hardShipPostCutMs) ? streamResolver._hardShipPostCutMs.length : 0,
      // Task 69 early-ship telemetry — fired=true means the response shipped
      // before the budget because only ≤ maxRemaining stragglers were left.
      earlyShip: streamResolver._lastEarlyShip || null,
      // Per-source timing (slowest first)
      sources: sortedTimings.map(t => ({
        id: t.id,
        status: t.status,
        count: t.count,
        // Task 637-r2: cards that reached the build after extraction (the
        // scrape count above can over-report when an extractor resolves empty).
        delivered: t.delivered ?? t.count,
        durationMs: t.durationMs,
        queueMs: t.queueMs,
      })),
      // Streams from Cinejoy + ZinkMovies specifically
      cinejoyStreams: streams
        .filter(s => /cinejoy/i.test(s.name || ''))
        .map(s => ({ name: s.name, title: (s.title || '').slice(0, 100) })),
      zinkStreams: streams
        .filter(s => /zink/i.test(s.name || ''))
        .map(s => ({ name: s.name, title: (s.title || '').slice(0, 100) })),
    });
  } catch (err) {
    // Task 321: the sweep semaphore's 429 surfaces here too (shared resolve path).
    if (err && err.statusCode === 429) {
      res.status(429);
      res.setHeader('Retry-After', String(err.retryAfter || 10));
      return res.json({ error: 'busy', totalMs: Date.now() - t0 });
    }
    return res.json({
      error: err.message,
      totalMs: Date.now() - t0,
    });
  }
});

// Tests a single source by id and returns its raw output + timing + errors.
// Usage: /debug/source/:sourceId?type=movie&id=tmdb:1081003

// Task 216: request-scoped console capture. The capture wrapper is installed
// ONCE at boot (never per request, never restored — nothing to race). Every
// console call checks AsyncLocalStorage: inside a debug probe's context the
// line lands in THAT probe's capture; every other request (concurrent /stream
// traffic, health checks, a second probe) passes straight to the real
// console. This kills the cross-request log pollution that made a katdrama
// series probe ship another request's "Obsession.2026" movie lines (user
// screenshot img_5078) and the concurrent-probe restore race.
const debugLogStorage = new AsyncLocalStorage();
(() => {
  const origLog = console.log.bind(console);
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  const origInfo = console.info.bind(console);
  const capture = (prefix, orig) => (...a) => {
    const store = debugLogStorage.getStore();
    if (!store) return orig(...a);
    const s = a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    if (store.logs.length < 60) store.logs.push(prefix + s.slice(0, 220));
    return orig(...a);
  };
  console.log = capture('', origLog);
  console.error = capture('[err] ', origError);
  console.warn = capture('[warn] ', origWarn);
  // Task 591: logger === console and logger.info() is used by real lanes —
  // without this wrapper those lines bypassed a probe's AsyncLocalStorage
  // capture and landed only in real stdout (debug/source log fidelity).
  console.info = capture('[info] ', origInfo);
})();

app.get('/debug/source/:sourceId', async (req, res) => {
  const { sourceId } = req.params;
  const type = req.query.type || 'movie';
  const rawId = req.query.id || 'tmdb:1081003';

  const source = sources.find(s => s.id === sourceId);
  if (!source) {
    return res.status(404).json({ error: `Source '${sourceId}' not found. Available: ${sources.map(s => s.id).join(', ')}` });
  }

  let parsedId;
  try {
    if (rawId.startsWith('tmdb:')) {
      parsedId = TmdbId.fromString(rawId.replace('tmdb:', ''));
    } else if (rawId.startsWith('tt')) {
      parsedId = ImdbId.fromString(rawId);
    } else {
      return res.status(400).json({ error: `Unsupported ID: ${rawId}` });
    }
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  const ctx = {
    hostUrl: hostUrlFromReq(req),
    id: req.headers['x-request-id'] || '',
    ip: req.ip,
    config: { multi: 'on', en: 'on' },
  };
  // Task 318: resolve the addon config EXACTLY like /stream + /debug/stream
  // (rule 114d: a diagnostic probe must not lie about what the app path
  // serves) — without this a /debug/source probe never saw the install's
  // febbox_ui_token / source credentials and diagnosed a different source
  // behavior than the player experiences (token-armed locally, starved here).
  ctx.addonConfig = normalizeConfig(
    resolveSubtitleConfigFallback(
      req,
      req.configSyncHit ? { ...(req.rawConfig || {}) } : { ...configFromQuery(req.query), ...(req.rawConfig || {}) },
    ).cfg,
    { allSourceIds: new Set(sources.map(s => s.id)) },
  );

  // Task 38: capture the scraper's console output so zero-stream sources can
  // be diagnosed from production telemetry without Render log access.
  // Task 216: the capture wrapper lives at module scope (installed once,
  // never restored). This request only OPENS its own ALS context — lines
  // emitted inside the probe's async chain (handleInternal + timers it
  // scheduled, including background continuations caught by ?wait=N) land in
  // `capturedLogs`; concurrent traffic and parallel probes never leak in and
  // cannot clobber this capture (the old per-request console override leaked
  // another request's lines into a katdrama probe — user screenshot img_5078
  // — and raced its own restore against concurrent probes).
  const capturedLogs = [];

  const t0 = Date.now();
  try {
    // Call handleInternal directly to bypass the cache, inside this probe's
    // log context (Promise.race's timer runs outside the source's own logs)
    const results = await Promise.race([
      debugLogStorage.run({ logs: capturedLogs }, () => source.handleInternal(ctx, type, parsedId)),
      new Promise(r => setTimeout(() => r({ __timeout: true }), 35000)),
    ]);
    const dt = Date.now() - t0;
    // Task 175: ?wait=N — hold the console capture open N ms after the call
    // resolves so background-continuation logs (a raced provider pass that
    // keeps running, host-chain failure lines) land INSIDE the capture.
    // Bounded 15s; diagnostic only.
    const waitMs = Math.min(15000, Math.max(0, parseInt(req.query.wait, 10) || 0));
    if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs));
    if (results?.__timeout) {
      return res.json({ source: sourceId, type, id: rawId, timedOut: true, durationMs: dt, logs: capturedLogs });
    }
    // full=1 → untruncated stream URLs (up to 3). Diagnostic use only: the
    // default 150-char slice keeps responses small for humans, but it makes
    // magic-byte playability checks impossible for long direct URLs.
    const wantFull = req.query.full === '1';
    const sliceLen = wantFull ? 3 : 5;
    return res.json({
      source: sourceId,
      type,
      id: rawId,
      durationMs: dt,
      logs: capturedLogs,
      count: Array.isArray(results) ? results.length : 0,
      results: Array.isArray(results) ? results.slice(0, sliceLen).map(r => ({
        url: wantFull ? r.url?.href : r.url?.href?.slice(0, 150),
        format: r.format,
        // Task 57: expose requestHeaders + notWebReady so external playability
        // probes can replicate the player's fetch (behaviorHints.proxyHeaders
        // comes from urlResult.requestHeaders on direct cards). Diagnostic only.
        requestHeaders: r.requestHeaders || null,
        notWebReady: r.notWebReady,
        meta: { ...r.meta, title: r.meta?.title?.slice(0, 120) },
      })) : [],
    });
  } catch (e) {
    const dt = Date.now() - t0;
    // Task 253 run-2 (confirmed low: debug-source-stack-trace-disclosure): no
    // stack frames to anonymous callers — deployment paths stay server-side
    // (the console-capture passthrough already logs them). Shape matches the
    // sanitized sibling /debug catch paths; scripts parse error/logs/count only.
    return res.json({
      source: sourceId,
      type,
      id: rawId,
      durationMs: dt,
      logs: capturedLogs,
      error: e?.message || String(e),
    });
  }
});

// Task 90: live status data for the non-technical /status page. READ-ONLY:
// merges passive per-source outcomes (real request telemetry from
// StreamResolver) with the Task 89 egress-watch probes. Triggers nothing.
app.get('/status/data', (req, res) => {
  // Task 396 (P3 hunt): live telemetry — no-store (same discipline as /health).
  res.setHeader('Cache-Control', 'no-store');
  const telemetry = getSourceStatus();
  const watchSummary = getEgressWatchSummary();
  const monitor = getMonitorStatus(); // Task 197: long-window stability per source
  const rows = sources.map(s => {
    const t = telemetry[s.id];
    const w = watchVerdictFor(s.id, watchSummary);
    const kinds = [
      ...((s.contentTypes || []).includes('movie') ? ['Movies'] : []),
      ...((s.contentTypes || []).includes('series') ? ['Series'] : []),
    ];
    if (ANIME_ONLY_SOURCE_IDS.has(s.id)) kinds.push('Anime');
    const row = {
      id: s.id, label: s.label || s.id, kinds,
      cls: w ? w.cls : (t ? t.cls : 'idle'),
      count: t?.count || 0, ms: t?.ms || 0, agoMs: t?.agoMs || 0,
      lastType: t?.type || '', totals: t?.totals || { ok: 0, zero: 0, err: 0 },
      recentOk: t?.recentOk || 0, recentN: t?.recentN || 0,
      // Task 197: uptime% + flips over the retained probe-history ring
      stability: monitor.providers[s.id]?.stability || null,
      note: w ? w.note : '',
    };
    return row;
  });
  const summary = { working: 0, waiting: 0, issue: 0, idle: 0, total: rows.length };
  for (const r of rows) summary[r.cls === 'delivering' ? 'working' : r.cls === 'waiting' ? 'waiting' : r.cls === 'issue' ? 'issue' : 'idle']++;
  res.json({
    generatedAt: new Date().toISOString(),
    server: {
      // r22 security-audit run-1 (confirmed low: status-data-egress-ip-disclosure):
      // the egress IP / rotation history / precise uptime were exposed to
      // anonymous callers on a surface NO shipped UI consumes (status page +
      // dashboard both read /api/status). Infrastructure telemetry stripped;
      // the operational booleans stay.
      uptimeH: Math.round(process.uptime() / 360) / 10,
      watchEnabled: watchSummary.enabled !== false,
    },
    summary,
    sources: rows,
  });
});

// Task 90: non-technical live status page — dark glass style matching the
// landing page; polls /status/data every 30s. Renders what already happened;
// never triggers resolves or probes.
// Task 98: live status page — same-to-same dashboard adaptation (dark/light
// theme, metric row, filter chips, per-provider rows). Reads /api/status
// (monitor + passive telemetry) every 30s; triggers nothing itself.
app.get('/status', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  // Task 253 run-2: frame-ancestors needs a response HEADER (ignored in meta
  // policies); nosniff for good measure.
  // Task 285 fix (user: status tab renders a full white page): 'none' also
  // blocks the configure dashboard's OWN Status-tab embed
  // (configure.js: <iframe src="/status">), so the tab showed an empty white
  // box while "Open full page" worked. 'self' keeps the anti-framing posture
  // against third-party/clickjacking sites while allowing the same-origin
  // embed the dashboard ships with.
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  // Task 451: the dashboard embeds this page same-origin (<iframe
  // src="/status">, Task 285) under the configure surfaces' COEP — a COEP
  // parent requires the same-origin child to carry its own policy.
  // Standalone /status has zero cross-origin subresources (verified), so
  // credentialless changes nothing for direct visitors.
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(join(__dirname, '..', 'public', 'status.html'));
});

// Task 451 (owner: web-check scan — "no security.txt published"): the RFC
// 9116 vulnerability-disclosure contact file. Static text, inert to every
// client flow; both spellings serve (the RFC path + the bare root path
// scanners commonly probe).
const SECURITY_TXT_BODY = [
  'Contact: https://github.com/SaugatXthaa/ignatiusphoenix',
  'Expires: 2027-11-01T00:00:00.000Z',
  'Preferred-Languages: en',
  'Canonical: https://ignatiusphoenix-7u20.onrender.com/.well-known/security.txt',
  '',
].join('\n');
app.get(['/security.txt', '/.well-known/security.txt'], (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(SECURITY_TXT_BODY);
});

// ══════════════════ Task 98: same-to-same configure UI APIs ══════════════════

// Real subtitles resource — the Task 49 unified providers (granite VTT +
// natsuki SRT) served standalone, the same track set per-card subtitles use.
// Response shape: { subtitles: [{ id, lang, url }] } (Stremio contract).
// Advertised in the manifest; a configured install with subtitles_disabled=on
// never sees cards carry tracks (resolver skips the merge), so the toggle is
// real end-to-end.
//
// Task 266 rewrite — the route now serves the OFFICIAL provider engine
// (subsource / SubDL / wyzie / Jimaku official APIs, each gated by
// its user-pasted API key from the install config; Task 270: OpenSubtitles
// removed completely). The Task 201 sync
// lessons carry over: tt→numeric TMDB conversion through the shared cached
// converter (Jimaku searches by tmdb id), bounded race with the search cache
// continuing in the background, and short cacheability for empty results so
// an empty answer is never pinned. Config-driven language lists + dual mode
// resolve exactly like /stream (segment > store > query).
app.get('/subtitles/:type/:id.json', async (req, res) => {
  // Task 632: foreground-pressure stamp — the subtitle answer is the exact
  // request the boot/sweep storms were stretching to 17.5-45s (measured,
  // past every player's query window → zero PhoeniX rows in the picker).
  // Background probes yield while this round is in flight; released on
  // res close. Covers every URL form via the shared route rewrite.
  playbackGate.beginFg();
  res.on('close', () => playbackGate.endFg());
  // Task 635d — ROUTE-PHASE TELEMETRY: the 1.9.448 stall captures show 13-25s
  // stalls with activeProbes=0-1 and only the /subtitles round's own routes in
  // the ring — the churn is inside the round itself, but the kp searcher ms
  // (≤6.5s) cannot say WHERE. Three Date.now diffs ride the debug header:
  // conv (TMDB id conversion), engine (engine promise settle), ship (build +
  // warmTracks + response) — the next slow round names its phase.
  const subsPhaseT0 = Date.now();
  const { type, id } = req.params;
  if (type !== 'movie' && type !== 'series') return res.json({ subtitles: [] });
  // Task 243: version-sid ghost (unreachable saved snapshot) — honest
  // empties, never the main config's subtitle behavior through a version addon.
  if (req.versionGhost) { res.setHeader('Cache-Control', 'no-store'); return res.json({ subtitles: [] }); }
  // Task 130/266 + r19 CHANGE (user): the Subtitles toggle is now the
  // API-key-providers switch ONLY — it no longer short-circuits this route.
  // The manifest still advertises the resource unconditionally (byte-stable
  // manifest = no "install the new configuration" nag), and the toggle's
  // scope is enforced inside the engine via keysDisabled: the four keyed
  // providers (subsource/subdl/wyzie/jimaku) stay silent, while the keyless
  // layers (granite/natsuki/subtitlecat/anonymous OpenSubtitles) answer on
  // EVERY install regardless of the toggle.
  try {
    let parsedId;
    if (id.startsWith('tmdb:')) parsedId = TmdbId.fromString(id.replace('tmdb:', ''));
    else if (id.startsWith('tt')) parsedId = ImdbId.fromString(id);
    else return res.status(400).json({ error: `Unsupported ID: ${id}` });

    // Task 201 ① heritage: resolve the NUMERIC TMDB id for tt requests
    // (cached, in-flight deduped) — Jimaku searches by tmdb id and SubSource
    // benefits too. Conversion failure degrades to imdbId-only.
    const subsConvT0 = Date.now();
    let tmdbId = typeof parsedId.id === 'number' ? parsedId.id : null;
    const imdbId = /^tt\d+$/i.test(String(parsedId.id)) ? String(parsedId.id) : null;
    if (!tmdbId && imdbId) {
      try {
        const { getTmdbIdFromImdbId } = await import('./utils/tmdb.js');
        const converted = await getTmdbIdFromImdbId(fetcher, { hostUrl: hostUrlFromReq(req) }, { id: imdbId, season: parsedId.season, episode: parsedId.episode });
        if (converted?.id) tmdbId = converted.id;
      } catch { /* converter miss → imdbId-only below */ }
    }
    if (!tmdbId && !imdbId) return res.json({ subtitles: [] });

    // Task 266: config-driven provider search. Keys + language lists + dual
    // come from the install's config (segment/store/query — same resolution
    // contract as /stream). Absent keys → honest empty (external subtitle
    // providers are key-gated by design; source-embedded tracks still ship
    // on the stream cards themselves).
    const rawAddonConfigBase = req.configSyncHit
      ? { ...(req.rawConfig || {}) }
      : { ...configFromQuery(req.query), ...(req.rawConfig || {}) };
    // Task 317: subtitle-config resilience — a request with no identity at
    // all (plain /subtitles/... from a generic install, or ?sync_id= echo)
    // now resolves the store / the operator's subtitle defaults instead of
    // silently searching en-only. See resolveSubtitleConfigFallback above.
    const { cfg: rawAddonConfig, src: subCfgSrc } = resolveSubtitleConfigFallback(req, rawAddonConfigBase);
    rememberSubKeys(req.configSyncId || rawAddonConfig.sync_id, rawAddonConfig);
    const ac = normalizeConfig(rawAddonConfig, { allSourceIds: new Set(sources.map(s => s.id)) });
    const syncId = String(req.configSyncId || rawAddonConfig.sync_id || '');

    const subsEngineT0 = Date.now();
    const enginePromise = fetchProviderSubtitles(fetcher, { hostUrl: hostUrlFromReq(req) }, {
        imdbId,
        tmdbId,
        type,
        season: parsedId.season,
        episode: parsedId.episode,
        hostUrl: hostUrlFromReq(req),
        syncId,
        // Task 599: NULL passthrough — an install with NO configured language
        // lists reaches the engine as null and the engine serves ALL stocked
        // languages (the owner's "return all available languages when nothing
        // is configured" law). The old `|| ['en']` pre-fill silently narrowed
        // every unconfigured face to English-only, hiding 80 stocked
        // languages behind a default nobody chose.
        primaryLangs: ac.subPrimaryLangs,
        secondaryLangs: ac.subSecondaryLangs,
        dual: Boolean(ac.subDual),
        // Task 315: the /subtitles route has no card deadline attached — a
        // bigger inline verify budget means a direct picker-open verifies
        // nearly the whole set BEFORE the response ships (the /stream card
        // path keeps its tight budget + the background upgrade). Sized to
        // fit INSIDE the route's race window (see SUBS_RACE_MS below):
        // searchers ≤4.5s + 9s verify ≈ 14s < 18s race with headroom for
        // slow-file rounds (fix7: a 12s wall + 5s searchers measured 18.5s —
        // the race expired and the picker shipped EMPTY).
        verifyInlineBudgetMs: 9000,
        // Task 315 picker doctrine: candidates whose probes stayed
        // inconclusive (throttled/timeout) do NOT ship in the picker —
        // a label nobody verified must not render (the user's screenshots
        // were exactly that window). They reappear bg-verified within the
        // minute. Cards keep them (content chips, shared-cache heal).
        excludeThrottled: true,
        // Task 267: subsource-reference preferences ride the same config.
        subTypes: ac.subTypes,
        subHi: ac.subHi,
        keys: ac.subKeys || {},
        // r19: the toggle gates ONLY the keyed providers (see the route-head
        // comment). Resolved through normalizeConfig so boolean-true values
        // AND legacy query-configured installs are honored exactly like the
        // /stream path (the old raw-read asymmetry is gone).
        keysDisabled: Boolean(ac.subtitlesDisabled),
        // Task 625: the response-bearing round answers inside the player's
        // subtitle-query window — the engine caps its verify wall so
        // fanMs + verify fits the deadline (floor 1500ms); the background
        // drain + max-age=75 refetch upgrade the rest. 0 disables.
        // Task 635: 8500 → 6000. Production measured the first-open picker
        // round at 14.0-14.3s even with the wave shipping (fan ~4s + the
        // ship-deadline verify wall + loop churn) — past the player's
        // subtitle-query window, so the rows never rendered (the owner's
        // "no any single subtitles" report). 6000 puts the nominal answer at
        // ~5.5-6s (fan 4s + verify 2s) INSIDE every player's window; the
        // claimed-rows doctrine (Task 631: a timed-out probe is not evidence
        // of a wrong label; confirmed-wrong/dead never ship) and the
        // max-age=75 drain upgrade keep the labels honest and self-correcting.
        shipDeadlineMs: Math.max(0, parseInt(process.env.SUBS_SHIP_DEADLINE_MS, 10) || 6000),
        storeLookup: (k) => {
          try { return configSync.getConfig(configSync.normaliseSid(k)); } catch { return null; }
        },
      });
    // r19 audit fix: the engine promise MUST have a catch before the race —
    // when the race timer wins and the engine later rejects, an unobserved
    // rejection would kill the process (no unhandledRejection handler could
    // save the request either). The engine itself is allSettled-based; this
    // is belt-and-braces against promise-construction bugs.
    enginePromise.catch(() => ({ tracks: [], logs: [] }));
    // Bounded race — the shared search cache (in-flight deduped) warms for
    // the next picker open; never hold the response past the race window.
    // Task 285 r14 (user: "fix dual subtitles perfect for all users"): the
    // old 5.5s race amputated REAL searches on cold/contended rounds — each
    // provider adapter is budgeted 4.5s (SEARCH_TIMEOUT_MS) and under 0.1-CPU
    // merged contention a just-finishing 4.5s search crossed 5.5s wall time,
    // so the picker answered EMPTY (raceTimeout=1 in the diagnostics header)
    // while everything was configured correctly. 9s = the adapter budget +
    // 2x contention headroom; a finished search lands in-picker instead of
    // only in the cache for the NEXT open. Env hatch:
    //   SUBTITLES_RACE_MS (the promise always continues and caches either way)
    // Task 315: 9s → 18s — full-coverage content verification added an inline
    // verify wall (route budget 12s) ON TOP of the adapter budgets; at 9s the
    // race expired BEFORE a finished search on every oversized set (natsuki
    // 107-row buckets) and the picker shipped EMPTY while the search went on
    // to fill the cache — measured locally: Inception 85 tracks in-picker,
    // Obsession 0 in-picker then 176 in cache. 22s = 4.5s searchers + 12s
    // verify + generous contention headroom (the comment's 18s figure
    // predated the Task-591-verified shipped value; doc drift only — code
    // is the source of truth); cold-picker latency is one-time (6h
    // cache), and the bg upgrade still completes whoever remains.
    const SUBS_RACE_MS = Math.max(4000, parseInt(process.env.SUBTITLES_RACE_MS, 10) || 22_000);
    const engineResult = await Promise.race([
      enginePromise,
      new Promise(resolve => setTimeout(() => resolve(null), SUBS_RACE_MS)),
    ]);
    // Task 282: the old shape destructured the race result directly — the
    // race-timeout branch resolves null and `const { tracks } = null` threw a
    // TypeError into the catch (same empty JSON, plus a scary error log on
    // every expired race). Degrade to the honest empty explicitly instead.
    const tracks = engineResult ? engineResult.tracks : null;
    const list = Array.isArray(tracks) ? tracks : [];
    // Task 278: 64 → 300 — per-language caps are GONE (user-ordered
    // "unlimited for any selected language"); the engine ships ALL ranked
    // candidates bounded only by MAX_SINGLE_TRACKS (250) + MAX_DUAL_TRACKS
    // (24). The route slice must never be the thing that cuts a selected
    // language's tracks.
    // Task 285 r3 (img_5162): belt-and-braces — an engine track that somehow
    // lacks both label and langName still gets a name derived from its own
    // /subtitle-file ref payload (decodeTrackRef), so no response shape can
    // ever hand the player a bare token filename as the track name.
    const out = list
      .slice(0, 300)
      .map((s, i) => {
        let label = String(s?.label || s?.langName || '');
        let lang = String(s?.lang || '');
        if ((!label || !lang) && s?.url) {
          try {
            const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(s.url));
            const ref = tok ? decodeTrackRef(tok[1]) : null;
            if (ref?.p === 'dual' && ref.a?.l && ref.b?.l) {
              const na = SUB_LANG_BY_CODE[ref.a.l]?.name || ref.a.l;
              const nb = SUB_LANG_BY_CODE[ref.b.l]?.name || ref.b.l;
              if (!label) label = `Dual (${na} + ${nb})`;
              if (!lang) lang = `${ref.a.l}+${ref.b.l}`;
            } else if (ref?.l) {
              if (!label) label = SUB_LANG_BY_CODE[ref.l]?.name || ref.l;
              if (!lang) lang = String(ref.l);
            }
          } catch { /* fail-open: previous shape */ }
        }
        return {
          id: String(s?.id || `phoenix-${i}`),
          lang: lang || 'Unknown',
          // Stremio renders `label` (when present and not http-prefixed) and
          // falls back to languages.label(lang) then the URL filename — the
          // img_5161 picker blob. langName is the human pair/name text.
          ...(label ? { label } : {}),
          ...(s?.url ? { url: s.url } : {}),
          // Task 320: keep the engine's dual flag on the wire — Stremio and
          // Nuvio ignore unknown fields, and e2e/probes read dual presence
          // straight off the response instead of regex-matching labels.
          ...(s?.dual ? { dual: true } : {}),
        };
      })
      .filter(s => s.url);

    // ─── Task 426: "Make {Language} (AI)" translation entries ─────────────
    // The StremioSubMaker flow (github.com/xtremexq/StremioSubMaker, AGPL-3.0
    // — flow design credited there), ported to this engine: for each
    // configured target language × the best available source track, the
    // picker gains one entry whose URL is an xlat ref. Selecting it starts
    // the background AI job and serves a loading cue; reselecting loads the
    // finished translation (SubMaker's exact "wait ~1-3 min, reselect" UX).
    // Picker-face ONLY (never /stream cards), gated on the install actually
    // configuring translation (provider + targets + usable key), bounded
    // (≤6 sources × targets, 24 entries total), and keyed by the same
    // capability-token rules as every track — no key material in URLs.
    let makeCount = 0;
    try {
      const tr = ac.subTranslation;
      if (tr?.enabled && Array.isArray(tr.targets) && tr.targets.length && list.length) {
        const trEnv = envTrConfig();
        // Task 428: the gate rides the FULL provider chain (primary + the
        // multi-provider tick's extras) resolved through the same shape the
        // materializer uses — usable entries only, so a misconfigured
        // primary never mints entries that would 404.
        const chain = effectiveProviderChain({
          ...trEnv, ...tr,
          keys: { ...(trEnv.keys || {}), ...(tr.keys || {}) },
          // Task 466: the model picks merge rung-over-rung exactly like the
          // keys map (config pick wins; the operator env rung fills gaps) —
          // a bare tr.models object would otherwise wipe the env picks.
          models: { ...(trEnv.models || {}), ...(tr.models || {}) },
          targets: tr.targets,
        });
        const provOk = chain.length > 0;
        if (provOk) {
          // One ranked source per language (singles only — translating a
          // merged dual track would translate the pair twice over).
          const srcTracks = [];
          const seenLangs = new Set();
          for (const t of list) {
            if (!t?.url || t.dual) continue;
            const code = String(t.lang || '').toLowerCase();
            if (!SUB_LANG_BY_CODE[code] || seenLangs.has(code)) continue;
            // Task 427: the repo's source-languages setting ("translate
            // from") gates Make-entry minting. Task 428: the gate DERIVES
            // from the install's own primary languages — active only while a
            // secondary language is selected (translate primary-language subs
            // into your secondary); empty = every source language found.
            if (Array.isArray(tr.sourceLangs) && tr.sourceLangs.length && !tr.sourceLangs.includes(code)) continue;
            const tok = /\/subtitle-file\/([A-Za-z0-9_-]+?)(?:\.vtt)?(?:[?#]|$)/i.exec(String(t.url));
            const srcRef = tok ? decodeTrackRef(tok[1]) : null;
            if (!srcRef || !srcRef.p || srcRef.p === 'dual' || srcRef.p === 'xlat') continue;
            seenLangs.add(code);
            srcTracks.push({ track: t, srcRef });
            if (srcTracks.length >= 6) break;
          }
          // Task 429 (owner: "Add learn mode below of the secondary language,
          // after they enable ai translation then only show that settings to
          // toggle on for learn mode and show the language choose option.
          // Make sure learn mode works as well."): learn targets JOIN the
          // minting set (after the derived directions, deduped) — each minted
          // ref carries ln=1 and the entry is labeled "Learn {Language} (AI)"
          // so the player can tell the dual-language output apart. The
          // combined set still rides the picker cap (36 since Task 433 —
          // 6 targets × 6 source tracks: the 24 bound of the cap-3 era would
          // hand the LAST picked target zero entries on source-rich faces);
          // learnLangs ride
          // the shape's own 6 cap. Every other ref rides the xml default (no
          // w codes; old refs carrying them still decode + job-key stably).
          const learnLangs = (tr.learnEnabled && Array.isArray(tr.learnLangs)) ? tr.learnLangs : [];
          const learnSet = new Set(learnLangs);
          const allTargets = [...(Array.isArray(tr.targets) ? tr.targets : []), ...learnLangs.filter((l) => !(Array.isArray(tr.targets) ? tr.targets : []).includes(l))];
          // Task 601 (owner 2026-11-20, MEASURED on the owner's own row before a
          // line moved): the nested target→source→provider loop minted target-major,
          // so a config whose FIRST targets saturate the 36-entry cap (the owner's:
          // targets en,ne,zh × 4 source languages × 3 multi providers = 36 exactly)
          // left the LAST targets (ja, ko-kr, learn-ko, new/Newari) with ZERO
          // picker entries — the exact "hand the LAST picked target zero entries"
          // failure Task 433 raised the cap for, re-opened by the multi-provider
          // fan-out (Task 470 made each provider mint its own track, tripling the
          // per-target cost). Measured on the live face: 36/36 entries were
          // en/ne/zh, ja+ko-kr+ko+new minted nothing. FIX: target-FAIR round-robin
          // — every configured target mints its first entry (one provider lane)
          // before ANY target mints its second; the cap, ref shapes, ids and
          // labels are byte-identical, only the ORDER changed. With the owner's
          // row: 7 targets now mint 5 entries each (35) + 1 — ja/ko-kr/new/ko all
          // reach the picker with their own provider lanes, learn targets keep
          // ln=1. No language table edits (the owner's no-hardcode law): the
          // 285-code SUB_LANG_BY_CODE already knows every configured code.
          const targetQueue = allTargets
            .filter((t) => SUB_LANG_BY_CODE[t])
            .map((target) => {
              const isLearn = learnSet.has(target);
              const tName = SUB_LANG_BY_CODE[target].name;
              // one provider lane per (target × source) row, source order preserved
              const rows = [];
              for (const { track, srcRef } of srcTracks) {
                if (srcRef.l === target) continue;
                const srcLabel = String(track.label || SUB_LANG_BY_CODE[srcRef.l]?.name || srcRef.l);
                for (const prov of chain) {
                  rows.push({ isLearn, tName, srcLabel, srcRef, target, prov });
                }
              }
              return rows;
            });
          const cursors = new Array(targetQueue.length).fill(0);
          let progressed = true;
          while (makeCount < 36 && progressed) {
            progressed = false;
            for (let qi = 0; qi < targetQueue.length && makeCount < 36; qi++) {
              const rows = targetQueue[qi];
              if (cursors[qi] >= rows.length) continue;
              const { isLearn, tName, srcLabel, srcRef, target, prov } = rows[cursors[qi]++];
              // Task 470 law (kept): EVERY usable provider in the chain is PRIMARY —
              // the ref carries pr=<provider id>; the job key and the materializer
              // scope to it, so provider A's track is provider A's own work — a
              // failed batch never silently substitutes provider B's translation.
              const ref = { p: 'xlat', src: srcRef, to: target, k: srcRef.k || '', pr: prov.id, ...(isLearn ? { ln: 1 } : {}) };
              const url = trackUrlFor(hostUrlFromReq(req), ref);
              if (!url) continue;
              out.push({
                id: `phoenix-make-${makeCount + 1}`,
                lang: target,
                label: `${isLearn ? 'Learn' : 'Make'} ${tName} (AI · ${prov.label || prov.id}) — from ${srcLabel}`,
                url,
              });
              makeCount++;
              progressed = true;
            }
          }
        }
      }
    } catch { /* Make entries are additive — a builder bug never breaks the picker */ }

    // ─── Task 426 → Task 462: the dual EXPERIMENTAL mark is REMOVED (owner:
    // "remove the tag experimental from the dual subtitles, now its working,
    // so just remove only the experimental tag, don't break anything"). Dual
    // labels ship as the engine builds them; the manifest title and the
    // dashboard chip lost their marks in the same pass.
    if (ac.subDual) {
      for (const t of out) {
        // Task 462: legacy labels minted by a pre-462 cached round may still
        // carry the suffix — strip it on the way out so no player ever
        // renders the retired mark.
        if (t.dual && t.label) t.label = t.label.replace(/\s*—\s*Experimental\s*$/i, '');
      }
    }
    // Task 631 (the user's "still no single subtitle for any movie/series/anime"
    // — production-measured Task-624/625 latency truth): the picker lists tracks
    // but the player's FIRST /subtitle-file fetch of a cold track measured 5.5-21s
    // (upstream download + SRT→VTT + dual merge + Render loop-lag) — past every
    // player's subtitle-fetch patience, so even a listed track rendered NOTHING.
    // warmTracks (the same fire-and-forget helper the /stream card path has used
    // since Task 151) now rides this route on EVERY response — cold wave or warm
    // cache hit alike — materializing the top-ranked tracks (duals first: exactly
    // the rows the picker shows and the user picks) into the 6h file cache while
    // the user is still reading the picker. The player's pick then lands on a
    // cache hit (measured 0.7-2s) instead of a cold upstream round. Inflight-
    // deduped + capped (12) inside warmTracks; a slow provider there can never
    // delay this response.
    if (out.length) {
      warmTracks(fetcher, { hostUrl: hostUrlFromReq(req) }, out, {
        storeLookup: (k) => {
          try { return configSync.getConfig(configSync.normaliseSid(k)); } catch { return null; }
        },
      });
    }
    // Task 285 r3: SELF-DIAGNOSTICS for the "secondary/dual subtitles not
    // showing" class — the failure is invisible from outside (empty picker =
    // zero candidates, zero keys, config lost, or race timeout all render the
    // same). This header makes the WHY readable from any probe without
    // exposing a single secret (counts only; key PRESENCE, never values).
    try {
      // run-5 fix: count the route's RESOLVED rawAddonConfig (store/query merge —
      // the same object the engine's ac.subKeys came from). The old req.rawConfig
      // read reported keys=0 on the pure-query path while the engine genuinely
      // searched with the query's keys (probe-measured mismatch).
      const rawCfg = rawAddonConfig || {};
      const keyCount = ['subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key']
        .filter((k) => typeof rawCfg[k] === 'string' && rawCfg[k].trim()).length;
      const langsP = Array.isArray(ac.subPrimaryLangs) ? ac.subPrimaryLangs.length : 0;
      const langsS = Array.isArray(ac.subSecondaryLangs) ? ac.subSecondaryLangs.length : 0;
      const dualOn = Boolean(ac.subDual);
      const raceTimedOut = engineResult ? 0 : 1;
      const engineLogs = engineResult?.logs || [];
      const lastLog = engineLogs.length ? engineLogs[engineLogs.length - 1] : '';
      // Task 286: per-keyed-provider outcome summary — the old header only
      // exposed the LAST engine log (the candidates/tracks summary), so a
      // keyed provider answering 403 "not_authorized" (SubDL free-tier quota,
      // measured live) or a cooled-down provider was invisible: keys=4 with
      // zero keyed tracks and no why. kp= carries counts + the honest cause
      // per provider (never key material).
      // Task 401: the ship stage rides the same segment — /N singles
      // shipped, +Ndual slots, Mms search wall — jimaku:12c/9s+2d/841ms
      // reads "12 candidates → 9 singles + 2 dual slots shipped, 841ms".
      const kp = Object.entries(engineResult?.perProvider || {})
        .map(([pid, s]) => {
          if (s?.authCooldownMin) return `${pid}:cool${s.authCooldownMin}m(${String(s.note || 'auth').replace(/[^a-z_0-9 ]/gi, '').slice(0, 24)})`;
          if (s?.error) return `${pid}:ERR${String(s.error).replace(/[^a-z_0-9 ]/gi, '').slice(0, 24)}`;
          const ship = `${Number(s?.shipped) || 0}s${Number(s?.shippedDual) ? `+${Number(s.shippedDual)}d` : ''}`;
          const ms = Number.isFinite(s?.ms) ? `/${Math.round(s.ms)}ms` : '';
          return `${pid}:${Number(s?.candidates) || 0}c/${ship}${ms}`;
        })
        .join(',');
      // Task 401: greppable prod log for the jimaku SHIP stage — one line
      // per picker round with the jimaku key armed (search outcome, ship
      // outcome, latency, key state). Cool/absent key states log too so a
      // silent provider is distinguishable from an unconfigured one.
      const jimakuPp = engineResult?.perProvider?.jimaku;
      const jimakuShip = engineResult?.shipByProvider?.jimaku;
      if (jimakuPp || jimakuShip) {
        const shipTxt = jimakuShip ? `${jimakuShip.singles}singles${jimakuShip.duals ? `+${jimakuShip.duals}dual` : ''}` : '0 shipped';
        const msTxt = Number.isFinite(jimakuPp?.ms) ? ` ${Math.round(jimakuPp.ms)}ms` : '';
        const stateTxt = jimakuPp?.authCooldownMin ? ` cooldown=${jimakuPp.authCooldownMin}m` : jimakuPp?.error ? ` error=${String(jimakuPp.error).slice(0, 40)}` : '';
        logger.info(`[jimaku-ship] /subtitles: candidates=${Number(jimakuPp?.candidates) || 0} shipped=${shipTxt}${msTxt}${stateTxt} tracks=${out.length}`);
      }
      res.setHeader('X-Phoenix-Subs-Debug', [
        `keys=${keyCount}`, `primary=${langsP}`, `secondary=${langsS}`, `dual=${dualOn ? 1 : 0}`,
        `tracks=${out.length}`, `dualTracks=${out.filter((t) => String(t.lang || '').includes('+') || /dual/i.test(t.label || '')).length}`,
        `raceTimeout=${raceTimedOut}`,
        // Task 426: how many AI-translation entries this picker carries (0
        // when translation is unconfigured — the honest default).
        makeCount ? `make=${makeCount}` : null,
        // Task 317: where the subtitle config came from — store / query /
        // owner-default / query-sync-store / none. The "secondary never
        // shows" class is a CONFIG-DELIVERY failure; this makes the delivery
        // state readable from any probe.
        subCfgSrc ? `cfgSrc=${subCfgSrc}` : null,
        kp ? `kp=${kp}` : null,
        // Task 320: how many candidates the verify wall left unread — the
        // drain keeps probing them (labels upgrade within ~2 min); a picker
        // that reads this>0 knows the served labels are still provisional.
        Number.isFinite(engineResult?.unverified) && engineResult.unverified > 0 ? `unverified=${engineResult.unverified}` : null,
        lastLog ? `last=${String(lastLog).replace(/[^\x20-\x7E]/g, ' ').slice(0, 100)}` : null,
        `phases=conv:${Date.now() - subsConvT0}ms,engine:${Date.now() - subsEngineT0}ms,ship:${Date.now() - subsPhaseT0}ms`,
      ].filter(Boolean).join('; '));
    } catch { /* diagnostics never break the response */ }
    // Never pin an empty/timeout answer — a short TTL lets the warmed cache
    // win the next request; rich sets stay cacheable 10min.
    // Task 320: while the background drain still has unread candidates,
    // serve max-age=75 instead of 600 — the drain upgrades the cached set
    // (relabels PT/KO/AR out of the en bucket, collapses clones) within
    // ~2-3 min of the first request, and the player's next fetch must see
    // the corrected labels instead of pinning the provisional set for the
    // full 10 minutes. Fully-verified (unverified=0) sets keep 600.
    const unverifiedLeft = Math.max(0, Number(engineResult?.unverified) || 0);
    res.setHeader('Cache-Control', `public, max-age=${out.length > 0 ? (unverifiedLeft > 0 ? 75 : 600) : 30}`);
    res.json({ subtitles: out });
  } catch (e) {
    logger.error(`[${ADDON_NAME}] subtitles error: ${e?.message || e}`);
    // Task 631: the catch shipped a bare {"subtitles":[]} with NO debug
    // header — prod measured exactly that face once (Inception round-1:
    // 200, 0 tracks, 5.8s, X-Phoenix-Subs-Debug ABSENT) and the WHY was
    // unreadable from outside. Same ASCII-safe class as the happy-path
    // header; never any secret material.
    try {
      res.setHeader('X-Phoenix-Subs-Debug', [
        'error=route-catch',
        `err=${String(e?.message || e).replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90)}`,
      ].join('; '));
    } catch { /* header best-effort */ }
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ subtitles: [] });
  }
});

// ─── Task 266: subtitle track materialization endpoint ───────────────────
// Serves the engine's tracks: /subtitle-file/<base64url-ref>.vtt
//   - ref = provider-specific download pointer (NO API keys ever embedded;
//     keys resolve per-install from the vault/store via ref.k = sync id)
//   - materialize = fetch (host-allowlisted, egress-guarded) → unzip →
//     decode → sanitize → normalize → (dual: auto-align + merge) → VTT
//   - 6h cache + in-flight dedupe; miss after a restart re-materializes.
app.get('/subtitle-file/:ref', async (req, res) => {
  // Task 632: foreground-pressure stamp — the player's actual track fetch
  // (the leg whose cold miss measured 5.5-21.2s). Background probes yield
  // while the file materializes; released on res close.
  playbackGate.beginFg();
  res.on('close', () => playbackGate.endFg());
  const rawRef = String(req.params.ref || '').replace(/\.vtt$/i, '');
  const ref = decodeTrackRef(rawRef);
  // Task 285 r17: keyless granite refs materialize like any provider ref.
  // Task 426: xlat refs (AI translation) carry the SOURCE ref inside and
  // materialize through the same allowlisted single-ref paths.
  if (!ref || typeof ref.p !== 'string'
    || (ref.p !== 'dual' && ref.p !== 'xlat'
      && !SUB_PROVIDERS.some((p) => p.id === ref.p) && !KEYLESS_PROVIDER_IDS.includes(ref.p))) {
    return res.status(400).send('bad subtitle ref');
  }
  try {
    // Task 401: jimaku ship-stage instrumentation — the LAST unmeasured leg
    // is the actual file serve. Successes used to log nothing (only failures
    // carried a warn), so prod could not tell a healthy jimaku track from a
    // dead picker row. Every jimaku ref (and every dual pair carrying a
    // jimaku side) now logs bytes + wall time; failures keep their existing
    // materializeTrack warn + X-Subtitle-Error header.
    const isJimakuServe = ref.p === 'jimaku' || (ref.p === 'dual' && (ref.a?.p === 'jimaku' || ref.b?.p === 'jimaku'));
    const serveT0 = isJimakuServe ? Date.now() : 0;
    const vtt = await Promise.race([
      materializeTrack(fetcher, { hostUrl: hostUrlFromReq(req) }, ref, {
        logger,
        storeLookup: (k) => {
          try { return configSync.getConfig(configSync.normaliseSid(k)); } catch { return null; }
        },
      }).catch((e) => {
        // r19 audit fix: the raced promise had NO catch — if the 12s timer
        // won and materialization later rejected, the rejection was
        // unobserved (process-kill class). Record the reason honestly.
        try { subtitleFailReasons.set(encodeTrackRef(ref), String(e?.message || e).slice(0, 200)); } catch { /* diagnostics only */ }
        return null;
      }),
      new Promise(resolve => setTimeout(() => resolve(null), 12_000)),
    ]);
    if (!vtt) {
      if (isJimakuServe) logger.warn(`[jimaku-ship] materialize MISS (${subtitleFailReasons.get(encodeTrackRef(ref)) || 'timeout/empty'}) ${String(req.originalUrl || '').slice(0, 40)}`);
      // r19 audit fix: a RACE-TIMEOUT null (and any transient miss) must not
      // be pinned by CDNs for a minute — the next fetch may succeed once the
      // in-flight search warms. 404 stays cacheable short for real misses;
      // no-store would thrash players, so 5s is the compromise.
      res.setHeader('Cache-Control', 'public, max-age=5');
      // Diagnostic surface (no secrets — reason class only): materializeTrack
      // logs the full detail; the header lets a prod probe of a failing track
      // read WHY without server access (user report: tracks 404 with zero trail).
      // Header values are latin-1 — strip everything outside printable ASCII
      // (reason strings carry em dashes / typographic quotes).
      const reason = subtitleFailReasons.get(encodeTrackRef(ref)) || 'materialization returned no content';
      res.setHeader('X-Subtitle-Error', String(reason).replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'materialization failed');
      return res.status(404).send('subtitle unavailable');
    }
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    // Task 426: a still-RUNNING translation job must never pin its loading
    // cue, and a FAILED job's honest error cue must not pin either (the
    // cooldown-lapsed retry has to reach the player) — both ride a 5s TTL
    // while finished translations cache 6h like every other track.
    const trState = ref.p === 'xlat' ? trJobState(ref) : null;
    if (trState === 'pending' || trState === 'error') res.setHeader('Cache-Control', 'public, max-age=5');
    else res.setHeader('Cache-Control', 'public, max-age=21600');
    if (isJimakuServe) logger.info(`[jimaku-ship] materialize ok bytes=${Buffer.byteLength(vtt, 'utf8')} ms=${Date.now() - serveT0}`);
    res.send(vtt);
  } catch (e) {
    logger.error(`[${ADDON_NAME}] subtitle-file error: ${e?.message || e}`);
    res.status(502).send('subtitle fetch failed');
  }
});

// ─── Task 266: real-time provider key validation (configure UI Test) ─────
app.post('/api/subtitles/test-keys', mkTier(SUBKEY_TEST_LIMIT_GLOBAL, () => 'global', 'subkey-test-global'), mkTier(SUBKEY_TEST_LIMIT_PER_CLIENT, xffClientKey, 'subkey-test-per-client'), async (req, res) => {
  // Same same-origin/operator-token guard as /api/status/refresh — the test
  // endpoint triggers up-to-5 upstream API calls per press and must not be
  // scriptable cross-origin.
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const originOk = origin && /^https?:\/\//i.test(origin) && new URL(origin).host === host;
  const tokenOk = process.env.ADDON_PASSWORD && addonPasswordMatches(req.headers['x-phoenix-token']);
  if (!originOk && !tokenOk) {
    return res.status(403).json({ error: 'Key testing requires a same-origin browser request or the operator token.' });
  }
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const results = {};
  const jobs = SUB_PROVIDERS.map(async (p) => {
    const key = typeof body[p.id] === 'string' ? body[p.id].slice(0, 300) : '';
    // Task 534 (owner: "fix wyzie subs showing invalid not even configured …
    // Make it only show valid or invalid after user adds the api key, until
    // then show optional like other 4 providers"): the Task-476 wyzie
    // empty-box special-case is RETIRED — ALL five providers share the one
    // contract again: a key ⇒ real live probe; an empty box ⇒ the plain
    // 'No key provided' verdict, which the UI renders as the grey Optional
    // chip exactly like the other four providers.
    results[p.id] = key ? await testSubKey(fetcher, { hostUrl: hostUrlFromReq(req) }, p.id, key) : { provider: p.id, valid: false, message: 'No key provided', latencyMs: 0 };
  });
  await Promise.race([
    Promise.all(jobs),
    new Promise(resolve => setTimeout(resolve, 9000)),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ results, languages: SUB_LANGUAGES });
});

// ─── Task 426: real-time AI translation provider test (configure UI) ─────
// One real one-cue translation round-trip per press. Same CSRF posture as
// test-keys (same-origin browser or operator token) — the endpoint spends
// the install's AI quota and must not be scriptable cross-origin.
app.post('/api/subtitles/test-translation', mkTier(SUBKEY_TEST_LIMIT_GLOBAL, () => 'global', 'subkey-test-global'), mkTier(SUBKEY_TEST_LIMIT_PER_CLIENT, xffClientKey, 'subkey-test-per-client'), async (req, res) => {
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const originOk = origin && /^https?:\/\//i.test(origin) && new URL(origin).host === host;
  const tokenOk = process.env.ADDON_PASSWORD && addonPasswordMatches(req.headers['x-phoenix-token']);
  if (!originOk && !tokenOk) {
    return res.status(403).json({ error: 'Provider testing requires a same-origin browser request or the operator token.' });
  }
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const provider = String(body.provider || '').trim().toLowerCase();
  // Task 466: the per-provider MODEL PICK rides again (owner: "there is no
  // any option for any of the provider to choose the ai model where the real
  // repo has an option") — body.model (≤120) overrides the registry default
  // for THIS test; the install's saved pick rides trCfg.models at job time
  // (the Task-428 removal is superseded by the owner's new order).
  const modelPick = typeof body.model === 'string' ? body.model.trim().slice(0, 120) : '';
  const trCfg = {
    provider,
    keys: {},
    models: modelPick ? { [provider]: modelPick } : {},
    customUrl: typeof body.customUrl === 'string' ? body.customUrl.trim().slice(0, 300) : '',
    customModel: typeof body.customModel === 'string' ? body.customModel.trim().slice(0, 120) : '',
  };
  // Key rides the body under the provider id; googletranslate needs none.
  if (typeof body.key === 'string' && body.key.trim()) trCfg.keys[provider] = body.key.trim().slice(0, 400);
  // Task 444: the fast test lane (1 attempt, 8s per-call cap in the engine)
  // bounds this at 30s — the old 60s race rode a stale "90s cap" message and
  // let a hanging test pin the "Testing…" chip for a full minute.
  const result = await Promise.race([
    testTrProvider(fetcher, { hostUrl: hostUrlFromReq(req) }, provider, trCfg),
    new Promise(resolve => setTimeout(() => resolve({ provider, valid: false, message: 'Provider test timed out (30s fast-verification cap exceeded upstream)', latencyMs: 30_000 }), 30_000)),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ result, providers: TR_PROVIDERS.map((p) => ({ id: p.id, label: p.label, keyRequired: p.keyRequired, defaultModel: p.defaultModel, keyHint: p.keyHint || '' })) });
});

// ─── Task 466: LIVE per-provider AI model catalog (configure UI) ─────────
// The "choose ai model" feature the reference repo (StremioSubMaker) has for
// every provider. One catalog read through the USER'S OWN key — the list is
// exactly what this account would really serve. Same CSRF posture + rate
// tiers as the other test lanes (the endpoint spends upstream quota).
// Task 468: the picker's rows are {id,label} pairs — the REGISTRY's curated,
// known-working models ride FIRST (labeled with the shared humanizer), then
// the live catalog; the owner's "organized way" requirement + the picker must
// never render raw image-gen slugs even when a provider's live catalog
// filters regress. Deduped by id, live rows keep their official labels.
function mergeTrModelRows(providerId, liveRows) {
  const reg = TR_PROVIDERS.find((x) => x.id === providerId);
  const out = [];
  const seen = new Set();
  const push = (id, label) => {
    const s = String(id || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push({ id: s, label: String(label || '').trim() || humanizeModelLabel(s) });
  };
  for (const id of (reg?.models || [])) push(id, humanizeModelLabel(id));
  for (const r of (Array.isArray(liveRows) ? liveRows : [])) {
    if (r && typeof r === 'object') push(r.id, r.label);
    else push(r, humanizeModelLabel(r));
  }
  return out.slice(0, 400);
}

app.post('/api/subtitles/tr-models', mkTier(SUBKEY_TEST_LIMIT_GLOBAL, () => 'global', 'subkey-test-global'), mkTier(SUBKEY_TEST_LIMIT_PER_CLIENT, xffClientKey, 'subkey-test-per-client'), async (req, res) => {
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const originOk = origin && /^https?:\/\//i.test(origin) && new URL(origin).host === host;
  const tokenOk = process.env.ADDON_PASSWORD && addonPasswordMatches(req.headers['x-phoenix-token']);
  if (!originOk && !tokenOk) {
    return res.status(403).json({ error: 'Model listing requires a same-origin browser request or the operator token.' });
  }
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const provider = String(body.provider || '').trim().toLowerCase();
  const p = TR_PROVIDERS.find((x) => x.id === provider);
  if (!p) return res.status(400).json({ error: 'Unknown provider' });
  const key = typeof body.key === 'string' ? body.key.trim().slice(0, 400) : '';
  const customUrl = typeof body.customUrl === 'string' ? body.customUrl.trim().slice(0, 300) : '';
  const result = await Promise.race([
    listProviderModels(fetcher, { hostUrl: hostUrlFromReq(req) }, provider, { key, customUrl })
      .then((live) => ({ provider, models: mergeTrModelRows(provider, live), defaultModel: p.defaultModel || '' }))
      .catch((e) => ({ provider, models: mergeTrModelRows(provider, []), error: String(e?.message || e).replace(/\b(?:sk-or-v1-|AIza|AQ\.)[A-Za-z0-9_-]{8,}/g, '***').slice(0, 160) })),
    new Promise((resolve) => setTimeout(() => resolve({ provider, models: mergeTrModelRows(provider, []), error: 'Model listing timed out (15s)' }), 15_000)),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json(result);
});

// ─── Task 466: keyless-layer live check (configure UI) ────────────────────
// The built-in keyless providers (The Subtitle Database, Stremio Community
// Subtitles, OS V3 mirror, anonymous OS XML-RPC, granite/natsuki/subtitlecat)
// ride every install with zero keys — this probe runs each layer's REAL
// searcher once (Shawshank/en) so the UI chips show honest up/down truth.
app.post('/api/subtitles/test-keyless', mkTier(SUBKEY_TEST_LIMIT_GLOBAL, () => 'global', 'subkey-test-global'), mkTier(SUBKEY_TEST_LIMIT_PER_CLIENT, xffClientKey, 'subkey-test-per-client'), async (req, res) => {
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const originOk = origin && /^https?:\/\//i.test(origin) && new URL(origin).host === host;
  const tokenOk = process.env.ADDON_PASSWORD && addonPasswordMatches(req.headers['x-phoenix-token']);
  if (!originOk && !tokenOk) {
    return res.status(403).json({ error: 'Keyless check requires a same-origin browser request or the operator token.' });
  }
  const results = await Promise.race([
    testKeylessProviders(fetcher, { hostUrl: hostUrlFromReq(req) }),
    new Promise((resolve) => setTimeout(() => resolve({}), 18_000)),
  ]);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ results, ids: KEYLESS_CHECK_IDS });
});

// Real-time source status — the payload the configure UI's per-source dots
// and the /status page render. Three honest states:
//   up       — the background monitor's most recent real probe of this source
//              returned results (or passive user traffic delivered recently)
//   down     — the latest real probe/traffic produced nothing or errored
//   unknown  — the source has not been probed since this boot (never guessed)
// Passive telemetry (Task 90) is merged at read time: a source the monitor
// has not reached yet but that just delivered on a real user request shows
// what actually happened instead of a stale "unknown".
// Task 130: force a REAL live re-check of every source (the configure UI's
// refresh button). Kicks a fast sequential sweep (short gaps, playback-
// yielding); statuses update per-source as probes land — the UI keeps
// polling /api/status while `sweeping` is true.
let lastForcedSweepOkAt = 0;
app.post('/api/status/refresh', statusRefreshTier, (req, res) => {
  // Task 252 security-audit run-1 (confirmed medium): the global same-origin
  // guard passes Origin-less POSTs that merely set application/json, letting
  // any scripted client force a ~72-source sequential probe sweep. Require a
  // browser same-origin Origin, or the operator token (ADDON_PASSWORD) for
  // headless/operator scripts.
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const originOk = origin && /^https?:\/\//i.test(origin) && new URL(origin).host === host;
  // Task 253 run-2 (confirmed low: addon-password-non-constant-time-compare):
  // constant-time operator-secret compare (see addonPasswordMatches below).
  const tokenOk = process.env.ADDON_PASSWORD && addonPasswordMatches(req.headers['x-phoenix-token']);
  if (!originOk && !tokenOk) {
    return res.status(403).json({ error: 'Refresh requires a same-origin browser request or the operator token.' });
  }
  // r22 security-audit run-1 (confirmed low: status-refresh-spoofable-origin):
  // the Origin check is CSRF-only — Origin is attacker-settable outside
  // browsers, so a loop could keep a forced sweep at 100% duty cycle.
  // Single-flight bounds concurrency (SourceMonitor), this bounds DUTY: one
  // accepted sweep per 3 minutes on top of the 6/min per-client tier.
  const now = Date.now();
  if (now - lastForcedSweepOkAt < 3 * 60 * 1000) {
    return res.status(429).json({ error: 'A refresh sweep already ran recently — try again in a few minutes.' });
  }
  const out = requestForcedSweep(sources, ANIME_ONLY_SOURCE_IDS);
  if (out && out.started) lastForcedSweepOkAt = now;
  res.setHeader('Cache-Control', 'no-store');
  res.json(out);
});

app.get('/api/status', (req, res) => {
  const monitor = getMonitorStatus();
  const telemetry = getSourceStatus();
  const watchSummary = getEgressWatchSummary();
  const providers = {};
  for (const s of sources) {
    const m = monitor.providers[s.id] || null;
    const t = telemetry[s.id] || null;
    // Task 359: the per-source merge moved to the SHARED pure function
    // mergedProviderRow (SourceStatus.js) — the /api/status handler and the
    // task359 fixtures test the exact same merge (one merge, one truth).
    // New in the merge: real user-traffic evidence (lastRealDelivery,
    // realTotals) rides every row, and a REAL delivery inside the 3h
    // freshness window upgrades a probe-window down/zero to up + probeZero
    // note (staticContent-flagged rows never upgrade; egress-watch override
    // still reads the RAW monitor status, unchanged).
    const w = watchVerdictFor(s.id, watchSummary);
    providers[s.id] = mergedProviderRow(s, m, t, w);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    providers,
    lastUpdated: monitor.lastUpdated,
    sweepCount: monitor.sweepCount,
    monitoring: monitor.monitoring,
    // Task 130: true while a user-forced live re-check sweep is running —
    // the configure UI's refresh button polls this to know when to stop.
    sweeping: monitor.sweeping,
    version: VERSION,
    // r24 (user order: "run the console SQL in NEEDS-VALIDATION.md for a
    // one-glance DB size"): the pragma_page_count/readout surfaced here.
    // Refreshed on a 5-minute timer (see refreshDbBlockCache) so the 30s
    // status polls never add per-poll round trips. Only metadata (bytes,
    // row counts) — no user content, no emails, no config bodies.
    db: dbBlockCache.value,
    // Task 285b: whether the OWNER's env fallback keys are armed (the r18
    // free SubDL/Wyzie underlay). Boolean PRESENCE per provider — never the
    // key material — so the deployment owner can see at a glance whether the
    // keyed layer actually contributes on zero-key installs (an unarmed
    // underlay is invisible in every other surface: installs without pasted
    // keys just silently search the keyless layer only).
    subtitleEnvKeys: envProviderKeysArmed(),
  });
});
// r24: 5-minute cache for the /api/status db size block (see the route note).
const dbBlockCache = { at: 0, value: null };
async function refreshDbBlockCache() {
  const now = Date.now();
  if (dbBlockCache.value && now - dbBlockCache.at < 5 * 60 * 1000) return dbBlockCache.value;
  const stats = await userStore.dbStats().catch(() => null);
  const scRows = await streamCacheStore.rowsCount().catch(() => null);
  dbBlockCache.value = {
    bytes: stats?.bytes ?? null,
    freeBytes: stats?.freeBytes ?? null,
    pageSize: stats?.pageSize ?? null,
    pages: stats?.pages ?? null,
    uploadsBytes: stats?.uploadsBytes ?? null,
    streamCacheRows: scRows ?? stats?.streamCacheRows ?? null,
    streamCacheMaxRows: streamCacheStore.stats().maxRows ?? null,
    tables: stats?.tables ?? {},
    measuredAt: new Date().toISOString(),
  };
  dbBlockCache.at = now;
  return dbBlockCache.value;
}
refreshDbBlockCache().catch(() => {});
setInterval(() => { refreshDbBlockCache().catch(() => {}); }, 5 * 60 * 1000).unref();

// Source registry for the configure UI — ids, labels, content types and the
// curated display tags. The page's provider order + provider cards read this.
app.get('/sources.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.json(sources.map(s => {
    const animeOnly = sourceRegistry.isAnimeOnly(s.id) ||
      (Array.isArray(s.contentTypes) && s.contentTypes.length === 1 && s.contentTypes[0] === 'anime');
    // Task 110 tag precedence: curated (addonConfig) → instance-declared
    // (source.tags via the registry) → derived from contentTypes. A new or
    // deleted source therefore ALWAYS shows correct classification here —
    // the configure UI's Sources list + provider order inherit it as-is.
    const tags = SOURCE_TAGS[s.id]
      || sourceRegistry.instanceTagsFor(s.id)
      || sourceRegistry.deriveTagsFor(s, { animeOnly });
    return {
      id: s.id,
      label: s.label || s.id,
      contentTypes: s.contentTypes || [],
      animeOnly,
      tags,
    };
  }));
});

// Live formatter preview — the configure UI debounces template edits here and
// renders the returned sample cards, so what you see is what the resolver
// will produce. `defaults` powers the "Default" preset chip.
// Task 102: the Default formatter preset IS the addon's own previous format
// — the native card builder that ran before the formatter UI existed
// (buildName/buildTitle in StreamResolver).
// Task 103: the Default preset's visible template text is the pass-through
// pair below — the resolver feeds stream.name/stream.title from
// buildName/buildTitle, so the pair renders the pre-UI format byte-exact.
// Fully-empty templates still take the native endpoint path (a cleared
// editor is a safe backstop, not a broken state).
const { FORMATTER_DEFAULTS, FORMATTER_SAMPLES, tidyPreviewText, normalisePreviewSample } = createRequire(import.meta.url)('./utils/formatterPreviewShared.cjs'); // Task 374: the preview samples, tidy and the sample normaliser moved verbatim to the shared module the browser bundle also ships
// ──────────── Task 124: auto-sync config store API ────────────
// The configure page POSTs the live config under a stable sync id on every
// change; already-installed addons resolve the same id on every manifest/
// stream/subtitles request (store > embedded bootstrap). The id is a random
// per-browser capability — no auth beyond possessing the id.
// ──────────── Task 192: UUID credential accounts (AIOMetadata-parity) ────────────
// Same-to-same port of AIOMetadata's per-user configuration account endpoints
// (addon/lib/configApi.js): POST /api/config/save, POST /api/config/load/:userUUID,
// PUT /api/config/update/:userUUID, GET /api/config/is-trusted/:uuid, GET
// /api/config/addon-info. Passwords are bcrypt(12) hashes (SHA-256 legacy
// verify kept, auto-migrated), every write embeds the md5-based configHash,
// a successful save always trusts the UUID, and stale multi-device saves are
// rejected with 409 CONFIG_CHANGED via baseVersion. The account's config is
// bridged into the Task 124 sync-id store under the account's deterministic
// 'u<uuid-without-dashes>' sid, so every device installed with the account's
// /stremio/<uuid>/manifest.json URL picks changes up live (Task 130 machinery)
// and the store rehydrates from the DB after any redeploy. SSO/session flows are
// out of scope by design — UUID + password only. Registered BEFORE the generic
// /api/config/:sid sync-store routes so '/save' is never captured as a sid.
const ACCOUNT_ADDON_PASSWORD_SET = !!(process.env.ADDON_PASSWORD && process.env.ADDON_PASSWORD.length > 0);
function accountInstallUrl(req, userUUID) {
  // AIOMetadata installUrl.js buildInstallUrl() — HOST_NAME env wins, else the
  // request's own host; always https (Render terminates TLS).
  // Task 358 / run-14 wave 5 (R14-NV proxy-host-face-3): the request path
  // minted from raw req.get('host') below the Task-321 bar — rides
  // hostUrlFromReq now (Host pinned to RENDER_EXTERNAL_URL when set; scheme
  // clamped; malformed Host shapes fall back to the pinned origin).
  if (process.env.HOST_NAME) {
    const base = process.env.HOST_NAME.startsWith('http') ? process.env.HOST_NAME : `https://${process.env.HOST_NAME}`;
    return `${base}/stremio/${userUUID}/manifest.json`;
  }
  return `${hostUrlFromReq(req).origin}/stremio/${userUUID}/manifest.json`;
}
function accountNewerThanBase(req, stored) {
  const base = Number(req.body?.baseVersion);
  if (!Number.isFinite(base) || req.body?.force === true) return null;
  const current = Number(stored?.configVersion) || 0;
  return current > base ? current : null;
}
// ── Task 234: VERSION-CONFIG CONSISTENCY BRIDGE ──
// The user's "test" version (anime-only) returned cinewave/4khdhub streams and
// its gear landed on the aio config. Prod evidence: the account's DURABLE
// library copy of the version held 74 sources while the version's own store
// entry held the correct 9 — the two copies DIVERGED. Both consumers read a
// different copy: versionInstallMiddleware's ABSENT-ONLY seed and the gear's
// auto-activation read the account's local_versions copy (library), while
// every live stream request reads the version's own store sid. The divergence
// source was client-side (Task 234 fix in configure.js: "Save this change"
// never persisted the library), but the server must also make the two copies
// CONVERGE on every durable write so they can never silently disagree again:
// whenever an account config lands (save / update / library-PUT), each
// embedded version snapshot is ALSO written under the version's own store
// sid. The library becomes the single source of truth and the store follows
// it — gear activation, stream resolution and post-deploy seeds all see the
// same bytes. Invalid ids / oversized configs are skipped silently
// (setConfig's own validation answers those).
//
// Task 238 (live-repro'd poison loop, user: "still same issue… showing aio"):
// the LOAD route used to run this bridge in full-overwrite mode too — but the
// load is a READ (a login), and its library bytes can be STALER than the
// version's own store entry (the store is what the addon actually serves and
// what "Save this change" / the Task 235 follow POST directly). Every
// gear→login then STOMPED a healthy store copy with the older library bytes
// and the leak resurrected itself.
//
// Task 242: verified/unverified distinction resolves the flip-flop — writes
// that proved the account password (VERIFIED) are the user's own durable
// gestures and win by freshness; everything else (old clients, stale tabs,
// anonymous copy gestures) is UNVERIFIED and re-aligns to the library embed
// on every durable write and every version-URL hit. keepAllVerified (the
// login/read path) never touches verified entries at all.
// ── Task 285 r5: ACCOUNT-LEVEL SUBTITLE SETTINGS INHERIT FOR VERSION SNAPSHOTS ──
// Implemented in src/utils/subtitleInherit.cjs (unit-testable seam) — see the
// module header for the full two-eras contract. Every version-store write
// path (bridgeVersionsIntoStore below, the version-install seed/align above)
// wraps the snapshot with the account row's subtitle settings, so "all config
// versions" serve the account's subtitle configuration exactly like the main
// install does.
const { withInheritedSubtitleSettings } = createRequire(import.meta.url)('./utils/subtitleInherit.cjs');

// r23 security-audit run-1 NV (`version-entry-configless-skip`) — the
// WRITE-side half of the fix. Every account-config write path (/save,
// /update, /api/user) used to persist the client's local_versions VERBATIM,
// so a legacy/foreign client could land a version row with NO config object
// (the degenerate shape the version-install heal used to skip). The library
// PUT already shaped entries server-side — that shaping is now ONE shared
// helper used by ALL four write paths, so a config-less row can no longer be
// created at all (the hit-path heal above stays as defense-in-depth for
// rows that predate this). Identity for well-formed dashboard payloads.
const LIB_VERSION_CAP = 20;
// Task 386: formatter_active_id (the persisted applied-format marker) joins
// the strip — version snapshots must never nest library state, exactly like
// the client's own LIB_KEYS twin in configure.js.
const LIB_KEYS = ['formatter_templates', 'local_versions', 'activated_version_id', 'formatter_active_id'];
function normalizeLocalVersionsForEmbed(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  return list.slice(-LIB_VERSION_CAP).map((v) => {
    const cfg = (v && typeof v.config === 'object' && v.config) ? { ...v.config } : {};
    for (const k of LIB_KEYS) delete cfg[k];
    // Task 555: the badge pack is ACCOUNT-level state (its own column) — a version snapshot
    // can never carry or restore it (the durable library stays pack-free by construction).
    delete cfg.badge_pack;
    // run-7 audit fix (version-install-client-sid-account-store-overwrite):
    // pin the version-id capability shape server-side — 'u'+32hex would name
    // a victim's ACCOUNT sid in the shared sync store via the version-install
    // seed. Legit dashboard ids are v<base36-ms><6 base36> — always in shape.
    const rawId = String((v && v.id) || '');
    const id = /^[a-z0-9][a-z0-9-]{0,47}$/.test(rawId) ? rawId : '';
    return {
      id,
      label: String((v && v.label) || '').slice(0, 120),
      createdAt: String((v && v.createdAt) || '').slice(0, 40) || new Date(0).toISOString(),
      config: cfg,
    };
  }).filter((v) => v.id);
}

function bridgeVersionsIntoStore(config, { keepAllVerified = false, accountWrittenAt = 0, ownerUuid = null } = {}) {
  try {
    const versions = Array.isArray(config?.local_versions) ? config.local_versions : [];
    for (const v of versions) {
      if (!v) continue;
      const sid = configSync.normaliseSid(v.id);
      if (!sid) continue;
      // Task 321 (security audit run-1, confirmed-high bridge-local-versions-
      // foreign-sid-verified-store-write): the client-supplied version id is an
      // ATTACKER-CHOSEN sid — without owner binding, a password-proven account
      // write landed verified:true entries under (a) the victim's ACCOUNT sid
      // (the /stremio/<uuid>/ serve path is a store HIT with no heal) and (b)
      // the victim's version sids with NO owner stamp (the heal's ownerOk
      // tolerance accepted the ownerless verified entry on freshness — poison
      // survived a heal hit). The r22 owner stamp exists only on
      // POST /api/config/:sid; the bridge is now bound to the same doctrine:
      //   1. account-segment sids (u<32hex>) are NEVER writable through the
      //      bridge (the raw doors 403 them — the bridge matches),
      //   2. a sid durably owned by ANOTHER account is skipped entirely,
      //   3. every accepted write is stamped with ownerUuid (same param shape
      //      as the guarded door) so the heal only trusts owner-matching bytes.
      if (isAccountSegmentSid(sid)) continue;
      if (ownerUuid && userStore.isVersionSidForeignOwned(sid, ownerUuid)) continue;
      // r23 (NV `version-entry-configless-skip`): config-less embeds no
      // longer SKIP the bridge — {} IS the durable truth for such a version,
      // so the store entry converges to inherited-empty exactly like any
      // other durable write (the verified/keepAllVerified doctrine below is
      // untouched).
      // Task 243: stamp the durable sid → owner map FIRST (even when the
      // entry below is left untouched) so an s-form request after a restart
      // can rehydrate THIS version's real snapshot instead of failing open
      // to the all-sources default (or dying to empties).
      if (ownerUuid) { try { userStore.noteVersionSidOwner(sid, ownerUuid); } catch { /* best-effort */ } }
      // Task 242: the account's embedded library snapshot IS the durable truth
      // for its versions — every durable account write re-aligns the version's
      // store entry to it. A store entry written WITH server-side account
      // verification survives only when it is FRESHER than this account row
      // (a just-landed armed save whose paired library PUT is still in
      // flight — its bytes reach the library through that PUT anyway).
      // keepAllVerified (the login/read path) additionally never touches a
      // verified entry regardless of age — a login must never stomp the
      // addon's own verified bytes (the Task 238 poison-loop guard, kept).
      // Everything UNVERIFIED (old clients, stale tabs, anonymous copy
      // gestures) is re-aligned right here — the sticky-poison class dies.
      const entry = configSync.getEntry(sid);
      if (entry) {
        if (entry.verified) {
          if (keepAllVerified) continue;
          if (Number(entry.updatedAt) > Number(accountWrittenAt || 0)) continue;
        }
      }
      // Task 285 r5: pre-subtitle-era snapshots inherit the ACCOUNT row's
      // subtitle settings at the store-write path — a version addon can never
      // again serve a subtitle-less config while the account holds keys/langs.
      const vCfg = (v.config && typeof v.config === 'object') ? v.config : {};
      // Task 321: the write carries the owner stamp (same shape as the guarded
      // sid door) so the heal's ownerOk check binds first-claimed versions to
      // THIS account — an ownerless verified entry can no longer defeat the heal.
      configSync.setConfig(sid, { ...withInheritedSubtitleSettings(vCfg, config), sync_id: sid }, { verified: true, owner: ownerUuid || undefined });
    }
  } catch { /* best-effort consistency — never blocks the response */ }
}
function accountRejectStaleSave(res, newer) {
  return res.status(409).json({
    error: 'This configuration was changed in another tab or device after this page loaded.',
    code: 'CONFIG_CHANGED',
    configVersion: newer,
  });
}
function accountStoreUnavailable(res) {
  return res.status(503).json({ error: 'User accounts are unavailable (database not configured).' });
}

// Task 383 (user law: UNLIMITED name/description templates): the durable size
// gate measures the COMPRESSED bytes — exactly what userStore gzip-encodes into
// the Turso row — not the raw JSON. Dense template text (emoji, repeated token
// scaffolding, long label blocks) compresses 10-50×, so a multi-megabyte
// template pair lands far under the 512KB compressed ceiling (effectively
// unlimited for text), while the run-5 abuse class (incompressible multi-MB
// payloads filling the shared store) stays bounded at the same order it always
// was. Replacing the three raw-64KB gates (run-5/run-8) — a raw gate at any
// realistic size would either re-create the Task-382 truncation class or let
// incompressible junk through; the compressed metric is the honest boundary.
function durableConfigTooLarge(configObj) {
  try {
    return userStore.encodeConfigBlob(JSON.stringify(configObj)).length > userStore.MAX_DURABLE_CONFIG_BYTES;
  } catch {
    return true; // unstringifiable/uncompressible — refuse durably
  }
}
function durableConfigTooLargeMsg() {
  return `Config too large when stored (${Math.round(userStore.MAX_DURABLE_CONFIG_BYTES / 1024)}KB compressed limit) — reduce template or version-snapshot size.`;
}

// Task 285 r4: the save/update responses echo what the PERSISTED config
// carries for subtitles (key COUNT + langs + dual — never key values). The
// dashboard compares this echo against what it just sent and refuses to say
// "saved" silently when the two disagree, and enumerates the landed state in
// the success message — the user's img_5164/5165 report was exactly a save
// that never landed (screen: 4 valid keys + dual ON; account row: all zero),
// which the old bare success message could never surface.
function subtitleStateOf(cfg) {
  const keyFields = ['subsource_api_key', 'subdl_api_key', 'wyzie_api_key', 'jimaku_api_key'];
  const landed = (Array.isArray(cfg?.local_versions) ? { ...cfg, local_versions: undefined } : cfg) || {};
  const keys = keyFields.filter((k) => typeof landed[k] === 'string' && landed[k].trim());
  const csv = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return {
    keys: keys.length,
    providers: keys.map((k) => k.replace(/_api_key$/, '')),
    primary: csv(landed.sub_langs_primary),
    secondary: csv(landed.sub_langs_secondary),
    dual: landed.sub_dual === 'on' || landed.sub_dual === true,
  };
}

// ── Task 453 (owner: "our existing user uuid credentials login is too slow
// and some times it shows these kinds of errors — fix it and make it login
// extremely fast"): the ONE login failure that is not the user's credential
// is a TRANSIENT store blip — a fresh Turso/libsql connection that times out
// or resets (initialize() then throws 'user store unavailable' and the route
// answers 500 'Failed to load configuration'; the user's screenshots caught
// exactly this class next to the 502 cold starts). The pool already re-arms
// itself for the NEXT request (state.initPromise=null); this helper makes the
// SAME request self-heal: one transparent retry after 400ms, TRANSPORT-class
// failures only. Auth verdicts (wrong password returns null/false, never
// throws) and logic errors are never retried — real 401s stay instant, real
// bugs stay loud. The loginLock accounting sits OUTSIDE every wrapped batch
// (a retried read can never double-count a failure or clear a lock early).
const STORE_TRANSIENT_RE = /unavailable|timeout|timed?\s*out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|fetch failed|network|socket hang up|connection (?:reset|closed|refused)|reset by peer|libsql|SQLITE_|hyper/i;
async function withStoreRetry(fn, what) {
  try {
    return await fn();
  } catch (e) {
    if (!STORE_TRANSIENT_RE.test(String(e?.message || e))) throw e;
    logger.log(`[store-retry] transient ${what} store failure — retrying once: ${String(e?.message || e).slice(0, 120)}`);
    await new Promise((r) => setTimeout(r, 400));
    return await fn();
  }
}

app.post('/api/config/save', ...accountTier, async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ error: 'Invalid request body. Expected JSON.' });
    }
    const { config, password, userUUID: existingUUID, addonPassword, securityEmail } = req.body;
    if (!config) return res.status(400).json({ error: 'Configuration data is required' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    // Task 285 r13: OPTIONAL security email (user order: "don't make it
    // required add as optional"). Validated only when provided; absent →
    // null → the stored email is left untouched on re-saves.
    const securityEmailNorm = securityEmail != null && String(securityEmail).trim()
      ? userStore.normalizeSecurityEmail(securityEmail)
      : null;
    if (securityEmailNorm === false) {
      return res.status(400).json({ error: 'Invalid security email format' });
    }
    if (ACCOUNT_ADDON_PASSWORD_SET) {
      if (!addonPasswordMatches(addonPassword)) {
        return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
      }
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);

    // Use existing UUID if provided, otherwise generate a new one (AIOMetadata:
    // saveConfig hashes the given password and upserts without a verify — the
    // creation/re-save flow; updateConfig below is the verified path).
    // Task 202: the v2 store's uuid column rejects malformed strings at the
    // driver — validate here for a clean 400 instead of a 500.
    if (existingUUID && !userStore.isUuid(existingUUID)) {
      return res.status(400).json({ error: 'Invalid UUID format' });
    }
    const userUUID = existingUUID || userStore.generateUserUUID();
    // Task 252 security-audit run-1 (confirmed high): a body-supplied UUID
    // that ALREADY belongs to an account must not be overwritable/resettable
    // without the current password — otherwise anyone holding a victim UUID
    // (public in install URLs) permanently takes the account over. The
    // dashboard's own flows are unaffected: createConfiguration only POSTs
    // /save for NEW UUIDs; existing accounts go through /api/config/update
    // (the verified path), and re-saves via /save send the account password.
    // Task 337 (run-10, confirmed low account-password-verify-write-no-cas):
    // capture the hash the verify proved — it becomes the durable write's CAS
    // anchor so a concurrent credential reset can never be reverted below.
    const saveLock = loginLockState(userUUID);
    if (saveLock.locked) return loginLockGate429(res, saveLock);
    const verifiedSaveHash = existingUUID ? await userStore.verifyPasswordGetHash(userUUID, password) : null;
    if (existingUUID && !verifiedSaveHash) {
      // Task 388 (P3 hunt): verifyPasswordGetHash returns null for BOTH a
      // wrong password AND a missing row (e.g. the account was deleted via
      // the Danger Zone) — the old message claimed the UUID "already belongs
      // to an account" even when nothing exists to take over, a factually
      // false refusal. The STATUS stays 403 for both shapes (the security
      // audits' collapsed enumeration doctrine — a 404-vs-403 split here
      // would hand UUID-probers a fresh existence oracle); the TEXT is now
      // true for both cases.
      recordLoginFailure(existingUUID);
      return res.status(403).json({ error: 'This UUID cannot be saved over without the current account password — it either belongs to an account or the account no longer exists. Provide the CURRENT password, or save as a new configuration.' });
    }
    clearLoginFailures(userUUID); // Task 398: a proven password resets the lockout counter
    // Task 200: hash and the stale-read are independent — run concurrently
    // (the cost-10 hash is the single biggest chunk of this route's latency).
    // Task 453: the DB leg rides the transient-store retry (a blip here used
    // to answer 500 'Failed to save configuration'; the hash itself never
    // throws transiently and stays outside the retry).
    const [passwordHash, oldConfig] = await withStoreRetry(() => Promise.all([
      userStore.hashPassword(password),
      userStore.getUserConfig(userUUID).catch(() => null), // new config = no row
    ]), 'save');
    const newerInSave = accountNewerThanBase(req, oldConfig);
    if (newerInSave) return accountRejectStaleSave(res, newerInSave);

    const configWithTimestamp = { ...config, lastModified: Date.now() };
    configWithTimestamp.configVersion = Date.now();
    // Task 555: the Stream Badge editor pack rides its OWN durable column, never the config
    // blob — the pack alone gzips to ~460KB and would 413 the shared 512KB config ceiling.
    // Extracted here (both save routes), stored password-verified after the config persist.
    const badgePackJson = (typeof config.badge_pack === 'string' && config.badge_pack) ? config.badge_pack : null;
    delete configWithTimestamp.badge_pack;
    // run-5 security-audit fix, Task 383 revision: the gate is the COMPRESSED
    // durable-row size (what Turso stores) instead of the raw JSON — unlimited
    // text templates pass, incompressible fill stays bounded. See
    // durableConfigTooLarge(). The setConfig-rejection honor below is unchanged.
    if (durableConfigTooLarge(configWithTimestamp)) {
      return res.status(413).json({ success: false, error: durableConfigTooLargeMsg() });
    }
    // r23: server-side library shaping (see normalizeLocalVersionsForEmbed) —
    // a client can no longer persist a config-less version row here.
    if (config.local_versions !== undefined) configWithTimestamp.local_versions = normalizeLocalVersionsForEmbed(config.local_versions);
    const persistedConfig = await userStore.saveUserConfig(userUUID, passwordHash, configWithTimestamp, securityEmailNorm, verifiedSaveHash).catch((e) => { if (e?.code === 'SAVE_CAS_CONFLICT') { res.status(409).json({ error: 'Account credential changed during save — please retry.' }); return null; } throw e; });

    // Task 234: embedded version snapshots ride along under their own sids —
    // the library and the per-version store entries can never diverge.
    // Task 242: VERIFIED (authed route) — these are the user's own bytes.
    // run-5 fix: HONOR the setConfig rejection (the 64KB cap) instead of ignoring it.
    {
      const setOut = configSync.setConfig(userStore.sidForUuid(userUUID), persistedConfig || configWithTimestamp);
      if (setOut && setOut.ok === false) return res.status(413).json({ success: false, error: setOut.error || 'config too large' });
    }
    bridgeVersionsIntoStore(persistedConfig || configWithTimestamp, { accountWrittenAt: (persistedConfig || configWithTimestamp).configVersion || 0, ownerUuid: userUUID });

    // Always trust the UUID after creation (AIOMetadata saveConfig).
    await userStore.trustUUID(userUUID);

    // Task 555: persist the pack (password-verified write of its own) — a pack that does not
    // fit its own 512KB compressed ceiling is an honest WARNING on the response, never a
    // failed save (the settings themselves are durable at this point).
    let badgePackNote;
    if (badgePackJson) {
      const packOut = await userStore.badgePackSave(userUUID, password, badgePackJson).catch(() => null);
      if (packOut && packOut.tooLarge) badgePackNote = `Badge pack not saved — ${(packOut.bytes / 1024).toFixed(0)}KB compressed is over the ${Math.round(userStore.MAX_DURABLE_CONFIG_BYTES / 1024)}KB badge-pack limit. Trim oversized badge patterns in the Stream Badge editor.`;
    }

    res.json({
      success: true,
      userUUID,
      installUrl: accountInstallUrl(req, userUUID),
      configVersion: persistedConfig?.configVersion ?? configWithTimestamp.configVersion,
      subtitleState: subtitleStateOf(persistedConfig || configWithTimestamp),
      ...(badgePackNote && { badgePackNote }),
      message: existingUUID ? 'Configuration updated successfully' : 'Configuration saved successfully',
    });
  } catch (error) {
    logger.error('Save config error:', error);
    res.status(500).json({ error: 'Failed to save configuration' });
  }
});

app.post('/api/config/load/:userUUID', ...accountTier, async (req, res) => {
  // Task 635: the login POST is a foreground request — the monitor's probe
  // chains now pause at their fetch boundaries while it serves (the same
  // beginFg contract /stream /subtitles /subtitle-file carry), so the login's
  // DB round trips schedule on a free loop instead of behind sweep churn.
  playbackGate.beginFg();
  res.on('close', () => playbackGate.endFg());
  try {
    const { userUUID } = req.params;
    const { password, addonPassword } = req.body || {};
    if (!userUUID) return res.status(400).json({ error: 'User UUID is required' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!userStore.enabled()) return accountStoreUnavailable(res);

    // Task 200: trust check and the password verify are independent reads —
    // run concurrently instead of paying two sequential DB round trips.
    // r21: the security-email read joins the SAME batch — it used to be a
    // THIRD sequential Turso roundtrip in the response path, adding its full
    // RTT to every login for a field most logins never look at.
    // Task 453: the batch rides the transient-store retry — a connection
    // blip self-heals in ~400ms instead of surfacing the 'Failed to load
    // configuration' 500 (the user's screenshot class). Login-lock state is
    // consulted BEFORE this line and the failure counters AFTER it, so a
    // retried batch can never skew the lockout accounting.
    const loginLock = loginLockState(userUUID);
    if (loginLock.locked) return loginLockGate429(res, loginLock);
    // ── Task 621: the VERIFIED-LOGIN CACHE fast path (owner: "login gets stuck
    // and hung for a long time — make it login faster, quicker without any
    // latency") ── MEASURED: the store RTT degrades under traffic (load 401
    // 3.6s→22.3s, /debug/userstore 27.8s→101.7s while /health held 0.21s) and
    // every DB login pays it. A repeat login verifies the password against the
    // remembered 49B v2 hash (the SAME timingSafeEqual sha256 the row verify
    // runs — no plaintext held, entry created only after a fully-verified DB
    // login) and answers with ZERO store queries. Every store write path calls
    // credCacheDel() and the TTL bounds anything missed to 10 min, so the
    // served bytes can never outlive a confirmed write. Failure accounting
    // keeps its single owner: a cache MISS (wrong password or no entry) falls
    // through to the DB path below, where recordLoginFailure/clearLoginFailures
    // already live.
    const cachedLogin = userStore.credCacheGet(userUUID, password);
    // ── Task 634: the cache now spans 24 h (owner: "login after a day or 2 →
    // instantly") — freshness is revalidated with ONE light query per hit
    // (~one RTT, no blob download, no bcrypt): every user_configs write bumps
    // updated_at, so a row whose updated_at differs from the remembered tuple
    // (or is gone) routes the login through the FULL DB path below — a moved
    // row can never be served stale. A revalidate TRANSPORT error fails open
    // to the cached tuple: a cache hit already proves no successful write
    // happened on this process since the entry was remembered (every write
    // path deletes it in-process — the Task-621 law), and the 24 h TTL bounds
    // anything ever missed. Edge-path entries without updatedAt (compact
    // upgrades) always take the DB path once, then carry a fresh tuple.
    let cachedStale = false;
    if (cachedLogin) {
      try {
        // Task 634 r2: the revalidate rides a 1.5s bound — during a degraded
        // store window (measured: lastQueryMs 7.3s, consecutiveSlow 2, live
        // 2026-11-27) the ONE light query would otherwise pay its full slow
        // RTT on every cache-hit login. The in-process invalidation law (a
        // cache hit proves no successful write happened on this process since
        // the entry was remembered) makes the revalidate pure
        // defense-in-depth, so a bound-expired revalidate fails open to the
        // cached tuple — a moved row can still never be served unless BOTH
        // the invalidation law AND the 1.5s window fail together, and the 24h
        // TTL remains the last bound.
        const rowAt = await Promise.race([
          withStoreRetry(() => userStore.getUserConfigUpdatedAt(userUUID), 'load-revalidate'),
          new Promise((_, rej) => setTimeout(() => rej(new Error('revalidate-bound')), 1500)),
        ]);
        if (rowAt === null || !cachedLogin.updatedAt || rowAt !== cachedLogin.updatedAt) cachedStale = true;
      } catch { /* fail-open to the cached tuple (bound expiry or transport error) */ }
    }
    if (cachedLogin && !cachedStale) {
      if (!cachedLogin.trusted && ACCOUNT_ADDON_PASSWORD_SET) {
        if (!addonPasswordMatches(addonPassword)) {
          return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
        }
      }
      clearLoginFailures(userUUID);
      const config = cachedLogin.config;
      if (cachedLogin.badgePack) config.badge_pack = cachedLogin.badgePack;
      configSync.setConfig(userStore.sidForUuid(userUUID), config, { updatedAt: Number(config?.configVersion) || null });
      bridgeVersionsIntoStore(config, { keepAllVerified: true, accountWrittenAt: config?.configVersion || 0, ownerUuid: userUUID });
      return res.json({
        success: true,
        userUUID,
        installUrl: accountInstallUrl(req, userUUID),
        config,
        securityEmail: cachedLogin.securityEmail,
        subtitleState: subtitleStateOf(config),
      });
    }
    const [isTrusted, verified, securityEmailRow] = await withStoreRetry(() => Promise.all([
      userStore.isUUIDTrusted(userUUID),
      userStore.verifyUserGetConfigAndHash(userUUID, password),
      userStore.getSecurityEmail(userUUID).catch(() => null),
    ]), 'load');
    if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
      if (!addonPasswordMatches(addonPassword)) {
        return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
      }
    }
    if (!verified) { recordLoginFailure(userUUID); return res.status(401).json({ error: 'Invalid UUID or password' }); }
    clearLoginFailures(userUUID);
    const config = verified.config;
    // Task 555: the Stream Badge editor pack merges back into the response config so the
    // dashboard boots the SAVED badges on any device (the same single applyServerConfig
    // funnel every other setting restores through). Absent column → absent key → the
    // dashboard keeps its pre-DB pack (the one-time localStorage migration bridge).
    if (verified.badgePack) config.badge_pack = verified.badgePack;

    // If not already trusted and correct addon password was provided, trust this UUID
    let justTrusted = false;
    if (!isTrusted && addonPassword && addonPasswordMatches(addonPassword)) {
      await userStore.trustUUID(userUUID);
      justTrusted = true;
    }

    // Task 200: transparent one-time cost downgrade for legacy cost-12 hashes
    // (fire-and-forget — never adds login latency; every account gets
    // permanently faster after this single login).
    userStore.rehashDowngradeAsync(userUUID, password, verified.passwordHash);

    // Task 621: remember the verified login so the NEXT login (the dominant
    // repeat case) answers with zero store queries. Only a fully-verified DB
    // login reaches this line; every store write path invalidates.
    // Task 634: the row's updated_at rides the tuple — the per-hit
    // revalidation compares it before serving (the 24 h TTL correctness belt).
    userStore.credCacheRemember(userUUID, {
      passwordHash: verified.passwordHash,
      config,
      badgePack: verified.badgePack || null,
      securityEmail: securityEmailRow === undefined ? null : securityEmailRow,
      trusted: isTrusted || justTrusted,
      updatedAt: typeof verified.updatedAt === 'string' ? verified.updatedAt : null,
    });

    // Bridge: the just-loaded account becomes live on this instance too.
    // Task 234: the login path also warms each version's own store sid from
    // the account's library — the gear's auto-activation and the version
    // install seeds read exactly these bytes, so a fresh instance serves the
    // version's real config on its very first request (no cold divergence).
    // Task 242: the login is a natural heal gesture — absent entries seed and
    // UNVERIFIED entries re-align to the library (the sticky-poison class);
    // VERIFIED entries are never touched by a read (Task 238 guard kept).
    // The account entry's store timestamp is pinned to the row's DURABLE
    // configVersion — a login must never look fresher than the user's own
    // verified version writes (whose paired library PUT may have failed).
    configSync.setConfig(userStore.sidForUuid(userUUID), config, { updatedAt: Number(config?.configVersion) || null });
    bridgeVersionsIntoStore(config, { keepAllVerified: true, accountWrittenAt: config?.configVersion || 0, ownerUuid: userUUID });

    res.json({
      success: true,
      userUUID,
      installUrl: accountInstallUrl(req, userUUID),
      config,
      // Task 285 r14: the account's stored security email rides along so the
      // Account tab's Security Email field can show the CURRENT value (the
      // signup dialog warned optional-skippers that no email was stored).
      // r21: fetched in the parallel batch above (no extra RTT here).
      securityEmail: securityEmailRow,
      // Task 285 r5: the login response carries the server row's authoritative
      // subtitle summary — the dashboard's rescue card compares the DEVICE's
      // pre-login subtitle state against THIS (never a client-side
      // reconstruction), so a row that silently lost its subtitle settings
      // (the img_5164/5165 class) is detectable the moment the user signs in.
      subtitleState: subtitleStateOf(config),
    });
  } catch (error) {
    logger.error('Load config error:', error);
    res.status(500).json({ error: 'Failed to load configuration' });
  }
});

// ── r26: RECENT CHANGES SYNC (the Overview card's cross-device feed) ───────
// POST /api/activity/:userUUID { password, push?: [{m,t}] }
//   • auth mirrors /api/config/load — the account password, with the
//     trusted-device bypass (a re-opened browser on a trusted machine syncs
//     without retyping anything);
//   • push rows are the client's local feed — UNIQUE(uuid,t,m) +
//     INSERT OR IGNORE makes re-pushes idempotent, capped 40/account;
//   • the response carries the MERGED top-8 feed: this account's settings
//     entries + the addon's own provider events (stream-count shifts,
//     health flips) written by the source monitor — which is exactly how
//     entries sync across devices and how non-settings events reach the
//     card. No config data flows through this route; messages are plain
//     strings (≤200 chars) and timestamps.
app.post('/api/activity/:userUUID', ...accountTier, async (req, res) => {
  try {
    const { userUUID } = req.params;
    const { password, push } = req.body || {};
    if (!userUUID || !userStore.isUuid(userUUID)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    // Task 200 pattern: trust check and password verify are independent —
    // one round trip each, run concurrently.
    // Task 321 (security audit run-1, confirmed-low activity-route-trusted-uuid-
    // skips-password-verify): trust must NEVER substitute for authentication on
    // an account-scoped write — every /api/config/save account is trusted
    // unconditionally, so the old `!isTrusted && !verified` gate let any
    // uuid-holder read + inject the victim's feed with a junk password. The
    // dashboard always sends the real password (activityCredRef), so requiring
    // verification breaks nothing. Trust still waives the ADDON_PASSWORD second
    // factor on /load /update /library /delete-user — this route now matches.
    const activityLock = loginLockState(userUUID);
    if (activityLock.locked) return loginLockGate429(res, activityLock);
    const [isTrusted, verified] = await Promise.all([
      userStore.isUUIDTrusted(userUUID),
      userStore.verifyPassword(userUUID, password).catch(() => false),
    ]);
    if (!verified) { recordLoginFailure(userUUID); return res.status(401).json({ error: 'Invalid UUID or password' }); }
    clearLoginFailures(userUUID);
    let stored = 0;
    if (Array.isArray(push) && push.length) {
      stored = await userStore.activityAppend(userUUID, push, 'settings').catch(() => 0);
    }
    const entries = await userStore.activityFeed(userUUID, 8).catch(() => []);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, stored, entries, serverTime: Date.now() });
  } catch (error) {
    logger.error('Activity sync error:', error);
    res.status(500).json({ error: 'Activity sync failed' });
  }
});

// ── Task 285 r12: SAFE CREDENTIAL RESET (the forgot-password flow) ─────────
// POST /api/credential/reset/verify { uuid, email } — Task 285 r13: the
// USER-facing reset factor (user order verbatim: "users shall verify adding
// same email address no password required for email address, just to
// verify"). The email is the one OPTIONALLY added at signup below the
// confirm-password box; the check is a plain match against the stored
// security email — no password, no key.
// r23 (security-audit run-1 NV `email-sole-reset-factor`, owner decision
// executed): the wire carries exactly ONE failure shape. The old split
// (404 unknown uuid / 409 no-email / 403 mismatch) differentially enumerated
// uuid existence AND email-set state; the audit plan's fix — collapse the
// classes — is implemented here verbatim. All no-go answers are now the
// byte-identical 403 with the user's dictated mismatch text:
//   200 { ok, uuid } — match, the reset may proceed
//   403 "Email address not verified with your added security email address."
//                    — unknown uuid / no email on file / WRONG email (the
//     user's exact text — same bytes for every no-go class, zero oracle)
//   400 validation / 429 throttled / 503 store down (no per-account info).
// The store layer still reports the INTERNAL reason ('no-email' vs
// 'mismatch') to the log only — diagnostics without a wire oracle. The
// verify step stays UX gating only — /api/credential/reset RE-CHECKS the
// email server-side, so a skipped verify can never bypass the match. The
// separate pre-verify `known` lookup is gone with the 404 class — one less
// sequential Turso roundtrip on this path.
const CREDENTIAL_RESET_VERIFY_ERROR = 'Email address not verified with your added security email address.';
app.post('/api/credential/reset/verify', async (req, res) => {
  try {
    // r15: real-client bucket (req.ip is the shared internal hop — see the
    // throttle comment at credentialResetRateLimit).
    const ip = xffClientKey(req);
    if (!credentialResetRateLimit(ip)) {
      logger.warn(`[credential-reset] verify rate limited ${ip}`);
      return res.status(429).json({ error: 'Too many reset attempts — try again later.' });
    }
    const { uuid, email } = req.body || {};
    if (!userStore.isUuid(String(uuid || ''))) return res.status(400).json({ error: 'Invalid UUID format' });
    // Task 621 security audit (run-16, low reset-uuid-unbounded): the per-IP
    // bucket collapses to one shared bucket behind the CF edge (good), but
    // distinct-IP traffic against ONE victim's stored email was unbounded.
    // Second factor: a per-uuid attempt window (same shape as the IP one).
    if (!credentialResetUuidRateLimit(String(uuid).trim())) {
      logger.warn(`[credential-reset] verify rate limited per-uuid ${String(uuid).trim().slice(0, 8)}…`);
      return res.status(429).json({ error: 'Too many reset attempts — try again later.' });
    }
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'email is required' });
    }
    if (userStore.normalizeSecurityEmail(email) === false) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    // r23: NO existence pre-check, NO per-reason wire split — unknown uuid,
    // no-email and mismatch all collapse into the identical 403 below. The
    // internal reason is still logged for diagnostics (server-side only).
    const verdict = await userStore.verifySecurityEmail(String(uuid).trim(), email);
    if (verdict.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, uuid: String(uuid).trim() });
    }
    logger.warn(`[credential-reset] verify rejected (${verdict.reason}) for ${String(uuid).slice(0, 8)}… from ${ip}`);
    return res.status(403).json({ error: CREDENTIAL_RESET_VERIFY_ERROR });
  } catch (error) {
    const msg = String(error?.message || error);
    logger.error('Credential reset verify error:', msg.slice(0, 200));
    return res.status(500).json({ error: 'Failed to verify the security email' });
  }
});

// POST /api/credential/reset { uuid, newPassword, resetKey }.
// Authorization: CREDENTIAL_RESET_KEY — a deployment-owner secret set in the
// Render environment (the same trust boundary that owns SECRET_KEY). The
// dashboard's login dialog exposes a "Forgot password?" dialog that posts
// here; with the env var unset the endpoint answers 503 (feature disabled —
// distinct from a 404 so a probe can tell "exists but off" from "no route").
// Task 285 r13: the SECOND authorization factor is the account's own
// SECURITY EMAIL — { uuid, newPassword, email } (no key). The email is
// re-checked here server-side; the verify endpoint is UX gating only.
// r23 (NV `email-sole-reset-factor`, owner decision): the email path
// carries the SAME single failure shape as /verify — the old 409 no-email
// class (an email-set-state oracle) collapsed into the unified 403.
// Effects: the account's password changes in BOTH credential stores (compact
// bcrypt + v2 49B hash) while its settings are preserved verbatim; every
// previously minted install URL (old PHX1) stops authenticating immediately
// (auth cache cleared); the response carries a fresh encryptedPassword + the
// account's install URL so the owner can re-install right away. Audit-logged
// WITHOUT any secret material.
app.post('/api/credential/reset', async (req, res) => {
  try {
    if (!String(process.env.CREDENTIAL_RESET_KEY || '').trim() && !(req.body && req.body.email)) {
      // Key-less email resets work regardless of the owner env; the 503 only
      // gates the KEY path (owner authorization), not the user email path.
      return res.status(503).json({ error: 'Credential reset is not configured on this deployment (set CREDENTIAL_RESET_KEY in the environment to enable it).' });
    }
    // r15: real-client bucket (see credentialResetRateLimit comment).
    const ip = xffClientKey(req);
    if (!credentialResetRateLimit(ip)) {
      logger.warn(`[credential-reset] rate limited ${ip}`);
      return res.status(429).json({ error: 'Too many reset attempts — try again later.' });
    }
    const { uuid, newPassword, resetKey, email } = req.body || {};
    if (!userStore.isUuid(String(uuid || ''))) return res.status(400).json({ error: 'Invalid UUID format' });
    if (typeof newPassword !== 'string' || !newPassword.length || !newPassword.trim()) {
      return res.status(400).json({ error: 'newPassword is required' });
    }
    if (newPassword.length > 256) {
      return res.status(400).json({ error: 'newPassword too long (max 256 chars)' });
    }
    const hasKey = typeof resetKey === 'string' && !!resetKey.trim();
    const hasEmail = typeof email === 'string' && !!email.trim();
    if (!hasKey && !hasEmail) {
      return res.status(400).json({ error: 'Either the security email or the reset key is required' });
    }
    if (hasEmail && userStore.normalizeSecurityEmail(email) === false) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    if (hasKey) {
      if (!credentialResetKeyMatches(resetKey)) {
        logger.warn(`[credential-reset] invalid reset key from ${ip}`);
        return res.status(403).json({ error: 'Invalid reset key.' });
      }
    } else {
      if (!userStore.enabled()) return accountStoreUnavailable(res);
      const verdict = await userStore.verifySecurityEmail(String(uuid).trim(), email);
      if (!verdict.ok) {
        // r23: unknown uuid / no-email / mismatch — one byte-identical 403
        // (the internal reason rides the log, never the wire).
        logger.warn(`[credential-reset] email reset rejected (${verdict.reason}) for ${String(uuid).slice(0, 8)}… from ${ip}`);
        return res.status(403).json({ error: CREDENTIAL_RESET_VERIFY_ERROR });
      }
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    const out = await userStore.resetAccountPassword(String(uuid).trim(), newPassword);
    if (!out) return res.status(404).json({ error: 'No account found for that UUID' });
    logger.warn(`[credential-reset] account ${out.uuid} password reset via ${hasKey ? 'reset key' : 'security email'} (ip ${ip}) — previous install URLs revoked`);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      uuid: out.uuid,
      encryptedPassword: out.encryptedPassword,
      installUrl: accountInstallUrl(req, out.uuid),
      configVersion: Number(out.config?.configVersion) || null,
    });
  } catch (error) {
    const msg = String(error?.message || error);
    logger.error('Credential reset error:', msg.slice(0, 200));
    if (/SECRET_KEY|bcrypt/.test(msg)) {
      return res.status(503).json({ error: 'User accounts are unavailable (server encryption key not configured).' });
    }
    return res.status(500).json({ error: 'Failed to reset the password' });
  }
});

app.put('/api/config/update/:userUUID', ...accountTier, async (req, res) => {
  try {
    const { userUUID } = req.params;
    // Task 285 r13: securityEmail accepted here TOO — the signed-in save path
    // is how EXISTING accounts (created before the feature) can add or correct
    // their security email. Absent → the stored email is left untouched.
    const { config, password, addonPassword, securityEmail } = req.body || {};
    if (!userUUID) return res.status(400).json({ error: 'User UUID is required' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!config) return res.status(400).json({ error: 'Configuration data is required' });
    const securityEmailNorm = securityEmail != null && String(securityEmail).trim()
      ? userStore.normalizeSecurityEmail(securityEmail)
      : null;
    if (securityEmailNorm === false) {
      return res.status(400).json({ error: 'Invalid security email format' });
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);

    // Task 200: verify + trust-read run concurrently; the verified hash is
    // REUSED for the upsert instead of re-hashing the same password from
    // scratch (measured 12-15s of pure bcrypt on the free tier — the dominant
    // chunk of the old 18.6s save). Legacy SHA-256 hashes were already
    // migrated to bcrypt inside the verify, so the reused hash is effective.
    const updateLock = loginLockState(userUUID);
    if (updateLock.locked) return loginLockGate429(res, updateLock);
    // Task 485 (owner: "Failed to update configuration" on Save): this was the
    // ONE account write path left without the Task-453 transparent transport
    // retry (login + creation had it) — a transient Turso blip on a freshly
    // woken/throttled instance surfaced as a raw 500 and the client stashed
    // the save. Same doctrine as login: ONE 400ms retry on the transient
    // class only; auth verdicts and logic errors never retry.
    const [verified, isTrusted] = await withStoreRetry(() => Promise.all([
      userStore.verifyUserGetConfigAndHash(userUUID, password),
      userStore.isUUIDTrusted(userUUID),
    ]), 'update-verify');
    if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
      if (!addonPasswordMatches(addonPassword)) {
        return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
      }
    }
    const existingConfig = verified?.config || null;
    if (!existingConfig) { recordLoginFailure(userUUID); return res.status(401).json({ error: 'Invalid UUID or password' }); }
    clearLoginFailures(userUUID);

    // The verify already returned the stored config — reuse it for the
    // stale-write check instead of a second DB round trip.
    const newerInUpdate = accountNewerThanBase(req, existingConfig);
    if (newerInUpdate) return accountRejectStaleSave(res, newerInUpdate);

    // AIOMetadata: update uses a slightly higher timestamp so it is always
    // distinct from a concurrent save's version.
    const configWithTimestamp = { ...config, lastModified: Date.now(), configVersion: Date.now() + 1 };
    // Task 555: the pack rides its OWN durable column (see /api/config/save) — extracted
    // before the gate, persisted password-verified after the config write.
    const badgePackJson = (typeof config.badge_pack === 'string' && config.badge_pack) ? config.badge_pack : null;
    delete configWithTimestamp.badge_pack;
    // run-5 security-audit fix, Task 383 revision: same COMPRESSED durable-row
    // gate + setConfig-rejection honor as /api/config/save.
    if (durableConfigTooLarge(configWithTimestamp)) {
      return res.status(413).json({ success: false, error: durableConfigTooLargeMsg() });
    }
    // r23: server-side library shaping (see normalizeLocalVersionsForEmbed) —
    // a client can no longer persist a config-less version row here.
    if (config.local_versions !== undefined) configWithTimestamp.local_versions = normalizeLocalVersionsForEmbed(config.local_versions);
    // Task 337: CAS anchor = the hash this verify proved (run-10 no-cas fix).
    // Task 485: withStoreRetry here too (the durable write itself). The
    // SAVE_CAS_CONFLICT error text matches nothing in STORE_TRANSIENT_RE, so
    // it rethrows untouched to the .catch below — CAS semantics unchanged.
    const persistedConfig = await withStoreRetry(() => userStore.saveUserConfig(userUUID, verified.passwordHash, configWithTimestamp, securityEmailNorm, verified.passwordHash), 'update-save').catch((e) => { if (e?.code === 'SAVE_CAS_CONFLICT') { res.status(409).json({ error: 'Account credential changed during save — please retry.' }); return null; } throw e; });

    // Task 200: cost downgrade for legacy cost-12 hashes — fired AFTER the
    // upsert so the two writes can never race (the downgrade always wins).
    userStore.rehashDowngradeAsync(userUUID, password, verified.passwordHash);

    // Task 234: version snapshots embedded in the saved config bridge into
    // their own store sids as VERIFIED writes (authed route).
    configSync.setConfig(userStore.sidForUuid(userUUID), persistedConfig || configWithTimestamp);
    bridgeVersionsIntoStore(persistedConfig || configWithTimestamp, { accountWrittenAt: (persistedConfig || configWithTimestamp).configVersion || 0, ownerUuid: userUUID });

    // Task 555: persist the pack — a too-big pack is an honest WARNING, never a failed save.
    let badgePackNote;
    if (badgePackJson) {
      const packOut = await userStore.badgePackSave(userUUID, password, badgePackJson).catch(() => null);
      if (packOut && packOut.tooLarge) badgePackNote = `Badge pack not saved — ${(packOut.bytes / 1024).toFixed(0)}KB compressed is over the ${Math.round(userStore.MAX_DURABLE_CONFIG_BYTES / 1024)}KB badge-pack limit. Trim oversized badge patterns in the Stream Badge editor.`;
    }

    res.json({
      success: true,
      userUUID,
      installUrl: accountInstallUrl(req, userUUID),
      configVersion: persistedConfig?.configVersion ?? configWithTimestamp.configVersion,
      subtitleState: subtitleStateOf(persistedConfig || configWithTimestamp),
      ...(badgePackNote && { badgePackNote }),
      message: 'Configuration updated successfully',
    });
  } catch (error) {
    logger.error('Update config error:', error);
    res.status(500).json({ error: 'Failed to update configuration' });
  }
});

// ──────────── Task 285 r14: ACCOUNT SETTINGS — SECURITY EMAIL ───────────────
// POST /api/account/security-email { uuid, password, securityEmail } — the
// user ordered "a small Security Email field in the account settings area".
// Dedicated lightweight write (the config-update path requires a full config
// body and would publish the current draft — wrong tool for one field):
//   • password verified via verifyUserGetConfigAndHash (the SAME gate every
//     signed-in settings write uses; addon password respected like /update)
//   • securityEmail absent/empty → the stored email is CLEARED (the field's
//     UI contract: "leave empty and press Save to remove it")
//   • a value is normalized (trim+lowercase+format-checked; malformed → 400)
//   • responses: 200 { ok, securityEmail } / 400 validation / 401 bad
//     credentials / 404 unknown / 429 throttled / 503 store down
// Rate limited with the credential-reset throttle (same abuse shape: a
// password-gated single-field write; honest 429 keeps probes cheap).
app.post('/api/account/security-email', async (req, res) => {
  try {
    const { uuid, password, securityEmail, addonPassword } = req.body || {};
    if (!uuid || !userStore.isUuid(uuid)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (securityEmail != null && String(securityEmail).trim() !== '') {
      if (userStore.normalizeSecurityEmail(securityEmail) === false) {
        return res.status(400).json({ error: 'Invalid security email format' });
      }
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    // r15: real-client bucket (see credentialResetRateLimit comment).
    const ip = xffClientKey(req);
    // credentialResetRateLimit polarity: TRUE = allowed (attempt recorded),
    // FALSE = over the 10/15min window (the r12 reset/verify routes use
    // `if (!credentialResetRateLimit(ip)) return 429`).
    if (!credentialResetRateLimit(ip)) {
      return res.status(429).json({ error: 'Too many attempts — try again in a few minutes.' });
    }
    const emailLock = loginLockState(uuid);
    if (emailLock.locked) return loginLockGate429(res, emailLock);
    const verified = await userStore.verifyUserGetConfigAndHash(uuid, password);
    if (!verified) {
      recordLoginFailure(uuid);
      logger.warn(`[security-email] failed credential check uuid=${uuid.slice(0, 8)}…`);
      return res.status(401).json({ error: 'Invalid UUID or password' });
    }
    clearLoginFailures(uuid);
    // r22 security-audit run-1 (confirmed medium: security-email-missing-gate):
    // the route's own comment claimed "addon password respected like /update"
    // but the gate was never implemented — for UNTRUSTED accounts the addon
    // password is the second factor, and this write re-arms the email reset
    // path (set-email → self-reset → owner lockout). Parity restored.
    if (userStore.isUUIDTrusted) {
      const isTrusted = await userStore.isUUIDTrusted(uuid);
      if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
        if (!addonPasswordMatches(addonPassword)) {
          return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
        }
      }
    }
    const stored = await userStore.setSecurityEmail(uuid, securityEmail != null && String(securityEmail).trim() !== '' ? securityEmail : null);
    logger.info(`[security-email] ${stored ? 'updated' : 'cleared'} for uuid=${uuid.slice(0, 8)}… (value never logged)`);
    res.json({ success: true, uuid, securityEmail: stored });
  } catch (error) {
    const msg = String(error?.message || error);
    logger.error('Security email error:', msg.slice(0, 200));
    if (/invalid security email format/i.test(msg)) return res.status(400).json({ error: 'Invalid security email format' });
    if (/SECRET_KEY|bcrypt/.test(msg)) return res.status(503).json({ error: 'User accounts are unavailable (server encryption key not configured).' });
    res.status(500).json({ error: 'Failed to update the security email' });
  }
});

// ──────────── Task 516: the Stream Badge gist-token remember store ────────────
// The owner's law: "Make sure users github gits tokens are safely store in the server
// with extremely less storage with hash. Make sure don't save it as a plain text. Do
// same like you store the passwords. But make sure it works quickly and faster without
// latency and slow." — so the remember flow is the PASSWORD flow: the client posts the
// token ONCE over TLS; the server stores it on the account row that already exists
// (zero new tables); status/forget verify like every account route.
// Task 558 (owner: "make sure to save that gist only in server database … without
// affecting the gist token and usability, and sync with main uuid … when login uuid
// and password"): the remember carries the token itself as AES-256-GCM ciphertext
// (the account-config codec) and a credential-VERIFIED status call returns it once
// over HTTPS so a logged-in visit publishes without re-pasting. Nothing decrypts
// without uuid+password; the token value is never logged. Gating mirrors
// /api/account/security-email: uuid+password verify (login-lock accounting),
// credential-rate-limit, store-enabled 503.
app.post('/api/account/gist-token', async (req, res) => {
  try {
    const { uuid, password, addonPassword, action, token, gistId, login } = req.body || {};
    if (!uuid || !userStore.isUuid(uuid)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!['save', 'status', 'forget'].includes(action)) return res.status(400).json({ error: 'Invalid action' });
    if (action === 'save' && (!token || typeof token !== 'string' || token.length < 20 || token.length > 255)) {
      return res.status(400).json({ error: 'A GitHub token is required to remember one' });
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    const ip = xffClientKey(req);
    if (!credentialResetRateLimit(ip)) {
      return res.status(429).json({ error: 'Too many attempts — try again in a few minutes.' });
    }
    const lock = loginLockState(uuid);
    if (lock.locked) return loginLockGate429(res, lock);
    // All three actions verify the account the same way (failed verifies feed the
    // same login-lock the login route feeds — the token store can never be used to
    // brute-force an account).
    let out;
    if (action === 'save') {
      // Untrusted accounts keep the same second factor as the other account writes.
      if (userStore.isUUIDTrusted) {
        const isTrusted = await userStore.isUUIDTrusted(uuid);
        if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
          if (!addonPasswordMatches(addonPassword)) return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
        }
      }
      out = await userStore.gistTokenSave(uuid, password, token, gistId, login);
    } else if (action === 'status') {
      out = await userStore.gistTokenStatus(uuid, password);
    } else {
      out = await userStore.gistTokenForget(uuid, password);
    }
    if (!out) {
      recordLoginFailure(uuid);
      logger.warn(`[gist-token] failed credential check uuid=${uuid.slice(0, 8)}… action=${action} (token value never logged)`);
      return res.status(401).json({ error: 'Invalid UUID or password' });
    }
    clearLoginFailures(uuid);
    logger.info(`[gist-token] ${action} ok uuid=${uuid.slice(0, 8)}… remembered=${out.remembered ? 'yes' : 'no'} (hash only — the token itself is not stored)`);
    return res.json(out);
  } catch (error) {
    const msg = String(error?.message || error);
    logger.error('Gist token store error:', msg.slice(0, 200));
    if (/SECRET_KEY|bcrypt/.test(msg)) return res.status(503).json({ error: 'User accounts are unavailable (server encryption key not configured).' });
    res.status(500).json({ error: 'Failed to update the remembered token' });
  }
});

// ──────────── Task 233: durable config-version library mutations ────────────
// The user deleted a config version, reloaded the dashboard, and the version
// was BACK ("i removed the movies series config version and reloaded the page
// still showing"): persistVersions() is memory-only by Task 198 design — the
// list only reached the server when the next full Save Configuration happened,
// so Delete / Rename / Save-as-new silently evaporated on a reload+login.
// SETTINGS edits keep the Task 196 contract (server touched ONLY by Save —
// unsaved draft settings must never leak to installed addons). Library
// STRUCTURE changes are different: the user's intent is immediate and the
// payload never carries settings. This route verifies like /update, then
// patches ONLY the library keys of the STORED config — the stored settings
// bytes are preserved exactly, so a delete here can never publish a draft.
//
// Body: { password, addonPassword?, local_versions, activated_version_id }.
// local_versions entries mirror buildConfig()'s embed shape
// ({ id, label, createdAt, config }) with nested library keys stripped
// server-side too (a version snapshot never nests libraries). The patched
// config is bridged into configSync so version installs / gear resolution
// (resolveAccountVersion reads the store's account entry) see the change
// immediately, and configVersion bumps so other tabs' stale-save guard works.
app.put('/api/config/library/:userUUID', ...accountTier, async (req, res) => {
  try {
    const { userUUID } = req.params;
    const { password, addonPassword, local_versions, activated_version_id } = req.body || {};
    if (!userUUID || !userStore.isUuid(userUUID)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!userStore.enabled()) return accountStoreUnavailable(res);

    // Same verified-hash reuse as /update (no re-hash on this path either).
    const libraryLock = loginLockState(userUUID);
    if (libraryLock.locked) return loginLockGate429(res, libraryLock);
    const [verified, isTrusted] = await Promise.all([
      userStore.verifyUserGetConfigAndHash(userUUID, password),
      userStore.isUUIDTrusted(userUUID),
    ]);
    if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
      if (!addonPasswordMatches(addonPassword)) {
        return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
      }
    }
    const existingConfig = verified?.config || null;
    if (!existingConfig) { recordLoginFailure(userUUID); return res.status(401).json({ error: 'Invalid UUID or password' }); }
    clearLoginFailures(userUUID);

    // r19 audit fix: stale-write guard — this route was LAST-WRITE-WINS,
    // so two tabs/devices renaming or deleting versions silently clobbered
    // each other (the settings paths 409 via accountNewerThanBase; the
    // library structure did not). Clients that send baseVersion get the
    // same protection; absent baseVersion = legacy client, unchanged.
    const baseVersion = Number(req.body?.baseVersion);
    if (Number.isFinite(baseVersion) && baseVersion > 0
      && Number(existingConfig.configVersion) > baseVersion) {
      return res.status(409).json({
        error: 'This library changed in another session — reload and re-apply.',
        configVersion: Number(existingConfig.configVersion) || null,
      });
    }

    // Shape the library exactly like the dashboard's buildConfig() embed, with
    // defensive caps and server-side library stripping (mirror sanitizeLibraries).
    // r23: the shaping is the SHARED normalizeLocalVersionsForEmbed helper —
    // identical semantics to the inline version it replaces (now also used by
    // /save, /update and /api/user).
    const versions = normalizeLocalVersionsForEmbed(local_versions);
    const activated = (typeof activated_version_id === 'string' && activated_version_id && versions.some((v) => v.id === activated_version_id))
      ? activated_version_id
      : null;

    const patched = { ...existingConfig, local_versions: versions, lastModified: Date.now(), configVersion: Date.now() + 1 };
    if (activated) patched.activated_version_id = activated;
    else delete patched.activated_version_id;
    // run-8 security-audit fix, Task 383 revision: the third durable writer now
    // shares the same COMPRESSED durable-row gate as /save and /update (see
    // durableConfigTooLarge) — same contract, same message, same client
    // semantics (configure.js has no 413 expectation here and fails soft).
    if (durableConfigTooLarge(patched)) {
      return res.status(413).json({ success: false, error: durableConfigTooLargeMsg() });
    }
    // Task 337: CAS anchor = the hash this verify proved (run-10 no-cas fix).
    const persistedConfig = await userStore.saveUserConfig(userUUID, verified.passwordHash, patched, null, verified.passwordHash).catch((e) => { if (e?.code === 'SAVE_CAS_CONFLICT') { res.status(409).json({ success: false, error: 'Account credential changed during save — please retry.' }); return null; } throw e; });
    userStore.rehashDowngradeAsync(userUUID, password, verified.passwordHash);

    // Bridge: version installs resolve through the store's account entry.
    // Task 234 (the root-cause fix for "test version returns cinewave/4khdhub
    // streams + gear lands on aio"): the patched library is now ALSO the
    // truth for each version's own store sid. Every durable library write
    // (create / rename / delete / save-this-change / full Save) converges the
    // per-version entries — the gear's auto-activation, the ABSENT-ONLY
    // install seed and the live stream resolution all read the same bytes.
    // Task 242: VERIFIED writes (authed route) — unverified store copies are
    // re-aligned here, so a rename/delete/save-this-change also heals any
    // poison an old client left under the version's sid.
    // run-8 fix (library-put-durable-row-cap-missing): HONOR the setConfig
    // rejection (the 64KB memory-store cap) instead of ignoring it, exactly
    // like /save does.
    {
      const setOut = configSync.setConfig(userStore.sidForUuid(userUUID), persistedConfig || patched);
      if (setOut && setOut.ok === false) return res.status(413).json({ success: false, error: setOut.error || 'config too large' });
    }
    bridgeVersionsIntoStore(persistedConfig || patched, { accountWrittenAt: (persistedConfig || patched).configVersion || 0, ownerUuid: userUUID });

    res.json({
      success: true,
      userUUID,
      configVersion: persistedConfig?.configVersion ?? patched.configVersion,
      message: 'Version library updated',
    });
  } catch (error) {
    logger.error('Library update error:', error);
    res.status(500).json({ error: 'Failed to update the version library' });
  }
});

app.get('/api/config/is-trusted/:uuid',
  // Task 321 (run-1 hardening): unauthenticated per-uuid SELECT on the shared
  // account store carried no tier — mount the config-sid read tier shape.
  mkTier(envNum(process.env.TRUSTED_TIER_RATE_LIMIT_GLOBAL, 600), () => 'global', 'trusted-global'),
  mkTier(envNum(process.env.TRUSTED_TIER_RATE_LIMIT_PER_CLIENT, 60), xffClientKey, 'trusted-per-client'),
  async (req, res) => {
  try {
    // R14-20 (run-14 wave 4): sibling parity — every identity GET sets no-store
    // (/api/config/:sid, /api/manifest-config/:uuid, /api/install-hints/:uuid);
    // the flag is time-varying (trustUUID after save, revoked on delete), so a
    // retaining intermediary must never re-serve it. + the isUuid 400 shape
    // gate the install-hints sibling applies (store layer already gates; this
    // is the shape-parity rider).
    res.setHeader('Cache-Control', 'no-store');
    const { uuid } = req.params;
    if (!uuid) return res.status(400).json({ error: 'UUID is required' });
    if (!userStore.isUuid(uuid)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    const trusted = await userStore.isUUIDTrusted(uuid);
    // Task 457: the Task 404 addonProtected read is retired with the feature —
    // the identity GET keeps { trusted, requiresAddonPassword } only.
    res.json({ trusted, requiresAddonPassword: ACCOUNT_ADDON_PASSWORD_SET });
  } catch (error) {
    logger.error('isTrusted error:', error);
    res.status(500).json({ error: 'Failed to check trust status' });
  }
});

// ──────────── Task 457: ACCOUNT PROTECTION ROUTES RETIRED ────────────
// POST /api/account/addon-mode/:userUUID and POST /api/account/trust/revoke/
// :userUUID (the Task 404 Addon-access card's server side) are REMOVED per the
// owner's own gate: "check first … if still syncs works for main addon and all
// config versions then add, if doesn't works then remove it". Measured on the
// production e2e (scripts/task457_addon_access_e2e.mjs record): protection
// dead-ends every config-version install BY DESIGN (credential-free version
// doors are exactly what protection refuses, and no authenticated version URL
// form exists), and the Task 211 gate verified against the compact users table
// only — dashboard-created accounts' freshly minted protected URLs 403'd
// immediately. The Task-211 enc-URL form itself predates protection and STAYS
// (it is how /api/user accounts install; streams/subtitles/manifests all
// serve). Trust (the ADDON_PASSWORD second-factor ladder) is untouched — only
// the per-account protect toggle and its revoke button are gone.
//
// ──────────── Task 237: Danger Zone — PERMANENT ACCOUNT DELETION ────────────
// DELETE /api/config/delete-user/:userUUID { password, addonPassword? }
// aiometadata-parity (their addon.delete('/api/config/delete-user/:userUUID'))
// with our store's machinery: the password is re-verified even though the
// client is signed in (deleting is irreversible), the addon-password gate
// follows the same untrusted rule as /update, and the deletion removes EVERY
// stored byte of the account: user_configs (config + password),
// trusted_uuids, install_hints, the sync-store entry under the account's own
// sid AND every per-version sid the Task 234 bridge wrote (they are
// enumerated from the stored config BEFORE the rows die). Freeing the row is
// the user's explicit goal ("remove accounts from database also, so we can
// have free space for other users"). Installed addons using this uuid
// degrade to the unconfigured fail-open path — there is no account left to
// serve, which is the point.
app.delete('/api/config/delete-user/:userUUID', ...accountTier, async (req, res) => {
  try {
    const { userUUID } = req.params;
    const { password, addonPassword } = req.body || {};
    if (!userUUID || !userStore.isUuid(userUUID)) return res.status(400).json({ error: 'Invalid UUID format' });
    if (!password) return res.status(400).json({ error: 'Password is required' });
    if (!userStore.enabled()) return accountStoreUnavailable(res);

    // Same verified-verify as /update — a wrong password never deletes.
    const deleteLock = loginLockState(userUUID);
    if (deleteLock.locked) return loginLockGate429(res, deleteLock);
    const [verified, isTrusted] = await Promise.all([
      userStore.verifyUserGetConfigAndHash(userUUID, password),
      userStore.isUUIDTrusted(userUUID),
    ]);
    if (!verified) { recordLoginFailure(userUUID); return res.status(404).json({ error: 'User not found' }); }
    clearLoginFailures(userUUID);
    if (!isTrusted && ACCOUNT_ADDON_PASSWORD_SET) {
      if (!addonPasswordMatches(addonPassword)) {
        return res.status(401).json({ error: 'Invalid addon password. Contact the addon administrator.' });
      }
    }

    // Enumerate the sync-store sids from the config BEFORE deletion: the
    // account sid plus one per embedded config version (Task 234 bridge).
    // Task 321 (security audit run-1, confirmed-medium delete-user-version-sid-
    // syncstore-orphan): the FINAL config's local_versions under-enumerates —
    // every earlier save bridged its then-current versions under their own
    // sids, and removed/cap-evicted versions were never evicted from the store
    // (stale snapshots carry REAL provider key values + febbox_ui_token and
    // stay served to any sid holder). The DURABLE owner map records every sid
    // this account ever bridged — enumerate it BEFORE deleteUserByUuid
    // destroys the rows.
    const sidsToPurge = [userStore.sidForUuid(userUUID)];
    if (Array.isArray(verified.config?.local_versions)) {
      for (const v of verified.config.local_versions) {
        const sid = configSync.normaliseSid(v?.id);
        if (sid && !sidsToPurge.includes(sid)) sidsToPurge.push(sid);
      }
    }
    try {
      for (const sid of await userStore.listVersionSidsForOwner(userUUID)) {
        if (!sidsToPurge.includes(sid)) sidsToPurge.push(sid);
      }
    } catch { /* map enumeration below still covers the final-config sids */ }

    await userStore.deleteUserByUuid(userUUID);
    for (const sid of sidsToPurge) configSync.deleteConfig(sid);
    logger.info(`[Delete User] Account ${userUUID} permanently deleted (${sidsToPurge.length} sync-store sids purged)`);
    res.json({ success: true, message: 'User account and all associated data have been permanently deleted' });
  } catch (error) {
    logger.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user account' });
  }
});

// ──────────── Task 401: INSTALL-URL ROTATION REMOVED ────────────────────────
// The Task-398 rotation feature (the account/rotate-install POST route +
// the store's uuid-rotation helper + the Danger Zone regenerate card)
// is GONE per owner order: "Remove this regenerate install url completely
// from the configuration ui page and our file, We don't need this." The
// install UUID is once again a permanent bearer credential — the leak
// response is the pre-398 one: delete the account (Danger Zone keeps Reset
// to defaults + Permanently delete account). No stale route, store export,
// UI state or dialog remains; the account lockout machinery (the ① half of
// Task 398) is untouched and still guards every remaining password-verify
// route.

// ──────────── Task 237: Import-from-URL proxy fallback ──────────────────────
// GET /api/proxy-config?url=<encoded> — the Import Configuration card fetches
// the link from the BROWSER first (the reference engine's ladder); when CORS
// or the network blocks it, this server-side fallback fetches the JSON
// instead. Hardened like any public fetch shim:
//   • http/https only, no credentials/cookies forwarded, no redirects into
//     private space (redirects are followed manually and re-checked)
//   • hostname-pattern blocklist (loopback / RFC1918 / link-local / UDS /
//     .localhost / [::1] / IPv4-mapped IPv6), plus DNS resolution re-checked
//     against the same ranges so a name→private-IP rebinding is refused
//   • 15s to HEADERS (run-8: the body phase now carries its own deadline —
//     see the reader loop below), 2MB cap, JSON-in-text-out, never cached
app.get('/api/proxy-config',
  // run-5 hardening (residual "/api/proxy-config tier"): the route performs a
  // SERVER-SIDE fetch of an arbitrary (SSRF-guarded) URL — unauthenticated
  // compute that carried no tier. Read-tier class (same shape as the
  // config-sid read tier), ENV-tunable, 0 disables.
  mkTier(envNum(process.env.PROXY_CONFIG_RATE_LIMIT_GLOBAL, 120), () => 'global', 'proxy-config-global'),
  mkTier(envNum(process.env.PROXY_CONFIG_RATE_LIMIT_PER_CLIENT, 30), xffClientKey, 'proxy-config-per-client'),
  async (req, res) => {
  const raw = String(req.query.url || '');
  let target;
  try { target = new URL(raw); } catch { return res.status(400).json({ error: 'Invalid URL' }); }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return res.status(400).json({ error: 'Only http(s) links are supported' });
  }
  // Task 253 run-2 (egress-guard-name-canonicalization-gap remediation): the
  // inline PRIVATE_HOST_RE/expandIPv6/isPrivateHost duplicate is GONE — the
  // shared ./utils/egress-guard.cjs import (top of file) is the single
  // definition now, ending the drift risk between the two copies (the dup
  // lacked the trailing-dot canonicalization + widened reserved-name/range
  // lists the shared module received in this commit).
  if (isPrivateHost(target.hostname)) {
    return res.status(400).json({ error: 'That link points at a private address and cannot be fetched' });
  }
  const fetchWithGuard = async (u) => {
    const dnsMod = await import('node:dns/promises');
    try {
      const addrs = await dnsMod.lookup(u.hostname, { all: true });
      if (Array.isArray(addrs) && addrs.length && addrs.some((a) => isPrivateHost(a.address))) {
        throw new Error('private');
      }
    } catch (e) {
      if (e?.message === 'private') throw e;
      /* DNS failure is the fetch's problem, not a security block */
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15000);
    try {
      // Task 335: connect-time-guarded rung — proxy-config carries
      // user-pasted URLs, the strongest attacker-control surface.
      return await guardedFetch(u, { signal: ac.signal, redirect: 'manual', headers: { 'user-agent': 'PhoeniX-ConfigProxy/1.0', accept: 'application/json,text/plain;q=0.8,*/*;q=0.5' } });
    } finally { clearTimeout(timer); }
  };
  // run-8 security-audit fix (confirmed low proxy-config-body-read-no-deadline):
  // the 15s AbortController covered only the headers phase — it is cleared the
  // moment fetch() settles, and the 2MB reader loop below had NO wall-clock
  // deadline, so an attacker-controlled slow-drip upstream (≥1 byte per <300s,
  // inside undici's idle backstop) pinned one inbound + one outbound socket
  // per request indefinitely (~120 fresh pins/min at the global tier). Every
  // sibling bounded sink ceilings the body phase (bounded-read.cjs request
  // timeout + 5s wall, rawfetch 12s AbortSignal, subSanitize 8s AbortSignal).
  // Same shape here: a total 25s deadline armed across fetch + body read.
  const BODY_DEADLINE_MS = 25_000;
  // Task 591: once the deadline 504 has gone out, ANY later send in this
  // handler (slow read finally settles, a redirect hop fails, the JSON tail)
  // threw ERR_HTTP_HEADERS_SENT → async-handler rejection + a second throw
  // from the catch's own resend. Every send below is headersSent-guarded —
  // normal flows are byte-identical (headersSent is false on all of them).
  const sendJson = (code, body) => { if (!res.headersSent) res.status(code).json(body); };
  const bodyDeadline = setTimeout(() => { try { sendJson(504, { error: 'That link took too long to respond' }); } catch {} }, BODY_DEADLINE_MS);
  const routeStart = Date.now();
  try {
    let response = await fetchWithGuard(target);
    // One manual redirect hop, re-guarded (a public URL must not bounce into
    // private space — redirect:'manual' makes that visible instead of silent).
    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (loc) {
        const next = new URL(loc, target);
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error('bad redirect');
        if (isPrivateHost(next.hostname)) throw new Error('private');
        response = await fetchWithGuard(next);
      }
    }
    if (!response.ok) { sendJson(response.status === 404 ? 404 : 502, { error: `The link returned ${response.status}` }); return; }
    // Task 253 run-2: bounded read — response.text() accumulated the whole
    // (auto-decompressed) body BEFORE the post-hoc 2MB check could run.
    const cfgReader = response.body.getReader();
    const cfgChunks = []; let cfgTotal = 0; let cfgOver = false;
    for (;;) {
      // run-8 body-deadline: a drip upstream cannot outwait the 25s total
      // deadline armed above — cancel the stream and 504 when it fires.
      if (Date.now() - routeStart > BODY_DEADLINE_MS) { try { await cfgReader.cancel(); } catch {} sendJson(504, { error: 'That link took too long to respond' }); return; }
      const { done, value } = await cfgReader.read();
      if (done) break;
      cfgTotal += value.byteLength;
      if (cfgTotal > 2 * 1024 * 1024) { cfgOver = true; try { await cfgReader.cancel(); } catch {} break; }
      cfgChunks.push(Buffer.from(value));
    }
    if (cfgOver) { sendJson(413, { error: 'That link holds more than 2MB — not a configuration file' }); return; }
    const text = Buffer.concat(cfgChunks).toString('utf8');
    // JSON-in/text-out: the client applies the same parse+shape validation
    // as a direct fetch, so no content-type sniffing is needed here.
    if (!res.headersSent) {
      res.set('Cache-Control', 'no-store');
      res.set('Content-Type', 'application/json; charset=utf-8');
      res.send(text);
    }
  } catch (error) {
    if (error?.message === 'private') { sendJson(400, { error: 'That link points at a private address and cannot be fetched' }); }
    else { logger.error('proxy-config error:', error?.message || error); sendJson(502, { error: 'Could not fetch that link' }); }
  } finally { clearTimeout(bodyDeadline); }
});

// ──────────── Task 232: install hints (which versions are in the app) ────────────
// The Account tab's version cards badge the versions Stremio/Nuvio actually
// use. There is no install callback in the protocol — the honest signal is
// resource traffic on each install URL (manifest fetches, streams), which the
// middleware stamps into userStore (memory + throttled DB persistence).
// The uuid acts as the capability — exactly like the install URLs themselves;
// the response carries only version ids and last-seen timestamps, nothing
// about the configuration. Unknown uuid → empty object (never an error), so
// the badge logic stays a pure absence check on the client.
app.get('/api/install-hints/:uuid', mkTier(HINTS_LIMIT_GLOBAL, () => 'global', 'hints-global'), mkTier(HINTS_LIMIT_PER_CLIENT, xffClientKey, 'hints-per-client'), async (req, res) => {
  try {
    const { uuid } = req.params;
    if (!userStore.isUuid(uuid)) return res.status(400).json({ error: 'Invalid UUID format' });
    const versions = await userStore.getInstallHints(uuid);
    res.setHeader('Cache-Control', 'no-store');
    // Task 241: the ADD-gesture (manifest fetch) timestamps, memory-only —
    // the dashboard's plain-login activation prefers the version the app
    // just (re)installed over the durable activated marker.
    // Task 402: the Task-244 `trace` field is GONE (install activity removed
    // end to end per owner order) — this endpoint answers versions+manifests
    // only, and records nothing.
    res.json({ success: true, versions, manifests: userStore.getManifestHints(uuid) });
  } catch (error) {
    logger.error('Install hints error:', error);
    res.status(500).json({ error: 'Failed to load install hints' });
  }
});

app.get('/api/config/addon-info', (req, res) => {
  res.json({
    success: true,
    requiresAddonPassword: ACCOUNT_ADDON_PASSWORD_SET,
    version: VERSION,
  });
});

// ──────────── Task 211: compact user account creation (user-ordered spec) ────────────
// POST /api/user { password, config } → { uuid, encryptedPassword }.
//  • uuid = crypto.randomUUID() (v4), stored as TEXT PK in the minimal `users` table
//  • password stored ONLY as a bcrypt cost-10 hash — no plaintext anywhere
//  • config JSON stored AES-256-GCM-encrypted under SECRET_KEY
//  • the returned encryptedPassword is the password itself AES-256-GCM'd —
//    a URL-safe credential for /stremio/:uuid/:encryptedPassword/* installs
app.post('/api/user', ...userCreateTier, async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ error: 'Invalid request body. Expected JSON.' });
    }
    const { password, config, securityEmail } = req.body;
    if (typeof password !== 'string' || !password.length || !password.trim()) {
      return res.status(400).json({ error: 'password is required' });
    }
    if (password.length > 256) {
      return res.status(400).json({ error: 'password too long (max 256 chars)' });
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return res.status(400).json({ error: 'config must be a JSON object' });
    }
    // Task 383 revision (was: the pre-existing raw 64KB create cap): same
    // COMPRESSED durable-row gate as the other three durable writers —
    // account creation with a dense multi-MB template pair must succeed.
    if (durableConfigTooLarge(config)) {
      return res.status(413).json({ error: durableConfigTooLargeMsg() });
    }
    // r23: server-side library shaping (see normalizeLocalVersionsForEmbed) —
    // a client can no longer persist a config-less version row at creation.
    const configForCreate = (config.local_versions !== undefined)
      ? { ...config, local_versions: normalizeLocalVersionsForEmbed(config.local_versions) }
      : config;
    // Task 285 r13: OPTIONAL security email (same contract as /api/config/save
    // — validated only when provided, absent → stored as null).
    const securityEmailNorm = securityEmail != null && String(securityEmail).trim()
      ? userStore.normalizeSecurityEmail(securityEmail)
      : null;
    if (securityEmailNorm === false) {
      return res.status(400).json({ error: 'Invalid security email format' });
    }
    if (!userStore.enabled()) return accountStoreUnavailable(res);
    // Task 335: global daily creation ceiling (see USER_CREATE_DAILY_GLOBAL).
    const dailyGate = userCreateDailyGate();
    if (!dailyGate.ok) {
      res.setHeader('Retry-After', String(dailyGate.retryAfterSec));
      res.setHeader('Cache-Control', 'no-store');
      logger.log(`[api/user] daily creation ceiling reached (${USER_CREATE_DAILY_GLOBAL}/24h) — 503`);
      return res.status(503).json({ error: 'Account creation is temporarily capped. Please try again later.' });
    }
    const out = await userStore.createUserAccount(password, configForCreate, securityEmailNorm);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(out); // { uuid, encryptedPassword }
  } catch (error) {
    const msg = String(error?.message || error);
    logger.error('POST /api/user error:', msg.slice(0, 200));
    if (/SECRET_KEY|bcrypt/.test(msg)) {
      return res.status(503).json({ error: 'User accounts are unavailable (server encryption key not configured).' });
    }
    return res.status(500).json({ error: 'Failed to create user' });
  }
});

// Task 239 (broken object level authorization): the raw store routes are a
// capability-token API for DEVICE and VERSION segments (h<hex>/z<b64>/s<id>/
// v<id> — unguessable ids carried only by their owner's install URL). The
// ACCOUNT segment (u<32-hex>, derived from the uuid that also rides install
// URLs and screenshots) must never be readable or writable here: every
// legitimate account read/write goes through the password-verified routes
// (/api/config/load, /update, /library, /delete-user). Anyone holding the
// raw account sid used to be able to overwrite the whole live account
// config (installed addons would serve the attacker's bytes) — blocked.
function isAccountSegmentSid(sid) {
  return /^u[0-9a-f]{32}$/i.test(String(sid || ''));
}
// Task 321 (security audit run-1, confirmed-low config-sid-get-echo-misses-
// febbox-ui-token-redaction): ONE shared protected-key vocabulary for BOTH
// anonymous read surfaces — the sid read (redact-to-empty) and the manifest-
// config export (delete) — so they can never drift apart again (the r22 fix
// hardcoded four sub keys while Task 303 added febbox_ui_token; the verifier
// broadened the gap: ANY export-vocabulary key echoed through the sid read).
const PROTECTED_KEY_NAMES = new Set(['api_key', 'apikey', 'tmdb_api_key', 'gemini_api_key', 'tvdb_api_key', 'fanart_api_key', 'rpdb_api_key', 'topposter_api_key', 'mdblist_api_key', 'openrouter_api_key', 'trakt_token', 'trakt_token_id', 'simkl_token', 'simkl_token_id', 'anilist_token', 'anilist_token_id',
  // Task 303 + r22: per-user third-party credentials persisted inside saved
  // configs (febbox UI token rides version snapshots via the bridge).
  'febbox_ui_token',
  // run-6 security-audit fix (confirmed high/low): bare key/password/secret/
  // credential names and camelCase token fields.
  'key', 'password', 'passphrase', 'secret', 'credential', 'jwt', 'token', 'authtoken', 'accesstoken', 'refreshtoken']);
const PROTECTED_KEY_FIELD_RE = /(_api_?key$)|(_token(_id)?$)|(^(auth|access|refresh)token$)/i;
app.post('/api/config/:sid', ...configSidWriteTier, async (req, res) => {
  const sid = req.params.sid;
  if (isAccountSegmentSid(configSync.normaliseSid(sid) || sid)) {
    return res.status(403).json({ ok: false, error: 'Account configurations are protected — use /api/config/update/<uuid> with the account password.' });
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ ok: false, error: 'config must be a JSON object' });
  }
  const body = req.body;
  // run-5 security-audit fix (confirmed medium config-sid-verified-write-tzd-payloadsid):
  // payloadSid was declared BELOW the auth block (old L5812) while the r22 owner
  // lookup at L5794 read it — a TDZ ReferenceError on EVERY password-proved write
  // on DB deployments, swallowed by the catch into a misleading 503 'User accounts
  // are unavailable.'; the r22 cross-account 403 control was unreachable dead code.
  // Declared here (before the auth block) both uses are after initialization.
  const payloadSid = configSync.normaliseSid(sid) || sid;
  // Task 242: OPTIONAL account verification. The dashboard's version saves
  // (armed follow / Save this change / activation heal) send auth_uuid +
  // auth_password; when both arrive, the password is PROVED server-side and
  // the entry lands VERIFIED — a verified version entry is the user's own
  // durable write and wins over the library embed until the account itself
  // moves past it. Writes WITHOUT auth (old clients, stale tabs, anonymous
  // seeding) land unverified and are re-aligned to the durable library embed
  // by the version-install path on its next hit — an all-on POST on a
  // 7-source version can no longer stick (the sticky-poison leak class).
  let verified = false;
  let verifiedOwner = null;
  const authUuid = typeof body.auth_uuid === 'string' ? body.auth_uuid.trim() : '';
  const authPassword = typeof body.auth_password === 'string' ? body.auth_password : '';
  if (authUuid || authPassword) {
    if (!authUuid || !authPassword || !userStore.isUuid(authUuid)) {
      return res.status(401).json({ ok: false, error: 'Invalid account verification.' });
    }
    if (!userStore.enabled()) {
      // No-DB boot (local dev / tests): there is no account store to verify
      // against and no accounts to protect — the write lands verified so the
      // dashboard's version saves behave exactly like production.
      verified = true;
    } else {
      try {
        // Task 621 security audit (run-16, medium config-sid-verify-no-lock):
        // this was the ONE password-verify surface that neither consulted the
        // Task-398 login lockout nor fed its failure counters — an online
        // password oracle that worked while the account was locked and never
        // incremented the counter, defeating the design ("the counter fires
        // for EVERY uuid shape"). Same contract as /load, /update, /activity:
        // consult BEFORE the verify, count failures, clear on success.
        const verifyLock = loginLockState(authUuid);
        if (verifyLock.locked) return loginLockGate429(res, verifyLock);
        const proved = await userStore.verifyUserGetConfigAndHash(authUuid, authPassword);
        if (!proved) { recordLoginFailure(authUuid); return res.status(401).json({ ok: false, error: 'Invalid account verification.' }); }
        clearLoginFailures(authUuid);
        // r22 security-audit run-1 (confirmed high: cross-account-verified-store-write):
        // proving ANY account must not grant verified authority over THIS sid.
        // The owner map (Task 243) knows which account a version sid belongs
        // to; a write under someone else's version sid is refused outright —
        // otherwise the attacker's fresh verified:true entry would defeat the
        // Task-242 heal (it trusts verified writes on freshness alone).
        const sidOwner = await userStore.getVersionSidOwner(payloadSid).catch(() => null); // payloadSid hoisted above (run-5 TDZ fix)
        if (sidOwner && sidOwner !== authUuid) {
          return res.status(403).json({ ok: false, error: 'This configuration version belongs to another account.' });
        }
        verified = true;
        verifiedOwner = authUuid;
      } catch {
        return res.status(503).json({ ok: false, error: 'User accounts are unavailable.' });
      }
    }
  }
  // Task 242: sync_id is FORCED to the sid — the entry must be self-consistent
  // so the dashboard's WYSIWYG read accepts what the addon actually serves
  // (a mismatched entry made the dashboard fall back to the library and SHOW
  // healthy bytes while the addon served the divergent store copy).
  const payload = { ...body };
  delete payload.auth_uuid;
  delete payload.auth_password;
  payload.sync_id = payloadSid; // hoisted above the auth block (run-5 TDZ fix)
  // r22: the verified write is STAMPED with the verifying uuid — the heal
  // (versionInstallMiddleware) only trusts owner-matching verified entries.
  // R14-22 (run-14 wave 4): the durable-owner refusal above is auth-gated —
  // an UNVERIFIED write used to land under ANY version sid with no owner
  // consult at all, while version ids are enumerated to any uuid holder by
  // /api/install-hints and uuids ride public install URLs; the s-form /
  // sync_id store-HIT serve faces re-align nothing (the Task-242 heal only
  // covers canonical-form hits, account-save bridges and the s-form MISS
  // arm), so a poisoned entry served byte-for-byte until the next canonical
  // hit. Ownerless sids stay writable (Task-242 anonymous seeding); the
  // store-outage .catch(()=>null) matches the verified arm's house pattern;
  // device (h/s) sids are untouched; the gear-activation chain writes
  // VERIFIED with auth fields and never reaches this arm.
  if (!verified && isVersionSid(payloadSid)) {
    const durableOwner = await userStore.getVersionSidOwner(payloadSid).catch(() => null);
    if (durableOwner) {
      return res.status(403).json({ ok: false, error: 'This configuration version belongs to another account.' });
    }
  }
  const out = configSync.setConfig(sid, payload, { verified, owner: verifiedOwner });
  if (!out.ok) return res.status(400).json(out);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, sid: out.sid, verified, entries: configSync.stats().entries });
});

app.get('/api/config/:sid', ...configSidReadTier, (req, res) => {
  const sid = configSync.normaliseSid(req.params.sid);
  if (!sid) return res.status(400).json({ ok: false, error: 'invalid sync id' });
  if (isAccountSegmentSid(sid)) {
    return res.status(403).json({ ok: false, error: 'Account configurations are protected — use /api/config/load/<uuid> with the account password.' });
  }
  const config = configSync.getConfig(sid);
  if (!config) return res.status(404).json({ ok: false, error: 'unknown sync id' });
  res.setHeader('Cache-Control', 'no-store');
  // r22 security-audit run-1 (confirmed medium: sid-holder-reads-api-keys):
  // the inherited *_api_key VALUES rode version store entries and were
  // echoed verbatim to any sid holder (install URLs are share artifacts and
  // /api/install-hints enumerates version ids). The codebase's own doctrine
  // is count-only echoes — key VALUES resolve server-side at materialization
  // and the dashboard restores them via the password-verified account load.
  // Task 321: the redaction now uses the shared PROTECTED_KEY vocabulary
  // (febbox_ui_token + every export-class key) — redact-to-empty keeps the
  // dashboard's shape expectations (count-only doctrine unchanged).
  const redactKeyValues = (node) => {
    if (!node || typeof node !== 'object') return node;
    for (const k of Object.keys(node)) {
      const kl = k.toLowerCase();
      if ((PROTECTED_KEY_NAMES.has(kl) || PROTECTED_KEY_FIELD_RE.test(kl)) && node[k]) node[k] = '';
      else if (node[k] && typeof node[k] === 'object') redactKeyValues(node[k]);
    }
    return node;
  };
  res.json({ ok: true, sid, config: redactKeyValues(JSON.parse(JSON.stringify(config))) });
});

// ──────────── r32: manifest-URL import bridge (user img 5211) ────────────
// The Account tab's "Configuration URL" import accepts the addon's OWN
// install URL (/stremio/<uuid>/manifest.json). That manifest is generated
// FROM the stored account configuration, but it is not an importable shape —
// the dashboard answered the paste with "Invalid configuration file format".
// This bridge returns the SAME stored configuration in the client's export
// file shape with every key-shaped field STRIPPED: the manifest URL is a
// share artifact, so the r22 doctrine ("key VALUES resolve server-side; the
// dashboard restores them via the password-verified account load") applies
// unchanged. The importer's existing "API keys were not in the file" note
// covers the stripped keys; settings/formats/versions import fully.
app.get('/api/manifest-config/:uuid', ...configSidReadTier, async (req, res) => {
  const uuid = String(req.params.uuid || '').toLowerCase();
  if (!userStore.isUuid(uuid)) return res.status(400).json({ ok: false, error: 'invalid addon URL' });
  const sid = configSync.normaliseSid(userStore.sidForUuid(uuid));
  let config = sid ? configSync.getConfig(sid) : null;
  if (!config) {
    // Store miss → durable rehydrate (the manifest route's own ladder) so a
    // fresh boot resolves the account exactly like its manifest would.
    const rehydrated = await userStore.rehydrateIntoSyncStore(uuid).catch(() => null);
    if (rehydrated && rehydrated.config) config = rehydrated.config;
  }
  const notFound = () => res.status(404).json({ ok: false, error: 'That addon URL has no stored configuration yet — press Save Configuration on its dashboard first.' });
  if (!config || typeof config !== 'object') return notFound();
  // Task 321: vocabulary hoisted to module scope (PROTECTED_KEY_NAMES /
  // PROTECTED_KEY_FIELD_RE) — shared verbatim with the sid-read redaction.
  const EXPORT_KEY_NAMES = PROTECTED_KEY_NAMES;
  const EXPORT_KEY_FIELD_RE = PROTECTED_KEY_FIELD_RE;
  // run-6 security-audit fix (confirmed high: array bail): the strip now
  // walks ARRAYS transparently — local_versions[i].config version snapshots
  // carry the account's real provider keys (buildConfig keeps v.config), and
  // the old walker bailed on Array.isArray so every key inside the array
  // survived the strip and shipped to any manifest-URL holder while the
  // payload asserted apiKeysExcluded:true. Depth cap raised 4 -> 12 (the
  // store's shape is acyclic and 64KB-bounded; owner-write routes accept
  // arbitrary JSON with no nesting gate).
  const stripKeys = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 12) return;
    for (const k of Object.keys(node)) {
      const kl = k.toLowerCase();
      if (EXPORT_KEY_NAMES.has(kl) || EXPORT_KEY_FIELD_RE.test(kl)) { delete node[k]; continue; }
      if (node[k] && typeof node[k] === 'object') stripKeys(node[k], depth + 1);
    }
  };
  const clean = JSON.parse(JSON.stringify(config));
  delete clean.sync_id; delete clean.syncId; // identity rides the session, not the file (export parity)
  // run-6 security-audit fix (confirmed low: configHash oracle): the digest
  // is md5 over the RAW stored config (key values included) — it must never
  // ride the stripped share response (offline guess-verification oracle;
  // also an export-parity gap: stableConfigJson omits these server-owned
  // fields).
  delete clean.configHash; delete clean.configVersion; delete clean.lastModified;
  stripKeys(clean);
  // Same shape contract as the client importer: a stored blob that carries no
  // config-shaped fields is refused honestly (never a silent wipe draft).
  const looksLikeConfig = Array.isArray(clean.local_versions)
    || Array.isArray(clean.formatter_templates)
    || typeof clean.formatter_name === 'string'
    || Object.keys(clean).some((k) => k.startsWith('source_'));
  if (!looksLikeConfig) return notFound();
  const versions = Array.isArray(clean.local_versions) ? clean.local_versions.length : 0;
  const templates = Array.isArray(clean.formatter_templates) ? clean.formatter_templates.length : 0;
  const sourcesOn = Object.entries(clean).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    config: clean,
    metadata: { app: 'phoenix', apiKeysExcluded: true, versions, templates, sourcesOn, fromManifestUrl: true },
  });
});

// ──────────── Task 128: image-upload pipeline ────────────
// The chat gateway's image-attachment path drops incoming images (proven
// gateway-side; the sandbox renders images fine), so screenshots could never
// reach the agent. This gives the workflow a first-party lane: drop an image
// on /upload → get a URL → paste it in chat → the agent fetches and reads it.
// Images only (magic-byte sniffed — the declared name is never trusted for
// type), 20 MB cap, random-prefixed names, per-IP rate limit. Files live on
// the instance disk: persistent until the next deploy/restart, which matches
// the paste-link-in-chat workflow.
const UPLOAD_DIR = join(__dirname, '..', 'public', 'uploads');
const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
const UPLOAD_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const uploadHits = new Map(); // ip -> [ms timestamps]
// r23 (NV `storage-accumulation`): per-client DAILY durable-bytes counter —
// keyed on the hardened xffClientKey, values { day: 'YYYY-MM-DD', bytes }.
// Memory-only (resets on restart — the global DB-side budget is the durable
// backstop); entries are overwritten in place when the UTC day rolls over.
const durableDayBytes = new Map();
// Task 321 (run-1 confirmed-low upload-global-day-budget-toctou): the global
// daily durable cap is a read(SUM) → decide → INSERT sequence split across
// awaits — concurrent distinct-client uploads all read the same stale SUM and
// all persisted (verified with the real store: 2 concurrent saves under a
// 3000B cap produced SUM 4000). Single-instance deployment (render.yaml), so
// an in-process SYNCHRONOUS reservation (mirroring the per-client slot above)
// closes the window: incremented before the await, decremented in a finally
// after the save settles, reconciled against the DB SUM each request.
let globalDayReservation = { day: '', bytes: 0 };
function globalDayReserve(day, bytes) {
  if (globalDayReservation.day !== day) globalDayReservation = { day, bytes: 0 };
  globalDayReservation.bytes += bytes;
}
function globalDayRelease(day, bytes) {
  if (globalDayReservation.day === day) globalDayReservation.bytes = Math.max(0, globalDayReservation.bytes - bytes);
}
function uploadSniff(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
// r22 security-audit run-1 (confirmed medium: upload-raw-buffer-before-limiter):
// the 30/10min check ran INSIDE the handler — AFTER express.raw had already
// buffered the whole 20MB body, so even 429'd requests paid the allocation
// (~20-25 concurrent 20MB bodies ≈ transient 400-500MB on the 512MB tier).
// The limiter is now middleware BEFORE the body parser.
const uploadRateLimiter = (req, res, next) => {
  const ip = xffClientKey(req);
  const now = Date.now();
  const hits = (uploadHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 30) return res.status(429).json({ ok: false, error: 'too many uploads from this IP — try again later' });
  hits.push(now);
  // Task 321 (run-1 NV uploads-per-client-maps-unbounded-growth): every sibling
  // bookkeeping map in this subsystem is size-capped — this one grew one entry
  // per distinct client key for the process lifetime. Cap mirrors aresHits.
  evictOldestKeys(uploadHits, 4000);
  uploadHits.set(ip, hits);
  next();
};
app.post('/api/upload', uploadRateLimiter, express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  // r19 audit fix (F8): the limiter keyed on the LEFTMOST XFF entry —
  // attacker-chosen, rotation-bypassable (exactly the Task-254 class). The
  // hardened xffClientKey walker (right-to-left, private/infra skipped) is
  // the shared key now; the raw cap matches UPLOAD_MAX_BYTES (20mb).
  const buf = Buffer.isBuffer(req.body) ? req.body : null;
  if (!buf || !buf.length) return res.status(400).json({ ok: false, error: 'empty body — send the raw image bytes' });
  if (buf.length > UPLOAD_MAX_BYTES) return res.status(413).json({ ok: false, error: 'image is larger than 20 MB' });
  const mime = uploadSniff(buf);
  if (!mime) return res.status(415).json({ ok: false, error: 'only png / jpg / webp / gif images are accepted' });
  const raw = String(req.query.name || 'image').slice(0, 120);
  const base = raw.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'image';
  const name = `${randomBytes(4).toString('hex')}-${base}.${UPLOAD_TYPES[mime]}`;
  try {
    mkdirSync(UPLOAD_DIR, { recursive: true });
    writeFileSync(join(UPLOAD_DIR, name), buf);
  } catch {
    // Task 321 (run-1 hardening): err.message embedded the absolute server
    // path (UPLOAD_DIR + name) in the client response — return a generic
    // message; the detail stays in the server log only.
    logger.error(`[${ADDON_NAME}] upload disk write failed: ${UPLOAD_DIR}/${name}`);
    return res.status(500).json({ ok: false, error: 'Upload storage is temporarily unavailable — try again later' });
  }
  // Task 195: .origin — the old .href built https://host//public/uploads/...
  // (double slash, 404 for any non-browser client).
  const hostUrl = hostUrlFromReq(req).origin;
  // Task 195: persist the bytes in the DB so the URL survives redeploys; the
  // disk write above is only the fast local cache. DB failure degrades to
  // the pre-195 behavior (disk copy works until the next deploy) and is
  // reported honestly via `durable`.
  // r23 security-audit run-1 (NV `storage-accumulation`, owner decision
  // executed): the durable layer had NO aggregate cap — retention bounds age
  // (UPLOAD_RETENTION_DAYS, default 14) but not volume, and the audit's
  // worst case (30 uploads × 20MB every 10 min per client ≈ 864GB/day)
  // would fill the Turso Free plan's 5GB total storage in minutes. Two
  // DAILY durable budgets now bound it (UTC day, same format the
  // created_at defaults produce):
  //   • UPLOAD_DURABLE_PER_CLIENT_DAY_BYTES (default 8MB — r24 tightened
  //     from 32MB; user order: "make it use extremely less storage") —
  //     in-memory counter keyed on the hardened xffClientKey; resets on
  //     restart (a backstop, not a security boundary — the global cap below
  //     survives).
  //   • UPLOAD_DURABLE_GLOBAL_DAY_BYTES (default 32MB — r24 tightened from
  //     128MB) — the DB's own SUM(bytes) for today (uploads_created_at_idx
  //     keeps the read bounded; the route is rate-limited so the extra
  //     query is never a load lever). Survives restarts because the DATA is
  //     the counter.
  //   Steady-state worst case = 14 × 32MB ≈ 448MB ≈ 9% of the Free plan's
  //   5GB — and the r24 vacuum cadence keeps freed pages OUT of the billed
  //   file. Over budget → the save is SKIPPED (never a 5xx): the file still
  //   serves from the instance disk and the response honestly reports
  //   durable:false + a durableNote. 0 disables a budget.
  let durable = false;
  let durableNote;
  {
    const intEnv = (v, dflt) => { const n = parseInt(v ?? '', 10); return Number.isFinite(n) && n >= 0 ? n : dflt; };
    // Task 322: global day budget tightened 32MB → 12MB (user: "make sure
    // extremely less storage usages") — the durable uploads layer now also
    // carries a HARD 48MB total cap + 7-day retention (userStore side), so
    // the steady-state worst case is ~48MB instead of the r24-era 448MB.
    // Task 325 (user: "DB takes too much storage for only 1 user"): both
    // daily budgets tightened (per-client 8MB → 2MB, global 12MB → 3MB) to
    // match the userStore side's new 6MB total cap + 3-day retention — the
    // durable layer's true worst case drops to ≈6MB. Over-budget uploads
    // still serve from the instance disk with durable:false (unchanged UX).
    const perClientCap = intEnv(process.env.UPLOAD_DURABLE_PER_CLIENT_DAY_BYTES, 2 * 1024 * 1024);
    const globalCap = intEnv(process.env.UPLOAD_DURABLE_GLOBAL_DAY_BYTES, 3 * 1024 * 1024);
    const today = new Date().toISOString().slice(0, 10);
    if (perClientCap > 0) {
      const client = xffClientKey(req);
      let slot = durableDayBytes.get(client);
      if (!slot || slot.day !== today) { slot = { day: today, bytes: 0 }; evictOldestKeys(durableDayBytes, 4000); durableDayBytes.set(client, slot); }
      if (slot.bytes + buf.length > perClientCap) {
        durableNote = 'daily durable storage budget reached for this client — file served from the instance disk only';
      } else {
        slot.bytes += buf.length;
      }
    }
    if (!durableNote && globalCap > 0 && userStore.enabled()) {
      const dayStart = `${today} 00:00:00`;
      // Task 321: reserve SYNCHRONOUSLY before the awaited SUM read so
      // concurrent requests serialize their admissions; the SUM stays as the
      // durable reconciliation (restarts reset the reservation — the DB SUM
      // remains the durable backstop). Admission invariant: durable-committed
      // bytes (SUM) + all in-flight reservations (including THIS request)
      // must stay within the cap; a refusal releases this reservation.
      globalDayReserve(today, buf.length);
      let used = null;
      try { used = await userStore.uploadsDayBytes(dayStart); } catch { used = null; }
      const reservedNow = (globalDayReservation.day === today ? globalDayReservation.bytes : 0);
      if (used != null && used + reservedNow > globalCap) {
        globalDayRelease(today, buf.length);
        durableNote = 'daily durable storage budget reached for this deployment — file served from the instance disk only';
      }
    }
    if (!durableNote) {
      try { await userStore.saveUpload(name, mime, buf); durable = true; }
      catch { durableNote = 'durable store unavailable — file served from the instance disk only'; }
      // Task 321: a failed save never consumed durable budget — release the
      // reservation so a flaky store does not burn the daily window.
      if (!durable) globalDayRelease(today, buf.length);
    }
  }
  res.json({ ok: true, url: `${hostUrl}/public/uploads/${name}`, bytes: buf.length, type: mime, durable, ...(durableNote ? { durableNote } : {}) });
});
app.get('/upload', (req, res) => {
  // Task 396 (P3 hunt): no-store parity — /configure, / and /status serve
  // HTML no-store; /upload was the last cacheable HTML face (sendFile emits
  // Last-Modified + ETag, so a returning browser could heuristically run the
  // PREVIOUS upload.html after a deploy).
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(join(__dirname, '..', 'public', 'upload.html'));
});

app.post('/api/formatter-preview', formatterPreviewTier, (req, res) => {
  // Task 383: UNCAPPED incoming templates (unlimited-templates law) — a
  // preview of a huge template must render what will actually SHIP; slicing
  // here showed a different render than the saved pair. Size is bounded by
  // the body parser (4mb) and the engine's own render-length guard.
  const nameTemplate = typeof req.body?.name === 'string' ? req.body.name : '';
  const descriptionTemplate = typeof req.body?.description === 'string' ? req.body.description : '';
  let source = FORMATTER_SAMPLES;
  if (Array.isArray(req.body?.samples)) {
    const cleaned = req.body.samples.slice(0, 8).map(normalisePreviewSample).filter(Boolean);
    if (cleaned.length) source = cleaned;
  }
  // Task 102: empty templates = the Default preset = the native pre-UI
  // format. Render each sample through the REAL native card builder
  // (StreamResolver.buildName/buildTitle — the code that formatted cards
  // before the formatter UI existed), so the preview shows exactly what a
  // default-look card looks like. Falls back to the sample's own strings if
  // a sample shape can't be built.
  // Task 103: urlResult.label = the sample's label (the real resolver carries
  // the source label there — without it buildTitle rendered "🔗 undefined").
  // nativeText() is ALSO used for the template path: the resolver feeds
  // stream.name/stream.title from these exact builders, so pass-through
  // templates ({stream.provider}/{stream.fullTitle}) preview byte-exact.
  const nativeText = (sample) => {
    const urlResult = {
      url: new URL(sample.url || 'https://card.example/stream'),
      format: sample.meta.format === 'hls' ? 'hls' : sample.meta.format === 'mp4' ? 'mp4' : 'unknown',
      isExternal: false,
      label: sample.label,
      meta: sample.meta,
    };
    return {
      name: StreamResolver.prototype.buildName.call(null, urlResult),
      title: StreamResolver.prototype.buildTitle.call(null, urlResult),
    };
  };
  if ((!nameTemplate.trim() && !descriptionTemplate.trim()) || isLegacyDefaultFormatterPair(nameTemplate, descriptionTemplate)) {
    // Task 382: empty = the Default state (native cards); the old engine's
    // pass-through pair migrates to the same native path — byte-mirrored by
    // the bundle's renderTemplates (task374 differential owns the equality).
    return res.json({
      ok: true,
      samples: source.map((sample) => {
        try {
          const native = nativeText(sample);
          return {
            label: sample.label,
            name: native.name,
            description: native.title,
            error: null,
          };
        } catch {
          return { label: sample.label, name: sample.stream.name, description: sample.stream.title, error: null };
        }
      }),
      defaults: FORMATTER_DEFAULTS,
    });
  }
  const samples = source.map((sample) => {
    try {
      // Task 382: the REAL AIOStreams engine renders the template path —
      // the sample's meta becomes the reference's ParsedStream (the same
      // adapter the resolver runs), so the preview is byte-identical to what
      // real cards render. Engine error markers render INLINE (the same
      // docs behaviour the reference shows) so a broken token is visible
      // instead of the card silently falling back to the native format.
      const formatted = aioFormatter.formatCard({
        nameTemplate,
        descriptionTemplate,
        meta: sample.meta,
        addonName: sample.addonName || ADDON_NAME,
        url: sample.url,
        requestType: sample.requestType,
        requestId: sample.requestId,
        service: sample.service,
        addon: sample.addon,
        metadata: sample.metadata,
        user: sample.user,
      });
      return { label: sample.label, name: tidyPreviewText(formatted.name), description: tidyPreviewText(formatted.description), error: null };
    } catch (e) {
      return { label: sample.label, name: sample.stream.name, description: sample.stream.title, error: String(e?.message || e) };
    }
  });
  res.json({ ok: true, samples, defaults: FORMATTER_DEFAULTS });
});

// Task 369→382 REVISION: the normalisation REWRITE is gone with the old
// engine. The REAL AIOStreams engine is now this addon's formatter, so any
// template that works there works here byte-identically — an export needs no
// rewriting. This endpoint now VALIDATES the pair with the reference parser
// (validateTemplate diagnostics) and returns it UNCHANGED; the client still
// receives {ok, name, description} so the export flow keeps working.
app.post('/api/formatter-normalize', formatterPreviewTier, (req, res) => {
  // Task 383: UNCAPPED (unlimited-templates law) — validate exactly the bytes
  // that will ship; slicing here validated a different template than the one
  // the user exports.
  const name = typeof req.body?.name === 'string' ? req.body.name : '';
  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  if (!name.trim() && !description.trim()) {
    return res.status(400).json({ ok: false, error: 'both templates are empty' });
  }
  try {
    const diagnostics = [
      ...aioFormatter.validateTemplate(name).map((d) => ({ template: 'name', ...d })),
      ...aioFormatter.validateTemplate(description).map((d) => ({ template: 'description', ...d })),
    ];
    return res.json({ ok: true, name, description, diagnostics });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) });
  }
});

// ──────────── Task 98: configure + status pages (see public/*.js|css) ────────────

// Task 94: configuration UI — "Choose Sources" page with real live status
// dots on the left of every source. Reads /status/data ONLY (last-verdict
// telemetry; never triggers resolves or probes — same honesty contract as
// /status). Selection rides to /stream as ?sources=id1,id2 (Stremio appends
// config params to every resource request). Installing without a selection
// (or with everything selected) = legacy all-sources behavior.
// Task 98: same-to-same configuration UI — sidebar dashboard (Overview /
// Sources / Filtering / Playback / Status / Account), live per-source status
// dots, per-source quality caps, filesize bounds, grouping/timeout, custom
// formatter with live preview, local config versions. The page assets are
// public/configure.css + public/configure.js; APIs: /sources.json,
// /api/status, /api/formatter-preview. No donation UI, no external service
// references anywhere in the page.
app.get('/configure', (req, res) => {
  sendConfigureHtml(res); // Task 354: content-busted assets
});

// Task 89: egress watch telemetry — rolling probe history for the upstream-gated
// sources (kmmovies / acermovies) + egress-IP rotation log. Read-only.
app.get('/debug/egresswatch', (req, res) => {
  res.json(getEgressWatchInfo());
});

// (The /debug/mlbwatch route REMOVED Task 264 with the movielinkbd source.)

// Task 254: the /debug/xffowner instrument lived here for ONE deploy cycle
// (7e27fba) to settle the run-2 needs_validation edge fact — measured APPEND
// (spoof survives leftmost: '6.6.6.6,47.57.242.119, 172.68.175.47,
// 10.24.242.28'), confirmed medium, xffClientKey re-keyed rightmost-non-infra
// (same commit). Instrument REMOVED — no header-echo surface on the addon.

// Task 96: seekGate verdict state — which google-family targets probed
// 'seekable' (206, cards upgraded to direct) vs 'linear' (200, cards stay
// /range-proxy 302). Read-only, mirrors /debug/egresswatch.
app.get('/debug/seekgate', (req, res) => {
  res.json(seekGate._debug());
});

// Raw native-fetch probe from THIS server — diagnoses egress-IP/TLS blocks.
// Task 38: stellarrip/stellar/uhdmovies/bollyflix resolve 0 in production while
// identical code + got-scraping /proxy probes succeed; this endpoint isolates
// the native undici fetch path each scraper actually uses.
// Usage: /debug/rawfetch?url=https://stellar.rip/en/watch/embed/movie/27205
//   Optional POST support (Task 81): &method=POST&body=<raw body>&ct=application/json
//   — diagnosing POST-class APIs (acer api2, animekai POST search) needs the
//   exact status/body from production egress; GET-only rawfetch reported
//   misleading "Cannot GET /api/search" signatures.
// Task 96: capped-Range mode — &range=bytes=X-Y&maxbytes=N sends a Range
// header upstream and reads AT MOST maxbytes body bytes (stream reader, then
// cancel). Exists because the Task 92 workers.dev flap + Task 95 seek audit
// needed Range-probe answers from PROD vantage (403-vs-206 classes differ by
// egress IP), and r.text() on an 18GB video would OOM the instance. The read
// cap makes probing video URLs safe.
app.get('/debug/rawfetch', async (req, res) => {
  const rawUrl = req.query.url;
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return res.status(400).json({ error: 'query param url required (http/https)' });
  }
  // Task 252 security-audit run-1 (confirmed medium): this diagnostic is an
  // unauthenticated fetch oracle — constrain it to the shared egress policy,
  // GET/HEAD only, and make the body cap DEFAULT-ON (the opt-in cap let the
  // default r.text() buffer unbounded upstream bodies).
  let targetUrl;
  try { targetUrl = new URL(rawUrl); } catch { return res.status(400).json({ error: 'Invalid URL' }); }
  if (!isPublicHttpUrl(targetUrl)) {
    return res.status(400).json({ error: 'Only public http(s) URLs can be fetched' });
  }
  try {
    await assertPublicDns(targetUrl.hostname);
  } catch { return res.status(400).json({ error: 'That host resolves to a private address and cannot be fetched' }); }
  const method = String(req.query.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return res.status(400).json({ error: 'Only GET/HEAD methods are allowed' });
  }
  const body = req.query.body;
  const ct = req.query.ct;
  const rangeHeader = req.query.range && /^bytes=\d+-\d*$/i.test(String(req.query.range)) ? String(req.query.range) : null;
  // Task 252: cap is now default-ON at 64KiB; maxbytes can lower it further.
  // Task 253 run-2 (confirmed medium: debug-rawfetch-unauth-ssrf-oracle-unbounded-buffer):
  // clamp BOTH ends — 'maxbytes=-1' previously skipped the capped reader and
  // fell through to unbounded r.text() (the exact defect run-1 removed).
  const parsedMaxBytes = parseInt(req.query.maxbytes, 10);
  const maxBytes = Math.min(Number.isFinite(parsedMaxBytes) && parsedMaxBytes > 0 ? parsedMaxBytes : 65536, 65536);
  const extraHeaders = {};
  if (ct) extraHeaders['Content-Type'] = ct;
  if (req.query.origin) extraHeaders['Origin'] = req.query.origin;
  if (req.query.referer) extraHeaders['Referer'] = req.query.referer;
  if (rangeHeader) extraHeaders['Range'] = rangeHeader;
  const t0 = Date.now();
  try {
    // Task 335: connect-time-guarded rung — /debug/rawfetch fetches
    // operator-pasted URLs through the guarded dispatcher.
    const r = await guardedFetch(rawUrl, {
      method: method === 'GET' ? 'GET' : method,
      ...(method !== 'GET' && body ? { body } : {}),
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Accept': 'text/html,*/*', ...extraHeaders },
      signal: AbortSignal.timeout(12000),
      redirect: req.query.noredirect ? 'manual' : 'follow',
    });
    // Task 265 (CF/security audit): name+DNS final-hop re-check — the
    // name-only check was MEASURED passing a public-name→loopback redirect
    // and relaying the internal body (bounded local proof, 7576 bytes of
    // internal manifest returned through httpbin/redirect-to). Same primitive
    // as every other relay branch (Task 253 run-2 class).
    await assertEgressFinalHop(r);
    // Task 96: capped read — stream at most maxBytes, then cancel the body so
    // an 18GB upstream can never be buffered.
    let text = '';
    if (maxBytes > 0 && r.body) {
      const reader = r.body.getReader();
      let got = 0;
      try {
        while (got < maxBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          text += Buffer.from(value).toString('latin1', 0, Math.min(value.length, maxBytes - got));
          got += value.length;
        }
      } catch {}
      // reader.cancel() also cancels the underlying stream — do NOT also
      // call r.body.cancel(): it rejects (stream locked) as an UNHANDLED
      // promise rejection, and sync try/catch cannot catch it.
      try { await reader.cancel(); } catch {}
    } else {
      text = await r.text();
    }
    return res.json({
      url: rawUrl,
      ok: r.ok,
      status: r.status,
      finalUrl: r.url,
      durationMs: Date.now() - t0,
      bytes: text.length,
      ct: r.headers.get('content-type') || undefined,
      contentRange: r.headers.get('content-range') || undefined,
      acceptRanges: r.headers.get('accept-ranges') || undefined,
      contentDisposition: r.headers.get('content-disposition') || undefined,
      head: text.slice(0, 300),
    });
  } catch (e) {
    return res.json({
      url: rawUrl,
      error: e?.message || String(e),
      cause: e?.cause?.message || e?.cause?.code || undefined,
      durationMs: Date.now() - t0,
    });
  }
});

// ============== LANDING PAGE ==============
app.get('/', (req, res) => {
  // Task 74: keepalive probe counter — makes UptimeRobot pings observable.
  rootHits++;
  lastRootHitAt = new Date().toISOString();
  // Task 98: the configure dashboard IS the landing page now (same-to-same
  // with the reference addon). Keepalive counters stay untouched.
  sendConfigureHtml(res); // Task 354: content-busted assets
});

// ============== START ==============
// r19 audit fix (F14): terminal error middleware — unexpected throws
// (malformed JSON bodies, middleware bugs) used to hit Express's default
// HTML handler. A JSON 500 with a generic message keeps every client shape
// consistent and never leaks internals. Must be the LAST app.use.
app.use((err, req, res, _next) => {
  // Body-parser errors get their honest status (400-class); everything
  // else is a generic 500.
  const status = err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large' ? (err.status || 400) : 500;
  try { logger.error(`[unhandled] ${req.method} ${req.originalUrl?.slice(0, 120)}: ${err?.message || err}`); } catch { /* logging never throws */ }
  if (res.headersSent) { try { res.end(); } catch { /* socket gone */ } return; }
  // Task 384: the too-large refusal names the ACTUAL limit and the fix —
  // the opaque "request entity too large" was exactly what the user's sync
  // failure looked like from the dashboard.
  const message = status === 500 ? 'Internal server error'
    : err?.type === 'entity.too.large'
      ? `Config too large to upload (${err.limit ? Math.round(Number(err.limit) / 1048576) + 'MB request limit' : 'request limit exceeded'}) — shorten templates or trim config-version snapshots.`
    : (err?.message || 'Bad request');
  res.status(status).json({ error: message });
});
// r19 audit fix (subtitle-audit F3): a rejected promise with no observer
// (e.g. an engine job that rejects after its route's race timer already
// resolved) terminates Node ≥15 by default. Log-and-continue — the worst
// case is one degraded request, not a dead server.
process.on('unhandledRejection', (reason) => {
  try { logger.error(`[unhandledRejection] ${reason?.stack || reason?.message || reason}`); } catch { /* never throws */ }
});
app.listen(PORT, HOST, () => {
  logger.log(`[${ADDON_NAME}] listening on http://${HOST}:${PORT}`);
  logger.log(`[${ADDON_NAME}] manifest: http://${HOST}:${PORT}/manifest.json`);
  logger.log(`[${ADDON_NAME}] Sources: ${sources.length} (${sources.map(s => s.id).join(', ')})`);
  logger.log(`[${ADDON_NAME}] Extractors: ${extractors.length} (${extractors.map(e => e.id).join(', ')})`);
  // r21 anti-hibernate self-ping: first ping 60s after boot (covers the
  // deploy-followed-by-silence case), then every 5 minutes (Task 485, was 10) —
  // Render's idle detector needs 15 quiet minutes, so hibernation can never begin.
  if (process.env.SELF_PING !== 'off' && SELF_PING_URL) {
    logger.log(`[${ADDON_NAME}] self-ping armed: ${SELF_PING_URL}/manifest.json every ${SELF_PING_INTERVAL_MS / 60000} min (anti-hibernate)`);
    // Task 586 (owner: "its taking more than a minute and still not logging"):
    // a freshly booted instance now pins itself ACTIVE immediately — boot +
    // 15s + 45s one-shot pings join the 60s first ping, so the post-boot
    // activity window never starts empty and every boot logs its own wake
    // telemetry. One-shot timers only; the 5-min interval is unchanged.
    selfPingOnce('boot');
    const bootPing15 = setTimeout(() => { selfPingOnce('boot-15s'); }, 15 * 1000); bootPing15.unref?.();
    const bootPing45 = setTimeout(() => { selfPingOnce('boot-45s'); }, 45 * 1000); bootPing45.unref?.();
    const firstPing = setTimeout(() => { selfPingOnce('first'); }, 60 * 1000);
    firstPing.unref?.();
    const pingTimer = setInterval(() => { selfPingOnce('interval'); }, SELF_PING_INTERVAL_MS);
    pingTimer.unref?.();
  }
  // Task 225: warm the persistent stream-cache pool (DB) AT BOOT — the
  // TLS handshake + schema check cost ~2-3s cold, which blew the first
  // resolve's hydration window on every post-restart open. Fire-and-forget:
  // a DB outage changes nothing (fail-open store). This is a ONE-connection
  // keepalive, not a prewarm of upstream sources (the Task 54 no-prewarm
  // user contract stands — no origin TLS warmup happens here).
  streamCacheStore.warm();
  // Task 626: the CONFIG client gets the same boot probe + a keep-alive
  // interval. The userStore client had no warm() equivalent, so the rotted-
  // socket class (the measured 27.8s → 52.7s → 101.7s /debug/userstore
  // degradation) was first felt by a user's login or the pre-race config
  // load of a subtitle/stream round. The boot ping pays the cold TLS+auth
  // round trip; the 4-min interval keeps the connection fresh and feeds the
  // sqlPool slow-watchdog (recycle after 2 consecutive ≥5s queries) BETWEEN
  // real traffic instead of during it. Fire-and-forget: a DB outage changes
  // nothing (fail-open store law). Interval unref'd — never holds the process.
  userStore.warmPing().catch(() => {});
  const storeKeepalive = setInterval(() => { userStore.warmPing().catch(() => {}); }, 240 * 1000);
  storeKeepalive.unref?.();
  // Task 318: sync-store boot warmup — the configSync store persists to /tmp
  // (ephemeral on Render), so EVERY deploy started with an empty store and
  // the owner-default subtitle/credential sync stayed dead until the
  // operator's first dashboard login re-seeded it. Rehydrate the durable
  // account configs into the store at boot (same verified Task-242
  // rehydrateIntoSyncStore path, durable configVersion timestamps,
  // REHYDRATE budget). Fire-and-forget + bounded: a DB outage changes
  // nothing (the pre-318 behavior is the honest fallback).
  // Task 632: the old Promise.allSettled(uuids.map(...)) fired ALL account
  // loads at once — every account load decodes its durable blob (gunzip +
  // JSON.parse of a config that can carry 20 version snapshots + a ~460KB
  // badge pack) ON the event loop, so a 200-account burst stacked seconds of
  // sync decode into the boot storm (measured: 20 stalls ≥9.5s in the first
  // 5 min of a fresh 1.9.437 boot). Rehydrates now run in batches of 4 with
  // a 250ms gap between batches — same total work, same end state, the loop
  // gets air between the decodes, and the boot window no longer stampedes
  // the first user's /stream + /subtitles queries. Order is irrelevant (the
  // store is a keyed map, each entry independent).
  (async () => {
    try {
      const uuids = await userStore.listAccountUuids(200);
      if (!uuids.length) return;
      let healed = 0;
      const BATCH = 4;
      for (let i = 0; i < uuids.length; i += BATCH) {
        const batch = uuids.slice(i, i + BATCH);
        const results = await Promise.allSettled(batch.map((u) => userStore.rehydrateIntoSyncStore(u)));
        healed += results.filter((r) => r.status === 'fulfilled' && r.value).length;
        if (i + BATCH < uuids.length) await new Promise((r) => setTimeout(r, 250));
      }
      if (healed) logger.log(`[${ADDON_NAME}] sync-store boot warmup: ${healed}/${uuids.length} account configs rehydrated (owner-default sync live without a dashboard login)`);
    } catch { /* fail-open — never blocks boot */ }
  })();
  // Task 54: boot-time warmup REMOVED (user request, standing): the original
  // PhoeniX repo has no pre-warm. On the 0.1-CPU free tier the 50+ origin TLS
  // handshakes raced exactly the requests that follow a scale-from-zero boot
  // (first /stream + playback) and contributed to the degraded-instance class.
  // The Task 45 idle-time prewarm loop was already removed earlier.
  //
  // Task 74: the idle CACHE KEEPER is a different contract, not a prewarm
  // revival: nothing runs at boot, nothing runs before a USER request
  // existed, and passes fire only ≥3 min after the last user /stream activity
  // (yielding instantly when the user returns). It warms ONLY titles the user
  // actually opened, through the resolver's own scheduling — so the
  // always-awake instance the user pays UptimeRobot for stays warm where it
  // matters (the caches their next open will hit). CACHE_KEEPER=off reverts
  // to the exact pre-Task-74 behavior.
  startCacheKeeper({
    sources,
    parseId: (type, rawId) => rawId.startsWith('tmdb:')
      ? TmdbId.fromString(rawId.replace('tmdb:', ''))
      : ImdbId.fromString(rawId),
    logger,
    hostUrl: process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`,
  });

  // Task 549: the Task-460 badge engine boot hook is GONE with the whole
  // addon-side badge-rendering channel (owner: remove the badge-pack URL option
  // + the {stream.badge} formatter token, keep the addon lean). Badges render
  // in the user's Nuvio app from THEIR OWN imported pack, matching the
  // Task-525 behaviorHints.filename candidates the addon still stamps on every
  // wire stream — zero addon-side fetch, compile or match work per resolve.
  // BADGE_CONFIG_URL / BADGES envs are no longer read anywhere.

  // Task 89: egress watch — same contract inputs as the cache keeper; first
  // tick is deliberately 90s after boot (no boot-window racing). Pure
  // telemetry + upstream-cache pre-fill on acer recovery; see the module's
  // safety rules. EGRESS_WATCH=off reverts to pre-Task-89 behavior.
  startEgressWatch({
    sources,
    parseId: (type, rawId) => rawId.startsWith('tmdb:')
      ? TmdbId.fromString(rawId.replace('tmdb:', ''))
      : ImdbId.fromString(rawId),
    logger,
  });

  // (Task 260 startMlbSolverWatch() REMOVED Task 264 — retired with the source.)

  // Task 98: real-time source status monitor — sequential background prober
  // (one source every ~25s, playback-yielding) feeding /api/status and the
  // configure UI's per-source dots. Starts 20s after boot; see the module's
  // safety rules. PHOENIX_SOURCE_MONITOR=0 disables.
  // r26: the monitor's probe boundary is also where the Recent changes
  // card's provider events are born — health flips and stream-count shifts
  // land in the userStore activity ledger (global rows) so every signed-in
  // device sees them. Strictly fire-and-forget: a ledger hiccup can never
  // touch a probe or any request path.
  setSourceEventSink((evt) => {
    userStore.activityAppendGlobal(evt?.kind === 'streams' ? 'streams' : 'health', String(evt?.m || ''))
      .catch(() => {});
  });
  // r34 (user img_5214): restore the last-known monitor snapshot BEFORE the
  // first sweep so the Status surfaces open on real data instead of a wall of
  // UNKNOWN/"Checking…" after every Render spin-down. Strictly fire-and-forget:
  // a store hiccup degrades to the pre-r34 boot (empty store, honest UNKNOWNs).
  // The first sweep starts at the +20s settle inside startSourceMonitor, so the
  // restore usually lands before probing begins; a late restore only fills
  // records no fresh probe has claimed yet (restore is never newer than truth).
  import('./utils/monitorStore.cjs').then((m) => m.initialize())
    .then((ok) => {
      if (!ok) return null;
      return restoreMonitorFromStore();
    })
    .then((r) => { if (r && r.restored) logger.log(`[${ADDON_NAME}] monitor snapshot restored: ${r.restored} sources (last-known states, honest timestamps)`); })
    .catch(() => {});
  startSourceMonitor(sources, ANIME_ONLY_SOURCE_IDS);

  // Task 211: bring the user store up WITH the server — the startup
  // CREATE TABLE IF NOT EXISTS (user_configs / trusted_uuids / uploads /
  // users) runs here, so a fresh database never meets a missing table.
  // Fire-and-forget: a slow/unreachable database must never hold the boot.
  userStore.initialize()
    .then((ok) => logger.log(`[${ADDON_NAME}] userStore ${ok ? 'ready (schema ensured, users table created)' : 'unavailable — account endpoints degrade to 503 (see /debug/userstore)'}`))
    .catch((e) => logger.log(`[${ADDON_NAME}] userStore init error: ${e?.message || e}`));
  // Task 274: the one-shot copy scaffolding (Task 273) is removed —
  // the store is Turso-only, starting clean and fresh per the
  // user's order; no data migration runs on any boot.
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
