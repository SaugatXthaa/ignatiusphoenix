// Task 223 B2l — frieren pagination reality + ep28 chain proof.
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
const IFRAME_HDRS = { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html,application/xhtml+xml', Referer: 'https://gogoanime.by/player/' };
const decodeEntities = (s) => s.replace(/&amp;/g, '&');

// 1. what does frieren pagination page 2 actually contain?
for (const u of ['https://gogoanime.by/series/sousou-no-frieren-online/page/2/', 'https://gogoanime.by/category/sousou-no-frieren-online/page/2/']) {
  const r = await g(u, { Referer: 'https://gogoanime.by/' });
  const fri = [...new Set([...r.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/(sousou-no-frieren[a-z0-9-]*-episode-\d+-english-subbed)\/["']/g)].map((m) => m[1]))];
  const anyEp = [...new Set([...r.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/([a-z0-9-]+-episode-\d+-english-subbed)\/["']/g)].map((m) => m[1]))];
  console.log(`${u.slice(29)} → ${r.status} frieren=${fri.length} anyEp=${anyEp.length} title="${r.body.match(/<title>([^<]*)</)?.[1]?.slice(0, 50)}"`);
  if (fri.length) console.log('  frieren eps:', fri.slice(-8).join(' | '));
}

// 2. frieren ep28 (site-linked) full chain
async function gogoChain(episodeUrl) {
  const ep = await g(episodeUrl, { Referer: 'https://gogoanime.by/' });
  if (!ep.body.includes('player-type-link')) return { fail: `episode page no players` };
  const rows = [...ep.body.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)].map((m) => [m[2].trim(), decodeEntities(m[1])]);
  const pick = rows.find(([l, s]) => /mega/i.test(l) && /source=embed/.test(s)) || rows.find(([, s]) => /source=embed/.test(s));
  if (!pick) return { fail: 'no embed row' };
  const player = await g(pick[1], { Referer: episodeUrl });
  const iframe = player.body.match(/<iframe[^>]+src="([^"]+)"[^>]*/)?.[1] || '';
  const mv = iframe.match(/^https?:\/\/megavid\.buzz(\/mal\/[^?]+)$/);
  if (!mv) return { fail: `iframe ${iframe.slice(0, 70)}` };
  const page = await g(`https://megavid.buzz${mv[1]}`, IFRAME_HDRS);
  const sourceUrl = page.body.match(/"sourceUrl":"([^"]+)"/)?.[1];
  if (!sourceUrl) return { fail: 'no sourceUrl' };
  const src = await g(new URL(sourceUrl, 'https://megavid.buzz').href, {
    Referer: `https://megavid.buzz${mv[1]}`, 'X-Requested-With': 'XMLHttpRequest',
  });
  const j = JSON.parse(src.body);
  return { master: j.source?.slice(0, 60), tracks: (j.tracks || []).map((t) => t.label), provider: j.provider };
}
console.log('\nfrieren ep28 chain:', JSON.stringify(await gogoChain('https://gogoanime.by/sousou-no-frieren-episode-28-english-subbed/')));
