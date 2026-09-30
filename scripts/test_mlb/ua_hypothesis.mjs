// UA hypothesis: full-Chrome UA + node TLS → poisoned token; short UA → valid
import https from 'https';
import { execFileSync } from 'child_process';

const PAGE = 'https://w23gdv.movielinkbd.pw/movie/mKs_rydnkd4hsxt4knmugcisdnswce';
const FULL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function fetchPage(ua) {
  return new Promise((resolve, reject) => {
    const req = https.request(PAGE, { headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en' } }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.end();
  });
}
function probe(url) {
  try {
    return execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  } catch (e) { return 'ERR' + e.status; }
}
function tokenOf(html) {
  const m = html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url : null;
}

const r1 = await fetchPage(FULL_UA);
const t1 = tokenOf(r1.body);
console.log('full-UA node fetch: status', r1.status, '| blob:', t1 ? 'yes' : 'NO', '| token probe:', t1 ? probe(t1) : '-');

await new Promise(r => setTimeout(r, 8000));

const r2 = await fetchPage(SHORT_UA);
const t2 = tokenOf(r2.body);
console.log('short-UA node fetch: status', r2.status, '| blob:', t2 ? 'yes' : 'NO', '| token probe:', t2 ? probe(t2) : '-');
console.log('same token string?', t1 === t2);
