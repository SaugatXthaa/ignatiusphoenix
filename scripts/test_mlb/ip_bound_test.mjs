// Disambiguate: IP-bound vs expired tokens on cdn.dramalinkbd.tv
// A: resolve FRESH from sandbox → fetch immediately from sandbox
// B: resolve from PRODUCTION → fetch via production /proxy (same IP as resolver)
// C: resolve from PRODUCTION → fetch direct from sandbox (already 403'd)
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function curl(url, extra = []) {
  return execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-m', '25', '-H', `User-Agent: ${SHORT_UA}`, ...extra, url], { encoding: 'utf8', timeout: 35000 });
}

// A: fresh sandbox resolve
const localResolve = execFileSync('curl', ['-s', '-m', '60', 'http://127.0.0.1:7758/debug/source/movielinkbd?type=movie&id=tmdb:1477317'], { encoding: 'utf8', timeout: 70000 });
const local = JSON.parse(localResolve).results[0].url;
console.log('A sandbox-resolve →', local.slice(0, 60));
console.log('A sandbox-fetch   →', curl(local, ['-H', 'Range: bytes=0-63']));

// B: production resolve → production /proxy fetch
const prod = JSON.parse(execFileSync('curl', ['-s', '-m', '60', 'https://ignatiusphoenix-r82q.onrender.com/debug/source/movielinkbd?type=movie&id=tmdb:1477317'], { encoding: 'utf8', timeout: 70000 })).results[0].url;
console.log('B prod-resolve    →', prod.slice(0, 60));
const proxyUrl = 'https://ignatiusphoenix-r82q.onrender.com/proxy?url=' + encodeURIComponent(prod);
console.log('B prod-/proxy     →', curl(proxyUrl, ['-H', 'Range: bytes=0-63']));
// C: direct from sandbox (cross-IP)
console.log('C sandbox-direct  →', curl(prod, ['-H', 'Range: bytes=0-63']));
