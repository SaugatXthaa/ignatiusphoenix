// Task 302 — unit battery: metadata feed completeness + smart-bitrate speed
// language (user: "re-run the metadata-coverage audit on the revived sources
// to confirm sizes/formatter output end-to-end. Also make sure to get
// 20Mbps/20Kbps speed bitrates as well for all sources that supports. Make
// every metadata gets and supports by our formatter and formats.")
//
// Pinned contracts:
//   1. {stream.bitrate}/{stream.bitrateMbps} feed from ANY provenance —
//      manifest bandwidth first, then the honest bitrateEstimate (§10c/§10d)
//      — the direct-file cards could previously NEVER render bitrate.
//   2. {stream.duration} feeds from durationMinutes (the §10b runtime stash)
//      — the Task-298 audit measured duration 0/82; this was the feed gap.
//   3. formatBitrate/formatSmartBitrate exported; the smart ladder renders
//      "20 Mbps", "716 Kbps", "1.12 Mbps", "5.3 Mbps" (the 20Mbps/20Kbps ask).
//   4. enrichMeta §10b h/m release forms ("3h 2m", "1h58m", "2H05M") parse;
//      junk ("60H265M", "5.1H265", "64kbps audio") never fabricates runtime.
//   5. The default card (buildTitle) renders the smart speed line for both
//      bandwidth and estimate provenance, Kbps-class included.
//
// Run: node scripts/task302_unit.mjs
import { enrichMeta, StreamResolver } from '../src/utils/StreamResolver.js';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { formatStream, formatBitrate, formatSmartBitrate } = require('../src/utils/formatter.cjs');
const { __internals: __internalsMeta } = await import('../src/utils/metaProbe.js');

let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

const fmt = (meta, desc) => formatStream({
  nameTemplate: 'n', descriptionTemplate: desc || '{stream.bitrate::sbitrate}|{stream.bitrateMbps}|{stream.duration::time}',
  meta, stream: { name: 'n', title: 't' }, addonName: 'Phoenix', config: {}, url: 'https://x/f.mp4',
}).description;

// ── 1. bitrate feed: estimate fallback + bandwidth priority ──
{
  const d = fmt({ bitrateEstimate: 9166667 });
  ok(d.split('|')[0].trim() === '9.17 Mbps', 'bitrate: estimate reaches {stream.bitrate::sbitrate}', d);
  ok(d.split('|')[1].trim() === '9.2', 'bitrateMbps: estimate fallback (one decimal)', d);
  const d2 = fmt({ bandwidth: 5300000, bitrateEstimate: 9166667 });
  ok(d2.split('|')[0].trim() === '5.3 Mbps', 'bitrate: manifest bandwidth WINS over estimate', d2);
  ok(d2.split('|')[1].trim() === '5.3', 'bitrateMbps: bandwidth priority', d2);
  const d3 = fmt({ title: 'plain' });
  ok(d3.split('|')[0].trim() === '' && d3.split('|')[1].trim() === '', 'bitrate: absent stays absent (no fabrication)', d3);
}

// ── 2. duration feed: durationMinutes renders ──
{
  const d = fmt({ durationMinutes: 96 }, '{stream.duration::time}');
  // Reference convention (Task 136 pin): <1000 = MINUTES, >=1000 = ms. 96min -> 1h:36m:0s.
  ok(d.trim() === '1h:36m:0s', 'duration: durationMinutes renders (96min -> 1h:36m:0s, unpadded single digit)', d);
  const d2 = fmt({ duration: 5025000 }, '{stream.duration::time}');
  ok(d2.trim() === '1h:23m:45s', 'duration: real ms source unchanged (Task 100 pin shape)', d2);
}

// ── 3. speed-language ladders ──
{
  ok(formatSmartBitrate(20000000) === '20 Mbps', 'smart: 20Mbps renders "20 Mbps"', formatSmartBitrate(20000000));
  ok(formatSmartBitrate(716189) === '716 Kbps', 'smart: Kbps-class renders "716 Kbps"', formatSmartBitrate(716189));
  ok(formatSmartBitrate(1117000) === '1.12 Mbps', 'smart: sub-2Mbps keeps precision "1.12 Mbps"', formatSmartBitrate(1117000));
  ok(formatSmartBitrate(5300000) === '5.3 Mbps', 'smart: "5.3 Mbps"', formatSmartBitrate(5300000));
  ok(formatSmartBitrate(800000) === '800 Kbps', 'smart: "800 Kbps"', formatSmartBitrate(800000));
  ok(formatBitrate(5300000) === '5.3 Mbps', 'plain export: 2-decimal ladder', formatBitrate(5300000));
  ok(typeof formatBitrate === 'function' && typeof formatSmartBitrate === 'function', 'exports: both formatters exported');
}

