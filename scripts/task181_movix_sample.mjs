// Task 181: sample many Movix titles to find live ids for the 4 uncovered hosts.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function movixLinks(tmdbId, season, episode) {
  const url = season
    ? `https://api.movix.cash/api/tmdb/tv/${tmdbId}?season=${season}&episode=${episode}`
    : `https://api.movix.cash/api/tmdb/movie/${tmdbId}`;
  const res = await fetch(url, { headers: { Origin: 'https://movix.cash', Referer: 'https://movix.cash/', 'User-Agent': UA } });
  if (!res.ok) return [];
  const json = await res.json();
  const data = season ? json.current_episode : json;
  return (data?.player_links || []).map(e => e.decoded_url).filter(Boolean);
}

// popular titles with known tmdb ids (movies + series episodes)
const samples = [
  ['tt1375666', 'Inception', 27205, 0, 0],
  ['tt0468569', 'The Dark Knight', 155, 0, 0],
  ['tt0111161', 'Shawshank', 278, 0, 0],
  ['tt2527338', 'Star Wars TFA', 140607, 0, 0],
  ['tt4154796', 'Avengers Endgame', 299534, 0, 0],
  ['tt15398776', 'Oppenheimer', 872585, 0, 0],
  ['tt0993846', 'The Wolf of Wall Street', 106646, 0, 0],
  ['tt0816692', 'Wall-E', 10681, 0, 0],
  ['tt2267998', 'GOT S1E1', 1399, 1, 1],
  ['tt0903747', 'Breaking Bad S1E1', 1396, 1, 1],
  ['tt7366338', 'Chernobyl S1E1', 87108, 1, 1],
  ['tt5491994', 'Planet Earth II S1E1', 64433, 1, 1],
  ['tt3581920', 'The Last of Us S1E1', 100088, 1, 1],
  ['tt10919420', 'Squid Game S1E1', 93405, 1, 1],
];

const byHost = {};
for (const [imdb, name, tmdb, s, e] of samples) {
  try {
    const links = await movixLinks(tmdb, s, e);
    for (const l of links) {
      try {
        const u = new URL(l);
        const h = u.hostname.replace(/^www\./, '');
        (byHost[h] ||= []);
        byHost[h].push({ name, url: u.href });
      } catch { /* skip */ }
    }
    console.log(`${name}: ${links.length} links`);
  } catch (err) { console.log(`${name}: ERR ${String(err.message).slice(0, 60)}`); }
  await new Promise(r => setTimeout(r, 400));
}

console.log('\n=== HOST SUMMARY ===');
for (const [h, arr] of Object.entries(byHost)) {
  console.log(`\n${h} (${arr.length}):`);
  for (const x of arr.slice(0, 3)) console.log(`   ${x.name}: ${x.url.slice(0, 100)}`);
}
