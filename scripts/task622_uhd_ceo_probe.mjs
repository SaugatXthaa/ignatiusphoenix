// Task 622 — uhdmovies.ceo structure recon
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' };

async function get(url, opts = {}) {
  const r = await guardedProbeFetch(url, { headers: { ...H, ...(opts.headers || {}) }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const body = await r.text();
  return { status: r.status, url: r.url, body };
}

const s = await get('https://uhdmovies.ceo/search/iron+man');
console.log('search status', s.status, 'url', s.url, 'len', s.body.length);

// dump all hrefs
const hrefs = [...new Set([...s.body.matchAll(/href="([^"]+)"/g)].map(m => m[1]))];
console.log('all hrefs:', hrefs.slice(0, 40));

// look for post/article structure
const articles = [...s.body.matchAll(/<(article|div class="[^"]*post[^"]*")[^>]*>/g)].map(m => m[0]);
console.log('article-ish tags:', articles.slice(0, 5));
