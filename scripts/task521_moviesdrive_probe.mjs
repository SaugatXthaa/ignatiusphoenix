// Task 521 pre-ship probe: verify the drafted MoviesDrive rotation
// (new2.moviesdrive.cyou) with REAL live measurements before any commit.
//  1. root page of the new domain (title check)
//  2. wp-json search: real query ("inception") must return JSON hits
//  3. wp-json search: nonsense query must return empty/404 (no fixed rows)
//  4. old domain (new1.moviesdrive.beer) wp-json: expected dead (root html)
import https from 'node:https';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function get(url, { redirects = 4, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    const req = https.get(url, { headers: { 'user-agent': UA, accept: '*/*' } }, (res) => {
      if (res.statusCode >= 301 && res.statusCode <= 308 && res.headers.location && redirects > 0) {
        const next = new URL(res.headers.location, url).href;
        res.resume();
        return get(next, { redirects: redirects - 1, timeout }).then((r) => resolve({ ...r, chain: [`${res.statusCode}->${next}`, ...(r.chain || [])] }));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 400000) body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body, finalUrl: url }));
    });
    req.on('error', (e) => resolve({ status: 0, error: String(e), finalUrl: url }));
    req.setTimeout(timeout, () => { req.destroy(); resolve({ status: 0, error: 'timeout', finalUrl: url }); });
  });
}

const T = (s) => (s.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '(no title)';

const jobs = [
  ['NEW root', 'https://new2.moviesdrive.cyou/'],
  ['NEW wp-json inception', 'https://new2.moviesdrive.cyou/wp-json/wp/v2/search?search=inception&per_page=5'],
  ['NEW wp-json nonsense', 'https://new2.moviesdrive.cyou/wp-json/wp/v2/search?search=zzqqxvnope12345&per_page=5'],
  ['OLD .beer wp-json', 'https://new1.moviesdrive.beer/wp-json/wp/v2/search?search=inception&per_page=5'],
];

for (const [name, url] of jobs) {
  const t0 = Date.now();
  const r = await get(url);
  const ms = Date.now() - t0;
  let verdict;
  if (url.includes('wp-json')) {
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { /* not json */ }
    if (Array.isArray(parsed)) verdict = `JSON array len=${parsed.length} first=${parsed[0] ? (parsed[0].title || parsed[0].url || '?').toString().slice(0, 60) : '-'}`;
    else verdict = `NOT-JSON (${r.body.slice(0, 80).replace(/\s+/g, ' ')})`;
  } else {
    verdict = `title="${T(r.body).slice(0, 70)}"`;
  }
  console.log(`[${name}] status=${r.status} ${ms}ms final=${r.finalUrl} chain=${JSON.stringify(r.chain || [])}\n   → ${verdict}\n`);
}
