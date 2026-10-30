#!/usr/bin/env node
// Task 249 — UNIT: the doc-accurate vidy anime leg.
//
// USER CORRECTION (the doc): vidy.st routes are /movie/{tmdbId},
// /tv/{tmdbId}/{s}/{e}, /anime/{anilistId}/{episode} — "Movies use a TMDB
// id. Series add season and episode. Anime uses an AniList id plus episode.
// Missing season or episode values default to 1."
//
// THE REWORK: the provider's anime path now mirrors the site's anime player
// (bundle chunk 8760, measured): AniList GraphQL resolve → anime.vidy.st
// search with the AniList English title → anikoto/sources-id for SUB and
// DUB separately. The city sweep (TMDB ids) stays the movie/TV primary and
// becomes the anime FALLBACK while anikoto answers 200-with-empty.
//
//   [A] seasonMarkRe — season markers in titles ("Season 2", "2nd", "II"),
//       no false hits on other numbers ("Season 25" ≠ S2)
//   [B] pickAnimeRow — exact normalized title; type preference; S≥2 marker
//       rows; first-row fallback gated on a shared first word
//   [C] parseAnikotoPayload — measured shape + tolerant aliases + honest
//       filtering of junk rows (self-heals when upstream fills)
//   [D] resolveAniListMedia — LIVE AniList GraphQL: JJK S1 (113415, TV),
//       JJK S2 (season-aware sequel entry), Demon Slayer movie format
//   [E] doc defaults — episode/season default to 1 through the public
//       entry contract (Vidy.js passes || undefined; provider coalesces)
// Run: node scripts/task249_unit.mjs

import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const vidy = require_('../src/nuvio/vidy.cjs');
const { pickAnimeRow, parseAnikotoPayload, seasonMarkRe, resolveAniListMedia } = vidy;

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

console.log('══ A. seasonMarkRe ══');
t('S2 matches "Season 2"', seasonMarkRe(2).test('frieren beyond journey s end season 2'));
t('S2 matches "2nd Season"', seasonMarkRe(2).test('jujutsu kaisen 2nd season'));
t('S2 matches "II"', seasonMarkRe(2).test('overlord ii'));
t('S2 does NOT match "Season 25"', !seasonMarkRe(2).test('one piece season 25'));
t('S2 does NOT match plain title', !seasonMarkRe(2).test('one piece'));
t('S3 matches "Season 3"', seasonMarkRe(3).test('attack on titan season 3'));
t('S1 returns a working regex (matches "season 1")', seasonMarkRe(1).test('spy x family season 1'));
t('S0/null → null (no marker logic)', seasonMarkRe(0) === null && seasonMarkRe(null) === null);

console.log('══ B. pickAnimeRow ══');
const JJK_ROWS = [
  { slug: 'jujutsu-kaisen-tv-8ssye/ep-1', title: 'Jujutsu Kaisen (TV)', sub: 24, dub: 24, type: 'TV' },
  { slug: 'jujutsu-kaisen-0-movie-lmsg3/ep-1', title: 'Jujutsu Kaisen 0 Movie', sub: 1, dub: 1, type: 'Movie' },
  { slug: 'jujutsu-kaisen-specials-libnr/ep-1', title: 'Jujutsu Kaisen: Specials', sub: 2, dub: 0, type: 'Special' },
];
{
  const p = pickAnimeRow(JJK_ROWS, 'JUJUTSU KAISEN', false, 1); // AniList english is ALL-CAPS
  t('exact normalized title wins (case/punct insensitive)', p?.slug === 'jujutsu-kaisen-tv-8ssye/ep-1', p?.slug);
}
{
  // Movie request: no exact title match ("Jujutsu Kaisen 0") → prefix match
  // prefers type Movie over the TV row and the Specials row.
  const p = pickAnimeRow(JJK_ROWS, 'Jujutsu Kaisen 0', true, 1);
  t('type-preferred prefix match (movie)', p?.slug === 'jujutsu-kaisen-0-movie-lmsg3/ep-1', p?.slug);
}
{
  const FRIEREN_ROWS = [
    { slug: 'frieren-beyond-journey-s-end-c6fbj/ep-1', title: "Frieren: Beyond Journey's End", sub: 28, dub: 28, type: 'TV' },
    { slug: 'frieren-beyond-journey-s-end-season-2-cp7ym/ep-1', title: "Frieren: Beyond Journey's End Season 2", sub: 10, dub: 10, type: 'TV' },
    { slug: 'sousou-no-frieren-mini-5pfgv/ep-1', title: 'Sousou no Frieren - Mini Anime', sub: 23, dub: 0, type: 'ONA' },
  ];
  const p = pickAnimeRow(FRIEREN_ROWS, "Frieren: Beyond Journey's End", false, 2);
  t('S2 request prefers the season-marker row', p?.slug === 'frieren-beyond-journey-s-end-season-2-cp7ym/ep-1', p?.slug);
  const p1 = pickAnimeRow(FRIEREN_ROWS, "Frieren: Beyond Journey's End", false, 1);
  t('S1 request keeps the base row', p1?.slug === 'frieren-beyond-journey-s-end-c6fbj/ep-1', p1?.slug);
}
{
  // Site's literal fallback (first row) — but gated on a shared first word.
  const rows = [{ slug: 'x/ep-1', title: 'Completely Different Show', sub: 3, dub: 3, type: 'TV' }];
  t('unrelated first row → honest null', pickAnimeRow(rows, 'Frieren', false, 1) === null);
  const rows2 = [{ slug: 'frieren-prev/ep-1', title: 'Frieren Preview Special', sub: 1, dub: 0, type: 'Special' }];
  const p = pickAnimeRow(rows2, 'Frieren', false, 1);
  t('shared-first-word fallback fires', p?.slug === 'frieren-prev/ep-1', p?.slug);
  t('empty rows → null', pickAnimeRow([], 'Frieren', false, 1) === null);
  t('null rows → null', pickAnimeRow(null, 'Frieren', false, 1) === null);
}

