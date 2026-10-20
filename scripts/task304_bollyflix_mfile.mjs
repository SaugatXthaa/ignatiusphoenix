// bollyflix mfile leg — measure the raw response TODAY (Task 301 said
// {"error":false,"url":null} Turnstile gate; verify the current shape).
import { gotScraping } from '/home/z/my-project/phoenix-analysis/node_modules/got-scraping/dist/index.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_HEADERS = {
  'User-Agent': UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

// 1) search RRR and pull the post page
const search = await gotScraping.get('https://bollyflix1.lol/search/RRR', {
  headers: DEFAULT_HEADERS, timeout: { request: 15000 }, throwHttpErrors: false,
});
console.log('search:', search.statusCode);
const postMatch = String(search.body).match(/href="(https:\/\/bollyflix1\.lol\/download[^"]*|https:\/\/bollyflix1\.lol\/[a-z0-9-]*rrr[^"]*)"/i);
const postUrl = postMatch ? postMatch[1] : [...String(search.body).matchAll(/href="(https:\/\/bollyflix1\.lol\/[^"]+)"/g)].map(m => m[1]).find(u => /rrr/i.test(u) && !/search|category|tag|page/.test(u));
console.log('post:', postUrl);
if (!postUrl) process.exit(1);

const post = await gotScraping.get(postUrl, {
  headers: DEFAULT_HEADERS, timeout: { request: 15000 }, throwHttpErrors: false,
});
console.log('post page:', post.statusCode, String(post.body).length, 'B');
const links = [...String(post.body).matchAll(/href="(https?:\/\/[^"]*(?:fastdl|gdflix|dl\.|drive)[^"]*)"/gi)].map(m => m[1]);
console.log('download-ish links:', [...new Set(links)].slice(0, 6).join('\n  '));

// 2) follow the first fastdl/dl link to the gdflix file page
const first = [...new Set(links)][0];
if (!first) process.exit(1);
const fl = await gotScraping.get(first, {
  headers: { ...DEFAULT_HEADERS, Referer: postUrl + '/' },
  timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true,
});
console.log('\nfile page:', fl.statusCode, '| final:', String(fl.url).slice(0, 90));
const html = String(fl.body);
const finalUrl = fl.url || first;
const fileMatch = finalUrl.match(/\/file\/([A-Za-z0-9]+)/);
console.log('file id:', fileMatch ? fileMatch[1] : 'NONE');
if (!fileMatch) { console.log('page head:', html.slice(0, 400).replace(/\n/g, ' ')); process.exit(1); }
const origin = new URL(finalUrl).origin;
const taStart = html.indexOf('function taskaction');
const keyBlock = taStart >= 0 ? html.slice(taStart, taStart + 700) : html;
const key = (keyBlock.match(/key",\s*"([a-f0-9]{16,})"/) || [])[1];
console.log('mfile key:', key ? key.slice(0, 10) + '…' : 'NONE', '| taskaction present:', taStart >= 0);

// turnstile traces
console.log('turnstile traces:', /turnstile|cf-challenge|recaptcha/i.test(html) ? 'YES' : 'no');

if (key) {
  const mpost = await gotScraping.post(origin + '/mfile/' + fileMatch[1], {
    headers: { ...DEFAULT_HEADERS, Referer: finalUrl, 'Content-Type': 'application/x-www-form-urlencoded', 'x-token': origin.replace(/^https?:\/\//, '') },
    body: 'action=instant&key=' + key + '&action_token=',
    timeout: { request: 20000 }, throwHttpErrors: false,
  });
  console.log('\nmfile POST:', mpost.statusCode);
  console.log('body:', String(mpost.body).slice(0, 400));
}
process.exit(0);
