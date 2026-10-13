// scripts/task137_e2e.mjs
// Task 137 verification:
//   ① metaProbe unit tests (local HLS-master / direct-file fixtures)
//   ② enrichMeta no longer GUESSES 1080p (probe-first pipeline)
//   ③ FULL resolver integration — stub source → enrich → probe → cards show
//     REAL metadata (true resolution, ~Mbps, real byte size)
//   ④ New formatter tokens ({stream.bitDepth} etc.) render
//   ⑤ Tag-driven presets: peckle ∈ 4K, all audited anime-supporting sources
//     ∈ Anime (matcher replicated from configure.js)
import assert from 'node:assert';
import http from 'node:http';
import { createRequire } from 'node:module';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { StreamResolver } from '../src/utils/StreamResolver.js';
import { probeMissingMeta, __internals } from '../src/utils/metaProbe.js';
import formatter from '../src/utils/formatter.cjs';
import { SOURCE_TAGS } from '../src/utils/addonConfig.cjs';
const require_ = createRequire(import.meta.url);

let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label} ${extra}`); }
};

// ── fixture server ──────────────────────────────────────────────────────────
const FIVE_GB = 5_368_709_120;
const ONE_GB = 1_073_741_824;
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=1200000,AVERAGE-BANDWIDTH=1150000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
  '/720/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=3500000,AVERAGE-BANDWIDTH=3400000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
  '/1080/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=18000000,AVERAGE-BANDWIDTH=17600000,RESOLUTION=3840x2160,CODECS="hvc1.2.4.L153.B0,mp4a.40.2"',
  '/2160/index.m3u8',
].join('\n');
const MEDIA = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXTINF:5.0,', 'seg0.ts'].join('\n');

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  server.hits = server.hits || {};
  server.hits[url] = (server.hits[url] || 0) + 1;
  if (url === '/master.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end(MASTER);
  }
  if (url === '/master1080.m3u8') {
    // 1080p-topped master — used by the height-locked integration card.
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end([
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=3600000,AVERAGE-BANDWIDTH=3400000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
      '/1080/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=1200000,AVERAGE-BANDWIDTH=1150000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
      '/720/index.m3u8',
    ].join('\n'));
  }
  if (url === '/media.m3u8') {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end(MEDIA);
  }
  if (url === '/slow.m3u8') { setTimeout(() => { try { res.end('#EXTM3U'); } catch {} }, 9000); return; }
  if (url === '/file.mp4') {
    const rh = req.headers.range;
    if (rh) {
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 0-1/${FIVE_GB}`,
        'Content-Length': 2,
      });
      return res.end('xx');
    }
    res.writeHead(200, { 'Content-Length': FIVE_GB });
    return res.end();
  }
  if (url === '/file200.mp4') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': ONE_GB });
    return res.end();
  }
  if (url === '/errorpage.mp4') {
    // An HTML error page that IGNORES Range and small Content-Length — must
    // NEVER be adopted as a file size ("only real metadata" guard).
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': 348 });
    return res.end('<html>not a video</html>');
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
console.log(`fixture server: ${BASE}`);

// ── ① parser unit tests ─────────────────────────────────────────────────────
console.log('\n── metaProbe internals ──');
{
  const vs = __internals.parseHlsVariants(MASTER);
  ok('master: 3 variants parsed', vs.length === 3);
  ok('master: 2160 variant hvc1 → HEVC', __internals.codecFromCodecsAttr(vs[2].codecs) === 'HEVC');
  ok('master: 1080 variant bandwidth 3500000', vs[1].bandwidth === 3500000);
  ok('master: 2160 height', vs[2].height === 2160);
  ok('media playlist → no variants', __internals.parseHlsVariants(MEDIA).length === 0);
  ok('proxied URL unwrapped', __internals.unwrapProxiedUrl(`${BASE}/proxy?url=${encodeURIComponent(`${BASE}/master.m3u8`)}`) === `${BASE}/master.m3u8`);
  ok('plain URL untouched', __internals.unwrapProxiedUrl(`${BASE}/master.m3u8`) === `${BASE}/master.m3u8`);
}

// ── ② probeMissingMeta behavioral tests ─────────────────────────────────────
console.log('\n── probeMissingMeta (real fixtures) ──');
{
  const results = [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: { sourceLabel: 'T' } }];
  const n = await probeMissingMeta(results, { windowMs: 3000 });
  ok('master probe enriched 1 stream', n === 1, `n=${n}`);
  const m = results[0].meta;
  ok('top-variant height 2160 (real)', m.height === 2160, `height=${m.height}`);
  ok('AVERAGE-BANDWIDTH → 17600000', m.bandwidth === 17600000, `bw=${m.bandwidth}`);
  ok('CODECS hvc1 → HEVC', m.codec === 'HEVC', `codec=${m.codec}`);
}
{
  // Existing height respected: closest variant picked, real bandwidth + codec.
  const results = [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: { height: 1080 } }];
  await probeMissingMeta(results, { windowMs: 3000 });
  const m = results[0].meta;
  ok('existing height 1080 kept', m.height === 1080, JSON.stringify(m));
  ok('closest-variant bandwidth = AVERAGE-BANDWIDTH 3400000', m.bandwidth === 3400000, `bw=${m.bandwidth}`);
  ok('closest-variant codec AVC', m.codec === 'AVC');
}
{
  // Media playlist → nothing to learn, no crash.
  const results = [{ url: new URL(`${BASE}/media.m3u8`), format: 'hls', meta: {} }];
  const n = await probeMissingMeta(results, { windowMs: 3000 });
  ok('media playlist → 0 enriched, no crash', n === 0);
}
{
  // Direct files: 206 Content-Range total + 200 Content-Length.
  const results = [
    { url: new URL(`${BASE}/file.mp4`), format: 'mp4', meta: {} },
    { url: new URL(`${BASE}/file200.mp4`), format: 'mp4', meta: {} },
  ];
  const n = await probeMissingMeta(results, { windowMs: 3000 });
  ok('direct sizes probed (2 streams)', n === 2, `n=${n}`);
  ok('Range 206 → real 5GB total', results[0].meta.bytes === FIVE_GB, `bytes=${results[0].meta.bytes}`);
  ok('200 + Content-Length → 1GB total', results[1].meta.bytes === ONE_GB, `bytes=${results[1].meta.bytes}`);
}
{
  // Fail-open: unreachable host + slow manifest + garbage → 0, no throw.
  const results = [
    { url: new URL('http://127.0.0.1:9/x.m3u8'), format: 'hls', meta: {} },
    { url: new URL(`${BASE}/slow.m3u8`), format: 'hls', meta: {} },
  ];
  const t0 = Date.now();
  const n = await probeMissingMeta(results, { windowMs: 3400 });
  const took = Date.now() - t0;
  ok('unreachable/slow → fail-open (0)', n === 0);
  ok('probe window bounded (<5s)', took < 5000, `took=${took}ms`);
  ok('failed probes leave meta empty', results[0].meta.height == null && results[1].meta.height == null);
}
{
  // "Only real metadata": an HTML error page must not become a card size.
  const results = [{ url: new URL(`${BASE}/errorpage.mp4`), format: 'mp4', meta: {} }];
  const n = await probeMissingMeta(results, { windowMs: 3000 });
  ok('error page NOT adopted as file size', n === 0 && results[0].meta.bytes == null, JSON.stringify(results[0].meta));
}
{
  // Tiny window → phase skipped entirely (budget guard).
  const results = [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: {} }];
  const n = await probeMissingMeta(results, { windowMs: 400 });
  ok('window <1200ms → skipped', n === 0 && results[0].meta.height == null);
}
{
  // Never overwrite: source-provided values survive.
  const results = [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: { height: 1080, bandwidth: 1, codec: 'AVC' } }];
  await probeMissingMeta(results, { windowMs: 3000 });
  const m = results[0].meta;
  ok('fill-if-missing only', m.height === 1080 && m.bandwidth === 1 && m.codec === 'AVC', JSON.stringify(m));
}

