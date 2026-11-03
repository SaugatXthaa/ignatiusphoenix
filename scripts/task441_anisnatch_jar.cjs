#!/usr/bin/env node
// Task 441: cookie-jar experiment — does anisnatch api/search require the
// browser's cookie chain (page → init → search)? Uses anisnatch.cjs _internals.
const BASE = 'https://anisnatch.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const mod = require('/home/z/my-project/phoenix-analysis/src/nuvio/anisnatch.cjs');
const { buildWireBody, decryptResponse, decodeConfig } = mod._internals;

(async () => {
  const { gotScraping } = await import('got-scraping');
  const { CookieJar } = await import('tough-cookie');
  const jar = new CookieJar();

  // 1. page
  const r1 = await gotScraping.get(BASE + '/home', {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    cookieJar: jar, timeout: { request: 15000 }, throwHttpErrors: false, http2: process.env.H2 === '1',
  });
  const html = r1.body || '';
  const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const configToken = pick(/configToken\s*=\s*'([^']+)'/);
  const serverTime = Number(pick(/serverTime\s*=\s*(\d+)/));
  const version = pick(/version\s*=\s*'([^']+)'/);
  const metaToken = pick(/<meta name="token" content="([^"]+)"/);
  console.log('page:', r1.statusCode, 'v=' + version, 'cfg=' + (configToken ? 'ok' : 'MISSING'), 'meta=' + (metaToken ? 'ok' : 'MISSING'), 'cookies:', (await jar.getCookies(BASE)).map(c => c.key).join(','));
  if (!configToken || !metaToken) process.exit(1);

  const cfg = decodeConfig(configToken, metaToken, version, serverTime);
  const session = { charset: cfg.key, serverTime, loadClock: Date.now() / 1000, fetchedAt: Date.now() };
  console.log('charset len=' + cfg.key.length, 'mark len=' + Buffer.from(cfg.mark).length);

  // helper: encrypted POST via jar
  const USE_JAR = process.env.JAR !== '0';
  const HGEN = process.env.HGEN === '1';
  async function encPost(path, obj) {
    const body = buildWireBody(JSON.stringify(obj), session);
    const t0 = Date.now();
    const opts = {
      body,
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: BASE + '/home', 'Accept-Language': 'en-US' },
      timeout: { request: 20000 }, throwHttpErrors: false, http2: process.env.H2 === '1',
      retry: { limit: 0 }, followRedirect: false,
    };
    if (USE_JAR) opts.cookieJar = jar;
    if (HGEN) opts.headerGeneratorOptions = { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] };
    const res = await gotScraping.post(`${BASE}/${path}/${Math.floor(Date.now() / 1000 + (serverTime - Date.now() / 1000 + 60))}`, opts);
    const buf = Buffer.from(res.rawBody);
    console.error(`[jar-req] url=${res.url} bodyLen=${body.length} chunks=${JSON.parse(body).data.length} tokenLen=${JSON.parse(body).token.length} auth=${JSON.parse(body).authenticator}`);
    const auth = JSON.parse(body).authenticator;
    const out = decryptResponse(buf, auth, Buffer.from(cfg.mark));
    console.log(`POST ${path}: ${res.statusCode} ${buf.length}B ${Date.now() - t0}ms -> success=${!!(out && out.success)}${out && out.__error ? ' err=' + out.__error : ''}`);
    return out;
  }

  // 2. init (browser boots this)
  const init = await encPost('api/init', { token: null });
  console.log('init token:', init && (init.token || (init.data && init.data.token)) ? 'issued' : (init && init.message) || 'none', 'cookies now:', (await jar.getCookies(BASE)).map(c => c.key).join(','));

  // 3. search
  const search = await encPost('api/search', { keyword: 'naruto', page: 1 });
  const list = (search && search.data && search.data.anime) || [];
  console.log('search kw=' + JSON.stringify(search && search.data && search.data.keyword), 'n=' + (Array.isArray(list) ? list.length : '?'));
  if (Array.isArray(list) && list[0]) console.log('first:', JSON.stringify({ id: list[0].id, t: list[0].title || list[0].title_en }).slice(0, 140));
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
