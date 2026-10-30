// Task 221: RE embed.cinelite.xyz player for Inception (tmdb 27205)
const { gotScraping } = await import('got-scraping');
const g = (url, extra = {}) => gotScraping({
  url,
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Referer: 'https://cinelite.xyz/' },
  throwHttpErrors: false,
  timeout: { request: 25000 },
  ...extra,
});

// 1) the player page
const page = await g('https://embed.cinelite.xyz/27205');
const html = String(page.body || '');
console.log('player page:', page.status, html.length);
console.log('title:', (html.match(/<title>([^<]*)<\/title>/) || [])[1]);
const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map(m => m[1]);
console.log('scripts:', scripts.join('\n  '));
const inline = [...html.matchAll(/(?:api|source|server|url|token)[^;{]{0,80}/gi)].slice(0, 6).map(m => m[0].slice(0, 90));
console.log('inline hints:', inline);

// 2) each bundle: extract api endpoints
for (const s of scripts.slice(0, 6)) {
  const u = s.startsWith('http') ? s : 'https://embed.cinelite.xyz' + (s.startsWith('/') ? '' : '/') + s;
  try {
    const r = await g(u);
    const js = String(r.body || '');
    console.log(`\n=== ${u.slice(-60)} (${r.status}, ${js.length}b)`);
    const urls = [...js.matchAll(/["'`](https?:\/\/[^"'`\s]{8,110})["'`]/g)].map(m => m[1])
      .filter(x => !/w3\.org|reactjs|schema|jsdelivr|unpkg|google|gstatic|font|cloudflare/i.test(x));
    console.log([...new Set(urls)].slice(0, 20).map(x => '  ' + x).join('\n'));
    const rel = [...js.matchAll(/["'`](\/(?:api|v\d|source|server|play|stream|embed)[a-z0-9\/_?=&.-]{2,80})["'`]/gi)].map(m => m[1]);
    console.log('rel:', [...new Set(rel)].slice(0, 20).join(' | '));
    const fetches = [...js.matchAll(/fetch\(([^)]{5,160})\)/g)].map(m => m[1].replace(/\s+/g, ' '));
    [...new Set(fetches)].slice(0, 12).forEach(f => console.log('  fetch:', f.slice(0, 150)));
  } catch (e) { console.log('ERR', e.message.slice(0, 60)); }
}
