#!/usr/bin/env node
// Task 210 — intercept outgoing http(s) requests to log exact headers used.
const http = require('http');
const https = require('https');

function patch(mod, name) {
  const orig = mod.request;
  mod.request = function (urlOrOpts, optsOrCb, maybeCb) {
    let opts = urlOrOpts;
    if (urlOrOpts && typeof urlOrOpts !== 'object') opts = optsOrCb;
    try {
      const hdrs = (opts && opts.headers) || {};
      const host = (opts && opts.hostname) || hdrs.host;
      if (host && host.includes('multishows')) {
        console.log(`[${name}] ${opts.method || 'GET'} ${host}${opts.path || ''}`);
        for (const [k, v] of Object.entries(hdrs)) console.log(`   ${k}: ${String(v).slice(0, 90)}`);
      }
    } catch { }
    return orig.apply(this, arguments);
  };
}
patch(http, 'http');
patch(https, 'https');

(async () => {
  const mod = require('/home/z/my-project/phoenix-analysis/src/nuvio/multishows.cjs');
  console.log('=== module fetchSitePage ===');
  const a = await mod.fetchSitePage('/search/DebugProbe');
  console.log('module got:', a.length, 'B | wait?', a.includes('One moment'));

  console.log('\n=== manual got14 ===');
  const got14 = (await import('got')).got;
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const H = { 'user-agent': UA, 'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' };
  const r = await got14('https://multishows.top/search/DebugProbe2', { headers: H, throwHttpErrors: false, followRedirect: true, timeout: { request: 25000 } });
  console.log('manual got:', String(r.body).length, 'B | wait?', String(r.body).includes('One moment'));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
