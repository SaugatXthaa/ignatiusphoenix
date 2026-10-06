#!/usr/bin/env node
// Task 190b — tier discrimination for the two still-gated anime hubs:
//   anisnatch: site 403 from sandbox; prod says "empty resolve" in ~1s. Which
//     tier is answering? Direct API probe (api/search via the site + relay
//     variants) + got-scraping (the scraper's own TLS-fingerprint ladder).
//   nxsha: site home 200 but /api/servers 403 for curl+fetch from prod. Same
//     question — is the API edge gated for every fingerprint, or only ours?
// Verdict per site: SITE-DEAD / WAF-GATED(all fingerprints) / WAF-GATED(node only)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function head(url, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000), ...opts });
    const reader = r.body.getReader();
    const { value } = await reader.read();
    try { reader.cancel().catch(() => {}); } catch {}
    return { status: r.status, ms: Date.now() - t0, len: value?.length || 0, head: value ? Buffer.from(value).slice(0, 120).toString('utf8').replace(/\s+/g, ' ') : '' };
  } catch (e) { return { status: 'ERR', ms: Date.now() - t0, err: String(e?.cause?.code || e?.message || e).slice(0, 50) }; }
}

async function viaGot(url, opts = {}) {
  const t0 = Date.now();
  try {
    const { gotScraping } = await import('got-scraping');
    const r = await gotScraping({ url, headers: { 'User-Agent': UA }, timeout: { request: 15000 }, retry: { limit: 0 }, throwHttpErrors: false, ...opts });
    const body = String(r.body || '');
    return { status: r.statusCode, ms: Date.now() - t0, len: body.length, head: body.slice(0, 120).replace(/\s+/g, ' ') };
  } catch (e) { return { status: 'ERR', ms: Date.now() - t0, err: String(e?.cause?.code || e?.message || e).slice(0, 50) }; }
}

console.log('=== ANISNATCH (anisnatch.top) ===');
console.log('home (plain fetch) :', JSON.stringify(await head('https://anisnatch.top/')));
console.log('home (got-scraping):', JSON.stringify(await viaGot('https://anisnatch.top/')));
const aniApi = 'https://anisnatch.top/api/search?q=inception';
console.log('api/search (plain) :', JSON.stringify(await head(aniApi)));
console.log('api/search (got)   :', JSON.stringify(await viaGot(aniApi)));
const aniRelay = 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(aniApi);
console.log('api/search (relay) :', JSON.stringify(await head(aniRelay)));

console.log('\n=== NXSHA (nxsha.space) ===');
console.log('home (plain fetch) :', JSON.stringify(await head('https://nxsha.space/')));
console.log('home (got-scraping):', JSON.stringify(await viaGot('https://nxsha.space/')));
const nxsApi = 'https://nxsha.space/api/servers?q=test';
console.log('api/servers (plain):', JSON.stringify(await head(nxsApi)));
console.log('api/servers (got)  :', JSON.stringify(await viaGot(nxsApi)));
const nxsRelay = 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(nxsApi);
console.log('api/servers (relay):', JSON.stringify(await head(nxsRelay)));
