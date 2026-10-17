// Task 286 — SubDL 403 forensics: plain fetch vs got-scraping (the Fetcher's
// fallback), response BODIES compared. A CF challenge = HTML; SubDL's own
// rejection = JSON. Determines whether the key is truly rejected or the
// egress is fingerprint-gated.
import { gotScraping } from 'got-scraping';
const KEY = process.argv[2] || '9FGtT1tQMroz87mUBip1HxuvWlm18EpZ';
const url = `https://api.subdl.com/api/v1/subtitles?api_key=${KEY}&imdb_id=tt0111161&type=movie`;

console.log('=== plain fetch (undici) ===');
try {
  const r = await fetch(url, { headers: { 'User-Agent': 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)', Accept: 'application/json' } });
  const t = await r.text();
  console.log('status', r.status, 'ct', r.headers.get('content-type'));
  console.log('body[:300]:', t.slice(0, 300).replace(/\s+/g, ' '));
} catch (e) { console.log('ERR', e?.message || e); }

console.log('=== got-scraping (curl-impersonate TLS) ===');
try {
  const r = await gotScraping({ url, headers: { 'User-Agent': 'PhoeniX Stremio Addon (github.com/SaugatXthaa/ignatiusphoenix)', Accept: 'application/json' }, timeout: { request: 15000 } });
  console.log('status', r.statusCode, 'ct', r.headers['content-type']);
  console.log('body[:300]:', String(r.body).slice(0, 300).replace(/\s+/g, ' '));
} catch (e) {
  console.log('ERR status', e?.response?.statusCode, e?.message || e?.code);
  if (e?.response?.body) console.log('body[:300]:', String(e.response.body).slice(0, 300).replace(/\s+/g, ' '));
}

console.log('=== got-scraping with full Chrome UA ===');
try {
  const r = await gotScraping({ url, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json' }, timeout: { request: 15000 } });
  console.log('status', r.statusCode);
  console.log('body[:300]:', String(r.body).slice(0, 300).replace(/\s+/g, ' '));
} catch (e) {
  console.log('ERR status', e?.response?.statusCode, e?.message || e?.code);
  if (e?.response?.body) console.log('body[:300]:', String(e.response.body).slice(0, 300).replace(/\s+/g, ' '));
}
