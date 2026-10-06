#!/usr/bin/env node
// Task 190j — loadSVs token variations. search works with token:null; loadSVs
// says "Session expired". The site's own loadInit sends {'token': getAnilistToken()}.
// Try every plausible token source for the payload.
const mod = require('../src/nuvio/anisnatch.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';
const checksum = (str) => { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); };
const accurateNow = (s) => Date.now() / 1000 + (s.serverTime - s.loadClock + 60);

(async () => {
  const anime = await mod.matchAnime({ title: "Frieren: Beyond Journey's End", wantMovie: false });
  if (!anime) { console.log('no match'); process.exit(1); }
  const session = await mod.getSession();
  const { buildWireBody, decryptResponse } = mod._internals;
  const gs = (await import('got-scraping')).gotScraping;

  const variants = [
    ['token:null (baseline)', { id: anime.id, ep: 1, token: null }],
    ['token:metaToken', { id: anime.id, ep: 1, token: session.metaToken }],
    ['token:configToken', { id: anime.id, ep: 1, token: session.configToken }],
    ['token:""', { id: anime.id, ep: 1, token: '' }],
    ['no token field', { id: anime.id, ep: 1 }],
  ];
  for (const [label, obj] of variants) {
    const body = buildWireBody(JSON.stringify(obj), session);
    const auth = checksum(JSON.parse(body).token);
    const url = `${BASE}/api/loadSVs/${Math.floor(accurateNow(session))}`;
    try {
      const res = await gs({
        url, method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: BASE + '/home', 'Accept-Language': 'en-US' },
        timeout: { request: 20000 }, retry: { limit: 0 },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
      });
      const out = decryptResponse(Buffer.from(res.rawBody), auth, session.marker);
      const s = JSON.stringify(out);
      const ok = out && out.success;
      console.log(`[${label}] HTTP ${res.statusCode} → ${ok ? 'SUCCESS' : s?.slice(0, 90)}`);
      if (ok && out.server) {
        for (const [cat, list] of Object.entries(out.server)) console.log(`    ${cat}: ${Array.isArray(list) ? list.length : typeof list}`);
        console.log('    sample:', JSON.stringify(out.server.sub?.[0] || out.server.dub?.[0] || Object.values(out.server)[0]?.[0]).slice(0, 200));
        break;
      }
    } catch (e) { console.log(`[${label}] ERR ${e?.message}`); }
  }
  process.exit(0);
})();
