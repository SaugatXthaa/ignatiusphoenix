import { got } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
function unpackPackr(html) {
  const st = html.find ? html.find("eval(function(p,a,c,k,e,d)") : html.indexOf("eval(function(p,a,c,k,e,d)");
  if (st < 0) return [];
  const ps = html.indexOf("('", st) + 2;
  const pm = html.slice(ps).match(/([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
  if (!pm) return [];
  const a = Number(pm[2]); const keys = pm[4].split('|');
  const out = pm[1].replace(/\b[0-9a-z]+\b/g, (tok) => { const i = parseInt(tok, a); return (i < keys.length && keys[i]) ? keys[i] : tok; });
  return [...new Set(out.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/g) || [])];
}
for (const [item, id] of [['the-colony-2', 'mkb853us6lcd'], ['hacksaw-ridge', '7a72igrcxfsp'], ['sardar-2', 'gyt9aya4nv97']]) {
  try {
    const r = await got(`https://morencius.com/v/${id}`, { headers: { 'user-agent': UA, referer: 'https://pro.iqsmartgames.com/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
    const urls = unpackPackr(r.body);
    console.log(`${item} (${id}): page=${r.statusCode} len=${r.body.length} m3u8=${urls.length}`);
    if (urls[0]) {
      const v = await got(urls[0], { headers: { 'user-agent': UA, referer: 'https://morencius.com/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 25000 } });
      const ok = v.body.includes('#EXTM3U');
      const res = [...v.body.matchAll(/RESOLUTION=(\d+x\d+)/g)].map(m => m[1]);
      const audio = [...v.body.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*NAME="([^"]+)"/g)].map(m => m[1]);
      console.log(`   validate: ${v.statusCode} EXTM3U=${ok} resolutions=${[...new Set(res)]} audioTracks=${[...new Set(audio)]}`);
    }
  } catch (e) { console.log(`${item}: ERR ${e.message.slice(0, 80)}`); }
}
