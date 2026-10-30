// Task 316 — probe each cinecat upstream leg directly from sandbox egress
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const probes = [
  ['febbox movie', 'https://febbox.andresdev.org/m/tt1375666', { 'User-Agent': UA }],
  ['lumen movie', 'https://lul.aether.cx/movie/27205', { 'User-Agent': UA, Referer: 'https://aether.cx/', Origin: 'https://aether.cx' }],
  ['xprime darkness', 'https://backend.xprime.tv/darkness?id=27205&imdb=tt1375666&turnstile=', { 'User-Agent': UA }],
  ['xprime primenet', 'https://backend.xprime.tv/primenet?id=27205&imdb=tt1375666&turnstile=', { 'User-Agent': UA }],
  ['xprime mary', 'https://backend.xprime.tv/mary?id=27205&imdb=tt1375666&turnstile=', { 'User-Agent': UA }],
  ['vdrk subs movie', 'https://sub.vdrk.site/v1/movie/tt1375666', { 'User-Agent': UA }],
  ['zcdn movie', 'https://zcdn.bluevelvet.space/cdn?tmdb=27205&type=movie', { 'User-Agent': UA }],
];
for (const [name, url, headers] of probes) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    const body = await r.text();
    console.log(`${name}: ${r.status} @${Date.now() - t0}ms  body[0..150]=${body.slice(0, 150).replace(/\n/g, ' ')}`);
  } catch (e) {
    console.log(`${name}: FETCH-FAIL ${String(e.cause?.code || e.message).slice(0, 80)} @${Date.now() - t0}ms`);
  }
}
// DNS check for febbox/lumen
import { promises as dns } from 'dns';
for (const h of ['febbox.andresdev.org', 'lul.aether.cx', 'backend.xprime.tv']) {
  try { const a = await dns.resolve4(h); console.log(`DNS ${h}: ${a.join(',')}`); }
  catch (e) { console.log(`DNS ${h}: ${e.code}`); }
}
