// Task 360 — replicate resolveFastdl's steps manually to see raw mfile POST response
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

// Step 1: post page
const post = 'https://bollyflix.co.za/inception-2010-dual-audio-hindi-english-movie/';
const r1 = await gotScraping(post, { headers: { 'User-Agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true });
const html = r1.body || '';
console.log('post:', r1.statusCode, html.length + 'B');

// Step 2: fastdl-class links
const links = [...new Set([...html.matchAll(/href="(https?:\/\/[^"]*fastdl[^"]*)"/gi)].map(m => m[1]))];
console.log('fastdl links:', links.length);
const link = links[0];
if (!link) process.exit(1);
console.log('link:', link.slice(0, 120));

// Step 3: follow the fastdl link (like resolveFastdl step 1)
const r2 = await gotScraping(link, {
  headers: { 'User-Agent': UA, Referer: 'https://bollyflix.co.za/' },
  timeout: { request: 20000 }, throwHttpErrors: false, followRedirect: true,
});
console.log('fastdl page:', r2.statusCode, (r2.body || '').length + 'B final:', (r2.url || '').slice(0, 100));
const html2 = r2.body || '';
const finalUrl = r2.url || link;
const fileMatch = finalUrl.match(/\/file\/([A-Za-z0-9]+)/);
console.log('fileId:', fileMatch ? fileMatch[1] : 'NONE');
const taStart = html2.indexOf('function taskaction');
const keyBlock = taStart >= 0 ? html2.slice(taStart, taStart + 700) : html2;
const key = (keyBlock.match(/key",\s*"([a-f0-9]{16,})"/) || [])[1];
console.log('key:', key ? key.slice(0, 12) + '…' : 'NONE', '| taskaction block found:', taStart >= 0);
if (!key || !fileMatch) process.exit(1);

// Step 4: the mfile POST
const origin = new URL(finalUrl).origin;
const r3 = await gotScraping(origin + '/mfile/' + fileMatch[1], {
  method: 'POST',
  headers: { 'User-Agent': UA, Referer: finalUrl, 'Content-Type': 'application/x-www-form-urlencoded', 'x-token': new URL(origin).hostname },
  body: 'action=instant&key=' + key + '&action_token=',
  timeout: { request: 20000 }, throwHttpErrors: false,
});
console.log('mfile POST:', r3.statusCode, (r3.body || '').slice(0, 300));
process.exit(0);
