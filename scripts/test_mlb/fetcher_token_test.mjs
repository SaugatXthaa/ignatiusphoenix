// Isolate the addon Fetcher page-fetch → token validity
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
const require_ = createRequire(import.meta.url);
const execFile = (cmd, args, opts) => execFileSync(cmd, args, opts);
const fetcherMod = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');

const PAGE = 'https://w23gdv.movielinkbd.pw/movie/mKs_rydnkd4hsxt4knmugcisdnswce';
const ctx = { hostUrl: new URL('http://127.0.0.1:7758'), id: 'debug', ip: '127.0.0.1', config: {} };

function probe(url) {
  try {
    return require('child_process').execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  } catch { return 'ERR'; }
}
function tokenOf(html) {
  const m = html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  return JSON.parse(m[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url;
}

// 1. FRESH Fetcher (clean cookie jar)
const f1 = new fetcherMod.Fetcher(console);
const h1 = await f1.text(ctx, new URL(PAGE), { timeout: 15000 });
const t1 = tokenOf(h1);
console.log('fresh-Fetcher blob:', t1 ? 'yes' : 'NO', '| cookies jarred:', f1.cookieJar.getLengthSync ? f1.cookieJar.getLengthSync() : '?');
if (t1) console.log('fresh-Fetcher token probe:', probe(t1));

// 2. curl for comparison at the same moment
const t2h = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', PAGE], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const t2 = tokenOf(t2h);
console.log('curl token same string?', t1 === t2);
console.log('curl token probe:', probe(t2));
