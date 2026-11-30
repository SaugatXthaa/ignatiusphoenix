// Task 648 — fli.cx full measurement through the repo Fetcher (the adapter
// transport). Measures: sources API shape (movie+tv), subtitles API shape,
// HLS master + variant ladder (4K?), segment delivery law, anime inventory.
import { Fetcher } from '../src/utils/Fetcher.js';

const fetcher = new Fetcher(console);
const ctx = { hostUrl: 'http://localhost:0' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Referer: 'https://fli.cx/', Origin: 'https://fli.cx' };
const g = async (u, label, raw = false) => {
  try {
    const t0 = Date.now();
    const r = await fetcher.fetchWithTimeout(ctx, new URL(u), { headers: H, timeout: 20000, rawBuffer: true });
    const ms = Date.now() - t0;
    const body = r.data;
    const txt = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
    console.log(`\n== ${label}: ${r.status} ${ms}ms bytes=${txt.length}`);
    return raw ? txt : txt;
  } catch (e) { console.log(`\n== ${label}: ERR ${String(e && e.message || e).slice(0, 100)}`); return null; }
};

// 1) movie sources (Inception)
const mv = await g('https://fli.cx/api/sources/tt1375666', 'MOVIE sources tt1375666');
if (mv) { try { const j = JSON.parse(mv); console.log('keys:', Object.keys(j), 'sources:', (j.sources || []).map(s => `${s.name}/${s.kind}/${s.quality}/has=${s.has}`).slice(0, 8)); const first = (j.sources || []).find(s => s.src); console.log('first src head:', String(first && first.src).slice(0, 120)); } catch { console.log('parse fail:', mv.slice(0, 200)); } }

// 2) tv sources (GoT S1E1)
const tv = await g('https://fli.cx/api/sources/tt0944947?s=1&e=1', 'TV sources tt0944947 s1e1');
if (tv) { try { const j = JSON.parse(tv); console.log('sources:', (j.sources || []).map(s => `${s.name}/${s.kind}/${s.quality}/has=${s.has}`).slice(0, 8)); } catch { console.log('parse fail:', tv.slice(0, 200)); } }

// 3) subtitles movie
const subM = await g('https://fli.cx/api/subtitles/tt1375666', 'SUBS movie tt1375666');
if (subM) { try { const j = JSON.parse(subM); const tr = j.tracks || []; console.log('tracks:', tr.length, 'langs:', [...new Set(tr.map(t => t.language))].slice(0, 10)); if (tr[0]) console.log('track0:', JSON.stringify(tr[0]).slice(0, 160)); } catch { console.log('parse fail:', subM.slice(0, 200)); } }

// 4) subtitles tv
const subT = await g('https://fli.cx/api/subtitles/tt0944947/1/1', 'SUBS tv tt0944947/1/1');
if (subT) { try { const j = JSON.parse(subT); const tr = j.tracks || []; console.log('tracks:', tr.length, 'langs:', [...new Set(tr.map(t => t.language))].slice(0, 10)); } catch { console.log('parse fail:', subT.slice(0, 200)); } }

// 5) HLS master fetch + variant ladder (first flix-source m3u8 from movie answer)
if (mv) {
  try {
    const j = JSON.parse(mv);
    const hls = (j.sources || []).find(s => s.kind === 'hls' && s.src);
    if (hls) {
      const master = await g(hls.src, `HLS master (${hls.name})`);
      if (master) {
        const lines = master.split('\n');
        const res = lines.filter(l => l.includes('#EXT-X-STREAM-INF')).map(l => (l.match(/RESOLUTION=(\d+x\d+)/) || [])[1]).filter(Boolean);
        const variants = lines.filter(l => l && !l.startsWith('#')).slice(0, 5);
        console.log('ladder:', res.join(', '), '| first variant:', String(variants[0]).slice(0, 110));
        // 6) media playlist + segment delivery law
        if (variants[0]) {
          const vUrl = variants[0].startsWith('http') ? variants[0] : new URL(variants[0], hls.src).href;
          const media = await g(vUrl, 'media playlist');
          if (media) {
            const seg = media.split('\n').find(l => l && !l.startsWith('#'));
            console.log('segments:', media.split('\n').filter(l => l && !l.startsWith('#')).length, '| first seg:', String(seg).slice(0, 110));
            if (seg) {
              const segUrl = seg.startsWith('http') ? seg : new URL(seg, vUrl).href;
              const t0 = Date.now();
              try {
                const sr = await fetcher.fetchWithTimeout(ctx, new URL(segUrl), { headers: { 'User-Agent': UA }, timeout: 20000, rawBuffer: true });
                const b = sr.data;
                const head = b && b.length ? [...b.slice(0, 4)] : [];
                console.log(`segment bare-UA: ${sr.status} bytes=${b && b.length} ${ms0 = Date.now() - t0}ms magic=[${head.join(',')}]`);
              } catch (e) { console.log('segment bare-UA ERR:', String(e && e.message || e).slice(0, 80)); }
            }
          }
        }
      }
    } else console.log('no hls source in movie answer');
  } catch {}
}

// 7) anime inventory (Frieren S1E1 — imdb tt22248376)
const ani = await g('https://fli.cx/api/sources/tt22248376?s=1&e=1', 'ANIME sources Frieren tt22248376 s1e1');
if (ani) { try { const j = JSON.parse(ani); console.log('anime sources:', (j.sources || []).map(s => `${s.name}/${s.kind}/${s.quality}`).slice(0, 8)); } catch { console.log('parse fail:', ani.slice(0, 200)); } }
const aniSub = await g('https://fli.cx/api/subtitles/tt22248376/1/1', 'ANIME subs Frieren');
if (aniSub) { try { const j = JSON.parse(aniSub); console.log('anime sub tracks:', (j.tracks || []).length, (j.tracks || []).map(t => t.language).slice(0, 8)); } catch { console.log('parse fail:', aniSub.slice(0, 200)); } }
process.exit(0);
