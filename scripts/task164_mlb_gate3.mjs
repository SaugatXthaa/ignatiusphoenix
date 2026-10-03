// Task 164 #3: trace the 302 chain + sitemap contents + mKs search rows
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const CANON = 'https://3n5sqd.movielinkbd.pw';

const g = async (url, opts = {}) => {
  try {
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*;q=0.8', ...(opts.headers || {}) },
      timeout: { request: 12000 }, throwHttpErrors: false,
      followRedirect: false,
      maxRedirects: 0,
    });
    return { status: r.statusCode, body: r.body, headers: r.headers };
  } catch (e) {
    return { status: 0, body: '', error: String(e?.message || e).slice(0, 90) };
  }
};

// 1. full manual redirect chain for the content page
let url = `${CANON}/movie/inception-2010`;
for (let hop = 0; hop < 5; hop++) {
  const r = await g(url);
  const loc = r.headers?.location;
  console.log(`hop${hop}: ${r.status} ${url.replace(CANON, '')}  ${loc ? '→ ' + loc : ''}`);
  if (!loc || r.status < 300 || r.status >= 400) break;
  url = new URL(loc, url).href;
}
// final destination WITH follow
const fin = await g(url, { followRedirect: true });
const finB = fin.body || '';
console.log(`final: ${fin.status} len=${finB.length} challenge=${/Just a moment|challenge-platform|turnstile/i.test(finB)} hasData=${finB.includes('mlbdInlinePlayerData')}`);

// 2. sitemap_discover.xml
const sm = await g(`${CANON}/sitemap.xml`, { followRedirect: true });
const locs = (sm.body.match(/<loc>[^<]+<\/loc>/g) || []).map(x => x.replace(/<\/?loc>/g, ''));
console.log(`\nsitemap.xml locs: ${locs.join(' ')}`);
if (locs.length) {
  const sd = await g(locs[0].replace(/&amp;/g, '&'));
  const urls = (sd.body.match(/<loc>[^<]+<\/loc>/g) || []).map(x => x.replace(/<\/?loc>/g, ''));
  console.log(`sitemap_discover: ${sd.status} urlCount=${urls.length}`);
  urls.slice(0, 15).forEach(u => console.log('  ', u));
  const mks = urls.filter(u => /mKs_/.test(u));
  console.log(`mKs_ style urls: ${mks.length}${mks.length ? '  e.g. ' + mks[0] : ''}`);
  const movie = urls.filter(u => /\/movie\//.test(u));
  console.log(`/movie/ urls: ${movie.length}${movie.length ? '  e.g. ' + movie[0] : ''}`);
}

// 3. search page mKs_ rows for a few queries
for (const q of ['Inception', 'Interstellar', 'Squid Game']) {
  const s = await g(`${CANON}/search?q=${encodeURIComponent(q)}`);
  const mks = [...new Set((s.body.match(/\/(?:movie|series|anime|drama)\/[^"'>\s]+/g) || []))];
  console.log(`\nsearch "${q}": ${s.status} content-links(${mks.length}):`);
  mks.slice(0, 6).forEach(h => console.log('  ', h));
  // any non-mKs content links?
  const nonMks = mks.filter(h => !/mKs_/.test(h));
  if (nonMks.length) console.log(`  NON-mKs style: ${nonMks.slice(0, 3).join(' ')}`);
}
