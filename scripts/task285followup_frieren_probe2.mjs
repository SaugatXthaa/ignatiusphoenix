import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Series page: extract ONLY episode rows scoped to this series prefix
const r = await gotScraping({ url: 'https://gogoanime.by/series/sousou-no-frieren-online/', headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 } });
const own = [...r.body.matchAll(/href="(https:\/\/gogoanime\.by\/sousou-no-frieren-online-episode-(\d+)-[^"]+)"/g)].map(m=>({ep:+m[2], href:m[1]}));
console.log('own episode links:', own.length ? own.map(o=>o.ep).join(',') : '(none)');

// Probe ep2 and ep1 pages directly
for (const ep of [1, 2]) {
  try {
    const e = await gotScraping({ url: `https://gogoanime.by/sousou-no-frieren-online-episode-${ep}/`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
    const rows = [...e.body.matchAll(/(megaplay|megaavid|megavid)[^"]*2000%2F(\d+)%2F(\d+)/gi)].length;
    const players = (e.body.match(/player\?source=/g) || []).length + (e.body.match(/iframe/g) || []).length;
    console.log(`S1E${ep}: HTTP ${e.statusCode}${e.headers.location ? ' → ' + e.headers.location : ''} iframes≈${players}`);
  } catch (err) { console.log(`S1E${ep} ERR`, String(err.message||err).slice(0,100)); }
}

// Also check S2 slug ep1 (control, should work)
const s2 = await gotScraping({ url: 'https://gogoanime.by/sousou-no-frieren-2nd-season-eng-episode-1/', headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
console.log(`S2E1: HTTP ${s2.statusCode}${s2.headers.location ? ' → ' + s2.headers.location.slice(0,50) : ''} iframes≈${(s2.body.match(/iframe/g) || []).length}`);
