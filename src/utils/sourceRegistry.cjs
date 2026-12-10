// src/utils/sourceRegistry.cjs
// ─── Task 110: single source-of-truth routing registry (auto-sync) ──────────
//
// PROBLEM IT SOLVES (user requirement): "all new sources and deleted sources
// should sync with providers orders, sources list and status and other that
// are connected to configuration ui, every time when added or deleted."
//
// Before this module, adding/removing a source required touching FOUR
// hand-maintained lists (source/index.js + NuvioExtractor.NUVIO_SOURCE_IDS +
// StreamResolver.ANIME_ONLY_SOURCE_IDS + addonConfig.SOURCE_TAGS). Missing
// one caused the Task-25/48 failure classes (cards silently dropped —
// "matched NO extractor") or wrong tags/anime classification in the UI.
//
// NOW: a source declares its own capabilities on the instance:
//
//   this.usesNuvioExtractor = true;   // cards route through NuvioExtractor
//   this.animeOnly = true;            // anime-only (skipped on movie requests)
//   this.gatedHosts = ['host.xyz'];   // CF/datacenter-gated file hosts — the
//                                     // liveness gate never 'dead's them
//   this.tags = ['HLS', '4K'];        // configure-UI tags (/sources.json)
//
// and createSources() (src/source/index.js) registers EVERY instantiated
// source here at boot. Add a file + one registry line → everything else
// (provider order, sources list, tags, status kinds, extractor routing,
// gating) picks the source up automatically. Delete the line → it all
// disappears together.
//
// The sets below are SEEDED with the exact pre-Task-110 hardcoded values so
// existing sources behave byte-identically (they don't all declare flags).
// Seeded entries win nothing and lose nothing — they're the same data that
// used to live in NuvioExtractor.js / StreamResolver.js.

'use strict';

// ── Sources whose cards route through NuvioExtractor (meta.nuvioProvider) ──
// Seed = the previous NUVIO_SOURCE_IDS set (src/extractor/NuvioExtractor.js).
const NUVIO_ROUTED_SOURCE_IDS = new Set([
  // r19 dead-seed sweep: the old seed carried 'movies4u', 'animesalt',
  // 'zinkmovies', 'oneembed', 'moviesdrive' — ids matching NO registered
  // source (grep: zero this.id hits). Harmless but defeated the registry's
  // audit purpose; pruned.
  // (cineby REMOVED Task 570 — NuvioExtractor routing seed entry dropped with
  // the source; the filmu.cjs transport stays for VidEasy + hub extractor.)
  'hindmoviez', 'playimdb',
  'videasy', 'anikototv', 'animesdigital',
  'anichan',
  'uhdmovies', 'framextv', 'cinejoyaio',
  'nikastream', 'animesuge', 'streamxtv', 'atlantic',
  // Task 605: vidora.ac — Dizipal + anime (animesalt/zokoanime/animegg)
  // cards ride buildStreamResults meta.nuvioProvider routing; without this
  // line NuvioExtractor.supports() would drop every card (the documented
  // Task-167 registration trap).
  'vidora',
  // (stellar REMOVED 2026-10 — source removed by user request.)
  // (mapple REMOVED 2026-10-26 — user request, Task 360; its Referer/Origin
  // /proxy routing note is retained for the pattern: whole-tree header
  // injection, the registration-trap class, Task 167.)
  // ('raflix' family REMOVED Task 148 — Vercel DEPLOYMENT_DISABLED)
  'desiflix',
  // Task 167: dexter (Task 166) — was MISSING from this set, the exact
  // NUVIO_SOURCE_IDS registration trap documented in docs/SOURCE_ONBOARDING.md:
  // NuvioExtractor.supports() requires meta.sourceId ∈ this set, so dexter's
  // 4 cards (direct open-CDN 4K + /proxy-wrapped anime masters) were silently
  // dropped in the extractor stage — "Source dexter returned 4 results" then
  // "Returning 0 streams" (measured locally: /stream?sources=dexter → 0 while
  // /debug/source isolated → 4). Registration restores the cards end-to-end.
  'dexter',
  // movieshuntv2 REVIVED Task 410 (2026-10-31) on new4.movieshunt.website —
  // upstream verified live before the code landed (lookup.php JSON contract,
  // abhilinks → hubcloud.ist → 206-verified R2 4K finals). The Task-408
  // removal comment above refers to the dead new3 host.
  'movieshuntv2',
  'hindmovie', 'hdhub4uv2', 'moviesdrivev2',
  // Task 209: katdrama ships hubcloud/gdflix PAGE cards resolved downstream
  // by HubExtractor — exactly the moviesdrivev2 flow; without registration
  // NuvioExtractor.supports() would drop every card (the documented
  // "registration trap", Task 167 dexter). animecube ships Dailymotion/Rumble
  // HLS masters that need the /proxy referer wrap.
  'katdrama', 'animecube',
  // Task 595: movies4u RE-REGISTERED (the r19 dead-seed sweep pruned the
  // stale 'movies4u' seed because no source carried the id then; the Task-595
  // lane DOES — hubcloud.mov page cards + googleusercontent direct rows both
  // ride NuvioExtractor → HubExtractor routing, the Task-167 registration
  // trap class: without the seed the cards ship 0 on the wire).
  'movies4u',
  // ('persianstremio' REMOVED Task 598 — source removed by owner order.)
  'vixsrc', 'imdbplay', 'animotvslash',
  // r19 audit fix (P0 — the Task-167 registration trap, THREE more victims):
  // movieblast / moviesmod / rogmovies / vegamovies2 all emit
  // meta.nuvioProvider cards via buildStreamResults but were NOT in this
  // set — NuvioExtractor.supports() matched nothing and the finals were
  // silently dropped at the extractor stage (runtime-proven: movieblast
  // matched extractors [] end-to-end; moviesmod's cdn.video-gen.xyz and
  // vegamovies2's fastdl.beer legs went DROPPED []). Registration restores
  // the Referer/UA routing AND the dropped legs. (movieblast died in the
  // Task-19 deletion and was re-added Task 66 without its registry line.)
  'movieblast', 'moviesmod', 'rogmovies', 'vegamovies2',
  // Task 666: watchapi — the Watchout2025/api static-catalog source
  // (bigbang/orion/hls-live families, TMDB-keyed raw.githubusercontent).
  // Cards are direct playable m3u8/mp4 URLs with UA-only transport; Nuvio
  // routing carries the audioTracks/subtitles meta to the player.
  'watchapi',
  // ('cinejoy' v1 deleted; antarctica/kmmovies/dahmermovies/stellarrip/mapple
  //  /nxsha/pantyflix/stellar.rip removed — Task 360 owner decision 2026-10-26)
  // r19 dead-seed sweep: 'movies4u', 'animesalt', 'zinkmovies', 'oneembed',
  // 'moviesdrive' matched NO registered source (grep: zero this.id hits) —
  // harmless but defeated the registry's audit purpose. Pruned.
]);

