// Inspect api/anime (watch URL pattern) + a real watch page (iframe/snatchToken context)
const a = require('/home/z/my-project/phoenix-analysis/src/nuvio/anisnatch.cjs');
const { execFile } = require('child_process');
const fs = require('fs');
const JAR = __dirname + '/ans_cookies.txt';
const BASE = 'https://anisnatch.cz';
function curl(url, args = []) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-m', '25', '--proto', '=http,https', '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', '-b', JAR, '-c', JAR, ...args, '--', url], { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout.length) return reject(err);
      resolve(stdout);
    });
  });
}
function checksum(str) { let r = 0; for (let i = 0; i < str.length; i++) r += str.charCodeAt(i); return String(r); }
(async () => {
  // warm cookies with the home page first
  await curl(BASE + '/home', ['--compressed']);
  const session = await a.getSession();
  async function api(path, obj) {
    const body = a._internals.buildWireBody(JSON.stringify(obj), session);
    const now = Math.floor(Date.now() / 1000 + (session.serverTime - session.fetchedAt / 1000 + 60));
    const raw = await curl(`${BASE}/${path}/${now}`, ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Referer: ' + BASE + '/home', '--data-binary', body]);
    return a._internals.decryptResponse(raw, checksum(JSON.parse(body).token), session.marker);
  }
  const init = await api('api/init', { token: null });
  console.log('init token:', init && init.token ? init.token.slice(0, 18) + '...' : JSON.stringify(init).slice(0, 120));
  const anime = await api('api/anime', { id: 52991, user: null });
  if (!anime || anime.__error) { console.log('api/anime fail:', JSON.stringify(anime).slice(0, 200)); process.exit(0); }
  console.log('api/anime keys:', Object.keys(anime).join(','));
  console.log('titles:', JSON.stringify({ en: anime.title_en, romaji: anime.title_romaji, native: anime.title_native }).slice(0, 200));
  console.log('ops:', JSON.stringify(anime.ops).slice(0, 400));
  console.log('link/url-ish fields:', JSON.stringify({ slug: anime.slug, link: anime.link, url: anime.url }).slice(0, 300));
  fs.writeFileSync(__dirname + '/anime_52991.json', JSON.stringify(anime, null, 1));
  process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
