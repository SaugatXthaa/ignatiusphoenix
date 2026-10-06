#!/usr/bin/env node
// Task 190l — per-page session anchor hypothesis: build the session from the
// /watch/<id> page (fresh serverTime/metaToken as the browser would have) and
// call loadSVs with it.
const mod = require('../src/nuvio/anisnatch.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';
const checksum = (str) => { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); };

(async () => {
  const { gotScraping } = await import('got-scraping');
  const gsOpts = { timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } };

  // 1. grab the watch page HTML and extract its session anchor
  const r = await gotScraping({ url: `${BASE}/watch/52991`, headers: { 'User-Agent': UA, Referer: BASE + '/home' }, ...gsOpts });
  const html = String(r.body || '');
  console.log(`watch page: ${r.statusCode} ${html.length}B`);
  const pick = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const configToken = pick(/configToken\s*=\s*'([^']+)'/);
  const serverTime = Number(pick(/serverTime\s*=\s*(\d+)/));
  const version = pick(/version\s*=\s*'([^']+)'/) || '1.4.5';
  const metaToken = pick(/<meta name="token" content="([^"]+)"/);
  console.log('anchor:', { configToken: configToken?.slice(0, 20) + '…', serverTime, version, metaToken });
  if (!configToken || !serverTime || !metaToken) { console.log('no anchor on watch page — hypothesis dead'); process.exit(1); }

  // 2. decode config → charset + marker (module internals)
  const { decodeConfig, buildWireBody, decryptResponse } = mod._internals;
  const cfg = decodeConfig(configToken, metaToken, version, serverTime);
  const session = { configToken, serverTime, version, metaToken, charset: cfg.key, marker: Buffer.from(cfg.mark), fetchedAt: Date.now(), loadClock: Date.now() / 1000 };
  console.log('decoded charset len:', cfg.key?.length);

  // 3. loadSVs with the watch-anchored session
  const body = buildWireBody(JSON.stringify({ id: 52991, ep: 1, token: null }), session);
  const auth = checksum(JSON.parse(body).token);
  const url = `${BASE}/api/loadSVs/${Math.floor(Date.now() / 1000 + (session.serverTime - session.loadClock + 60))}`;
  const res = await gotScraping({ url, method: 'POST', body, headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: `${BASE}/watch/52991`, 'Accept-Language': 'en-US' }, ...gsOpts });
  const out = decryptResponse(Buffer.from(res.rawBody), auth, session.marker);
  const s = JSON.stringify(out);
  console.log(`\nloadSVs (watch-anchored session) HTTP ${res.statusCode} →`, out?.success ? 'SUCCESS!!' : s?.slice(0, 120));
  if (out?.success && out.server) {
    for (const [cat, list] of Object.entries(out.server)) console.log(`  ${cat}: ${Array.isArray(list) ? list.length : typeof list}`);
    console.log('  sample:', JSON.stringify(Object.values(out.server).flat()[0]).slice(0, 250));
  }
  process.exit(0);
})();
