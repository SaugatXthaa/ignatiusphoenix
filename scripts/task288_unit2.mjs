// Task 288b — mreq rung-1 contract test with a mock Fetcher (proves the
// textPost string-unwrap fix: POST must read the FULL response object).
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// The addon Fetcher's real shapes:
//   fetch()/fetchWithTimeout() → {status, statusText, headers, data}
//   textPost() → data STRING (the unwrap that broke v1.9.68)
class MockFetcher {
  constructor(postStatus, postBody) {
    this.postStatus = postStatus;
    this.postBody = postBody;
    this.calls = [];
  }
  async fetch(ctx, url, options = {}) {
    this.calls.push({ method: options.method || 'GET', href: url.href });
    if (options.method === 'POST') {
      return { status: this.postStatus, statusText: 'OK', headers: { 'set-cookie': ['a=1; Path=/'] }, data: this.postBody };
    }
    return { status: 200, statusText: 'OK', headers: {}, data: 'home-html' };
  }
  async fetchWithTimeout(ctx, url, options = {}) {
    return this.fetch(ctx, url, options);
  }
}

// Direct mreq access — exported? No: mreq is internal. Test via getStreams'
// observable behavior instead: mock fetcher returns a full token chain.
// Simpler: exercise through createSession indirectly is not exported either.
// → Use the exported getStreams with a mock fetcher that completes the FULL
// session + server chain, and assert the cards come out.
const TOKEN = JSON.stringify({ token: 'req-tok-1' });
const INIT = JSON.stringify({ success: true, token: 'play-tok-1' });
const ENC = JSON.stringify({ url: '/api/stream-encrypted?x=1' });
const STREAM = JSON.stringify({ success: true, data: { stream_url: 'https://cdn.mapple-test.example/hls/master.m3u8' } });
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160',
  'v2160/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080',
  'v1080/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720',
  'v720/index.m3u8',
].join('\n');
const VARIANT = ['#EXTM3U', '#EXTINF:6,', 'seg_0.ts'].join('\n');

function makeFullFetcher() {
  const fetcher = new MockFetcher();
  fetcher.fetch = async (ctx, url, options = {}) => {
    const href = url.href;
    const method = options.method || 'GET';
    fetcher.calls.push({ method, href });
    const resp = (status, data, cookies) => ({ status, statusText: 'OK', headers: cookies ? { 'set-cookie': cookies } : {}, data });
    if (href === 'https://mapple.fun/') return resp(200, 'home-html', ['cf=1; Path=/']);
    if (href.startsWith('https://mapple.fun/api/request-token')) return resp(200, TOKEN, ['t=2; Path=/']);
    if (href.startsWith('https://mapple.fun/api/playback-init')) return resp(200, INIT);
    if (href.startsWith('https://mapple.fun/api/encrypt')) {
      // the server selection rides the POST BODY (options.data JSON) — keying
      // it off the URL gave every server the same CDN paths and let the
      // cross-server dedupe race decide the winner (test-design flake)
      let src = 'mapple';
      try { src = String(JSON.parse(options.data || '{}')?.data?.source || 'mapple'); } catch { /* keep default */ }
      const host = { mapple: 'zeus', s10: 'prom', s12: 'pers', s25: 'pose' }[src] || src;
      return resp(200, JSON.stringify({ url: '/api/stream-encrypted?x=1&src=' + host }));
    }
    if (href.startsWith('https://mapple.fun/api/stream-encrypted')) {
      const host = (href.match(/src=([^&]+)/) || [])[1] || 'zeus';
      return resp(200, JSON.stringify({ success: true, data: { stream_url: `https://cdn.mapple-test.example/hls/${host}/master.m3u8` } }));
    }
    if (href.startsWith('https://cdn.mapple-test.example/hls/')) {
      if (href.endsWith('master.m3u8')) return resp(200, MASTER);
      return resp(200, VARIANT);
    }
    return resp(404, 'nope');
  };
  return fetcher;
}

// happy path: full chain → 2 variant cards (no audio groups)
{
  const fetcher = makeFullFetcher();
  const streams = await M.getStreams('27205', 'movie', null, null, {
    title: 'Inception', year: '2010', hostUrl: 'https://addon.example', fetcher, ctx: {},
  });
  ok('full chain produces 12 variant cards (4 servers × 3 variants)', streams.length === 12, JSON.stringify(streams.map(s => s.title)));
  ok('POSTs rode fetcher.fetch (full-object contract)', fetcher.calls.some(c => c.method === 'POST' && c.href.includes('request-token')));
  const zeus4k = streams.find(s => s.quality === '4K' && s.title.includes('Zeus'));
  ok('Zeus 4K card exists', Boolean(zeus4k), JSON.stringify(streams.map(s => s.title)));
  ok('cards carry playback headers', zeus4k.headers && zeus4k.headers.Referer === 'https://mapple.fun/');
  ok('card url is the per-server variant (not master)', zeus4k.url.includes('/zeus/v2160/index.m3u8'), zeus4k.url);
}

