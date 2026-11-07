// Task 487 r1: full extraction chains for the two live candidates —
// VaPlayer (streamdata.vaplayer.ru) and OneTouchTV (api3.devcorp.me AES-256).
// Ported verbatim from pmor's providers (vaplayer.js / onetouchtv.js).
import { createDecipheriv } from 'crypto';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const out = { vaplayer: {}, onetouch: {} };

// ---------- VaPlayer ----------
{
  const STREAM_API = 'https://streamdata.vaplayer.ru/api.php';
  const PLAYER_ORIGIN = 'https://nextgencloudfabric.com';
  const referer = `${PLAYER_ORIGIN}/embed/movie/tt0371746`;
  const res = await fetch(`${STREAM_API}?imdb=tt0371746&type=movie`, {
    headers: { 'User-Agent': UA, Referer: referer, Origin: PLAYER_ORIGIN },
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json();
  out.vaplayer.status = j.status_code;
  out.vaplayer.title = j.data?.title;
  const urls = j.data?.stream_urls || [];
  out.vaplayer.urls = urls;
  console.log(`[vaplayer] status=${j.status_code} title=${j.data?.title} urls=${urls.length}`);
  for (const u of urls.slice(0, 3)) {
    try {
      const r = await fetch(u, {
        headers: { 'User-Agent': UA, Referer: `${PLAYER_ORIGIN}/`, Origin: PLAYER_ORIGIN },
        signal: AbortSignal.timeout(15000),
      });
      const buf = Buffer.from(await r.arrayBuffer());
      const head = buf.subarray(0, 60).toString('utf8', );
      console.log(`  [play] ${r.status} ${r.headers.get('content-type')} len=${buf.length} head=${JSON.stringify(head.slice(0, 24))}`);
      out.vaplayer.play = out.vaplayer.play || [];
      out.vaplayer.play.push({ url: u.slice(0, 120), status: r.status, ct: r.headers.get('content-type'), m3u8: head.startsWith('#EXTM3U') });
    } catch (e) { console.log(`  [play] err ${String(e?.message || e).slice(0, 90)}`); }
  }
}

// ---------- OneTouchTV ----------
{
  const MAIN_URL = 'https://api3.devcorp.me';
  const AES_KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8');
  const AES_IV = Buffer.from('im72charPassword', 'utf8');
  // Exact port of pmor's decrypt(): s = encoded.replace(/-_\\./g, '/')  →
  // the literal 3-char sequence "-_." becomes "/", then '@' → '+', strip ws.
  function decryptExact(encoded) {
    let s = encoded.split('-_.').join('/').replace(/@/g, '+').replace(/\s+/g, '');
    const pad = s.length % 4;
    if (pad !== 0) s += '='.repeat(4 - pad);
    const buf = Buffer.from(s, 'base64');
    const dec = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
    const out2 = Buffer.concat([dec.update(buf), dec.final()]);
    return JSON.parse(out2.toString('utf8'));
  }
  async function fetchEnc(path) {
    const res = await fetch(`${MAIN_URL}${path}`, {
      headers: { 'User-Agent': UA, Referer: 'https://onetouchtv.xyz/' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decryptExact(await res.text());
  }
  try {
    const search = await fetchEnc('/vod/search?keyword=Iron%20Man');
    const results = Array.isArray(search?.result) ? search.result : (Array.isArray(search) ? search : []);
    console.log(`[onetouch] search results: ${results.length}`);
    out.onetouch.results = results.slice(0, 4).map(r => ({ id: r.id || r.vod_id, title: r.title || r.vod_name, type: r.type, year: r.year }));
    console.log('   ', JSON.stringify(out.onetouch.results).slice(0, 300));
    const hit = results.find(r => /iron man/i.test(String(r.title || r.vod_name || '')));
    if (hit) {
      const id = hit.id ?? hit.vod_id;
      const detail = await fetchEnc(`/vod/${id}/detail`);
      const det = detail?.result ?? detail;
      console.log(`[onetouch] detail keys: ${Object.keys(det || {}).slice(0, 12).join(',')}`);
      out.onetouch.detail = JSON.stringify(det).slice(0, 700);
      console.log('   ', out.onetouch.detail.slice(0, 500));
    }
  } catch (e) {
    console.log(`[onetouch] chain err: ${String(e?.message || e).slice(0, 140)}`);
    out.onetouch.error = String(e?.message || e).slice(0, 200);
  }
}

console.log('\nJSON-SUMMARY:', JSON.stringify(out).slice(0, 1600));
