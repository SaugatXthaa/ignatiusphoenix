// Task 222: extract current API base from cinelite.wtf SPA + embed player bundles
import { gotScraping } from 'got-scraping';
const g = (url) => gotScraping({ url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });

for (const page of ['https://cinelite.wtf/', 'https://embed.cinelite.wtf/27205']) {
  const r = await g(page);
  const html = String(r.body || '');
  console.log('\n=== page', page, r.statusCode, html.length + 'b');
  const scripts = [...html.matchAll(/(?:src|href)="([^"]+\.js[^"]*)"/g)].map(m => m[1]);
  console.log('scripts:', scripts.join(' | '));
  const inl = [...html.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,6}[a-z0-9/_.-]*/gi)].map(m => m[0]).filter(x => !/w3\.org|schema|font/i.test(x));
  console.log('inline urls:', [...new Set(inl)].slice(0, 12).join(' | '));
  for (const s of [...new Set(scripts)].slice(0, 8)) {
    const u = s.startsWith('http') ? s : new URL(s, page).href;
    try {
      const b = await g(u);
      const js = String(b.body || '');
      const urls = [...js.matchAll(/["'`](https?:\/\/[^"'`\s]{8,120})["'`]/g)].map(m => m[1]).filter(x => !/w3\.org|reactjs|schema|jsdelivr|unpkg|google|gstatic|font|github|youtube|discord|telegram|twitter/i.test(x));
      const apis = [...js.matchAll(/["'`](\/api\/[a-z0-9/_?=&.$'{}-]{2,80})["'`]/gi)].map(m => m[1]);
      const base = [...js.matchAll(/(?:API_URL|apiUrl|apiBase|BASE_URL|baseURL|baseUrl|VITE_[A-Z_]+)["'`\s:]+["'`]([^"'`]{5,100})["'`]/gi)].map(m => `${m[1]}=${m[2]}`);
      console.log(`  [${u.split('/').pop().slice(0, 40)}] ${b.statusCode} ${js.length}b`);
      if (base.length) console.log('   BASE:', [...new Set(base)].slice(0, 8).join(' | '));
      if (urls.length) console.log('   URLS:', [...new Set(urls)].slice(0, 12).join(' | '));
      if (apis.length) console.log('   APIS:', [...new Set(apis)].slice(0, 15).join(' | '));
    } catch (e) { console.log('  ERR', e.message.slice(0, 50)); }
  }
}
