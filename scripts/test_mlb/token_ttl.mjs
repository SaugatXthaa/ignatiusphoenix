// Deep-dive: what makes cdn.dramalinkbd.tv 403 now?
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

function raw(args) { return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024, timeout: 35000 }); }
function code(url, extra = []) {
  return raw(['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-m', '25', '-H', `User-Agent: ${SHORT_UA}`, ...extra, url]);
}

// Fresh content-page resolve from the live page
const html = raw(['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce']);
const m = html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
const d = JSON.parse(m[1]);
const srcs = d.episodes[0].sources;
const s2160 = srcs.find(s => /2160p/.test(s.name));
const s1080 = srcs.find(s => /1080p/.test(s.name));
console.log('got sources:', srcs.length);

// immediate fetch tests on /p/ and /d/
console.log('p/ plain           →', code(s2160.url));
console.log('p/ no-range        →', code(s2160.url));
console.log('p/ +contentreferer →', code(s2160.url, ['-H', `Referer: ${B}/movie/mKs_rydnkd4hsxt4knmugcisdnswce`]));
console.log('p/ +cdnreferer     →', code(s2160.url, ['-H', 'Referer: https://cdn.dramalinkbd.tv/']));
console.log('d/ plain           →', code(s2160.download_url));
console.log('d/ +page referer   →', code(s2160.download_url, ['-H', `Referer: ${B}/movie/mKs_rydnkd4hsxt4knmugcisdnswce`]));
console.log('1080p p/ plain     →', code(s1080.url));

// rate-limit scope: another title fresh resolve
const html2 = raw(['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/search?q=kattalan']);
const link = (html2.match(/href="(\/movie\/mKs_[^"]+)"/) || [])[1];
console.log('search link:', link);
const html3 = raw(['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + link]);
const m3 = html3.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/);
const d3 = JSON.parse(m3[1]);
const s3 = d3.episodes[0].sources[0];
console.log('other title p/     →', code(s3.url));
console.log('other title d/     →', code(s3.download_url));
// wait 30s then retry the first one (TTL probe)
await new Promise(r => setTimeout(r, 30000));
console.log('2160p p/ after 30s →', code(s2160.url));
