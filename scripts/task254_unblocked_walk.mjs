#!/usr/bin/env node
// Task 254 — walk the cloud.unblockedgames.world _wp_http POST chain (clean rewrite).
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let cookies = {};
function cookieHeader() { return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '); }
function absorb(r) {
  const set = r.headers['set-cookie'] || [];
  for (const c of (Array.isArray(set) ? set : [set])) {
    const [kv] = String(c).split(';');
    const eq = kv.indexOf('=');
    if (eq > 0) cookies[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
}

let url = 'https://cloud.unblockedgames.world/?sid=N1hOd2NwWGl0WUhSR0toK2JQdmNZa1UxbzN2citsbk13OEpKck1XaTJqUT0=';
let referer = 'https://posts.modpro.blog/archives/29684';
let pendingBody = null;
let method = 'GET';

for (let hop = 0; hop < 7; hop++) {
  const headers = { 'user-agent': UA, referer, cookie: cookieHeader() };
  if (method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';
  const r = await gotScraping({
    url, method, body: pendingBody || undefined, headers,
    followRedirect: false, timeout: { request: 20000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  }).catch(e => ({ err: e.message }));
  if (r.err) { console.log('ERR', r.err); break; }
  absorb(r);
  const b = String(r.body || '');
  console.log(`\n== hop${hop} ${method} ${url.slice(0, 85)}\n   → HTTP ${r.statusCode} loc=${(r.headers.location || '').slice(0, 110)} len=${b.length} cookies=${Object.keys(cookies).join(',') || 'none'}`);

  const hiddens = [...b.matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/g)].map(m => [m[1], m[2]]);
  const action = (b.match(/<form[^>]*action=["']([^"']+)["']/i) || [])[1];
  const jsLoc = (b.match(/location(?:\.href)?\s*=\s*["']([^"']{6,140})["']/) || [])[1];
  const drive = b.match(/https?:\/\/[^"'<>\s]*(?:driveseed|drive\.google|drive\.usercontent|gofile|hubcloud|gdflix|vegadrive|pixeldrain|filepress|workers\.dev|r2\.dev)[^"'<>\s]*/i);
  if (hiddens.length) console.log('   hidden:', hiddens.map(([k, v]) => `${k}=${String(v).slice(0, 36)}`).join(' | ').slice(0, 220));
  if (drive) { console.log('   *** DRIVE-LIKE:', drive[0].slice(0, 140)); break; }

  if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
    url = new URL(r.headers.location, url).href;
    method = 'GET'; pendingBody = null;
    continue;
  }
  if (jsLoc && !jsLoc.startsWith('location')) {
    url = new URL(jsLoc, url).href;
    method = 'GET'; pendingBody = null;
    continue;
  }
  if (action && hiddens.length) {
    url = new URL(action, url).href;
    referer = url;
    pendingBody = new URLSearchParams(hiddens).toString();
    method = 'POST';
    continue;
  }
  console.log('   (no next hop found)');
  // dump small page for inspection
  if (b.length < 2500) console.log(b.slice(0, 2400));
  break;
}
