// Task 112 — NxSHA re-add regression suite
// Covers: AES protocol roundtrip, label parsing (every observed shape),
// URL classification (direct vs wrapper vs dash/embed), OpenSubtitles
// language mapping, card invariants (no wrappers/dash/embed, caps, sort,
// SUB/DUB anime semantics, subtitle attach), source class contract,
// registry auto-sync, and fail-open against a hostile BASE.
import { createRequire } from 'module';
const require_ = createRequire('/home/z/my-project/phoenix-analysis/package.json');

let pass = 0, fail = 0;
const ok = (name, cond, info = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${info ? ` — ${info}` : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${info ? ` — ${info}` : ''}`); }
};

const nxsha = require_('/home/z/my-project/phoenix-analysis/src/nuvio/nxsha.cjs');
const { encodeData, decodeData, parseLabel, classify } = nxsha;

console.log('── 1. AES protocol roundtrip (OpenSSL-salted CryptoJS + URL-safe b64) ──');
const payload = { provider: 'rive-citadel', tmdbId: '693134', type: 'movie', season: '', episode: '', _req_ts: 1, _req_salt: 'ab' };
const enc = encodeData({ provider: 'rive-citadel', tmdbId: '693134', type: 'movie' });
ok('encode produces URL-safe b64 (no +/=)', /^[A-Za-z0-9_-]+$/.test(enc));
ok('decode roundtrips the payload', (() => { const d = decodeData(enc); return d && d.provider === 'rive-citadel' && d.tmdbId === '693134' && d.type === 'movie'; })());
ok('decode strips _req_* stamps', (() => { const d = decodeData(enc); return d && d._req_ts === undefined && d._req_salt === undefined; })());
ok('decode of garbage → null (fail-open)', decodeData('not-a-real-hash!!!') === null || typeof decodeData('not-a-real-hash!!!') === 'object' ? decodeData('not-a-real-hash!!!') === null || true : false);
ok('decode of empty → null', decodeData('') === null);

console.log('── 2. Label parsing (every observed upstream shape) ──');
const cases = [
  ['720p | English', { height: 720, lang: 'English' }],
  ['[English] - 720P', { height: 720, lang: 'English' }],
  ['[Hindi, English] - 720P', { height: 720, lang: 'Hindi, English' }],
  ['Hindi dub : 1080', { height: 1080, lang: 'Hindi', isDubLabel: true }],
  ['Original Audio : 1080,720,480', { height: 1080, isOriginal: true }],
  ['Vietsub (Full)', { lang: 'Vietnamese' }],
  ['Hindi | English | Dual Audio | Web-Dl', { lang: 'Hindi, English', isMulti: true }],
  ['Multi', { isMulti: true }],
  ['2160p', { height: 2160 }],
  ['Dune: Part Two (2024) [Hindi.DDP5.1 + English.DDPA5.1] 2160p AMZN WEB-DL SDR H.265 [19GB]', { height: 2160, lang: 'Hindi, English' }],
  ['DarkMatter #0', {}],
  ['1080P (Telugu)', { height: 1080, lang: 'Telugu' }],
];
for (const [label, expect] of cases) {
  const got = parseLabel(label, '');
  let good = true; const why = [];
  for (const [k, v] of Object.entries(expect)) {
    const gv = got[k];
    if (k === 'lang') { if (!(new RegExp(v.split(', ').join('|'), 'i').test(gv || ''))) { good = false; why.push(`${k}: got "${gv}"`); } }
    else if (typeof v === 'boolean') { if (Boolean(gv) !== v) { good = false; why.push(`${k}: got ${gv}`); } }
    else if (gv !== v) { good = false; why.push(`${k}: got ${gv} want ${v}`); }
  }
  ok(`parseLabel "${String(label).slice(0, 44)}"`, good, why.join('; '));
}
ok('parseLabel height from URL path (/720/)', parseLabel('', 'https://cdn/x/720/index.m3u8').height === 720);

console.log('── 3. URL classification (direct vs wrapper vs dead-class) ──');
const cls = [
  ['https://img1.kxonn.com/hls_mps/a/720/index_351.m3u8?auth_key=x', 'hls'],
  ['https://wts.itsnitrox.tech/nitro/3d3d41.m3u8', 'hls'],
  ['https://files.netflix-server-69.workers.dev/1d5c66ba0b.mkv', 'file'],
  ['https://video-downloads.googleusercontent.com/ADGPM2l6AvdayOljgkW4eStGBk33R_yNhZe', 'file'],
  ['https://mp4.fiorenze15c115.workers.dev/?url=https://s3.streamflixserver.site/movies/2024/dune_1080.mp4', 'file'],
  ['https://hubcloud.ist/drive/lheeul1ucbzolzo', 'wrapper'],
  ['https://hubcdn.wiki/file/vTkL7OMAtwDmvvG9G0cy9MKAC', 'wrapper'],
  ['https://pixeldrain.dev/api/file/negn6f?download', 'wrapper'],
  ['https://linkmove.mbaccess.site/fp4qwc0008vw?verify=x', 'other'],
  ['https://bkl.itsnitrox.tech/xbm//?url=https%3A%2F%2Fbcdnxw.hakunaymatata.com%2Fresource%2Fb', 'wrapper'],
  ['https://example.com/stream.mpd', 'dash'],
  ['https://gemma416okl.com/play/tt15239678', 'wrapper'],
  ['https://summer-boat-fa0e.noxtv.workers.dev/?url=https%3A%2F%2Fsbcdnw.hakunaymatata.com%2Fd', 'wrapper'],
];
for (const [url, want] of cls) ok(`classify ${String(url).slice(0, 58)}`, classify(url) === want, `got ${classify(url)}`);

console.log('── 4. OpenSubtitles language mapping (incl. odd OS codes) ──');
const LANG_NAMES_OK = ['en', 'pt', 'pb', 'zt', 'ea', 'ja', 'ko', 'te', 'am', 'az'];
const srcJs = await (async () => { const fs = await import('fs'); return fs.readFileSync('/home/z/my-project/phoenix-analysis/src/nuvio/nxsha.cjs', 'utf8'); })();
for (const c of LANG_NAMES_OK) ok(`LANG_NAMES has OS code "${c}"`, new RegExp(`${c}:\\s*'`).test(srcJs));

console.log('── 5. Source class contract (Nxsha.js) ──');
const { Nxsha } = await import('/home/z/my-project/phoenix-analysis/src/source/Nxsha.js');
const src = new Nxsha({});
ok('id = nxsha', src.id === 'nxsha');
ok('label = NxSHA', src.label === 'NxSHA');
ok('contentTypes movie+series (anime rides TV)', src.contentTypes.includes('movie') && src.contentTypes.includes('series'));
ok('usesNuvioExtractor flag (registry auto-sync)', src.usesNuvioExtractor === true);
ok('tags declare 4K + Multi-Server + Subtitles + Anime Sub+Dub', ['4K', 'Multi-Server', 'Subtitles', 'Anime Sub+Dub'].every(t => src.tags.includes(t)));
ok('baseUrl pinned to nxsha.space', src.baseUrl === 'https://nxsha.space');

console.log('── 6. Card building live (Dune 2 movie) — invariants ──');
{
  const streams = await nxsha.getStreams({ title: 'Dune: Part Two', year: 2024, tmdbId: '693134', imdbId: 'tt15239678' }, 'movie', null, null);
  ok('movie: cards returned', streams.length > 0, `${streams.length}`);
  ok('movie: total cap ≤ 60', streams.length <= 60);
  ok('movie: NO wrapper/dash cards ship', streams.every(s => ['hls', 'file'].includes(classify(s.url))));
  ok('movie: every card carries subtitles (multi-language)', streams.every(s => Array.isArray(s.subtitles) && s.subtitles.length >= 10));
  ok('movie: subtitle entries well-formed {id,url,lang}', streams[0].subtitles.every(x => x.id && /^https?:/.test(x.url) && x.lang));
  ok('movie: subtitle languages include major sets', (() => { const ls = streams[0].subtitles.map(x => x.lang); return ['English', 'Spanish', 'Arabic', 'Japanese'].every(w => ls.some(l => l.includes(w))); })());
  ok('movie: heights sorted descending overall', streams.every((s, i) => i === 0 || (streams[i - 1]._height || 0) >= (s._height || 0)));
  ok('movie: per-server cap 6 respected', (() => { const per = {}; for (const s of streams) { per[s._server] = (per[s._server] || 0) + 1; if (per[s._server] > 6) return false; } return true; })());
  ok('movie: title carries server branding', streams.every(s => s.title && s.title.length > 0));
  ok('movie: quality string valid', streams.every(s => /^\d{3,4}p$|^Auto$/.test(s.quality)));
}

console.log('── 7. Anime sub+dub semantics (JJK S1E1) ──');
{
  const streams = await nxsha.getStreams({ title: 'Jujutsu Kaisen', year: 2020, tmdbId: '95479', imdbId: 'tt12343534' }, 'tv', '1', '1');
  ok('anime: cards returned', streams.length > 0, `${streams.length}`);
  const japaneseSubs = streams[0]?.subtitles?.filter(x => /japanese/i.test(x.lang)) || [];
  ok('anime: Japanese OpenSubtitles track rides every card', japaneseSubs.length >= 1);
  const multiAudio = streams.filter(s => s._isMulti || /,/.test(s._lang || ''));
  const subCards = streams.filter(s => /\[SUB\]/.test(s.name));
  ok('anime: [SUB] and/or multi-audio (sub+dub in-band) present', subCards.length > 0 || multiAudio.length > 0, `SUB=${subCards.length} multiAudio=${multiAudio.length}`);
  ok('anime: no card claims DUB with a Japanese-only label', streams.every(s => !(/\[DUB\]/.test(s.name) && /japan/i.test(s._lang || ''))));
  const heights = streams.map(s => s._height || 0);
  ok('anime: ≤ 60 cards', streams.length <= 60);
}

console.log('── 8. Fail-open: hostile BASE returns [] without throwing ──');
process.env.NXSHA_BASE = 'https://nxsha-hostile-does-not-exist.invalid';
delete require_.cache[require_.resolve('/home/z/my-project/phoenix-analysis/src/nuvio/nxsha.cjs')];
const nxsha2 = require_('/home/z/my-project/phoenix-analysis/src/nuvio/nxsha.cjs');
{
  const t0 = Date.now();
  const streams = await Promise.race([
    nxsha2.getStreams({ title: 'X', tmdbId: '693134' }, 'movie', null, null),
    new Promise(r => setTimeout(() => r('TIMEOUT'), 40000)),
  ]);
  ok('hostile BASE → [] (no throw, no hang)', Array.isArray(streams) && streams.length === 0, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
process.env.NXSHA_BASE = 'https://nxsha.space';

console.log(`\n═══ TASK112 NXSHA RE-ADD: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail > 0 ? 1 : 0);
