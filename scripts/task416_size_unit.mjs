// Task 416c unit — sizes + bitrates on every source, and vidy's alternate
// egress. All live-network parts are stubbed at globalThis.fetch / fetcher —
// fully offline-runnable, same convention as task298.
//
//   ① candidatesFor: /dl/<payload> cards NEVER probed (playtime law);
//      Format.unknown cards (zstream ?payload=, workers /d/, API playlists)
//      enter the size-seeker half as kind 'unknown'; direct-first zip order
//      intact (task298 invariant).
//   ② probeDirectFileSize SNIFF: mpegurl/#EXTM3U answers parse as master
//      manifests (real bandwidth), 206 Content-Range answers as bytes,
//      428 retry, html error pages → null. Old invariants preserved.
//   ③ probeMissingMeta end-to-end on stubbed fetch: an unknown-class card
//      gains REAL bandwidth/height from a sniffed manifest; a direct card
//      gains REAL bytes; results cache per URL (shape-driven cache hits).
//   ④ TTL/cache shape pins (12h positives / 3min negatives / 4000 cap) —
//      source shape pins, the memory-§66 convention for constants.
//   ⑤ tmdb.getRuntimeMinutes: movie runtime, tv episode runtime with show
//      fallback, negative caching, in-flight dedup — against a stub fetcher.
//   ⑥ enrichMeta §10c bitrate math still honest (bytes+durationMinutes);
//      native card renders "~7.5 Mbps" and "💾 ~X (est)" lines.
//   ⑦ vidy alternate egress: env read/validate/mask (unset → direct egress,
//      junk/socks refused, credentials never logged raw).
import { readFileSync } from 'node:fs';
import { probeMissingMeta, __internals } from '../src/utils/metaProbe.js';
import { enrichMeta } from '../src/utils/StreamResolver.js';
import { buildNativeTitle } from '../src/utils/nativeCardBuilders.js';
import { getRuntimeMinutes } from '../src/utils/tmdb.js';
import vidy from '../src/nuvio/vidy.cjs';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
};
const mkResult = (url, meta = {}, format = 'mp4') => ({
  url: new URL(url), format, isExternal: false, label: 'T', meta,
});

// ── ① candidatesFor classification ──────────────────────────────────────────
{
  console.log('\n== 1. candidatesFor: /dl skip + unknown class + order intact ==');
  const { candidatesFor, isSelfDlPayload } = __internals;
  const selfDl = 'https://addon.example/dl/' + Buffer.from(JSON.stringify({ r: 'hub', u: 'https://hubcloud.ist/drive/x' })).toString('base64url');
  const results = [
    mkResult(selfDl, {}),                                               // self-routed /dl {r,u} → SKIP
    mkResult('https://zstream.example/?payload=GqEv', {}, 'unknown'),   // un-classed relay
    mkResult('https://gdshine.example.workers.dev/d/WBoY7Kuu', {}, 'unknown'), // workers link
    mkResult('https://cdn.example/file.mkv', {}),                        // direct
    mkResult('https://cdn.example/h/index.m3u8', {}, 'hls'),             // hls
    mkResult('https://cdn.example/real.mp4', { bytes: 123 }),            // has bytes → skip
  ];
  const c = candidatesFor(results);
  ok(c.length === 4, 'self /dl skipped, bytes-known skipped, 4 candidates', `n=${c.length}`);
  ok(!c.some((x) => String(x.r.url.href) === selfDl), 'no self-routed /dl candidate (playtime law)');
  ok(isSelfDlPayload(selfDl) === true, 'self {r,u} payload detected by SHAPE (decodes to JSON with u)');
  ok(isSelfDlPayload('https://songokubro.example.herokuapp.com/dl/lLuGQMdHL8b8VtlqoRigPmr5wDpUzMWujvLodabc') === false, 'upstream opaque /dl/<token> NOT self-routed (desiflix class stays probed)');
  ok(isSelfDlPayload('https://x.example/dl/name.mkv') === false, 'upstream /dl/<file.ext> NOT self-routed');
  ok(candidatesFor([mkResult('https://songokubro.example.herokuapp.com/dl/lLuGQMdHL8b8VtlqoRigPmr5wDpUzMWujvLodabc', {}, 'unknown')]).length === 1, 'desiflix-shaped /dl token IS a probe candidate (first-cut regex bug regression-pinned)');
  const unknowns = c.filter((x) => x.kind === 'unknown');
  ok(unknowns.length === 2, 'both un-classed cards enter as kind unknown', `n=${unknowns.length}`);
  ok(unknowns.every((x) => x.target && !x.target.includes('addon.example')), 'unknown targets are the real upstream URLs');
  const kinds = c.map((x) => x.kind[0]).join('');
  // zip: size-seeker half = [unknown, unknown, direct] interleaved 1:1 with hls
  // → u,h,u,d then the remaining half trails.
  ok(kinds === 'uhud', 'zip order: size-seekers interleave with HLS, direct inside its half', `kinds=${kinds}`);
  // direct-first invariant with no unknowns present (task298 re-pin)
  const plain = [
    mkResult('https://a.example/h0.m3u8', {}, 'hls'),
    mkResult('https://a.example/d0.mkv', {}),
  ];
  const c2 = candidatesFor(plain);
  ok(c2[0].kind === 'direct', 'direct still leads its half', `kinds=${c2.map(x => x.kind[0]).join('')}`);
}

