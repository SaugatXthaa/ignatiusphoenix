#!/usr/bin/env node
// Task 190n — verify the recovered protocol: api/init (token:null for guests)
// → snatchToken → api/loadSVs {id, ep, token: snatchToken}.
const mod = require('../src/nuvio/anisnatch.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';
const checksum = (str) => { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); };
const accurateNow = (s) => Date.now() / 1000 + (s.serverTime - s.loadClock + 60);

(async () => {
  const session = await mod.getSession();
  const { buildWireBody, decryptResponse } = mod._internals;
  const gs = (await import('got-scraping')).gotScraping;
  const gsOpts = { timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } };

  async function api(path, obj) {
    const body = buildWireBody(JSON.stringify(obj), session);
    const auth = checksum(JSON.parse(body).token);
    const url = `${BASE}/${path}/${Math.floor(accurateNow(session))}`;
    const res = await gs({ url, method: 'POST', body, headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: BASE + '/home', 'Accept-Language': 'en-US' }, ...gsOpts });
    return { status: res.statusCode, out: decryptResponse(Buffer.from(res.rawBody), auth, session.marker) };
  }

  // 1. api/init — guest (anilist token null)
  const init = await api('api/init', { token: null });
  console.log('api/init HTTP', init.status, '→', JSON.stringify(init.out).slice(0, 300));
  const snatchToken = init.out && init.out.token;
  if (!snatchToken) { console.log('no snatchToken in init response — stop'); process.exit(1); }
  console.log('snatchToken:', String(snatchToken).slice(0, 40) + '…');

  // 2. api/loadSVs with the real token
  const svs = await api('api/loadSVs', { id: 52991, ep: 1, token: snatchToken });
  console.log('\napi/loadSVs HTTP', svs.status, '→ success=', svs.out?.success);
  if (svs.out?.success && svs.out.server) {
    for (const [cat, list] of Object.entries(svs.out.server)) console.log(`  ${cat}: ${Array.isArray(list) ? list.length + ' server(s)' : typeof list}`);
    const first = Object.values(svs.out.server).flat()[0];
    console.log('  sample server entry:', JSON.stringify(first).slice(0, 250));
  } else {
    console.log('  payload:', JSON.stringify(svs.out).slice(0, 200));
  }

  // 3. api/loadEPs sanity (same token)
  const eps = await api('api/loadEPs', { id: 52991, token: snatchToken });
  console.log('\napi/loadEPs → success=', eps.out?.success, Array.isArray(eps.out?.eps) ? `${eps.out.eps.length} ep(s)` : JSON.stringify(eps.out).slice(0, 120));
  process.exit(0);
})();
