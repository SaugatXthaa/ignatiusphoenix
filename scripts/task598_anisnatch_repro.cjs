// Task 598 — anisnatch /video/ page reproduction (local).
const path = require('path');
const mod = require(path.join(process.cwd(), 'src/nuvio/anisnatch.cjs'));

(async () => {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  // 1. match anime
  const mod2 = mod;
  let anime = null;
  try { anime = await mod2.matchAnime({ title: 'Frieren', year: 2023, wantMovie: false }); } catch (e) { console.log('match fail', e.message); }
  console.log('anime:', anime && anime.id, anime && anime.title);
  if (!anime) process.exit(1);
  // 2. token + SVs
  let token = null;
  try { token = await mod2._internals.getSnatchToken(); console.log('token ok:', token ? token.slice(0, 8) + '…' : null); } catch (e) { console.log('init fail:', e.message); }
  const svs = await mod2._internals.apiCall('api/loadSVs', { id: anime.id, ep: 1, token });
  console.log('svs keys:', svs && Object.keys(svs), 'success:', svs && svs.success, 'error:', svs && svs.error);
  const sub = svs && svs.server && svs.server.sub || [];
  console.log('sub servers:', sub.length);
  const first = sub[0];
  if (!first) process.exit(1);
  console.log('first server:', JSON.stringify(first).slice(0, 200));
  // 3. fetch the video page raw
  const BASE = 'https://anisnatch.cz';
  const url = BASE + '/video/' + first.source;
  console.log('video page url:', url);
  const { execSync } = require('child_process');
  const curlRawText = mod2._internals.fetchWithReferer;
  let page = null;
  try { page = await curlRawText(url, BASE + '/home'); } catch (e) { console.log('curl fail:', e.message); }
  if (page) {
    console.log('status:', page.status, 'len:', page.body.length);
    console.log('head:', page.body.toString('utf8').slice(0, 400).replace(/\s+/g, ' '));
  } else {
    console.log('page null');
  }
  // also via got-scraping for a second verdict
  const { gotScraping } = await import('got-scraping');
  try {
    const res = await gotScraping({ url, headers: { 'User-Agent': UA, Referer: BASE + '/home' }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
    console.log('got status:', res.statusCode, 'len:', res.body.length);
    console.log('got head:', String(res.body).slice(0, 300).replace(/\s+/g, ' '));
  } catch (e) { console.log('got fail:', e.message); }
  process.exit(0);
})();