// ── Anime-only sources (skipped on movie requests — Task 69) ────────────────
// Seed = the previous ANIME_ONLY_SOURCE_IDS set (src/utils/StreamResolver.js).
const ANIME_ONLY_SOURCE_IDS = new Set([
  'animeflix', 'anikoto', 'anikage', '2dhive',
  // (anibd REMOVED 2026-10 — source removed by user request.)
  'anidoor', 'animegg', 'hianime', 'animekai', 'animesdigital',
  'itachi', 'anikototv', 'animotvslash',
  'allwish', 'animesuge', 'nikastream', 'anichan', // (reanime REMOVED Task 264)
  'animo', // Task 140 — zanix.tr (ex-4animo.xyz; anime movies+series, ajax search + token-gated episodes + cdn.4animo.xyz embeds)
  'anipm', // Task 150 — ani.pm (anime movies+series only, settlar embed → media.settlar.io HLS)
  'animecube', // Task 209 — animecube.live (donghua/anime via Dailymotion+Rumble, 4K+subs)
  // (anineko + animeworldindia REMOVED 2026-09 — dead upstreams)
]);

// ── Extra gated hosts declared by sources (Task 110) ────────────────────────
// streamGate's own GATED_HOST_RE keeps its hardcoded hosts; sources add more
// via `this.gatedHosts`. Suffix semantics: registering '111477.xyz' gates
// 'a.111477.xyz', 'p.111477.xyz', '111477.xyz', …
const GATED_SOURCE_HOSTS = new Set();

// ── Per-source tag overrides declared on instances (Task 110) ───────────────
// /sources.json tag precedence: addonConfig.SOURCE_TAGS (curated) →
// instance-declared tags (this map) → derived-from-contentTypes fallback.
const SOURCE_INSTANCE_TAGS = new Map();

// ── Display-label domain law (Task 575) ─────────────────────────────────────
// user: "make sure never show domain names to sources selection list and
// provider list in configuration ui". A source label that IS a bare domain
// ('k-drama.in' class) must never render as one in ANY UI surface the label
// feeds: the configure UI's provider cards (/sources.json), the per-source
// caps list, the status rows (/api/status records) and the native manifest
// descriptor titles (src/index.js manifestConfigArray). The display label
// strips every dot-suffix group ('anisnatch.cz' → 'anisnatch',
// 'k-drama.in' → 'k-drama'); baseUrl/upstream hostnames are untouched
// (wire-only rename). Labels without a dotted-host shape pass through
// byte-identical ('Moflix', '2Peckle', 'Castle [Hindi]' — never mangled).
const BARE_HOST_RE = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i;
function sanitizeDisplayLabel(label) {
  const s = String(label || '').trim();
  if (!BARE_HOST_RE.test(s)) return s;
  return s.replace(/\.[a-z0-9-]+/g, '');
}

