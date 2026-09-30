// Token rotation theory: does re-scraping the page invalidate the previous URL?
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

function scrape() {
  const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce'], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
  const d = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  return d.episodes[0].sources.find(x => /1080p/.test(x.name)).url;
}
function probe(url, label) {
  const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  console.log(`${label.padEnd(44)} → ${out}`);
  return out;
}

const u1 = scrape();
console.log('u1:', u1.slice(60, 120));
probe(u1, 'u1 right after scrape 1');
await new Promise(r => setTimeout(r, 3000));
const u2 = scrape();
console.log('u2:', u2.slice(60, 120));
console.log('u1 === u2 ?', u1 === u2);
probe(u1, 'u1 AFTER second scrape (rotation test)');
probe(u2, 'u2 right after scrape 2');
await new Promise(r => setTimeout(r, 45000));
probe(u1, 'u1 after 45s (validity window)');
probe(u2, 'u2 after 45s');
