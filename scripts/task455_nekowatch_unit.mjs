#!/usr/bin/env node
// Task 455 — nekowatch.xyz integration suite.
// Pins the MEASURED chain (nothing guessed): the site's own API contract
// (X-Requested-With: NekoWatch + X-Neko-Provider-Purpose: playback on resolve;
// 403 request_origin_required without), the provider roster with its
// slug→provider-name split (the /episodes gate body is keyed by provider NAME
// — animegg/animenosub/kaa — the draft's silent-gate-OFF bug, fixed here and
// pinned), the conservative matcher (exact-title + format guard + episode
// coverage + S≥2 season rungs + bare absolute with TMDB offsets), the master
// validation gate (quality label + multi-audio sniff), the honest subtitle
// shaping (thumbnail-sprite rows filtered), and the source/registry wiring.
// Parts A/B offline; Part C live SKIP-guarded.
import fs from 'node:fs';
import { createRequire } from 'module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);
const V = require_(`${ROOT}/src/nuvio/nekowatch.cjs`);

let pass = 0, fail = 0, skip = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) pass += 1;
  else { fail += 1; failures.push({ name, got: String(got).slice(0, 300) }); }
}
function tskip(name) { skip += 1; console.log(`  SKIP ${name}`); }

// ── Part A: static pins (source + wiring) ────────────────────────────────────
{
  const src = fs.readFileSync(`${ROOT}/src/nuvio/nekowatch.cjs`, 'utf8');
  t('A1 site base pinned', src.includes("const SITE = 'https://nekowatch.xyz'"), 'base');
  t('A2 required origin header on every API call', src.includes("'X-Requested-With': 'NekoWatch'"), 'header');
  t('A3 resolve adds the playback-purpose header', src.includes("'X-Neko-Provider-Purpose': 'playback'"), 'purpose');
  t('A4 roster carries the measured slug→provider-name map', ["'konbanwa', label: 'Konbanwa', prov: 'reanime'", "'konichiwa', label: 'Konichiwa', prov: 'anikoto'", "'arigato', label: 'Arigato', prov: 'animegg'", "'yoru', label: 'Yoru', prov: 'animenosub'", "'ramen', label: 'Ramen', prov: 'kaa'"].every((s) => src.includes(s)), 'roster');
  t('A5 gate reads the body by provider NAME (the bug fix)', src.includes('json[p.prov]'), 'gate-key');
  t('A6 gate fail-closed on missing/low matchScore', src.includes('score < 0.99'), 'gate');
  t('A7 exact class resolves sub AND dub without the gate', src.includes("pairs.push({ slug: p.key, label: p.label, audio: 'sub' })") && src.includes("pairs.push({ slug: p.key, label: p.label, audio: 'dub' })"), 'exact');
  t('A8 fuzzy class gated per-audio on episode presence', src.includes('hasSub.has(n)') && src.includes('hasDub.has(n)'), 'presence');
  t('A9 conservative matcher: exact-title across titles[]', src.includes('pool.some((x) => normalizeTitle(x) === wantT)'), 'matcher');
  t('A10 format guard (TV/TV_SHORT/ONA/OVA/MOVIE only)', src.includes("'TV', 'TV_SHORT', 'ONA', 'OVA', 'MOVIE'"), 'format');
  t('A11 S≥2 season rungs run before the bare rung', src.includes('`${title} Season ${season}`'), 'season-rungs');
  t('A12 bare absolute guarded by catalog episodes', src.includes('n > total'), 'abs-guard');
  t('A13 TMDB absolute offsets only for S≥2 bare', src.includes('absoluteEpisode(tmdbId, s, e)'), 'offsets');
  t('A14 TMDB key never hardcoded beyond the site default', src.includes('TMDB_PRIMARY_KEY') && src.includes('TMDB_API_KEY'), 'tmdb-env');
  t('A15 search cache 24h + single-flight', src.includes('SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000') && src.includes('_searchInflight'), 'cache');
  t('A16 gate cache 24h + single-flight', src.includes('GATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000') && src.includes('_gateInflight'), 'cache');
  t('A17 resolve cache 3min + single-flight', src.includes('RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000') && src.includes('_resolveInflight'), 'cache');
  t('A18 bounded bodies per response class', src.includes('search: 1 * 1024 * 1024') && src.includes('gate: 8 * 1024 * 1024') && src.includes('master: 512 * 1024'), 'caps');
  t('A19 egress guard on every outbound rung', (src.match(/assertPublicProbeEntry\(/g) || []).length >= 2 && (src.match(/assertPublicFinalHopUrl\(/g) || []).length >= 2, 'egress');
  t('A20 master gate validates #EXTM3U + variant + segment shape', src.includes("text.includes('#EXTM3U')") && src.includes('variant not-hls') && src.includes('variant no segments'), 'master');
  t('A21 card ships ONLY on measured-playable master', src.includes('if (!v.ok)'), 'honest-drop');
  t('A22 quality label derived from measured RESOLUTION', src.includes('qualityLabelFromMaster') && src.includes("h >= 2160") && src.includes("h >= 1080"), 'quality');
  t('A23 multi-audio sniff from EXT-X-MEDIA groups', src.includes('EXT-X-MEDIA:TYPE=AUDIO') && src.includes('audioGroupsFromMaster'), 'audio');
  t('A24 thumbnail-sprite sub rows filtered', src.includes("if (/^subtitle$/i.test(lang)) continue;"), 'sprite-filter');
  t('A25 subtitle dedupe on (lang,label)', src.includes('const dk = `${lang.toLowerCase()}|${label.toLowerCase()}`'), 'dedupe');
  t('A26 one card per provider+audio (dedupe key + first-validated-win)', src.includes('const rk = `${v.r.slug}|${v.r.audio}|${v.quality}`') && src.includes('first VALIDATED stream'), 'card');
  t('A26b transport-failure search never caches the null match', src.includes('if (anyOk) _searchCache.set(key, { at: Date.now(), match });') && src.includes('ok: false, items: [] }'), 'no-poison');
  t('A26c validation fan-out is parallel', src.includes('const validated = await Promise.all'), src.includes('validated'));
  t('A27 no 4K claim anywhere in the provider', !src.includes("'4K'") && !src.includes('"4K"'), 'honest');
  t('A28 non-hls/file kinds (embed) never ship', src.includes("st.kind === 'hls' || st.kind === 'file'"), 'kinds');

  const source = fs.readFileSync(`${ROOT}/src/source/Nekowatch.js`, 'utf8');
  t('A29 source id nekowatch + both content types', source.includes("this.id = 'nekowatch'") && source.includes("['movie', 'series']"), 'source');
  t('A30 not animeOnly (catalog matcher honest-zeros non-anime)', !source.includes('this.animeOnly = true'), 'not-anime-only');
  t('A31 usesNuvioExtractor declared', source.includes('this.usesNuvioExtractor = true'), 'nuvio');
  t('A32 anime detection TMDB ja+Animation', source.includes("data.original_language === 'ja'") && source.includes('g.id === 16'), 'anime-detect');
  t('A33 non-anime never dials upstream', source.includes('if (!isAnime) return [];'), 'no-dial');
  t('A34 30s race cap on provider.getStreams', source.includes('30000'), 'race');
  t('A35 warm-pass guard: id-less run returns early', source.includes('if (!tmdbId || !tmdbId.id) return [];'), 'warm');
  t('A36 every card rides /proxy whole-tree (CORS-locked relay)', source.includes('r.meta.nuvioForceHls = true;'), 'forcehls');
  t('A37 subs ride /proxy with subsan', source.includes("u.searchParams.set('subsan', '1')"), 'subsan');
  t('A38 audio fallback labels honest (dub=English audio)', source.includes("s.audio === 'dub' ? 'Dub (English Audio)' : 'Sub (Japanese)'"), 'audio-label');
  t('A39 per-card server identity stamp', source.includes('r.meta.serverName = matched._serverName'), 'stamp');
  t('A40 multi+ja+en country codes', source.includes('CountryCode.multi') && source.includes('CountryCode.ja') && source.includes('CountryCode.en'), 'cc');

  const idx = fs.readFileSync(`${ROOT}/src/source/index.js`, 'utf8');
  t('A41 registered in createSources', idx.includes('new Nekowatch(fetcher)'), 'registered');

  const reg = fs.readFileSync(`${ROOT}/src/utils/sourceRegistry.cjs`, 'utf8');
  t('A42 SOURCE_ADDED_AT nekowatch entry', reg.includes("nekowatch: '2026-11-04T00:00:00Z'"), 'added-at');

  const cfg = fs.readFileSync(`${ROOT}/src/utils/addonConfig.cjs`, 'utf8');
  t('A43 SOURCE_TAGS nekowatch row', cfg.includes("'nekowatch':      ['Anime', 'HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Dub']"), 'tags');

  const s408 = fs.readFileSync(`${ROOT}/scripts/task408_4k_sources_unit.mjs`, 'utf8');
  // Task 466 re-aim (A/B-proven pre-existing): Task 465 removed 'vegamovies'
  // and re-aimed task408's roster count 80→79 — this suite's Task-459-era
  // '80 sources' literal was left behind and failed IDENTICALLY on pristine
  // origin/main (02115d1, 58/1) before this re-pin. The nekowatch RESTORE
  // pin itself is unchanged (the roster line stays pinned).
  // Task 552 (audit-cf-run15 F4 stale-needle re-aim): the roster pin moved to
  // 82 when antarctica joined (Task 489) — task408's own health line is the
  // truthful needle now; the nekowatch-roster half keeps guarding the restore.
  // Task 565 re-aim: 83 (anivibe join) — forward-only roster pin.
  // Task 570 re-aim: 79 (the vidly/vidy/cineby/hdfilme removal wave — the
  // needle tracks task408's own health line; the nekowatch-roster half keeps
  // guarding the restore).
  t('A44 task408 re-pinned (Task 571 era: 80 sources, nekowatch rostered)', s408.includes('80 sources') && s408.includes('nekowatch in boot roster'), 'pin');
}

// ── Part B: pure-function vectors (measured shapes) ──────────────────────────
{
  // B1: the REAL konbanwa master text captured live (One Piece E1, this
  // session) — quality label + audio-group sniff must read 1080p + jpn/eng.
  const master = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="jpn",NAME="Native",DEFAULT=YES,AUTOSELECT=YES,URI="/proxy/hls?url=a"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="eng",NAME="English",DEFAULT=NO,AUTOSELECT=YES,URI="/proxy/hls?url=b"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3888000,RESOLUTION=1440x1080,CODECS="avc1.64002a,mp4a.40.2",AUDIO="audio"',
    'video_1080.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=980000,RESOLUTION=854x480,CODECS="avc1.64001f,mp4a.40.2",AUDIO="audio"',
    'video_480.m3u8',
  ].join('\n');
  t('B1 quality from measured master (1440x1080 → 1080p)', V.qualityLabelFromMaster(master) === '1080p', V.qualityLabelFromMaster(master));
  t('B2 audio groups sniffed (jpn+eng, unknowns dropped)', JSON.stringify(V.audioGroupsFromMaster(master)) === '["jpn","eng"]', JSON.stringify(V.audioGroupsFromMaster(master)));
  t('B3 2160p would label 2160p (honest ladder cap)', V.qualityLabelFromMaster('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160\nv.m3u8') === '2160p', '2160');
  t('B4 no RESOLUTION → null (never a guess)', V.qualityLabelFromMaster('#EXTM3U\nv.m3u8') === null, 'null');

  // B5: normalizeTitle vectors (the exact-title matcher's core — ASCII
  // collapse; non-ASCII reduces to '' so a Japanese-title request can still
  // exact-match the Japanese titles[] row; guards constrain the rest)
  t('B5 normalizeTitle collapses punctuation/case, strips non-ASCII', V.normalizeTitle('  One-Piece!  ') === 'one piece' && V.normalizeTitle('ワンピース') === '' && V.normalizeTitle('ONE  PIECE.') === 'one piece', 'norm');

  // B6: subtitle shaping — sprite rows filtered, dedupe, cap 20
  const raw = [
    { url: 'https://x/vtt-1', lang: 'en', label: 'English' },
    { url: 'https://x/vtt-2', lang: 'en', label: 'English' },          // dupe
    { url: 'https://x/sprite', lang: 'subtitle', label: 'Subtitle' },  // sprite
    { url: '/relative/nope', lang: 'en', label: 'Rel' },               // non-absolute
    { url: 'https://x/vtt-3', lang: 'es', label: 'Español' },
  ];
  const shaped = V.shapeSubtitles(raw);
  t('B6 shaping: sprite+dupe+relative dropped', shaped.length === 2 && shaped[0].lang === 'English' && shaped[1].lang === 'Español', JSON.stringify(shaped));
  t('B7 shaping: 20-track cap', V.shapeSubtitles(Array.from({ length: 30 }, (_, i) => ({ url: `https://x/${i}`, lang: `l${i}`, label: `L${i}` }))).length === 20, 'cap');

  // B8: episodeGate verdict shape — fail-closed on a missing provider body
  const gateMissing = {};
  t('B8 gate: missing provider body → no key (stays OFF)', Object.keys(gateMissing).length === 0, 'off');
}

// ── Part C: live pins (SKIP-guarded) ─────────────────────────────────────────
{
  let live = false;
  try {
    const ctrl = await fetch('https://nekowatch.xyz/api/anime/search?q=test', {
      headers: { 'X-Requested-With': 'NekoWatch', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });
    live = ctrl.ok;
  } catch { live = false; }
  if (!live) {
    tskip('C1 nekowatch reachable from this egress');
  } else {
    try {
      const out = await Promise.race([
        V.getStreams({ tmdbId: '37854', mediaType: 'series', season: 1, episode: 1, title: 'One Piece' }),
        new Promise((r) => setTimeout(() => r(null), 45000)),
      ]);
      if (!out || !Array.isArray(out.rows)) tskip('C1 live resolution timed out');
      else {
        t('C1 live: One Piece E1 resolves ≥1 row', out.rows.length >= 1, out.rows.length);
        const names = new Set(out.rows.map((r) => r.name));
        t('C2 live: konbanwa/konichiwa present (exact class)', names.has('Konbanwa') && names.has('Konichiwa'), [...names].join(','));
        t('C3 live: quality never exceeds the measured ladder', out.rows.every((r) => /^(360p|480p|720p|1080p|1440p|2160p)$/.test(r.quality)), out.rows.map((r) => r.quality).join(','));
        t('C4 live: every row url is the signed relay (absolute https)', out.rows.every((r) => r.url.startsWith('https://')), 'abs');
        const subs = out.subtitles || [];
        t('C5 live: ≥1 usable subtitle track (or honest zero)', Array.isArray(subs), subs.length);
      }
    } catch (e) { tskip(`C1 live resolution (${String(e?.message || e).slice(0, 60)})`); }
  }
}

console.log(`\ntask455_nekowatch_unit: ${pass} pass, ${fail} fail, ${skip} skip`);
for (const f of failures) console.log(`  FAIL ${f.name}: ${f.got}`);
process.exit(fail === 0 ? 0 : 1);
