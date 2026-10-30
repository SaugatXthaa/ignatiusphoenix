import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const key = 'qRDDHlFCSiqV1ySW';
// get cloud page (cookies from short hop)
const jarMap = new Map();
const s1 = await gotScraping.get(`https://short.azonahub.biz/embed/${key}`, { headers: { 'User-Agent': UA, Referer: 'https://multishows.top/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 20000 }, followRedirect: false });
for (const c of (s1.headers['set-cookie'] || [])) { const kv = c.split(';')[0]; const i = kv.indexOf('='); jarMap.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
const ck = [...jarMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const s2 = await gotScraping.get(`https://cloud.azonahub.biz/embed/${key}`, { headers: { 'User-Agent': UA, Referer: 'https://multishows.top/', Cookie: ck }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 20000 } });
console.log('cloud:', s2.statusCode);
const cm = s2.body.toString().match(/currentServers\s*=\s*(\[[\s\S]*?\]);/);
const servers = JSON.parse(cm[1]);
console.log('providers:', servers.map(s => s.key).join(','));
// try earnvids
const ev = servers.find(s => s.key === 'earnvids');
console.log('earnvids url:', ev?.url);
const evId = ev.url.split('/').pop();
// try the exact url form then /v/ form
for (const u of [ev.url, `https://morencius.com/v/${evId}`]) {
  const p = await gotScraping.get(u, { headers: { 'User-Agent': UA, Referer: 'https://cloud.azonahub.biz/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 20000 } });
  console.log('earnvids page', u.slice(0, 50), ':', p.statusCode, 'len', p.body.length, 'packed:', p.body.includes('p,a,c,k,e,d'));
  if (p.body.includes('p,a,c,k,e,d')) {
    const st = p.body.indexOf("eval(function(p,a,c,k,e,d)");
    const ps = p.body.indexOf("('", st) + 2;
    const pm = p.body.slice(ps).match(/([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
    if (pm) {
      const a = Number(pm[2]); const keys = pm[4].split('|');
      const out = pm[1].replace(/\b[0-9a-z]+\b/g, tok => { const i = parseInt(tok, a); return (i < keys.length && keys[i]) ? keys[i] : tok; });
      const m3u8 = [...new Set(out.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/g) || [])];
      console.log('  m3u8:', m3u8[0]?.slice(0, 100));
      if (m3u8[0]) {
        const v = await gotScraping.get(m3u8[0], { headers: { 'User-Agent': UA, Referer: 'https://morencius.com/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 20000 } });
        console.log('  validate:', v.statusCode, v.body.trimStart().slice(0, 7), [...new Set([...v.body.matchAll(/RESOLUTION=\d+x(\d+)/g)].map(m => m[1]))], 'audio:', [...new Set([...v.body.matchAll(/TYPE=AUDIO[^\n]*NAME="([^"]+)"/g)].map(m => m[1]))]);
      }
    }
  }
}
