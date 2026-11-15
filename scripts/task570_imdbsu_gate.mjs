#!/usr/bin/env node
// Task 570 — nextgencloudfabric captcha gate: measure the challenge contract.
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

// 1. get a fresh va token
await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
const a = await get('https://player.imdb.su/embed/va_src.php?path=%2Fembed%2Fmovie%2Ftt1375666', {
  Referer: 'https://player.imdb.su/embed/movie/tt1375666', Accept: 'application/json',
});
const src = String(a.body || '').match(/"src"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\\//g, '');
console.log('src:', src ? src.slice(0, 100) : 'NONE');

// 2. the gated player page — full dump (8KB)
const p = await get(src, { Referer: 'https://player.imdb.su/' });
const pb = String(p.body || '');
console.log('gate page:', p.statusCode, pb.length, 'B');
console.log('--- GATE PAGE HEAD ---');
console.log(pb.slice(0, 3200));

// 3. captcha api.php probe
const c = await get('https://nextgencloudfabric.com/embed/captcha/api.php', {
  Referer: src, Accept: 'application/json',
});
console.log('\ncaptcha api:', c.statusCode, String(c.body || '').replace(/\s+/g, ' ').slice(0, 500));