// ── 4. enrichMeta §10b h/m release forms ──
const enrich = (title, extra = {}) => {
  const r = { meta: { title, ...extra }, url: new URL('https://example.com/f.mkv') };
  enrichMeta(r);
  return r.meta;
};
{
  ok(enrich('RRR (2022) 1080p 3h 2m x264').durationMinutes === 182, 'h/m: "3h 2m" → 182', String(enrich('RRR (2022) 1080p 3h 2m x264').durationMinutes));
  ok(enrich('Movie.2024.1080p.1h58m.WEB-DL').durationMinutes === 118, 'h/m: "1h58m" → 118');
  ok(enrich('Movie.2024.1080p.2H05M.x264').durationMinutes === 125, 'h/m: "2H05M" → 125');
  ok(enrich('Movie.2024.2h.05m.x264').durationMinutes === 125, 'h/m: "2h.05m" dotted → 125');
  ok(enrich('Movie.2024.60H265M.x264').durationMinutes == null, 'h/m junk: "60H265M" denied', String(enrich('Movie.2024.60H265M.x264').durationMinutes));
  ok(enrich('Movie.2024.5.1H265.x264').durationMinutes == null, 'h/m junk: "5.1H265" (no m) denied');
  ok(enrich('Movie.2024.1080p.96min').durationMinutes === 96, 'min-form unchanged: "96min" → 96');
  ok(enrich('Movie.2024.1080p', { durationMinutes: 120, title: 'X 2h 30m' }).durationMinutes === 120, 'h/m: pre-existing stash never overwritten');
  // 10c unlock: h/m runtime + real bytes → estimate
  const m = enrich('Movie.2024.1080p.3h 2m.x264', { bytes: 2469606195 });
  ok(Number(m.bitrateEstimate) > 0 && Math.abs(m.bitrateEstimate - Math.round(2469606195 * 8 / (182 * 60))) < 2, '10c: h/m runtime unlocks bytes÷runtime estimate', String(m.bitrateEstimate));
}

