// Task 110 probe 3: Castle m3u8 access variants (fresh resolve) + subtitle langs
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

const search = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.1.0/movie/searchByKeyword?${new URLSearchParams({ channel: 'IndiaA', clientType: '1', keyword: 'Breaking Bad', lang: 'en-US', mode: '1', packageName: 'com.external.castle', page: '1', size: '30' })}`)));
const rows = search.data.rows || [];
const show = rows.find(r => (r.title || r.name || '').toLowerCase().includes('breaking')) || rows[0];
console.log('search:', rows.map(r => `${r.title || r.name}#${r.id}`));
const movieId = String(show.id);
const det = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${movieId}&packageName=com.external.castle`)));
const seasons = det.data.seasons || [];
console.log('seasons:', seasons.map(s => `${s.number}→${s.movieId}`));
const s1id = seasons.find(s => s.number === 1)?.movieId || movieId;
const det1 = String(s1id) === movieId ? det : JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${s1id}&packageName=com.external.castle`)));
const ep = (det1.data.episodes || []).find(e => e.number === 1) || (det1.data.episodes || [])[0];
console.log('ep:', ep?.id, 'tracks:', (ep?.tracks || []).map(t => `${t.languageName}/${t.existIndividualVideo}`));

const track = (ep.tracks || []).find(t => t.existIndividualVideo);
if (track) {
  const vids = track.videos || [];
  const maxRes = Math.max(...vids.filter(v => !v.premiumProPermission).map(v => v.resolution), 0) || Math.max(...vids.map(v => v.resolution), 2);
  const body = { mode: '1', appMarket: 'GuanWang', clientType: '1', woolUser: 'false', apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13', movieId: String(s1id), episodeId: String(ep.id), languageId: String(track.languageId), isNewUser: 'true', resolution: String(maxRes), packageName: 'com.external.castle' };
  const c = await cGet(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=1&packageName=com.external.castle&channel=IndiaA&lang=en-US`, { method: 'POST', json: true, body: JSON.stringify(body) });
  const v = JSON.parse(dec(c));
  const m3u8 = v.data?.videoUrl;
  console.log(`res=${maxRes} videoUrl:`, (m3u8 || '').slice(0, 130));
  console.log('resp subtitles:', JSON.stringify((v.data?.subtitles || []).map(s => s.abbreviate)));
  if (m3u8) {
    for (const [label, headers] of [
      ['plain-no-headers', {}],
      ['chrome-ua-only', { 'User-Agent': CHROME }],
      ['chrome+referer', { 'User-Agent': CHROME, Referer: `${CASTLE_BASE}/` }],
      ['okhttp-ua', { 'User-Agent': 'okhttp/4.9.3' }],
    ]) {
      try {
        const p = await fetch(m3u8, { headers });
        const body2 = await p.text();
        console.log(`${label}: ${p.status} ${p.headers.get('content-type')} | ${body2.slice(0, 60).replace(/\n/g, '⏎')}`);
      } catch (e) { console.log(`${label}: ERR ${e.message}`); }
    }
    // segment probe from first variant child
    const master = await (await fetch(m3u8, { headers: { 'User-Agent': CHROME } })).text();
    const child = master.split('\n').find(l => l && !l.startsWith('#'));
    if (child) {
      const childUrl = new URL(child.trim(), m3u8).href;
      const seg = await fetch(childUrl, { headers: { 'User-Agent': CHROME } });
      const segBody = await seg.text();
      const segLine = segBody.split('\n').find(l => l && !l.startsWith('#'));
      console.log('child playlist:', seg.status, '| first seg:', segLine ? new URL(segLine.trim(), childUrl).href.slice(0, 90) : 'none');
      if (segLine) {
        const segRes = await fetch(new URL(segLine.trim(), childUrl).href, { headers: { 'User-Agent': CHROME, Range: 'bytes=0-1023' } });
        const buf = Buffer.from(await segRes.arrayBuffer());
        console.log('segment:', segRes.status, segRes.headers.get('content-type'), 'magic:', buf.subarray(0, 4).toString('hex'), `(${buf.length}B)`);
      }
    }
  }
}
// Track-level subtitles union check
console.log('track-level subs:', JSON.stringify((ep.tracks || []).flatMap(t => (t.subtitles || []).map(s => s.abbreviate))));
