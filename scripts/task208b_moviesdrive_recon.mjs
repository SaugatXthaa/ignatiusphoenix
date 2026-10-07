// Task 208b — moviesdrivev2 fresh RE: family domain map + search API discovery.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(url, label) {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json' },
      throwHttpErrors: false, http2: false, timeout: { request: 15000 },
      followRedirect: false,
    });
    const loc = r.headers['location'] || '';
    const ct = (r.headers['content-type'] || '').split(';')[0];
    const body = String(r.body || '');
    console.log(`${label}: HTTP ${r.statusCode} ct=${ct} loc=${loc.slice(0, 90)} len=${body.length}`);
    return { status: r.statusCode, loc, ct, body };
  } catch (e) {
    console.log(`${label}: ERR ${e.message.slice(0, 90)}`);
    return null;
  }
}

// 1. family map — root, no redirect-follow
for (const sub of ['new4', 'new5', 'new6', 'new7']) {
  await probe(`https://${sub}.moviesdrive.christmas/`, sub);
}
await probe('https://moviesdrive.christmas/', 'apex ');

// 2. on whichever answers 200, inspect the search surface
console.log('\n── search surface on new5 ──');
await probe('https://new5.moviesdrive.christmas/wp-json/wp/v2/search?search=Inception&per_page=5', 'wp-json ');
const php = await probe('https://new5.moviesdrive.christmas/search.php?query=Inception', 'search.php ');
// follow the search page HTML if that's the shape now
const sp = await probe('https://new5.moviesdrive.christmas/?s=Inception', 'wp ?s=   ');
if (sp && sp.status === 200 && sp.body) {
  const b = String(sp.body);
  console.log('  ?s= page markers:', {
    wpContent: (b.match(/wp-content/g) || []).length,
    postLinks: [...new Set([...b.matchAll(/href="(https?:\/\/[^"]*\/(?:movie|tv|download)[^"]*)"/gi)].map((m) => m[1]))].slice(0, 5),
    apiHits: [...new Set([...b.matchAll(/["'](\/api\/[^"']+|\/wp-json\/[^"']+)["']/g)].map((m) => m[1]))].slice(0, 10),
    forms: [...new Set([...b.matchAll(/<form[^>]*action="([^"]+)"/g)].map((m) => m[1]))].slice(0, 3),
  });
}