// ── 4b. Task 302c — runtime shape ladder widened (user: "Extend the h/m
// runtime parsing to more release-name shapes for even wider estimate
// coverage.") Same enrich harness; every shape range-guarded 40..300.
{
  // h+m variants: plural tails (broke the old \b), new separators, spelled-out
  ok(enrich('Movie.2024.1080p.2hrs 5mins.x264').durationMinutes === 125, 'ladder: "2hrs 5mins" plural tails → 125', String(enrich('Movie.2024.1080p.2hrs 5mins.x264').durationMinutes));
  ok(enrich('Movie.2024.1hr28min.WEB-DL').durationMinutes === 88, 'ladder: "1hr28min" → 88');
  ok(enrich('Movie 2024 2 hours 30 minutes 1080p').durationMinutes === 150, 'ladder: "2 hours 30 minutes" spelled → 150');
  ok(enrich('Movie 2024 1 h 28 m 1080p').durationMinutes === 88, 'ladder: "1 h 28 m" spaced → 88');
  ok(enrich('Movie.2024.2h-48m.x264').durationMinutes === 168, 'ladder: "2h-48m" dash sep → 168', String(enrich('Movie.2024.2h-48m.x264').durationMinutes));
  ok(enrich('Movie.2024.2h:48m.x264').durationMinutes === 168, 'ladder: "2h:48m" colon sep → 168');
  // h+m+seconds (padded + spaced + spelled sec)
  ok(enrich('Movie.2024.1h28m45s.x264').durationMinutes === 89, 'ladder: "1h28m45s" seconds round → 89', String(enrich('Movie.2024.1h28m45s.x264').durationMinutes));
  ok(enrich('Movie.2024.01h28m00s.x264').durationMinutes === 88, 'ladder: "01h28m00s" padded+seconds → 88');
  ok(enrich('Movie.2024.2h 05m 30 sec.x264').durationMinutes === 126, 'ladder: "2h 05m 30 sec" → 126');
  // colon H:MM:SS stamps
  ok(enrich('Movie.2024.1080p.WEB-DL.1:28:00.x264').durationMinutes === 88, 'ladder: "1:28:00" colon stamp → 88');
  ok(enrich('Show.S01E05.1080p.00:42:17.mkv').durationMinutes === 42, 'ladder: "00:42:17" episode stamp → 42');
  // minutes bare-m
  ok(enrich('Movie.2024.1080p.95m.x264').durationMinutes === 95, 'ladder: "95m" bare → 95');
  ok(enrich('Movie.2024.95 MIN.x264').durationMinutes === 95, 'ladder: "95 MIN" caps → 95');
  // hour-only (codec-junk-proof)
  ok(enrich('Movie.2024.1080p.2h.x264').durationMinutes === 120, 'ladder: "2h" hour-only → 120', String(enrich('Movie.2024.1080p.2h.x264').durationMinutes));
  ok(enrich('Movie.2024.1080p.2hr.WEB-DL').durationMinutes === 120, 'ladder: "2hr" → 120');
  ok(enrich('Movie 2024 2 hrs WEB-DL').durationMinutes === 120, 'ladder: "2 hrs" → 120');
  ok(enrich('Movie 2024 2 hours WEB-DL').durationMinutes === 120, 'ladder: "2 hours" → 120');
  ok(enrich('Movie.2024.1080p.WEB-DL.DDP5.1.H.265.2h.x264').durationMinutes === 120, 'ladder: hour-only survives codec pile ("...H.265.2h") → 120');
  ok(enrich('Movie.2024.2h.5.1.Atmos.x264').durationMinutes === 120, 'ladder: "2h.5.1.Atmos" audio-channel neighbor → 120');
  // hMM French style
  ok(enrich('Le.Film.2024.1080p.2h05.FRENCH').durationMinutes === 125, 'ladder: "2h05" French → 125');
  ok(enrich('Movie.2024.1080p.2h55.x264').durationMinutes === 175, 'ladder: "2h55" → 175');
  // junk stays denied
  ok(enrich('Movie.2024.5.1H.265.x264').durationMinutes == null, 'ladder junk: "5.1H.265" audio+codec denied', String(enrich('Movie.2024.5.1H.265.x264').durationMinutes));
  ok(enrich('Movie.2h.1080p.WEB-DL.x264').durationMinutes == null, 'ladder junk: "2h.1080p" ambiguous denied');
  ok(enrich('Movie.2024.300MB.x264').durationMinutes == null, 'ladder junk: "300MB" size denied');
  ok(enrich('Movie.2024.300 MB.x264').durationMinutes == null, 'ladder junk: "300 MB" spaced size denied');
  ok(enrich('Movie.2024.64kbps.audio.x264').durationMinutes == null, 'ladder junk: "64kbps" audio denied');
  ok(enrich('Movie.2024.12:30:45.x264').durationMinutes == null, 'ladder junk: "12:30:45" time-of-day out of range denied');
  ok(enrich('Movie.2024.480m.x264').durationMinutes == null, 'ladder junk: "480m" out of range denied');
  ok(enrich('Movie.2024.2h.480p.x264').durationMinutes == null, 'ladder junk: "2h.480p" ambiguous denied');
  ok(enrich('Movie.2024.6h.x264').durationMinutes == null, 'ladder junk: "6h" 360min out of range denied');
  ok(enrich('Movie.2024.1080m.x264').durationMinutes == null, 'ladder junk: "1080m" digit-run denied');
  // first-hit-wins: a hit that fails the guard does NOT fall through looser shapes
  ok(enrich('Movie.2024.6h 30m.x264').durationMinutes == null, 'ladder: "6h 30m" out-of-range hit does not fall through → null');
}

// ── 4c. estimate coverage end-to-end on the NEW shapes (bytes÷runtime §10c) ──
{
  const m = enrich('Movie.2024.1080p.2h-48m.x264', { bytes: 6.7 * 1024 ** 3 });
  ok(m.bitrateEstimate > 0, 'coverage: "2h-48m" (168min) unlocks bitrate estimate', String(m.bitrateEstimate));
  const m2 = enrich('Show.S01E05.1080p.00:42:17.mkv', { bytes: 1024 ** 3 });
  ok(m2.bitrateEstimate > 0, 'coverage: "00:42:17" (42min) unlocks bitrate estimate', String(m2.bitrateEstimate));
  // NOTE: multi-token template — a single-token template whose whole render
  // is empty falls back to the native card text (formatter anti-blank, Task
  // 118/143 semantics), which would mask the absence we are pinning here.
  const d = fmt({ ...enrich('Movie.2024.2h 1080p.x264') }, '{stream.duration::time}|');
  ok(d === '|', 'coverage: ambiguous "2h 1080p" never fabricates a duration', JSON.stringify(d));
}
{
  const proto = StreamResolver.prototype;
  const t1 = proto.buildTitle({ meta: { title: 'Movie', bandwidth: 20000000 }, label: 'Src' });
  ok(/~20 Mbps/.test(t1), 'default card: manifest 20Mbps → "~20 Mbps"', (t1.split('\n').find(l => l.includes('Mbps') || l.includes('Kbps')) || '').slice(0, 90));
  const t2 = proto.buildTitle({ meta: { title: 'Movie', bandwidth: 716189 }, label: 'Src' });
  ok(/~716 Kbps/.test(t2), 'default card: Kbps-class manifest → "~716 Kbps" (was "~0.7 Mbps")', (t2.split('\n').find(l => l.includes('Kbps') || l.includes('Mbps')) || '').slice(0, 90));
  const t3 = proto.buildTitle({ meta: { title: 'Movie', bytes: 6.7 * 1024 ** 3, durationMinutes: 96, bitrateEstimate: Math.round((6.7 * 1024 ** 3 * 8) / (96 * 60)) }, label: 'Src' });
  ok(/~9\.99 Mbps/.test(t3), 'default card: estimate provenance renders', (t3.split('\n').find(l => l.includes('Mbps')) || '').slice(0, 90));
  const t4 = proto.buildTitle({ meta: { title: 'Movie' }, label: 'Src' });
  ok(!/~\d/.test(t4.split('\n').find(l => l.startsWith('[')) || ''), 'default card: no speed line without provenance');
}

