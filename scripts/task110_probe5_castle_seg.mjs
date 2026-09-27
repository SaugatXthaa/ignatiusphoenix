// Task 110 probe 5: Castle child playlist + segment URL structure
const CASTLE_BASE = 'https://api.hlowb.com';
const H = { 'User-Agent': 'okhttp/4.9.3', Accept: 'application/json', Referer: CASTLE_BASE };
const crypto = await import('crypto');
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

async function cGet(url, opts = {}) {
  const res = await fetch(url, { headers: opts.json ? { ...H, 'Content-Type': 'application/json' } : H, method: opts.method || 'GET', body: opts.body });
  const t = (await res.text()).trim();
  try { const j = JSON.parse(t); if (j?.data && typeof j.data === 'string') return j.data.trim(); } catch {}
  return t;
}
const keyRes = await (await fetch(`${CASTLE_BASE}/v0.1/system/getSecurityKey/1?channel=IndiaA&clientType=1&lang=en-US`, { headers: H })).json();
const raw = Buffer.concat([Buffer.from(keyRes.data, 'base64'), Buffer.from('T!BgJB')]);
const keyIv = raw.length === 16 ? raw : raw.subarray(0, 16);
const dec = (c) => { const d = crypto.createDecipheriv('aes-128-cbc', keyIv, keyIv); return Buffer.concat([d.update(Buffer.from(c, 'base64')), d.final()]).toString(); };

const search = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.1.0/movie/searchByKeyword?${new URLSearchParams({ channel: 'IndiaA', clientType: '1', keyword: 'Inception 2010', lang: 'en-US', mode: '1', packageName: 'com.external.castle', page: '1', size: '30' })}`)));
const movieId = String(search.data.rows[0].id);
const det = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${movieId}&packageName=com.external.castle`)));
const ep = det.data.episodes[0];
const body = { mode: '1', appMarket: 'GuanWang', clientType: '1', woolUser: 'false', apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13', movieId, episodeId: String(ep.id), isNewUser: 'true', resolution: '2', packageName: 'com.external.castle' };
const v = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=1&packageName=com.external.castle&channel=IndiaA&lang=en-US`, { method: 'POST', json: true, body: JSON.stringify(body) })));
const m3u8 = v.data.videoUrl;
console.log('master URL:', m3u8.split('?')[0]);
const master = await (await fetch(m3u8, { headers: { 'User-Agent': CHROME } })).text();
console.log('--- master ---\n' + master.split('\n').slice(0, 12).join('\n'));
const child = master.split('\n').find(l => l && !l.startsWith('#')).trim();
const childUrl = new URL(child, m3u8).href;
console.log('child URL:', childUrl.slice(0, 130));
const childBody = await (await fetch(childUrl, { headers: { 'User-Agent': CHROME } })).text();
console.log('--- child head ---\n' + childBody.split('\n').slice(0, 10).join('\n'));
console.log('--- child tail ---\n' + childBody.split('\n').slice(-4).join('\n'));
const segLine = childBody.split('\n').filter(l => l && !l.startsWith('#'))[2]; // 3rd segment
const segUrl = new URL(segLine.trim(), childUrl).href;
console.log('seg#3 URL:', segUrl.slice(0, 140));
const sRes = await fetch(segUrl, { headers: { 'User-Agent': CHROME } });
console.log('seg#3:', sRes.status, sRes.headers.get('content-type'));
if (sRes.ok) {
  const buf = Buffer.from(await sRes.arrayBuffer());
  console.log('magic:', buf.subarray(0, 4).toString('hex'), `${buf.length}B`);
}
// try adding auth_key from master query to segment
const authQ = new URL(m3u8).search;
if (authQ) {
  const sRes2 = await fetch(segUrl + authQ, { headers: { 'User-Agent': CHROME } });
  console.log('seg#3 +authQ:', sRes2.status, sRes2.headers.get('content-type'));
  if (sRes2.ok) {
    const buf2 = Buffer.from(await sRes2.arrayBuffer());
    console.log('magic:', buf2.subarray(0, 4).toString('hex'), `${buf2.length}B`);
  }
}
