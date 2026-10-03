// Task 164 #5: refined ungated-path hunt
import { gotScraping } from 'got-scraping';
import dns from 'dns/promises';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const CANON = 'https://3n5sqd.movielinkbd.pw';
const MKS = '/movie/mKs_zzsv2eqm4vcc5dd7swnjr5wm4i';
const g = async (url, opts = {}) => {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(opts.headers || {}) },
      timeout: { request: opts.timeout || 12000 }, throwHttpErrors: false,
      followRedirect: opts.followRedirect ?? true,
      https: opts.https,
    });
    return { status: r.statusCode, body: r.body, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', error: String(e?.message || e).slice(0, 90) };
  }
};
const chal = (b) => !b || /Just a moment|challenge-platform|turnstile/i.test(b);

// 1. R2 JS with referer (player-related asset that 403'd)
const home = await g(`${CANON}/`);
const r2src = (home.body.match(/https:\/\/pub-[a-z0-9]+\.r2\.dev\/[^"'\s>]+/gi) || []);
console.log('R2 assets on home:', [...new Set(r2src)].slice(0, 5));
for (const u of [...new Set(r2src)].slice(0, 2)) {
  const r = await g(u, { headers: { Referer: `${CANON}/` } });
  console.log(`  R2 with referer: ${u.slice(0, 80)} → ${r.status} len=${(r.body || '').length}`);
}

// 2. literal /api/ grep in all site JS
for (const js of ['/assets/js/mlbd-search-suggest.js?v=1786704948-16460', '/style/mlbd-watchlist.js?v=1790937958-12603', '/style/mlbd-dpad-nav.js?v=1787460736-7072']) {
  const r = await g(`${CANON}${js}`);
  const apis = [...new Set((r.body || '').match(/['"`](\/api\/[^'"`\s]{2,70}|https?:\/\/[^'"`\s]*api[^'"`\s]{0,60})/gi) || [])];
  console.log(`${js.split('/').pop().slice(0, 34)}: len=${(r.body || '').length} apiRefs=${apis.length ? apis.join(' | ') : '0'}`);
}

// 3. DNS sweep of plausible subdomains on all TLDs
const subs = ['', 'www', 'api', 'dl', 'download', 'player', 'watch', 'm', 'mobile', 'app', 'cdn', 'cf', 's1', 's2', 'data', 'new'];
const tlds = ['movielinkbd.pw', 'movielinkbd.one', 'movielinkbd.li', 'movielinkbd.com'];
for (const tld of tlds) {
  const live = [];
  await Promise.all(subs.map(async s => {
    const host = s ? `${s}.${tld}` : tld;
    try { await dns.resolve4(host); live.push(host); } catch {}
  }));
  console.log(`\n${tld} DNS-alive: ${live.join(', ') || 'none'}`);
  for (const host of live.slice(0, 8)) {
    const r = await g(`https://${host}${MKS}`, { followRedirect: false }).catch(() => ({ status: 0, body: '' }));
    const tag = r.status === 403 && chal(r.body) ? ' [GATED]' : (r.body.includes('mlbdInlinePlayerData') ? ' [DATA!!]' : '');
    console.log(`  ${host}: ${r.status}${tag} len=${(r.body || '').length}${r.headers?.location ? ' → ' + String(r.headers.location).slice(0, 55) : ''}`);
  }
}

// 4. mobile UA content test on canonical
const mUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const mob = await g(`${CANON}${MKS}`, { headers: { 'User-Agent': mUa } });
console.log(`\ncontent mobile-UA: ${mob.status} challenge=${chal(mob.body)} hasData=${mob.body.includes('mlbdInlinePlayerData')}`);
