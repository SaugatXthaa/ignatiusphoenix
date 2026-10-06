#!/usr/bin/env node
// Task 190g — bundle analysis: find the loadSVs invocation + token semantics
// in the site's own JS (may be split/obfuscated — grep loosely).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  const { gotScraping } = await import('got-scraping');
  for (const name of ['ajax.min.js', 'init.min.js']) {
    const r = await gotScraping({ url: `${BASE}/assets/script/${name}?v1.4.5`, headers: { 'User-Agent': UA }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
    const js = String(r.body || '');
    console.log(`\n===== ${name} ${r.statusCode} ${js.length}B =====`);
    for (const pat of ['SVs', 'api/', 'token', 'expired', 'watch', 'video']) {
      const idxs = [];
      let i = -1;
      while ((i = js.indexOf(pat, i + 1)) >= 0 && idxs.length < 8) idxs.push(i);
      console.log(`-- '${pat}' ×${idxs.length}${idxs.length >= 8 ? '+' : ''}`);
      for (const ix of idxs.slice(0, 4)) console.log(`   @${ix}:`, js.slice(Math.max(0, ix - 100), ix + 140).replace(/\s+/g, ' '));
    }
  }
  process.exit(0);
})();
