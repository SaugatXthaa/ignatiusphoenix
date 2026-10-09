// Task 223 B2h — megavid.buzz page anatomy (200 body).
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://megavid.buzz/mal/21/1/sub',
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: {
    'User-Agent': UA,
    Referer: 'https://gogoanime.by/player/?source=embed&url=x',
    'Sec-Fetch-Dest': 'iframe',
    'Sec-Fetch-Site': 'cross-site',
    'Sec-Fetch-Mode': 'navigate',
    Accept: 'text/html,application/xhtml+xml',
  },
  throwHttpErrors: false, timeout: { request: 20000 },
});
const body = String(r.body || '');
fs.writeFileSync('/tmp/megavid.html', body);
console.log('status', r.statusCode, 'len', body.length);

// key markers
for (const marker of ['data-id', 'getSources', 'jwplayer', 'file:', 'm3u8', 'eval(p,a,c,k', 'vidcard', 'server', 'iframe', 'atob', 'CryptoJS']) {
  const n = (body.match(new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')) || []).length;
  console.log(`${marker.padEnd(18)} ×${n}`);
}
// script srcs
console.log('scripts:', [...new Set([...body.matchAll(/src=["']([^"']+\.js[^"']*)["']/g)].map((m) => m[1]))].slice(0, 8).join(' | '));
// ajax hints
console.log('ajax hints:', [...new Set([...body.matchAll(/["'](\/[^"']*(?:ajax|sources|player|stream)[^"']*)["']/gi)].map((m) => m[1]))].slice(0, 8).join(' | '));
// first 1200 chars of the player-relevant script region
const i = body.search(/getSources|data-id|jwplayer|vidcard/);
console.log('relevant region:', body.slice(Math.max(0, i - 300), i + 900).replace(/\n{2,}/g, '\n'));
