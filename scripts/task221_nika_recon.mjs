// Task 221: RE nikastream.blog for One Piece — what API does the site use NOW?
const gotScraping = (await import('got-scraping')).gotScraping;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// 1) Site root + find the JS bundles
const home = await gotScraping({ url: 'https://nikastream.blog', headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
console.log('home status:', home.statusCode, 'len:', String(home.body).length);
const html = String(home.body);
const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map(m => m[1]);
console.log('scripts:', scripts.slice(0, 10).join('\n  '));

// look for API hints in the HTML
const apiHints = [...html.matchAll(/https?:\/\/[a-z0-9.-]+\.(?:workers\.dev|api\.[a-z.]+)[^"'\s]*/gi)].map(m => m[0]);
console.log('api hints in html:', [...new Set(apiHints)].slice(0, 10));

// 2) fetch each script and grep for fetch endpoints
const seen = new Set();
for (const s of scripts.slice(0, 8)) {
  const u = s.startsWith('http') ? s : 'https://nikastream.blog' + (s.startsWith('/') ? '' : '/') + s;
  if (seen.has(u)) continue;
  seen.add(u);
  try {
    const r = await gotScraping({ url: u, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
    const js = String(r.body || '');
    const endpoints = [...js.matchAll(/["'`](https?:\/\/[^"'`\s]{8,120})["'`]/g)]
      .map(m => m[1])
      .filter(x => /api|worker|anivexa|backend/i.test(x) && !/w3\.org|schema|google|font|gstatic/i.test(x));
    console.log(`\n--- ${u.slice(0, 90)} (${r.statusCode}, ${js.length}b)`);
    console.log([...new Set(endpoints)].slice(0, 15).join('\n'));
    // relative API paths
    const relApi = [...js.matchAll(/["'`](\/api\/[^"'`\s]{2,80}|\/episodes\/[^"'`\s]{2,80}|\/watch\/[^"'`\s]{2,80})["'`]/g)].map(m => m[1]);
    if (relApi.length) console.log('rel paths:', [...new Set(relApi)].slice(0, 12).join(' | '));
    // fetch( patterns
    const fetches = [...js.matchAll(/fetch\(\s*["'`]([^"'`]+)["'`]/g)].map(m => m[1]).filter(x => !/w3\.org|data:/.test(x));
    if (fetches.length) console.log('fetch():', [...new Set(fetches)].slice(0, 12).join(' | '));
  } catch (e) { console.log('ERR', u.slice(0, 60), e.message.slice(0, 60)); }
}
