// Task 208b — probe new1.moviesdrive.beer: search API + post-page shape.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://new1.moviesdrive.beer';

const g = async (path, label, json = false) => {
  const r = await gotScraping.get(`${BASE}${path}`, {
    headers: { 'User-Agent': UA, Accept: json ? 'application/json' : 'text/html', Referer: `${BASE}/` },
    throwHttpErrors: false, http2: false, timeout: { request: 20000 },
  });
  const body = String(r.body || '');
  console.log(`${label}: HTTP ${r.statusCode} ct=${(r.headers['content-type'] || '').split(';')[0]} len=${body.length}`);
  return { r, body };
};

// 1. root + markers
const root = await g('/', 'root');
console.log('  markers:', {
  moviesdrive: (root.body.match(/moviesdrive/gi) || []).length,
  wpContent: (root.body.match(/wp-content/g) || []).length,
  wpJson: (root.body.match(/wp-json/g) || []).length,
  title: (root.body.match(/<title>([^<]*)<\/title>/) || [])[1],
});

// 2. wp-json search (the current scraper's contract)
const wp = await g('/wp-json/wp/v2/search?search=Inception&per_page=5', 'wp-json search', true);
if (wp.r.statusCode === 200) {
  try {
    const arr = JSON.parse(wp.body);
    console.log('  results:', arr.length, arr.slice(0, 3).map((x) => `${x.title} → ${x.url}`).join(' | '));
  } catch { console.log('  non-JSON:', wp.body.slice(0, 120)); }
}

// 3. HTML search page + post link shape
const sp = await g('/?s=Inception', 'html ?s=');
const posts = [...new Set([...sp.body.matchAll(/href="(https?:\/\/new1\.moviesdrive\.beer\/[^"]+)"/g)].map((m) => m[1]))]
  .filter((u) => !/\.css|\.js|wp-content|wp-includes|#/.test(u));
console.log('  internal links:', posts.slice(0, 8).join('\n    '));
