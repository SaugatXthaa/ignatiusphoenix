// Measure /p/ token rotation interval
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';
const PAGE = B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce';

function scrape() {
  const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, PAGE], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
  const d = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  return d.episodes[0].sources.find(x => /1080p/.test(x.name)).url;
}
function probe(url) {
  try {
    return execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  } catch { return 'ERR'; }
}

let prev = null;
const t0 = Date.now();
for (let i = 0; i < 5; i++) {
  const u = scrape();
  const same = prev === null ? 'first' : (u === prev ? 'SAME as prev' : 'ROTATED');
  const status = probe(u);
  console.log(`t+${Math.round((Date.now() - t0) / 1000)}s token ${same} probe=${status}`);
  prev = u;
  if (i < 4) await new Promise(r => setTimeout(r, 90000));
}
// probe the FIRST token at the end (is it dead by now?)
console.log('final probe of each generation...');
