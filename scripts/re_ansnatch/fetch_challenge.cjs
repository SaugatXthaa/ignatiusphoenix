// Fetch a /video/ challenge page + session.js and save both for RE
const { execFile } = require('child_process');
const fs = require('fs');
function curlBuf(url, args = []) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', '-D', '-', ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
(async () => {
  const SRC = process.argv[2] || 'snatch/xWX_ilo0kpKaitrUSL7Jwf7pAFIXbhNS4';
  const page = await curlBuf('https://anisnatch.cz/video/' + SRC, ['-H', 'Referer: https://anisnatch.cz/home', '--compressed']);
  // split headers from body: headers end at \r\n\r\n
  const sep = page.indexOf('\r\n\r\n');
  const headers = page.slice(0, sep).toString('utf8');
  const body = page.slice(sep + 4);
  console.log('=== /video/ RESPONSE HEADERS ===');
  console.log(headers);
  fs.writeFileSync(__dirname + '/video_challenge.html', body);
  console.log('=== body saved', body.length, 'bytes ===');
  const ref = body.toString('utf8').match(/session\.js\?[^"']*/);
  const url = ref ? 'https://anisnatch.cz/assets/script/' + ref[0] : 'https://anisnatch.cz/assets/script/session.js?v111601';
  const sj = await curlBuf(url, ['--compressed']);
  const ssep = sj.indexOf('\r\n\r\n');
  console.log('=== session.js headers ===');
  console.log(sj.slice(0, ssep).toString('utf8'));
  fs.writeFileSync(__dirname + '/session.v111601.js', sj.slice(ssep + 4));
  console.log('session.js saved', sj.length - ssep - 4, 'bytes from', url);
  process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
