// Task 183c: trace the FULL moviesdrive pixel chain hop-by-hop and collect
// every google URL form seen. Goal: find a hop that carries the real Drive
// file id (drive.google.com/uc?id=...) so we can build the
// drive.usercontent.google.com/download?id= form (the ONE google host class
// measured to answer 206 + Content-Range → TRUE seek).
import fs from 'fs';

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 1. fresh moviesdrive debug resolve (isolated path returns raw cards)
const dr = await fetch(`${PROD}/debug/source/moviesdrivev2?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(90000) });
const dj = await dr.json();
const raw = JSON.stringify(dj);
console.log('debug keys:', Object.keys(dj).slice(0, 12).join(','));
const results = dj.results || dj.streams || [];
console.log('results:', results.length);

// print every url shape
const urls = [];
for (const s of results) {
  const url = s.url || s.stream?.url || '';
  if (url) urls.push(url);
  for (const k of Object.keys(s)) {
    if (/url|link/i.test(k) && typeof s[k] === 'string' && s[k].startsWith('http')) urls.push(s[k]);
  }
}
const uniq = [...new Set(urls)];
console.log(`urls seen: ${uniq.length}`);
for (const u of uniq.slice(0, 12)) console.log('  -', u.slice(0, 150));

// 2. find a raw pixel.hubcloud URL from the scraper layer if exposed;
//    otherwise re-derive it: fetch the moviesdrive file page ourselves.
// Look for pixel/hubcloud/gamerxyt/worker forms in the payload
for (const pat of ['pixel.hubcloud', 'workers.dev', 'gamerxyt', 'drive.google', 'drive.usercontent', 'fsldownload', 'pixeldrain']) {
  const hits = uniq.filter(u => u.includes(pat));
  console.log(`pattern ${pat}: ${hits.length}`);
}
