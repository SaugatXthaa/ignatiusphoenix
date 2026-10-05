// Task 181: fetch fresh Movix player_links for test titles, group by host.
// Usage: node scripts/task181_movix_links.mjs
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function movixLinks(tmdbId, season, episode) {
  const url = season
    ? `https://api.movix.cash/api/tmdb/tv/${tmdbId}?season=${season}&episode=${episode}`
    : `https://api.movix.cash/api/tmdb/movie/${tmdbId}`;
  const res = await fetch(url, { headers: { Origin: 'https://movix.cash', Referer: 'https://movix.cash/', 'User-Agent': UA } });
  if (!res.ok) return { error: res.status };
  const json = await res.json();
  const data = season ? json.current_episode : json;
  const links = (data?.player_links || []).map(e => e.decoded_url).filter(Boolean);
  return { title: json.tmdb_details?.title, links };
}

// Inception = tmdb 27205, Frieren = tmdb 209867 S1E1
const targets = [
  { name: 'Inception (movie)', tmdb: 27205 },
  { name: 'Frieren S1E1 (series)', tmdb: 209867, season: 1, episode: 1 },
];

for (const t of targets) {
  const r = await movixLinks(t.tmdb, t.season, t.episode);
  console.log(`\n=== ${t.name} — ${r.title || r.error} — ${r.links?.length ?? 0} links`);
  const byHost = {};
  for (const l of r.links || []) {
    try { const u = new URL(l); (byHost[u.hostname] ||= []).push(u.href); }
    catch { (byHost['<malformed>'] ||= []).push(l); }
  }
  for (const [h, arr] of Object.entries(byHost)) console.log(`  ${h}  x${arr.length}  e.g. ${arr[0].slice(0, 110)}`);
  if (t.tmdb === 27205) globalThis.__inception = byHost;
  else globalThis.__frieren = byHost;
}
