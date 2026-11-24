// Task 622 — uhdmovies full chain trace on the new .ceo domain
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

const post = await get('https://uhdmovies.ceo/download-iron-man-2008-imax-enhanced-dual-audio-hindi-english-1080p-10bit-2160p-4k-hevc-web-dl-esubs/');
console.log('post status', post.status, 'len', post.body.length);
const sids = [...new Set([...post.body.matchAll(/href="(https?:\/\/[^"]*(?:thenaukriadda|naukriadda)[^"]*)"/g)].map(m => m[1]))];
console.log('sid links:', sids.slice(0, 6));
const driveseedM = [...new Set([...post.body.matchAll(/href="(https?:\/\/[^"]*driveseed[^"]*)"/g)].map(m => m[1]))];
console.log('direct driveseed links:', driveseedM.slice(0, 4));

if (sids.length) {
  let res = await get(sids[0], { headers: { Referer: 'https://uhdmovies.ceo/' } });
  console.log('sid step1 status', res.status, 'url', res.url.slice(0, 90), 'len', res.body.length);
  // follow lp forms up to 6 hops
  for (let hop = 0; hop < 6; hop++) {
    const f = res.body.match(/<form id="lp[^"]*"[^>]*action="([^"]+)"/);
    if (!f) { console.log('no more lp forms at hop', hop); break; }
    const fields = {};
    for (const mm of res.body.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[mm[1]] = mm[2];
    console.log('hop', hop, 'POST', f[1].slice(0, 90), 'fields', Object.keys(fields).join(','));
    res = await get(f[1], { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: res.url } });
    console.log('  -> status', res.status, 'url', res.url.slice(0, 90), 'len', res.body.length);
  }
  const scM = res.body.match(/sc\("([^"]+)","([^"]+)",\d+\)/);
  const goM = res.body.match(/\?lp_go=(lp-[a-z0-9]+)/i);
  console.log('final sc:', scM && scM[1], 'lp_go:', goM && goM[1]);
  const metaM = res.body.match(/http-equiv="refresh"[^>]*url=([^">]+)/i);
  console.log('meta refresh dest:', metaM && metaM[1]);
}
