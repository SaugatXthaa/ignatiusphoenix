// anisnatch v1.4.8 deep-RE probe (Task 573): roster → /video/ page → challenge script
const a = require('/home/z/my-project/phoenix-analysis/src/nuvio/anisnatch.cjs');
const { execFile } = require('child_process');

function curlBuf(url, args = []) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
function checksum(str) { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); }

(async () => {
  const session = await a.getSession();
  const body = a._internals.buildWireBody(JSON.stringify({ id: 52991, ep: 1, token: null }), session);
  const now = Math.floor(Date.now() / 1000 + (session.serverTime - session.fetchedAt / 1000 + 60));
  const url = `https://anisnatch.cz/api/loadSVs/${now}`;
  const auth = checksum(JSON.parse(body).token);
  const raw = await curlBuf(url, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: https://anisnatch.cz/home', '--data-binary', body]);
  console.log('loadSVs raw bytes:', raw.length, 'head:', JSON.stringify(raw.slice(0, 24).toString('latin1')));
  const out = a._internals.decryptResponse(raw, auth, session.marker);
  console.log('token:null reply:', JSON.stringify(out).slice(0, 200));
  if (out && out.__error) {
    // the module's own flow: api/init first, then retry with token
    console.log('--- as expected pre-Task-190: need api/init token. Getting one via module flow ---');
  }
  // Use the module's own exports path: matchAnime works; now fetch loadSVs WITH a real token by
  // re-using module internals: replicate getSnatchToken via api/init wire call.
  const body2 = a._internals.buildWireBody(JSON.stringify({ token: null }), session);
  const now2 = Math.floor(Date.now() / 1000 + (session.serverTime - session.fetchedAt / 1000 + 60));
  const url2 = `https://anisnatch.cz/api/init/${now2}`;
  const auth2 = checksum(JSON.parse(body2).token);
  const raw2 = await curlBuf(url2, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: https://anisnatch.cz/home', '--data-binary', body2]);
  const init = a._internals.decryptResponse(raw2, auth2, session.marker);
  console.log('api/init:', JSON.stringify(init).slice(0, 260));
  if (!init || !init.token) { console.log('no token; stopping'); process.exit(0); }
  // loadSVs with token
  const session2 = await a.getSession();
  const body3 = a._internals.buildWireBody(JSON.stringify({ id: 52991, ep: 1, token: init.token }), session2);
  const now3 = Math.floor(Date.now() / 1000 + (session2.serverTime - session2.fetchedAt / 1000 + 60));
  const url3 = `https://anisnatch.cz/api/loadSVs/${now3}`;
  const raw3 = await curlBuf(url3, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: https://anisnatch.cz/home', '--data-binary', body3]);
  const svs = a._internals.decryptResponse(raw3, checksum(JSON.parse(body3).token), session2.marker);
  const cats = svs && svs.server ? Object.keys(svs.server) : [];
  console.log('loadSVs categories:', cats.join(','));
  for (const c of cats) {
    const list = svs.server[c] || [];
    console.log(`  ${c}: ${list.length} servers; first 3:`, list.slice(0, 3).map(s => `${s.title}/${s.server} p${s.priority} src=${String(s.source).slice(0, 40)}`).join(' | '));
  }
  const firstSrc = svs && svs.server && svs.server.sub && svs.server.sub[0] && svs.server.sub[0].source;
  if (firstSrc) {
    const page = await curlBuf('https://anisnatch.cz/video/' + firstSrc, ['-H', 'Referer: https://anisnatch.cz/home', '--compressed', '-w', '\n__HTTP__%{http_code}']);
    const str = page.toString('utf8');
    const m = str.match(/\n__HTTP__(\d+)$/);
    console.log('/video/ page status:', m ? m[1] : '?', 'bytes:', str.length);
    console.log('/video/ head:', JSON.stringify(str.slice(0, 300)));
    if (/Wait a moment|challenge|session\.js/.test(str)) console.log('CHALLENGE PAGE CONFIRMED (marker match)');
    const sj = str.match(/session\.js[^"']*/); if (sj) console.log('session.js ref:', sj[0]);
  }
  process.exit(0);
})().catch(e => { console.error('PROBE FAIL:', e.message); process.exit(1); });
