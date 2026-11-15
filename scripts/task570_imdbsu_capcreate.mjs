#!/usr/bin/env node
// Task 570 — captcha create: can the challenge be solved server-side?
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
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true, http2: true,
  });
  absorb(r);
  return r;
};

for (const type of ['random', 'slide', 'rotate']) {
  const r = await get(`https://nextgencloudfabric.com/embed/captcha/api.php?action=create&type=${type}&_=${Date.now()}`, {
    Referer: 'https://nextgencloudfabric.com/', Accept: 'application/json',
  });
  const body = String(r.body || '').replace(/\s+/g, ' ').slice(0, 400);
  console.log(`create type=${type}: ${r.statusCode}`, body);
}