// ── ② probeDirectFileSize sniff (stubbed fetch) ─────────────────────────────
const REAL_FETCH = globalThis.fetch;
const fakeFetch = (handler) => {
  globalThis.fetch = async (url, opts = {}) => handler(String(url), opts);
};
const RESP = (body, { status = 200, headers = {} } = {}) => new Response(body, { status, headers });
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=7500000,AVERAGE-BANDWIDTH=7200000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
  'v1.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=20000000,RESOLUTION=3840x2160,CODECS="hvc1.2.4.L153.B0,ec-3"',
  'v2.m3u8',
].join('\n');

async function sniffCases() {
  console.log('\n== 2. probeDirectFileSize: the sniff ==');
  const { probeDirectFileSize } = __internals;
  // (a) mpegurl content-type → manifest parse
  fakeFetch(() => RESP(MASTER, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } }));
  let r = await probeDirectFileSize('https://z.example/?payload=abc', 3000, null);
  ok(r?.hls?.variants?.length === 2, 'mpegurl content-type parses as master', `variants=${r?.hls?.variants?.length}`);
  ok(r?.hls?.variants?.[0]?.bandwidth === 7500000, 'variant bandwidth real', `${r?.hls?.variants?.[0]?.bandwidth}`);
  // (b) text/plain 200 (Range ignored, tiny body) with #EXTM3U head → manifest
  fakeFetch(() => RESP(MASTER, { headers: { 'content-type': 'text/plain' } }));
  r = await probeDirectFileSize('https://x.example/file', 3000, null);
  ok(r?.hls?.variants?.length === 2, 'small 200 with #EXTM3U head sniffs as master');
  // (c) real direct file: 206 + Content-Range → bytes (unchanged invariant)
  fakeFetch(() => RESP('', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/33107449856' } }));
  r = await probeDirectFileSize('https://cdn.example/movie.mkv', 3000, null);
  ok(r?.bytes === 33107449856, '206 Content-Range total → bytes', `${r?.bytes}`);
  // (d) 428 → retry without Range → 200 + big Content-Length
  let ranged = true;
  fakeFetch((url, opts) => {
    const hadRange = !!opts?.headers?.Range;
    if (hadRange && ranged) { ranged = false; return RESP('nope', { status: 428 }); }
    return RESP('', { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(9 * 1024 * 1024) } });
  });
  r = await probeDirectFileSize('https://cdn.example/range-gated.mkv', 3000, null);
  ok(r?.bytes === 9 * 1024 * 1024, '428 retry lands Content-Length bytes');
  // (e) html error page → null
  fakeFetch(() => RESP('<html>blocked</html>', { status: 403, headers: { 'content-type': 'text/html' } }));
  r = await probeDirectFileSize('https://wall.example/x', 3000, null);
  ok(r === null, 'html wall → null (fail-open)');
  // (f) big NON-manifest 200 stays bytes (old path untouched)
  fakeFetch(() => RESP('', { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(66 * 1024 * 1024 * 1024) } }));
  r = await probeDirectFileSize('https://cdn.example/big.mkv', 3000, null);
  ok(r?.bytes === 66 * 1024 * 1024 * 1024, 'big direct 200 → bytes unchanged');
}

