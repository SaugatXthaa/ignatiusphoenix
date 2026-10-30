#!/usr/bin/env node
// Task 190t — multishows transport discrimination: plain fetch 403s (WAF).
// Does got-scraping (browser TLS + headers) pass from the sandbox? And are
// the relays dead from BOTH egresses or just here?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

(async () => {
  const { gotScraping } = await import('got-scraping');
  const targets = [
    ['home (got)', 'https://multishows.top/'],
    ['search (got)', 'https://multishows.top/search/Inception'],
  ];
  for (const [label, url] of targets) {
    try {
      const r = await gotScraping({ url, headers: { 'User-Agent': UA }, timeout: { request: 18000 }, retry: { limit: 0 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
      const body = String(r.body || '');
      const waf = /just a moment|cf-challenge|wssplashchk|challenge/i.test(body);
      console.log(`[${label}] HTTP ${r.statusCode} ${body.length}B waf=${waf} head=${body.slice(0, 90).replace(/\s+/g, ' ')}`);
    } catch (e) { console.log(`[${label}] ERR ${e?.cause?.code || e?.message}`); }
  }
  // relay health from sandbox (fresh numbers)
  for (const [name, url] of [
    ['allorigins', 'https://api.allorigins.win/raw?url=https%3A%2F%2Fexample.com'],
    ['codetabs', 'https://api.codetabs.com/v1/proxy?quest=https://example.com'],
  ]) {
    const t0 = Date.now();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(14000) });
      const reader = r.body.getReader(); const { value } = await reader.read(); reader.cancel().catch(() => {});
      console.log(`[relay ${name}] ${r.status} ${Date.now() - t0}ms ${value?.length || 0}B`);
    } catch (e) { console.log(`[relay ${name}] NETERR ${Date.now() - t0}ms ${String(e?.cause?.code || e?.message).slice(0, 40)}`); }
  }
  process.exit(0);
})();
