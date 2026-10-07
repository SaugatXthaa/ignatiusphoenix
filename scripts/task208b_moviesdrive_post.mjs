// Task 208b — walk the full Inception chain on new1.moviesdrive.beer:
// post page → download-page links → intermediate resolver → final stream URL.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://new1.moviesdrive.beer';

const g = async (url, label, opts = {}) => {
  const r = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html', Referer: `${BASE}/`, ...(opts.headers || {}) },
    throwHttpErrors: false, http2: false, timeout: { request: 25000 }, followRedirect: opts.follow !== false,
  });
  const body = String(r.body || '');
  console.log(`${label}: HTTP ${r.statusCode} len=${body.length} final=${r.url?.slice(0, 90) || ''}`);
  return { r, body };
};

// 1. post page
const post = await g(`${BASE}/inception-2010/`, 'post page');
const b = post.body;
// download buttons / link blobs
const hrefs = [...new Set([...b.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]))];
const interesting = hrefs.filter((u) => /hubcloud|hubdrive|gamerxyt|pixeldrain|workers\.dev|drive|download|links|redirect/i.test(u));
console.log('link candidates:');
interesting.slice(0, 12).forEach((u) => console.log('  ', u.slice(0, 130)));
// any encrypted/base64 blobs (the site historically base64'd quality maps)
const b64links = [...new Set([...b.matchAll(/["']([A-Za-z0-9+/=]{60,})["']/g)].map((m) => m[1]))];
console.log('b64 blobs:', b64links.length);
// anchor text near download links
const anchors = [...b.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]{0,80}?)<\/a>/gi)]
  .filter((m) => /hubcloud|hubdrive|pixeldrain|gdrive|download/i.test(m[1]) || /download|1080p|4K|720p/i.test(m[2]))
  .slice(0, 10);
anchors.forEach((m) => console.log('  anchor:', m[2].replace(/<[^>]+>/g, '').trim().slice(0, 60), '→', m[1].slice(0, 110)));
