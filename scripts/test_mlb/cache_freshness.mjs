// Verify: 3min source cache + ~5min token rotation = always-valid cards
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function resolve() {
  const out = execFileSync('curl', ['-s', '-m', '60', 'http://127.0.0.1:7758/debug/source/movielinkbd?type=movie&id=tmdb:1065834'], { encoding: 'utf8', timeout: 70000 });
  const d = JSON.parse(out);
  const r = d.results.find(x => x.meta?.height === 1080);
  return { url: r.url, duration: d.durationMs };
}
function probe(url) {
  try {
    return execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
  } catch { return 'ERR'; }
}

const r1 = resolve();
console.log(`resolve1 (${r1.duration}ms) token=${r1.url.slice(40, 75)} probe=${probe(r1.url)}`);

await new Promise(res => setTimeout(res, 60000));
const r2 = resolve();
console.log(`resolve2 at +60s (${r2.duration}ms) token=${r2.url.slice(40, 75)} same=${r1.url === r2.url} probe=${probe(r2.url)}`);

// wait past the 3min cache TTL but before token rotation (~5min)
await new Promise(res => setTimeout(res, 130000)); // now at +190s (~3.2min)
const r3 = resolve();
console.log(`resolve3 at +190s (${r3.duration}ms) token=${r3.url.slice(40, 75)} same-as-r1=${r1.url === r3.url} probe=${probe(r3.url)}`);
