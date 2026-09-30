// Verify the cdn.dramalinkbd.tv direct link: status, content-type, length, Range support
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const html = await import('fs').then(fs => fs.readFileSync('/tmp/mlb_fsl.html', 'utf8'));
const m = html.match(/<a[^>]*href="(https:\/\/cdn\.dramalinkbd\.tv[^"]+)"/);
if (!m) { console.error('no direct link'); process.exit(1); }
const url = m[1].replace(/&amp;/g, '&');
console.log('URL len:', url.length, '| first 100:', url.slice(0, 100));

// HEAD probe
const head = execFileSync('curl', ['-s', '-I', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, url], { encoding: 'utf8', timeout: 30000 });
console.log('--- HEAD ---');
console.log(head.split('\r\n').filter(l => /HTTP|content-type|content-length|accept-ranges|etag|last-modified/i.test(l)).join('\n'));

// Range probe (mid-file)
const range = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=300000000-300000063', url], { encoding: 'utf8', timeout: 30000 });
console.log('--- RANGE 300MB ---', range);

// First bytes magic
const magic = execFileSync('curl', ['-s', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, '-H', 'Range: bytes=0-63', '-o', '/tmp/mlb_magic.bin', '-w', '%{http_code} %{size_download}', url], { encoding: 'utf8', timeout: 30000 });
console.log('--- FIRST BYTES ---', magic);
