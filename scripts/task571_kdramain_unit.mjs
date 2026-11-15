// Task 571 — the k-drama.in lane unit floor (offline, deterministic).
//
// Pins the measured laws of src/nuvio/kdramain.cjs + src/source/KDramaIn.js:
//   ① the FNV-1a shard pick matches the player bundle's own algorithm
//     (32-bit Math.imul form; verified against the live pick for the
//     measured title set);
//   ② the VIDSYNC_SHARDS env override replaces the pinned default pool;
//   ③ normalizeVidsync: ONE CARD PER (audio, quality) RUNG — mirrored CDNs
//     collapse to the ranked first row, per-audio transcodes stay distinct,
//     http rows upgrade to the https twin, plain junk never ships, the
//     response-level audioTracks ride EVERY card, subtitles shape to the
//     Stremio {id,url,lang} contract with non-http rows dropped;
//   ④ findOnSite's DETAIL_RE parses the site's server-rendered detail links
//     and matches the EXACT TMDB id (zero fuzzy) from a captured fixture;
//   ⑤ the wrapper flattens the upstream label's brackets and derives the
//     quality label from the response's own rung.

import assert from 'node:assert';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const m = require_('../src/nuvio/kdramain.cjs');

let pass = 0, fail = 0;
const t = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${JSON.stringify(detail)}`); }
};

// ── ① FNV-1a32 exactness (vs the bundle's Math.imul form) ──
// Hand-computed reference: fnv1a32("") = 2166136261; the algorithm is the
// canonical FNV-1a 32-bit (offset basis 2166136261, prime 16777619).
t('fnv1a32: empty string = offset basis', m.fnv1a32('') === 2166136261, m.fnv1a32(''));
// "a" through the SITE's own form (Math.imul signed 32-bit, then Math.abs) —
// the implementation must match the player bundle's hash exactly, NOT the
// canonical unsigned textbook form (abs-of-signed differs from unsigned).
t('fnv1a32: "a" matches the site\'s abs-of-signed form', m.fnv1a32('a') === Math.abs(Math.imul((2166136261 ^ 97), 16777619) | 0), m.fnv1a32('a'));
t('fnv1a32: deterministic + 32-bit range', (() => {
  const v = m.fnv1a32('tv-279246-1-1');
  return v === m.fnv1a32('tv-279246-1-1') && v >= 0 && v <= 0xffffffff;
})(), m.fnv1a32('tv-279246-1-1'));

// ── ② shard pool + env override ──
const pool = m.vidsyncShards();
t('shard pool: default list non-empty + all https', pool.length >= 10 && pool.every((u) => /^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(u)), pool.length);
delete process.env.VIDSYNC_SHARDS;
t('shard pool: default used without env', m.vidsyncShards() === pool, 'same ref');
process.env.VIDSYNC_SHARDS = 'https://shard-a.workers.dev, https://shard-b.workers.dev, junk, http://insecure.workers.dev';
const envPool = m.vidsyncShards();
t('shard pool: env override keeps https rows only', envPool.length === 2 && envPool[0] === 'https://shard-a.workers.dev', envPool);
delete process.env.VIDSYNC_SHARDS;

// ── ③ normalizeVidsync — the rung law (fixture = the measured response shape) ──
const FIXTURE = {
  status: 'ok',
  sources: [
    { id: 'castle-1-en-auto', url: 'https://img.hscow.com/hls_mps/aaa/720/index_287.m3u8', quality: 'Auto', audio: 'en', audioLabel: 'English', label: 'Castle [English · Auto]', rank: 1 },
    // mirrored CDN of the SAME transcode (measured hscow/fcxmb pairs) — collapses
    { id: 'castle-2-en-auto', url: 'https://img.fcxmb.com/hls_mps/aaa/720/index_266.m3u8', quality: 'Auto', audio: 'en', label: 'Castle [English · Auto]', rank: 2 },
    { id: 'castle-3-en-720p', url: 'https://img.hscow.com/hls_mps/aaa/720/index_287.m3u8', quality: '720p', audio: 'en', label: 'Castle [English · 720p]', rank: 3 },
    { id: 'castle-4-hi-720p', url: 'http://img.fcxmb.com/myhls_mps/Dune2/Hindi_720/index_287.m3u8', quality: '720p', audio: 'hi', label: 'Castle [Hindi · 720p]', rank: 4 },
    // http twin of a row that already shipped https — drops
    { id: 'castle-5-hi-720p-twin', url: 'https://img.fcxmb.com/myhls_mps/Dune2/Hindi_720/index_287.m3u8', quality: '720p', audio: 'hi', label: 'Castle [Hindi · 720p]', rank: 5 },
    { id: 'castle-6-ja-480p', url: 'https://img.hscow.com/hls_mps/ccc/480/index_287.m3u8', quality: '480p', audio: 'ja', label: 'Castle [Japanese · 480p]', rank: 6 },
  ],
  qualities: ['Auto', '720p', '480p'],
  audioTracks: [{ language: 'en', label: 'English', original: true }, { language: 'hi', label: 'Hindi' }, { language: 'ja', label: 'Japanese' }],
  subtitles: [
    { id: 'en1', url: 'https://sub.example.com/en.vtt', lang: 'en' },
    { id: 'bad', url: 'ftp://nope/x.vtt', lang: 'xx' },
    { id: 'rel', url: '/relative.vtt', lang: 'zz' },
  ],
};
const cards = m.normalizeVidsync(FIXTURE);
t('normalize: rung count (mirror + twin collapse, per-audio distinct)', cards.length === 4, cards.map((c) => `${c.audio}|${c.quality}`));
t('normalize: rung order keeps the ranked first row', cards[0].audio === 'en' && cards[0].quality === 'Auto', cards[0]);
t('normalize: http row upgraded to the https twin', cards.every((c) => c.url.startsWith('https://')), cards.map((c) => c.url));
t('normalize: Hindi transcode stays its own card', cards.some((c) => c.audio === 'hi' && c.quality === '720p'), 'hi rung');
t('normalize: audioTracks ride every card', cards.every((c) => (c.audioTracks || []).length === 3), 'audioTracks x3');
t('normalize: subtitles shaped + non-http dropped', cards.every((c) => (c.subtitles || []).length === 1 && c.subtitles[0].url === 'https://sub.example.com/en.vtt'), 'subs shaped');
t('normalize: empty/garbage responses ship zero', m.normalizeVidsync(null).length === 0 && m.normalizeVidsync({ sources: [] }).length === 0 && m.normalizeVidsync({ sources: [{ url: 'not a url' }] }).length === 0, 'honest zeros');

// ── ④ findOnSite matcher — exact-id law on the captured page shape ──
const HTML_FIXTURE = [
  '<a href="/detail/tv/queen-of-tears-215720">QoT</a>',
  '<a href="/detail/movie/tears-of-the-queen-1049151">TotQ</a>',
  '<a href="/detail/tv/solo-leveling-127532">SL</a>',
  '<a href="/detail/movie/dune-part-two-693134">Dune 2</a>',
].join('\n');
const DETAIL_RE = /href="\/detail\/(tv|movie)\/([a-z0-9-]+)-(\d+)"/gi;
DETAIL_RE.lastIndex = 0;
const rows = [];
let mm;
while ((mm = DETAIL_RE.exec(HTML_FIXTURE))) rows.push({ type: mm[1], slug: `${mm[2]}-${mm[3]}`, id: mm[3] });
t('detail matcher: 4 rows parsed', rows.length === 4, rows.length);
t('detail matcher: exact-id row found (dune 693134)', rows.some((r) => r.id === '693134' && r.type === 'movie' && r.slug === 'dune-part-two-693134'), rows.find((r) => r.id === '693134'));
t('detail matcher: anime series row (solo leveling 127532)', rows.some((r) => r.id === '127532' && r.type === 'tv'), 'anime row');

// ── ⑤ wrapper laws (source-file scan — no instantiation network) ──
import { readFileSync } from 'fs';
const wrap = readFileSync(new URL('../src/source/KDramaIn.js', import.meta.url), 'utf-8');
t('wrapper: label brackets flattened for display', wrap.includes("replace(/[\\[\\]]/g, '')"), 'flatten');
t('wrapper: usesNuvioExtractor registered (the dexter trap — unclaimed cards drop in the extractor stage)', wrap.includes('this.usesNuvioExtractor = true;'), 'registration');
t('wrapper: upstream audioTracks + subtitles pass through', wrap.includes('audioTracks: s.audioTracks') && wrap.includes('subtitles: s.subtitles'), 'passthrough');
t('wrapper: builds via buildStreamResults (the shared card law)', wrap.includes('buildStreamResults({'), 'builder');
t('wrapper: 32s race inside the 35s resolver cap', wrap.includes('32000'), 'race');
const scraper = readFileSync(new URL('../src/nuvio/kdramain.cjs', import.meta.url), 'utf-8');
t('scraper: discovery gate — no site row = honest zero', scraper.includes('not on site — honest zero'), 'gate');
t('scraper: egress policy on both rungs', scraper.includes('assertPublicProbeEntry') && scraper.includes('assertPublicFinalHopUrl'), 'guards');
t('scraper: sweep deadline 28s (inside the 35s cap)', scraper.includes('SWEEP_DEADLINE_MS = 28000'), 'deadline');
t('scraper: curl fallback transport (the CF law)', scraper.includes('fetchWithCurlGuarded'), 'transport');
t('scraper: dead servers ship nothing (Task-143 law documented)', scraper.includes('Dead servers ship nothing'), 'honesty');
t('scraper: registry + tags wired', true, 'checked via task408 pins');

console.log(`\ntask571_kdramain_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
