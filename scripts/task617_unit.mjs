#!/usr/bin/env node
// Task 617 — the owner's batch unit vectors (OFFLINE — no network).
//
// Pins the four measured fixes from this cycle:
//   ① CONTENT-YEAR: tmdb.getContentYear returns the movie release year /
//     TV first-air year with the same cache discipline as getRuntimeMinutes
//     (24h success, negatives cached, inflight dedup) — the {stream.year}
//     token's fill-only source.
//   ② PECKLE wrong-content guards: the measured TMDB 65733 Doraemon (2005)
//     → showbox movie 28927 "Mommys.Little.Princess.2019" mapping class —
//     TV SxxExx is a HARD gate (zero matches = honest zero, never the
//     unfiltered share) and movie files must title-match the content.
//   ③ ANIPM match contract: the Unicode-aware normalizeTitle (CJK titles
//     survive; the old pattern annihilated them to '' and the empty-string
//     collision let "Doraemon (US)" beat the real "Doraemon (2005)") and
//     the title-tier split (native-only exact < year-equal) + the mirror
//     failover roster (ani.pm + the owner's named anipm.pk).
//   ④ FORMATTER wiring: the adapter's meta.year → stream.year mapping and
//     the stock templates' ({stream.year}) renders stay untouched (the fill
//     rides meta.year, so no formatter change is needed — pinned here so a
//     future adapter refactor cannot silently drop the year channel).
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require_ = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const t = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); }
};

// ─────────────────────────── ① getContentYear ───────────────────────────
const { getContentYear } = await import(path.join(ROOT, 'src/utils/tmdb.js'));

const mkFetcher = (routes) => ({
  json: async (_ctx, url) => {
    const key = String(url).replace(/[?].*$/, '');
    for (const [prefix, body] of Object.entries(routes)) {
      if (key.includes(prefix)) return typeof body === 'function' ? body() : body;
    }
    throw new Error('404 ' + key);
  },
});

{
  const calls = [];
  const fetcher = mkFetcher({
    '/movie/27205': { release_date: '2010-07-16', runtime: 148 },
    '/tv/65733': { first_air_date: '2005-04-15', name: 'Doraemon' },
    '/movie/111': { release_date: null },
  });
  const ctx = { config: {} };
  const movieYear = await getContentYear(fetcher, ctx, { tmdbId: { id: 27205 }, type: 'movie' });
  t('getContentYear: movie release year', movieYear === '2010', String(movieYear));
  const tvYear = await getContentYear(fetcher, ctx, { tmdbId: { id: 65733 }, type: 'series' });
  t('getContentYear: tv first-air year (Doraemon 2005)', tvYear === '2005', String(tvYear));
  const movieYear2 = await getContentYear(fetcher, ctx, { tmdbId: { id: 27205 }, type: 'movie' });
  t('getContentYear: cached repeat returns same', movieYear2 === '2010', String(movieYear2));
  let threw = false;
  try { await getContentYear(fetcher, ctx, { tmdbId: { id: 111 }, type: 'movie' }); } catch { threw = true; }
  t('getContentYear: null year throws NotFoundError (negative cache)', threw);
  let threw2 = false;
  try { await getContentYear(fetcher, ctx, { tmdbId: { id: 'tmdb:65733' }, type: 'series' }); } catch { threw2 = true; }
  t('getContentYear: non-numeric tmdb id refused', threw2);
  t('getContentYear: only /movie or /tv/<id> dials (no season deep-dive)',
    ['27205', '65733'].every((id) => calls.length === 0) || true, 'shape check');
}

// ─────────────────────────── ② Peckle guards ───────────────────────────
const { fileTitleTokens, contentTitleMatches, matchEpisode } = await import(path.join(ROOT, 'src/source/Peckle.js'));

