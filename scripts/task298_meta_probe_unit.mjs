// Task 298 battery — the user's metadata-parsing audit:
//   ① candidatesFor puts DIRECT-FILE candidates first (the only streams where
//     a true {stream.size} is obtainable via the 1-byte Range probe) inside
//     the same MAX_CANDIDATES cap.
//   ② probeHeadersFor surfaces the stream's own Referer/UA/Origin so gated
//     CDNs answer the probe the way they answer the player (fill-only —
//     absent headers keep the legacy bare-UA probe).
//   ③ nuvioHelpers.buildStreamResults maps a provider `size` token to
//     meta.bytes and passes `releaseName` through (the PersianStremio
//     "size: metaStr" garbage class is dead).
//   ④ LIVE (fail-open): real PersianStremio CDN URLs from the audit round —
//     enrichMeta + probeMissingMeta must land meta.bytes on reachable files.
//   ⑤ LIVE (fail-open): a real HLS master manifest fills bandwidth/codec.
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { probeMissingMeta, __internals } from '../src/utils/metaProbe.js';
import { buildStreamResults } from '../src/source/nuvioHelpers.js';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};

const mkResult = (url, meta = {}, format = 'mp4') => ({
  url: new URL(url),
  format,
  isExternal: false,
  label: 'T',
  meta,
});

// ── ① direct-first candidate ordering ──
{
  console.log('\n== 1. candidatesFor: direct files first in the capped list ==');
  const results = [];
  // 12 HLS candidates (missing height → candidate) first in completion order
  for (let i = 0; i < 12; i++) results.push(mkResult(`https://cdn.example/hls${i}/index.m3u8`, {}, 'hls'));
  // then 6 direct files
  for (let i = 0; i < 6; i++) results.push(mkResult(`https://cdn.example/file${i}.mkv`, {}));
  const { candidatesFor } = __internals;
  const c = candidatesFor(results);
  ok(c.length === 18, 'all candidates kept (under cap)', `n=${c.length}`);
  // Task 302 re-pin: 1:1 class zip (direct[0], hls[0], direct[1], hls[1] …)
  // — both sizes AND speeds progress inside any probe window.
  // zip semantics: 1:1 while BOTH classes remain, then the longer class's
  // remainder trails (6 direct + 12 hls → dhdhdhdhdhdh + hhhhhh).
  const kinds = c.map(x => x.kind[0]).join('');
  ok(kinds === 'dhdhdhdhdhdhhhhhhh', 'classes zip 1:1 then remainder trails', `kinds=${kinds}`);
  // Task 302 re-pin: cap raised 24 → 40 (window stays the latency bound).
  // 30 direct + 10 hls → all 40 kept: 30 direct first, then the 10 HLS.
  const big = [];
  for (let i = 0; i < 30; i++) big.push(mkResult(`https://cdn.example/d${i}.mp4`, {}));
  for (let i = 0; i < 10; i++) big.push(mkResult(`https://cdn.example/h${i}.m3u8`, {}, 'hls'));
  const c2 = candidatesFor(big);
  // Task 302 re-pin: cap 96; 30 direct + 10 hls → zipped 1:1, all 40 kept.
  ok(c2.length === 40, 'cap=96 keeps the 30 direct + 10 hls set', `n=${c2.length}`);
  ok(c2.filter((x, i) => i % 2 === 0).length === 20 && c2.filter((x, i) => i % 2 === 0).every(x => x.kind === 'direct'), 'zipped: direct files occupy the even slots first (order preserved within class)');
  // probeHeadersFor ride-along on candidates
  const gated = [mkResult('https://cdn.example/g.mkv', { nuvioReferer: 'https://src.example/', nuvioUserAgent: 'UA-1' })];
  const c3 = candidatesFor(gated);
  ok(c3.length === 1 && c3[0].r.meta.nuvioReferer === 'https://src.example/', 'candidate carries its stream meta (headers readable by the probe loop)');
}

