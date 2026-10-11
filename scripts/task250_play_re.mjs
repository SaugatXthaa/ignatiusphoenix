// Task 250 probe 6 — RE play.anikototv.com/watch player: how the hash
// #<F>.<ep>.<sv>.<lang> resolves to streams (API endpoint + params).
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const res = await gotScraping.get('https://play.anikototv.com/watch', {
  headers: { 'User-Agent': UA, Accept: 'text/html', Referer: 'https://anikototv.com/' },
  timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
});
console.log('play page status:', res.statusCode, 'len:', (res.body || '').length);
const html = String(res.body || '');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/scripts/task250_play_page.html', html);

// script srcs (unquoted attrs)
const srcs = [...new Set([...html.matchAll(/<script[^>]*src=["']?([^"' >]+)/gi)].map((m) => m[1]))];
console.log('script srcs:', JSON.stringify(srcs, null, 1));

// inline scripts
const blocks = [];
let i = 0;
while ((i = html.indexOf('<script', i)) >= 0) {
  const close = html.indexOf('</script>', i);
  if (close < 0) break;
  const openEnd = html.indexOf('>', i);
  const hasSrc = /src=/.test(html.slice(i, openEnd));
  const inner = html.slice(openEnd + 1, close);
  if (!hasSrc && inner.length > 30) blocks.push(inner);
  i = close + 9;
}
console.log('inline blocks:', blocks.map((b) => b.length).join(','));

// scan for fetch/api endpoints + hash parsing
for (const b of blocks) {
  if (/hash|location\.|fetch|api/i.test(b)) {
    console.log('\n--- inline block', b.length, '---');
    console.log(b.slice(0, 1800));
  }
}

// download external scripts
let n = 0;
for (const s of srcs) {
  const url = s.startsWith('http') ? s : `https://play.anikototv.com${s.startsWith('/') ? '' : '/'}${s}`;
  try {
    const r = await gotScraping.get(url, { headers: { 'User-Agent': UA, Referer: 'https://play.anikototv.com/watch' }, timeout: { request: 20000 }, throwHttpErrors: false, http2: false });
    if (r.statusCode === 200) {
      const name = ('js_' + url.split('/').pop().replace(/[^a-z0-9._-]/gi, '_')).slice(0, 80);
      fs.writeFileSync(`/home/z/my-project/phoenix-analysis/scripts/task250_bundles/${name}`, r.body);
      const bodyStr = String(r.body);
      const hits = [];
      for (const pat of ['anikoto', '/api', 'sources', 'm3u8', 'hash', 'sv=', 'lang']) if (bodyStr.includes(pat)) hits.push(pat);
      console.log(`  ${name}: ${bodyStr.length}B hits=${JSON.stringify(hits)}`);
      n++;
    }
  } catch { /* skip */ }
  await sleep(300);
}
console.log('downloaded', n, 'scripts; DONE');