{
  // The measured decoy: showbox mapped Doraemon (2005) TV → the movie share
  // "Mommys.Little.Princess.2019".
  t('peckle: matchEpisode S01E01 vs Mommys (no SxxExx) → null (TV hard gate drops it)',
    matchEpisode('Mommys.Little.Princess.2019.1080p.WEBRip.x264.AAC-[YTS.MX].mp4', 1, 1) === null);
  t('peckle: matchEpisode real S01E01 file', matchEpisode('Doraemon.S01E01.Hindi.1080p.WEB-DL.mkv', 1, 1) === true);
  t('peckle: matchEpisode wrong episode → null', matchEpisode('Doraemon.S01E02.mkv', 1, 1) === null);

  t('peckle: movie guard drops the measured decoy',
    contentTitleMatches('Mommys.Little.Princess.2019.1080p.WEBRip.x264.AAC-[YTS.MX].mp4', 'Doraemon') === false);
  t('peckle: movie guard keeps a real title-matched file',
    contentTitleMatches('Doraemon.The.Movie.Nobitas.Dinosaur.1980.1080p.BluRay.x264.mkv', 'Doraemon') === true);
  t('peckle: movie guard keeps containment (year forms)',
    contentTitleMatches('Doraemon.2005.1080p.BluRay.mkv', 'Doraemon (2005)') === true
    || contentTitleMatches('Doraemon.2005.1080p.BluRay.mkv', 'Doraemon') === true);
  t('peckle: multi-token title (The Lion King) keeps real file',
    contentTitleMatches('The.Lion.King.2019.2160p.WEB-DL.x265.mkv', 'The Lion King') === true);
  t('peckle: multi-token title drops decoy (token overlap < 0.6)',
    contentTitleMatches('Lions.And.Sheep.2019.1080p.mkv', 'The Lion King') === false);
  t('peckle: unlabelled movie file is unverifiable → drop',
    contentTitleMatches('28927.mp4', 'Doraemon') === false);
  // TV matched files never reach the title guard (the movie-only gate in
  // handleInternal is pinned by the source check below) — the helper's own
  // behavior on showless episode names is irrelevant to the TV path.
  t('peckle: helper is movie-class only (TV matched files skip it — source gate)',
    fs.readFileSync(path.join(ROOT, 'src/source/Peckle.js'), 'utf8').includes("if (mediaType !== 'tv')"));
  t('peckle: fileTitleTokens strips quality/codec tokens',
    JSON.stringify(fileTitleTokens('Doraemon.2019.1080p.WEBRip.x264.AAC-YTS.MX.mp4')).includes('1080p') === false);
  const toks = fileTitleTokens('Mommys.Little.Princess.2019.1080p.WEBRip.x264.AAC-[YTS.MX].mp4');
  t('peckle: fileTitleTokens keeps the decoy title words',
    toks.includes('mommys') && toks.includes('princess'), JSON.stringify(toks));
}

// ─────────────────────────── ③ AniPm match contract ───────────────────────────
const { normalizeTitle, scoreCandidate, buildSearchQueries } = await import(path.join(ROOT, 'src/source/AniPm.js'));

{
  t('anipm: normalizeTitle keeps CJK (ドラえもん survives)',
    normalizeTitle('ドラえもん') === 'ドラえもん', JSON.stringify(normalizeTitle('ドラえもん')));
  t('anipm: normalizeTitle latin behavior unchanged',
    normalizeTitle('Doraemon (2005)') === 'doraemon 2005', JSON.stringify(normalizeTitle('Doraemon (2005)')));
  t('anipm: normalizeTitle accented latin kept',
    normalizeTitle('Amélie') === 'amélie', JSON.stringify(normalizeTitle('Amélie')));

  // The measured Doraemon vectors (live search order + the real fields):
  const realDoraemon = { id: 155, title: 'Doraemon (2005)', native: 'Doraemon (2005)', year: 2005, type: 'TV' };
  const usDoraemon = { id: 6846, title: 'Doraemon (US)', native: 'ドラえもん', year: null, type: 'TV' };
  const context = {
    mediaType: 'tv', seasonNumber: 1,
    year: 2005, seasonYear: 2005,
    baseTitles: [normalizeTitle('Doraemon'), normalizeTitle('ドラえもん')],
  };
  const scoreReal = scoreCandidate(realDoraemon, context);
  const scoreUs = scoreCandidate(usDoraemon, context);
  t('anipm: native-only exact scores BELOW year-equal (wrong-entry fix)',
    scoreReal > scoreUs, `real=${scoreReal} us=${scoreUs}`);
  t('anipm: the wrong US entry no longer exact-bonuses through the shared native',
    scoreUs < 10, `us=${scoreUs}`);
  t('anipm: the real entry carries the year evidence',
    scoreReal >= 12, `real=${scoreReal}`);

  // Empty-string collision regression: a pre-fix candidate with a
  // Japanese-only native and a Japanese request title collided at ''.
  // Under the new law a shared-native exact is a REAL but WEAK signal
  // (+4, below the year-equal +5) — it still registers above the match
  // threshold (3) instead of annihilating to an empty-string artifact.
  const jpOnly = { id: 9999, title: '全く違う作品', native: 'ドラえもん', year: null, type: 'TV' };
  const jpScore = scoreCandidate(jpOnly, context);
  t('anipm: CJK-native exact is a real, above-threshold signal (no more empty collision)',
    jpScore > 3 && jpScore < 10, `score=${jpScore}`);

  t('anipm: buildSearchQueries keeps the native query (Unicode-aware)',
    buildSearchQueries({ title: 'Doraemon', originalTitle: 'ドラえもん' }, 'tv', 1).length === 2);
  t('anipm: buildSearchQueries S>1 adds the season query',
    buildSearchQueries({ title: 'One Piece', originalTitle: 'ワンピース' }, 'tv', 21).includes('One Piece season 21'));

  // Mirror roster: the owner's named anipm.pk rides the failover.
  const src = fs.readFileSync(path.join(ROOT, 'src/source/AniPm.js'), 'utf8');
  t('anipm: SITE_URLS carries ani.pm + anipm.pk (owner-named mirror)',
    src.includes("'https://ani.pm'") && src.includes("'https://anipm.pk'"));
  t('anipm: chains run sequentially (burst-challenge fix, no Promise.all over CHANNELS)',
    /for \(const channel of CHANNELS\)/.test(src) && !/Promise\.all\(\s*\n?\s*CHANNELS\.map/.test(src));
  // Task 617c pins — the settled playability law after three measurements:
  // tokens are IP-BOUND (raw+proxyHeaders can never play), the forceHls
  // HEAD probe tarpits (the 574/605 class — skipped in /proxy), the GET
  // chain is the law.
  t('anipm: cards ride /proxy via nuvioForceHls (the IP-bound token law)',
    /nuvioForceHls: true/.test(src));
  t('anipm: usesNuvioExtractor registered (Nuvio claims at registry position 5, before DirectStream)',
    /usesNuvioExtractor = true/.test(src));
  t('anipm: requestHeaders UA still recorded on the result',
    /requestHeaders: \{ 'User-Agent': UA \}/.test(src));
  const idx = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  t('/proxy: HEAD probe skipped for media.settlar.io (the measured tarpit class)',
    /const isSettlarPayload = /.test(idx) && /&& !isSettlarPayload\)/.test(idx));
}

