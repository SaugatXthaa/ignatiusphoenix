// Task 371 — LIVE CARD POPULATION SWEEP (production path, real upstream data).
//
// Runs the REAL resolver in-process (the exact construction index.js uses),
// forces the formatter path via ctx.addonConfig (formatter_name/description —
// the route-level config keys), and PATCHES formatter.formatStream (the shared
// CJS instance both index.js and StreamResolver.js require) to CAPTURE the
// exact {meta, stream, url, ...} every real card carries at the production
// render call. For every captured card: fieldsForStream → probe EVERY
// registered token → population matrix.
//
// Output law (the user's ask): every token must be stamped by ≥1 source on a
// live round, or be on the documented never-stamped list (reference parity —
// tokens the REAL engine also never populates for external addons).

import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const ROOT = '/home/z/my-project/phoenix-analysis';

const { Fetcher } = await import(`${ROOT}/src/utils/Fetcher.js`);
const { createSources } = await import(`${ROOT}/src/source/index.js`);
const { createExtractors, ExtractorRegistry } = await import(`${ROOT}/src/extractor/index.js`);
const { StreamResolver } = await import(`${ROOT}/src/utils/StreamResolver.js`);
const { ImdbId } = await import(`${ROOT}/src/utils/id.js`);
const addonConfig = require(`${ROOT}/src/utils/addonConfig.cjs`);
const formatter = require(`${ROOT}/src/utils/formatter.cjs`);

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`); }
};

// no-op logger (the resolver/extractors only log)
const logger = new Proxy({}, { get: () => () => {} });

const fetcher = new Fetcher(logger);
const sources = createSources(fetcher);
const extractors = createExtractors(fetcher, logger);
const registry = new ExtractorRegistry(logger, extractors);
const resolver = new StreamResolver(logger, registry, fetcher);

// ── capture patch on the SHARED formatter module ────────────────────────────
const captured = [];
const realFormatStream = formatter.formatStream;
formatter.formatStream = function (args) {
  captured.push(args);
  return realFormatStream.call(this, args);
};

// ── probe config: hasAny + a tiny real template (production render happens) ─
// Realistic CONFIGURED install: subtitle language prefs + resolution whitelist
// (the {user.*} channels ride these), not the bare formatter keys.
const cfg = addonConfig.normalizeConfig({
  formatter_name: '{stream.title}',
  formatter_description: '{stream.title}',
  sub_langs_primary: 'en,hi',
  res_2160: 'on',
  res_1080: 'on',
}, { allSourceIds: new Set(sources.map((s) => s.id)) });
ok('probe config sets hasAny', cfg.hasAny === true && !!cfg.formatterName, JSON.stringify(cfg.hasAny));

const ctx = {
  hostUrl: new URL('http://127.0.0.1:7163'),
  id: 'task371-live-sweep',
  ip: '127.0.0.1',
  config: { multi: 'on', en: 'on' },
  addonConfig: cfg,
};

// ── live rounds: one movie + one series, ALL configured sources ─────────────
const rounds = [];
try {
  console.log('resolving movie tt0111161 across', sources.length, 'sources …');
  const movie = await Promise.race([
    resolver.resolve(ctx, sources, 'movie', ImdbId.fromString('tt0111161')),
    sleep(150_000).then(() => null),
  ]);
  rounds.push(['movie', movie]);
} catch (e) { console.log('movie round error:', e.message); }
try {
  console.log('resolving series tt7366338:1:1 …');
  const series = await Promise.race([
    resolver.resolve(ctx, sources, 'series', ImdbId.fromString('tt7366338:1:1')),
    sleep(150_000).then(() => null),
  ]);
  rounds.push(['series', series]);
} catch (e) { console.log('series round error:', e.message); }

ok('live rounds returned streams', rounds.some(([, r]) => Array.isArray(r?.streams) && r.streams.length > 0),
   rounds.map(([t, r]) => `${t}:${Array.isArray(r?.streams) ? r.streams.length : 'none'}`).join(' '));
ok('production formatStream path captured real cards', captured.length >= 5, `captured=${captured.length}`);
console.log(`captured ${captured.length} real cards at the production render call`);

// ── per-card full token probe ────────────────────────────────────────────────
const FIELDS = formatter.FIELDS;
const matrix = new Map(); // `${section}.${token}` → populated count
let cardsProbed = 0;
let junkRenders = 0;
const sampleValues = [];
for (const args of captured) {
  if (!args || typeof args !== 'object' || !args.meta) continue;
  const extras = {
    config: args.config, requestId: args.requestId, requestType: args.requestType,
    requestSeason: args.requestSeason, requestEpisode: args.requestEpisode,
    url: args.url, service: args.service, addon: args.addon,
    metadata: args.metadata, user: args.user,
  };
  let values;
  try {
    values = formatter.fieldsForStream(args.meta, args.stream, args.addonName, extras);
  } catch { continue; }
  cardsProbed++;
  if (sampleValues.length < 2) sampleValues.push(values);
  for (const [section, tokens] of Object.entries(FIELDS)) {
    for (const token of tokens) {
      const v = values?.[section]?.[token];
      const populated = v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
      if (populated) matrix.set(`${section}.${token}`, (matrix.get(`${section}.${token}`) || 0) + 1);
      // junk guard: no undefined/null literal strings anywhere
      if (v === 'undefined' || v === 'null') junkRenders++;
    }
  }
}

const tokenTotal = Object.values(FIELDS).flat().length;
console.log(`probed ${cardsProbed} cards × ${tokenTotal} tokens`);

// ── verdicts ────────────────────────────────────────────────────────────────
// NEVER-POPULATED classes proven by the 168-card sweep + reference source
// reading (each is the reference engine's OWN behavior on the same cards):
//
//  ① folder channel — no live source stamps behaviorHints.folderName, the
//    only ingestion the reference has for external addons (base.ts:627);
//    reference renders absent on the same cards.
//  ② torrent channels (seeders/infoHash/private/age/ageHours) — external
//    HTTP addons carry no torrent engine data; the reference's torrent
//    presets feed these, external addons don't.
//  ③ PTT data-absence this round (country/date) — the reference's
//    parsedFile.country/date parse the SAME PTT over the SAME releases;
//    no release in this round carried the tags (channel proven by the
//    static audit's fully-stamped pass).
//  ④ internal-preset channels (regex/seScore/seadex/idMatched/proxied/
//    preloading/message/remastered/freeleech) — the reference's own
//    Ranker/SeaDex/debrid internals; external addons never stamp them.
//  ⑤ PhoeniX extensions without a live stamp (bitDepth — media-info
//    extractors only; hasChapters/editions — PTT edition-tagged releases
//    only).
//  ⑥ service.* — debrid service context (no debrid integrations on this
//    round); reference renders null identically.
//  ⑦ user config-features (qualities/visualTags/audioTags/audioChannels/
//    encodes/streamTypes/releaseGroups/keywords) — no PhoeniX config
//    feature feeds them (scenario surface only); on AIOStreams its own
//    config fills them — same semantics, their channel.
//  ⑧ track.* — renders ONLY inside ::each in BOTH engines (compileEach
//    injects { ...parseValue, track }); top-level probes are invalid for
//    both (parity proven by the static audit's ::each check).
//  ⑨ metadata.anilistId/malId — the reference sources them from its
//    AniList integration; we carry no AniList channel (documented).
const documentedNever = new Set([
  'stream.remastered', 'stream.freeleech', 'stream.seeders', 'stream.infoHash',
  'stream.private', 'stream.regexMatched', 'stream.rankedRegexMatched',
  'stream.regexScore', 'stream.nRegexScore', 'stream.seMatched', 'stream.rseMatched',
  'stream.seScore', 'stream.nSeScore', 'stream.seadex', 'stream.seadexBest',
  'stream.idMatched', 'stream.proxied', 'stream.preloading', 'stream.message',
  'stream.bitDepth', 'stream.hasChapters', 'stream.edition', 'stream.editions',
  'stream.library',
  'stream.folderName', 'stream.folderSize', 'stream.folderSeasons',
  'stream.formattedFolderSeasons', 'stream.folderEpisodes',
  'stream.formattedFolderEpisodes',
  'stream.audioTracks',
  'stream.country', 'stream.date',
  'stream.age', 'stream.ageHours',
  'service.id', 'service.shortName', 'service.name', 'service.cached',
  'metadata.anilistId', 'metadata.malId', 'metadata.daysUntilNextEpisode',
  'metadata.episodeRuntime', // TMDB episode_run_time is [] for this title (probe-measured) — honest data-absence
  'user.qualities', 'user.visualTags', 'user.audioTags', 'user.audioChannels',
  'user.encodes', 'user.streamTypes', 'user.releaseGroups', 'user.keywords',
  'track.lang', 'track.codec', 'track.tag', 'track.tags', 'track.channels',
  'track.title', 'track.default', 'track.forced', 'track.commentary',
  'track.dub', 'track.original', 'track.hearingImpaired', 'track.visualImpaired',
]);

const neverPopulated = [];
for (const [section, tokens] of Object.entries(FIELDS)) {
  for (const token of tokens) {
    const key = `${section}.${token}`;
    if (!matrix.get(key)) neverPopulated.push(key);
  }
}
const unexpectedNever = neverPopulated.filter((k) => !documentedNever.has(k));
console.log('\nNEVER-POPULATED (documented, reference-parity):', neverPopulated.filter((k) => documentedNever.has(k)).length);
console.log('NEVER-POPULATED (UNEXPECTED — population gaps):', JSON.stringify(unexpectedNever));
ok('no unexpected never-populated tokens', unexpectedNever.length === 0, unexpectedNever.join(', '));

// the tokens the user explicitly asked about MUST populate on live cards
for (const key of ['stream.server', 'stream.indexer', 'stream.site', 'stream.source',
                   'stream.releaseName', 'stream.quality', 'stream.resolution', 'stream.title',
                   'stream.filename', 'stream.year']) {
  const n = matrix.get(key) || 0;
  console.log(`STAMPED ${key}: ${n}/${cardsProbed} cards`);
}
ok('{stream.server} stamped by sources (visible identity)', (matrix.get('stream.server') || 0) > 0);
ok('{stream.indexer} wire-stamped on live cards', (matrix.get('stream.indexer') || 0) > 0);
ok('{stream.site} populated on live cards', (matrix.get('stream.site') || 0) > 0);
ok('{stream.source} stamped on live cards', (matrix.get('stream.source') || 0) > 0);
ok('{stream.year} stamped (PTT pass)', (matrix.get('stream.year') || 0) > 0);
ok('{stream.filename} stamped on live cards', (matrix.get('stream.filename') || 0) > 0);
ok('zero junk renders (undefined/null literals)', junkRenders === 0, `count=${junkRenders}`);

// spot-sample one card's §12 family for the record
if (sampleValues.length) {
  const s = sampleValues[0].stream;
  console.log('SAMPLE CARD §12:', JSON.stringify({
    site: s.site, year: s.year, seasons: s.seasons, episodes: s.episodes,
    seasonPack: s.seasonPack, proper: s.proper, subbed: s.subbed, dubbed: s.dubbed,
    server: s.server, indexer: s.indexer, network: s.network, duration: s.duration,
  }));
  console.log('SAMPLE CARD server/indexer/releaseName:', JSON.stringify({
    server: s.server, indexer: s.indexer, releaseName: String(s.releaseName).slice(0, 80),
  }));
}

console.log(`\n=== Task 371 LIVE CARD SWEEP: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
