// Task 648 — fli.cx measurement round 2: HLS ladder, segment law, dub probe.
import { Fetcher } from '../src/utils/Fetcher.js';

const fetcher = new Fetcher(console);
const ctx = { hostUrl: 'http://localhost:0' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Referer: 'https://fli.cx/', Origin: 'https://fli.cx' };
const g = async (u, hdrs, label) => {
  try {
    const t0 = Date.now();
    const r = await fetcher.fetchWithTimeout(ctx, new URL(u), { headers: hdrs || H, timeout: 25000, rawBuffer: true });
    console.log(`== ${label}: ${r.status} ${Date.now() - t0}ms bytes=${r.data && r.data.length}`);
    return Buffer.isBuffer(r.data) ? r.data.toString('utf8') : String(r.data);
  } catch (e) { console.log(`== ${label}: ERR ${String(e && e.message || e).slice(0, 90)}`); return null; }
};

// 1) master playlist (absolute s.fli.cx URL from the movie answer)
const master = await g('https://s.fli.cx/s/ZGhsqm52sc_rdCClSNsSYF5aB9wbATJA4IlPXzw7E94bnCkcebCvwUU8OHSLntL3yO0g-X8WevTab09p2-Q5dlUwmimBHi592m7pw9Psf24zww.m3u8', H, 'MASTER (fli.cx headers)');
if (master) {
  const lines = master.split('\n');
  const res = lines.filter(l => l.includes('#EXT-X-STREAM-INF')).map(l => (l.match(/RESOLUTION=(\d+x\d+)/) || [])[1]);
  console.log('ladder:', res.join(','));
  const firstVar = lines.find(l => l && !l.startsWith('#'));
  console.log('variant URI form:', String(firstVar).slice(0, 130));
  if (firstVar) {
    const vUrl = /^https?:/.test(firstVar) ? firstVar : new URL(firstVar, 'https://s.fli.cx/s/x.m3u8').href;
    const media = await g(vUrl, 'MEDIA playlist');
    if (media) {
      const seg = media.split('\n').find(l => l && !l.startsWith('#'));
      console.log('segments:', media.split('\n').filter(l => l && !l.startsWith('#')).length, 'first:', String(seg).slice(0, 120));
      // 2) segment delivery law: BARE UA (no referer) — the player contract
      if (seg) {
        const segUrl = /^https?:/.test(seg) ? seg : new URL(seg, vUrl).href;
        const r = await fetcher.fetchWithTimeout(ctx, new URL(segUrl), { headers: { 'User-Agent': UA }, timeout: 25000, rawBuffer: true });
        const b = r.data;
        const magic = b && b.length ? Array.from(b.slice(0, 4)).join(',') : '-';
        const isTs = magic === '71,0,1,0' || magic.startsWith('71');
        console.log(`SEGMENT bare-UA: ${r.status} bytes=${b && b.length} magic=[${magic}] mpegts=${isTs}`);
        // 3) range law
        try {
          const rr = await fetcher.fetchWithTimeout(ctx, new URL(segUrl), { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, timeout: 25000, rawBuffer: true });
          console.log(`SEGMENT Range: ${rr.status} bytes=${rr.data && rr.data.length}`);
        } catch (e) { console.log('range ERR', String(e && e.message || e).slice(0, 60)); }
      }
    }
  }
}

// 4) dub probe: anime with known dubs — JJK (tt23822982? use tmdb->imdb below), Attack on Titan tt2560140 s1e1
for (const [label, url] of [
  ['AoT S1E1', 'https://fli.cx/api/sources/tt2560140?s=1&e=1'],
  ['Frieren E2', 'https://fli.cx/api/sources/tt22248376?s=1&e=2'],
]) {
  const t = await g(url, H, label);
  if (t) {
    try {
      const j = JSON.parse(t);
      const langs = {};
      for (const s of j.sources || []) langs[s.lang || 'none'] = (langs[s.lang || 'none'] || 0) + 1;
      const kinds = {};
      for (const s of j.sources || []) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
      const quals = [...new Set((j.sources || []).map(s => s.quality))];
      console.log(`   langs=${JSON.stringify(langs)} kinds=${JSON.stringify(kinds)} quals=${JSON.stringify(quals)} n=${(j.sources || []).length}`);
      const dub = (j.sources || []).find(s => s.lang === 'dub');
      if (dub) console.log('   dub row:', JSON.stringify(dub).slice(0, 200));
    } catch { console.log('   parse fail', t.slice(0, 120)); }
  }
}
process.exit(0);
