// Task 140 — debug Animo movie matching (Your Name, tmdb 372058)
const TMDB_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';
const API_HEADERS = {
  'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5', 'Referer': 'https://4animo.xyz/', 'Origin': 'https://4animo.xyz',
};

// Step 1: TMDB metadata (what the uploaded code sees)
const tmdb = await (await fetch(`https://api.themoviedb.org/3/movie/372058?api_key=${TMDB_KEY}`, { headers: { 'User-Agent': UA } })).json();
console.log(`TMDB: title="${tmdb.title}" original="${tmdb.original_title}" year=${tmdb.release_date?.slice(0, 4)}`);

// Step 2: kryzox search for both queries
for (const q of [tmdb.title, tmdb.original_title]) {
  const res = await fetch(`https://api.kryzox.xyz/anime/search?keyword=${encodeURIComponent(q)}&page=1&limit=20`, { headers: API_HEADERS });
  const data = await res.json();
  const list = Array.isArray(data) ? data : (data.data || []);
  console.log(`\nsearch "${q}" → ${list.length} results`);
  for (const c of list.slice(0, 6)) {
    console.log(`  id=${c.id} type=${c.type} year=${c.season_year} romaji="${c.titles?.romaji}" english="${c.titles?.english}"`);
  }
}

// Step 3: episodes of a MOVIE-type candidate (pick the first MOVIE result)
const res2 = await fetch(`https://api.kryzox.xyz/anime/search?keyword=${encodeURIComponent(tmdb.title)}&page=1&limit=20`, { headers: API_HEADERS });
const list2 = (await res2.json()).data || [];
const movie = list2.find(c => String(c.type || '').toUpperCase() === 'MOVIE') || list2[0];
console.log(`\nprobing episodes of id=${movie?.id} (${movie?.titles?.romaji})`);
if (movie) {
  const eps = await (await fetch(`https://api.kryzox.xyz/anime/${movie.id}/episodes`, { headers: API_HEADERS })).json();
  const eplist = Array.isArray(eps) ? eps : (eps.data || []);
  console.log(`episodes: ${eplist.length}`);
  const first = eplist.slice().sort((a, b) => a.number - b.number)[0];
  console.log(`first: ${JSON.stringify(first && { id: first.id, number: first.number, ani: first.ani, embed_id: first.embed_id, sub: first.sub, dub: first.dub })}`);
}
