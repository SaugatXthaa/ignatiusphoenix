#!/usr/bin/env node
// Task 190k — cookie-jar + referer hypothesis: the browser carries Set-Cookie
// from the page GET into its xhrAjax calls; loadSVs may now validate it while
// search doesn't. Test: shared cookieJar across page fetch → API POST, with
// watch-page Referer.
const mod = require('../src/nuvio/anisnatch.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';
const checksum = (str) => { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); };
const accurateNow = (s) => Date.now() / 1000 + (s.serverTime - s.loadClock + 60);
const { CookieJar } = require('tough-cookie');

(async () => {
  const anime = await mod.matchAnime({ title: "Frieren: Beyond Journey's End", wantMovie: false });
  if (!anime) { console.log('no match'); process.exit(1); }
  const session = await mod.getSession();
  const { buildWireBody, decryptResponse } = mod._internals;
  const gs = (await import('got-scraping')).gotScraping;
  const jar = new CookieJar();

  // 1. warm the jar exactly like a browser: home → watch page
  for (const page of [`${BASE}/home`, `${BASE}/watch/${anime.id}`]) {
    try {
      const r = await gs({ url: page, cookieJar: jar, headers: { 'User-Agent': UA }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
      console.log(`page ${page.replace(BASE, '')} → ${r.statusCode}, cookies now:`, (await jar.getCookies(BASE)).map(c => `${c.key}=${String(c.value).slice(0, 18)}…`).join(' | ') || '(none)');
    } catch (e) { console.log(`page ${page} ERR ${e?.message}`); }
  }

  // 2. loadSVs with the jar + watch-page referer
  const body = buildWireBody(JSON.stringify({ id: anime.id, ep: 1, token: null }), session);
  const auth = checksum(JSON.parse(body).token);
  const url = `${BASE}/api/loadSVs/${Math.floor(accurateNow(session))}`;
  try {
    const res = await gs({
      url, method: 'POST', body, cookieJar: jar,
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Referer: `${BASE}/watch/${anime.id}`, 'Accept-Language': 'en-US', Origin: BASE, 'X-Requested-With': 'XMLHttpRequest' },
      timeout: { request: 20000 }, retry: { limit: 0 },
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const out = decryptResponse(Buffer.from(res.rawBody), auth, session.marker);
    const s = JSON.stringify(out);
    console.log(`\nloadSVs (jar+watch referer) HTTP ${res.statusCode} →`, out?.success ? 'SUCCESS ' + s.slice(0, 300) : s?.slice(0, 120));
    if (out?.success && out.server) {
      for (const [cat, list] of Object.entries(out.server)) console.log(`  ${cat}: ${Array.isArray(list) ? list.length : typeof list}`);
      console.log('  sample:', JSON.stringify(Object.values(out.server)[0]?.[0]).slice(0, 250));
    }
  } catch (e) { console.log('loadSVs ERR', e?.message); }
  process.exit(0);
})();
