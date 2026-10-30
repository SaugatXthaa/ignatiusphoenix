// Task 197: pixeldrain bypass (cdn.pixeldrain.eu.cc) — unit + route + resolver e2e
// Part A  unit: pdBypassTarget mapping shapes
// Part B  route: /range-proxy against the REAL bypass CDN (range translation,
//              node re-roll, fallback param, dead-file pass-through)
// Part C  resolver: /stream/movie/tt1375666.json — pixeldrain cards MUST ship
//              wrapped (no bare pixeldrain hosts), one live Range fetch proving
//              the whole chain delivers real video bytes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { pdBypassTarget } = await import('/home/z/my-project/phoenix-analysis/src/utils/StreamResolver.js');

let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${extra}`); } };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// ─────────────────────────────────────────────── Part A: mapping unit tests
{
  const cases = [
    // [input url, expected bypass href, expected origin href]
    ['https://pixeldrain.com/u/AbC123', 'https://cdn.pixeldrain.eu.cc/AbC123', 'https://pixeldrain.com/api/file/AbC123'],
    ['https://pixeldrain.dev/api/file/8ZYXNSM8', 'https://cdn.pixeldrain.eu.cc/8ZYXNSM8', 'https://pixeldrain.com/api/file/8ZYXNSM8'],
    ['https://pixeldrain.dev/api/file/6mdZVzQC?download', 'https://cdn.pixeldrain.eu.cc/6mdZVzQC', 'https://pixeldrain.com/api/file/6mdZVzQC'],
    ['https://pixeldrain.com/api/file/QNUnFNXf?download=1', 'https://cdn.pixeldrain.eu.cc/QNUnFNXf', 'https://pixeldrain.com/api/file/QNUnFNXf'],
    ['https://pixeldrain.net/u/XWV7DA7V', 'https://cdn.pixeldrain.eu.cc/XWV7DA7V', 'https://pixeldrain.com/api/file/XWV7DA7V'],
    ['https://pixeldra.in/u/bHfvUQQA', 'https://cdn.pixeldrain.eu.cc/bHfvUQQA', 'https://pixeldrain.com/api/file/bHfvUQQA'],
    ['https://pixeldrain.com/d/dir123/movie.mkv', 'https://cdn.pixeldrain.eu.cc/dir123/movie.mkv', 'https://pixeldrain.com/d/dir123/movie.mkv'],
    ['https://pixeldrain.com/l/listabc', 'https://cdn.pixeldrain.eu.cc/zip/listabc', 'https://pixeldrain.com/l/listabc'],
  ];
  for (const [input, wantBypass, wantOrigin] of cases) {
    const got = pdBypassTarget(new URL(input));
    t(`map ${input}`, !!got && got.bypass.href === wantBypass && got.origin.href === wantOrigin,
      `got ${got ? got.bypass.href : 'null'}`);
  }
  const negatives = [
    'https://pixeldrain.com/u/',                       // no id
    'https://pixeldrain.com/api/list/listabc',         // api list (not a file)
    'https://fakekedrain.com/u/AbC123',                // lookalike host
    'https://cdn.pixeldrain.eu.cc/AbC123',             // already-bypass host is NOT an origin
    'https://pixeldrain.com/',                         // bare host
  ];
  for (const input of negatives) {
    t(`reject ${input}`, pdBypassTarget(new URL(input)) === null);
  }
  // trailing slash + subdomain tolerance
  const tsl = pdBypassTarget(new URL('https://pixeldrain.com/u/AbC123/'));
  t('trailing slash tolerated', !!tsl && tsl.bypass.href === 'https://cdn.pixeldrain.eu.cc/AbC123');
  const sub = pdBypassTarget(new URL('https://www.pixeldrain.com/api/file/AbC123'));
  t('subdomain tolerated', !!sub && sub.bypass.href === 'https://cdn.pixeldrain.eu.cc/AbC123');
}

// ─────────────────────────────────────────────── Part B + C: boot the addon
const { spawn } = await import('child_process');
const PORT = 7783;
const addon = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT), NO_PREWARM: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const bootLog = [];
addon.stdout.on('data', d => bootLog.push(d.toString()));
addon.stderr.on('data', d => bootLog.push(d.toString()));
const base = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(base + '/health'); if (r.ok) { up = true; break; } } catch {}
  await wait(500);
}
t('addon boots', up);
if (!up) { console.log(bootLog.join('').slice(-2000)); process.exit(1); }

// A real, live pixeldrain file (measured 206 video/matroska, 570MB — Inception)
const LIVE_ID = '8ZYXNSM8';
const BYPASS = `https://cdn.pixeldrain.eu.cc/${LIVE_ID}`;
const ORIGIN = `https://pixeldrain.com/api/file/${LIVE_ID}`;

