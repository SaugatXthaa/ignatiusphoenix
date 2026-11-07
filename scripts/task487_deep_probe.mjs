// Task 487 r1c: deep playability probe — vaplayer walk + ladder; onetouch
// drama/anime episodes + stream resolution.
import { createDecipheriv } from 'crypto';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const PLAYER_ORIGIN = 'https://nextgencloudfabric.com';

// ---------- VaPlayer walk ----------
{
  const res = await fetch('https://streamdata.vaplayer.ru/api.php?imdb=tt0371746&type=movie', {
    headers: { 'User-Agent': UA, Referer: `${PLAYER_ORIGIN}/embed/movie/tt0371746`, Origin: PLAYER_ORIGIN },
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json();
  const urls = j.data?.stream_urls || [];
  console.log(`[vaplayer] Iron Man: ${urls.length} masters`);
  let idx = 0;
  for (const m of urls.slice(0, 2)) {
    idx++;
    try {
      const r = await fetch(m, { headers: { 'User-Agent': UA, Referer: `${PLAYER_ORIGIN}/`, Origin: PLAYER_ORIGIN }, signal: AbortSignal.timeout(15000) });
      const master = await r.text();
      const variants = [...master.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#]+)/g)];
      const resolutions = variants.map(v => (v[1].match(/RESOLUTION=(\d+x\d+)/) || [])[1] || '?');
      console.log(`  master${idx}: ${r.status} variants=${variants.length} res=${resolutions.join(',').slice(0, 80)}`);
      // walk the BEST variant (first listed)
      if (variants.length) {
        const vurl = new URL(variants[0][2].trim(), m).href;
        const vr = await fetch(vurl, { headers: { 'User-Agent': UA, Referer: `${PLAYER_ORIGIN}/` }, signal: AbortSignal.timeout(15000) });
        const vbody = await vr.text();
        const seg = vbody.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
        console.log(`    variant: ${vr.status} ct=${vr.headers.get('content-type')} segs=${(vbody.match(/#EXTINF/g) || []).length}`);
        if (seg) {
          const surl = new URL(seg, vurl).href;
          const sr = await fetch(surl, { headers: { 'User-Agent': UA, Referer: `${PLAYER_ORIGIN}/` }, signal: AbortSignal.timeout(20000) });
          const sb = Buffer.from(await sr.arrayBuffer());
          console.log(`    segment: ${sr.status} ct=${sr.headers.get('content-type')} len=${sb.length} ts-sync=${sb[0] === 0x47} fmp4=${sb.subarray(4, 8).toString() === 'styp' || sb.subarray(4, 8).toString() === 'ftyp'}`);
        }
      }
      // referer-gate check: bare fetch (no referer)
      const bare = await fetch(m, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      console.log(`    bare (no referer): ${bare.status} ${bare.headers.get('content-type')}`);
    } catch (e) { console.log(`  master${idx} err: ${String(e?.message || e).slice(0, 110)}`); }
  }
}

// ---------- OneTouchTV: drama + anime ----------
{
  const MAIN_URL = 'https://api3.devcorp.me';
  const AES_KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8');
  const AES_IV = Buffer.from('im72charPassword', 'utf8');
  function decryptExact(encoded) {
    let s = encoded.split('-_.').join('/').replace(/@/g, '+').replace(/\s+/g, '');
    const pad = s.length % 4;
    if (pad !== 0) s += '='.repeat(4 - pad);
    const buf = Buffer.from(s, 'base64');
    const dec = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
    return JSON.parse(Buffer.concat([dec.update(buf), dec.final()]).toString('utf8'));
  }
  async function fetchEnc(path) {
    const res = await fetch(`${MAIN_URL}${path}`, {
      headers: { 'User-Agent': UA, Referer: 'https://onetouchtv.xyz/' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decryptExact(await res.text());
  }
  for (const kw of ('Vincenzo,Frieren,Solo Leveling').split(',')) {
    try {
      const search = await fetchEnc(`/vod/search?keyword=${encodeURIComponent(kw)}`);
      const results = Array.isArray(search?.result) ? search.result : [];
      const hit = results.find(r => String(r.title || '').toLowerCase().includes(kw.toLowerCase().split(' ')[0].toLowerCase()));
      console.log(`[onetouch] "${kw}": ${results.length} results, hit=${hit ? hit.title : 'none'}`);
      if (!hit) continue;
      const det = (await fetchEnc(`/vod/${hit.id}/detail`))?.result;
      const eps = det?.episodes || [];
      const first = Array.isArray(eps) ? eps[0] : null;
      console.log(`   type=${det?.type} country=${det?.country} episodes=${Array.isArray(eps) ? eps.length : '?'} firstEp=${JSON.stringify(first).slice(0, 120)}`);
      // episode streams: the pmor provider calls /vod/<id>/episode/<playId>
      if (first?.id ?? first?.playId) {
        const pid = first.id ?? first.playId;
        const ep = (await fetchEnc(`/vod/${hit.id}/episode/${pid}`))?.result;
        console.log(`   episode keys: ${Object.keys(ep || {}).slice(0, 10).join(',')}`);
        const candidates = ep?.streams || ep?.urls || ep?.play_url || ep?.url || (ep?.episodes && ep.episodes[0]);
        console.log(`   episode payload: ${JSON.stringify(ep).slice(0, 500)}`);
      }
    } catch (e) { console.log(`[onetouch] "${kw}" err: ${String(e?.message || e).slice(0, 110)}`); }
  }
}
