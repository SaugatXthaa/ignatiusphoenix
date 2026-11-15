// Final-mile probe: as.z0r0.top iframe → const source blob → stream URL liveness
const { execFile } = require('child_process');
const fs = require('fs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function curlBuf(url, args = []) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', UA, ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
(async () => {
  const page = fs.readFileSync(__dirname + '/v_page.body', 'utf8');
  const m = page.match(/iframe[^>]*id="player"[^>]*src="([^"]+)"/) || page.match(/iframe[^>]*src="([^"]+)"[^>]*id="player"/);
  if (!m) { console.log('no player iframe'); process.exit(1); }
  const iframe = m[1];
  console.log('iframe:', iframe.slice(0, 90) + '…');
  const host = new URL(iframe).origin;
  const ipage = await curlBuf(iframe, ['-H', 'Referer: https://anisnatch.cz/', '--compressed']);
  const ihtml = ipage.toString('utf8');
  console.log('iframe page:', ihtml.length, 'B');
  fs.writeFileSync(__dirname + '/iframe_page.html', ihtml);
  let mm = ihtml.match(/const source = (\{[\s\S]*?\})\s*,\s*animeID/) || ihtml.match(/const source = (\{[\s\S]*?\});\s*(?:<\/script>|const |var |let )/);
  if (!mm) { console.log('NO source blob; head:', ihtml.slice(0, 400)); process.exit(1); }
  let lit = mm[1];
  lit = lit.replace(/'([^'\\]*)'/g, (x, s) => JSON.stringify(s));
  lit = lit.replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, '$1"$2":');
  lit = lit.replace(/,(\s*[}\]])/g, '$1');
  const blob = JSON.parse(lit);
  console.log('blob keys:', Object.keys(blob).join(','));
  const srcs = [];
  if (blob.src && blob.src.url) srcs.push(blob.src);
  if (Array.isArray(blob.srcs)) srcs.push(...blob.srcs);
  console.log('sources:', JSON.stringify(srcs).slice(0, 400));
  console.log('subtitles:', JSON.stringify((blob.subtitles || []).map(s => s.label)).slice(0, 200));
  // probe the first source
  for (const s of srcs.slice(0, 2)) {
    const isHls = s.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url);
    const head = await curlBuf(s.url, ['-I', '-H', 'Referer: ' + host + '/', isHls ? '' : '-r', '0-262143'].filter(Boolean));
    console.log('probe', s.type, '→', head.toString('latin1').split('\r\n').slice(0, 3).join(' | '));
  }
  process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