function registerSourceCapabilities(source) {
  if (!source || !source.id) return;
  if (source.usesNuvioExtractor === true) NUVIO_ROUTED_SOURCE_IDS.add(source.id);
  if (source.animeOnly === true) ANIME_ONLY_SOURCE_IDS.add(source.id);
  if (Array.isArray(source.gatedHosts)) {
    for (const h of source.gatedHosts) {
      if (typeof h === 'string' && h.trim()) GATED_SOURCE_HOSTS.add(h.trim().toLowerCase());
    }
  }
  if (Array.isArray(source.tags) && source.tags.length > 0) {
    SOURCE_INSTANCE_TAGS.set(source.id, source.tags.slice());
  }
}

// Register EVERY source in an array (createSources calls this once at boot —
// before any request can observe the sets, so ordering races are impossible).
function registerSourceCapabilitiesAll(sources) {
  for (const s of (Array.isArray(sources) ? sources : [])) registerSourceCapabilities(s);
}

function isNuvioRouted(sourceId) {
  return NUVIO_ROUTED_SOURCE_IDS.has(sourceId);
}
function isAnimeOnly(sourceId) {
  return ANIME_ONLY_SOURCE_IDS.has(sourceId);
}
function isGatedSourceHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return false;
  for (const suffix of GATED_SOURCE_HOSTS) {
    if (h === suffix || h.endsWith(`.${suffix}`)) return true;
  }
  return false;
}
function instanceTagsFor(sourceId) {
  return SOURCE_INSTANCE_TAGS.get(sourceId) || null;
}

// Honest fallback tags for sources with no curated/instance tags — derived
// from what the source itself declares, so even a barebones future source
// shows meaningful classification in the configure UI / provider order.
function deriveTagsFor(source, { animeOnly } = {}) {
  if (!source) return [];
  const tags = [];
  const types = Array.isArray(source.contentTypes) ? source.contentTypes : [];
  if (animeOnly || (types.length === 1 && types[0] === 'anime')) tags.push('Anime');
  else {
    if (types.includes('movie') && types.includes('series')) tags.push('Multi');
    else if (types.includes('movie')) tags.push('Movies Only');
    else if (types.includes('series')) tags.push('Series Only');
  }
  return tags;
}

