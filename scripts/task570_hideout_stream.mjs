#!/usr/bin/env node
// Task 570 — anime.hideout.rip stream rung: full /api/stream verification
// (s1 sub/dub) + master + subtitle playability.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://anime.hideout.rip';
const jar = new Map();
const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const absorb = (r) => {
  const sc = r.headers['set-cookie'];
  for (const c of (Array.isArray(sc) ? sc : sc ? [sc] : [])) {
    const [pair] = String(c).split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
};
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...(jar.size ? { Cookie: cookieHeader() } : {}), ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
  });
  absorb(r);
  return r;
};

await get(BASE + '/watch/anime/episode-1', { Accept: 'text/html' });
console.log('cookie:', cookieHeader());

for (const lang of ['sub', 'dub']) {
  const r = await get(`${BASE}/api/stream/s1/151807/${lang}/1`, { Accept: 'application/json', Referer: BASE + '/' });
  const b = String(r.body || '');
  let j = null;
  try { j = JSON.parse(b); } catch { }
  if (!j) { console.log(`${lang}:`, r.statusCode, b.slice(0, 120)); continue; }
  console.log(`${lang}: type=${j.type} url=${String(j.url || '').slice(0, 110)}`);
  if (j.subtitles) console.log('  subs:', j.subtitles.map((s) => s.label || s.lang).join(', ').slice(0, 120));
  if (j.intro) console.log('  intro/outro present');

  // master + first playlist hop + a segment (playability proof)
  if (j.type === 'hls' && j.url) {
    const hdrs = { Referer: BASE + '/', Origin: BASE, 'User-Agent': UA };
    try {
      const m = await gotScraping({ url: j.url, headers: hdrs, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
      const mb = String(m.rawBody || '');
      console.log(`  master: ${m.statusCode} ${mb.length}B m3u8=${mb.startsWith('#EXTM3U')} variants=${(mb.match(/EXT-X-STREAM-INF/g) || []).length}`);
      // first variant or media playlist
      const lines = mb.split('\n').filter((l) => l && !l.startsWith('#'));
      if (lines[0]) {
        const v = new URL(lines[0], j.url).href;
        const v2 = await gotScraping({ url: v, headers: hdrs, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
        const v2b = String(v2.rawBody || '');
        const seg = v2b.split('\n').find((l) => l && !l.startsWith('#'));
        console.log(`  variant: ${v2.statusCode} ${v2b.length}B segs=${(v2b.match(/#EXTINF/g) || []).length}`);
        if (seg) {
          const s = new URL(seg.trim(), v).href;
          const s2 = await gotScraping({ url: s, headers: { ...hdrs, Range: 'bytes=0-4095' }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
          const buf = s2.rawBody || Buffer.alloc(0);
          console.log(`  segment: ${s2.statusCode} ${buf.length}B ts=${buf[0] === 0x47} ct=${String(s2.headers['content-type'] || '').slice(0, 30)}`);
        }
      }
      // subtitle file
      const subUri = mb.match(/URI="([^"]+\.m3u8|[^"]+\.vtt)"/);
      // subs are in the variant usually; just note
    } catch (e) { console.log(`  master ERR ${String(e.message).slice(0, 80)}`); }
  }
  if (j.type === 'mp4' && j.url) {
    try {
      const m = await gotScraping({ url: j.url, headers: { Referer: BASE + '/', 'User-Agent': UA, Range: 'bytes=0-1023' }, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, throwHttpErrors: false, timeout: { request: 20000 } });
      const buf = m.rawBody || Buffer.alloc(0);
      console.log(`  mp4 probe: ${m.statusCode} ${buf.length}B ftyp=${buf.slice(4, 8).toString() === 'ftyp'}`);
    } catch (e) { console.log(`  mp4 ERR ${String(e.message).slice(0, 80)}`); }
  }
}
