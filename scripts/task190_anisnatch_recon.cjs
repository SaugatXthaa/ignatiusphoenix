#!/usr/bin/env node
// Task 190e — what does the site's own frontend send to api/loadSVs now?
// Fetch /home via got-scraping (passes CF here), extract script bundles,
// grep for loadSVs / token semantics.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anisnatch.top';

(async () => {
  const { gotScraping } = await import('got-scraping');
  const home = await gotScraping({ url: BASE + '/home', headers: { 'User-Agent': UA }, timeout: { request: 20000 }, retry: { limit: 0 }, throwHttpErrors: false });
  const html = String(home.body || '');
  console.log('home:', home.statusCode, html.length + 'B');
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  console.log('scripts:', scripts.slice(0, 12).join('\n  '));
  // inline hints
  for (const re of [/loadSVs[^"']{0,80}/g, /token[^a-zA-Z][^;{]{0,60}/g]) {
    const hits = html.match(re) || [];
    console.log('inline hits:', hits.slice(0, 6));
  }
  for (const src of scripts.slice(0, 8)) {
    const url = src.startsWith('http') ? src : BASE + (src.startsWith('/') ? src : '/' + src);
    try {
      const r = await gotScraping({ url, headers: { 'User-Agent': UA }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false });
      const js = String(r.body || '');
      if (r.statusCode !== 200) { console.log(`\n[js] ${src} → ${r.statusCode}`); continue; }
      const idx = js.indexOf('loadSVs');
      console.log(`\n[js] ${src} → ${r.statusCode} ${js.length}B loadSVs@${idx}`);
      if (idx >= 0) {
        console.log('  ctx:', js.slice(Math.max(0, idx - 200), idx + 300).replace(/\s+/g, ' '));
      }
      // token semantics near ajax setup
      const tok = js.indexOf('metaToken');
      if (tok >= 0) console.log('  metaToken ctx:', js.slice(Math.max(0, tok - 150), tok + 200).replace(/\s+/g, ' '));
    } catch (e) { console.log(`[js] ${src} ERR ${e?.message}`); }
  }
  process.exit(0);
})();