// ── ③ probeMissingMeta end-to-end (stubbed fetch) ───────────────────────────
async function e2eCases() {
  console.log('\n== 3. probeMissingMeta: unknown-class cards gain REAL meta ==');
  __internals.probeCache.clear();
  fakeFetch((url) => {
    if (String(url).includes('zstream.example')) return RESP(MASTER, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
    return RESP('', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/1610612736' } });
  });
  const results = [
    mkResult('https://zstream.example/?payload=GqEv', { title: 'Inception 1080p', sourceId: 'cinecat' }, 'unknown'),
    mkResult('https://workers.example/d/abc123', { title: 'Movie 720p', sourceId: 'hindmovie' }, 'unknown'),
  ];
  const n = await probeMissingMeta(results, { windowMs: 2000 });
  ok(n >= 2, 'probe reports enriched cards', `n=${n}`);
  ok(results[0].meta.bandwidth === 20000000, 'sniffed master → REAL top-variant bandwidth (20Mbps class)', `${results[0].meta.bandwidth}`);
  ok(results[0].meta.height === 2160 || results[0].meta.height === 1080, 'sniffed master → real height', `${results[0].meta.height}`);
  ok(results[1].meta.bytes === 1610612736, 'sniffed direct → REAL bytes (1.5GB class)', `${results[1].meta.bytes}`);
  // cache replay: same targets, ZERO network — new objects, same fills
  const before = globalThis.fetch;
  let hits = 0;
  globalThis.fetch = async () => { hits++; throw new Error('must not fetch'); };
  const results2 = [
    mkResult('https://zstream.example/?payload=GqEv', { title: 'Inception 1080p' }, 'unknown'),
  ];
  const n2 = await probeMissingMeta(results2, { windowMs: 2000 });
  globalThis.fetch = before;
  ok(hits === 0 && results2[0].meta.bandwidth === 20000000, 'cache hit refills bandwidth with ZERO network', `fetches=${hits} n=${n2}`);
}

// ── ④ TTL / cache shape pins (source shape pins — memory §66) ───────────────
{
  console.log('\n== 4. cache TTL shape pins ==');
  const src = readFileSync(new URL('../src/utils/metaProbe.js', import.meta.url), 'utf8');
  ok(/const POSITIVE_TTL_MS = 12 \* 60 \* 60 \* 1000;/.test(src), 'positives cache 12h (size/bandwidth are static per URL)');
  ok(/const NEGATIVE_TTL_MS = 3 \* 60 \* 1000;/.test(src), 'negatives 3min (retry soon, stop hammering)');
  ok(/const PROBE_CACHE_MAX = 4000;/.test(src), 'cache cap 4000 (coverage accumulates)');
}

// ── ⑤ getRuntimeMinutes (stub fetcher) ──────────────────────────────────────
async function runtimeCases() {
  console.log('\n== 5. tmdb.getRuntimeMinutes ==');
  const calls = [];
  const fetcher = { json: async (ctx, url) => {
    calls.push(String(url));
    const p = String(url).replace(/^https:\/\/api\.themoviedb\.org\/3/, '');
    if (p === '/movie/27205') return { runtime: 148 };
    if (p === '/tv/93405/season/1/episode/1') return { runtime: 63 };
    if (p === '/tv/999/season/1/episode/1') { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; }
    if (p === '/tv/999') return { episode_run_time: [42] };
    if (p === '/movie/777') return { runtime: 0 };
    throw new Error('unexpected ' + p);
  } };
  const m1 = await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 27205 } });
  ok(m1 === 148, 'movie runtime', `${m1}`);
  const m2 = await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 93405 }, season: 1, episode: 1 });
  ok(m2 === 63, 'tv episode runtime', `${m2}`);
  const m3 = await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 999 }, season: 1, episode: 1 });
  ok(m3 === 42, 'episode fetch fails → show episode_run_time fallback', `${m3}`);
  const callsAfterCache = calls.length;
  await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 27205 } });
  ok(calls.length === callsAfterCache, 'second movie call rides the 24h cache', `calls=${calls.length}`);
  let threw = false;
  try { await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 777 } }); } catch { threw = true; }
  ok(threw, 'zero runtime → NotFoundError (caller fail-opens, nothing fabricated)');
  threw = false;
  try { await getRuntimeMinutes(fetcher, {}, { tmdbId: { id: 777 } }); } catch { threw = true; }
  ok(threw, 'negative result cached (no re-burst)');
}

