// Task 164 #2: new-canonical direct probes + challenge anatomy + cookie/referer dodge
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const CANON = 'https://3n5sqd.movielinkbd.pw';

const g = async (url, opts = {}) => {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(opts.headers || {}) },
      timeout: { request: 12000 }, throwHttpErrors: false,
      followRedirect: opts.followRedirect ?? true,
    });
    return { status: r.statusCode, body: r.body, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', error: String(e?.message || e).slice(0, 90) };
  }
};
const isChallenge = (b) => !b || /Just a moment|cf-challenge|challenge-platform|Attention Required|turnstile/i.test(b);

// 1. search rows anatomy (what hrefs does the recovered search return?)
const s = await g(`${CANON}/search?q=Inception`);
const hrefs = [...new Set((s.body.match(/href="\/[^"]*"/g) || []).map(h => h.slice(6, -1)))].filter(h => !/^\/(search|category|genre|tag|page)/.test(h));
console.log(`search: ${s.status} challenge=${isChallenge(s.body)} hrefs(${hrefs.length}):`);
hrefs.slice(0, 12).forEach(h => console.log('  ', h));
const setCookies = s.headers?.['set-cookie'];
console.log('search set-cookie:', setCookies ? (Array.isArray(setCookies) ? setCookies.map(c => c.split(';')[0]).join(' | ') : String(setCookies).slice(0, 120)) : 'none');

// 2. content page on the NEW canonical, no-redirect (does 3n5sqd itself 403?)
const slug = 'inception-2010';
const direct = await g(`${CANON}/movie/${slug}`, { followRedirect: false });
console.log(`\n3n5sqd content no-redirect: ${direct.status} len=${(direct.body || '').length}`);
console.log('  cf headers:', ['cf-mitigated', 'cf-ray', 'server'].map(h => `${h}=${direct.headers?.[h] || '-'}`).join(' '));

// 3. challenge page anatomy — interactive Turnstile or JS-managed?
if (direct.body) {
  const b = direct.body;
  console.log('  has turnstile widget:', /turnstile|challenges\.cloudflare\.com\/turnstile/i.test(b));
  console.log('  has js challenge (vm):', /challenge-platform\/scripts\/jsd\/main|window\._cf_chl/i.test(b));
  console.log('  difficulty meta:', (b.match(/data-(difficulty|sitekey)="[^"]*"/g) || []).join(' '));
  console.log('  refresh meta:', (b.match(/http-equiv="refresh"[^>]*content="[^"]*"/i) || [''])[0]);
}

// 4. cookie + referer dodge attempt
const root = await g(`${CANON}/`);
const rc = root.headers?.['set-cookie'];
const cookieStr = rc ? (Array.isArray(rc) ? rc.map(c => c.split(';')[0]).join('; ') : String(rc).split(';')[0]) : '';
console.log(`\nroot: ${root.status} cookies=${cookieStr.slice(0, 160) || 'none'}`);
const dodge = await g(`${CANON}/movie/${slug}`, {
  headers: {
    Referer: `${CANON}/search?q=Inception`,
    ...(cookieStr ? { Cookie: cookieStr } : {}),
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
  },
});
console.log(`content w/ cookies+referer+sec-fetch: ${dodge.status} hasData=${dodge.body.includes('mlbdInlinePlayerData')} challenge=${isChallenge(dodge.body)}`);

// 5. other quick paths
for (const p of ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/feed/', '/rss.xml']) {
  const r = await g(`${CANON}${p}`);
  console.log(`${p} → ${r.status} len=${(r.body || '').length}${isChallenge(r.body) ? ' [CHALLENGE]' : ''}${r.status === 200 && !isChallenge(r.body) ? ' sample=' + (r.body.match(/<loc>[^<]{10,140}/) || [''])[0] : ''}`);
}

// 6. live suggest re-check
const live = await g(`${CANON}/api/search-suggest-live.php?k=Inception`, { headers: { Accept: 'application/json' } });
console.log(`\nlive suggest: ${live.status} body=${(live.body || '').slice(0, 200)}`);

// 7. PWA origin re-check (sw + api config)
const app = await g('https://movielinkbd.app/');
const swLinks = (app.body.match(/(?:src|href)="[^"]*sw\.js[^"]*"|serviceWorker\.register\([^)]*\)/gi) || []).slice(0, 3);
console.log(`\nmovielinkbd.app: ${app.status} len=${(app.body || '').length} swRefs=${swLinks.length} ${swLinks.join(' ')}`);
const apiA = await g('https://api.movielinkbd.app/');
console.log(`api.movielinkbd.app: ${apiA.status} len=${(apiA.body || '').length}`);
