// Range behavior matrix on cdn.dramalinkbd.tv
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

function probe(url, label, extra = [], outFile = '/dev/null') {
  try {
    const out = execFileSync('curl', ['-s', '-o', outFile, '-w', '%{http_code}|%{content_type}|%{size_download}', '--max-filesize', '2000000', '-m', '15', '-H', `User-Agent: ${SHORT_UA}`, ...extra, url], { encoding: 'utf8', timeout: 25000 });
    console.log(`${label.padEnd(34)} → ${out}`);
  } catch (e) {
    // exit 63 = exceeded max-filesize (file is BIG and streaming); exit 28 timeout
    const stdout = e.stdout ? e.stdout.toString() : '';
    console.log(`${label.padEnd(34)} → ${e.status === 63 ? 'BIG-FILE(2MB cap hit)' : 'exit ' + e.status} ${stdout}`);
  }
}

const html = execFileSync('curl', ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, B + '/movie/mKs_rydnkd4hsxt4knmugcisdnswce'], { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
const d = JSON.parse(html.match(/<script id="mlbdInlinePlayerData" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const s = d.episodes[0].sources.find(x => /1080p/.test(x.name));
console.log('testing', s.name.slice(0, 70));

probe(s.url, '1 GET no-Range');
probe(s.url, '2 GET Range 0-63', ['-H', 'Range: bytes=0-63']);
probe(s.url, '3 GET Range 1GB', ['-H', 'Range: bytes=1000000000-1000000063']);
probe(s.url, '4 GET Range 0-63 again', ['-H', 'Range: bytes=0-63']);
probe(s.url, '5 HEAD', [], '/dev/null');
probe(s.url + '&x=1', '6 no-Range cache-bust');
await new Promise(r => setTimeout(r, 20000));
probe(s.url, '7 Range 0-63 after 20s', ['-H', 'Range: bytes=0-63']);
probe(s.url, '8 no-Range after 20s');
