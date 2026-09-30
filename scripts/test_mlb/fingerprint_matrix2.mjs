// Client-fingerprint matrix v2: curl / node https / undici fetch / got-scraping
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce'], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const d = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const s = d.episodes[0].sources.find(x => /1080p/.test(x.name));
const url = s.url;
console.log('URL len:', url.length);

function curlProbe(label) {
  const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  console.log(`${label.padEnd(26)} curl            → ${out}`);
}
curlProbe('1 curl');

import https from 'https';
await new Promise(resolve => {
  const req = https.request(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' } }, res => {
    res.destroy();
    console.log(`${'2 node https'.padEnd(26)} → ${res.statusCode} ${res.headers['content-type'] || ''}`);
    resolve();
  });
  req.on('error', e => { console.log(`2 node https → ERR ${e.message.slice(0, 40)}`); resolve(); });
  req.setTimeout(12000, () => { req.destroy(); resolve(); });
  req.end();
});

try {
  const r = await fetch(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' }, signal: AbortSignal.timeout(12000) });
  try { await r.body.cancel(); } catch {}
  console.log(`${'3 undici fetch'.padEnd(26)} → ${r.status} ${r.headers.get('content-type') || ''}`);
} catch (e) { console.log(`3 undici fetch → ERR ${e.message.slice(0, 50)}`); }

curlProbe('4 curl control');

try {
  const { gotScraping } = await import('got-scraping');
  const resp = await gotScraping.get(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' }, timeout: { request: 12000 }, throwHttpErrors: false });
  console.log(`${'5 got-scraping'.padEnd(26)} → ${resp.statusCode} ${resp.headers['content-type'] || ''}`);
} catch (e) { console.log(`5 got-scraping → ERR ${e.message.slice(0, 50)}`); }

// 6. undici WITHOUT Range (plain GET like a browser would)
try {
  const r = await fetch(url, { headers: { 'User-Agent': SHORT_UA }, signal: AbortSignal.timeout(12000) });
  try { await r.body.cancel(); } catch {}
  console.log(`${'6 undici no-range'.padEnd(26)} → ${r.status} ${r.headers.get('content-type') || ''}`);
} catch (e) { console.log(`6 undici no-range → ERR ${e.message.slice(0, 50)}`); }