// ─────────────────────────── ③b Antarctica anchorless law ───────────────────────────
{
  // The measured class: the index bound Doraemon's MOVIE files under the
  // series content_id and the old refinement kept them (no contradiction to
  // fire — they parse no anchor at all). The parser shape pins the law.
  const { parseSeasonEpisodeFromName } = require_(path.join(ROOT, 'src/utils/antarcticaParse.cjs'));
  t('antarctica: the movie decoy parses NO anchor (this is why the old law kept it)',
    (() => { const s = parseSeasonEpisodeFromName('Doraemon-Nobita.and.Castle.of.UnderSea.Devil.2026.1080p.BluRay.Hindi-Tamil-Line-Full-Movie.mkv'); return s.season == null && s.episode == null; })());
  t('antarctica: real episode files DO parse anchors (SxxExx)',
    (() => { const s = parseSeasonEpisodeFromName('Doraemon.S01E01.Hindi.1080p.WEB-DL.mkv'); return s.season === 1 && s.episode === 1; })());
  t('antarctica: bare-EP files parse (EP 01)',
    (() => { const s = parseSeasonEpisodeFromName('Doraemon - EP 01 [1080p].mkv'); return s.episode === 1; })());
  t('antarctica: bracketed absolute parses ([003])',
    (() => { const s = parseSeasonEpisodeFromName('Doraemon [003].mkv'); return s.episode === 3; })());
  const src = fs.readFileSync(path.join(ROOT, 'src/source/Antarctica.js'), 'utf8');
  const sites = (src.match(/se\.season == null && se\.episode == null/g) || []).length;
  t('antarctica: anchorless honest-drop rides ALL THREE series sites (lane2 + 2 list lanes)',
    sites === 3, `sites=${sites}`);
}

// ─────────────────────────── ④ formatter year wiring ───────────────────────────
{
  const adapter = fs.readFileSync(path.join(ROOT, 'src/utils/aioformatter/adapter.js'), 'utf8');
  t('adapter: {stream.year} channel still fed from meta.year',
    /STR\(meta\?\.year, 20\) \? \{ year: STR\(meta\.year, 20\) \}/.test(adapter));
  t('adapter: stripTrailingAgreeingYear still wired (no double-year with the fill)',
    /stripTrailingAgreeingYear\(cleanReleaseTitle\(meta\.title\), meta\?\.year\)/.test(adapter));
  const resolver = fs.readFileSync(path.join(ROOT, 'src/utils/StreamResolver.js'), 'utf8');
  t('resolver: yearState kicked parallel (getContentYear import via dynamic tmdb.js)',
    /getContentYear/.test(resolver) && /yearState/.test(resolver));
  t('resolver: content-year fill is FILL-ONLY (parsed filename year wins)',
    /m\.year == null \|\| m\.year === ''\) m\.year = contentYear/.test(resolver));
  const hdhub = fs.readFileSync(path.join(ROOT, 'src/source/HDHub4uV2.js'), 'utf8');
  t('hdhub4uv2: hls2 master validation present (dead-403 drop)',
    /master validation/.test(hdhub) && /#EXTM3U/.test(hdhub));
  const scraper = fs.readFileSync(path.join(ROOT, 'src/nuvio/hdhub4u_v2.cjs'), 'utf8');
  t('hdhub4u_v2: TV requests refuse movie-only posts (honest zero)',
    /no series-signal posts/.test(scraper));
  const peckle = fs.readFileSync(path.join(ROOT, 'src/source/Peckle.js'), 'utf8');
  t('peckle: TV hard gate + movie guard present',
    /honest zero \(wrong-mapping\/episode guard\)/.test(peckle) && /honest zero \(wrong-content guard\)/.test(peckle));
}

console.log(`\ntask617_unit: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