// ── 6. candidatesFor: source-interleaved HLS (Task 302 cap fairness) ──
{
  const { candidatesFor } = __internalsMeta;
  const mk = (url, extra = {}, format) => ({
    meta: { title: 'T', ...extra }, url: new URL(url), ...(format ? { format } : {}),
  });
  // 30 HLS cards from sourceA (early settler) + 6 from sourceB (late settler):
  // completion order would give A the whole cap; interleave must represent B.
  const results = [];
  for (let i = 0; i < 30; i++) results.push(mk(`https://cdn.example/a${i}/index.m3u8`, { sourceId: 'sourceA' }, 'hls'));
  for (let i = 0; i < 6; i++) results.push(mk(`https://cdn.example/b${i}/index.m3u8`, { sourceId: 'sourceB' }, 'hls'));
  const c = candidatesFor(results);
  const srcs = c.map(x => x.r.meta.sourceId);
  ok(c.length === 36, 'interleave: all 36 HLS candidates kept (under cap 96)', `n=${c.length}`);
  // rotation: the round-robin start rotates per call — each source's first
  // card stays within its group's block ordering; every source represented.
  ok(new Set(srcs).size === 2, 'interleave: both sources represented under rotation');
  // alternation holds while BOTH groups have pending cards (2×6 = the first
  // 12 slots for A:30/B:6); the longer group's remainder then trails (the
  // same zip-tail semantics as the direct/hls classes).
  const zone = Math.min(srcs.length, 2 * Math.min(
    srcs.filter(x => x === 'sourceA').length,
    srcs.filter(x => x === 'sourceB').length));
  let alternating = true;
  for (let i = 1; i < zone; i++) {
    if (srcs[i] === srcs[i - 1]) { alternating = false; break; }
  }
  ok(alternating, 'interleave: alternation holds in the both-pending zone regardless of rotation start', `zone=${zone}`);
  // cap interaction: direct files still precede interleaved HLS
  const mixed = [];
  for (let i = 0; i < 3; i++) mixed.push(mk(`https://cdn.example/d${i}.mkv`, { sourceId: 'srcD' }));
  for (let i = 0; i < 50; i++) mixed.push(mk(`https://cdn.example/x${i}/i.m3u8`, { sourceId: i % 2 ? 'srcX' : 'srcY' }, 'hls'));
  const c4 = candidatesFor(mixed);
  // Task 302: 1:1 class zip — the 3 direct files land on even slots, HLS on
  // odd slots; both sources of the HLS half keep alternating.
  ok(c4.length === 53, 'all 53 candidates kept (under cap 96)', `n=${c4.length}`);
  ok(c4.slice(0, 6).map(x => x.kind).join(',') === 'direct,hls,direct,hls,direct,hls', 'zip: classes alternate 1:1 from slot 0', c4.slice(0, 8).map(x => x.kind[0]).join(''));
  const hlsHalf = c4.filter(x => x.kind === 'hls').map(x => x.r.meta.sourceId);
  ok(new Set(hlsHalf).size === 2 && hlsHalf.filter(x => x === 'srcX').length >= 15 && hlsHalf.filter(x => x === 'srcY').length >= 15, 'zip: both HLS sources represented across the window-cut zone', `X=${hlsHalf.filter(x=>x==='srcX').length} Y=${hlsHalf.filter(x=>x==='srcY').length}`);
}

console.log(`\n${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
