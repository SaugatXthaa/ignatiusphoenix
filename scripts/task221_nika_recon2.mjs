// Task 221 part 2: find nikastream's episode page + its API chunks (One Piece AniList id=21)
const gotScraping = (await import('got-scraping')).gotScraping;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (u) => gotScraping({ url: u, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 25000 } });

const home = await g('https://nikastream.blog');
const html = String(home.body);

// 1) link shapes on the homepage
const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).filter(h => /episode|watch|anime|detail/i.test(h));
console.log('link shapes:', [...new Set(hrefs)].slice(0, 12).join('\n  '));

// 2) next data / build id
const nextData = html.match(/__NEXT_DATA__[^>]*>([^<]+)</);
if (nextData) {
  try {
    const jd = JSON.parse(nextData[1]);
    console.log('buildId:', jd.buildId);
    console.log('page:', jd.page);
  } catch { console.log('NEXT_DATA unparsable'); }
}
const buildId = html.match(/"buildId":"([^"]+)"/)?.[1];

// 3) fetch a known anime detail page for One Piece (anilist 21) — try URL shapes
const shapes = [
  'https://nikastream.blog/anime/21',
  'https://nikastream.blog/detail?anime_id=21',
  'https://nikastream.blog/anime?anime_id=21',
  'https://nikastream.blog/episode?anime_id=21&ep_num=1',
];
for (const u of shapes) {
  const r = await g(u);
  const body = String(r.body || '');
  const is404 = r.statusCode === 404 || body.includes('404');
  console.log(`\n[${u}] ${r.statusCode} len=${body.length}`);
  if (r.statusCode === 200 && body.length > 1000 && !is404) {
    // grep the page for api endpoints + scripts
    const urls = [...body.matchAll(/["'`](https?:\/\/[^"'`\s]{10,150})["'`]/g)].map(m => m[1])
      .filter(x => /api|worker/i.test(x) && !/cloudflareinsights|w3\.org|ipapi/i.test(x));
    console.log('api urls:', [...new Set(urls)].slice(0, 12).join('\n  '));
    const scripts2 = [...body.matchAll(/src="([^"]+_next[^"]+|[^"]+\.js\?[^"]*)"/g)].map(m => m[1]);
    console.log('scripts:', scripts2.slice(0, 15).join('\n  '));
    // rel paths
    const rels = [...body.matchAll(/["'`](\/(?:api|episodes|watch|map|v2)\/[^"'`\s]{2,100})["'`]/g)].map(m => m[1]);
    console.log('rel:', [...new Set(rels)].slice(0, 15).join(' | '));
    break;
  }
}
