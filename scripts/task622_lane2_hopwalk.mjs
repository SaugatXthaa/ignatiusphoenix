// per-hop redirect walk for the rogmovies family (sandbox egress)
import { createRequire } from 'module';
const gs = (await import('got-scraping')).gotScraping;
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
async function hop(url) {
  try {
    const res = await gs(url, { headers: { 'user-agent': DESKTOP }, timeout: { request: 12000 }, throwHttpErrors: false, followRedirect: false, http2: false });
    console.log(`  ${url} → ${res.statusCode}${res.headers.location ? ' → ' + res.headers.location : ''}`);
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      const next = res.headers.location.startsWith('http') ? res.headers.location : new URL(res.headers.location, url).toString();
      await hop(next);
    }
  } catch (e) { console.log(`  ${url} → ERR ${e.code || e.message}`); }
}
console.log('hop walk: root');
await hop('https://rogmovies.autos/');
console.log('hop walk: search');
await hop('https://rogmovies.autos/ts-search.php?q=GodFather');
console.log('hop walk: post');
await hop('https://rogmovies.autos/download-godfather-2022-hindi-movie-480p-720p-1080p/');
