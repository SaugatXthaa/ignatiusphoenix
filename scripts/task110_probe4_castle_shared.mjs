// Task 110 probe 4: Castle SHARED video path (no individual tracks) + m3u8 access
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

async function sharedProbe(keyword, movieMatch, season, episode) {
  console.log(`── ${keyword} ──`);
  const search = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.1.0/movie/searchByKeyword?${new URLSearchParams({ channel: 'IndiaA', clientType: '1', keyword, lang: 'en-US', mode: '1', packageName: 'com.external.castle', page: '1', size: '30' })}`)));
  const rows = search.data.rows || [];
  const row = rows.find(r => (r.title || r.name || '').toLowerCase() === movieMatch) || rows.find(r => (r.title || r.name || '').toLowerCase().includes(movieMatch)) || rows[0];
  const movieId = String(row.id);
  let det = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${movieId}&packageName=com.external.castle`)));
  let curId = movieId;
  if (season) {
    const s = (det.data.seasons || []).find(x => x.number === season);
    if (s?.movieId && String(s.movieId) !== movieId) {
      curId = String(s.movieId);
      det = JSON.parse(dec(await cGet(`${CASTLE_BASE}/film-api/v1.9.9/movie?channel=IndiaA&clientType=1&lang=en-US&movieId=${curId}&packageName=com.external.castle`)));
    }
  }
  const eps = det.data.episodes || [];
  const ep = episode ? eps.find(e => e.number === episode) : eps[0];
  console.log('ep tracks:', (ep?.tracks || []).map(t => `${t.languageName}/${t.existIndividualVideo}/vids=${(t.videos || []).length}`));
  const body = { mode: '1', appMarket: 'GuanWang', clientType: '1', woolUser: 'false', apkSignKey: 'ED0955EB04E67A1D9F3305B95454FED485261475', androidVersion: '13', movieId: curId, episodeId: String(ep.id), isNewUser: 'true', resolution: '2', packageName: 'com.external.castle' };
  const c = await cGet(`${CASTLE_BASE}/film-api/v2.0.1/movie/getVideo2?clientType=1&packageName=com.external.castle&channel=IndiaA&lang=en-US`, { method: 'POST', json: true, body: JSON.stringify(body) });
  const v = JSON.parse(dec(c));
  const m3u8 = v.data?.videoUrl;
  console.log('videoUrl:', (m3u8 || 'EMPTY').slice(0, 120));
  console.log('videos[]:', JSON.stringify(v.data?.videos || []));
  console.log('subtitles:', JSON.stringify((v.data?.subtitles || []).map(s => ({ ab: s.abbreviate, url: s.url?.slice(0, 70) }))));
  if (m3u8) {
    for (const [label, headers] of [
      ['plain', {}],
      ['chrome', { 'User-Agent': CHROME }],
      ['chrome+ref', { 'User-Agent': CHROME, Referer: `${CASTLE_BASE}/` }],
    ]) {
      try {
        const p = await fetch(m3u8, { headers });
        const b = await p.text();
        console.log(`${label}: ${p.status} ${p.headers.get('content-type')} | ${b.slice(0, 50).replace(/\n/g, '⏎')}`);
      } catch (e) { console.log(`${label}: ERR ${e.message}`); }
    }
    // child + segment
    const master = await (await fetch(m3u8, { headers: { 'User-Agent': CHROME } })).text();
    const child = master.split('\n').find(l => l && !l.startsWith('#'));
    if (child) {
      const childUrl = new URL(child.trim(), m3u8).href;
      const segRes = await fetch(childUrl, { headers: { 'User-Agent': CHROME } });
      const segBody = await segRes.text();
      const segLine = segBody.split('\n').find(l => l && !l.startsWith('#'));
      console.log('child:', segRes.status, 'segs:', segBody.split('\n').filter(l => l && !l.startsWith('#')).length);
      if (segLine) {
        const sRes = await fetch(new URL(segLine.trim(), childUrl).href, { headers: { 'User-Agent': CHROME, Range: 'bytes=0-2047' } });
        const buf = Buffer.from(await sRes.arrayBuffer());
        console.log('segment:', sRes.status, sRes.headers.get('content-type'), 'magic:', buf.subarray(0, 4).toString('hex'), `${buf.length}B`);
      }
    } else {
      console.log('NO child playlists (media playlist directly) — first lines:', master.slice(0, 150).replace(/\n/g, '⏎'));
    }
  }
}

await sharedProbe('Breaking Bad', 'breaking bad', 1, 1).catch(e => console.log('ERR BB:', e.message));
await sharedProbe('Inception 2010', 'inception', null, null).catch(e => console.log('ERR Inception:', e.message));