try {
  // B1: ranged fetch through the wrapper against the REAL bypass — 206 + magic
  {
    const wrap = `${base}/range-proxy?url=${encodeURIComponent(BYPASS)}&fallback=${encodeURIComponent(ORIGIN)}`;
    const r = await fetch(wrap, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(60000) });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get('content-type') || '';
    const magic = buf.subarray(0, 4).toString('hex');
    t('B1 wrapper Range 0-1023 → 206', r.status === 206, `status=${r.status}`);
    t('B1 content-range correct', r.headers.get('content-range') === `bytes 0-1023/570170945`, `got ${r.headers.get('content-range')}`);
    t('B1 content-type video/*', /^video\//i.test(ct), `ct=${ct}`);
    t('B1 EBML magic', magic === '1a45dfa3', `magic=${magic} len=${buf.length}`);
    t('B1 CORS open', r.headers.get('access-control-allow-origin') === '*');
  }

  // B2: deep seek (100MB in) — re-roll path or, on a hopeless last roll,
  // origin fallback (both must yield an honest 206). 100MB > 24MB skip budget,
  // so a reset here would mean BOTH the bypass rolls AND the origin failed.
  {
    let done = false, rr = null, buf = null, err = null;
    for (let i = 0; i < 2 && !done; i++) {
      try {
        const wrap = `${base}/range-proxy?url=${encodeURIComponent(BYPASS)}&fallback=${encodeURIComponent(ORIGIN)}`;
        rr = await fetch(wrap, { headers: { Range: 'bytes=100000000-100000999' }, signal: AbortSignal.timeout(120000) });
        buf = Buffer.alloc(0);
        if ((parseInt(rr.headers.get('content-length') || '0', 10) || 0) <= 2000) {
          buf = Buffer.from(await rr.arrayBuffer());
        }
        done = rr.status === 206 && buf.length === 1000;
      } catch (e) { err = e; }
    }
    t('B2 deep seek → 206 (re-roll/origin fallback)', done,
      `status=${rr?.status} len=${buf?.length} err=${err?.message || err?.cause?.code || ''} cr=${rr?.headers?.get('content-range')}`);
    t('B2 content-range correct', rr?.headers?.get('content-range') === 'bytes 100000000-100000999/570170945', `got ${rr?.headers?.get('content-range')}`);
  }

  // B3: no-Range → honest 200 with full CL (abort after headers)
  {
    const ac = new AbortController();
    const wrap = `${base}/range-proxy?url=${encodeURIComponent(BYPASS)}`;
    const r = await fetch(wrap, { signal: ac.signal });
    const cl = r.headers.get('content-length');
    ac.abort();
    t('B3 no-Range → 200 + full CL', r.status === 200 && cl === '570170945', `status=${r.status} cl=${cl}`);
  }

  // B4: fallback param — primary unreachable (connect-refused ×3) → origin 206
  {
    const wrap = `${base}/range-proxy?url=${encodeURIComponent('http://127.0.0.1:1/dead')}&fallback=${encodeURIComponent(ORIGIN)}`;
    const t0 = Date.now();
    const r = await fetch(wrap, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(90000) });
    const buf = Buffer.from(await r.arrayBuffer());
    t('B4 fallback engages on primary down', r.status === 206 && buf.length === 1024,
      `status=${r.status} len=${buf.length} ${Date.now() - t0}ms`);
    t('B4 fallback serves real video bytes', buf.subarray(0, 4).toString('hex') === '1a45dfa3', `magic=${buf.subarray(0, 4).toString('hex')}`);
  }

  // B5: dead file → honest 404 pass-through (no fallback on 404)
  {
    const wrap = `${base}/range-proxy?url=${encodeURIComponent('https://cdn.pixeldrain.eu.cc/DEADID123')}&fallback=${encodeURIComponent('https://pixeldrain.com/api/file/DEADID123')}`;
    const r = await fetch(wrap, { signal: AbortSignal.timeout(60000) });
    await r.text().catch(() => {});
    t('B5 dead file → 404 pass-through', r.status === 404, `status=${r.status}`);
  }

  // C: resolver e2e — Inception. Pixeldrain finals MUST be wrapped now.
  let cards = [];
  {
    console.log('C: resolving /stream/movie/tt1375666.json (sources sweep ~35s)…');
    const r = await fetch(`${base}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(180000) });
    const j = await r.json();
    cards = j.streams || [];
    t('C stream resolves with cards', cards.length > 20, `cards=${cards.length}`);

    const bare = cards.filter(s => {
      try { return /(^|\.)pixeldrain\.(com|dev|net)$|^pixeldra\.in$/i.test(new URL(s.url).hostname); } catch { return false; }
    });
    t('C ZERO bare pixeldrain cards (all wrapped)', bare.length === 0, `bare=${bare.length} ${bare[0]?.url?.slice(0, 90) || ''}`);

    const wrapped = cards.filter(s => {
      try {
        const u = new URL(s.url);
        return u.pathname === '/range-proxy' && new URL(u.searchParams.get('url')).hostname === 'cdn.pixeldrain.eu.cc';
      } catch { return false; }
    });
    t('C pixeldrain cards wrapped via bypass CDN', wrapped.length >= 1, `wrapped=${wrapped.length}`);
    const withFallback = wrapped.filter(s => {
      try { return new URL(s.url).searchParams.get('fallback')?.startsWith('https://pixeldrain.com/api/file/'); } catch { return false; }
    });
    t('C wrappers carry origin fallback param', withFallback.length === wrapped.length && wrapped.length > 0, `${withFallback.length}/${wrapped.length}`);
    const noHeaders = wrapped.every(s => !s.behaviorHints?.proxyHeaders);
    t('C wrapped cards carry no proxyHeaders', noHeaders);

    // C-live: fetch one wrapped card with Range — the FULL chain (card → our
    // range-proxy → bypass CDN → real video bytes). Rebuild the wrapper
    // against the LOCAL base (ctx.hostUrl may bake in a configured domain).
    if (wrapped.length) {
      const src = new URL(wrapped[0].url);
      const wurl = new URL('/range-proxy', base);
      wurl.searchParams.set('url', src.searchParams.get('url'));
      if (src.searchParams.get('fallback')) wurl.searchParams.set('fallback', src.searchParams.get('fallback'));
      const r = await fetch(wurl, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(90000) });
      const buf = Buffer.from(await r.arrayBuffer());
      const magic = buf.subarray(0, 4).toString('hex');
      t('C-live wrapped card serves 206 video', r.status === 206 && /^video\//i.test(r.headers.get('content-type') || ''), `status=${r.status} ct=${r.headers.get('content-type')}`);
      t('C-live wrapped card serves real video magic', magic === '1a45dfa3' || magic === '66747970', `magic=${magic}`);
    }
    const labels = wrapped.slice(0, 3).map(s => s._src).join(',');
    console.log(`   wrapped card sources: ${labels}`);
  }
} catch (e) {
  fail++;
  console.log('FAIL suite error:', e?.message || e);
} finally {
  try { addon.kill(); } catch {}
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
