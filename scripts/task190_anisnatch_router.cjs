#!/usr/bin/env node
// Task 190h — find the SPA route module that calls api/loadSVs + its token.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  const { gotScraping } = await import('got-scraping');
  const init = await gotScraping({ url: `${BASE}/assets/script/init.min.js?v1.4.5`, headers: { 'User-Agent': UA }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
  const js = String(init.body || '');
  // how are page scripts named/fetched?
  for (const pat of ['.js', 'assets', 'pages/', 'fetch(', 'import(', 'eval']) {
    const idxs = []; let i = -1;
    while ((i = js.indexOf(pat, i + 1)) >= 0 && idxs.length < 10) idxs.push(i);
    console.log(`-- '${pat}' hits: ${idxs.length}`);
    for (const ix of idxs.slice(0, 5)) console.log(`   @${ix}:`, js.slice(Math.max(0, ix - 120), ix + 120).replace(/\s+/g, ' '));
  }
  process.exit(0);
})();
