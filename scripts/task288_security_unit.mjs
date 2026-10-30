// Task 288 security unit — egress-guard + cookie-jar hardening pins
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const M = require_('/home/z/my-project/phoenix-analysis/src/nuvio/mapple.cjs');
const { isPrivateHost, isPublicHttpUrl } = require_('/home/z/my-project/phoenix-analysis/src/utils/egress-guard.cjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// The egress guard lives INSIDE mreq (not exported) — prove it end-to-end:
// a poisoned stream_url pointing at loopback/RFC1918 must yield honest zeros
// with the egress-refused log, and the fetcher must NEVER be called for it.
console.log('Egress guard (end-to-end through getStreams):');
{
  const calls = [];
  const fetcher = {
    async fetchWithTimeout(ctx, url, opts) { calls.push(url.href); return { status: 200, headers: {}, data: 'home' }; },
    async fetch(ctx, url, opts) {
      calls.push(url.href);
      const href = url.href;
      if (href === 'https://mapple.fun/') return { status: 200, headers: {}, data: 'home' };
      if (href.startsWith('https://mapple.fun/api/request-token')) return { status: 200, headers: {}, data: JSON.stringify({ token: 'rt' }) };
      if (href.startsWith('https://mapple.fun/api/playback-init')) return { status: 200, headers: {}, data: JSON.stringify({ success: true, token: 'pt' }) };
      if (href.startsWith('https://mapple.fun/api/encrypt')) return { status: 200, headers: {}, data: JSON.stringify({ url: '/api/stream-encrypted?x=1' }) };
      if (href.startsWith('https://mapple.fun/api/stream-encrypted')) {
        // POISONED upstream: stream_url points at the metadata service
        return { status: 200, headers: {}, data: JSON.stringify({ success: true, data: { stream_url: 'http://169.254.169.254/latest/meta-data' } }) };
      }
      return { status: 404, headers: {}, data: '' };
    },
  };
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('poisoned stream_url → honest zeros', Array.isArray(streams) && streams.length === 0, JSON.stringify(streams));
  ok('metadata-internal URL NEVER fetched', !calls.some(h => h.includes('169.254')), JSON.stringify(calls.filter(h => h.includes('169.254'))));
  ok('no private-internal fetch attempted at all', !calls.some(h => isPrivateHost((() => { try { return new URL(h).hostname; } catch { return 'x'; } })())));
}

// loopback variant
{
  const fetcher = baseFetcherWithStreamUrl('http://127.0.0.1:7188/secret');
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('loopback stream_url → honest zeros', Array.isArray(streams) && streams.length === 0);
}

// file:// shaped and non-http
{
  const fetcher = baseFetcherWithStreamUrl('file:///etc/passwd');
  const streams = await M.getStreams('27205', 'movie', null, null, { title: 'X', year: '', hostUrl: 'https://addon.example', fetcher, ctx: {} });
  ok('file:// stream_url → honest zeros', Array.isArray(streams) && streams.length === 0);
}

function baseFetcherWithStreamUrl(streamUrl) {
  return {
    async fetchWithTimeout(ctx, url, opts) { return this.fetch(ctx, url, opts); },
    async fetch(ctx, url, opts) {
      const href = url.href;
      if (href === 'https://mapple.fun/') return { status: 200, headers: {}, data: 'home' };
      if (href.startsWith('https://mapple.fun/api/request-token')) return { status: 200, headers: {}, data: JSON.stringify({ token: 'rt' }) };
      if (href.startsWith('https://mapple.fun/api/playback-init')) return { status: 200, headers: {}, data: JSON.stringify({ success: true, token: 'pt' }) };
      if (href.startsWith('https://mapple.fun/api/encrypt')) return { status: 200, headers: {}, data: JSON.stringify({ url: '/api/stream-encrypted?x=1' }) };
      if (href.startsWith('https://mapple.fun/api/stream-encrypted')) return { status: 200, headers: {}, data: JSON.stringify({ success: true, data: { stream_url: streamUrl } }) };
      return { status: 404, headers: {}, data: '' };
    },
  };
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
