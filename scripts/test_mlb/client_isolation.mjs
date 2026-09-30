// Isolate: does the page-fetch CLIENT determine token validity?
// curl-page → token vs addon-Fetcher-page → token, probed identically.
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';
const PAGE = B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce';

function probe(url, label) {
  try {
    const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
    console.log(`${label.padEnd(46)} → ${out}`);
  } catch (e) { console.log(`${label.padEnd(46)} → ERR`); }
}

// 1. curl page fetch
const h1 = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, PAGE], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const t1 = JSON.parse(h1.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url;
console.log('curl-token :', t1.slice(30, 90));
probe(t1, 'curl-token probed');

// 2. node https page fetch (like addon Fetcher)
const https = await import('https');
const h2 = await new Promise((resolve, reject) => {
  const req = https.default.request(PAGE, { headers: { 'User-Agent': SHORT_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en' } }, res => {
    let data = '';
    res.on('data', c => data += c);
    res.on('end', () => resolve(data));
  });
  req.on('error', reject);
  req.setTimeout(30000, () => req.destroy(new Error('timeout')));
  req.end();
});
const t2 = JSON.parse(h2.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url;
console.log('node-token :', t2.slice(30, 90));
console.log('same token?', t1 === t2);
probe(t2, 'node-token probed');
probe(t1, 'curl-token re-probed (still alive?)');
