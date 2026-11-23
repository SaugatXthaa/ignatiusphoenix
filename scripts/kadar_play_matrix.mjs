// Final playability matrix: fresh tokens → master → child variant → segment.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA };

const get = async (url, extra = {}, timeout = 25000) => {
  try {
    const res = await fetch(url, { headers: { ...H, ...extra }, signal: AbortSignal.timeout(timeout) });
    const text = await res.text();
    return { status: res.status, text, buf: Buffer.from(text.slice(0, 400), 'latin1') };
  } catch (e) { return { status: 0, text: '', buf: Buffer.alloc(0), err: e.message }; }
};

console.log('=== ANIGATO: master → child → segment ===');
const ag = await get('https://anigato.lol/api/watch/154587/sub/1', { Referer: 'https://anigato.lol/' });
const agS = (ag.json?.streams || [])[0];
if (agS) {
  const agUrl = agS.url.startsWith('http') ? agS.url : 'https://anigato.lol' + agS.url;
  const m = await get(agUrl, { Referer: 'https://anigato.lol/' });
  console.log('master:', m.status, (m.text.match(/RESOLUTION=\d+x\d+/g) || []).join(','));
  const childUri = m.text.split('\n').find(l => l.trim() && !l.startsWith('#'));
  if (childUri) {
    const childUrl = new URL(childUri.trim(), agUrl).href;
    const c = await get(childUrl, { Referer: 'https://anigato.lol/' });
    console.log('child:', c.status, (c.text.match(/RESOLUTION=\d+x\d+/g) || []).join(','), 'segments:', (c.text.match(/\.ts|\.mp4|EXTINF/g) || []).length);
    const segUri = c.text.split('\n').reverse().find(l => l.trim() && !l.startsWith('#'));
    if (segUri) {
      const segUrl = new URL(segUri.trim(), childUrl).href;
      const sres = await fetch(segUrl, { headers: { Referer: 'https://anigato.lol/' }, signal: AbortSignal.timeout(15000) });
      const buf = Buffer.from(await sres.arrayBuffer());
      console.log('segment:', sres.status, buf.length + 'B', 'mpegts magic:', buf.length > 4 && buf[0] === 0x47 ? 'YES (0x47)' : 'no (' + buf.slice(0, 4).toString('hex') + ')');
    }
  }
  // subtitle track fetch
  const sub0 = (agS.subtitles || [])[0];
  if (sub0) {
    const su = sub0.url.startsWith('http') ? sub0.url : 'https://anigato.lol' + sub0.url;
    const sv = await get(su, {});
    console.log('subtitle track:', sv.status, sv.text.slice(0, 60).replace(/\n/g, ' | '));
  }
}

console.log('\n=== ANIXO: master → child ===');
const ax = await get('https://anixo.buzz/api/stream/resolve?anilistId=154587&episode=1&track=sub&server=1', { Referer: 'https://anixo.buzz/embed/ani/154587/1/sub' });
if (ax.json?.streamUrl) {
  const m = await get(ax.json.streamUrl, { Referer: 'https://anixo.buzz/' });
  console.log('master:', m.status, (m.text.match(/RESOLUTION=\d+x\d+/g) || []).join(','), m.text.slice(0, 60).replace(/\n/g, ' | '));
  const childUri = m.text.split('\n').find(l => l.trim() && !l.startsWith('#'));
  if (childUri) {
    const cu = new URL(childUri.trim(), ax.json.streamUrl).href;
    const c = await get(cu, { Referer: 'https://anixo.buzz/' });
    console.log('child:', c.status, 'segments:', (c.text.match(/EXTINF/g) || []).length);
    const segUri = c.text.split('\n').reverse().find(l => l.trim() && !l.startsWith('#'));
    if (segUri) {
      const segUrl = new URL(segUri.trim(), cu).href;
      const sres = await fetch(segUrl, { headers: { Referer: 'https://anixo.buzz/' }, signal: AbortSignal.timeout(15000) });
      const buf = Buffer.from(await sres.arrayBuffer());
      console.log('segment:', sres.status, buf.length + 'B', 'magic:', buf.slice(0, 4).toString('hex'));
    }
  }
}

console.log('\n=== MEGAVID: fresh source → master ===');
const mv = await get('https://megavid.buzz/ani/154587/1/sub/source', { Referer: 'https://megavid.buzz/', 'X-Requested-With': 'XMLHttpRequest' });
console.log('source:', mv.status, mv.json?.status);
if (mv.json?.source) {
  const m = await get(mv.json.source, { Referer: 'https://megavid.buzz/' });
  console.log('master:', m.status, m.err || '', m.text.slice(0, 100).replace(/\n/g, ' | '));
}
