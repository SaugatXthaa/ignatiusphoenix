// Hypothesis: browser-TLS page fetches yield VALID tokens
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';
const PAGE = B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce';

function probe(url, label) {
  try {
    const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
    console.log(`${label.padEnd(40)} → ${out}`);
  } catch (e) { console.log(`${label.padEnd(40)} → ERR`); }
}

const { gotScraping } = await import('got-scraping');
const resp = await gotScraping.get(PAGE, {
  headers: { 'User-Agent': SHORT_UA },
  timeout: { request: 25000 },
  throwHttpErrors: false,
});
console.log('page status:', resp.statusCode, 'len:', resp.body.length);
const m = resp.body.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
if (!m) { console.log('NO BLOB in got-scraping page'); process.exit(0); }
const t = JSON.parse(m[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url;
console.log('got-token:', t.slice(30, 90));
probe(t, 'got-scraping-token probed');
await new Promise(r => setTimeout(r, 10000));
probe(t, 'got-scraping-token after 10s');