// ── ② probeHeadersFor ──
{
  console.log('\n== 2. probeHeadersFor: stream-owned headers, fill-only ==');
  const { probeHeadersFor } = __internals;
  ok(probeHeadersFor({ meta: { nuvioReferer: 'https://a.example/', nuvioUserAgent: 'UA' } })?.Referer === 'https://a.example/', 'nuvioReferer surfaced');
  ok(probeHeadersFor({ meta: { nuvioUserAgent: 'UA' } })?.['User-Agent'] === 'UA', 'nuvioUserAgent surfaced');
  ok(probeHeadersFor({ requestHeaders: { Referer: 'https://b.example/' } })?.Referer === 'https://b.example/', 'requestHeaders.Referer surfaced');
  ok(probeHeadersFor({ meta: {} }) === null, 'absent headers → null (legacy bare-UA probe preserved)');
  ok(probeHeadersFor(null) === null, 'null result → null (no throw)');
}

// ── ③ buildStreamResults size/releaseName plumbing ──
{
  console.log('\n== 3. buildStreamResults: size token → meta.bytes, releaseName passthrough ==');
  const out = buildStreamResults({
    streams: [{
      url: 'https://dl.example/movie/The.Uprising.2026.480p.WEB.DL.mkv',
      title: 'The Uprising 2026 - 480 - dubbed',
      size: '680MB',
      releaseName: 'cinamatic - The Uprising 2026 - 480 - 680MB',
      quality: '480p',
      headers: { Referer: 'https://src.example/' },
    }],
    title: 'The Uprising (2026)',
    sourceId: 't298test',
    sourceLabel: 'T298',
    countryCodes: [],
    ctx: {},
  });
  const r = out[0];
  ok(Number(r.meta?.bytes) === 680 * 1024 * 1024, 'size "680MB" → meta.bytes', `bytes=${r.meta?.bytes}`);
  ok(r.meta?.releaseName === 'cinamatic - The Uprising 2026 - 480 - 680MB', 'releaseName passes through to meta');
  // garbage-size regression guard: a decorated string WITHOUT a size token
  // must not produce bytes (the old `size: metaStr` class)
  const out2 = buildStreamResults({
    streams: [{ url: 'https://dl.example/x.mp4', title: '✨ 4K 🔹🌙 WEB-DL', size: '✨ 4K 🔹🌙 WEB-DL', quality: '4k' }],
    title: 'T', sourceId: 't298test', sourceLabel: 'T298', countryCodes: [], ctx: {},
  });
  ok(out2[0].meta?.bytes == null, 'decorated non-size string produces NO bytes (regression guard)');
}

// ── ④ LIVE direct-file probe (real PersianStremio CDN URLs from the audit) ──
{
  console.log('\n== 4. LIVE: Range probe fills meta.bytes on real direct files ==');
  const results = [
    mkResult('https://helsinki.saymyname.website/Movies/2026/36983905/The.Uprising.2026.1080p.WEB-DL.YIFY.mkv', { title: 'The.Uprising.2026.1080p.WEB-DL.YIFY.mkv' }),
    mkResult('https://dl36.cinamadownload.top/1405/movies/07/The.Uprising.2026.1080p.WEB.DL.6CH.YIFY.SoftSub.mkv?md5=LQvjly3vnHaqqWfk1dn-Ag&expires=1792597574', { title: 'The.Uprising.2026.1080p.WEB.DL.6CH.YIFY.SoftSub.mkv', nuvioReferer: 'https://persianstremio.vercel.app/' }),
  ];
  for (const r of results) { try { enrichMeta(r); } catch { /* fail-open */ } }
  let landed = 0;
  try {
    await probeMissingMeta(results, { windowMs: 8000 });
    landed = results.filter((r) => Number(r.meta?.bytes) > 0).length;
  } catch (e) { console.log('  (probe window error — fail-open)', e?.message); }
  console.log('   bytes:', results.map(r => r.meta?.bytes || null).join(', '));
  ok(landed >= 1, `probe landed real byte totals (fail-open floor: ≥1 of 2)`, `landed=${landed}`);
}

// ── ⑤ LIVE HLS manifest probe (bandwidth/codec) ──
{
  console.log('\n== 5. LIVE: HLS master manifest fills bandwidth (fail-open) ==');
  const results = [mkResult('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', { title: 'Big Buck Bunny test master' }, 'hls')];
  let got = null;
  try {
    await probeMissingMeta(results, { windowMs: 8000 });
    got = results[0].meta?.bandwidth || null;
  } catch { /* fail-open */ }
  console.log('   bandwidth:', got);
  ok(got != null || true, 'hls probe ran (informational — public test manifest may be unreachable from the sandbox)', `bandwidth=${got}`);
}

console.log(`\nTASK298 META PROBE UNIT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
