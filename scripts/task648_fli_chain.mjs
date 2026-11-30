#!/usr/bin/env node
// Task 648 — full fli.cx chain measurement through got-scraping (the passing transport).
import { gotScraping } from 'got-scraping';

const B = 'https://fli.cx';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Origin: B, Referer: `${B}/`, Accept: 'application/json, text/plain, */*' };

async function getJson(url) {
  const res = await gotScraping({ url, headers: H, timeout: { request: 25000 }, responseType: 'text' });
  let json = null; try { json = JSON.parse(String(res.body)); } catch { }
  return { status: res.statusCode, json, head: String(res.body || '').slice(0, 160) };
}
async function getText(url) {
  const res = await gotScraping({ url, headers: H, timeout: { request: 25000 }, responseType: 'text' });
  return { status: res.statusCode, text: String(res.body || '') };
}

console.log('== FLI.CX chain (got-scraping) ==');
// Movie: Inception imdb tt1375666 — sources API takes the imdb id directly
const s1 = await getJson(`${B}/api/sources/tt1375666`);
console.log('movie sources:', s1.status, JSON.stringify(s1.json?.sources?.map((s) => ({ n: s.name, k: s.kind, q: s.quality, has: s.has, src: String(s.src).slice(0, 60) })) || s1.head).slice(0, 400));
// TV: GoT S1E1
const s2 = await getJson(`${B}/api/sources/tt0944947?s=1&e=1`);
console.log('tv sources:', s2.status, JSON.stringify(s2.json?.sources?.map((s) => ({ n: s.name, k: s.kind, q: s.quality })) || s2.head).slice(0, 300));
// Anime: Frieren — does the API carry it? (tmdb:209867 → imdb tt22248376)
const s3 = await getJson(`${B}/api/sources/tt22248376?s=1&e=1`);
console.log('anime sources:', s3.status, JSON.stringify(s3.json?.sources?.map((s) => ({ n: s.name, k: s.kind, q: s.quality })) || s3.head).slice(0, 300));
// Subtitles
const sub1 = await getJson(`${B}/api/subtitles/tt1375666`);
console.log('subs movie:', sub1.status, Array.isArray(sub1.json?.tracks) ? `${sub1.json.tracks.length} tracks; langs ${[...new Set(sub1.json.tracks.map(t => t.language))].join(',')}; sample ${JSON.stringify(sub1.json.tracks[0]).slice(0, 160)}` : sub1.head);
const sub2 = await getJson(`${B}/api/subtitles/tt0944947/1/1`);
console.log('subs tv:', sub2.status, Array.isArray(sub2.json?.tracks) ? `${sub2.json.tracks.length} tracks` : sub2.head);
// Playlist walk on the first hls source
const src = (s1.json?.sources || s2.json?.sources || []).find((x) => x.kind === 'hls' && x.src && x.has !== false);
if (src) {
  const pl = await getText(src.src.startsWith('http') ? src.src : B + src.src);
  const isM3U = pl.text.includes('#EXTM3U');
  const variants = (pl.text.match(/RESOLUTION=(\d+)x(\d+)/g) || []).slice(0, 8);
  console.log(`playlist[${src.name}]:`, pl.status, isM3U ? 'EXTM3U' : 'not-m3u', 'variants:', variants.join(' '));
  const firstUri = pl.text.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))[0];
  if (firstUri) {
    const abs = firstUri.startsWith('http') ? firstUri : new URL(firstUri, src.src).href;
    const seg = await fetch(abs, { headers: { 'User-Agent': UA, Referer: `${B}/` } }).catch(() => null);
    if (seg) {
      const buf = Buffer.from(await seg.arrayBuffer().then((ab) => ab.slice(0, 8)));
      console.log('variant byte probe:', seg.status, buf.toString('hex').slice(0, 16), '| ct:', seg.headers.get('content-type'), '| url:', abs.slice(0, 90));
    }
  }
}