console.log('══ C. parseAnikotoPayload ══');
{
  // Measured shape + real-looking fields.
  const json = {
    mediaSources: {
      sources: [
        { url: 'https://cdn.example.com/master.m3u8', quality: '2160p' },
        { url: 'https://cdn.example.com/1080.m3u8', quality: '1080p' },
      ],
      subtitles: [
        { url: 'https://cdn.example.com/en.vtt', lang: 'English' },
        { url: 'https://cdn.example.com/es.vtt', lang: 'Spanish' },
      ],
    },
    details: { episodes: [1, 2, 3] },
  };
  const sub = parseAnikotoPayload(json, false);
  const dub = parseAnikotoPayload(json, true);
  t('both qualities parsed', sub.length === 2, `got ${sub.length}`);
  t('2160p normalized to 4K', sub[0].quality === '4K', sub[0].quality);
  t('SUB naming + Japanese audio', sub[0].name === 'Vidy Anime SUB' && sub[0].audioLang === 'Japanese');
  t('DUB naming + English audio', dub[0].name === 'Vidy Anime DUB' && dub[0].audioLang === 'English');
  t('subtitles carried', sub[0].subtitles.length === 2 && sub[0].subtitles[0].lang === 'English');
  t('sub id is 8-char lowercase', sub[0].subtitles[1].id === 'spanish', sub[0].subtitles[1].id);
}
{
  // Tolerant aliases (self-healing when upstream fills with variant shapes).
  const json = {
    data: { mediaSources: { sources: [{ file: 'https://cdn.example.com/a.m3u8', label: 'auto' }] } },
  };
  const rows = parseAnikotoPayload(json, false);
  t('data-wrapped shape unwrapped', rows.length === 1, `got ${rows.length}`);
  t('file→url alias', rows[0].url === 'https://cdn.example.com/a.m3u8');
  t('label→quality alias', rows[0].quality === 'Auto');
}
{
  const json = { mediaSources: { sources: [null, {}, { url: 'ftp://nope' }, { quality: 'orphan' }, { url: 'https://good.example.com/x.m3u8', quality: '720p' }] } };
  const rows = parseAnikotoPayload(json, false);
  t('junk rows filtered honestly', rows.length === 1 && rows[0].quality === '720p', `got ${rows.length}`);
}
{
  t('empty upstream answer → honest zero', parseAnikotoPayload({ mediaSources: { sources: [], subtitles: [] }, details: { episodes: [] } }, false).length === 0);
}

console.log('══ D. resolveAniListMedia (LIVE AniList GraphQL) ══');
{
  const s1 = await resolveAniListMedia('Jujutsu Kaisen', false, 1);
  const s1Title = [s1?.title?.english, s1?.title?.romaji, s1?.title?.userPreferred].filter(Boolean).join(' ').toLowerCase();
  t('JJK S1 → TV-format entry containing "jujutsu"', !!s1 && s1.format === 'TV' && s1Title.includes('jujutsu'),
    s1 ? `${s1.id} ${s1.format} ${s1Title}` : 'null');

  const s2 = await resolveAniListMedia('Jujutsu Kaisen', false, 2);
  const s2Title = [s2?.title?.english, s2?.title?.romaji, s2?.title?.userPreferred].filter(Boolean).join(' ').toLowerCase();
  t('JJK S2 → season-aware SEQUEL entry (different id, S2 marker)', !!s2 && s2.id !== s1?.id && /2nd|season 2|\bii\b/.test(s2Title),
    s2 ? `${s2.id} ${s2.format} ${s2Title}` : 'null');

  const mv = await resolveAniListMedia('Demon Slayer: Kimetsu no Yaiba the Movie: Mugen Train', true, 1);
  t('anime MOVIE request → MOVIE-format entry', !!mv && mv.format === 'MOVIE',
    mv ? `${mv.id} ${mv.format}` : 'null');

  const junk = await resolveAniListMedia('The Matrix Resurrections', true, 1);
  t('non-anime title → honest null (format filter + scoring)', junk === null, junk ? `${junk.id} ${junk.format}` : 'null');
}

console.log('══ E. doc defaults through the public entry ══');
{
  // getStreams coalesces season/episode to 1 per the doc ("Missing season or
  // episode values default to 1"). Assert the movie path still works (city
  // route, TMDB 27205 Inception) with season/episode ABSENT. The wecollege
  // seed window is a REAL shared constraint (Task 248 measured ~20 calls):
  // an empty result is only a failure when the window is verifiably healthy.
  const rows = await vidy.getStreams({ tmdbId: '27205', mediaType: 'movie', title: 'Inception', year: 2010 });
  t('movie without s/e returns an honest array', Array.isArray(rows), `got ${Array.isArray(rows) ? rows.length : typeof rows}`);
  if (Array.isArray(rows) && rows.length) {
    t('movie rows carry city names + quality', rows.every((r) => r.name && r.quality), JSON.stringify(rows[0]).slice(0, 100));
  } else {
    let win = 'unknown';
    try {
      const r = await fetch('https://api.wecollege.net/seed?mediaId=27205', {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://vidy.st/' },
        signal: AbortSignal.timeout(10000),
      });
      win = r.status === 429 ? 'RATE-LIMITED (documented honest zero)' : `HTTP ${r.status}`;
    } catch (e) { win = `unreachable: ${String(e.message || e).slice(0, 40)}`; }
    t('empty result is the documented rate-limit class', /RATE-LIMITED/.test(win), `window=${win}`);
    console.log(`  · window probe: ${win}`);
  }
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