// PoW path: first init requires PoW, second succeeds
{
  const fetcher = makeFullFetcher();
  let initCalls = 0;
  const realFetch = fetcher.fetch.bind(fetcher);
  fetcher.fetch = async (ctx, url, options = {}) => {
    if (url.href.startsWith('https://mapple.fun/api/playback-init')) {
      initCalls++;
      if (initCalls === 1) return { status: 200, statusText: 'OK', headers: {}, data: JSON.stringify({ requiresPow: true, pow: { challengeId: 'c1', challenge: 'pow-test', difficulty: 12 } }) };
    }
    return realFetch(ctx, url, options);
  };
  const streams = await M.getStreams('27205', 'movie', null, null, {
    title: 'Inception', year: '2010', hostUrl: 'https://addon.example', fetcher, ctx: {},
  });
  ok('PoW path: init called twice, cards still produced', initCalls === 2 && streams.length === 12, `initCalls=${initCalls} cards=${streams.length}`);
}

// audio-group master ships the master card with audioTracks
{
  const fetcher = makeFullFetcher();
  const realFetch = fetcher.fetch.bind(fetcher);
  fetcher.fetch = async (ctx, url, options = {}) => {
    const r = await realFetch(ctx, url, options);
    if (url.href.startsWith('https://cdn.mapple-test.example/hls/') && url.href.endsWith('master.m3u8')) {
      return { ...r, data: [
        '#EXTM3U',
        '#EXT-X-MEDIA:TYPE=SUBTITLES,NAME="English",LANGUAGE="en",URI="/subs/en.vtt"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Japanese",LANGUAGE="ja",URI="/aud/ja.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",URI="/aud/en.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160,AUDIO="a"',
        'v2160/index.m3u8',
      ].join('\n') };
    }
    return r;
  };
  const streams = await M.getStreams('27205', 'movie', null, null, {
    title: 'Inception', year: '2010', hostUrl: 'https://addon.example', fetcher, ctx: {},
  });
  ok('audio-group masters: one master card per server', streams.length === 4, JSON.stringify(streams.map(s => s.url)));
  const zeusMaster = streams.find(s => /zeus/.test(String(s.url)));
  ok('master card is Multi-Audio labeled', /Multi-Audio/.test(zeusMaster?.title || ''), zeusMaster?.title);
  ok('master card carries audioTracks [ja, en]', JSON.stringify(zeusMaster?.audioTracks) === '["ja","en"]', JSON.stringify(zeusMaster?.audioTracks));
  ok('subtitle wrapped through /proxy', zeusMaster?.subtitles?.[0]?.url.startsWith('https://addon.example/proxy?'), zeusMaster?.subtitles?.[0]?.url);
}

// challenge on home → honest zero
{
  const fetcher = makeFullFetcher();
  const realFetch = fetcher.fetch.bind(fetcher);
  fetcher.fetch = async (ctx, url, options = {}) => {
    if (url.href === 'https://mapple.fun/') return { status: 403, statusText: '', headers: {}, data: '<title>Just a moment...</title>' };
    return realFetch(ctx, url, options);
  };
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('CF challenge on home → honest zero', Array.isArray(streams) && streams.length === 0);
}

// playback-unavailable marker → server dropped
{
  const fetcher = makeFullFetcher();
  const realFetch = fetcher.fetch.bind(fetcher);
  fetcher.fetch = async (ctx, url, options = {}) => {
    if (url.href.startsWith('https://mapple.fun/api/stream-encrypted')) {
      return { status: 200, statusText: 'OK', headers: {}, data: JSON.stringify({ success: true, data: { stream_url: 'https://x/playback-unavailable' } }) };
    }
    return realFetch(ctx, url, options);
  };
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('playback-unavailable → honest zero', Array.isArray(streams) && streams.length === 0);
}

// splash placeholder in variant tree → server dropped (Task 287 doctrine)
{
  const fetcher = makeFullFetcher();
  const realFetch = fetcher.fetch.bind(fetcher);
  fetcher.fetch = async (ctx, url, options = {}) => {
    if (url.href.includes('v2160/index.m3u8')) {
      return { status: 200, statusText: 'OK', headers: {}, data: '#EXTM3U\n#EXTINF:6,\nhttps://evil.example/edge-abc123/seg_0.ts' };
    }
    return realFetch(ctx, url, options);
  };
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('placeholder variant tree → whole server dropped (no unvalidated cards)', Array.isArray(streams) && streams.length === 0, JSON.stringify(streams.map(s => s.quality)));
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