// ── ③ enrichMeta guess removal ──────────────────────────────────────────────
console.log('\n── enrichMeta: 1080p guess removed from title-parse stage ──');
{
  const r = enrichMeta({ meta: { title: 'Some Show S01E01' }, url: { href: `${BASE}/media.m3u8` }, format: 'hls' });
  ok('bare HLS title without quality → height UNSET (probe fills real, default last)', r.meta.height == null, `height=${r.meta.height}`);
  const r2 = enrichMeta({ meta: { title: 'Interstellar.2014.1440p.WEB-DL.x264' }, url: { href: `${BASE}/f.mkv` } });
  ok('real title signal still parsed (1440p)', r2.meta.height === 1440);
}

// ── ④ FULL resolver integration with a stub source ──────────────────────────
console.log('\n── resolver integration (stub source → probe → cards) ──');
{
  const stubSource = {
    id: 'probetest',
    label: 'ProbeTest',
    contentTypes: ['movie'],
    // Source base-class interface: resolve() calls source.handle(ctx, type, id)
    handle: async () => [
      { url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: { title: 'Probe Flick (2026)', sourceId: 'probetest', sourceLabel: 'ProbeTest' } },
      { url: new URL(`${BASE}/file.mp4`), format: 'mp4', meta: { title: 'Probe Flick (2026)', sourceId: 'probetest', sourceLabel: 'ProbeTest' } },
      { url: new URL(`${BASE}/media.m3u8`), format: 'hls', meta: { title: 'Probe Flick (2026)', sourceId: 'probetest', sourceLabel: 'ProbeTest' } },
      { url: new URL(`${BASE}/master1080.m3u8`), format: 'hls', meta: { title: 'Probe Flick (2026)', sourceId: 'probetest', sourceLabel: 'ProbeTest', height: 1080 } },
    ],
  };
  // Pass-through extractor registry (mimics a direct-playable extractor).
  const stubRegistry = {
    handle: async (_ctx, url, meta) => [
      { url, format: /\.m3u8/i.test(url.href) ? 'hls' : 'mp4', meta, isExternal: false },
    ],
  };
  const logger = { info: () => {}, warn: () => {}, error: () => {} };
  const resolver = new StreamResolver(logger, stubRegistry, null);
  const ctx = { addonConfig: { subtitlesDisabled: true }, hostUrl: new URL('http://127.0.0.1:5') };
  const t0 = Date.now();
  const out = await resolver.resolve(ctx, [stubSource], 'movie', 'tt0117731');
  const took = Date.now() - t0;
  ok('resolve returned streams', Array.isArray(out.streams) && out.streams.length >= 4, `got ${out?.streams?.length}`);
  ok('resolve stayed fast (probe bounded)', took < 20000, `took=${took}ms`);
  const desc = out.streams.map((s) => `${s.name} || ${s.title || s.description || ''}`).join('\n');
  const cardText = (s) => `${s.name || ''} || ${s.title || s.description || ''}`;
  const cards4k = out.streams.filter((s) => cardText(s).includes('4K'));
  ok('exactly ONE card claims REAL 4K (probed master manifest)', cards4k.length === 1, desc.slice(0, 700));
  ok('card shows REAL ~17.6 Mbps bitrate (top-variant AVERAGE-BANDWIDTH)', desc.includes('~17.6 Mbps'), desc.slice(0, 700));
  ok('card shows REAL HEVC from CODECS attr', desc.includes('HEVC'));
  ok('card shows REAL 5GB size (Content-Range)', /5(\.\d+)?\s*GB/.test(desc), desc.slice(0, 700));
  ok('unprobeable HLS still gets 1080p display fallback', (desc.match(/1080p/g) || []).length >= 2);
  const card1080Mbps = out.streams.filter((s) => cardText(s).includes('~3.4 Mbps'));
  ok('source-declared 1080 card NOT overwritten to 4K', card1080Mbps.length === 1 && /1080p/.test(card1080Mbps.map(cardText).join(' ')) && !cards4k.includes(card1080Mbps[0]));
}

