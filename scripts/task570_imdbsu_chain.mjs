#!/usr/bin/env node
// Task 570 — corrected server-side imdb.su chain:
//   imdb.su/embed/movie/ttX --302--> player.imdb.su/embed/movie/ttX
//   player.imdb.su/embed/va_src.php?path=... -> {src: nextgencloudfabric.com/embed/...?va=TOKEN}
//   -> fetch the nextgencloudfabric player page (Referer player.imdb.su) and
//   find the stream API inside.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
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
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true, http2: true,
  });
  absorb(r);
  return r;
};

// 1. embed page (follows 302 to player.imdb.su)
const e = await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
console.log('step1:', e.statusCode, 'final:', e.url, 'jar:', cookieHeader().slice(0, 100));

// 2. va_src on the PLAYER host
const a = await get('https://player.imdb.su/embed/va_src.php?path=%2Fembed%2Fmovie%2Ftt1375666', {
  Referer: 'https://player.imdb.su/embed/movie/tt1375666',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'X-Requested-With': 'XMLHttpRequest',
});
const ab = String(a.body || '').replace(/\s+/g, ' ');
console.log('step2 va_src(player host):', a.statusCode, 'json:', ab.trimStart().startsWith('{'));
console.log('  body:', ab.slice(0, 400));

// 3. parse {src} and fetch the player page
const m = ab.match(/"src"\s*:\s*"([^"]+)"/);
if (m) {
  const src = m[1].replace(/\\\//g, '/');
  console.log('\nstep3 src:', src.slice(0, 120));
  const p = await get(src, { Referer: 'https://player.imdb.su/' });
  const pb = String(p.body || '');
  console.log('player page:', p.statusCode, pb.length, 'B, final:', p.url);
  // what's inside?
  const ifr = [...pb.matchAll(/<iframe[^>]*>/g)].map((x) => x[0].replace(/\s+/g, ' ').slice(0, 200));
  console.log('iframes:', ifr);
  const apis = [...new Set([...pb.matchAll(/['"](\/api[^'"]{0,90}|https?:\/\/[^'"]{0,110}(?:api|stream|play)[^'"]{0,60})['"]/gi)].map((x) => x[1]))];
  console.log('api-ish refs:', JSON.stringify(apis.slice(0, 25), null, 1));
  const inl = [...pb.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((x) => x[1]).filter((s) => s.trim().length > 60);
  for (const s of inl.slice(0, 4)) console.log(`\n--- INLINE (${s.length}) ---\n${s.replace(/\s+/g, ' ').slice(0, 1800)}`);
}
