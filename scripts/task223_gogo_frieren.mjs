// Task 223 B2k — sub referer choice + frieren ep1 exact link.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, headers = {}) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// sub VTT referer matrix
const sub1 = 'https://hls.dramahot.top/v/scxqicy/ta9t4m1bhw/cm72fkvbpx/09qmw7k6mi5nzd/subs/6e4a0p3k8ehe9eee.vtt';
for (const [label, headers] of [
  ['megavid-referer', { Referer: 'https://megavid.buzz/' }],
  ['gogo-referer', { Referer: 'https://gogoanime.by/' }],
  ['dramahot-referer', { Referer: 'https://hls.dramahot.top/' }],
]) {
  const r = await g(sub1, headers);
  console.log(`${label.padEnd(18)} → ${r.status} ${r.body.slice(0, 30).replace(/\n/g, ' ')}`);
}

// frieren: exact links from series page 2 + constructed checks
const sr = await g('https://gogoanime.by/category/sousou-no-frieren-online/page/2/');
const eps2 = [...new Set([...sr.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/(sousou-no-frieren[a-z0-9-]*-episode-\d+-english-subbed)\/["']/g)].map((m) => m[1]))];
console.log('\npage2 frieren links:', eps2.slice(-6).join(' | '));
for (const u of [
  'https://gogoanime.by/sousou-no-frieren-episode-1-english-subbed/',
  'https://gogoanime.by/sousou-no-frieren-episode-14-english-subbed/',
]) {
  const r = await g(u, { Referer: 'https://gogoanime.by/' });
  console.log(`${u.slice(29)} → ${r.status} players=${r.body.includes('player-type-link')} title="${r.body.match(/<title>([^<]*)</)?.[1]?.slice(0, 60)}"`);
}