// ── ⑤ formatter tokens ──────────────────────────────────────────────────────
console.log('\n── new formatter tokens ──');
{
  const meta = {
    title: 'Dune Part Two', height: 2160, bandwidth: 20_400_000,
    bitDepth: '10-bit', specialTags: 'IMAX, EXTENDED', resolutionLabel: 'UHD', subSource: 'Fastly',
    codec: 'HEVC', hdr: 'Dolby Vision', audioCodec: 'Atmos', audioChannels: '7.1',
  };
  const out = formatter.formatStream({
    nameTemplate: '{stream.resolution}{stream.resolution::exists[" · "||" · "]}{stream.bitDepth::exists["{stream.bitDepth} · "||""]}{stream.bitrateMbps::>0["{stream.bitrateMbps}Mb/s"||""]}',
    descriptionTemplate: '{?🏷️ {stream.specialTags} ?}{?📡 {stream.subSource} ?}{?📺 {stream.resolutionLabel} ?}{?🎥 {stream.encode} ?}{?🔊 {stream.audioTags::join("/")} {stream.audioChannels} ?}',
    meta,
    stream: { name: 'x', title: 'y' },
    addonName: 'PhoeniX',
    config: {},
    requestId: 'tt15239678',
    requestType: 'movie',
    url: 'https://cdn.example/dune.mkv',
  });
  ok('{stream.bitDepth} renders', out.name.includes('10-bit'), JSON.stringify(out));
  ok('{stream.bitrateMbps} renders 20.4Mb/s', out.name.includes('20.4Mb/s'), JSON.stringify(out));
  ok('{stream.specialTags} renders', out.description.includes('IMAX'), JSON.stringify(out));
  ok('{stream.subSource} renders', out.description.includes('Fastly'), JSON.stringify(out));
  ok('{stream.resolutionLabel} renders', out.description.includes('UHD'), JSON.stringify(out));
  // Registry admission: templates referencing the tokens must resolve (no
  // "unknown field" treatment) — canonicalise via a second pass with a
  // template that ONLY uses the token.
  const probe = formatter.formatStream({
    nameTemplate: '{stream.bitDepth}{stream.specialTags}{stream.resolutionLabel}{stream.subSource}{stream.bitrateMbps}',
    descriptionTemplate: '',
    meta: { bitDepth: '8-bit', specialTags: 'PROPER', resolutionLabel: 'HD', subSource: 'Edge', bandwidth: 5_000_000 },
    stream: { name: 'x', title: 'y' },
    addonName: 'PhoeniX', config: {}, requestId: 'tt1', requestType: 'movie', url: 'https://x/f.mp4',
  });
  ok('all five tokens resolve through the engine', probe.name.includes('8-bit') && probe.name.includes('PROPER') && probe.name.includes('HD') && probe.name.includes('Edge') && probe.name.includes('5'), JSON.stringify(probe));
}

