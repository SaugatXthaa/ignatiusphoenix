// Task 622 — gogo final: pin the exact S1 episode-retention boundary (25-28 vs 1-24).
"use strict";
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://gogoanime.by';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  for (const n of [1, 12, 24, 25, 26, 27, 28]) {
    const url = `${BASE}/sousou-no-frieren-episode-${n}-english-subbed/`;
    const { gotScraping } = await import('got-scraping');
    const r = await gotScraping({
      url, http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA, Referer: BASE + '/', Accept: 'text/html,*/*;q=0.8' },
      throwHttpErrors: false, timeout: { request: 15000 }, followRedirect: false,
    });
    const loc = r.statusCode >= 300 && r.statusCode < 400 ? ` → ${String(r.headers.location).replace('https://gogoanime.by/', 'HOME/')}` : '';
    const rows = r.statusCode === 200 ? ` [${String(r.body).length}b rows=${(String(r.body).match(/player-type-link/g) || []).length}]` : '';
    console.log(`E${n}: ${r.statusCode}${loc}${rows}`);
    await sleep(3200);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
