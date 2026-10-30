// Task 163: movielinkbd content-gate re-test with got-scraping (browser TLS)
// + slug/mKs forms + bootstrap flow. The previous session measured hard
// Turnstile-403 on content pages; gates flap — re-verify before designing.
import { gotScraping } from 'got-scraping';

const UA_SHORT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const UA_FULL = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIRRORS = ['https://w23gdv.movielinkbd.pw', 'https://7wjhad.movielinkbd.pw', 'https://vpha33.movielinkbd.pw', 'https://yju532.movielinkbd.pw'];
const PATHS = [
  '/movie/abar-hawa-bodol-2026',                       // slug form (from shard row)
  '/series/mKs_2yi5bvvb6fm2k62qmtql5cywey',            // mKs form (from homepage listing)
];

async function probe(url, ua, label) {
  try {
    const res = await gotScraping.get(url, {
      headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      timeout: { request: 20000 },
      throwHttpErrors: false,
      followRedirect: true,
      http2: false,
    });
    const body = String(res.body || '');
    const gated = /Just a moment|challenges\.cloudflare|turnstile/i.test(body);
    const hasBlob = body.includes('mlbdInlinePlayerData');
    const mksLinks = (body.match(/\/(?:movie|series|anime|drama)\/mKs_/g) || []).length;
    console.log(`${label} → ${res.statusCode} | ${body.length}B | blob=${hasBlob} | mKsLinks=${mksLinks}${gated ? ' | CF-CHALLENGE' : ''}`);
    return { status: res.statusCode, body };
  } catch (e) {
    console.log(`${label} → ERR ${e.message?.slice(0, 60)}`);
    return { status: 0, body: '' };
  }
}

for (const mirror of MIRRORS) {
  console.log(`\n═══ ${mirror} ═══`);
  for (const p of PATHS) {
    for (const [ua, uaLabel] of [[UA_SHORT, 'shortUA'], [UA_FULL, 'fullUA']]) {
      await probe(`${mirror}${p}`, ua, `  ${uaLabel} ${p.slice(0, 44)}`);
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

// also: bootstrap — homepage first (cookies), then content with those cookies
console.log('\n═══ bootstrap flow (home → content w/ cookies) ═══');
try {
  const home = await gotScraping.get('https://w23gdv.movielinkbd.pw/', {
    headers: { 'User-Agent': UA_SHORT }, timeout: { request: 20000 },
    throwHttpErrors: false, followRedirect: true, http2: false,
  });
  const setCookies = home.headers['set-cookie'] || [];
  const cookieStr = (Array.isArray(setCookies) ? setCookies : [setCookies])
    .map(c => String(c).split(';')[0]).join('; ');
  console.log(`home: ${home.statusCode}, cookies: ${cookieStr.slice(0, 120) || '(none)'}`);
  const content = await gotScraping.get('https://w23gdv.movielinkbd.pw/movie/abar-hawa-bodol-2026', {
    headers: { 'User-Agent': UA_SHORT, ...(cookieStr && { Cookie: cookieStr }), Referer: 'https://w23gdv.movielinkbd.pw/' },
    timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true, http2: false,
  });
  const body = String(content.body || '');
  console.log(`content w/ cookies: ${content.statusCode} | ${body.length}B | blob=${body.includes('mlbdInlinePlayerData')}${/Just a moment|turnstile/i.test(body) ? ' | CF-CHALLENGE' : ''}`);
} catch (e) { console.log('bootstrap ERR', e.message?.slice(0, 60)); }