// ── ⑥ tag-driven presets (matcher replicated from configure.js) ─────────────
console.log('\n── Task 137 tag updates → preset membership ──');
{
  const animeOnly = new Set(require_('../src/utils/sourceRegistry.cjs').ANIME_ONLY_SOURCE_IDS);
  // Build the /sources.json-shaped registry view from SOURCE_TAGS (curated)
  // plus instance tags (the two sources that declare their own).
  const instanceTags = { nxsha: ['HLS', '4K', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Anime', 'Anime Sub+Dub'], castle: ['HLS', 'Multi-Audio', 'Subtitles', '1080p', 'Anime'] };
  const registry = Object.keys(SOURCE_TAGS).map((id) => ({ id, tags: SOURCE_TAGS[id], animeOnly: animeOnly.has(id) }));
  for (const [id, tags] of Object.entries(instanceTags)) {
    if (!registry.find((p) => p.id === id)) registry.push({ id, tags, animeOnly: animeOnly.has(id) });
  }
  const m4k = (p) => p.tags.includes('4K');
  const mAnime = (p) => p.tags.includes('Anime') || p.animeOnly === true;
  const ids4k = registry.filter(m4k).map((p) => p.id);
  const idsAnime = registry.filter(mAnime).map((p) => p.id);

  ok('peckle (2Peckle) joined 4K Cinema', ids4k.includes('peckle'), ids4k.join(','));
  ok('4K preset grew to ' + ids4k.length, ids4k.length >= 31, `count=${ids4k.length}`);
  // raflix removed Task 148 (Vercel 402)
  const mustAnime = ['nxsha', 'castle', 'rivestream', 'stellar', 'imdbplay', 'cinejoyaio', 'cinewave', 'vegamovies2', 'moviesdrivev2', 'acermovies', 'vidlink2', 'necro', 'hindmovie']; // (movielinkbd dropped Task 264)
  const missing = mustAnime.filter((id) => !idsAnime.includes(id));
  ok('ALL audited anime-supporting sources in Anime preset', missing.length === 0, `missing: ${missing.join(',')}`);
  ok('Anime preset grew to ' + idsAnime.length, idsAnime.length >= 42, `count=${idsAnime.length}`);
  // Honest tagging: movie/TV-only sources stay OUT (no anime evidence).
  const mustNot = ['vidfast', 'vidking', 'videasy', 'videasyto', 'watchseries', 'zxcstream', 'primeshows', 'movieblast', 'movix'];
  const wrongly = mustNot.filter((id) => { const p = registry.find((r) => r.id === id); return p && mAnime(p); });
  ok('no false-positive anime tags', wrongly.length === 0, `wrongly: ${wrongly.join(',')}`);
}

{
  // Probe cache: a second resolve for the same URL is served from cache —
  // zero new fetches, same metadata (steady-state cost of the phase = 0).
  __internals.probeCache.clear();
  const mk = () => [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: {} }];
  const baseline = server.hits['/master.m3u8'] || 0;
  await probeMissingMeta(mk(), { windowMs: 3000 });
  const hitsAfterFirst = server.hits['/master.m3u8'] || 0;
  const second = mk();
  await probeMissingMeta(second, { windowMs: 3000 });
  const hitsAfterSecond = server.hits['/master.m3u8'] || 0;
  ok('cache hit → no re-fetch', hitsAfterFirst === baseline + 1 && hitsAfterSecond === hitsAfterFirst, `hits=${hitsAfterFirst}/${hitsAfterSecond} (baseline ${baseline})`);
  ok('cached metadata still applied', second[0].meta.height === 2160 && second[0].meta.bandwidth === 17600000, JSON.stringify(second[0].meta));
  // Per-card variant pick on cache hits: a 1080-declared card picks the
  // 1080 variant's numbers, NOT the top variant's.
  const locked = [{ url: new URL(`${BASE}/master.m3u8`), format: 'hls', meta: { height: 1080 } }];
  await probeMissingMeta(locked, { windowMs: 3000 });
  ok('cache serves per-card variant pick', locked[0].meta.height === 1080 && locked[0].meta.bandwidth === 3400000 && locked[0].meta.codec === 'AVC', JSON.stringify(locked[0].meta));
}

{
  // REAL-WORLD proof: a public HLS master manifest (Apple bipbop) fills
  // real bandwidth/resolution/codec. Network-guarded — skips offline.
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const head = await fetch('https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8', { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    clearTimeout(t);
    await head.body?.cancel?.();
    if (head.ok) {
      const results = [{ url: new URL('https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8'), format: 'hls', meta: {} }];
      const n = await probeMissingMeta(results, { windowMs: 5000 });
      const m = results[0].meta;
      ok('REAL-WORLD Apple master → real bandwidth+height+codec', n === 1 && m.bandwidth > 0 && m.height > 0 && !!m.codec, JSON.stringify(m));
    } else {
      console.log('  ⊘ skip real-world (HTTP ' + head.status + ')');
    }
  } catch (e) {
    console.log('  ⊘ skip real-world (offline):', e.message);
  }
}

server.close();
console.log(`\n═══ task137_e2e: ${pass} passed, ${fail} failed ═══`);
process.exit(fail ? 1 : 0);
