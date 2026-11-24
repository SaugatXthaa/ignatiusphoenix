// Task 622 — uhdmovies chain probe: follow the live sid chain manually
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

// 1. search Iron Man on uhdmovies
const s = await get('https://uhdmovies.my/?s=iron+man');
console.log('search status', s.status, 'url', s.url, 'len', s.body.length);
const links = [...s.body.matchAll(/href="(https:\/\/uhdmovies\.my\/[^"]+)"/g)].map(m => m[1]).filter(u => !/\/(category|tag|page)\//.test(u));
console.log('post links sample:', [...new Set(links)].slice(0, 5));

// 2. grab the sid link from the first post
if (links.length) {
  const post = await get(links[0]);
  console.log('post status', post.status, 'len', post.body.length);
  const sids = [...post.body.matchAll(/href="(https?:\/\/[^"]*thenaukriadda[^"]*)"/g)].map(m => m[1]);
  console.log('sid links:', sids.slice(0, 4));
  if (sids.length) {
    // follow the sid chain
    let res = await get(sids[0], { headers: { Referer: 'https://uhdmovies.my/' } });
    console.log('sid step1 status', res.status, 'url', res.url, 'len', res.body.length);
    const f = res.body.match(/<form id="lp[^"]*"[^>]*action="([^"]+)"/);
    console.log('lp form action:', f && f[1]);
    const scM = res.body.match(/sc\("([^"]+)","([^"]+)",\d+\)/);
    const goM = res.body.match(/\?lp_go=(lp-[a-z0-9]+)/i);
    console.log('sc:', scM && scM[1], 'lp_go:', goM && goM[1]);
    const metaM = res.body.match(/http-equiv="refresh"[^>]*url=([^">]+)/i);
    console.log('meta refresh:', metaM && metaM[1]);
  }
}
