// Verify season-per-post mapping + scan for non-kitecloud hosts
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function get(url) {
  return execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, url], { encoding: 'utf8', timeout: 35000 });
}

for (const slug of ['game-of-thrones-2012', 'game-of-thrones-2013']) {
  const html = get(`https://movielinkbd.net/${slug}/`);
  const seasons = [...html.matchAll(/yv-season-header">\s*<span>([^<]+)</g)].map(m => m[1]);
  const eps = [...html.matchAll(/yv-ep-title">([^<]+)/g)].map(m => m[1]);
  const alive = (html.match(/yv-pill/g) || []).length;
  console.log(`${slug}: seasons=${seasons} epCount=${eps.length} firstEps=${eps.slice(0, 3)}`);
}

// Non-kitecloud hosts in post pages
const hosts = new Set();
for (const slug of ['squid-game-2021', 'kattalan-2026', 'part-timers-2026', 'bachelor-point-season-5-chapter-15-episode-113-120', 'mobland-2026', 'bigg-boss-2026-2']) {
  const html = get(`https://movielinkbd.net/${slug}/`);
  for (const m of html.matchAll(/<a[^>]*href="(https?:\/\/[^"]+)"/g)) {
    try {
      const h = new URL(m[1]).hostname;
      if (!/movielinkbd\.net|themoviedb|t\.me|telegram|facebook|google|fontawesome|cloudflare|jsdelivr|unpkg|youtu|r2\.dev|imdb/.test(h)) hosts.add(h);
    } catch {}
  }
}
console.log('EXTERNAL HOSTS:', [...hosts]);
