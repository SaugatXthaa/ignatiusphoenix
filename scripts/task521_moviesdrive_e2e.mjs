// Task 521 — MoviesDrive end-to-end reproduction on the NEW base
// (new2.moviesdrive.cyou): search → resolve → PLAYABLE check (HTTP 206 Range
// with real media magic bytes). Mirrors the VERSION-comment claims.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const md = require('../src/nuvio/moviesdrive_v2.cjs');

const query = process.argv[2] || 'inception';
console.log('MAIN_URL =', md.MAIN_URL);
const t0 = Date.now();
const hits = await md.searchMoviesdrive(query, 5);
console.log(`searchMoviesdrive("${query}") in ${Date.now() - t0} ms → ${Array.isArray(hits) ? hits.length : typeof hits} hit(s)`);
if (!Array.isArray(hits) || !hits.length) process.exit(2);
for (const h of hits.slice(0, 5)) console.log(` - ${(h.title || '?').toString().slice(0, 60)} | ${String(h.permalink || '').slice(0, 90)}`);
const t1 = Date.now();
const target = hits[0].permalink;
const links = await md.getDownloadLinks(target, { type: 'movie' }, {});
console.log(`getDownloadLinks(${String(target).slice(0, 70)}) in ${Date.now() - t1} ms → ${Array.isArray(links) ? links.length : typeof links} result(s)`);
if (!Array.isArray(links) || !links.length) process.exit(2);
for (const l of links.slice(0, 6)) {
  console.log(` - [${l.quality || l.label || '?'}] ${(l.title || l.name || '').toString().slice(0, 70)} | url=${String(l.url || l.link || '').slice(0, 90)}`);
}
// Playable check on the first direct-looking URL
const pick = links.find((l) => /^https?:/.test(String(l.url || l.link || '')));
const url = pick && (pick.url || pick.link);
if (!url) { console.log('no http url to probe'); process.exit(3); }
const ac = new AbortController();
const timer = setTimeout(() => ac.abort(), 25000);
try {
  const r = await fetch(url, { headers: { Range: 'bytes=0-131071', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36', referer: md.MAIN_URL + '/' }, signal: ac.signal, redirect: 'follow' });
  const buf = Buffer.from(await r.arrayBuffer());
  const magic = buf.subarray(0, 4).toString('hex');
  const isMatroska = magic === '1a45dfa3';
  const isMp4 = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  console.log(`PROBE ${r.status} len=${buf.length} magic=${magic} matroska=${isMatroska} mp4=${isMp4} type=${r.headers.get('content-type')} range=${r.headers.get('content-range')}`);
  console.log(r.status === 206 && (isMatroska || isMp4) ? 'PLAYABLE CONFIRMED' : 'NOT CONFIRMED PLAYABLE');
} finally { clearTimeout(timer); }
