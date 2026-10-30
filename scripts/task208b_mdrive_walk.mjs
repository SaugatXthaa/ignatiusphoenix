// Task 208b — walk mdrive.lol/archive/<id>/ (the new quality resolver).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const g = async (url, label, opts = {}) => {
  const r = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html', ...(opts.headers || {}) },
    throwHttpErrors: false, http2: false, timeout: { request: 25000 }, followRedirect: opts.follow !== false,
  });
  const body = String(r.body || '');
  console.log(`${label}: HTTP ${r.statusCode} len=${body.length} final=${String(r.url || '').slice(0, 90)}`);
  return { r, body };
};

const a = await g('https://mdrive.lol/archive/21126/', 'archive 1080p');
const b = a.body;
console.log('title:', (b.match(/<title>([^<]*)<\/title>/) || [])[1]);
const hrefs = [...new Set([...b.matchAll(/(?:href|src|action)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]))];
const hosts = hrefs.filter((u) => !/mdrive\.lol\/wp-|\.css|\.js|\.png|\.jpg|\.svg|fonts|gravatar|schema\.org/.test(u));
console.log('external/action links:');
hosts.slice(0, 15).forEach((u) => console.log('  ', u.slice(0, 140)));
const anchors = [...b.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]{0,90}?)<\/a>/gi)]
  .filter((m) => /hubcloud|hubdrive|pixeldrain|gdrive|gamerxyt|workers|download|watch|stream|direct/i.test(m[1] + m[2]))
  .slice(0, 12);
console.log('download anchors:');
anchors.forEach((m) => console.log('  ', m[2].replace(/<[^>]+>/g, ' ').trim().slice(0, 70), '→', m[1].slice(0, 120)));
// inline JS redirects / encrypted blobs
const jsRedir = [...new Set([...b.matchAll(/(?:window\.location|location\.href|window\.open)\s*[=(]\s*["']([^"']+)["']/g)].map((m) => m[1]))];
console.log('js redirects:', jsRedir.slice(0, 5));
const b64 = [...new Set([...b.matchAll(/["']([A-Za-z0-9+/=]{80,})["']/g)].map((m) => m[1]))];
console.log('b64 blobs:', b64.length, b64[0] ? b64[0].slice(0, 80) : '');
