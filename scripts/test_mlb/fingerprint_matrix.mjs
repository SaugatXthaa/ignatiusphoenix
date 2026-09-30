// Client-fingerprint matrix on the SAME cdn.dramalinkbd.tv URL:
// curl vs node fetch (undici) vs node https.request
import { execFileSync } from 'child_process';
import https from 'https';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

// 1. Fresh sandbox resolve via curl (page fetch), take 1080p URL
const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce'], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const d = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const s = d.episodes[0].sources.find(x => /1080p/.test(x.name));
const url = s.url;
console.log('URL:', url.slice(0, 70) + '... len=' + url.length);

function curlProbe(label) {
  const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  console.log(`${label.padEnd(30)} curl            → ${out}`);
}
curlProbe('1 sandbox URL:');

function nodeProbe(label, fn) {
  return new Promise(resolve => {
    const req = fn(url, res => {
      res.destroy();
      console.log(`${label} → ${res.statusCode} ${res.headers['content-type'] || ''}`);
      resolve();
    });
    req.on('error', e => { console.log(`${label} → ERROR ${e.message.slice(0, 40)}`); resolve(); });
    req.setTimeout(12000, () => { req.destroy(); console.log(`${label} → TIMEOUT`); resolve(); });
    req.end();
  });
}

await nodeProbe('2 node https.request  ', (u, cb) => https.request(u, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' } }, cb));
await nodeProbe('3 node fetch (undici) ', async (u, cb) => { /* handled below */ });
try {
  const r = await fetch(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' }, signal: AbortSignal.timeout(12000) });
  await r.body?.cancel?.();
  console.log(`3 node fetch (undici)   → ${r.status} ${r.headers.get('content-type') || ''}`);
} catch (e) { console.log(`3 node fetch (undici)   → ERROR ${e.message.slice(0, 40)}`); }
curlProbe('4 curl again (control)');

// got-scraping (browser TLS) — the Fetcher's own fallback client
try {
  const { gotScraping } = await import('got-scraping');
  const resp = await gotScraping.get(url, { headers: { 'User-Agent': SHORT_UA, Range: 'bytes=0-63' }, timeout: { request: 12000 }, throwHttpErrors: false });
  console.log(`5 got-scraping           → ${resp.statusCode} ${resp.headers['content-type'] || ''}`);
} catch (e) { console.log(`5 got-scraping           → ERROR ${e.message.slice(0, 40)}`); }
