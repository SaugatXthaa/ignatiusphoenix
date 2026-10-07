// Task 208 — anichan.to fresh RE cycle (servers gate returns {"servers":[]} on fresh session)
// Walk: homepage bundle inventory → watch-page flow → servers call-site params/headers → session/entitlement changes.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anichan.to';

const step = (...a) => console.log(...a);

// 1. homepage → scripts/buildId
const h = await gotScraping.get(`${BASE}/`, {
  headers: { 'User-Agent': UA, Accept: 'text/html' },
  throwHttpErrors: false, http2: false, timeout: { request: 20000 },
});
step('home status:', h.statusCode);
const html = String(h.body || '');
const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map((m) => m[1]);
step('scripts:', [...new Set(scripts)].slice(0, 15).join('\n  '));
const bid = html.match(/"buildId":"([^"]+)"/);
step('buildId:', bid ? bid[1] : 'none');
const nextData = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s);
if (nextData) {
  try {
    const nd = JSON.parse(nextData[1]);
    step('next buildId:', nd.buildId, '| page:', nd.page);
  } catch {}
}

// 2. does the site still serve /search and an /anime/{id}/{slug} link shape?
const q = await gotScraping.get(`${BASE}/search?q=${encodeURIComponent('frieren')}`, {
  headers: { 'User-Agent': UA, Accept: 'text/html' },
  throwHttpErrors: false, http2: false, timeout: { request: 20000 },
});
step('\nsearch status:', q.statusCode);
const links = [...String(q.body || '').matchAll(/\/anime\/(\d+)\/([a-z0-9-]+)/gi)].map((m) => `${m[1]} ${m[2]}`);
step('anime links:', [...new Set(links)].slice(0, 5).join(' | ') || 'NONE');

// 3. watch page for the first hit — look for NEW api paths / param names / turnstile
if (links.length) {
  const [id, slug] = links[0].split(' ');
  const w = await gotScraping.get(`${BASE}/anime/${id}/${slug}/1`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    throwHttpErrors: false, http2: false, timeout: { request: 20000 },
  });
  step(`\nwatch page /anime/${id}/${slug}/1 status:`, w.statusCode);
  const whtml = String(w.body || '');
  const apiHits = [...whtml.matchAll(/\/api\/[a-z0-9/_-]+/gi)].map((m) => m[0]);
  step('api paths on watch page:', [...new Set(apiHits)].join(' | ') || 'none in HTML (bundle-side)');
  const ts = whtml.match(/turnstile|cf-turnstile|challenges\.cloudflare/gi);
  step('turnstile refs in page:', ts ? [...new Set(ts.map((t) => t.toLowerCase()))].join(',') : 'none');
  const wk = whtml.match(/X-Wk|x-wk|6be19f72/g);
  step('X-Wk/const refs in page:', wk ? wk.length : 'none');
}