// ── ⑥ estimate math + card rendering ────────────────────────────────────────
{
  console.log('\n== 6. finalize math + native card rendering ==');
  // enrichMeta §10c: bytes + parsed runtime → bitrateEstimate (pre-probe path)
  const r = mkResult('https://cdn.example/a.mkv', { bytes: 33107449856, releaseName: 'Movie.2026.1080p.WEB-DL.x264-1h48m' });
  enrichMeta(r);
  ok(r.meta.durationMinutes === 108, 'runtime parsed from release name', `${r.meta.durationMinutes}`);
  ok(r.meta.bitrateEstimate === Math.round((33107449856 * 8) / (108 * 60)), '§10c estimate = bytes×8÷runtime', `${r.meta.bitrateEstimate}`);
  // the exact finalize formulas (shape-pinned in StreamResolver source below)
  const bytes = 33107449856, rtSec = 148 * 60;
  ok(Math.round((bytes * 8) / rtSec) === 29826531, 'finalize: bytes+real-runtime → ~29.8 Mbps class (65.95GB over 148min)', `${Math.round((bytes * 8) / rtSec)}`);
  const bw = 7500000;
  ok(Math.round((bw * 148 * 60) / 8) === 8325000000, 'finalize: bandwidth+runtime → ~8.3GB est footprint', `${Math.round((bw * 148 * 60) / 8)}`);
  // native card renders both channels with the ~ honesty convention
  const t1 = buildNativeTitle(mkResult('https://cdn.example/a.mkv', { bytes: 33107449856, bitrateEstimate: 29826531 }));
  ok(/~\d+(\.\d+)? (Mbps|Kbps)/.test(t1), 'byte card renders ~Mbps speed line', JSON.stringify((t1.match(/~\d+(\.\d+)? (Mbps|Kbps)/) || [])[0] || ''));
  ok(t1.includes('💾'), 'byte card renders 💾 line');
  const t2 = buildNativeTitle(mkResult('https://cdn.example/master.m3u8', { bandwidth: 7500000, sizeEstimate: 8325000000 }, 'hls'));
  ok(/~7\.5 Mbps/.test(t2), 'HLS card renders ~7.5 Mbps (the user\'s exact example)', JSON.stringify(t2.split('\n')[1] || ''));
  ok(t2.includes('💾 ~') && t2.includes('(est)'), 'HLS card renders estimated size with (est) marker');
  const t3 = buildNativeTitle(mkResult('https://cdn.example/master.m3u8', { bandwidth: 7500000 }, 'hls'));
  ok(!t3.includes('💾'), 'no runtime known → NO fabricated size line');
  const resolverSrc = readFileSync(new URL('../src/utils/StreamResolver.js', import.meta.url), 'utf8');
  ok(/m\.bitrateEstimate = Math\.round\(\(m\.bytes \* 8\) \/ rtSec\)/.test(resolverSrc), 'finalize: bytes→bitrate pin (post-probe, both provenances)');
  ok(/m\.sizeEstimate = Math\.round\(\(m\.bandwidth \* rtSec\) \/ 8\)/.test(resolverSrc), 'finalize: bandwidth→size pin');
  ok(/await probeMissingMeta\(urlResults/.test(resolverSrc) && resolverSrc.indexOf('m.sizeEstimate = Math.round') > resolverSrc.indexOf('await probeMissingMeta(urlResults'), 'finalize runs AFTER the probe phase (probe-fed bytes get bitrates)');
}

// ── ⑦ vidy alternate egress ─────────────────────────────────────────────────
{
  console.log('\n== 7. vidy alternate egress (env wiring) ==');
  const { vidyProxyUrl, vidyProxyLogTag } = vidy._proxyInternals;
  const KEYS = ['VIDY_PROXY_URL', 'EGRESS_PROXY_URL'];
  const saved = KEYS.map((k) => process.env[k]);
  const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  try {
    KEYS.forEach((k) => setEnv(k, undefined));
    ok(vidyProxyUrl() === null, 'unset env → null (direct egress, today\'s behavior)');
    setEnv('VIDY_PROXY_URL', 'not a url');
    ok(vidyProxyUrl() === null, 'malformed → null (fail-open)');
    setEnv('VIDY_PROXY_URL', 'socks5://u:p@h:1080');
    ok(vidyProxyUrl() === null, 'socks refused (hpagent is http/https only)');
    setEnv('VIDY_PROXY_URL', 'http://user:secretpw@proxy.example:8080');
    const p = vidyProxyUrl();
    ok(/^http:\/\/user:secretpw@proxy\.example:8080\/$/.test(p || ''), 'valid http proxy → passed to got-scraping intact');
    const tag = vidyProxyLogTag();
    ok(tag === 'http://proxy.example:8080 (auth)', 'log tag is host-only — credentials NEVER logged', tag);
    ok(!String(tag).includes('secretpw'), 'tag contains no credential material');
    setEnv('VIDY_PROXY_URL', undefined);
    setEnv('EGRESS_PROXY_URL', 'https://generic.example:3128');
    ok(vidyProxyUrl() === 'https://generic.example:3128/', 'generic EGRESS_PROXY_URL fallback works');
    const src = readFileSync(new URL('../src/nuvio/vidy.cjs', import.meta.url), 'utf8');
    // Task 476 re-aim: the chain runs one hop through runGs — proxyUrl rides
    // only non-relayed hops; relay hops never carry it (417 law preserved).
    ok(/\.\.\.\(relayed \|\| !proxyUrl \? \{\} : \{ proxyUrl \}\)/.test(src), 'fetchText passes proxyUrl into got-scraping on direct hops only (relay hops bare)');
    ok(/isCfBlockResponse\(direct\.status, direct\.body\)/.test(src), 'Task 476: builtin relay chain flips only on a real CF block page');
    ok(/BUILTIN_RELAY_PREFIX = 'https:\/\/cors\.eu\.org\/'/.test(src), 'Task 476: measured builtin relay constant');
    ok(/refuses this egress|IP-gates this egress/.test(src), 'sweep note names the egress in use (armed names it, direct says IP-gates)');
    // Task 417: VIDY_RELAY_URL prefix-relay mode (free CF-Worker shape)
    const { vidyRelayPrefix, vidyEgressMode } = vidy._proxyInternals;
    const RKEYS = ['VIDY_RELAY_URL', 'EGRESS_RELAY_URL', 'VIDY_PROXY_URL', 'EGRESS_PROXY_URL'];
    const rsaved = RKEYS.map((k) => process.env[k]);
    try {
      RKEYS.forEach((k) => setEnv(k, undefined));
      ok(vidyRelayPrefix() === null && vidyEgressMode() === 'direct', 'no relay env → direct mode');
      setEnv('VIDY_RELAY_URL', 'https://my-worker.example.workers.dev/?url=');
      ok(vidyRelayPrefix() === 'https://my-worker.example.workers.dev/?url=', 'relay prefix preserved verbatim (bare ?url= survives)');
      ok(vidyEgressMode() === 'relay', 'relay mode detected');
      ok(vidyProxyLogTag() === 'https://my-worker.example.workers.dev', 'relay log tag is host-only');
      setEnv('VIDY_RELAY_URL', 'javascript:alert(1)');
      ok(vidyEgressMode() === 'direct', 'non-http relay scheme refused (fail-open)');
      setEnv('VIDY_RELAY_URL', 'not a url');
      ok(vidyRelayPrefix() === null, 'malformed relay → null (fail-open)');
      setEnv('VIDY_RELAY_URL', undefined);
      setEnv('EGRESS_RELAY_URL', 'https://generic-relay.example/relay?u=');
      ok(vidyRelayPrefix() === 'https://generic-relay.example/relay?u=', 'generic EGRESS_RELAY_URL fallback works');
      setEnv('EGRESS_RELAY_URL', undefined);
      setEnv('VIDY_RELAY_URL', 'https://relay.example/?url=');
      setEnv('VIDY_PROXY_URL', 'http://p.example:8080');
      ok(vidyEgressMode() === 'relay', 'precedence: relay wins over proxy when both armed');
      ok(/viaRelay = \(prefix\) => runGs\(prefix \+ encodeURIComponent\(url\.href\), true\)/.test(src), 'fetchText appends the encoded target to the relay prefix (Task 476 chain shape)');
      ok(/assertPublicProbeEntry\(requestUrl\)/.test(src), 'entry assert guards the CONNECT host — relay prefix or target (Task 390 parity, Task 476 chain)');
    } finally {
      RKEYS.forEach((k, i) => setEnv(k, rsaved[i] === undefined ? undefined : rsaved[i]));
    }
  } finally {
    setEnv('VIDY_PROXY_URL', saved[0]);
    setEnv('EGRESS_PROXY_URL', saved[1]);
  }
}

console.log(`\n${pass} pass / ${fail} fail`);
process.on('exit', () => process.exit(fail ? 1 : 0));
