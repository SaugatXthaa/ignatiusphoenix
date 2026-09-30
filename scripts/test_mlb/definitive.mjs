// DEFINITIVE: full-URL comparison with interleaved probes
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function probe(url, label) {
  try {
    const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
    console.log(`  ${label} → ${out}`);
    return out;
  } catch (e) { console.log(`  ${label} → ERR`); return 'ERR'; }
}

// 1. curl-scrape
const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, 'https://w23gdv.movielinkbd.pw/movie/mKs_rydnkd4hsxt4knmugcisdnswce'], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const urlA = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]).episodes[0].sources.find(x => /1080p/.test(x.name)).url;
console.log('A(curl)  FULL:', urlA);

// 2. addon-resolve (fresh, no cache — the 3min ttl + this is a new run)
const local = JSON.parse(execFileSync('curl', ['-s', '-m', '60', 'http://127.0.0.1:7758/debug/source/movielinkbd?type=movie&id=tmdb:1065834'], { encoding: 'utf8', timeout: 70000 }));
const urlB = local.results.find(x => x.meta?.height === 1080).url;
console.log('B(addon) FULL:', urlB);
console.log('A===B ?', urlA === urlB);

console.log('probes:');
probe(urlA, 'A1 curl-token');
probe(urlB, 'B1 addon-token');
probe(urlA, 'A2 curl-token again');
probe(urlB, 'B2 addon-token again');
