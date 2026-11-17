#!/usr/bin/env node
// Task 591 — full route census probe. Research/verification only; changes nothing.
// Usage: node scripts/task591_census.mjs [baseUrl]
// Probes every GET route from the router table with sane inputs; flags any 5xx as a bug candidate.
// Auth-gated routes are EXPECTED to answer 401/403/404 — those are fine; 5xx is not.

const BASE = process.argv[2] || 'http://127.0.0.1:7163';
const DUMMY_UUID = '00000000-0000-4000-8000-000000000000';

// [label, path, expectClass] expectClass: 'ok' | 'client' (4xx fine) | 'any' (only 5xx is a bug)
const ROUTES = [
  ['health', '/health', 'ok'],
  ['manifest', '/manifest.json', 'ok'],
  ['configure', '/configure', 'ok'],
  ['configure.html public', '/public/configure.html', 'ok'],
  ['configure.js public', '/public/configure.js', 'ok'],
  ['configure.css public', '/public/configure.css', 'ok'],
  ['boot-eyes.js', '/public/boot-eyes.js', 'ok'],
  ['formatter-engine.js', '/public/formatter-engine.js', 'ok'],
  ['subWipeGuard.js', '/public/subWipeGuard.js', 'ok'],
  ['logo.png', '/public/logo.png', 'ok'],
  ['logo-phoenix.png', '/public/logo-phoenix.png', 'ok'],
  ['react.mjs', '/public/vendor/react.mjs', 'ok'],
  ['react-dom.mjs', '/public/vendor/react-dom.mjs', 'ok'],
  ['react-dom-client.mjs', '/public/vendor/react-dom-client.mjs', 'ok'],
  ['scheduler.mjs', '/public/vendor/scheduler.mjs', 'ok'],
  ['status', '/status', 'ok'],
  ['status/data', '/status/data', 'ok'],
  ['sources.json', '/sources.json', 'ok'],
  ['upload', '/upload', 'ok'],
  ['upload.html public', '/public/upload.html', 'ok'],
  ['subfix', '/subfix', 'any'],
  ['extract', '/extract', 'any'],
  ['proxy', '/proxy', 'client'],
  ['range-proxy', '/range-proxy', 'client'],
  ['stream movie', '/stream/movie/tt0111161.json', 'ok'],
  ['stream series', '/stream/series/tt0944947:1:1.json', 'ok'],
  ['subtitles movie', '/subtitles/movie/tt0111161.json', 'ok'],
  ['subtitles series', '/subtitles/series/tt0944947:1:1.json', 'ok'],
  ['subtitle-file forged', '/subtitle-file/AAAA.forged.ref', 'client'],
  ['api status', '/api/status', 'ok'],
  ['api proxy-config', '/api/proxy-config', 'ok'],
  ['api addon-info', '/api/config/addon-info', 'ok'],
  ['api manifest-config dummy', `/api/manifest-config/${DUMMY_UUID}`, 'client'],
  ['api install-hints dummy', `/api/install-hints/${DUMMY_UUID}`, 'client'],
  ['api is-trusted dummy', `/api/config/is-trusted/${DUMMY_UUID}`, 'client'],
  ['api config GET dummy sid', `/api/config/${DUMMY_UUID}`, 'client'],
  ['api config load dummy', `/api/config/load/${DUMMY_UUID}`, 'client'],
  ['api activity dummy', `/api/activity/${DUMMY_UUID}`, 'client'],
  ['api user GET (wrong method)', '/api/user', 'client'],
  ['stremio manifest dummy', `/stremio/${DUMMY_UUID}/manifest.json`, 'client'],
  ['uuid manifest dummy', `/${DUMMY_UUID}/manifest.json`, 'client'],
  ['uuid stream dummy', `/${DUMMY_UUID}/stream/movie/tt0111161.json`, 'client'],
  ['uuid configure', `/${DUMMY_UUID}/configure`, 'client'],
  ['debug env', '/debug/env', 'any'],
  ['debug subs', '/debug/subs', 'any'],
  ['debug streamcache', '/debug/streamcache', 'any'],
  ['debug monitor-history', '/debug/monitor-history', 'any'],
  ['debug configsync', '/debug/configsync', 'any'],
  ['debug anilist-gate', '/debug/anilist-gate', 'any'],
  ['debug egresswatch', '/debug/egresswatch', 'any'],
  ['debug userstore', '/debug/userstore', 'any'],
  ['debug seekgate', '/debug/seekgate', 'any'],
  ['debug source atlantic', '/debug/source/atlantic?type=movie&id=tt0111161&wait=6000', 'any'],
  ['debug stream', '/debug/stream?type=movie&id=tt0111161', 'any'],
  ['debug rawfetch', '/debug/rawfetch', 'any'],
  ['dl bad payload', '/dl/AAAA', 'client'],
  ['gotaku bad seg', '/gotaku/seg/AAAA', 'client'],
  ['gotaku bad hls', '/gotaku/hls/AAAA', 'client'],
  ['dashbridge bad master', '/dashbridge/master/AAAA', 'client'],
  ['dashbridge bad seg', '/dashbridge/seg/AAAA', 'client'],
  ['well-known security.txt', '/.well-known/security.txt', 'ok'],
  ['security.txt', '/security.txt', 'ok'],
  ['404 unknown', '/definitely-not-a-route-591', 'client'],
];

const results = [];
let bugs = 0;
for (const [label, path, cls] of ROUTES) {
  const t0 = Date.now();
  let status = 0, err = null;
  try {
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 45000);
    const r = await fetch(BASE + path, { signal: ac.signal, redirect: 'manual' });
    clearTimeout(to);
    status = r.status;
    // drain body to free the socket
    await r.text().catch(() => '');
  } catch (e) {
    err = e && e.message ? e.message : String(e);
  }
  const ms = Date.now() - t0;
  const is5xx = status >= 500;
  const verdict = err ? `ERR(${err})` : is5xx ? 'BUG-5xx' : 'ok';
  if (is5xx || err) bugs++;
  results.push({ label, path, status, ms, verdict });
  console.log(`${verdict.padEnd(10)} ${String(status).padEnd(4)} ${String(ms).padStart(6)}ms  ${label}  ${path}`);
}
console.log(`\nCENSUS: ${ROUTES.length} routes, ${bugs} flagged (5xx/transport), ${ROUTES.length - bugs} clean`);
