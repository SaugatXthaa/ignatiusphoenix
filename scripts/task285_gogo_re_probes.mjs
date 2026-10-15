// Task 285 gogoanime RE probes — what changed upstream since Task 223/224?
// Bounded, one call per question, all results printed compactly.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const step = (s) => console.log(`\n=== ${s} ===`);

const t = async (label, fn) => {
  const t0 = Date.now();
  try { const r = await fn(); console.log(`[${label}] ${Date.now() - t0}ms OK`); return r; }
  catch (e) { console.log(`[${label}] ${Date.now() - t0}ms FAIL: ${e.message?.slice(0, 120)} code=${e.code || ''} status=${e.response?.statusCode || ''}`); return null; }
};

// Q1: search entry point
step('Q1 search /?s=frieren');
const search = await t('search', () => gotScraping({
  url: 'https://gogoanime.by/?s=frieren', headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 },
}));
if (search) {
  const h = search.body;
  console.log('status:', search.statusCode, 'bytes:', h.length);
  const arts = [...h.matchAll(/<article[\s\S]*?<\/article>/g)].slice(0, 3);
  console.log('articles:', arts.length);
  for (const a of arts) {
    const link = a[0].match(/href="([^"]+)"/)?.[1];
    const title = a[0].match(/title="([^"]+)"/)?.[1] || a[0].match(/alt="([^"]+)"/)?.[1];
    console.log('  art:', title?.slice(0, 50), '->', link);
  }
  if (!arts.length) console.log('  body head:', h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300));
}

// Q2: series page shape (from search hit or known slug)
step('Q2 series page');
const slugs = ['frieren-beyond-journeys-end', 'sousou-no-frieren', 'frieren'];
let seriesHtml = null, seriesUrl = null;
for (const s of slugs) {
  const r = await t(`series/${s}`, () => gotScraping({
    url: `https://gogoanime.by/series/${s}`, headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 20000 }, followRedirect: true,
  }));
  if (r && r.statusCode === 200 && /episode/i.test(r.body)) { seriesHtml = r.body; seriesUrl = `https://gogoanime.by/series/${s}`; console.log('  HIT:', s); break; }
  else console.log('  miss:', s, r ? `status=${r.statusCode} ep?=${/episode/i.test(r?.body || '')}` : '');
}
if (seriesHtml) {
  console.log('series bytes:', seriesHtml.length);
  const eps = [...seriesHtml.matchAll(/href="([^"]*episode[^"]*)"/gi)].map(m => m[1]);
  console.log('episode links:', eps.length, 'first3:', eps.slice(0, 3));
  const isEpListOnSeries = eps.length > 0;
  console.log('episodes listed ON series page:', isEpListOnSeries);
  const epNums = [...seriesHtml.matchAll(/episode-(\d+)/g)].map(m => +m[1]);
  console.log('max ep num seen:', Math.max(0, ...epNums));
}

// Q3: episode page shape (flat root-level scheme from seed evidence)
step('Q3 episode page');
const epUrl = seriesUrl ? seriesUrl.replace('/series/', '/') + '-episode-1-english-subbed/' : null;
console.log('candidate ep url:', epUrl);
const ep = epUrl ? await t('episode', () => gotScraping({
  url: epUrl, headers: { 'user-agent': UA, Referer: seriesUrl }, responseType: 'text', timeout: { request: 25000 }, followRedirect: true,
})) : null;
if (ep) {
  console.log('status:', ep.statusCode, 'bytes:', ep.body.length, 'finalUrl:', ep.url);
  const rows = [...ep.body.matchAll(/player-type-link[^>]*data-src="([^"]+)"/g)].map(m => m[1]);
  console.log('player-type-link rows:', rows.length);
  for (const r of rows.slice(0, 6)) console.log('  row:', r.slice(0, 120));
  if (!rows.length) {
    const ifr = [...ep.body.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map(m => m[1]);
    console.log('direct iframes:', ifr.length, ifr.slice(0, 4));
    const playerLinks = [...ep.body.matchAll(/href="([^"]*player[^"]*)"/gi)].map(m => m[1]);
    console.log('player hrefs:', playerLinks.length, playerLinks.slice(0, 4));
    console.log('body text head:', ep.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300));
  }
}

// Q4: player page decrypt hop (if rows found)
if (ep && ep.body) {
  const row = ep.body.match(/player-type-link[^>]*data-src="([^"]+)"/)?.[1];
  if (row) {
    step('Q4 player page');
    const pl = await t('player', () => gotScraping({
      url: row, headers: { 'user-agent': UA, Referer: epUrl, 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin' }, responseType: 'text', timeout: { request: 25000 }, followRedirect: true,
    }));
    if (pl) {
      console.log('status:', pl.statusCode, 'bytes:', pl.body.length, 'finalUrl:', pl.url);
      const ifr = [...pl.body.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map(m => m[1]);
      console.log('iframes:', ifr.length, ifr.slice(0, 5));
      const jw = pl.body.match(/file\s*:\s*["']([^"']+)["']/);
      const src = pl.body.match(/sourceUrl\s*[:=]\s*["']([^"']+)["']/);
      console.log('jw file:', jw?.[1]?.slice(0, 100) || null, '| sourceUrl:', src?.[1]?.slice(0, 100) || null);
      if (!ifr.length && !jw && !src) console.log('player body head:', pl.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 400));
    }
  }
}
console.log('\nPROBES DONE');
