// Task 110 probe 2: Dahmer access variants + Castle hi-res + PurStream referer-less
const DUA = 'Mozilla/5.0 (Android) ExoPlayer';
const WUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const API = 'https://a.111477.xyz';

async function show(label, url, headers, method = 'GET', follow = true) {
  try {
    const res = await fetch(url, { method, headers, redirect: follow ? 'follow' : 'manual' });
    const ct = res.headers.get('content-type');
    let snip = '';
    if (method === 'GET' && (!ct || ct.includes('text/html'))) {
      const t = await res.text();
      snip = t.slice(0, 100).replace(/\s+/g, ' ');
    } else if (method === 'GET') {
      const buf = Buffer.from(await res.arrayBuffer()).subarray(0, 16);
      snip = buf.toString('hex');
    }
    console.log(`${label}: ${res.status} ${ct} loc=${res.headers.get('location')?.slice(0, 80) || '-'} accrng=${res.headers.get('accept-ranges') || '-'} len=${res.headers.get('content-length') || '-'} | ${snip}`);
    return res;
  } catch (e) {
    console.log(`${label}: ERR ${e.message}`);
    return null;
  }
}

// find a real file first
const dirRes = await fetch(`${API}/movies/Inception%20(2010)/`, { headers: { 'User-Agent': WUA } });
const html = await dirRes.text();
const links = [...html.matchAll(/<a[^>]*href=["']([^"']*)["'][^>]*>([^<]*)<\/a>/gis)]
  .map(m => ({ href: m[1], text: m[2].trim() }))
  .filter(l => l.text && l.href !== '../' && /\.(mkv|mp4|avi|webm)$/i.test(l.text));
const pick = links.find(l => /2160|4k/i.test(l.text)) || links[0];
console.log('picked file:', pick.text);
const fileUrl = `${API}/movies/Inception%20(2010)/${encodeURIComponent(pick.text.replace(/ /g, '%20'))}`.replace(/([^:]\/)\/+/g, '$1');

console.log('\n── Dahmer variants ──');
await show('D1 dir+Range+ExoUA nofollow', fileUrl, { 'User-Agent': DUA, Referer: `${API}/`, Range: 'bytes=0-1023' }, 'GET', false);
await show('D2 dir+Range+ExoUA follow', fileUrl, { 'User-Agent': DUA, Referer: `${API}/`, Range: 'bytes=0-1023' }, 'GET', true);
await show('D3 dir+Range+WUA follow', fileUrl, { 'User-Agent': WUA, Range: 'bytes=0-1023' }, 'GET', true);
await show('D4 dir+Range noUA follow', fileUrl, { Range: 'bytes=0-1023' }, 'GET', true);

// resolve the bulk url and try variants
const r1 = await fetch(fileUrl, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': DUA, Referer: `${API}/` } });
const finalUrl = r1.url;
console.log('redirected-to:', finalUrl.slice(0, 120));
if (finalUrl.includes('/bulk?u=')) {
  const inner = decodeURIComponent(finalUrl.split('u=')[1]);
  console.log('inner url:', inner.slice(0, 120));
  await show('D5 inner+Range+ExoUA', inner, { 'User-Agent': DUA, Referer: `${API}/`, Range: 'bytes=0-1023' });
  await show('D6 inner+Range noRef', inner, { 'User-Agent': DUA, Range: 'bytes=0-1023' });
}
await show('D7 bulk+Range+ExoUA', finalUrl, { 'User-Agent': DUA, Referer: `${API}/`, Range: 'bytes=0-1023' });
await show('D8 bulk+Range WUA', finalUrl, { 'User-Agent': WUA, Range: 'bytes=0-1023' });

// Castle hi-res: OST track resolution=3
console.log('\n── Castle 1080p attempt ──');
const CASTLE_BASE = 'https://api.hlowb.com';
const H = { 'User-Agent': 'okhttp/4.9.3', Accept: 'application/json', Referer: CASTLE_BASE };
const keyRes = await (await fetch(`${CASTLE_BASE}/v0.1/system/getSecurityKey/1?channel=IndiaA&clientType=1&lang=en-US`, { headers: H })).json();
const crypto = await import('crypto');
const keyIv = (() => {
  const raw = Buffer.concat([Buffer.from(keyRes.data, 'base64'), Buffer.from('T!BgJB')]);
  return raw.length === 16 ? raw : raw.subarray(0, 16);
})();
async function cGet(url, opts = {}) {
  const res = await fetch(url, { headers: opts.json ? { ...H, 'Content-Type': 'application/json' } : H, method: opts.method || 'GET', body: opts.body });
  const t = (await res.text()).trim();
  try { const j = JSON.parse(t); if (j?.data && typeof j.data === 'string') return j.data.trim(); } catch {}
  return t;
}
const dec = (c) => { const d = crypto.createDecipheriv('aes-128-cbc', keyIv, keyIv); return Buffer.concat([d.update(Buffer.from(c, 'base64')), d.final()]).toString(); };
const search = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.1.0/movie/searchByKeyword?${new URLSearchParams({ channel: 'IndiaA', clientType: '1', keyword: 'Inception 2010', lang: 'en-US', mode: '1', packageName: 'com.external.castle', page: '1', size: '30' })}`)));
const movieId = String(search.data.rows[0].id);
const det = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${movieId}&packageName=com.external.castle`)));
const ep = det.data.episodes[0];
const ost = ep.tracks.find(t => t.existIndividualVideo && t.videos?.some(v => v.resolution >= 3));
if (ost) {
  const targetRes = Math.max(...ost.videos.map(v => v.resolution));
  const body = { mode: '1', appMarket: 'GuanWang', clientType: '1', woolUser: 'false', apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13', movieId, episodeId: String(ep.id), languageId: String(ost.languageId), isNewUser: 'true', resolution: String(targetRes), packageName: 'com.external.castle' };
  const c = await cGet(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=1&packageName=com.external.castle&channel=IndiaA&lang=en-US`, { method: 'POST', json: true, body: JSON.stringify(body) });
  const v = JSON.parse(dec(c));
  console.log(`OST res=${targetRes}: videoUrl=`, (v.data?.videoUrl || '').slice(0, 120));
  console.log('subtitles:', JSON.stringify((v.data?.subtitles || []).map(s => s.abbreviate)));
  const m3u8 = v.data?.videoUrl;
  if (m3u8) {
    const p = await fetch(m3u8, { headers: { 'User-Agent': WUA } });
    console.log('m3u8 probe:', p.status, p.headers.get('content-type'), (await p.text()).slice(0, 80).replace(/\n/g, '⏎'));
  }
} else console.log('no track with res>=3');

// PurStream without referer
console.log('\n── PurStream referer-less ──');
const ps = await fetch('https://free.finepulfe.xyz/movies/27205-izjy4/master.m3u8', { headers: { 'User-Agent': WUA } });
console.log('no-referer probe:', ps.status, ps.headers.get('content-type'));
