// Task 140 — probe ALL AniKage providers × langs to finalize the working-server
// list, plus a movie-type check for both new sources.
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

async function akGet(url) {
  const res = await gotScraping.get(url, {
    headers: {
      'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
      'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc',
      'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin',
    },
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}

// --- AniKage: every provider × lang on Frieren E1 ---
const search = await akGet('https://anikage.cc/api/media/anime/search?q=frieren&limit=5');
const slug = search?.data?.[0]?.slug;
console.log(`AniKage slug=${slug}`);
for (const provider of ['koto', 'kiwi', 'wave', 'neko', 'dib', 'megg']) {
  for (const lang of ['sub', 'dub']) {
    const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=${lang}&provider=${provider}`);
    const n = (src?.sources || []).length;
    const nSubs = (src?.subtitles || []).length;
    const q = src?.sources?.[0]?.quality || '';
    console.log(`  ${provider}/${lang}: sources=${n} subs=${nSubs} quality="${q}"`);
  }
}

// --- Animo: movie type (Your Name, tmdb 372058) ---
console.log('\nAnimo movie test (Your Name / tmdb 372058):');
globalThis.TMDB_API_KEY = TMDB_KEY;
globalThis.SCRAPER_SETTINGS = { audio: 'both' };
const require_ = createRequire(import.meta.url);
const animo = require_('/home/z/my-project/upload/Animo.js');
const t0 = Date.now();
const streams = await animo.getStreams('372058', 'movie', null, null);
console.log(`  streams: ${streams.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
for (const s of streams.slice(0, 10)) console.log(`  • ${s.name} subs=${(s.subtitles || []).length}`);

// --- AniKage: does the OLD /browse endpoint still work (fallback rung)? ---
const browse = await akGet('https://anikage.cc/api/media/anime/browse?q=frieren');
console.log(`\nAniKage /browse fallback: ${browse ? `OK ${(browse.data || []).length} results` : 'DEAD'}`);
