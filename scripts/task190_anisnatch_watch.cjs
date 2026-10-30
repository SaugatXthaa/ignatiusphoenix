#!/usr/bin/env node
// Task 190f — watch-page recon: how does the site invoke api/loadSVs today?
// 1) dump the raw search entry (looking for slug/href fields)
// 2) fetch the anime watch page, grep for loadSVs call + token source
const mod = require('../src/nuvio/anisnatch.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  // Reuse the module's session via a fresh search through matchAnime's
  // internals is not exported — instead call the exported matchAnime, then
  // fetch watch pages by probing common URL patterns.
  const anime = await mod.matchAnime({ title: "Frieren: Beyond Journey's End", wantMovie: false });
  console.log('matched:', anime ? JSON.stringify(Object.keys(anime)) : null);
  console.log('entry:', anime ? JSON.stringify(anime).slice(0, 400) : null);

  const { gotScraping } = await import('got-scraping');
  const id = anime?.id || 52991;
  const candidates = [
    `${BASE}/watch/${id}`,
    `${BASE}/anime/${id}`,
    `${BASE}/home?watch=${id}`,
    `${BASE}/v/${id}`,
    `${BASE}/watch/1`,
  ];
  for (const url of candidates) {
    try {
      const r = await gotScraping({ url, headers: { 'User-Agent': UA, Referer: BASE + '/home' }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
      const html = String(r.body || '');
      const idx = html.indexOf('loadSVs');
      console.log(`\n${url} → ${r.statusCode} ${html.length}B loadSVs@${idx}`);
      if (idx >= 0) {
        console.log('ctx:', html.slice(Math.max(0, idx - 400), idx + 400).replace(/\s+/g, ' '));
        break;
      }
      if (r.statusCode === 200 && html.length > 2000) {
        // dump any /video/ or api/ references
        const refs = [...html.matchAll(/(?:\/video\/|api\/)[a-zA-Z0-9/_.-]*/g)].map(m => m[0]).slice(0, 10);
        console.log('  api/video refs:', refs.join(' '));
      }
    } catch (e) { console.log(`${url} ERR ${e?.message}`); }
  }
  process.exit(0);
})();
