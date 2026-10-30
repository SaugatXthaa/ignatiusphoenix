// Task 256 — walk the vegadrive /s/ → /d/ → gofile hop exactly as
// resolveVegadriveGofile does, with verdicts per hop. Persisted per rule 9.
import { gotScraping } from 'got-scraping';

const CHROME = { browsers: ['chrome'], devices: ['desktop'] };
const VEGA = 'https://one.vegadrive.app/s/jJWxua04PtuRNDJpcI4dgZRa899fCyODymU7ckA3yO8aiHdD';

// hop 1: the /s/ page (code does .app → .me replace)
const pageUrl = VEGA.replace('one.vegadrive.app', 'one.vegadrive.me');
const r1 = await gotScraping({
  url: pageUrl, headers: { referer: 'https://nexdrive.beer/' }, headerGeneratorOptions: CHROME,
  throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
}).catch(e => ({ statusCode: 0, body: String(e.message) }));
const b1 = r1.body || '';
console.log('hop1 /s/ page:', r1.statusCode, 'len', b1.length, 'final:', String(r1.url || '').slice(0, 90));

// the /d/ links (the FIXED selector's view)
const dLinks = [];
for (const m of b1.matchAll(/<a[^>]+href="([^"]*\/d\/[^"]*)"/gi)) {
  const href = m[1];
  if (/__vega_bridge|terms|dmca|contact/.test(href)) continue;
  dLinks.push(new URL(href, r1.url || pageUrl).href);
}
console.log('dLinks:', dLinks.length, dLinks.slice(0, 4));

// hop 2: follow the first /d/ link as the resolver does
for (const d of dLinks.slice(0, 2)) {
  const r2 = await gotScraping({
    url: d, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', referer: r1.url || pageUrl },
    headerGeneratorOptions: CHROME, throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
  }).catch(e => ({ statusCode: 0, url: '', body: String(e.message) }));
  console.log('hop2', d.slice(0, 70), '→', r2.statusCode, 'final:', String(r2.url || '').slice(0, 110));
}
process.exit(0);
