// StellarRip quick decision probe — is the playback-verification (PoW) chain
// back up? One title (Inception), auth chain only: request-token →
// playback-init(+PoW). ~30s. Exit 0 = BACK UP, 1 = still down.
// Transport identical to task155 harness: got-scraping primary, curl fallback.

import { execFileSync } from 'child_process';

const SCRAPER = '/home/z/my-project/scripts/stellarrip_test/stellarrip.cjs';
const { getRequestToken, getStreamToken } = await import(SCRAPER);

const STELLAR_RIP = 'https://stellar.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const { gotScraping } = await import('got-scraping');
const REAL_FETCH = global.fetch;

function curlFetch(url, { method = 'GET', headers = {}, body = null, timeout = 25000 } = {}) {
  const args = ['-sS', '--compressed', '-D', '-', '-o', '-', '-X', method,
    '--max-time', String(Math.ceil(timeout / 1000)), '-A', 'Mozilla/5.0', url];
  for (const [k, v] of Object.entries(headers)) { if (!['user-agent'].includes(k.toLowerCase())) args.push('-H', `${k}: ${v}`); }
  if (body) args.push('--data-binary', body);
  const out = execFileSync('curl', args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: timeout + 5000 });
  const sep = out.indexOf('\r\n\r\n');
  const headText = out.subarray(0, sep < 0 ? 0 : sep).toString('utf8');
  const buf = out.subarray(sep < 0 ? 0 : sep + 4);
  const headLines = headText.split('\r\n');
  const status = parseInt(headLines[0]?.split(' ')[1], 10) || 0;
  const pairs = [];
  for (const line of headLines.slice(1)) {
    const idx = line.indexOf(':');
    if (idx > 0) pairs.push([line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim()]);
  }
  return { status, pairs, buf };
}

async function shimFetch(url, opts = {}) {
  const u = String(url);
  const method = (opts.method || 'GET').toUpperCase();
  const hdrs = { ...(opts.headers || {}) };
  const body = opts.body != null ? String(opts.body) : null;
  if (!u.includes('stellar.rip')) return REAL_FETCH(u, opts);
  try {
    const gsHeaders = { ...hdrs };
    delete gsHeaders['User-Agent']; delete gsHeaders['user-agent'];
    const r = await gotScraping({
      url: u, method, headers: gsHeaders, body: body || undefined,
      headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: [{ name: 'desktop' }] },
      http2: method === 'GET', throwHttpErrors: false, timeout: { request: 25000 },
      responseType: 'text',
    });
    const pairs = [];
    for (const [k, v] of Object.entries(r.headers)) {
      if (Array.isArray(v)) v.forEach(x => pairs.push([k.toLowerCase(), String(x)]));
      else pairs.push([k.toLowerCase(), String(v)]);
    }
    const looksChallenged = r.statusCode === 403 && /just a moment|challenge/i.test(String(r.body).slice(0, 600));
    if (!looksChallenged) return new Response(r.body, { status: r.statusCode, headers: pairs });
    console.log('[qp] got-scraping CF-challenged → curl fallback');
  } catch (e) {
    console.log('[qp] got-scraping error → curl fallback:', (e?.message || String(e)).slice(0, 120));
  }
  const c = curlFetch(u, { method, headers: hdrs, body, timeout: 25000 });
  return new Response(c.buf, { status: c.status, headers: c.pairs });
}
global.fetch = shimFetch;

const t0 = Date.now();
try {
  const auth = await getRequestToken('27205', 'movie', null, null);
  console.log(`[qp] request-token OK @${Date.now() - t0}ms`);
  const t1 = Date.now();
  try {
    const st = await getStreamToken('27205', 'movie', '', auth.token, auth.cookieJar, auth.embedPath);
    console.log(`[qp] playback-init + PoW OK @${Date.now() - t1}ms → stream token ${st ? 'PRESENT' : 'EMPTY'}`);
    console.log('[qp] VERDICT: BACK_UP');
    process.exit(0);
  } catch (e) {
    console.log(`[qp] playback-init FAILED @${Date.now() - t1}ms: ${e?.message || e}`);
    console.log('[qp] VERDICT: STILL_DOWN');
    process.exit(1);
  }
} catch (e) {
  console.log(`[qp] request-token FAILED: ${e?.message || e}`);
  console.log('[qp] VERDICT: TOKEN_LAYER_DOWN');
  process.exit(2);
}