// ── Task 168: NEW-SOURCE FAIL-OPEN REGISTRY ──────────────────────────────────
// The config-sync store snapshot REPLACES the whole config (Task 133), and the
// configure page emits source_<id>=on keys ONLY for selected sources — so an
// id ABSENT from a saved snapshot means either "deliberately off" or "did not
// exist when the user last saved". Indistinguishable server-side… unless the
// source has a known ADDED_AT date: a snapshot last written BEFORE a source's
// ADDED_AT cannot have made a deliberate choice about it, so absence = "new
// since save" and the addon injects source_<id>=on (fail-open, mirroring the
// Task 144 UI rule where registry keys absent from a saved selection default
// to CHECKED). Snapshots written AFTER the date keep absent=off semantics —
// the user saw the source in the UI and turned it off; that choice is final.
//
// MAINTENANCE CONTRACT (same one-line discipline as the registry itself):
// whenever a source is ADDED to this addon, add its id → ISO timestamp here.
// The timestamp must be the moment the source first shipped to production
// (use the commit date of the integration task).
const SOURCE_ADDED_AT = {
  // Task 166 (commit 966b2bc, deployed 2026-10-03): dexter.pw integration.
  dexter: '2026-10-03T08:32:13Z',
  // (multishows seed REMOVED Task 264 — source removed.)
  // Task 178 (2026-10-05): movix.cash onboarding wave 1 — uqload extractors
  // live; remaining embed hosts drop honestly until their extractors land.
  movix: '2026-10-04T22:00:00Z',
  // Task 275 (2026-10-14): toonworld4all.me integration — toon/anime
  // multi-audio dubs via archive redirect decrypt + hubcloud/gdflix pages.
  toonworld4all: '2026-10-14T00:00:00Z',
  // Task 446 (2026-11-03): animesalt.cx integration — anime/toon via ravok
  // multi-audio signed HLS + caption SRTs (abyss embeds dead upstream).
  animesalt: '2026-11-03T00:00:00Z',
  // Task 448 (2026-11-04): gotaku.to integration — anime via the encrypted
  // gotakudl.top player stack (addon-served signed /gotaku HLS routes).
  gotaku: '2026-11-04T00:00:00Z',
  // (vidly REMOVED Task 570 — source removed per user order after production
  //  verification; the Task-452 added-at entry dropped with it.)
  // Task 565 (2026-11-15): anivibe.me integration — anime sub+dub over the
  // site's own server-discovery API (direct HLS lanes + megaplay RAW rows).
  anivibe: '2026-11-15T00:00:00Z',
  // Task 571 (2026-11-16): k-drama.in integration — KatDrama's own TMDB-keyed
  // drama/anime/movie site; the site's server grid (VidSync shards + FrameX
  // API) resolved server-side, playability measured to MPEG-TS bytes.
  kdramain: '2026-11-16T00:00:00Z',
  // Task 595 (2026-11-19): movies4u.gp integration — WordPress dual-audio
  // download site (movies / web series / TV / Hindi-dubbed anime / dramas),
  // prints up to 2160p; fastdl direct rows resolved server-side, hubcloud
  // page cards resolved at play time by HubExtractor (extractor-proven to
  // R2/PixelDrain finals with real MKV bytes).
  movies4u: '2026-11-19T00:00:00Z',
  // Task 455 (2026-11-04): nekowatch.xyz integration — anime aggregator over
  // the site's own signed /proxy/hls gateway (5 measured live servers).
  nekowatch: '2026-11-04T00:00:00Z',
  // Task 489 (2026-11-08): Antarctica direct-file aggregator — pixeldrain
  // direct files (One Pace seed verified live 192/192 lists; self-grown index).
  antarctica: '2026-11-08T00:00:00Z',
  // Task 614 (2026-11-23): vivarium.st integration — signed multi-provider
  // HLS aggregator (4K HDR-HEVC + dub roster + WebVTT sidecars, measured).
  // Task 615 re-pin 00:00Z → 14:00Z (owner lockout MEASURED on prod): the
  // midnight placeholder predated the actual 1.9.414 deploy (commit
  // 13:29:16Z, live ~13:32Z) — the owner's snapshot saved 12:04:15Z (u24131…,
  // max_timeout=45, 79 sources) fell in the [00:00Z, deploy) victim window:
  // newSourcesForSnapshot saw savedAt ≥ ADDED_AT → NOT fresh → absent-key
  // =off semantics with NO fail-open → source_vivarium never scheduled for
  // the account that most wanted the source (0 cards in 5 measured merged
  // rounds while /debug/source/vivarium solo delivered 13). Every snapshot
  // saved after 14:00Z (post both 1.9.414/1.9.415 deploys) truly saw the
  // vivarium checkbox and keeps explicit-key semantics; snapshots before it
  // (that physically could not see the source) get the Task-144 fail-open.
  vivarium: '2026-11-23T14:00:00Z',
  // Task 616 (2026-11-23): kadar.lol / anigato.lol — the owner-named new
  // source (anilistId-keyed watch engine, Referer-gated masters, up to 22
  // sub languages, sub + dub lanes). ADDED_AT pinned ~90min PAST the
  // 1.9.417 deploy (the Task-615 vivarium lockout lesson): snapshots saved
  // before it physically cannot carry the checkbox and get the Task-144
  // fail-open injection; snapshots after it keep explicit-key semantics.
  kadar: '2026-11-23T21:00:00Z',
  // Task 648 (2026-12-01): fli.cx + bingebang.sx — the owner-provided adapter
  // pair (multi-server HLS 4K ladders + ticket-gated player stack). ADDED_AT
  // pinned past the deploy window (the Task-615/616 vivarium/kadar lockout
  // lesson): snapshots saved before it physically cannot carry the checkbox
  // and get the Task-144 fail-open injection; snapshots after it keep
  // explicit-key semantics.
  fli: '2026-12-01T00:00:00Z',
  bingebang: '2026-12-01T00:00:00Z',
};

function newSourcesForSnapshot(storedConfig, savedAtMs) {
  if (!Number.isFinite(savedAtMs)) return [];
  const cfg = storedConfig && typeof storedConfig === 'object' ? storedConfig : {};
  const fresh = [];
  for (const [id, iso] of Object.entries(SOURCE_ADDED_AT)) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t) || t <= savedAtMs) continue;
    const key = `source_${id}`;
    // explicit key present (on OR off) → the snapshot postdates the source or
    // an install-time bootstrap carried it; never touch it.
    if (cfg[key] != null) continue;
    fresh.push(id);
  }
  return fresh;
}

module.exports = {
  NUVIO_ROUTED_SOURCE_IDS,
  ANIME_ONLY_SOURCE_IDS,
  GATED_SOURCE_HOSTS,
  registerSourceCapabilities,
  registerSourceCapabilitiesAll,
  isNuvioRouted,
  isAnimeOnly,
  isGatedSourceHost,
  instanceTagsFor,
  deriveTagsFor,
  sanitizeDisplayLabel,
  SOURCE_ADDED_AT,
  newSourcesForSnapshot,
};
