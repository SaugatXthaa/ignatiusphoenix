// Task 140 — step-by-step debug of the uploaded scrapers' upstream chains
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

async function probe(label, url, headers) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    let preview = text.slice(0, 300).replace(/\s+/g, ' ');
    console.log(`\n[${label}] ${res.status} ${res.headers.get('content-type') || ''}`);
    console.log(`  ${preview}`);
    try { return JSON.parse(text); } catch { return null; }
  } catch (e) {
    console.log(`\n[${label}] FETCH FAIL: ${e.message}`);
    return null;
  }
}

// ---- ANIMO chain (Frieren) ----
console.log('===== ANIMO (api.kryzox.xyz) =====');
const animoHeaders = {
  'User-Agent': UA,
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5',
  'Referer': 'https://4animo.xyz/',
  'Origin': 'https://4animo.xyz',
};
const tmdb = await probe('animo:tmdb', `https://api.themoviedb.org/3/tv/209867?api_key=${TMDB_KEY}`, { 'User-Agent': UA });
const search = await probe('animo:search', 'https://api.kryzox.xyz/anime/search?keyword=frieren&page=1&limit=20', animoHeaders);
if (search) {
  const list = Array.isArray(search) ? search : (search.data || []);
  console.log(`  search results: ${list.length}; first: ${JSON.stringify(list[0] && { id: list[0].id, titles: list[0].titles, type: list[0].type, season_year: list[0].season_year }).slice(0, 300)}`);
  if (list[0] && list[0].id != null) {
    const eps = await probe('animo:episodes', `https://api.kryzox.xyz/anime/${list[0].id}/episodes`, animoHeaders);
    if (eps) {
      const eplist = Array.isArray(eps) ? eps : (eps.data || []);
      console.log(`  episodes: ${eplist.length}; first: ${JSON.stringify(eplist[0] && { id: eplist[0].id, number: eplist[0].number, ani: eplist[0].ani, embed_id: eplist[0].embed_id, sub: eplist[0].sub, dub: eplist[0].dub }).slice(0, 400)}`);
    }
  }
}

// ---- ANIKAGE chain (Frieren) ----
console.log('\n===== ANIKAGE (anikage.cc NEW variant) =====');
const akHeaders = {
  'User-Agent': UA,
  'Accept': 'application/json',
  'Referer': 'https://anikage.cc/',
  'Origin': 'https://anikage.cc',
};
const akSearch = await probe('anikage:search', 'https://anikage.cc/api/media/anime/search?q=frieren&limit=5', akHeaders);
if (akSearch) {
  const list = (akSearch.data || akSearch || []);
  console.log(`  results: ${Array.isArray(list) ? list.length : 'n/a'}`);
  const first = Array.isArray(list) ? list[0] : null;
  if (first) {
    console.log(`  first: slug=${first.slug} title=${JSON.stringify(first.title).slice(0, 150)}`);
    const src = await probe('anikage:sources-ep1', `https://anikage.cc/api/media/anime/${first.slug}/episodes/1/sources?lang=sub&provider=koto`, akHeaders);
    if (src) {
      console.log(`  sources keys: ${Object.keys(src)}`);
      console.log(`  sources: ${JSON.stringify((src.sources || []).slice(0, 2)).slice(0, 400)}`);
      console.log(`  subtitles: ${JSON.stringify((src.subtitles || []).slice(0, 2)).slice(0, 400)}`);
    }
  }
}
