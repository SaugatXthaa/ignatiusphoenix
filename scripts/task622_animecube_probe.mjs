// task622_animecube_probe.mjs — Lane 1 root-cause probe (research-only)
//
// Census every endpoint src/nuvio/animecube.cjs dials, per transport rung:
//   plain-fetch(desktop UA) → plain-fetch(mobile UA) → got-scraping(chrome TLS)
// Classify: CF challenge vs origin answer vs network error.
// Sequential, 15s timeouts, polite gaps.
import { boundedFetchText } from '../src/utils/bounded-read.cjs';

const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const BASE = 'https://animecube.live';

const TARGETS = [
  { name: 'HOME /', url: `${BASE}/`, ref: `${BASE}/` },
  { name: 'sitemap.xml', url: `${BASE}/sitemap.xml`, ref: `${BASE}/` },
  { name: 'API anime-sources-versions', url: `${BASE}/api/anime-sources-versions`, ref: `${BASE}/anime/ling-cage` },
  { name: 'HTML /anime/ling-cage', url: `${BASE}/anime/ling-cage`, ref: `${BASE}/` },
  { name: 'API sources (stale params ok)', url: `${BASE}/api/anime/ling-cage/episode/ling-cage-tab-1-ep-1/sources?v=probe&primaryTabId=tab-1&seasonId=tab-1`, ref: `${BASE}/anime/ling-cage` },
  { name: 'ALT-HOST www.animecube.live API', url: `https://www.animecube.live/api/anime-sources-versions`, ref: `${BASE}/` },
  { name: 'geo.dailymotion.com (liveness)', url: `https://geo.dailymotion.com/video/x84sh87.json?legacy=true`, ref: `https://geo.dailymotion.com/` },
  { name: 'rumble.com embedJS (liveness)', url: `https://rumble.com/embedJS/u3/?request=video&ver=2&v=x84sh87`, ref: `${BASE}/` },
];

function classify(status, headers, body) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = Array.isArray(v) ? v.join(',') : String(v);
  const b = String(body || '');
  const markers = [];
  if (/just a moment/i.test(b)) markers.push('just-a-moment');
  if (/_cf_chl_opt|cf_chl_prog/.test(b)) markers.push('cf-chl-opts');
  if (/challenges\.cloudflare\.com|challenge-platform/.test(b)) markers.push('challenge-platform');
  if (/enable javascript and cookies/i.test(b)) markers.push('enable-js-cookies');
  if (/verifying you are human/i.test(b)) markers.push('verify-human');
  const cfMit = h['cf-mitigated'] || '';
  const isChallenge = Number(status) === 403 && (cfMit.toLowerCase().includes('challenge') || markers.length > 0);
  return { cfMit, markers, isChallenge, server: h['server'] || '', ctype: h['content-type'] || '' };
}

function snippet(body, n = 220) {
  return String(body || '').replace(/\s+/g, ' ').trim().slice(0, n);
}

async function plainFetch(url, ua, referer) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua, Referer: referer, Accept: 'text/html,application/json,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    let body = '';
    try { body = await boundedFetchText(res); } catch (e) { body = `<body-read: ${e?.message || e}>`; }
    return { ms: Date.now() - t0, status: res.status, finalUrl: res.url, headers: Object.fromEntries(res.headers.entries()), body };
  } catch (e) {
    return { ms: Date.now() - t0, error: String(e?.cause?.code || e?.message || e) };
  }
}

let gsMod = null;
async function gotFetch(url, device) {
  const t0 = Date.now();
  try {
    if (!gsMod) gsMod = await import('got-scraping');
    const gotScraping = gsMod.gotScraping || gsMod.default?.gotScraping;
    const res = await gotScraping({
      url,
      headers: { Referer: url.startsWith('https://geo.dailymotion') ? 'https://geo.dailymotion.com/' : undefined },
      headerGeneratorOptions: device === 'mobile'
        ? { browsers: [{ name: 'safari', minVersion: 17 }], devices: ['mobile'], operatingSystems: ['ios'] }
        : { browsers: [{ name: 'chrome', minVersion: 120 }], devices: ['desktop'], operatingSystems: ['windows'] },
      timeout: { request: 15000 },
      retry: { limit: 1 },
      followRedirect: true,
    });
    const body = res.body == null ? '' : String(res.body).slice(0, 12 * 1024 * 1024);
    return { ms: Date.now() - t0, status: res.statusCode, finalUrl: res.url, headers: res.headers, body };
  } catch (e) {
    return { ms: Date.now() - t0, error: String(e?.code || e?.message || e) };
  }
}

async function main() {
  console.log(`=== task622 animecube endpoint census — ${new Date().toISOString()} ===`);
  // DNS context (not an HTTP request)
  const dns = await import('node:dns/promises');
  try {
    const addrs = await dns.resolve4('animecube.live');
    console.log(`[dns] animecube.live → ${addrs.join(', ')}`);
  } catch (e) { console.log(`[dns] animecube.live resolve failed: ${e?.message || e}`); }

  for (const t of TARGETS) {
    console.log(`\n── ${t.name}\n   GET ${t.url}`);
    for (const rung of ['desktop', 'mobile', 'got-desktop', 'got-mobile']) {
      let r;
      if (rung === 'desktop') r = await plainFetch(t.url, DESKTOP_UA, t.ref);
      else if (rung === 'mobile') r = await plainFetch(t.url, MOBILE_UA, t.ref);
      else r = await gotFetch(t.url, rung === 'got-mobile' ? 'mobile' : 'desktop');
      if (r.error) { console.log(`   [${rung}] ERROR ${r.error} (${r.ms}ms)`); }
      else {
        const c = classify(r.status, r.headers, r.body);
        console.log(`   [${rung}] ${r.status} ${r.ms}ms cf-mitigated=${c.cfMit || '-'} server=${c.server || '-'} len=${(r.body || '').length} challenge=${c.isChallenge} markers=[${c.markers.join('|') || '-'}]`);
        if (!c.isChallenge || rung === 'got-mobile') console.log(`      body: ${snippet(r.body)}`);
        if (!c.isChallenge && /json/.test(c.ctype)) console.log(`      (json content-type)`);
      }
      await new Promise((res) => setTimeout(res, 700)); // politeness gap
    }
  }
  console.log('\n=== census done ===');
}
main();
