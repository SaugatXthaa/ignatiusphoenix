// Task 183e: walk the exact moviesdrive discovery path and dump EVERY link
// form on the hubcloud drive page + gamerxyt bridge page. Looking for a
// google URL class that supports Range (drive.usercontent.google.com /
// drive.google.com/uc?id=) which would give the 4K GDrive class TRUE seek.
import { createRequire } from 'module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const { gotScraping } = await import('got-scraping');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAIN = 'https://new5.moviesdrive.christmas';

async function fetchText(url, referer) {
  const res = await gotScraping(url, {
    headers: { 'User-Agent': UA, Referer: referer || MAIN + '/' },
    timeout: { request: 15000 },
    throwHttpErrors: false,
    followRedirect: true,
    http2: true,
  });
  return { status: res.statusCode, body: res.body || '', finalUrl: res.url };
}

// 1. WP search
const q = 'Inception';
const sr = await fetchText(`${MAIN}/wp-json/wp/v2/search?search=${encodeURIComponent(q)}&per_page=5`);
const posts = JSON.parse(sr.body);
console.log('posts:', posts.length);
const post = posts[0];
console.log('post:', post.title, post.url);

// 2. post page → hubcloud from_ac links
const pp = await fetchText(post.url);
const acLinks = [...pp.body.matchAll(/href="(https:\/\/hubcloud\.[a-z]+\/drive\/search-recover\.php\?from_ac=[A-Za-z0-9_-]+(?:&q=[^"]+)?)"/gi)].map(m => m[1]);
const plainDrive = [...pp.body.matchAll(/href="(https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+)"/gi)].map(m => m[1]);
console.log('from_ac links:', acLinks.length, '| plain drive links:', plainDrive.length);

// 3. token from the from_ac page
const acUrl = acLinks[0];
if (acUrl) {
  const acPage = await fetchText(acUrl, MAIN + '/');
  const tok = acPage.body.match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
  console.log('token:', tok ? tok[1].slice(0, 24) + '…' : 'NOT FOUND');
  if (tok) {
    const base = acUrl.match(/https:\/\/hubcloud\.[a-z]+/)[0];
    const api = `${base}/drive/search-recover.php?api=search&q=${encodeURIComponent('Inception 2160p')}&page=1&from_ac=${tok[1]}`;
    const sj = await fetchText(api, acUrl);
    let hits = [];
    try { hits = JSON.parse(sj.body).hits || []; } catch { console.log('search not json:', sj.body.slice(0, 120)); }
    console.log('hits:', hits.length);
    const hit = hits.find(h => /2160|4k/i.test(h.file_name)) || hits[0];
    if (hit) {
      console.log('file:', hit.file_name);
      // 4. the drive page — dump EVERY url-ish string
      const dp = await fetchText(hit.url, acUrl);
      console.log('drive page bytes:', dp.body.length);
      const urls = [...dp.body.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)].map(m => m[0]);
      const uniq = [...new Set(urls)].filter(u => !/hubcloud\.[a-z]+\/(wp-|assets|_next|favicon)/.test(u));
      console.log('--- ALL urls on drive page ---');
      for (const u of uniq) console.log('  ', u.slice(0, 170));
      // 5. follow var url → gamerxyt bridge page, dump it too
      const vm = dp.body.match(/var\s+url\s*=\s*'([^']+)'/);
      if (vm) {
        console.log('\nvar url →', vm[1].slice(0, 140));
        const gb = await fetchText(vm[1], base + '/');
        console.log('gamerxyt page bytes:', gb.body.length);
        const gurls = [...gb.body.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)].map(m => m[0]);
        console.log('--- ALL urls on gamerxyt page ---');
        for (const u of [...new Set(gurls)]) console.log('  ', u.slice(0, 170));
      }
    }
  }
}
