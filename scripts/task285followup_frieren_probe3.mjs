import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// CONTROL: another popular anime episode page (known good recently)
const controls = [
  'https://gogoanime.by/one-piece-episode-1100/',
  'https://gogoanime.by/wind-breaker-season-2-episode-1/',
  'https://gogoanime.by/kaiju-no-8-episode-1/',
];
for (const u of controls) {
  try {
    const r = await gotScraping({ url: u, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
    console.log(`${u.split('/').pop()}: HTTP ${r.statusCode}${r.headers.location ? ' → ' + r.headers.location.slice(0, 40) : ''} len=${r.body.length} iframes≈${(r.body.match(/iframe/g) || []).length}`);
    await new Promise(r2 => setTimeout(r2, 3000));
  } catch (e) { console.log(`${u}: ERR ${String(e.message||e).slice(0,90)}`); }
}
// Frieren retry after cooldown
await new Promise(r2 => setTimeout(r2, 5000));
const fr = await gotScraping({ url: 'https://gogoanime.by/sousou-no-frieren-2nd-season-eng-episode-1/', headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: false });
console.log(`frieren S2E1 retry: HTTP ${fr.statusCode}${fr.headers.location ? ' → ' + fr.headers.location.slice(0, 40) : ''} len=${fr.body.length} iframes≈${(fr.body.match(/iframe/g) || []).length}`);
