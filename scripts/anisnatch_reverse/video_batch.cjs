// Batch-probe /video/<source> pages for every provider in a chain dump.
// Usage: node video_batch.cjs <chain.json> <malId> [ep]
// Writes each provider's player page to /tmp/anisnatch/players/<key>.html
// and prints a summary table: key | title | iframe src | globals | scripts.

const fs = require('fs');
const { execFileSync } = require('child_process');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const ORIGIN = 'https://anisnatch.to';
const COOKIE_JAR = '/tmp/anisnatch/cookies.txt';
const HDR = '/tmp/anisnatch/.hdrs';

const chainPath = process.argv[2];
const malId = process.argv[3];
const ep = process.argv[4] || '1';
if (!chainPath || !malId) { console.error('usage: node video_batch.cjs <chain.json> <malId> [ep]'); process.exit(1); }

const chain = JSON.parse(fs.readFileSync(chainPath, 'utf8'));
const server = chain.loadSVs.data.server;
const referrer = ORIGIN + '/watch/' + malId + '?ep=' + ep;

function curl(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  const bodyTmp = '/tmp/anisnatch/.body2';
  const args = [
    '-sS', '--max-time', '60', '-L', '--max-redirs', '5',
    '-A', UA, '-D', HDR,
    '-b', COOKIE_JAR, '-c', COOKIE_JAR,
    '-H', 'Accept: */*',
    '-H', 'Origin: ' + ORIGIN,
    '-H', 'Referer: ' + referrer,
  ];
  for (const [k, v] of Object.entries(headers)) args.push('-H', k + ': ' + v);
  if (body !== null) args.push('--data-binary', body);
  if (method === 'POST') args.push('-X', 'POST');
  args.push('--output', bodyTmp, urlStr);
  execFileSync('curl', args, { timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
  const hdrText = fs.readFileSync(HDR, 'utf8');
  const blocks = hdrText.split(/\r?\n(?=HTTP\/)/);
  const last = blocks[blocks.length - 1] || hdrText;
  const status = parseInt((last.match(/HTTP\/[\d.]+\s+(\d+)/) || [])[1] || '0', 10);
  return { status, buf: fs.readFileSync(bodyTmp) };
}

fs.mkdirSync('/tmp/anisnatch/players', { recursive: true });
const summary = [];
for (const [type, list] of Object.entries(server)) {
  for (const s of list) {
    const key = type + '_' + s.title.replace(/[^a-z0-9]/gi, '');
    const srcPath = s.source;
    // NOTE: no verification POST here — a failed verify clears the pass cookie.
    // Rely on the cookie jar already holding a passed session (run session_probe first).
    // 2. fetch player page
    let page;
    try {
      const r = curl(ORIGIN + '/video/' + srcPath, { headers: { Referer: referrer } });
      page = r.buf.toString('utf8');
    } catch (e) {
      summary.push({ key, title: 'FETCH-ERR', iframe: '', globals: '', note: String(e.message).slice(0, 60) });
      continue;
    }
    fs.writeFileSync('/tmp/anisnatch/players/' + key + '.html', page);
    const title = (page.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    const iframe = (page.match(/<iframe[^>]*id="player"[^>]*src="([^"]+)"/) || [])[1]
      || (page.match(/<iframe[^>]*src="([^"]+)"[^>]*id="player"/) || [])[1]
      || (page.match(/<iframe[^>]*src="([^"]+)"/) || [])[1] || '';
    const globals = [...page.matchAll(/const\s+(animeID|episodeNO|siteName|fileSrc|file|source|videoUrl)\s*=\s*['"]([^'"]*)['"]/g)].map(m => m[1] + '=' + m[2]).join(',');
    const scripts = [...page.matchAll(/assets\/script\/([a-z0-9_.-]+\.js)/g)].map(m => m[1]).join(',');
    summary.push({ key, title, iframe, globals, scripts, size: page.length });
  }
}
console.log(JSON.stringify(summary, null, 1));
