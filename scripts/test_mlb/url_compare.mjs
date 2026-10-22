// Full-URL comparison: same file resolved from sandbox vs production
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function probe(url, label) {
  try {
    const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-m', '12', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', url], { encoding: 'utf8', timeout: 25000 }).trim();
    console.log(`${label.padEnd(40)} → ${out}`);
  } catch (e) { console.log(`${label.padEnd(40)} → ERR ${e.status}`); }
}

// sandbox-resolve
const local = JSON.parse(execFileSync('curl', ['-s', '-m', '60', 'http://127.0.0.1:7758/debug/source/movielinkbd?type=movie&id=tmdb:1065834'], { encoding: 'utf8', timeout: 70000 })).results.find(r => r.meta?.height === 1080);
const prod = JSON.parse(execFileSync('curl', ['-s', '-m', '60', 'https://ignatiusphoenix-r82q.onrender.com/debug/source/movielinkbd?type=movie&id=tmdb:1065834'], { encoding: 'utf8', timeout: 70000 })).results.find(r => r.meta?.height === 1080);

const lu = local.url, pu = prod.url;
console.log('sandbox URL len:', lu.length, '| prod URL len:', pu.length, '| identical:', lu === pu);
if (lu !== pu) {
  // find first difference
  let i = 0; while (i < Math.min(lu.length, pu.length) && lu[i] === pu[i]) i++;
  console.log(`first diff at ${i}:`);
  console.log('  sandbox:', lu.slice(Math.max(0, i - 15), i + 25));
  console.log('  prod   :', pu.slice(Math.max(0, i - 15), i + 25));
}
console.log();
probe(lu, 'sandbox-URL fetched from sandbox');
probe(pu, 'prod-URL fetched from sandbox');
// prod-URL fetched from prod (via its own /proxy → Render IP)
const proxyUrl = 'https://ignatiusphoenix-r82q.onrender.com/proxy?url=' + encodeURIComponent(pu);
try {
  const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-m', '30', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', proxyUrl], { encoding: 'utf8', timeout: 40000 }).trim();
  console.log(`${'prod-URL via prod /proxy (Render IP)'.padEnd(40)} → ${out}`);
} catch (e) { console.log(`prod-URL via prod /proxy → exit ${e.status} ${e.stdout || ''}`); }
// sandbox-URL fetched from prod
const proxyUrl2 = 'https://ignatiusphoenix-r82q.onrender.com/proxy?url=' + encodeURIComponent(lu);
try {
  const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-m', '30', '--max-filesize', '2000000', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', proxyUrl2], { encoding: 'utf8', timeout: 40000 }).trim();
  console.log(`${'sandbox-URL via prod /proxy (Render IP)'.padEnd(40)} → ${out}`);
} catch (e) { console.log(`sandbox-URL via prod /proxy → exit ${e.status} ${e.stdout || ''}`); }
