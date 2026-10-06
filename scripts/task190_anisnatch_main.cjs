#!/usr/bin/env node
// Task 190i — main.min.js: the loadSVs invocation + what token it sends now.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({ url: `${BASE}/assets/script/main.min.js?v1.4.5`, headers: { 'User-Agent': UA }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
  const js = String(r.body || '');
  console.log(`main.min.js ${r.statusCode} ${js.length}B`);
  for (const pat of ['loadSVs', 'SVs', 'token:', 'token =', '"token"', "token'", 'expired']) {
    const idxs = []; let i = -1;
    while ((i = js.indexOf(pat, i + 1)) >= 0 && idxs.length < 6) idxs.push(i);
    if (!idxs.length) continue;
    console.log(`\n-- '${pat}' ×${idxs.length}`);
    for (const ix of idxs.slice(0, 3)) console.log(`   @${ix}:`, js.slice(Math.max(0, ix - 250), ix + 250).replace(/\s+/g, ' '));
  }
  process.exit(0);
})();
